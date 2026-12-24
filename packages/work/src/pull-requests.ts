/**
 * The state of the recorded pull requests for the report and the cleaning. The git host is asked for their numbers, many
 * in one call, so the age of a pull request does not matter and the calls stay few.
 */
import type { WorkView } from '@system/api'
import { pullRequestStates as statesOf, type PullRequestState as Answered } from './publish.ts'
import type { PullRequestState } from './report.ts'

/** The most pull requests one call asks for, and the most calls at once: an operation of the Host has 30 seconds, and a call 10. */
const NUMBERS = 100
const AT_ONCE = 5

function stateOf({ state, mergedAt }: Answered): PullRequestState {
  if (state !== 'merged') return { state }
  if (mergedAt && !Number.isNaN(Date.parse(mergedAt))) return { state, mergedAt }
  return { state: 'unknown', reason: 'the git host gave no time, or one that is no time, for the merge' }
}

/** The state of the pull request each Work recorded, by the ID of the Work. One the git host does not name, or whose call fails, is unknown. */
export async function pullRequestStates(views: WorkView[]): Promise<Map<string, PullRequestState>> {
  const states = new Map<string, PullRequestState>()
  const parts = [...Map.groupBy(views, (view) => view.publication!.repository!)].flatMap(([repository, works]) => {
    const numbers = [...Map.groupBy(works, (view) => view.publication!.number!)]
    return Array.from({ length: Math.ceil(numbers.length / NUMBERS) }, (_, n) => ({ repository, asked: numbers.slice(n * NUMBERS, (n + 1) * NUMBERS) }))
  })
  const ask = async ({ repository, asked }: (typeof parts)[number]) => {
    let stateFor: (number: number) => PullRequestState
    try {
      const answered = await statesOf(repository, asked.map(([number]) => number))
      stateFor = (number) => {
        const pr = answered.get(number)
        return pr ? stateOf(pr) : { state: 'unknown', reason: `the git host did not name pull request ${number} of ${repository}` }
      }
    } catch (error) {
      stateFor = () => ({ state: 'unknown', reason: error instanceof Error ? error.message : String(error) })
    }
    for (const [number, works] of asked) for (const { id } of works) states.set(id, stateFor(number))
  }
  for (let n = 0; n < parts.length; n += AT_ONCE) await Promise.all(parts.slice(n, n + AT_ONCE).map(ask))
  return states
}
