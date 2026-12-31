/** One merge, once the gate answered for a head: the comment, the ready mark of a draft, the merge call, and what became of it. */
import { BASE, NotStarted, type Pull, type Reader } from './programs.ts'

/** How often the pull request is read after the merge call, until one read answers, and the milliseconds between two reads. */
const READS = 3
const PAUSE = 1000
/** What `gh` says when GitHub refused a merge. A failure that says none of this can have reached GitHub and still go through. */
const REFUSED = /(Head|Base) branch was modified|is not mergeable|is still a draft|base branch policy prohibits/i
/** What `gh pr ready` says, with success, of one that is no draft: it changed nothing. */
const ALREADY = /is already "ready for review"/

/** Why a label keeps a pull request back. */
export const heldBy = (labels: { name: string }[]): string | undefined =>
  labels.some(({ name }) => name.toLowerCase() === 'hold') ? 'the label `hold` keeps it back' : undefined

/** What was judged. `draft`: it was one then, and may still be. */
export interface Judged {
  number: number
  head: string
  draft: boolean
}

/** Why a pull request may not be written to after all: someone else may have acted since it was judged. */
export function changed(pull: Pull, { head, draft }: Judged): string | undefined {
  if (pull.state !== 'OPEN') return `the pull request is ${pull.state.toLowerCase()}`
  if (pull.isDraft && !draft) return 'the pull request is a draft again'
  if (pull.baseRefName !== BASE) return `the pull request goes into ${pull.baseRefName}, not ${BASE}`
  if (pull.headRefOid !== head) return `the head is now ${pull.headRefOid}`
  return heldBy(pull.labels)
}

/** Write the comment, or say why it is not seen to be written, and with `unsent` what was not done for that. */
export async function record({ repository, gh }: Reader, number: number, comment: string, unsent: string): Promise<string | undefined> {
  const written = Date.now()
  try {
    await gh('gh pr comment', ['pr', 'comment', String(number), '--repo', repository, '--body-file', '-'], comment)
  } catch (error) {
    const failure = `${unsent}: ${(error as Error).message}`
    if (error instanceof NotStarted) return failure
    // The reply may be lost after the comment was written. An hour back, for a clock that differs from GitHub's. One
    // page: the first 100 comments changed since then.
    const since = new Date(written - 3_600_000).toISOString()
    try {
      const found = JSON.parse(
        await gh('the read of the comments', ['api', '--method', 'GET', `repos/${repository}/issues/${number}/comments?per_page=100&since=${since}`]),
      ) as { body: string }[]
      if (!found.some(({ body }) => body.replace(/\r\n/g, '\n').trim() === comment.trim())) return `the comment was not seen to be written, so ${failure}`
    } catch (unread) {
      return `whether the comment was written is not known, so ${failure}; ${(unread as Error).message}`
    }
  }
  return undefined
}

/**
 * Mark it ready, or with `undo` make it a draft. `sent`: this program may have changed it, and did not find it ready.
 * `failure`: the call failed, and GitHub, read after it, does not show the change.
 */
export async function mark({ repository, call, view }: Reader, number: number, undo = false): Promise<{ sent: boolean; failure?: string }> {
  const more = undo ? ['--undo'] : []
  try {
    const { err } = await call(['gh pr ready', ...more].join(' '), ['pr', 'ready', String(number), '--repo', repository, ...more])
    return { sent: !ALREADY.test(err) }
  } catch (error) {
    // The reply may be lost after the change was made.
    const after = await view(number).catch(() => undefined)
    return { sent: !(error instanceof NotStarted), ...(after?.isDraft === undo ? {} : { failure: (error as Error).message }) }
  }
}

/** `ok`: it is merged as it was judged. `merged` is `unknown` when it can still go through, or GitHub could not be asked. */
export interface Outcome {
  ok: boolean
  merged: boolean | 'unknown'
  reason?: string
}

