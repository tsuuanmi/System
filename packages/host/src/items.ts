/**
 * What a client writes of the work list: `todo.add` and `todo.change`, what it asks the operator and the answer, and what its Work is for, an item of the list of
 * its Project or a topic. Each request of a client to submit a Work is held to it here, of this machine and of another
 * one; a Schedule asks the work service itself and is not.
 */
import { ApiError, operations, projectName, TOPICAL, topical, type Handlers, type Params } from '@system/api'
import type { WorkLists } from '@system/research/flow'
import type { Client, WorkService } from '@system/work'
import { withoutEmails } from '@system/work/report'
import { itemStates, line, requireProject, standsOf } from './status.ts'
import type { Item, Tasks } from './tasks.ts'
import { linkerOf } from './todo.ts'

/** The most that a refusal waits for the git host, and a question or an answer before it is kept and once more after. */
const WAIT_MS = 3_000

const refused = (why: string) => new ApiError('refused', why)

/** A value without the email in any text of it. */
function cleaned<T>(value: T): T {
  if (typeof value === 'string') return withoutEmails(value) as T
  if (Array.isArray(value)) return value.map(cleaned) as T
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, cleaned(one)])) as T
}

/** An item as a write answers it. Another device reads the answer, so no text of the item shows an email. The store keeps them. */
async function statedOf(root: string, work: Pick<WorkService, 'facts'>, tasks: Tasks, project: string, item: Item, waitMs?: number) {
  const [{ asks, ...state }] = (await itemStates(root, work.facts(), project, [item], tasks.lists().get(project) ?? [], waitMs)) as [
    Awaited<ReturnType<typeof itemStates>>[number],
  ]
  const { asked, ...rest } = item
  return cleaned({ ...rest, ...(asks && asked ? { asked } : {}), ...state })
}

/** The writes of the list as this Host's own clients ask for them, or as `machine` does. `root` is the directory its code runs from. `tasks` throws where there is no list, and `requireGoal` refuses a goal that the asker may not set. */
export function listWrites(
  home: string,
  root: string,
  work: Pick<WorkService, 'facts'>,
  tasks: () => Tasks,
  requireGoal: (goal: string) => Promise<void>,
  machine?: string,
): Pick<Handlers, 'todo.add' | 'todo.change'> {
  const stated = (project: string, item: Item) => statedOf(root, work, tasks(), project, item)
  /** One that the item has already is not looked for: its direction may be gone. */
  const requireNew = async ({ project, id, goal }: { project: string; id: string; goal?: string | undefined }) => {
    if (!goal) return
    const item = tasks()
      .lists()
      .get(project)
      ?.find((one) => one.id === id)
    if (item?.goal !== goal) await requireGoal(goal)
  }
  return {
    'todo.add': async (params) => {
      requireProject(home, work.facts(), tasks(), params.project)
      await requireNew(params)
      return { item: await stated(params.project, await tasks().add(params, machine)) }
    },
    'todo.change': async (params) => {
      requireProject(home, work.facts(), tasks(), params.project)
      await requireNew(params)
      const { item, ...changed } = await tasks().change(params, machine)
      return { ...changed, item: await stated(params.project, item) }
    },
  }
}

