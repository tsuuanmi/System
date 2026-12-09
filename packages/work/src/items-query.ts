/**
 * `items.query` (ADR-0033 decisions 3 and 5, Item itemf-6): the Items of a repository with their state and Works, and the totals over them.
 * The state is the one `status` shows (`projectStatus`); the Works measures are the definitions `work.report` uses (`summary.ts`): ended is a
 * Work that is not running or held, accepted one that ended `succeeded`, the success rate accepted over ended. Nothing is stored.
 */
import { factsOf } from './facts.ts'
import { projectStatus, type ProjectStatusOptions } from './project-status.ts'
import type { WorkRecord } from './record.ts'
import { duration, type DurationReport } from './summary.ts'

export interface ItemsQueryOptions extends Omit<ProjectStatusOptions, 'filter'> {
  /** Only the Items that carry this Intent (the 12 hex of its Artifact ID). */
  intent?: string
  state?: 'todo' | 'doing' | 'done'
  /** Only Works admitted at or after this time count. */
  since?: string
}

export interface QueriedWork {
  id: string
  status: string
  admittedAt: string
}

export interface QueriedItem {
  id: string
  title: string
  state: 'todo' | 'doing' | 'done'
  /** A `todo` Item with an Anchor that no longer holds at the integration tip (GLOSSARY: stale), with the Anchor problems. */
  stale?: true
  staleReason?: string[]
  idleClaim?: true
  claimedBy?: string
  intent?: string
  works: QueriedWork[]
}

export interface ItemsQuery {
  repository: string
  items: QueriedItem[]
  totals: {
    items: { done: number; doing: number; todo: number; stale: number }
    works: {
      ended: number
      accepted: number
      successRate: number | 'unknown'
      /** The sum of the Works' known costs (USD estimate), and how many Works have none. */
      costUsd: number
      worksWithUnknownCost: number
      duration: DurationReport
    }
  }
  notes: string[]
  missing?: true
}

export async function itemsQuery(repository: string, options: ItemsQueryOptions): Promise<ItemsQuery> {
  const { intent, state, since, ...rest } = options
  const status = await projectStatus(repository, { ...rest, filter: { state } })
  const intents = new Map(status.itemList.map((i) => [i.id, i.intent]))
  const byItem = new Map<string, WorkRecord[]>()
  for (const r of options.records) {
    const item = factsOf(r).item
    if (item?.repository !== status.repository) continue
    byItem.set(item.id, [...(byItem.get(item.id) ?? []), r])
  }
  const items: QueriedItem[] = []
  const counted: WorkRecord[] = []
  for (const i of status.items) {
    if (intent !== undefined && intents.get(i.id) !== intent) continue
    const records = (byItem.get(i.id) ?? [])
      .filter((r) => since === undefined || factsOf(r).admittedAt >= since)
      .sort((a, b) => (factsOf(a).admittedAt < factsOf(b).admittedAt ? -1 : 1))
    counted.push(...records)
    items.push({
      id: i.id,
      title: i.title,
      state: i.state,
      ...(i.stale ? { stale: true as const, staleReason: i.staleReason ?? [] } : {}),
      ...(i.idleClaim ? { idleClaim: true as const } : {}),
      ...(i.claimedBy ? { claimedBy: i.claimedBy } : {}),
      ...(intents.get(i.id) ? { intent: intents.get(i.id)! } : {}),
      works: records.map((r) => ({ id: r.id, status: r.state.status, admittedAt: factsOf(r).admittedAt })),
    })
  }
  const ended = counted.filter((r) => r.state.status !== 'running' && r.state.status !== 'held')
  const accepted = ended.filter((r) => r.state.status === 'succeeded').length
  const usages = counted.map((r) => factsOf(r).usage)
  return {
    repository: status.repository,
    items,
    totals: {
      items: {
        done: items.filter((i) => i.state === 'done').length,
        doing: items.filter((i) => i.state === 'doing').length,
        todo: items.filter((i) => i.state === 'todo').length,
        stale: items.filter((i) => i.stale).length,
      },
      works: {
        ended: ended.length,
        accepted,
        successRate: ended.length === 0 ? 'unknown' : accepted / ended.length,
        costUsd: usages.reduce((sum, u) => sum + (u.costKnown ? (u.costUsd ?? 0) : 0), 0),
        worksWithUnknownCost: usages.filter((u) => !u.costKnown).length,
        duration: duration(counted),
      },
    },
    notes: status.notes,
    ...(status.missing ? { missing: true as const } : {}),
  }
}
