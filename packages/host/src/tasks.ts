/**
 * The `tasks` row: provides `ctx.tasks`, the work list of each Project, kept in the storage domain `system_tasks`. A
 * record is one item with every change of it, in order, and the item is what they fold to. A change is one write of one
 * record, also one that moves the item, so a Host that stops leaves each item as it was before or after a change.
 */
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable, type KvTable } from '@deepseek-ai/dsh-storage-domain'
import { ApiError, todoAnswered, todoAsked, todoSet, type Params, type Result, type todoFields } from '@system/api'
import { told } from '@system/work/report'
import { z } from 'zod'
import { between } from './rank.ts'

export const name = 'tasks'
export const inject = ['storageDomain']

type Fields = { [K in Exclude<keyof typeof todoFields, 'id'>]?: z.infer<(typeof todoFields)[K]> | undefined }
type Asked = z.infer<typeof todoAsked>
/** `asked` is the last question while nobody answered it: whether its pull requests ended it is not known here. */
export type Item = Fields & {
  id: string
  title: string
  when: string
  asked?: Asked & { askedAt: string }
  answered?: Pick<Asked, 'question' | 'recommend'> & z.infer<typeof todoAnswered> & { askedAt: string; answeredAt: string }
}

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
    set: todoSet.optional(),
    /** Where it put the item: the list is in the order of `rank`. `after` is the item that it then stood directly after, absent for the first. */
    place: z.object({ rank: z.string(), after: text }).strict().optional(),
    removed: z.literal(true).optional(),
    asked: todoAsked.optional(),
    answered: todoAnswered.optional(),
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
  /** With `given`, as a device is told it that is given these Projects. */
  history(params: Params<'todo.history'>, given?: readonly string[]): Result<'todo.history'>
  /** Each answer of the operator that a list holds, also of an item that was removed; no question that was withdrawn. `n` is its place among the changes of the item. */
  answers(): { project: string; item: string; n: number; at: string }[]
  /** `machine` is the other machine that asks, for this and for `change`. */
  add(params: Params<'todo.add'>, machine?: string): Promise<Item>
  /** The item as it is then, or as it was when it was removed. What changes nothing is not kept. An empty goal takes away none that a device which is given the Projects `given` is not told of. */
  change(params: Params<'todo.change'>, machine?: string, given?: readonly string[]): Promise<{ item: Item; removed?: true }>
  /** `over` is the `askedAt` of a question that its pull requests ended, and `ended` says that those of the new one did. */
  ask(params: Params<'todo.ask'>, known: { over?: string | undefined; ended: boolean }): Promise<Item>
  answer(params: Params<'todo.answer'>, over?: string): Promise<Item>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    tasks: Tasks
  }
}

/** Past how many bytes a page of a history ends: the socket carries at most 1 MiB in one answer. */
const MOST_PAGE = 512 * 1024

const keyOf = (project: string, id: string) => JSON.stringify([project, id])
const isEmpty = (value: unknown) => value === '' || value === false || (Array.isArray(value) && value.length === 0)
const present = (fields: object) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))

const toldIn = <T extends object>(fields: T) =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === 'string' ? told(value) : value])) as T

/** The item and its rank as the changes leave them, `undefined` once it is removed. */
function foldOf({ id, changes }: TaskRecord): { item: Item; rank: string } | undefined {
  let item: object | undefined
  let asked: Item['asked']
  let answered: Item['answered']
  let rank = ''
  for (const { at, set, place, removed, ...one } of changes) {
    if (removed) item = asked = answered = undefined
    else item = { id, ...item, ...set }
    if (place) rank = place.rank
    if (one.asked) asked = { ...one.asked, askedAt: at }
    if (one.answered && asked) {
      const { question, recommend, askedAt } = asked
      answered = { question, recommend, ...one.answered, askedAt, answeredAt: at }
      asked = undefined
    }
  }
  if (item && 'waiting' in item) delete item.waiting
  if (item) item = { ...item, ...(asked ? { asked } : {}), ...(answered ? { answered } : {}) }
  return item && { item: Object.fromEntries(Object.entries(item).filter(([, value]) => !isEmpty(value))) as Item, rank }
}