/** The work lists for the results of research that the operator approved, each of which is one item. */
export function approvedLists(home: string, root: string, work: Pick<WorkService, 'facts'>, tasks: () => Tasks): WorkLists {
  const found = (project: string, id: string) => (tasks().lists().get(project) ?? []).find((one) => one.id === id)
  /** Puts the note below that of the item, unless it is the last there. */
  const noted = async (project: string, { id, note }: Item, more: string) => {
    if (!note?.endsWith(more)) await tasks().change({ project, id, note: note ? `${note}\n${more}` : more })
  }
  /** Whether somebody did something for the item, as its fields and the Works say. */
  const isBegun = (project: string, item: Item) => {
    const { works, pulls } = linkerOf(work.facts().works)(item, project, '')
    const { doing, release, asked, answered } = item
    return works.length > 0 || pulls.length > 0 || Boolean(item.works?.length) || [doing, release, asked, answered].some((one) => one !== undefined)
  }
  return {
    async add(item) {
      const { project, id } = item
      requireProject(home, work.facts(), tasks(), project)
      const { data, error } = operations['todo.add'].params.safeParse({ ...item, when: 'next' })
      if (!data) throw refused(`the work list does not take the ${error.issues[0]!.path.join('.')} of an item`)
      try {
        await tasks().add(data)
      } catch (error) {
        // An earlier look, or another client, put it there. One that stayed when its result was turned down says so, and now this too.
        const there = found(project, id)
        if (!there) throw error
        await noted(project, there, item.note)
      }
    },
    async takeBack({ project, id, note }) {
      const item = found(project, id)
      if (!item) return { stays: false }
      const [stands] = isBegun(project, item) ? [] : await standsOf(root, work.facts(), project, [item], tasks().lists().get(project)!, WAIT_MS)
      // As it is now: a Work may have begun meanwhile.
      const now = found(project, id)
      if (!now) return { stays: false }
      if (stands?.state !== 'to do' || isBegun(project, now)) {
        await noted(project, now, note)
        return { stays: true }
      }
      await tasks().change({ project, id, remove: true })
      return { stays: false }
    },
    async finished(project, ids) {
      const list = tasks().lists().get(project) ?? []
      const items = list.filter(({ id }) => ids.includes(id))
      const gone = ids.filter((id) => !items.some((one) => one.id === id))
      if (items.length === 0) return { done: {}, gone }
      const stands = await standsOf(root, work.facts(), project, items, list, WAIT_MS)
      const done = Object.fromEntries(
        items.flatMap(({ id, done, release }, n) => {
          const { state, doneAt, merged } = stands[n]!
          // A Work that changes no repository ends its item too: what it read is not what was approved.
          const isBuilt = done !== undefined || release !== undefined || Boolean(merged?.length)
          return state === 'done' && isBuilt ? [[id, doneAt!]] : []
        }),
      )
      return { done, gone }
    },
  }
}

/** The questions to the operator, for the clients of this Host's own machine alone. */
export function asking(home: string, root: string, work: Pick<WorkService, 'facts'>, tasks: () => Tasks): Pick<Handlers, 'todo.ask' | 'todo.answer'> {
  /** Whether a question with these pull requests is over, which no other item decides. A git host that is slow or not reached does not tell, so then it is not. */
  const isOver = async (project: string, item: Item) => {
    if (!item.asked?.pulls?.length) return false
    const [state] = await itemStates(root, work.facts(), project, [item], [], WAIT_MS)
    return !state!.asks
  }
  const found = (project: string, id: string) => {
    requireProject(home, work.facts(), tasks(), project)
    return tasks()
      .lists()
      .get(project)
      ?.find((one) => one.id === id)
  }
  const overAt = async (project: string, item: Item | undefined) => (item && (await isOver(project, item)) ? item.asked!.askedAt : undefined)
  return {
    'todo.ask': async ({ project, id, ...asked }) => {
      const item = found(project, id)
      const [over, ended] = await Promise.all([
        overAt(project, item),
        item !== undefined && isOver(project, { ...item, asked: { ...asked, askedAt: '' } as NonNullable<Item['asked']> }),
      ])
      return { item: await statedOf(root, work, tasks(), project, await tasks().ask({ project, id, ...asked }, { over, ended }), WAIT_MS) }
    },
    'todo.answer': async (params) => {
      const over = await overAt(params.project, found(params.project, params.id))
      return { item: await statedOf(root, work, tasks(), params.project, await tasks().answer(params, over), WAIT_MS) }
    },
  }
}

/** The most items that a refusal names. */
const NAMED = 20

/** The refusal of a request for a Work of a Project that says neither, before it names the items that are not done. */
class Unnamed extends Error {
  readonly project: string
  constructor(project: string) {
    super()
    this.project = project
  }
}

