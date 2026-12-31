/** The start of the CI of one pull request: CI runs when a draft is marked ready, so one that is ready is made a draft before. */
import type { Reader } from './programs.ts'
import { changed, mark, record, type Judged } from './squash.ts'

/** By these words of its comment a later run knows a draft that this program made of a ready one. */
export const startedHead = (head: string) => `to start CI for head \`${head}\``

/**
 * Start CI for exactly the judged head, or say why it was not. The caller holds the lock and has just looked at the pull
 * request. `begun`: the comment for this head is there. Without `draft` the pull request was ready.
 */
export async function start(github: Reader, judged: Judged, begun: boolean, comment: string): Promise<string | undefined> {
  const { number, head, draft } = judged
  if (draft) return (await mark(github, number)).failure
  /** Read `check` on `dev` and the pull request again, right before a write. */
  const still = async (now: Judged) => (await github.red()) ?? changed(await github.view(number), now)

  // Before the undo, so that a run that is cut short after it leaves a draft that the next run knows.
  const no = (begun ? undefined : await record(github, number, comment, 'nothing was changed')) ?? (await still(judged))
  if (no) return no
  const undone = await mark(github, number, true)
  const why = undone.failure ?? (await still({ ...judged, draft: true }).catch((error: Error) => error.message)) ?? (await mark(github, number)).failure
  return why && `${why}; it may be a draft now, which a later run marks ready while its head is ${head} and it lacks nothing but CI`
}
