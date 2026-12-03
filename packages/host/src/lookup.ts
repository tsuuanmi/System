import { WorkError } from '@system/work/contract'
import type { Host, WorkRecord } from '@system/work'

/** The Work record of `id`, or a refusal naming it. */
export const known = (host: Host, id: string): WorkRecord => {
  const record = host.view.get(id)
  if (!record) throw new WorkError(`no Work ${id}`)
  return record
}
