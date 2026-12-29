/**
 * The failed and unpublished Works of the period, as rows that say what became of each, and how the reason of a Work or
 * of an item of the work list is read.
 */
import type { Result } from '@system/api'
import { currentName } from '@system/work/names'
import { short } from './text.ts'

export type ListItem = NonNullable<Result<'todo.list'>['items']>[number]

type Listed = Result<'work.list'>['works'][number]
/** A Work of the period that failed, or whose result was not published. */
type Failure = {
  id: string
  status: 'failed' | 'not-published'
  title?: string | undefined
  project?: string | undefined
  workflow?: string | undefined
  at?: string | undefined
  endedAt?: string | undefined
  reason?: string | undefined
}

/**
 * The failed and unpublished Works of the period: those of `work.list` that began in it, and those `status` names. Works
 * of `work.list` with the same Project, Workflow and title are one row, newest first, the failed ones apart from the
 * unpublished; a Work without a title, or that no page holds, is a row of its own. A row says what became of the newest of
 * them: a Work of the same three that was admitted after it succeeded, or runs. Of a success it is not known whether it was
 * published while `status` counts unpublished Works that are not here. One whose publication is still open runs. A Work is
 * also settled when a later repair of the same Work succeeded, or an item of the work list that names it is done and it is
 * not one that may have failed after that; a row is settled when all its Works are.
 */
export function failuresOf(status: Result<'status'>, listed: Map<string, Listed>, answered: boolean, items: ListItem[]) {
  const { since, submitted, schedules, failures, latest } = status.ended
  const found = new Map<string, Failure>()
  const of = (id: string, status: Failure['status'], reason?: string): Failure => {
    const work = listed.get(id)
    return { id, status, title: work?.title, project: work?.project, workflow: work?.workflow, at: work?.admittedAt, reason: work?.reason ?? reason }
  }
  for (const work of listed.values()) if (work.status === 'failed' && work.admittedAt >= since) found.set(work.id, of(work.id, 'failed'))
  // One that began before the period and ended in it, as far as the pages hold it.
  for (const group of failures.items)
    for (const id of group.works.items) if (listed.has(id)) found.set(id, of(id, group.class === 'not-published' ? 'not-published' : 'failed', group.reason))
  const grouped = new Map(failures.items.flatMap((group) => group.works.items.map((id) => [id, group.reason] as const)))
  for (const item of latest.items) {
    if (item.status === 'succeeded' || item.status === 'cancelled') continue
    const one = found.get(item.id) ?? of(item.id, item.status, grouped.get(item.id))
    // The title of `status` may be cut or otherwise changed: that of `work.list` comes first.
    found.set(item.id, {
      ...one,
      status: item.status,
      title: one.title ?? item.title,
      project: item.project ?? one.project,
      workflow: currentName(item.workflow),
      reason: item.reason ?? one.reason,
      endedAt: item.endedAt,
    })
  }

  const keyOf = ({ id, title, project, workflow }: { id: string; title?: string | undefined; project?: string | undefined; workflow?: string | undefined }) =>
    title === undefined || !listed.has(id) ? id : JSON.stringify([project, workflow, title])
  // `work.list` says succeeded also while the result is being published; `status` and the work lists say running.
  const going = new Set([...status.running.items, ...items.flatMap((item) => item.works ?? []).filter((work) => work.status === 'running')].map(({ id }) => id))
  /** When the newest Work of each key that succeeded, and was published, or that runs was admitted. */
  const newest = { succeeded: new Map<string, string>(), running: new Map<string, string>() }
  for (const work of listed.values()) {
    if (work.status === 'failed' || work.status === 'cancelled' || found.has(work.id)) continue
    const key = keyOf(work)
    const how = going.has(work.id) ? 'running' : work.status
    if (work.admittedAt > (newest[how].get(key) ?? '')) newest[how].set(key, work.admittedAt)
  }
  const counted = (status: Failure['status'], but = (_: Failure) => false) => [...found.values()].filter((one) => one.status === status && !but(one)).length
  // One that ran when `status` was read, or began after, is in none of its counts, so it does not stand for one of them.
  const ran = new Set(status.running.items.map(({ id }) => id))
  const afterStatus = (one: Failure) => ran.has(one.id) || (one.at ?? '') > status.at
  const failed = submitted.failed + schedules.failed
  const left = {
    failed: Math.max(0, failed - counted('failed', afterStatus)),
    notPublished: Math.max(0, submitted.notPublished + schedules.notPublished - counted('not-published')),
  }
  /** Whether a success of this key was admitted after `one`; `undefined` where that is not known. */
  const succeededAfter = (key: string, one: Failure) => {
    // Of one that no page holds, nothing is said of what came after it.
    if (!listed.has(one.id)) return undefined
    if (!((newest.succeeded.get(key) ?? '') > one.at!)) return false
    return left.notPublished ? undefined : true
  }
  /** The Works of done items, each with what its item rests on. */
  const done = new Map(items.flatMap((item) => (item.state === 'done' ? (item.works ?? []).map(({ id }) => [id, item] as const) : [])))
  /**
   * Whether a done item settles `one`. Where the list says on which day it was done, a Work that ended later is not
   * settled by that, nor one whose end time the Host did not give; one that ended that very day is not either when the
   * Host says that it is the item's last Work and failed, since which came first is then not known. The Host does not
   * tell when a publication failed, so that day settles no unpublished Work: the item does where its merged pull
   * requests alone make it done, which `byHand` tells, and `one` is its last Work: only that one the Host compares with the
   * last merge.
   */
  const doneSettles = (one: Failure) => {
    const item = done.get(one.id)
    if (item === undefined) return false
    const { because, byHand } = item
    if (one.status === 'not-published') return byHand === undefined && lastOf(item) === one.id
    const day = /^done on (\d{4}-\d\d-\d\d), says the list/.exec(because)?.[1]
    if (day === undefined) return true
    if (one.endedAt === undefined) return false
    const ended = dayOf(one.endedAt)
    return because.includes(`its last Work ${one.id} failed`) ? ended < day : ended <= day
  }
  /** The Work each repair repairs, as the work lists tell. */
  const repairs = new Map(items.flatMap((item) => item.works ?? []).flatMap(({ id, repairs }) => (repairs === undefined ? [] : [[id, repairs] as const])))
  /** When the newest repair of each Work that succeeded, and was published, was admitted. */
  const repaired = new Map<string, string>()
  for (const [id, of] of repairs) {
    const work = listed.get(id)
    if (work?.status === 'succeeded' && !found.has(id) && !going.has(id) && work.admittedAt > (repaired.get(of) ?? '')) repaired.set(of, work.admittedAt)
  }
  const settledAs = (key: string, one: Failure) => {
    if (succeededAfter(key, one)) return 'succeeded' as const
    if (!left.notPublished && one.at !== undefined && (repaired.get(repairs.get(one.id) ?? one.id) ?? '') > one.at) return 'repaired' as const
    return doneSettles(one) ? ('done' as const) : undefined
  }
  const groups = new Map<string, { key: string; group: Failure[] }>()
  let open = 0
  /** Of those that `status` does not count, since they ran when it was read or began after it. */
  let after = 0
  let unsure = 0
  for (const one of found.values()) {
    const key = keyOf(one)
    const row = groups.get(`${one.status} ${key}`)
    if (row) row.group.push(one)
    else groups.set(`${one.status} ${key}`, { key, group: [one] })
    if (one.status !== 'failed' || settledAs(key, one) !== undefined) continue
    if (succeededAfter(key, one) === undefined) unsure++
    else if (afterStatus(one)) after++
    else open++
  }
  const time = (one: Failure) => one.at ?? one.endedAt ?? ''
  const rows = [...groups.values()]
    .map(({ key, group }) => {
      group.sort((a, b) => time(b).localeCompare(time(a)))
      const first = group[0]!
      const after = (map: Map<string, string>) => (map.get(key) ?? '') > (first.at ?? '')
      const pending = group.find((one) => settledAs(key, one) === undefined)
      const later = pending === undefined ? settledAs(key, first) : after(newest.running) ? ('running' as const) : undefined
      return {
        sorted: time(first),
        unsure: (pending !== undefined && succeededAfter(key, pending) === undefined) || undefined,
        id: first.id,
        status: first.status,
        title: short(first.title, 300),
        project: first.project,
        at: first.at,
        endedAt: first.endedAt,
        reason: short(first.reason, 300),
        later,
        /** The reason as the dialog has room for it, where the row cuts it. */
        full: (first.reason?.length ?? 0) > 300 ? short(first.reason) : undefined,
        works: group.map(({ id, status, workflow, title, at }) => ({
          id,
          status: status === 'failed' ? status : ('succeeded' as const),
          workflow,
          title: short(title, 300),
          at,
        })),
      }
    })
    .sort((a, b) => Number(isSettled(a.later)) - Number(isSettled(b.later)) || b.sorted.localeCompare(a.sorted))
  /** The failed Works of `status` and those after it, of which `open` have not succeeded since. */
  const all = failed + counted('failed') - counted('failed', afterStatus)
  // Without `work.list`, what came later is not known. Where `status` leaves running Works out, one of them may be among
  // those counted here: never more than its count, and one of those it counts may be missing here.
  return {
    rows: rows.map(({ sorted: _, ...row }) => row),
    left,
    all,
    open: answered ? Math.min(open, failed) + after : undefined,
    unsure: unsure + status.running.omitted,
  }
}

