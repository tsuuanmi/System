/**
 * One pass over the open pull requests into `dev`: merges at most one that the gate answers `merge` for, or else joins `dev`
 * into at most one. Before a join it starts the CI of each that lacks nothing else.
 */
import { renameSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { MERGE_ANSWERS, MERGE_ANSWERS_MOST, type MergeAnswers } from '@system/api/merge-answers'
import { hostHome } from '@system/api/socket'
import { BASE, endTogether, lock, reader, type Progress, type Reader, type Setup } from './programs.ts'
import { changed, heldBy, squash, type Judged } from './squash.ts'
import { start } from './start.ts'
import { atWork } from './works.ts'

const USAGE = 'usage: merge [--merge] <checkout>'
/** The gate of the same release: never one of the checkout or of a pull request. */
const GATE = join(import.meta.dirname, '..', '..', 'gate', 'bin', 'gate.ts')
/** The seconds each step may take, those after which no further pull request is judged, and those after which the run ends. */
export const LIMITS = { git: 30, gh: 60, gate: 120, lock: 120, pass: 480, total: 900 }
/** How many open pull requests are asked for. */
const MOST = 1000
/** The most characters of a line. */
const LINE = 1000
/** The gate's line for a run of `check` that no longer covers the join with `dev`. */
const OUTDATED = new RegExp(`^missing: the run of \`check\` tested the join with ${BASE} [0-9a-f]{40}, which is out of date: `)
/** The gate's lines for a head on which `check` did not run: the second one once `dev` moved. That run mends both. */
const UNRUN = /^missing: the check `check` did not run on [0-9a-f]{40}$/
const BEHIND = new RegExp(`^missing: the head does not hold the newest ${BASE} [0-9a-f]{40}, and no run of \`check\` that succeeded on it covers the join$`)

interface Listed {
  number: number
  url: string
  isDraft: boolean
  baseRefName: string
  headRefName: string
  headRefOid: string
  isCrossRepository: boolean
  labels: { name: string }[]
}
interface Author {
  viewerDidAuthor: boolean
  authorAssociation: string
}

/** One that may be merged, joined or started, with what tells its Works. */
type Candidate = Judged & { url: string; branch: string }

/** The start of a text, with nothing in it that a terminal acts on. */
const plain = (text: string, most: number) => text.slice(0, most).replace(/\p{C}/gu, '\uFFFD')
/** One line on standard output. A reader that went away stops nothing. */
function say(line: string): void {
  try {
    writeSync(1, `${plain(line, LINE)}\n`)
  } catch {}
}

/** By these two a later run knows the comment of this program for a head. */
const TITLE = '**Merge program (`packages/merge`)**'
const judgedHead = (head: string) => `the gate answered \`merge\` for head \`${head}\``
/** The most characters of the reasons in a comment: GitHub takes 65,536 in all. */
const SHOWN = 60_000
function commentOf(head: string, reasons: string[]): string {
  let size = 0
  const lines = reasons.map((one) => one.slice(0, LINE))
  const shown = lines.filter((one) => (size += one.length + 1) <= SHOWN)
  if (shown.length < lines.length) shown.push(`and ${lines.length - shown.length} more`)
  return `${TITLE}

At ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC ${judgedHead(head)}, and for that head alone:

\`\`\`text
${shown.join('\n')}
\`\`\`

This comment does not say that the pull request was merged.
`
}

type Answers = MergeAnswers['answers']
/** Leaves the answers of this run in the Host home, for `status`, the newest pull requests where there are more than the file holds. A failure is told and changes nothing else. */
function leave(repository: string, answers: Answers): void {
  const file = join(hostHome(), MERGE_ANSWERS)
  // Of this process, since runs without `--merge` hold no lock. A reader finds the file whole.
  const made = `${file}.${process.pid}.tmp`
  const run: MergeAnswers = {
    at: new Date().toISOString(),
    repository,
    answers: answers.toSorted((a, b) => b.number - a.number).slice(0, MERGE_ANSWERS_MOST.answers),
  }
  try {
    try {
      writeFileSync(made, `${JSON.stringify(run)}\n`, { mode: 0o600 })
      renameSync(made, file)
    } catch (error) {
      rmSync(made, { force: true })
      throw error
    }
  } catch (error) {
    console.error(`merge: the answers for \`status\` could not be written: ${plain((error as Error).message, LINE)}`)
  }
}

/** Judge every open pull request, and with `acts` do what follows; `answers` gets what is said of each. Whether everything could be read and done. */
async function pass(github: Reader, progress: Progress, limit: number, acts: boolean, answers: Answers): Promise<boolean> {
  const { repository, gh } = github
  const end = Date.now() + limit * 1000
  const over = () => (Date.now() > end ? `the ${limit} s for judging were over` : undefined)
  let whole = true
  const failed = (error: unknown): string => {
    whole = false
    return (error as Error).message
  }
  const tell = (number: number, head: string, answer: Answers[number]['answer'], why: string) => {
    say(`#${number} ${head} ${answer}: ${why}`)
    answers.push({ number, head, answer, why: plain(why, MERGE_ANSWERS_MOST.why) })
  }

  const open = JSON.parse(
    await gh('gh pr list', [
      'pr',
      'list',
      '--repo',
      repository,
      '--state',
      'open',
      '--limit',
      String(MOST),
      '--json',
      'number,url,isDraft,baseRefName,headRefName,headRefOid,isCrossRepository,labels',
    ]),
  ) as Listed[]
  if (open.length >= MOST) {
    whole = false
    say(`only the newest ${MOST} open pull requests were read`)
  }

  /** Why nothing more may be merged or joined in this run. */
  let stop = await github.red().catch(failed)
  if (stop) say(`nothing is merged or joined: ${stop}`)

  /** Why a draft is left alone for its Works. */
  const works = ({ url, branch }: Pick<Candidate, 'url' | 'branch'>): Promise<string | undefined> => {
    progress.step = 'the read of its Works'
    return atWork(url, branch).catch((error: Error) => {
      throw new Error(`whether its Works have ended cannot be read: ${error.message}`)
    })
  }

  // Those that would wait for their Works go last, so that they do not use up the time of the others.
  const last = new Set<number>()
  try {
    for (const { number, url, isDraft, headRefName: branch, labels } of open) {
      if (over()) break
      progress.at = number
      if (isDraft && !heldBy(labels) && (await works({ url, branch }))) last.add(number)
    }
  } catch {
    // The order alone is lost: the Works are read again before anything is written, and that read says why it failed.
  }
  open.sort((a, b) => Number(last.has(a.number)) - Number(last.has(b.number)) || a.number - b.number)

  /**
   * Why one that was judged may not be written to after all. The reads of the Works take a while, so they go first, and the
   * label is read last. `starts`: its CI is to be started.
   */
  const against = async (judged: Candidate, starts = false): Promise<string | undefined> => {
    const { number, head, draft } = judged
    const why = draft ? await works(judged) : undefined
    if (why) return why
    if ((stop = await github.red())) return stop
    const status = starts ? ((await github.checks(head, `#${number}`))[0]?.status ?? (await github.going(head, `#${number}`))) : undefined
    if (status) return `\`check\` is ${status} on the head since it was judged`
    const pull = await github.view(number)
    return changed(pull, judged) ?? (starts && draft && !pull.isDraft ? 'someone marked it ready since it was judged' : undefined)
  }

  /** Whether a run commented on this head, so tried to merge it. A stranger can write the same words, and is not heard. */
  const tried = async (number: number, head: string): Promise<boolean> => {
    // Each kind of author once: a few short rows, however many comments there are and however long.
    const authors = `[.comments[] | select(.body | startswith(${JSON.stringify(TITLE)}) and contains(${JSON.stringify(judgedHead(head))})) | {viewerDidAuthor, authorAssociation}] | unique`
    const found = JSON.parse(
      await gh('the read of the comments', ['pr', 'view', String(number), '--repo', repository, '--json', 'comments', '--jq', authors]),
    ) as Author[]
    return found.some(({ viewerDidAuthor, authorAssociation }) => viewerDidAuthor || ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(authorAssociation))
  }

  const stale: (Candidate & { why: string })[] = []
  const lacking: Candidate[] = []
  const unstarted: typeof stale = []
  for (const { number, url, isDraft: draft, headRefOid, baseRefName, headRefName: branch, isCrossRepository, labels } of open) {
    progress.at = number
    let head = headRefOid
    const held = heldBy(labels)
    if (held) {
      tell(number, head, 'wait', held)
      continue
    }
    // Whoever opens one from a repository of their own marks it ready, so there the mark is no Coordinator's.
    if (isCrossRepository) {
      tell(number, head, 'ask', 'it comes from another repository, where its author can mark it ready')
      continue
    }
    if (baseRefName !== BASE) {
      tell(number, head, 'ask', `it goes into ${baseRefName}, not ${BASE}`)
      continue
    }
    try {
      const ended = over()
      if (ended) throw new Error(ended)
      const { answer, reasons, ...judged } = await github.gate(number)
      head = judged.head
      const why = `the gate answers ${answer}: ${reasons.join('; ')}`
      // The gate took a while.
      const late = heldBy((await github.view(number)).labels)
      if (late) {
        tell(number, head, 'wait', late)
        continue
      }
      // Before all else: a join would make a new head of it, which the next run tries again.
      if (await tried(number, head)) tell(number, head, 'wait', `an earlier run tried this head, and a Coordinator looks at why it is not merged; ${why}`)
      else if (answer === 'ask') tell(number, head, 'ask', why)
      else if (answer === 'not-yet') {
        const missing = reasons.filter((one) => one.startsWith('missing: '))
        if (missing.length === 1 && OUTDATED.test(missing[0]!)) {
          // The join is a commit on the head branch.
          if (['main', BASE].includes(branch)) tell(number, head, 'wait', `not joined: its head branch is ${branch}, which only merges write to; ${why}`)
          else stale.push({ number, url, head, draft, branch, why })
        } else {
          lacking.push({ number, url, head, draft, branch })
          if (missing.some((one) => UNRUN.test(one)) && missing.every((one) => UNRUN.test(one) || BEHIND.test(one)))
            unstarted.push({ number, url, head, draft, branch, why })
          else tell(number, head, 'wait', why)
        }
      } else if (!reasons.length || !reasons.every((one) => one.startsWith('met: '))) throw new Error('the gate answers merge with reasons that do not say so')
      else if (stop) tell(number, head, 'wait', `${stop}; ${why}`)
      else {
        const judged = { number, url, head, draft, branch }
        const no = await against(judged)
        if (no) {
          tell(number, head, 'wait', `${no}; ${why}`)
          continue
        }
        if (!acts) {
          tell(number, head, 'merge', why)
          stop = `#${number} goes first, and \`check\` has to succeed on the ${BASE} it makes`
          continue
        }
        const reply = await squash(github, judged, commentOf(head, reasons))
        if (reply.ok) tell(number, head, 'merged', reply.reason ?? why)
        else
          tell(
            number,
            head,
            'wait',
            `${reply.merged === true ? 'merged, but not as judged' : `not merged${reply.merged ? ', as far as is known' : ''}`}: ${failed(new Error(reply.reason))}`,
          )
        if (reply.merged === true) stop = `#${number} was merged, and \`check\` has to succeed on the ${BASE} it made`
        else if (reply.merged) stop = `whether #${number} was merged is not known`
      }
    } catch (error) {
      lacking.push({ number, url, head, draft, branch })
      tell(number, head, 'wait', `not judged: ${failed(error)}`)
    }
  }

  /** Those whose CI this run started, or would start: nothing may tell of it yet. */
  const started = new Set<number>()
  // A merge goes before a start and a join, which it could put out of date.
  for (const { why, ...judged } of unstarted) {
    const { number, head } = judged
    progress.at = number
    if ((stop ??= over())) {
      tell(number, head, 'wait', `${stop}; ${why}`)
      continue
    }
    try {
      const no = await against(judged, true)
      const failure = no || !acts ? undefined : await start(github, judged)
      if (failure) throw new Error(failure)
      if (!no) started.add(number)
      tell(number, head, no ? 'wait' : acts ? 'started' : 'start', no ? `${no}; ${why}` : why)
    } catch (error) {
      tell(number, head, 'wait', `not started: ${failed(error)}`)
    }
  }
  if (stale.length)
    for (const judged of lacking) {
      const { number, head } = judged
      if ((stop ??= over())) break
      progress.at = number
      try {
        const { parents } = JSON.parse(await gh('the read of a head', ['api', '--method', 'GET', `repos/${repository}/git/commits/${head}`])) as {
          parents: unknown[]
        }
        if (parents.length < 2) continue
        const runs = await github.checks(head, `#${number}`)
        const waits = runs.length ? runs.some(({ status }) => status !== 'completed') : started.has(number) || (await github.going(head, `#${number}`))
        if (!waits) continue
        // One that would not be merged after its CI either holds nothing back.
        if (judged.draft && (await works(judged))) continue
        stop = `#${number} was joined with ${BASE} and waits for its CI`
      } catch (error) {
        stop = `whether #${number} was joined and waits for its CI is not known: ${failed(error)}`
      }
      break
    }
  for (const { why, ...judged } of stale) {
    const { number, head } = judged
    progress.at = number
    if ((stop ??= over())) {
      tell(number, head, 'wait', `${stop}; ${why}`)
      continue
    }
    const first = `#${number} is joined first`
    try {
      const no = await against(judged)
      if (no) {
        tell(number, head, 'wait', `${no}; ${why}`)
        continue
      }
    } catch (error) {
      tell(number, head, 'wait', `not joined: ${failed(error)}`)
      continue
    }
    if (!acts) {
      tell(number, head, 'join', why)
      stop = first
      continue
    }
    try {
      await gh('the join', ['api', '--method', 'PUT', `repos/${repository}/pulls/${number}/update-branch`, '-f', `expected_head_sha=${head}`])
      tell(number, head, 'joined', why)
      stop = first
    } catch (error) {
      const { message } = error as Error
      // With this status GitHub says that it did nothing: a conflict, or a head that moved.
      const refused = message.includes('(HTTP 422)')
      tell(number, head, 'wait', `not joined${refused ? '' : ', as far as is known'}: ${refused ? message : failed(error)}`)
      if (!refused) stop = `whether #${number} was joined is not known`
    }
  }
  return whole
}

/** One run. The exit status is 0 when everything could be read and done. `gate` and `limits` are for a test. */
export async function merge(args: string[], { gate = GATE, limits = LIMITS }: { gate?: string; limits?: typeof LIMITS } = {}): Promise<number> {
  const acts = args[0] === '--merge'
  const [checkout, ...more] = acts ? args.slice(1) : args
  if (!checkout || checkout.startsWith('-') || more.length) {
    console.error(USAGE)
    return 1
  }
  const progress: Progress = { step: 'the start' }
  const unknown = () => `during ${progress.step}${progress.at === undefined ? '' : ` for #${progress.at}`}; what that step did is not known`
  endTogether((signal) => say(`stopped by ${signal}, ${unknown()}`))
  setTimeout(() => {
    say(`stopped after ${limits.total} s, ${unknown()}`)
    process.exit(1)
  }, limits.total * 1000).unref()

  const setup: Setup = { checkout: resolve(checkout), gate, seconds: (step) => limits[step] }
  let held: Awaited<ReturnType<typeof lock>>
  try {
    const github = await reader(setup, progress)
    if (acts) {
      progress.step = 'the wait for the lock of the merges'
      held = await lock(github.repository, limits.lock)
      if (!held) throw new Error(`the lock of the merges of this repository was not free after ${limits.lock} s, and nothing was written`)
    }
    const answers: Answers = []
    const whole = await pass(github, progress, limits.pass, acts, answers)
    leave(github.repository, answers)
    return whole ? 0 : 1
  } catch (error) {
    console.error(`merge: ${(error as Error).message.replace(/\p{C}/gu, '\uFFFD')}`)
    return 1
  } finally {
    held?.close()
  }
}