/** Whether the goal is one of these Projects. */
export const isGiven = (goal: string, given: readonly string[]) => given.includes(goal.split('/')[0]!)

/** The changes of an item as a device is told them: none that asked or answered where its Project is not given, and as if the item had no goal while it has one of a Project that is not. */
function toldTo(given: readonly string[], project: string, changes: readonly Change[]): Change[] {
  let told = ''
  return changes.flatMap((change) => {
    if ((change.asked || change.answered) && !given.includes(project)) return []
    if (change.removed) told = ''
    const { set, ...others } = change
    const { goal, ...fields } = set ?? {}
    if (goal === undefined) return [change]
    const next = isGiven(goal, given) ? goal : ''
    const left = { ...fields, ...(next === told ? {} : { goal: next }) }
    told = next
    if (Object.keys(left).length > 0) return [{ ...others, set: left }]
    return others.place ? [others] : []
  })
}

/** The lists as a device is given them: of a Project that is not in `given`, nothing says that something was asked or answered, nor that an item of any Project has a goal of it. */
export function seenBy(tasks: Tasks, given: readonly string[]): Tasks {
  const bare = (project: string, item: Item): Item => {
    const { asked, answered, goal, ...rest } = item
    return {
      ...rest,
      ...(given.includes(project) ? present({ asked, answered }) : {}),
      ...(goal !== undefined && isGiven(goal, given) ? { goal } : {}),
    }
  }
  return {
    ...tasks,
    lists: () => new Map([...tasks.lists()].map(([project, items]) => [project, items.map((item) => bare(project, item))])),
    history: (params) => tasks.history(params, given),
    answers: () => tasks.answers().filter(({ project }) => given.includes(project)),
    change: async (params, machine) => {
      const changed = await tasks.change(params, machine, given)
      return { ...changed, item: bare(params.project, changed.item) }
    },
  }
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
  function itemIn(project: string, id: string) {
    const list = ranked().get(project) ?? []
    const at = list.findIndex(({ item }) => item.id === id)
    if (at === -1) {
      const last = table.get(keyOf(project, id))?.changes.at(-1)
      const gone = last ? `: it was removed at ${last.at}, and todo.history gives its changes` : ''
      throw new ApiError('not_found', `id: the work list of the Project ${project} has no item ${id}${gone}`)
    }
    return { list, at, item: list[at]!.item }
  }
  /** Refuse that the item waits for none of the list, or for one that waits for it, also over others. */
  function requireEnd(project: string, list: { item: Item }[], id: string, waitsFor: unknown): void {
    if (typeof waitsFor !== 'string' || waitsFor === '') return
    const next = new Map(list.map(({ item }) => [item.id, item.waits_for]))
    if (waitsFor !== id && !next.has(waitsFor))
      throw new ApiError('not_found', `waits_for: the work list of the Project ${project} has no other item ${waitsFor}`)
    const passed = new Set([id])
    for (let one: string | undefined = waitsFor; one !== undefined && (one === id || !passed.has(one)); one = next.get(one)) {
      if (one === id) throw new ApiError('refused', `waits_for: these items would wait for each other without an end: ${[...passed, id].join(' → ')}`)
      passed.add(one)
    }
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
    history({ project, id, after, limit }, given) {
      const record = table.get(keyOf(project, id))
      if (!record) throw new ApiError('not_found', `id: the work list of the Project ${project} never had an item ${id}`)
      const all = given ? toldTo(given, project, record.changes) : record.changes
      const changes: Result<'todo.history'>['changes'] = []
      let bytes = 0
      for (const { at, machine, set, place, removed, asked, answered } of all.slice(after, after + limit)) {
        const change = {
          at,
          ...(machine === undefined ? {} : { machine }),
          ...(set ? { set: toldIn(set) } : {}),
          ...(asked ? { asked: toldIn(asked) } : {}),
          ...(answered ? { answered: toldIn(answered) } : {}),
          ...(place === undefined ? {} : place.after === undefined ? { first: true as const } : { after: place.after }),
          ...(removed ? { removed } : {}),
        }
        bytes += Buffer.byteLength(JSON.stringify(change))
        if (changes.length > 0 && bytes > MOST_PAGE) break
        changes.push(change)
      }
      const next = after + changes.length
      return { project, id, changes, ...(next < all.length ? { next } : {}) }
    },
    answers: () =>
      [...table.entries()].flatMap(([, { project, id, changes }]) =>
        changes.flatMap(({ at, answered }, n) => (answered?.answer === undefined ? [] : [{ project, item: id, n, at }])),
      ),
    add: ({ project, id, before, after, ...fields }, machine) =>
      inTurn(async () => {
        const list = ranked().get(project) ?? []
        if (list.some(({ item }) => item.id === id)) throw new ApiError('refused', `id: ${id} is already an item of the work list of the Project ${project}`)
        const n = named(project, list, { before, after }) ?? (list.findLastIndex(({ item }) => item.when === fields.when) + 1 || list.length)
        const set = Object.fromEntries(Object.entries(present(fields)).filter(([, value]) => !isEmpty(value)))
        requireEnd(project, list, id, set.waits_for)
        return foldOf(await keep(project, id, { set, place: placed(list, n) }, machine))!.item
      }),
    change: ({ project, id, before, after, remove, ...fields }, machine, given) =>
      inTurn(async () => {
        const { list, at, item } = itemIn(project, id)
        if (remove) {
          await keep(project, id, { removed: true }, machine)
          return { item, removed: true as const }
        }
        if (given && fields.goal === '' && item.goal !== undefined && !isGiven(item.goal, given)) fields.goal = undefined
        const set = Object.fromEntries(
          Object.entries(present(fields)).filter(([key, value]) => !isDeepStrictEqual(isEmpty(value) ? undefined : value, item[key as keyof Item])),
        )
        requireEnd(project, list, id, set.waits_for)
        const others = list.toSpliced(at, 1)
        const n = named(project, others, { before, after }) ?? at
        const change = { ...(Object.keys(set).length > 0 ? { set } : {}), ...(n === at ? {} : { place: placed(others, n) }) }
        return { item: Object.keys(change).length === 0 ? item : foldOf(await keep(project, id, change, machine))!.item }
      }),
    ask: ({ project, id, ...fields }, { over, ended }) =>
      inTurn(async () => {
        const { item } = itemIn(project, id)
        const asked = Object.fromEntries(Object.entries(present(fields)).filter(([, value]) => !isEmpty(value))) as Asked
        if (item.asked) {
          const { askedAt, ...open } = item.asked
          if (isDeepStrictEqual(open, asked)) return item
          if (askedAt !== over)
            throw new ApiError(
              'refused',
              `question: the item ${id} has an open question since ${askedAt}: "${open.question}" An item has one at a time: end that with todo.answer, with the operator's answer or why it is withdrawn, then ask this one, or ask it on another item`,
            )
        }
        if (ended)
          throw new ApiError(
            'refused',
            'pulls: none of these pull requests is open, so the question would be over at once; give those that are, or leave pulls out',
          )
        return foldOf(await keep(project, id, { asked }, undefined))!.item
      }),
    answer: ({ project, id, ...fields }, over) =>
      inTurn(async () => {
        const { item } = itemIn(project, id)
        const answered = present(fields) as z.infer<typeof todoAnswered>
        if (!item.asked || item.asked.askedAt === over) {
          const last = item.answered
          if (!item.asked && last && last.answer === answered.answer && last.withdrawn === answered.withdrawn) return item
          const why = item.asked ? `: its question "${item.asked.question}" was over once none of its pull requests was open` : ''
          throw new ApiError(
            'refused',
            `id: nothing is asked of the operator on the item ${id}${why}. Keep what the operator said with notes.add, or ask first with todo.ask`,
          )
        }
        return foldOf(await keep(project, id, { answered }, undefined))!.item
      }),
  }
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
