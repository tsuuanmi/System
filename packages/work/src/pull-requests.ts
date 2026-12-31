/**
 * The state of the recorded pull requests. For the report and the cleaning the git host is asked for their numbers, many
 * in one call, so the age of a pull request does not matter and the calls stay few. For the shows of single Works, what
 * was read is held a while.
 */
import type { WorkView } from '@system/api'
import { pullRequestStates as statesOf, readPullRequest, type PullRequestState as Answered } from './publish.ts'
import type { PullRequestState } from './report.ts'

/** The most pull requests one call asks for, and the most calls at once. */
const NUMBERS = 100
const AT_ONCE = 5
/** The time for all calls together: a client waits 30 seconds for its answer, and one call has 10. */
const LIMIT_MS = 20_000

function stateOf({ state, mergedAt }: Answered): PullRequestState {
  if (state !== 'merged') return { state }
  if (mergedAt && !Number.isNaN(Date.parse(mergedAt))) return { state, mergedAt }
  return { state: 'unknown', reason: 'the git host gave no time, or one that is no time, for the merge' }
}

/** The state of the pull request each Work recorded, by the ID of the Work. One the git host does not name, whose call fails, or that has no answer within the limit, is unknown. */
export async function pullRequestStates(views: WorkView[]): Promise<Map<string, PullRequestState>> {
  const states = new Map<string, PullRequestState>()
  const parts = [...Map.groupBy(views, (view) => view.publication!.repository!)].flatMap(([repository, works]) => {
    const numbers = [...Map.groupBy(works, (view) => view.publication!.number!)]
    return Array.from({ length: Math.ceil(numbers.length / NUMBERS) }, (_, n) => ({ repository, asked: numbers.slice(n * NUMBERS, (n + 1) * NUMBERS) }))
  })
  const give = ({ asked }: (typeof parts)[number], stateFor: (number: number) => PullRequestState) => {
    for (const [number, works] of asked) for (const { id } of works) states.set(id, stateFor(number))
  }
  const ask = async (part: (typeof parts)[number]) => {
    const { repository, asked } = part
    let stateFor: (number: number) => PullRequestState
    try {
      const answered = await statesOf(
        repository,
        asked.map(([number]) => number),
      )
      stateFor = (number) => {
        const pr = answered.get(number)
        return pr ? stateOf(pr) : { state: 'unknown', reason: `the git host did not name pull request ${number} of ${repository}` }
      }
    } catch (error) {
      stateFor = () => ({ state: 'unknown', reason: error instanceof Error ? error.message : String(error) })
    }
    give(part, stateFor)
  }
  for (const part of parts) give(part, () => ({ state: 'unknown', reason: `the git host did not answer for all pull requests in ${LIMIT_MS / 1000} s` }))
  let over = false
  const limit = Promise.withResolvers<void>()
  const timer = setTimeout(() => {
    over = true
    limit.resolve()
  }, LIMIT_MS)
  for (let n = 0; n < parts.length && !over; n += AT_ONCE) await Promise.race([limit.promise, Promise.all(parts.slice(n, n + AT_ONCE).map(ask))])
  clearTimeout(timer)
  // A call still open at the limit ends later, and what it then sets reaches no caller.
  return new Map(states)
}

/** How long a pull request that is not merged is held, from the start of its read. */
const HELD_MS = 60_000

/** Reads of pull requests that many Works name: a merged one is read once, any other at most once in `HELD_MS` unless it is dropped, and a failed read is not held. */
export function heldPullRequests() {
  type Read = { at: number; merged?: true; pr: ReturnType<typeof readPullRequest> }
  const held = new Map<string, Read>()
  const keyOf = (repository: string, number: number) => `${repository}#${number}`
  return {
    read(repository: string, number: number): Read['pr'] {
      const key = keyOf(repository, number)
      const last = held.get(key)
      // The distance, so that a clock set back holds nothing longer.
      if (last && (last.merged || Math.abs(Date.now() - last.at) < HELD_MS)) return last.pr
      const read: Read = { at: Date.now(), pr: readPullRequest(repository, number) }
      held.set(key, read)
      read.pr.then(
        ({ state }) => {
          if (state === 'MERGED') read.merged = true
        },
        () => {
          if (held.get(key) === read) held.delete(key)
        },
      )
      return read.pr
    },
    /** The pull request may have changed: the next read asks again, unless it is merged. */
    drop(repository: string, number: number): void {
      const key = keyOf(repository, number)
      if (!held.get(key)?.merged) held.delete(key)
    },
  }
}
