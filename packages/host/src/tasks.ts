/**
 * The `tasks` row: provides `ctx.tasks`, the work list of each Project, kept in the storage domain `system_tasks`. A
 * record is one item with every change of it, in order, and the item is what they fold to. A change is one write of one
 * record, also one that moves the item, so a Host that stops leaves each item as it was before or after a change.
 */
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable, type KvTable } from '@deepseek-ai/dsh-storage-domain'
import { ApiError, type Params, type Result, type todoFields } from '@system/api'
import { withoutEmails } from '@system/work/report'
import { z } from 'zod'
import { between } from './rank.ts'

export const name = 'tasks'
export const inject = ['storageDomain']

type Fields = { [K in Exclude<keyof typeof todoFields, 'id'>]?: z.infer<(typeof todoFields)[K]> | undefined }
export type Item = Fields & { id: string; title: string; when: string }

/**
 * The operations hold a field to its form; a record is not, so that values of another form still open the store. A field
 * that is not known here does not: to pass over a part of a change would give a wrong list.
 */
const text = z.string().optional()
const changeSchema = z
  .object({
    at: z.string(),
    /** The other machine that sent it. */
    machine: text,
    /** The fields it set. An empty value is a field that it took away. */
    set: z
      .object({
        title: text,
        when: text,
        works: z.array(z.string()).optional(),
        pulls: z.array(z.number()).optional(),
        waiting: text,
        doing: text,
        more: z.boolean().optional(),
        done: text,
        found: text,
        note: text,
      })
      .strict()
      .optional(),
    /** Where it put the item: the list is in the order of `rank`. `after` is the item that it then stood directly after, absent for the first. */
    place: z.object({ rank: z.string(), after: text }).strict().optional(),
    removed: z.literal(true).optional(),
  })
  .strict()
const recordSchema = z.object({ project: z.string(), id: z.string(), changes: z.array(changeSchema).min(1) }).strict()
type Change = z.infer<typeof changeSchema>
export type TaskRecord = z.infer<typeof recordSchema>

const domainSpec = defineDomain({ name: 'system_tasks', version: 1, tables: { items: domainTable<string, TaskRecord>(recordSchema) } })

export interface Tasks {
  /** The items of each Project that has one, in their order. */
  lists(): Map<string, Item[]>
  /** Whether a list of the Project was ever written. */
  knows(project: string): boolean
  history(params: Params<'todo.history'>): Result<'todo.history'>
  /** `machine` is the other machine that asks, for this and for `change`. */
  add(params: Params<'todo.add'>, machine?: string): Promise<Item>
  /** The item as it is then, or as it was when it was removed. What changes nothing is not kept. */
  change(params: Params<'todo.change'>, machine?: string): Promise<{ item: Item; removed?: true }>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    tasks: Tasks
  }
}

/** The most bytes of one text in a history, and past how many a page ends: the socket carries at most 1 MiB in one answer. */
const MOST_TEXT = 100 * 1024
const MOST_PAGE = 512 * 1024

const keyOf = (project: string, id: string) => JSON.stringify([project, id])
const isEmpty = (value: unknown) => value === '' || value === false || (Array.isArray(value) && value.length === 0)
const present = (fields: object) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))

/** The item and its rank as the changes leave them, `undefined` once it is removed. */
function foldOf({ id, changes }: TaskRecord): { item: Item; rank: string } | undefined {
  let item: object | undefined
  let rank = ''
  for (const { set, place, removed } of changes) {
    if (removed) item = undefined
    else item = { id, ...item, ...set }
    if (place) rank = place.rank
  }
  return item && { item: Object.fromEntries(Object.entries(item).filter(([, value]) => !isEmpty(value))) as Item, rank }
}