/** The last Work of an item, as the Host has it: a review of a Work of the item, or of one that such a Work repairs, is none. */
function lastOf({ works = [] }: ListItem): string | undefined {
  const changes = new Set(works.flatMap(({ id, repairs }) => [id, repairs]))
  return works.find(({ reviews }) => reviews === undefined || !changes.has(reviews))?.id
}

/** The day of a time in the time zone of this process, which is the Host's: the days of a work list are of that zone. */
const dayOf = (time: string) => {
  const date = new Date(time)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

const isSettled = (later: string | undefined) => later !== undefined && later !== 'running'

/** A reason of a group as words: the Host puts a name in angle brackets where its Works differ. */
export const inWords = (reason: string) =>
  reason
    .replace(/(?:\bcommit )?<commit>/g, 'a commit')
    .replace(/(?:\bWork )?<work>/g, 'a Work')
    .replaceAll('<artifact>', 'an Artifact')
    .replaceAll('<time>', 'a time')
    .replaceAll('<number>', 'N')
    .replaceAll('<Workers>', 'some Workers')

/**
 * Whether a part of a reason is what the Host says of the merged pull requests of an item, whole or cut at its end:
 * `#1, owner/name#2, #3 and 1 more are merged`.
 */
export function isMergedList(part: string, merged: ListItem['pulls']): boolean {
  if (!merged.length) return false
  let rest = part.replace(/;?…$/, '')
  const cut = rest !== part
  for (const [n, { repository, number }] of merged.slice(0, 3).entries()) {
    const names = [`#${number}`, `${repository}#${number}`].map((name) => (n ? `, ${name}` : name))
    const name = names.find((one) => rest.startsWith(one))
    if (name === undefined) return cut && names.some((one) => one.startsWith(rest))
    rest = rest.slice(name.length)
  }
  const tail = `${merged.length > 3 ? ` and ${merged.length - 3} more` : ''} ${merged.length === 1 ? 'is' : 'are'} merged`
  return cut ? tail.startsWith(rest) : rest === tail
}
