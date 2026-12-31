/**
 * One pass over the open pull requests into `dev`: merges at most one that the gate answers `merge` for, or else joins `dev`
 * into at most one. Before a join it starts the CI of each that lacks nothing else.
 */
import { writeSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BASE, endTogether, lock, reader, type Progress, type Reader, type Setup } from './programs.ts'
import { changed, heldBy, squash, type Judged } from './squash.ts'
import { start, startedHead } from './start.ts'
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
/** The gate's line for a head on which `check` did not run. */
const unrun = (head: string) => `missing: the check \`check\` did not run on ${head}`
/** The line it adds for such a head once `dev` moved. The run of `check` that is missing mends it too. */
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

/** One line on standard output, with nothing in it that a terminal acts on. A reader that went away stops nothing. */
function say(line: string): void {
  try {
    writeSync(1, `${line.slice(0, LINE).replace(/\p{C}/gu, '\uFFFD')}\n`)
  } catch {}
}

/** By these two a later run knows the comment of this program for a head. */
const TITLE = '**Merge program (`packages/merge`)**'
const judgedHead = (head: string) => `the gate answered \`merge\` for head \`${head}\``
const minute = () => new Date().toISOString().slice(0, 19).replace('T', ' ')
const startOf = (head: string) => `${TITLE}

At ${minute()} UTC the program makes this pull request a draft and then ready again, ${startedHead(head)}. If it stays a draft, a later run marks it ready.
`
/** The most characters of the reasons in a comment: GitHub takes 65,536 in all. */
const SHOWN = 60_000
function commentOf(head: string, reasons: string[]): string {
  let size = 0
  const lines = reasons.map((one) => one.slice(0, LINE))
  const shown = lines.filter((one) => (size += one.length + 1) <= SHOWN)
  if (shown.length < lines.length) shown.push(`and ${lines.length - shown.length} more`)
  return `${TITLE}

At ${minute()} UTC ${judgedHead(head)}, and for that head alone:

\`\`\`text
${shown.join('\n')}
\`\`\`

This comment does not say that the pull request was merged.
`
}

/** Judge every open pull request, and with `acts` do what follows. Whether everything could be read and done. */
async function pass(github: Reader, progress: Progress, limit: number, acts: boolean): Promise<boolean> {
  const { repository, gh } = github
  const end = Date.now() + limit * 1000
  const over = () => (Date.now() > end ? `the ${limit} s for judging were over` : undefined)
  let whole = true
  const failed = (error: unknown): string => {
    whole = false
    return (error as Error).message
  }
  const tell = (number: number, head: string, what: string, why: string) => say(`#${number} ${head} ${what}: ${why}`)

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

  /** Why a draft is left alone for its Works. `ready`: it was ready before this program made it a draft. */
  const works = ({ url, branch }: Pick<Candidate, 'url' | 'branch'>, ready = false): Promise<string | undefined> => {
    progress.step = 'the read of its Works'
    return atWork(url, branch, ready).catch((error: Error) => {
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
   * label is read last. `begun` is given for a start of CI: whether a run began one for this head.
   */
  const against = async (judged: Candidate, begun?: boolean): Promise<string | undefined> => {
    const { number, head, draft } = judged
    const why = draft ? await works(judged, begun) : undefined
    if (why) return why
    if ((stop = await github.red())) return stop
    const starts = begun !== undefined
    const status = starts ? ((await github.checks(head, `#${number}`))[0]?.status ?? (await github.going(head, `#${number}`))) : undefined
    if (status) return `\`check\` is ${status} on the head since it was judged`
    const pull = await github.view(number)
    return changed(pull, judged) ?? (starts && draft && !pull.isDraft ? 'someone marked it ready since it was judged' : undefined)
  }

  /** Whether a run wrote a comment with these words. A stranger can write the same words, and is not heard. */
  const said = async (number: number, words: string): Promise<boolean> => {
    // Each kind of author once: a few short rows, however many comments there are and however long.
    const authors = `[.comments[] | select(.body | startswith(${JSON.stringify(TITLE)}) and contains(${JSON.stringify(words)})) | {viewerDidAuthor, authorAssociation}] | unique`
    const found = JSON.parse(
      await gh('the read of the comments', ['pr', 'view', String(number), '--repo', repository, '--json', 'comments', '--jq', authors]),
    ) as Author[]
    return found.some(({ viewerDidAuthor, authorAssociation }) => viewerDidAuthor || ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(authorAssociation))
  }

  const stale: (Candidate & { why: string })[] = []
  const lacking: Candidate[] = []
  const unstarted: { judged: Candidate; why: string }[] = []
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
      if (await said(number, judgedHead(head)))
        tell(number, head, 'wait', `an earlier run tried this head, and a Coordinator looks at why it is not merged; ${why}`)
      else if (answer === 'ask') tell(number, head, 'ask', why)
      else if (answer === 'not-yet') {
        const missing = reasons.filter((one) => one.startsWith('missing: '))
        if (missing.length === 1 && OUTDATED.test(missing[0]!)) {
          // The join is a commit on the head branch.
          if (['main', BASE].includes(branch)) tell(number, head, 'wait', `not joined: its head branch is ${branch}, which only merges write to; ${why}`)
          else stale.push({ number, url, head, draft, branch, why })
        } else {
          const others = missing.filter((one) => one !== unrun(head))
          // `dev` may move after a run that left a ready one a draft: without the mark that is still due it would stay one.
          const due = draft && others.length === 1 && BEHIND.test(others[0]!) && (await said(number, startedHead(head)))
          const judged = { number, url, head, draft, branch }
          lacking.push(judged)
          if (others.length < missing.length && (!others.length || due)) unstarted.push({ judged, why })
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

  // A merge goes before a start, whose run it could put out of date.
  for (const { judged, why } of unstarted) {
    const { number, head } = judged
    progress.at = number
    if ((stop ??= over())) {
      tell(number, head, 'wait', `${stop}; ${why}`)
      continue
    }
    try {
      const begun = await said(number, startedHead(head))
      const no = await against(judged, begun)
      if (no) tell(number, head, 'wait', `${no}; ${why}`)
      else if (!acts) tell(number, head, 'start', why)
      else {
        const failure = await start(github, judged, begun, startOf(head))
        if (failure) throw new Error(failure)
        // As a ready one it is held to no Work below.
        judged.draft = false
        tell(number, head, 'started', why)
      }
    } catch (error) {
      tell(number, head, 'wait', `not started: ${failed(error)}`)
    }
  }

  // A merge goes before a join too.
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
        if (runs.length && runs.every(({ status }) => status === 'completed')) continue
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
    return (await pass(github, progress, limits.pass, acts)) ? 0 : 1
  } catch (error) {
    console.error(`merge: ${(error as Error).message.replace(/\p{C}/gu, '\uFFFD')}`)
    return 1
  } finally {
    held?.close()
  }
}