export function tasksIn(table: Pick<KvTable<string, TaskRecord>, 'get' | 'entries' | 'put'>): Tasks {
  let writing: Promise<unknown> = Promise.resolve()
  /** One at a time: each change is decided on the list that the one before it left. */
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const done = writing.then(run)
    writing = done.catch(() => {})
    return done
  }
  function ranked(): Map<string, { item: Item; rank: string }[]> {
    const lists = new Map<string, { item: Item; rank: string }[]>()
    for (const [, record] of table.entries()) {
      const one = foldOf(record)
      if (one === undefined) continue
      const list = lists.get(record.project)
      if (list) list.push(one)
      else lists.set(record.project, [one])
    }
    for (const list of lists.values()) list.sort((a, b) => (a.rank < b.rank ? -1 : 1))
    return lists
  }
  /** What a change that puts the item at place `n` among the others keeps of it. */
  function placed(others: { item: Item; rank: string }[], n: number): NonNullable<Change['place']> {
    const [above, below] = [others[n - 1], others[n]]
    return { rank: between(above?.rank, below?.rank), ...(above ? { after: above.item.id } : {}) }
  }
  /** The place among the other items that `before` or `after` names. */
  function named(
    project: string,
    others: { item: Item }[],
    { before, after }: { before?: string | undefined; after?: string | undefined },
  ): number | undefined {
    const [key, id] = before !== undefined ? ['before', before] : ['after', after]
    if (id === undefined) return undefined
    const n = others.findIndex(({ item }) => item.id === id)
    if (n === -1) throw new ApiError('not_found', `${key}: the work list of the Project ${project} has no other item ${id}`)
    return key === 'before' ? n : n + 1
  }
  async function keep(project: string, id: string, change: Omit<Change, 'at'>, machine: string | undefined): Promise<TaskRecord> {
    const kept: Change = { at: new Date().toISOString(), ...(machine === undefined ? {} : { machine }), ...change }
    const record = { project, id, changes: [...(table.get(keyOf(project, id))?.changes ?? []), kept] }
    await table.put(keyOf(project, id), record)
    return record
  }

  return {
    lists: () => new Map([...ranked()].map(([project, list]) => [project, list.map(({ item }) => item)])),
    knows: (project) => [...table.entries()].some(([, record]) => record.project === project),
    history({ project, id, after, limit }) {
      const record = table.get(keyOf(project, id))
      if (!record) throw new ApiError('not_found', `id: the work list of the Project ${project} never had an item ${id}`)
      const changes: Result<'todo.history'>['changes'] = []
      let bytes = 0
      for (const { at, machine, set, place, removed } of record.changes.slice(after, after + limit)) {
        const change = {
          at,
          ...(machine === undefined ? {} : { machine }),
          ...(set ? { set: Object.fromEntries(Object.entries(set).map(([key, value]) => [key, typeof value === 'string' ? told(value) : value])) } : {}),
          ...(place === undefined ? {} : place.after === undefined ? { first: true as const } : { after: place.after }),
          ...(removed ? { removed } : {}),
        }
        bytes += Buffer.byteLength(JSON.stringify(change))
        if (changes.length > 0 && bytes > MOST_PAGE) break
        changes.push(change)
      }
      const next = after + changes.length
      return { project, id, changes, ...(next < record.changes.length ? { next } : {}) }
    },
    add: ({ project, id, before, after, ...fields }, machine) =>
      inTurn(async () => {
        const list = ranked().get(project) ?? []
        if (list.some(({ item }) => item.id === id)) throw new ApiError('refused', `id: ${id} is already an item of the work list of the Project ${project}`)
        const n = named(project, list, { before, after }) ?? (list.findLastIndex(({ item }) => item.when === fields.when) + 1 || list.length)
        const set = Object.fromEntries(Object.entries(present(fields)).filter(([, value]) => !isEmpty(value)))
        return foldOf(await keep(project, id, { set, place: placed(list, n) }, machine))!.item
      }),
    change: ({ project, id, before, after, remove, ...fields }, machine) =>
      inTurn(async () => {
        const list = ranked().get(project) ?? []
        const at = list.findIndex(({ item }) => item.id === id)
        if (at === -1) {
          const last = table.get(keyOf(project, id))?.changes.at(-1)
          const gone = last ? `: it was removed at ${last.at}, and todo.history gives its changes` : ''
          throw new ApiError('not_found', `id: the work list of the Project ${project} has no item ${id}${gone}`)
        }
        const { item } = list[at]!
        if (remove) {
          await keep(project, id, { removed: true }, machine)
          return { item, removed: true as const }
        }
        const set = Object.fromEntries(
          Object.entries(present(fields)).filter(([key, value]) => !isDeepStrictEqual(isEmpty(value) ? undefined : value, item[key as keyof Item])),
        )
        const others = list.toSpliced(at, 1)
        const n = named(project, others, { before, after }) ?? at
        const change = { ...(Object.keys(set).length > 0 ? { set } : {}), ...(n === at ? {} : { place: placed(others, n) }) }
        return { item: Object.keys(change).length === 0 ? item : foldOf(await keep(project, id, change, machine))!.item }
      }),
  }
}

/** A text of a history: without emails, and cut where one answer could not carry it. */
function told(whole: string): string {
  const said = withoutEmails(whole)
  if (Buffer.byteLength(said) <= MOST_TEXT) return said
  // A character that is cut in two at the end is left out.
  return `${Buffer.from(said)
    .subarray(0, MOST_TEXT)
    .toString()
    .replace(/\uFFFD+$/, '')}…`
}

export async function apply(ctx: Context): Promise<void> {
  const domain = await ctx.storageDomain.open(domainSpec)
  const close = () =>
    domain.close().catch((error: unknown) => {
      process.stderr.write(`tasks: closing the store failed: ${error instanceof Error ? error.message : String(error)}\n`)
    })
  // A dispose requested during the open has already disabled new effects on this fiber.
  if (ctx.fiber.uid === null) return close()
  ctx.effect(() => close, 'system_tasks domain')
  ctx.provide('tasks', tasksIn(domain.table('items')))
}
