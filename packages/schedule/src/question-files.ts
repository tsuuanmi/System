/**
 * The Questions of the Schedules: the files of `<home>/projects/<project>/schedules/<name>/`, and of its `retired/`, where a
 * Question rests. The operations and the dashboard both read, check and move them by this. Nothing outside that directory is
 * written. The Project and name come from an entry of the settings, and a file name only where the directory lists it.
 */
import { accessSync, constants, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { taskErrors } from '@system/work/task'
import { workflows } from '@system/work/workflows'
import { isScalar, parse, stringify, visit } from 'yaml'
import { validateSchedules } from './declaration.ts'
import { codeOf, MOST_FILE, parsed, read, refused, Refused, type Step } from './settings-file.ts'

export const sameTitle = (schedule: string) =>
  refused(`title: the Schedule ${schedule} of this Project has another Question, active or resting, of this title: choose another title`)

/** `unread`: a file the page does not read and the Host asks. */
type Read = { title: string; task: Record<string, unknown> } | { why: string; unread?: true }
/** What one press made, so that a refusal can take it away again. */
export interface Made {
  directories: string[]
  file?: { path: string; ino: number }
}

export const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The names that end in `.yml`, in the order the Host asks them; none without a directory. */
export const ymls = (directory: string | undefined) =>
  directory === undefined
    ? []
    : readdirSync(directory)
        .filter((file) => file.endsWith('.yml'))
        .sort()

/**
 * A directory below one that is checked, made when `create` is given. It is no link: only the directory of a Schedule
 * may be one, to a place below `within`.
 */
export function below(parent: string, part: string, create: boolean, within?: string, made?: string[]): string | undefined {
  const path = join(parent, part)
  const what = `the directory ${part}`
  let found = lstatSync(path, { throwIfNoEntry: false })
  if (!found) {
    if (!create) return undefined
    mkdirSync(path, { mode: 0o700 })
    made?.push(path)
    found = lstatSync(path)
  }
  if (found.isDirectory()) return path
  // One to nothing is said as any other that leads nowhere it may.
  if (found.isSymbolicLink() && within !== undefined && existsSync(path)) {
    const real = realpathSync(path)
    if (real.startsWith(within + sep) && lstatSync(real).isDirectory()) return real
  }
  throw refused(`${what} is a link to another place, or no directory`)
}

/** The directory as `below` gives it, or nothing for an entry that is none the page reads or may open. */
export function readable(parent: string, part: string, within?: string): string | undefined {
  try {
    const directory = below(parent, part, false, within)
    if (directory !== undefined) accessSync(directory, constants.R_OK | constants.X_OK)
    return directory
  } catch (error) {
    if (error instanceof Refused || codeOf(error) === 'EACCES') return undefined
    throw error
  }
}

/** Whether a map of the document holds a key twice, which the Host refuses. */
export function keyTwice(document: ReturnType<typeof parsed>['document']): boolean {
  let twice = false
  visit(document, {
    Map(_, map) {
      const keys = map.items.flatMap(({ key }) => (isScalar(key) ? [key.value] : []))
      if (new Set(keys).size === keys.length) return
      twice = true
      return visit.BREAK
    },
  })
  return twice
}

/**
 * What a `.yml` entry is, by the rule of the Host (`questionEntries` of `@system/api/questions`), which reads whatever it
 * is given; the page reads no file over 1 MiB and follows no link out of `within`.
 */
export async function question(within: string, path: string, round: boolean): Promise<Read> {
  try {
    const out = lstatSync(path).isSymbolicLink() && !(await realpath(path)).startsWith(within + sep)
    // Asked before it is opened: reading a pipe would wait for a writer.
    const found = await stat(path)
    if (!found.isFile()) return { why: 'is not a file' }
    if (out) return { why: 'is a link out of the Schedules of this Project, which the page does not read', unread: true }
    if (found.size > MOST_FILE) return { why: 'is over 1 MiB', unread: true }
    // The parser's own check of keys takes time with the square of their number.
    const { document, value: task } = parsed(await readFile(path, 'utf8'), '', false)
    if (keyTwice(document)) return { why: 'is not YAML that can be read: DUPLICATE_KEY' }
    if (!isMap(task)) return { why: 'is not a YAML map' }
    if (typeof task.title !== 'string' || !task.title.trim()) return { why: 'has no title that is text' }
    if (round && 'round' in task) return { why: "holds round beside the Schedule's round" }
    return { title: task.title, task }
  } catch (error) {
    return { why: error instanceof Refused ? error.message.trim() : `could not be read (${codeOf(error)})` }
  }
}

/**
 * The Schedule where a Question of the Project, active or resting, has this title, compared as `@system/reports` compares
 * them: it matches a result to a Question by the title alone. `within` holds the directories of the Schedules, also of those that
 * the settings do not hold now. `but` is the file of the Question itself, which may be under more names.
 */
export async function titled(within: string, title: string, but?: { ino: number; dev: number }): Promise<string | undefined> {
  for (const schedule of within === '' ? [] : readdirSync(within)) {
    const active = readable(within, schedule, within)
    for (const directory of active === undefined ? [] : [active, readable(active, 'retired')]) {
      for (const file of ymls(directory)) {
        const path = join(directory!, file)
        const found = but && (await stat(path).catch(() => undefined))
        if (found && found.ino === but.ino && found.dev === but.dev) continue
        // Also one that holds its own round, which the Host refuses to ask and still counts the title of.
        const one = await question(within, path, false)
        if ('title' in one && one.title === title) return schedule
      }
    }
  }
  return undefined
}

/** Why the Host would not admit a Question for the Workflow of the entry of its Schedule; nothing where it would. */
export function refusal(entry: Record<string, unknown>, task: Record<string, unknown>): string | undefined {
  const declared = workflows[entry.workflow as string]?.task
  if (declared === undefined) return 'the Schedule names no Workflow'
  return taskErrors(entry.round === undefined ? task : { ...task, round: String(entry.round) }, declared).join('; ') || undefined
}

/** Take away what a refused press made: its file, if the name still holds that one, and each directory that is empty. */
export function undo({ file, directories }: Made): void {
  try {
    if (file && lstatSync(file.path).ino === file.ino) unlinkSync(file.path)
    for (const directory of directories.toReversed()) rmdirSync(directory)
  } catch {
    // What holds something stays, and the refusal is the answer.
  }
}

/** The text of a Question file, which reads back as the Task. */
export function written(task: Record<string, unknown>): string {
  const text = stringify(task, { lineWidth: 0 })
  return isDeepStrictEqual(parse(text), task) ? text : `${JSON.stringify(task, null, 2)}\n`
}

export function questionFiles(home: string, step: Step = () => {}) {
  /** The directory of the Schedules of the Project of an entry. */
  function parent(entry: Record<string, unknown>, create: boolean, made?: string[]): string | undefined {
    // The two names become parts of a path, so they are what the Host takes for them.
    try {
      validateSchedules({ schedules: [{ name: entry.name, project: entry.project, workflow: 'research', at: 'daily' }] })
    } catch (error) {
      throw refused((error as Error).message)
    }
    let path: string | undefined = realpathSync(home)
    for (const part of ['projects', entry.project as string, 'schedules']) path &&= below(path, part, create, undefined, made)
    return path
  }

  /** The directory of the Schedule of an entry, and the one of the Schedules of its Project, which holds it. */
  function folder(entry: Record<string, unknown>, create: boolean, made?: string[]): { within: string; directory: string | undefined } {
    const path = parent(entry, create, made)
    return path === undefined ? { within: '', directory: undefined } : { within: path, directory: below(path, entry.name as string, create, path, made) }
  }

  /** What `folder` finds, for a press: it compares titles, so it needs every Schedule of the Project. */
  function pressed(entry: Record<string, unknown>): ReturnType<typeof folder> {
    const path = parent(entry, false)
    try {
      if (path !== undefined) accessSync(path, constants.R_OK | constants.X_OK)
    } catch (error) {
      throw refused(`the directory schedules of the Project ${entry.project} cannot be listed (${codeOf(error)})`)
    }
    return folder(entry, false)
  }

  /** What the state file of a Schedule says; nothing where there is none or it cannot be read. */
  function stateOf(name: string): Record<string, unknown> {
    try {
      const state: unknown = JSON.parse(read(join(home, 'schedules', `${name}.json`), 'the state of the Schedule')?.bytes.toString() ?? '{}')
      return isMap(state) ? state : {}
    } catch {
      return {}
    }
  }

  async function move(entry: Record<string, unknown>, file: unknown, to: 'rest' | 'wake'): Promise<void> {
    const { within, directory } = pressed(entry)
    const retired = directory && below(directory, 'retired', false)
    const from = to === 'rest' ? directory : retired
    if (typeof file !== 'string' || !ymls(from).includes(file)) throw refused('there is no such file here: open the Schedule again')
    const source = join(from!, file)
    const found = lstatSync(source)
    if (!found.isFile()) throw refused('this entry is a link or no file: move it by hand')
    if (to === 'rest' && entry.paused !== true) {
      let another = false
      for (const other of ymls(directory)) {
        if (other === file) continue
        const path = join(directory!, other)
        // A link to the file that is to rest leads nowhere after.
        if (lstatSync(path).isSymbolicLink() && (await realpath(path).catch(() => undefined)) === (await realpath(source))) continue
        const one = await question(within, path, entry.round !== undefined)
        if ('title' in one && refusal(entry, one.task) === undefined) {
          another = true
          break
        }
      }
      if (!another) throw refused('the last Question of a Schedule cannot rest: pause the Schedule instead')
    }
    const moved = await question(within, source, false)
    const used = 'title' in moved ? await titled(within, moved.title, found) : undefined
    if (used !== undefined) throw sameTitle(used)
    const target = join(to === 'rest' ? below(directory!, 'retired', true)! : directory!, file)
    try {
      linkSync(source, target)
    } catch (error) {
      // The same file under both names is a move that was stopped halfway.
      const other = lstatSync(target, { throwIfNoEntry: false })
      if (other?.ino !== found.ino || other.dev !== found.dev)
        throw codeOf(error) === 'EEXIST' ? refused('there is a file of this name where it would go: rename one of the two by hand') : error
    }
    step('moved')
    unlinkSync(source)
  }

  /**
   * One after the other: two rests never both take the other's Question for the one that stays, and no two presses make
   * two Questions of one title.
   */
  let last: Promise<unknown> = Promise.resolve()
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const done = last.then(run)
    last = done.catch(() => {})
    return done
  }

  return { folder, pressed, stateOf, move, inTurn }
}