async function neither(root: string, facts: ReturnType<WorkService['facts']>, project: string, items: readonly Item[]): Promise<ApiError> {
  const states = await itemStates(root, facts, project, items, items, WAIT_MS)
  const open = items.filter((_, n) => states[n]!.state !== 'done').map(({ id }) => line(id))
  const more = open.length > NAMED ? ` and ${open.length - NAMED} more` : ''
  const there = open.length === 0 ? 'it has no item that is not done' : `not done are ${open.slice(0, NAMED).join(', ')}${more}`
  return refused(
    `item: say what the Work is for: give item with the id of an item of the work list of the Project ${project} (${there}; a new id adds an item), or topic with the slug of a topic, which only ${topical} take`,
  )
}

/**
 * `work.submit` as a client asks for it, of this machine or of another one. The items that a refusal names are read after
 * the admission gave up its turn, so that no other submission waits for the git host.
 */
export async function submitFor(
  root: string,
  work: Pick<WorkService, 'submit' | 'facts'>,
  tasks: () => Pick<Tasks, 'lists' | 'add' | 'change'>,
  params: Params<'work.submit'>,
  machine?: Client['machine'],
) {
  try {
    return await work.submit(params, { ...(machine === undefined ? {} : { machine }), place: placeOf(tasks, params, machine?.name) })
  } catch (error) {
    if (!(error instanceof Unnamed)) throw error
    throw await neither(root, work.facts(), error.project, tasks().lists().get(error.project) ?? [])
  }
}

/** What admission asks of this request, or the refusal of what no Project could make right. `machine` is the other machine that sent it. `tasks` is asked for only where a list is needed. */
export function placeOf(
  tasks: () => Pick<Tasks, 'lists' | 'add' | 'change'>,
  { workflow, task, item, topic, replay }: Params<'work.submit'>,
  machine?: string,
): Client['place'] {
  const inherits = workflow === 'review' || task.repairs !== undefined
  if (inherits && (item ?? topic) !== undefined) {
    const field = item === undefined ? 'topic' : 'item'
    throw refused(`${field}: the Host gives a review and a repair the item of the Work that reviews or repairs in the Task names; leave ${field} out`)
  }
  if (topic !== undefined && !TOPICAL.includes(workflow))
    throw refused(`topic: the Workflow ${workflow} takes none; give item with the id of an item of the work list in its place. Only ${topical} take a topic`)
  if (topic !== undefined && item !== undefined)
    throw refused('item: give one of the two and not both: item with the id of an item of the work list, or topic with the slug of a topic')
  const itemsOf = (project: string) => tasks().lists().get(project) ?? []
  const has = (project: string, item: string) => itemsOf(project).some(({ id }) => id === item)

  return (project, inherited) => {
    // Taken out of the list since, an item is not put back.
    if (inherits) return () => (inherited !== undefined && project !== undefined && has(project, inherited) ? { item: inherited } : undefined)
    if (item === undefined && (topic ?? replay) !== undefined) return () => undefined
    // A workspace without a `name` in the settings has the last part of its path, which no operation of the list may take.
    if (project !== undefined && !projectName.safeParse(project).success)
      throw refused(
        `item: ${line(project)} is no name of a work list, which has letters, digits, ".", "_" and "-" and no dot at its start; set \`name\` of its workspace in the settings of the Host, then send this request again`,
      )
    if (item === undefined) {
      if (project !== undefined) throw new Unnamed(project)
      throw refused(
        'topic: say what the Work is for: give topic with the slug of a topic, or project with the name of a Project and item with the id of an item of its work list',
      )
    }
    if (project === undefined)
      throw refused(
        'item: without a project there is no work list; give topic with the slug of a topic in place of item, or project with the name of a Project beside item',
      )
    return async () => {
      if (has(project, item)) return { item }
      try {
        await tasks().add({ project, id: item, title: String(task.title).trim(), when: 'now' }, machine)
      } catch (error) {
        // Another client added it since it was looked for.
        if (error instanceof ApiError && has(project, item)) return { item }
        throw refused(
          `item: ${item} could not be added to the work list of the Project ${project}: ${line((error as Error).message)}; mend that on the machine of the Host, such as a disk that is full, then send this request again, or give item with the id of an item that is in the list`,
        )
      }
      return { item, undo: async () => void (await tasks().change({ project, id: item, remove: true }, machine)) }
    }
  }
}
