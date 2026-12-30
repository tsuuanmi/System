/** What the Host says of the Works of a draft. */
import { everyWork, type Input, type OperationName, type Result } from '@system/api'
import { call, hostHome, socketPath } from '@system/api/socket'

const ask = <N extends OperationName>(name: N, params: Input<N>): Promise<Result<N>> => call(socketPath(hostHome()), name, params)

/**
 * Why a draft is left alone: no Work of this Host opened it, or that Work, a repair or a review of it still runs. The branch
 * that the Host makes names the Work, and its record has to name the pull request.
 */
export async function atWork(url: string, branch: string): Promise<string | undefined> {
  const here = (address?: string) => address?.toLowerCase() === url.toLowerCase()
  const [, whole, digits] = /^system\/(w-[0-9a-f]+)$|-w([0-9a-f]{8})$/.exec(branch) ?? []
  const name = whole ?? (digits && `w-${digits}`)
  const rows = await everyWork((params) => ask('work.list', params))
  let opener: string | undefined
  for (const { id } of name ? rows.filter((row) => row.id.startsWith(name)) : []) {
    const { repairs, publication } = await ask('work.show', { work: id })
    if (repairs === undefined && here(publication?.url)) opener = id
  }
  if (!opener) return 'no Work of this Host opened it, so a Coordinator marks it ready'
  for (const { id } of rows.filter(({ status }) => status === 'running')) {
    const { repairs, reviews } = await ask('work.show', { work: id })
    if ([id, repairs, reviews?.work].includes(opener)) return `the Work ${id} of it still runs`
  }
  return undefined
}
