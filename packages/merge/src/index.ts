/**
 * One pass over the open pull requests into `dev`: merges at most one that the gate answers `merge` for, or else joins `dev`
 * into at most one. It reuses what the merge command of `ui` starts its programs, holds its lock and merges with.
 */
import { writeSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BASE, endTogether, lock, perform, reader, SECONDS, type Progress, type Setup } from '@system/ui/approve'

const USAGE = 'usage: merge [--merge] <checkout>'
/** The gate of the same release: never one of the checkout or of a pull request. */
const GATE = join(import.meta.dirname, '..', '..', 'gate', 'bin', 'gate.ts')
/** The seconds each step may take, those after which no further pull request is judged, and those after which the run ends. */
export const LIMITS = { ...SECONDS, gate: 120, lock: 120, pass: 480, total: 900 }
/** How many open pull requests are asked for. */
const MOST = 1000
/** The most characters of a line. */
const LINE = 1000
/** The gate's line for a run of `check` that no longer covers the join with `dev`. */
const OUTDATED = new RegExp(`^missing: the run of \`check\` tested the join with ${BASE} [0-9a-f]{40}, which is out of date: `)

interface Listed {
  number: number
  isDraft: boolean
  baseRefName: string
  headRefName: string
  headRefOid: string
  isCrossRepository: boolean
}
interface Author {
  viewerDidAuthor: boolean
  authorAssociation: string
}
type Reader = Awaited<ReturnType<typeof reader>>
/** Where the run is, for a stop halfway: `at` is the pull request. */
type Place = Progress & { at?: number }

/** One line on standard output, with nothing in it that a terminal acts on. A reader that went away stops nothing. */
function say(line: string): void {
  try {
    writeSync(1, `${line.slice(0, LINE).replace(/\p{C}/gu, '\uFFFD')}\n`)
  } catch {}
}

/** By these two a later run knows the comment of this program for a head. */
const TITLE = '**Merge program (`packages/merge`)**'
const judgedHead = (head: string) => `the gate answered \`merge\` for head \`${head}\``
const commentOf = (head: string, reasons: string[]): string => `${TITLE}

At ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC ${judgedHead(head)}, and for that head alone:

\`\`\`text
${reasons.map((one) => one.slice(0, LINE)).join('\n')}
\`\`\`

This comment does not say that the pull request was merged.
`

/** Judge every ready pull request, and with `acts` do what follows. Whether everything could be read and done. */
async function pass(github: Reader, setup: Setup, progress: Place, limit: number, acts: boolean): Promise<boolean> {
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
      'number,isDraft,baseRefName,headRefName,headRefOid,isCrossRepository',
    ]),
  ) as Listed[]
  if (open.length >= MOST) {
    whole = false
    say(`only the newest ${MOST} open pull requests were read`)
  }
  const ready = open.filter((pull) => !pull.isDraft).sort((a, b) => a.number - b.number)
  const drafts = open.length - ready.length
  say(`${drafts} draft${drafts === 1 ? '' : 's'}, not touched`)

  /** Why nothing more may be merged or joined in this run. */
  let stop = await github.red().catch(failed)
  if (stop) say(`nothing is merged or joined: ${stop}`)

  /** Why a pull request may not be written to after all. The gate took a while, and someone else may have acted. */
  const changed = async (number: number, head: string): Promise<string | undefined> => {
    const pull = await github.view(number)
    if (pull.state !== 'OPEN') return `the pull request is ${pull.state.toLowerCase()}`
    if (pull.isDraft) return 'the pull request is a draft again'
    if (pull.baseRefName !== BASE) return `the pull request goes into ${pull.baseRefName}, not ${BASE}`
    if (pull.headRefOid !== head) return `the head is now ${pull.headRefOid}`
    return (stop = await github.red())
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

  const stale: { number: number; head: string; why: string }[] = []
  const lacking: { number: number; head: string }[] = []
  for (const { number, headRefOid, baseRefName, headRefName, isCrossRepository } of ready) {
    progress.at = number
    let head = headRefOid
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
      const late = over()
      if (late) throw new Error(late)
      const { answer, reasons, ...judged } = await github.gate(number)
      head = judged.head
      const why = `the gate answers ${answer}: ${reasons.join('; ')}`
      // Before all else: a join would make a new head of it, which the next run tries again.
      if (await tried(number, head)) tell(number, head, 'wait', `an earlier run tried this head, and a Coordinator looks at why it is not merged; ${why}`)
      else if (answer === 'ask') tell(number, head, 'ask', why)
      else if (answer === 'not-yet') {
        const missing = reasons.filter((one) => one.startsWith('missing: '))
        if (missing.length === 1 && OUTDATED.test(missing[0]!)) {
          // The join is a commit on the head branch.
          if (['main', BASE].includes(headRefName))
            tell(number, head, 'wait', `not joined: its head branch is ${headRefName}, which only merges write to; ${why}`)
          else stale.push({ number, head, why })
        } else {
          lacking.push({ number, head })
          tell(number, head, 'wait', why)
        }
      } else if (!reasons.length || !reasons.every((one) => one.startsWith('met: '))) throw new Error('the gate answers merge with reasons that do not say so')
      else if (stop) tell(number, head, 'wait', `${stop}; ${why}`)
      else if (!acts) {
        tell(number, head, 'merge', why)
        stop = `#${number} goes first, and \`check\` has to succeed on the ${BASE} it makes`
      } else {
        const against = await changed(number, head)
        if (against) {
          tell(number, head, 'wait', `${against}; ${why}`)
          continue
        }
        const reply = await perform(setup, { do: 'merge', number, head, answer: 'merge', reasons }, new Date(), progress, {
          records: 'the decision of the merge program',
          comment: commentOf(head, reasons),
        })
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
      lacking.push({ number, head })
      tell(number, head, 'wait', `not judged: ${failed(error)}`)
    }
  }

  // A merge goes before a join, which it could put out of date.
  if (stale.length)
    for (const { number, head } of lacking) {
      if ((stop ??= over())) break
      progress.at = number
      try {
        const { parents } = JSON.parse(await gh('the read of a head', ['api', '--method', 'GET', `repos/${repository}/git/commits/${head}`])) as {
          parents: unknown[]
        }
        if (parents.length < 2) continue
        const runs = await github.checks(head, `#${number}`)
        if (runs.length && runs.every(({ status }) => status === 'completed')) continue
        stop = `#${number} was joined with ${BASE} and waits for its CI`
      } catch (error) {
        stop = `whether #${number} was joined and waits for its CI is not known: ${failed(error)}`
      }
      break
    }
  for (const { number, head, why } of stale) {
    progress.at = number
    if ((stop ??= over())) {
      tell(number, head, 'wait', `${stop}; ${why}`)
      continue
    }
    const first = `#${number} is joined first`
    if (!acts) {
      tell(number, head, 'join', why)
      stop = first
      continue
    }
    try {
      const against = await changed(number, head)
      if (against) {
        tell(number, head, 'wait', `${against}; ${why}`)
        continue
      }
    } catch (error) {
      tell(number, head, 'wait', `not joined: ${failed(error)}`)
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
  const progress: Place = { step: 'the start' }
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
    return (await pass(github, setup, progress, limits.pass, acts)) ? 0 : 1
  } catch (error) {
    console.error(`merge: ${(error as Error).message.replace(/\p{C}/gu, '\uFFFD')}`)
    return 1
  } finally {
    held?.close()
  }
}