/** Merge exactly the judged head. The caller holds the lock and has just looked at the pull request. */
export async function squash(github: Reader, judged: Judged, comment: string): Promise<Outcome> {
  const { repository, gh, view, red } = github
  const { number, head } = judged
  const of = [String(number), '--repo', repository]
  /** Whether this run made the draft ready: not when `gh` found it so. */
  let marked = false
  /** Whether the merge call was made, so that the merge may still go through. */
  let sent = false

  /** Read the pull request again, with the outcome when nothing more is to be sent. */
  const look = async (): Promise<{ pull: Pull; stop?: Outcome }> => {
    const pull = await view(number)
    if (pull.state === 'MERGED') {
      const other = pull.headRefOid !== head ? `, at the head ${pull.headRefOid}, not ${head}` : pull.baseRefName !== BASE ? `, into ${pull.baseRefName}` : ''
      return { pull, stop: { ok: !other, merged: true, reason: `it was merged already${other}` } }
    }
    const why = changed(pull, judged)
    return { pull, ...(why === undefined ? {} : { stop: { ok: false, merged: false, reason: why } }) }
  }
  /** Read `check` on `dev` too, before what cannot be taken back. */
  const still = async (): Promise<{ pull: Pull; stop?: Outcome }> => {
    const why = await red()
    const found = await look()
    return found.stop || why === undefined ? found : { ...found, stop: { ok: false, merged: false, reason: why } }
  }
  /** The outcome when a step before the merge failed: what the pull request is now, read once more. */
  const stopped = async (reason: string): Promise<Outcome> => {
    try {
      const { stop } = await look()
      return stop ? { ...stop, reason: `${stop.reason}; ${reason}` } : { ok: false, merged: false, reason }
    } catch (error) {
      return { ok: false, merged: 'unknown', reason: `${reason}; and whether it was merged cannot be read: ${(error as Error).message}` }
    }
  }

  /** How often anyone marked it ready, to compare with another count, or `unread`. */
  const marks = (unread: number): Promise<number> => {
    const asked = ['api', '--paginate', `repos/${repository}/issues/${number}/events?per_page=100`, '--jq', '.[] | select(.event == "ready_for_review") | .id']
    return gh('the read of the ready marks', asked).then(
      (ids) => ids.split('\n').length,
      () => unread,
    )
  }
  let before = 0

  const carry = async (): Promise<Outcome> => {
    // Before the merge call, so that no merge is without its record, and a later run knows the head for a tried one.
    const unwritten = await record(github, number, comment, 'no merge was sent')
    if (unwritten) return stopped(unwritten)
    if (judged.draft) before = await marks(Infinity)
    let { pull, stop } = await still()
    if (stop) return stop
    if (pull.isDraft) {
      const { sent: changes, failure } = await mark(github, number)
      marked = changes
      if (failure) return stopped(failure)
      // Right before the merge: only the head is a condition of the call.
      stop = (await still()).stop
      if (stop) return stop
    }

    let failure: string | undefined
    sent = true
    try {
      await gh('gh pr merge', ['pr', 'merge', ...of, '--squash', '--match-head-commit', head])
    } catch (error) {
      failure = (error as Error).message
      if (error instanceof NotStarted) {
        sent = false
        return stopped(failure)
      }
    }
    for (let reads = 1; ; reads++) {
      try {
        pull = await view(number)
        break
      } catch (error) {
        if (reads === READS)
          return {
            ok: false,
            merged: 'unknown',
            reason: `${failure ?? 'the merge was sent'}; and what became of it cannot be read: ${(error as Error).message}`,
          }
        await new Promise((resolve) => setTimeout(resolve, PAUSE))
      }
    }
    if (pull.state === 'MERGED' && pull.headRefOid === head)
      return pull.baseRefName === BASE ? { ok: true, merged: true } : { ok: false, merged: true, reason: `it was merged into ${pull.baseRefName}, not ${BASE}` }
    // What GitHub did not clearly refuse can still go through.
    const merged = pull.state === 'MERGED' || (pull.state === 'OPEN' && !(failure && REFUSED.test(failure)) ? 'unknown' : false)
    const moved = pull.headRefOid === head ? '' : `; the head is now ${pull.headRefOid}`
    const pending = merged === 'unknown' ? '; it is still open, and may still be merged' : ''
    return {
      ok: false,
      merged,
      reason: `${failure ?? 'gh pr merge ended without a failure'}; GitHub, read after it, does not say that this head was merged${moved}${pending}`,
    }
  }

  // Whatever fails before the merge call, the mark is taken back below.
  const outcome = await carry().catch((error: Error) => stopped(error.message))
  // A draft that this run marked and did not merge is a draft again: the mark would hold for any later head. Nothing is sent
  // where the merge may still go through, nor to one that is closed or that someone else made a draft.
  if (!marked || outcome.merged === true) return outcome
  const and = (more: string): Outcome => ({ ...outcome, reason: `${outcome.reason}; ${more}` })
  if (sent && outcome.merged === 'unknown') return and('`gh pr ready` was sent and is not undone')
  const undo = async (failure?: string): Promise<Outcome> => {
    const { pull, stop } = await look()
    if (stop?.merged) return { ...stop, reason: `${stop.reason}; ${outcome.reason}` }
    if (pull.state !== 'OPEN') return and('`gh pr ready` was sent and is not undone')
    if (pull.isDraft) return outcome
    if (failure) return and(`it is still ready: ${failure}`)
    if ((await marks(0)) > before + 1) return and('someone marked it ready anew, so it stays ready')
    await gh('gh pr ready --undo', ['pr', 'ready', ...of, '--undo'])
    return outcome
  }
  try {
    return await undo()
  } catch (error) {
    // Only the reply may be lost, and someone else may have merged.
    const failure = (error as Error).message
    return undo(failure).catch(() => and(`it is still ready: ${failure}`))
  }
}
