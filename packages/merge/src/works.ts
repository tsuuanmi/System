/** What the Host says of the Works of a draft. */
import { everyWork, operations, type Input, type OperationName, type Result } from '@system/api'
import { workNamed } from '@system/api/evidence'
import { call, hostHome, socketPath } from '@system/api/socket'

/** The first version of the Workflow `development` whose Task can ask for no review. One that did not ask so pins the step. */
const LEVELS = 15

/** An answer of another form is none: a record without its fields would read as one that holds nothing back. */
const ask = async <N extends OperationName>(name: N, params: Input<N>): Promise<Result<N>> =>
  operations[name].result.parse(await call(socketPath(hostHome()), name, params)) as Result<N>

/**
 * Why a draft is left alone: no Work of this Host opened it, that Work, a repair or a review of it still runs, or no review of
 * it succeeded, its Work's own or a `review` Work, though its Task did not ask for none: the gate asks none for ordinary
 * documents. The branch that the Host makes names the Work, and its record has to say that it opened the pull request: one that
 * it only found there is `found`, and a try with a `comment` opened that comment. One that was `ready` before this program made
 * it a draft needs neither that Work nor a review, as a ready one does not.
 */
export async function atWork(url: string, branch: string, ready = false): Promise<string | undefined> {
  const here = (address?: string) => address?.toLowerCase() === url.toLowerCase()
  const name = workNamed(branch)
  const rows = await everyWork((params) => ask('work.list', params))
  let opener: string | undefined
  let reviewed = false
  for (const { id } of name ? rows.filter((row) => row.id.startsWith(name)) : []) {
    const { status, workflow, steps, repairs, publication } = await ask('work.show', { work: id })
    if (repairs !== undefined || !publication?.attempts.some((one) => one.outcome === 'opened' && !one.comment && here(one.url))) continue
    opener = id
    // The step right after a Check reads the change.
    const reads = steps.filter((_, at) => steps[at - 1]?.kind === 'check')
    reviewed = status === 'succeeded' && (reads.some(({ state }) => state === 'succeeded') || (!reads.length && workflow.version >= LEVELS))
  }
  if (!opener && !ready) return 'no Work of this Host opened it, so a Coordinator marks it ready'
  for (const { id } of rows.filter(({ status }) => status === 'running')) {
    const { repairs, reviews } = await ask('work.show', { work: id })
    // A review names the Work that was read, which may be a repair, so the address tells it.
    if ((opener && [id, repairs].includes(opener)) || here(reviews?.url)) return `the Work ${id} of it still runs`
  }
  reviewed ||= rows.some(({ status, workflow, reviews }) => status === 'succeeded' && workflow === 'review' && here(reviews?.url))
  return reviewed || ready ? undefined : 'no review of it succeeded, so a Coordinator marks it ready'
}
