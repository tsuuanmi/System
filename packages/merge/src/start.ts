/** The start of the CI of one pull request: CI runs when a draft is marked ready, so one that is ready is made a draft before. */
import type { Reader } from './programs.ts'
import { changed, mark, type Judged } from './squash.ts'

/** Start CI for exactly the judged head, or say why it was not. The caller holds the lock and has just looked at the pull request. */
export async function start(github: Reader, judged: Judged): Promise<string | undefined> {
  const { number, draft } = judged
  if (draft) return (await mark(github, number)).failure
  const { failure } = await mark(github, number, true)
  if (failure) return `${failure}; look whether it is a draft now`
  /** Mark it ready again, when it may still be written to. */
  const again = async (): Promise<string | undefined> => {
    try {
      return (await github.red()) ?? changed(await github.view(number), { ...judged, draft: true }) ?? (await mark(github, number)).failure
    } catch (error) {
      return (error as Error).message
    }
  }
  const why = (await again()) && (await again())
  return why && `${why}; it is a draft now, and a person marks it ready`
}
