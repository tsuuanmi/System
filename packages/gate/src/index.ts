/** Says whether one pull request into `dev` meets the merge rule. A client of the Host that writes nothing and merges nothing. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as absolute } from 'node:path'
import { z } from 'zod'
import { everyWork, type Input, type OperationName, type Result } from '@system/api'
import { git, GitError, toplevel } from '@system/git'
import { Repository } from '@system/reports/github'
import { evidenceOf, type Evidence } from '@system/api/evidence'
import { asks, isRead, outdating, size, type Change } from './rule.ts'

export interface Io {
  /** A directory of the checkout whose `origin` is the repository on GitHub. */
  directory: string
  call<N extends OperationName>(name: N, params: Input<N>): Promise<Result<N>>
  stdout(line: string): void
  stderr(line: string): void
}

/** The exit status of each answer. A failure, which gives none, is 1. */
const STATUS = { merge: 0, 'not-yet': 3, ask: 4 } as const
const BASE = 'dev'
/** More lines than this, outside tests and documents, need reviews of two Accounts. */
const LARGE = 200

const sha = z.string().regex(/^[0-9a-f]{40}$/)
const pullRequest = z.object({ number: z.number().int(), state: z.enum(['open', 'closed']), html_url: z.string(), head: z.object({ sha }), base: z.object({ ref: z.string() }) })
const checkRuns = z.object({ check_runs: z.array(z.object({ id: z.number().int(), name: z.string(), status: z.string(), conclusion: z.string().nullable() })) })
const statuses = z.object({ statuses: z.array(z.object({ context: z.string(), state: z.string() })) })
const threads = z.object({ data: z.object({ repository: z.object({ pullRequest: z.object({ reviewThreads: z.object({
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  nodes: z.array(z.object({ isResolved: z.boolean(), path: z.string() })),
}) }) }) }) })
const THREADS = 'query($owner: String!, $name: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { isResolved path } } } } }'

/** Every item of a list GitHub gives 100 at a time. */
async function pages<T>(page: (number: number) => Promise<T[]>): Promise<T[]> {
  const found: T[] = []
  for (let number = 1; ; number++) {
    const some = await page(number)
    found.push(...some)
    if (some.length < 100) return found
  }
}

/**
 * What is not green on the head: the check `check` must have run and succeeded, and so must every other check that ran.
 * Of several runs of one name the newest counts, which has the highest ID. `check` is that run of `check` when it succeeded.
 */
async function checked(repository: Repository, head: string): Promise<{ red: string[]; check?: number }> {
  const all = await pages(async page => checkRuns.parse(await repository.read(`commits/${head}/check-runs?per_page=100&page=${page}`)).check_runs)
  const newest = new Map<string, number>()
  for (const { name, id } of all) newest.set(name, Math.max(id, newest.get(name) ?? 0))
  const runs = all.filter(({ name, id }) => newest.get(name) === id)
  const states = await pages(async page => statuses.parse(await repository.read(`commits/${head}/status?per_page=100&page=${page}`)).statuses)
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

/** `work` names it for a reader: a `review` Work, or the Attempt of a Work that had its own change read. */
interface Review { work: string; head: string; running: boolean; account?: string; evidence?: Evidence }

async function textOf(call: Io['call'], artifact: string): Promise<string> {
  let text = ''
  for (let offset: number | undefined = 0; offset !== undefined;) {
    const part: Result<'artifact.read'> = await call('artifact.read', { artifact, offset })
    text += part.text
    offset = part.next
  }
  return text
}

/** The reviews of one pull request that succeeded or still run: `review` Works, and those a `development` Work asked for itself. The line of one that read none of `heads` is not read. */
async function reviewsOf(call: Io['call'], url: string, heads: string[]): Promise<Review[]> {
  const found: Review[] = []
  for (const { id, workflow } of await everyWork(params => call('work.list', params))) {
    if (workflow === undefined) throw new Error(`the Host does not say the Workflow of ${id}, so its reviews are not known`)
    if (workflow !== 'review' && workflow !== 'development') continue
    const work = await call('work.show', { work: id })
    if (workflow === 'development') {
      const { url: own, attempts = [] } = work.publication ?? {}
      if (own?.toLowerCase() !== url.toLowerCase()) continue
      // Only a Work that goes on through its review says which step it published.
      if (work.status === 'running' && work.repairs === undefined && attempts.some(({ step }) => step !== undefined)) found.push({ work: `of Work ${id}`, head: heads[0]!, running: true })
      for (const { step, comment, commit } of attempts) {
        if (step === undefined || comment === undefined || commit === undefined) continue
        const attempt = work.steps.find(({ id }) => id === step)?.attempts.findLast(({ status }) => status === 'succeeded')
        if (attempt?.output === undefined) throw new Error(`the review of step ${step} of Work ${id} has no text`)
        found.push({ work: `Attempt ${attempt.id}`, head: commit, running: false, ...(attempt.worker === undefined ? {} : { account: attempt.worker }), ...(heads.includes(commit) ? { evidence: evidenceOf(await textOf(call, attempt.output)) } : {}) })
      }
      continue
    }
    if (!['succeeded', 'running'].includes(work.status) || work.reviews?.url.toLowerCase() !== url.toLowerCase()) continue
    const review: Review = { work: `Work ${id}`, head: work.reviews.head, running: work.status === 'running' }
    found.push(review)
    if (review.running || !heads.includes(review.head)) continue
    if (work.result === undefined) throw new Error(`the review Work ${id} has no result`)
    review.account = work.steps.flatMap(step => step.attempts).findLast(attempt => attempt.status === 'succeeded')?.worker
    review.evidence = evidenceOf(await textOf(call, work.result))
  }
  return found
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

type Run = (...args: string[]) => Promise<string>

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
    const merged = await yes(run('merge-tree', '--write-tree', first, second))
    if (merged?.split('\n')[0] !== (await run('rev-parse', `${commit}^{tree}`)).trim()) return found
    found.push(first)
    commit = first
  }
}

