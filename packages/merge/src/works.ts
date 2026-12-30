/** What the Host says of the Works of a draft. */
import { everyWork, operations, type Input, type OperationName, type Result } from '@system/api'
import { call, hostHome, socketPath } from '@system/api/socket'

/** An answer of another form is none: a record without its fields would read as one that holds nothing back. */
const ask = async <N extends OperationName>(name: N, params: Input<N>): Promise<Result<N>> =>
  operations[name].result.parse(await call(socketPath(hostHome()), name, params)) as Result<N>

/**
 * Why a draft is left alone: no Work of this Host opened it, that Work, a repair or a review of it still runs, or no review of
 * it succeeded, its Work's own or a `review` Work: the gate asks none for ordinary documents. The branch that the Host makes names
 * the Work, and its record has to say that it opened the pull request: one that it only found there is `found`, and a try with a
 * `comment` opened that comment.
 */
export async function atWork(url: string, branch: string): Promise<string | undefined> {
  const here = (address?: string) => address?.toLowerCase() === url.toLowerCase()
  const [, whole, digits] = /^system\/(w-[0-9a-f]+)$|-w([0-9a-f]{8})$/.exec(branch) ?? []
  const name = whole ?? (digits && `w-${digits}`)
  const rows = await everyWork((params) => ask('work.list', params))
  let opener: string | undefined
  let reviewed = false
  for (const { id } of name ? rows.filter((row) => row.id.startsWith(name)) : []) {
    const { status, steps, repairs, publication } = await ask('work.show', { work: id })
    if (repairs !== undefined || !publication?.attempts.some((one) => one.outcome === 'opened' && !one.comment && here(one.url))) continue
    opener = id
    // The step right after a Check reads the change.
    reviewed = status === 'succeeded' && steps.some(({ state }, at) => state === 'succeeded' && steps[at - 1]?.kind === 'check')
  }
  if (!opener) return 'no Work of this Host opened it, so a Coordinator marks it ready'
  for (const { id } of rows.filter(({ status }) => status === 'running')) {
    const { repairs, reviews } = await ask('work.show', { work: id })
    // A review names the Work that was read, which may be a repair, so the address tells it.
    if ([id, repairs].includes(opener) || here(reviews?.url)) return `the Work ${id} of it still runs`
  }
  reviewed ||= rows.some(({ status, workflow, reviews }) => status === 'succeeded' && workflow === 'review' && here(reviews?.url))
  return reviewed ? undefined : 'no review of it succeeded, so a Coordinator marks it ready'
}
