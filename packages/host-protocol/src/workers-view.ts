import { DEFAULT_QUOTA_CEILING_PERCENT, factsOf, projectStatus, roomOf, whoHas } from '@system/work/contract'
import type { Host, WorkRecord } from '@system/work'
import type { Services } from './operations.ts'

/**
 * `workers.list`: the registered Workers and Accounts (`services.workers()`), `busy` (each Worker attempt running now or holding a
 * slot, a lost one marked `uncertain`) and `room` (how many Accounts could take one more parallel Work, with, per `repository`, the
 * Ready Items of its `.system/items/` files). `releaseHolds` is the one function of the Host's life that `projectStatus` keys its answers to.
 */
export async function workersView(
  host: Host,
  services: Pick<Services, 'workers' | 'capabilities'>,
  releaseHolds: Services['releaseHolds'],
  p: { repository?: string | string[] },
) {
  const view = await services.workers()
  const accounts = view.accounts.flatMap((a) => {
    const worker = services.capabilities.workerFor(a.ref)
    return worker
      ? [{ ref: a.ref, slot: host.slots.hasFree(worker), reading: a.quota, ceiling: worker.quotaCeilingPercent ?? DEFAULT_QUOTA_CEILING_PERCENT }]
      : []
  })
  const records = host.view.list()
  const registered = new Set(services.capabilities.workerRefs())
  const entry = (account: string, record: WorkRecord, step: string, since: string, uncertain?: true) => {
    const { item } = factsOf(record)
    return {
      account,
      work: record.id,
      ...(item?.repository ? { repository: item.repository } : {}),
      ...(item?.id ? { item: item.id } : {}),
      step,
      since,
      ...(uncertain ? { uncertain } : {}),
    }
  }
  const busy = records.flatMap((record) =>
    host.view
      .live(record.id)
      .filter((a) => !a.waiting && registered.has(a.worker))
      .map((a) => entry(a.worker, record, a.stepId, a.startedAt)),
  )
  const byId = new Map(records.map((r) => [r.id, r]))
  for (const lost of host.slots.uncertain()) {
    const record = byId.get(lost.workId)
    if (!record) continue
    const dispatched = record.events.findLast((e) => e.type === 'dispatched' && e.attemptId === lost.attemptId)
    const account = dispatched?.type === 'dispatched' ? dispatched.selected : whoHas(record).account
    if (!account || !registered.has(account)) continue
    busy.push(entry(account, record, lost.stepId, dispatched?.type === 'dispatched' ? dispatched.at : record.events[0]!.at, true))
  }
  const ready = await Promise.all(
    ([p.repository ?? []].flat(2) as string[]).map(async (path: string) => {
      try {
        const status = await projectStatus(path, { records, claims: host.view.claims(), newer: host.view.newer(), releaseHolds, filter: { state: 'todo' } })
        if (status.problems.length) return { repository: status.repository, error: status.problems.join('; ') }
        return { repository: status.repository, count: status.readyCount }
      } catch (error) {
        return { repository: path, error: (error as Error).message }
      }
    }),
  )
  return { ...view, busy, room: { ...roomOf(accounts), ready } }
}
