/**
 * What the Work of a client is for: an item of the work list of its Project, or a topic. Each request of a client to
 * submit a Work is held to it here, of this machine and of another one; a Schedule asks the work service itself and is not.
 */
import { linkSync, lstatSync, mkdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ApiError, type Params } from '@system/api'
import type { Client } from '@system/work'
import { stringify } from 'yaml'
import { create, writing } from './projects.ts'
import { line } from './status.ts'
import { addItem, changeItem, read, write } from './todo-edit.ts'
import { readList, type Item } from './todo.ts'

const refused = (why: string) => new ApiError('refused', why)

/** The Workflows whose Works answer, read or sort what a topic asks. */
const TOPICAL: readonly string[] = ['research', 'investigate', 'brainstorm']
const topical = `${TOPICAL.slice(0, -1).join(', ')} and ${TOPICAL.at(-1)}`
/** The most items that a refusal names. */
const NAMED = 20

/** The items of the list, none without a list. One that cannot be read may have the item, so nothing is said of it. */
function itemsOf(home: string, project: string): Item[] | undefined {
  const list = readList(home, project)
  if ('unknown' in list)
    throw refused(
      `item: the work list of the Project ${project} cannot be read: ${line(list.unknown)}; mend projects/${project}/TODO.yml in the Host home, then send this request again`,
    )
  return 'none' in list ? undefined : list.items
}
const has = (items: readonly Item[] | undefined, item: string) => items?.some(({ id }) => id === item) === true

function neither(project: string, items: readonly Item[] = []): ApiError {
  const open = items.filter(({ done }) => done === undefined).map(({ id }) => id)
  const more = open.length > NAMED ? ` and ${open.length - NAMED} more` : ''
  const there = open.length === 0 ? 'it has no item that is not done' : `not done are ${open.slice(0, NAMED).join(', ')}${more}`
  return refused(
    `item: say what the Work is for: give item with the id of an item of the work list of the Project ${project} (${there}; a new id adds an item), or topic with the slug of a topic, which only ${topical} take`,
  )
}

/** Make the list of a Project that has none. What it gives takes the list and the directories made for it away again. */
function begin(home: string, project: string, item: Item): () => void {
  const directory = join(home, 'projects', project)
  const path = join(directory, 'TODO.yml')
  const begun = join(directory, '.TODO.yml.new')
  for (const part of ['projects', join('projects', project)]) {
    const found = lstatSync(join(home, part), { throwIfNoEntry: false })
    if (found && !found.isDirectory()) throw refused(`${part} in the Host home is a link or no directory, and only a file of the Project itself is written`)
  }
  let first: string | undefined
  const clear = () => {
    if (first === undefined) return
    try {
      // One that somebody put a file in meanwhile stays.
      for (let made = directory; made.length >= first.length; made = dirname(made)) rmdirSync(made)
    } catch {}
  }
  try {
    writing(path, begun, () => {
      first = mkdirSync(directory, { mode: 0o700, recursive: true })
      create(begun, stringify({ items: [item] }, { lineWidth: 0 }))
      // A link, unlike a rename, puts nothing in the place of a file that another program made meanwhile.
      linkSync(begun, path)
    })
  } catch (error) {
    clear()
    throw error
  }
  try {
    rmSync(begun, { force: true })
  } catch {}
  return () => {
    rmSync(path)
    clear()
  }
}

/** Put a new item in the list. What it gives leaves the list byte for byte as it was, but for what somebody else wrote since. */
function put(home: string, project: string, items: Item[] | undefined, item: Item): () => void {
  const path = join(home, 'projects', project, 'TODO.yml')
  try {
    const before = items && readFileSync(path, 'utf8')
    const remove = before === undefined ? begin(home, project, item) : (addItem(home, { project, ...item }), undefined)
    const after = read(path)
    return () => {
      if (!read(path).bytes.equals(after.bytes)) changeItem(home, { project, id: item.id, remove: true })
      else if (remove) remove()
      else write(path, before!, after)
    }
  } catch (error) {
    throw refused(`item: ${item.id} could not be added to the work list of the Project ${project}: ${(error as Error).message}`)
  }
}

/** What admission asks of this request, or the refusal of what no Project could make right. */
export function placeOf(home: string, { workflow, task, item, topic, replay }: Params<'work.submit'>): Client['place'] {
  const inherits = workflow === 'review' || task.repairs !== undefined
  if (inherits && (item ?? topic) !== undefined) {
    const field = item === undefined ? 'topic' : 'item'
    throw refused(`${field}: the Host gives a review and a repair the item of the Work that reviews or repairs in the Task names; leave ${field} out`)
  }
  if (topic !== undefined && !TOPICAL.includes(workflow))
    throw refused(`topic: the Workflow ${workflow} takes none; give item with the id of an item of the work list in its place. Only ${topical} take a topic`)
  if (topic !== undefined && item !== undefined)
    throw refused('item: give one of the two and not both: item with the id of an item of the work list, or topic with the slug of a topic')

  return (project, inherited) => {
    if (inherits) {
      // Taken out of the list since, it is not put back.
      return () => (inherited !== undefined && project !== undefined && has(itemsOf(home, project), inherited) ? { item: inherited } : undefined)
    }
    if (item === undefined) {
      if (topic !== undefined || replay !== undefined) return () => undefined
      if (project !== undefined) throw neither(project, itemsOf(home, project))
      throw refused(
        'topic: say what the Work is for: give topic with the slug of a topic, or project with the name of a Project and item with the id of an item of its work list',
      )
    }
    if (project === undefined)
      throw refused(
        'item: without a project there is no work list; give topic with the slug of a topic in place of item, or project with the name of a Project beside item',
      )
    itemsOf(home, project)
    return () => {
      const items = itemsOf(home, project)
      if (has(items, item)) return { item }
      return { item, undo: put(home, project, items, { id: item, title: String(task.title).trim(), when: 'now' }) }
    }
  }
}
