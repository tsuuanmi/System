/**
 * The state of the recorded pull requests for the report. The git host is asked for one list of each repository, so the
 * time a report takes does not grow with the number of its pull requests.
 */
import { z } from 'zod'
import type { WorkView } from '@system/api'
import { ghRun } from './publish.ts'
import type { PullRequestState } from './report.ts'

/** The most pull requests of one repository the list holds, the newest first; one that is older is unknown. */
const limit = 1000
const listSchema = z.array(z.object({ number: z.number().int().positive(), state: z.enum(['OPEN', 'CLOSED', 'MERGED']), mergedAt: z.string().nullable().optional() }))
type Listed = z.infer<typeof listSchema>[number]

const list = async (repository: string) => new Map(listSchema.parse(JSON.parse(
  await ghRun(['pr', 'list', '--repo', repository, '--state', 'all', '--limit', String(limit), '--json', 'number,state,mergedAt']),
)).map((pr) => [pr.number, pr]))

function stateOf(pr: Listed): PullRequestState {
  if (pr.state !== 'MERGED') return { state: pr.state === 'CLOSED' ? 'closed' : 'open' }
  if (pr.mergedAt && !Number.isNaN(Date.parse(pr.mergedAt))) return { state: 'merged', mergedAt: pr.mergedAt }
  return { state: 'unknown', reason: 'the git host gave no time, or one that is no time, for the merge' }
}

/** The state of the pull request each Work recorded, by the ID of the Work. A pull request the list does not hold is unknown. */
export async function pullRequestStates(views: WorkView[]): Promise<Map<string, PullRequestState>> {
  const states = new Map<string, PullRequestState>()
  const repositories = Map.groupBy(views, (view) => view.publication!.repository!)
  await Promise.all([...repositories].map(async ([repository, works]) => {
    try {
      const listed = await list(repository)
      for (const view of works) {
        const number = view.publication!.number!
        const pr = listed.get(number)
        states.set(view.id, pr ? stateOf(pr) : { state: 'unknown', reason: `the git host did not name pull request ${number} of ${repository} among the ${limit} newest` })
      }
    } catch (error) {
      for (const view of works) states.set(view.id, { state: 'unknown', reason: error instanceof Error ? error.message : String(error) })
    }
  }))
  return states
}
