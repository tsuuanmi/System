/** Says whether one pull request into `dev` meets the merge rule. A client of the Host that writes nothing and merges nothing. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as absolute } from 'node:path'
import { z } from 'zod'
import { everyWork, type Input, type OperationName, type Result } from '@system/api'
import { call, hostHome, socketPath } from '@system/api/socket'
import { git, GitError, toplevel } from '@system/git'
import { Repository } from '@system/reports/github'
import { changesOf, type Run } from './changes.ts'
import { asks, evidenceOf, outdating, rereads, size, TWICE, type Evidence } from './rule.ts'

/** The exit status of each answer. A failure, which gives none, is 1. */
const STATUS = { merge: 0, 'not-yet': 3, ask: 4 } as const
const BASE = 'dev'
/** More lines than this, outside tests and documents, need reviews of two Accounts. */
const LARGE = 200
/** At most this many need no review, when nothing listed is touched. */
const SMALL = 20
/** The first version of the Workflow `review` whose line tells the merge rule from `permissions` and CI from `check`. */
const APART = 6
/** How many Works are asked for at once. The Host may read GitHub for each. */
const AT_ONCE = 8

const sha = z.string().regex(/^[0-9a-f]{40}$/)
const pullRequest = z.object({ state: z.enum(['open', 'closed']), html_url: z.string(), head: z.object({ sha }), base: z.object({ ref: z.string() }) })
const checkRuns = z.object({ check_runs: z.array(z.object({ id: z.number().int(), name: z.string(), status: z.string(), conclusion: z.string().nullable() })) })
const statuses = z.object({ statuses: z.array(z.object({ context: z.string(), state: z.string() })) })
const threads = z.object({ data: z.object({ repository: z.object({ pullRequest: z.object({ reviewThreads: z.object({
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  nodes: z.array(z.object({ isResolved: z.boolean(), path: z.string() })),
}) }) }) }) })
const THREADS = 'query($owner: String!, $name: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { isResolved path } } } } }'

const askHost = <N extends OperationName>(name: N, params: Input<N>): Promise<Result<N>> => call(socketPath(hostHome()), name, params)
const stdout = (line: string) => void process.stdout.write(`${line}\n`)
const stderr = (line: string) => void process.stderr.write(`${line}\n`)

/**
 * What is not green on the head: the check `check` must have run and succeeded, and so must every other check that ran.
 * Of several runs of one name the newest counts, which has the highest ID. `check` is that run of `check` when it succeeded.
 */
async function checked(repository: Repository, head: string): Promise<{ red: string[]; check?: number }> {
  const all = await repository.pages(`commits/${head}/check-runs?`, answer => checkRuns.parse(answer).check_runs)
  const newest = new Map<string, number>()
  for (const { name, id } of all) newest.set(name, Math.max(id, newest.get(name) ?? 0))
  const runs = all.filter(({ name, id }) => newest.get(name) === id)
  const states = await repository.pages(`commits/${head}/status?`, answer => statuses.parse(answer).statuses)
  const check = runs.find(run => run.name === 'check' && run.conclusion === 'success')?.id
  const red = [
    ...(runs.some(run => run.name === 'check') ? [] : [`the check \`check\` did not run on ${head}`]),
    ...runs.flatMap(({ name, status, conclusion }) => {
      if (status !== 'completed') return [`the check \`${name}\` is ${status}`]
      // A check other than `check` that was skipped did not run.
      return conclusion === 'success' || (conclusion === 'skipped' && name !== 'check') ? [] : [`the check \`${name}\` ended ${conclusion}`]
    }),
    ...states.filter(({ state }) => state !== 'success').map(({ context, state }) => `the status \`${context}\` is ${state}`),
  ]
  return { red, ...(check === undefined ? {} : { check }) }
}