async function changesOf(run: Run, from: string, to: string): Promise<Change[]> {
  const text = async (commit: string, path: string) => (await run('ls-tree', commit, '--', `:(literal)${path}`)) ? run('cat-file', 'blob', `${commit}:${path}`) : undefined
  const changes: Change[] = []
  // One file at a time: a large change must not start a `git` for each of its files at once.
  for (const entry of (await run('diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--numstat', '-z', from, to)).split('\0').filter(Boolean)) {
    const [added, deleted, ...rest] = entry.split('\t')
    const path = rest.join('\t')
    changes.push({ path, ...(added === '-' ? {} : { added: Number(added), deleted: Number(deleted) }), ...(isRead(path) ? { before: await text(from, path), after: await text(to, path) } : {}) })
  }
  return changes
}

interface Answer { head: string; met: string[]; missing: string[]; ask: string[] }

async function judge(number: number, { directory, call }: Io): Promise<Answer> {
  const checkout = await toplevel(directory)
  const origin = (await git(checkout, ['config', '--get', 'remote.origin.url'])).trim()
  const name = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin)?.[1]
  if (!name) throw new Error('the remote origin of this checkout is not a repository on github.com')
  const repository = new Repository(name)
  const pull = pullRequest.parse(await repository.read(`pulls/${number}`))
  const head = pull.head.sha
  const dev = await repository.tip(BASE)
  if (!dev) throw new Error(`${name} has no branch ${BASE}`)

  const { red, check } = await checked(repository, head)
  const { join, heads, changes } = await fetched(checkout, [head, dev], async run => {
    const changes = await changesOf(run, (await run('merge-base', dev, head)).trim(), head)
    return { changes, heads: await sameWork(run, head, dev), join: await joinOf(repository, run, head, dev, check, changes.map(({ path }) => path)) }
  })

  const met: string[] = []
  const missing: string[] = []
  const ask = asks(changes)
  const need = (failures: string[], success: string) => void (failures.length ? missing.push(...failures) : met.push(success))
  if (pull.state !== 'open') missing.push('the pull request is closed')
  if (pull.base.ref !== BASE) ask.push(`the pull request goes into ${pull.base.ref}, not ${BASE}`)
  need(red, 'the check `check` and every other check that ran succeeded on the head')
  if ('met' in join) met.push(join.met)
  else missing.push(join.missing)
  need(await open(repository, number), 'no conversation is open')

  const found = await reviewsOf(call, pull.html_url, heads)
  for (const { work, head: other, running } of found) if (running && heads.includes(other)) missing.push(`the review ${work} of this head is still running`)
  const reviews = found.filter(review => !review.running)
  const read = reviews.filter(review => heads.includes(review.head))
  if (!read.length) {
    if (!reviews.length) missing.push('no review Work that succeeded has read this pull request')
    for (const { work, head: other } of reviews) missing.push(`the review ${work} read ${other}, and the commits after it are not all clean merges of ${BASE}`)
  }
  const said = read.filter(review => review.evidence)
  const lines = size(changes)
  const accounts = [...new Set(said.flatMap(review => review.account ?? []))]
  const large = lines > LARGE
  const enough = large ? accounts.length >= 2 : said.length > 0
  for (const { work, evidence } of read) {
    if (!evidence) (enough ? ask : missing).push(`the review ${work} does not end with the fixed line, so what it found is not known`)
    else {
      if (evidence.important) missing.push(`the review ${work} names ${evidence.important} important finding(s)`)
      if (evidence.weakened) ask.push(`the review ${work} names ${evidence.weakened} test(s) deleted, skipped, loosened or isolated`)
      if (evidence.kinds !== 'none') ask.push(`the review ${work} names what the operator is asked about: ${evidence.kinds}`)
    }
  }
  if (large && !enough) missing.push(`${lines} lines outside tests and documents are more than ${LARGE}: reviews by two Accounts are needed, and there is ${accounts.join(', ') || 'none'}`)
  else if (enough) met.push(`read with its fixed line by ${said.map(review => `the review ${review.work}`).join(' and ')}; ${lines} lines outside tests and documents`)
  return { head, met, missing, ask }
}

/** A name from GitHub, git or the Host on one line, with nothing in it that a terminal acts on. */
const plain = (text: string, joint: string): string => text.trim().replace(/\s*\n\s*/g, joint).replace(/\p{C}/gu, '\uFFFD')

/** One answer on standard output, its first line the answer itself. The exit status says which, or 1 for no answer. */
export async function run(args: string[], io: Io): Promise<number> {
  if (args.length !== 1 || !/^[1-9]\d*$/.test(args[0]!)) {
    io.stderr('usage: gate <pull request number>')
    return 1
  }
  try {
    const { head, met, missing, ask } = await judge(Number(args[0]), io)
    const answer = missing.length ? 'not-yet' : ask.length ? 'ask' : 'merge'
    io.stdout(answer)
    io.stdout(`pull request #${args[0]} at ${head}`)
    const reasons = answer === 'merge' ? met.map(one => `met: ${one}`) : [...missing.map(one => `missing: ${one}`), ...ask.map(one => `ask: ${one}`)]
    for (const reason of reasons) io.stdout(plain(reason, ' '))
    return STATUS[answer]
  } catch (error) {
    io.stderr(`gate: ${plain((error as Error).message, '; ')}`)
    return 1
  }
}