/** Where the part of a step begins in the log of a job. The other groups in it are opened by the step itself. */
const STEP = /^\S+Z (?=##\[group\]Run )/m
/** The line of the checkout that names the commit a run of a pull request tests: GitHub's merge of its head into the base. */
const CHECKOUT = /^\S+Z HEAD is now at [0-9a-f]+ Merge ([0-9a-f]{40}) into ([0-9a-f]{40})\r?$/m

/** The commit of the base that the run of `check` merged the head with, as its log says. */
async function testedBase(repository: Repository, job: number, head: string): Promise<string> {
  // The first checkout runs before any code of the repository, and what a later step prints is not the checkout's.
  const part = (await repository.log(job)).split(STEP).find(step => step.startsWith('##[group]Run actions/checkout@'))
  const [, merged, base] = CHECKOUT.exec(part ?? '') ?? []
  if (!base) throw new Error(`the log of its job ${job} names no merge commit in the part of actions/checkout`)
  if (merged !== head) throw new Error(`the log of its job ${job} names a merge of another head, ${merged}`)
  return base
}

async function open(repository: Repository, number: number): Promise<string[]> {
  const [owner, name] = repository.name.split('/')
  const found: string[] = []
  for (let after: string | null = null; ;) {
    const page: z.infer<typeof threads> = threads.parse(await repository.query(THREADS, { owner, name, number, after }))
    const { pageInfo, nodes } = page.data.repository.pullRequest.reviewThreads
    found.push(...nodes.filter(node => !node.isResolved).map(node => `a conversation is open on ${node.path}`))
    if (!pageInfo.hasNextPage) return found
    after = pageInfo.endCursor
  }
}

interface Review { work: string; version: number; head: string; running: boolean; account?: string; evidence?: Evidence }

/**
 * The `review` Works of one pull request that succeeded or still run, with the line of each, whatever head it read.
 * A Work whose row names another pull request is not asked for; one whose row names none, as an older Host gives it, is.
 */
async function reviewsOf(url: string): Promise<Review[]> {
  const found: Review[] = []
  const ours = (reviews: { url: string }) => reviews.url.toLowerCase() === url.toLowerCase()
  const asked: string[] = []
  for (const { id, workflow, reviews } of await everyWork(params => askHost('work.list', params))) {
    if (workflow === undefined) throw new Error(`the Host does not say the Workflow of ${id}, so its reviews are not known`)
    if (workflow !== 'review' || (reviews && !ours(reviews))) continue
    asked.push(id)
  }
  for (let at = 0; at < asked.length; at += AT_ONCE) {
    for (const work of await Promise.all(asked.slice(at, at + AT_ONCE).map(id => askHost('work.show', { work: id })))) {
      const { id } = work
      if (!['succeeded', 'running'].includes(work.status) || !work.reviews || !ours(work.reviews)) continue
      const review: Review = { work: id, version: work.workflow.version, head: work.reviews.head, running: work.status === 'running' }
      found.push(review)
      if (review.running) continue
      if (work.result === undefined) throw new Error(`the review Work ${id} has no result`)
      let text = ''
      for (let offset: number | undefined = 0; offset !== undefined;) {
        const part: Result<'artifact.read'> = await askHost('artifact.read', { artifact: work.result, offset })
        text += part.text
        offset = part.next
      }
      review.account = work.steps.flatMap(step => step.attempts).findLast(attempt => attempt.status === 'succeeded')?.worker
      review.evidence = evidenceOf(text)
    }
  }
  return found
}

/** The Accounts that wrote a part of these commits: each Attempt whose change is one of them, and each of the same Work that kept a change to go on from. */
async function writersOf(messages: string): Promise<string[]> {
  const attempts = [...messages.matchAll(/^Attempt: ((w-[0-9a-f]+)\.\S+)$/gm)]
  const written = new Set(attempts.map(([, attempt]) => attempt))
  const works = await Promise.all([...new Set(attempts.map(([, , work]) => work!))].map(work => askHost('work.show', { work })))
  return works.flatMap(({ base, steps }) => steps.flatMap(step => step.attempts)
    .flatMap(({ id, change, worker }) => worker && (written.has(id) || (change && change.commit !== base?.commit)) ? [worker] : []))
}

/** Whether `git` ends with status 0; status 1 is its "no", and any other is a failure. */
async function yes(run: Promise<string>): Promise<string | undefined> {
  try {
    return await run
  } catch (error) {
    if (error instanceof GitError && error.exitCode === 1) return undefined
    throw error
  }
}

/** The tree of git's own merge of two commits, or `undefined` when they conflict: then git ends with status 1 and prints a tree all the same. */
async function mergeOf(run: Run, one: string, other: string): Promise<string | undefined> {
  try {
    return (await run('merge-tree', '--write-tree', one, other)).split('\n')[0]
  } catch (error) {
    if (error instanceof GitError && error.exitCode === 1 && /^[0-9a-f]{40}/.test(error.stdout)) return undefined
    // A git without the option takes it for the first of three trees.
    const old = error instanceof GitError && error.stderr.includes('unknown rev --write-tree')
    throw new Error(`whether ${one} and ${other} conflict cannot be told${old ? ', which needs git 2.38 or later' : ''}: ${(error as Error).message}`)
  }
}

/** Run `read` with the commits of the remote at hand. What is fetched and merged goes to a directory of its own, so the checkout gets no object and no ref. */
async function fetched<T>(checkout: string, commits: string[], read: (git: (...args: string[]) => Promise<string>) => Promise<T>): Promise<T> {
  const objects = absolute(checkout, (await git(checkout, ['rev-parse', '--git-path', 'objects'])).trim())
  const scratch = mkdtempSync(join(tmpdir(), 'system-gate-objects-'))
  try {
    const transport = Object.fromEntries(['SSH_AUTH_SOCK', 'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'GIT_SSL_CAINFO'].flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]]]))
    const env = { ...transport, GIT_OBJECT_DIRECTORY: scratch, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects }
    const inside = (...args: string[]) => git(checkout, args, env)
    await inside('fetch', '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance', '--no-recurse-submodules', '--refmap=', 'origin', ...commits)
    return await read(inside)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Whether the run of `check` still covers the join of the head with `dev`, by the rule of step 6 of the `orchestration`
 * skill. A head that holds `dev` is the join. Otherwise what `dev` changed after the commit the run tested decides.
 */
async function joinOf(repository: Repository, run: Run, head: string, dev: string, check: number | undefined, paths: string[]): Promise<{ met: string } | { missing: string }> {
  if ((await yes(run('merge-base', '--is-ancestor', dev, head))) !== undefined) return { met: `the head holds the newest ${BASE}, ${dev}` }
  const behind = `the head does not hold the newest ${BASE} ${dev}`
  if (check === undefined) return { missing: `${behind}, and no run of \`check\` that succeeded on it covers the join` }
  const untold = (why: string) => ({ missing: `${behind}, and which ${BASE} the run of \`check\` tested cannot be told: ${why}` })
  let base: string
  try {
    base = await testedBase(repository, check, head)
  } catch (error) {
    return untold((error as Error).message)
  }
  // What was fetched holds every commit of `dev`, so one that is not at hand is none.
  if ((await yes(run('cat-file', '-e', base))) === undefined || (await yes(run('merge-base', '--is-ancestor', base, dev))) === undefined) return untold(`its log names ${base}, which is not a commit of ${BASE}`)
  const since = (await run('diff', '--no-renames', '--name-only', '-z', base, dev)).split('\0').filter(Boolean)
  const outdated = outdating(paths, since)
  return outdated.length
    ? { missing: `the run of \`check\` tested the join with ${BASE} ${base}, which is out of date: since then ${BASE}, now ${dev}, changed ${outdated.join(', ')}` }
    : { met: `the run of \`check\` tested the join with ${BASE} ${base}, and since then ${BASE}, now ${dev}, changed no package of the pull request and nothing all packages share` }
}

/**
 * The commits a review may have read: the head, and behind it each commit from which only merges of `dev` lead to the head,
 * each with exactly the tree git's own merge of its two parents gives.
 */
async function sameWork(run: Run, head: string, dev: string): Promise<string[]> {
  const found = [head]
  for (let commit = head; ;) {
    const [, first, second, ...more] = (await run('rev-list', '--parents', '-n', '1', commit)).trim().split(' ')
    if (!first || !second || more.length || (await yes(run('merge-base', '--is-ancestor', second, dev))) === undefined) return found
    if (await mergeOf(run, first, second) !== (await run('rev-parse', `${commit}^{tree}`)).trim()) return found
    found.push(first)
    commit = first
  }
}

interface Answer { head: string; met: string[]; missing: string[]; ask: string[] }

async function judge(number: number): Promise<Answer> {
  const checkout = await toplevel(process.cwd())
  const origin = (await git(checkout, ['config', '--get', 'remote.origin.url'])).trim()
  const name = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin)?.[1]
  if (!name) throw new Error('the remote origin of this checkout is not a repository on github.com')
  const repository = new Repository(name)
  const pull = pullRequest.parse(await repository.read(`pulls/${number}`))
  const head = pull.head.sha
  const dev = await repository.tip(BASE)
  if (!dev) throw new Error(`${name} has no branch ${BASE}`)

  const { red, check } = await checked(repository, head)
  const { join, heads, changes, conflicts, messages } = await fetched(checkout, [head, dev], async run => {
    const changes = await changesOf(run, (await run('merge-base', dev, head)).trim(), head)
    return { changes, messages: await run('log', '--format=%B', `${dev}..${head}`), conflicts: await mergeOf(run, dev, head) === undefined, heads: await sameWork(run, head, dev), join: await joinOf(repository, run, head, dev, check, changes.map(({ path }) => path)) }
  })

  const met: string[] = []
  const missing: string[] = []
  const ask = asks(changes)
  const twice = rereads(changes)
  const need = (failures: string[], success: string) => void (failures.length ? missing.push(...failures) : met.push(success))
  if (pull.state !== 'open') missing.push('the pull request is closed')
  if (pull.base.ref !== BASE) ask.push(`the pull request goes into ${pull.base.ref}, not ${BASE}`)
  need(red, 'the check `check` and every other check that ran succeeded on the head')
  if (conflicts) missing.push(`the head conflicts with the newest ${BASE}, ${dev}`)
  if ('met' in join) met.push(join.met)
  else missing.push(join.missing)
  need(await open(repository, number), 'no conversation is open')

  const found = await reviewsOf(pull.html_url)
  for (const { work, head: other, running } of found) if (running && heads.includes(other)) missing.push(`the review Work ${work} of this head is still running`)
  const reviews = found.filter(review => !review.running)
  const read = reviews.filter(review => heads.includes(review.head))
  const lines = size(changes)
  // A review of an earlier head that found something, or whose line cannot be read, is closed by a review of this one.
  const spared = !read.length && lines <= SMALL && !ask.length && !twice.length && reviews.every(({ evidence }) => evidence && !evidence.important && !evidence.weakened && evidence.kinds === 'none')
  if (!read.length && !spared) {
    if (!reviews.length) missing.push('no review Work that succeeded has read this pull request')
    for (const { work, head: other } of reviews) missing.push(`the review Work ${work} read ${other}, and the commits after it are not all clean merges of ${BASE}`)
  }
  const said = read.filter(review => review.evidence)
  for (const { work, version, evidence } of said) {
    const kinds = evidence!.kinds.split(', ').filter(kind => version >= APART && TWICE.includes(kind))
    if (kinds.length) twice.push(`the review Work ${work} names ${kinds.join(', ')}`)
  }
  const accountsOf = (some: Review[]) => [...new Set(some.flatMap(review => review.evidence && review.account ? [review.account] : []))]
  const here = accountsOf(said)
  const large = lines > LARGE
  // The Host gives this head to no login that wrote it. One that read an earlier head can have written a part since.
  let whole = here
  if (large && here.length < 2 && accountsOf(reviews).length >= 2) {
    const writers = await writersOf(messages)
    whole = accountsOf(reviews).filter(account => here.includes(account) || !writers.includes(account))
  }
  const enough = said.length > 0 && (!large || whole.length >= 2) && (!twice.length || here.length >= 2)
  for (const { work, version, evidence } of read) {
    if (!evidence) (enough ? ask : missing).push(`the review Work ${work} does not end with the fixed line, so what it found is not known`)
    else {
      if (evidence.important) missing.push(`the review Work ${work} names ${evidence.important} important finding(s)`)
      if (evidence.weakened) ask.push(`the review Work ${work} names ${evidence.weakened} test(s) deleted, skipped, loosened or isolated`)
      const kinds = evidence.kinds.split(', ').filter(kind => kind !== 'none' && (version < APART || !TWICE.includes(kind)))
      if (kinds.length) ask.push(`the review Work ${work} names what the operator is asked about: ${kinds.join(', ')}`)
    }
  }
  if (large && whole.length < 2) missing.push(`${lines} lines outside tests and documents are more than ${LARGE}: reviews by two Accounts are needed, and there is ${whole.join(', ') || 'none'}`)
  if (twice.length && here.length < 2) missing.push(`reviews of this head by two Accounts are needed, and there is ${here.join(', ') || 'none'}: ${twice.join('; ')}`)
  if (spared) met.push(`no review is needed: ${lines} lines outside tests and documents are at most ${SMALL}, and the change touches nothing that is asked or that needs two reviews`)
  if (enough) met.push(`read with its fixed line by ${said.map(review => `the review Work ${review.work}`).join(' and ')}; ${lines} lines outside tests and documents`)
  if (twice.length) met.push(`two Accounts read this head, and the operator is told after the merge: ${twice.join('; ')}`)
  return { head, met, missing, ask }
}

/** A name from GitHub, git or the Host on one line, with nothing in it that a terminal acts on. */
const plain = (text: string, joint: string): string => text.trim().replace(/\s*\n\s*/g, joint).replace(/\p{C}/gu, '\uFFFD')

/** One answer on standard output, its first line the answer itself. The exit status says which, or 1 for no answer. */
export async function run(args: string[]): Promise<number> {
  if (args.length !== 1 || !/^[1-9]\d*$/.test(args[0]!)) {
    stderr('usage: gate <pull request number>')
    return 1
  }
  try {
    const { head, met, missing, ask } = await judge(Number(args[0]))
    const answer = missing.length ? 'not-yet' : ask.length ? 'ask' : 'merge'
    stdout(answer)
    stdout(`pull request #${args[0]} at ${head}`)
    const reasons = answer === 'merge' ? met.map(one => `met: ${one}`) : [...missing.map(one => `missing: ${one}`), ...ask.map(one => `ask: ${one}`)]
    for (const reason of reasons) stdout(plain(reason, ' '))
    return STATUS[answer]
  } catch (error) {
    stderr(`gate: ${plain((error as Error).message, '; ')}`)
    return 1
  }
}
