/**
 * The Questions as the page shows them: the files of `<home>/projects/<project>/schedules/<name>/`. Nothing here writes. The
 * Project and name come from an entry of the settings.
 */
import { accessSync, constants, existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { validateSchedules } from '@system/schedule/declaration'
import { taskErrors } from '@system/work/task'
import { workflows } from '@system/work/workflows'
import { isScalar, visit } from 'yaml'
import { codeOf, MOST_FILE, parsed, read, refused, Refused, shown, type Schedules } from './schedules.ts'

/** The most files of one directory the page is given; the rest are counted. */
export const MOST_LISTED = 200
/** `unread`: a file the page does not read and the Host asks. */
type Read = { title: string; task: Record<string, unknown> } | { why: string; unread?: true }
export type Listed = { file: string } & ({ title: string } | { why: string })
type Asked = { topic: string } & ({ title: string; why?: string } | { file: string; why: string })
/**
 * The turn of a Schedule in use: its Questions from the one after the last asked, round to that one, each with its next
 * time where that can be told, or why the Host stops at it; how many more there are; and the files that are none. Each has its
 * topic.
 */
export type Turn = { name: string } & (
  | { failed: string }
  | {
      nextAt?: string
      questions: (Asked & { at?: string })[]
      more?: number
      refused: { file: string; why: string; topic: string }[]
      resting: number
    }
)
interface Listing {
  questions: Listed[]
  resting: Listed[]
  more?: number
  restingMore?: number
}

export const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The names that end in `.yml`, in the order the Host asks them; none without a directory. */
export const ymls = (directory: string | undefined) =>
  directory === undefined
    ? []
    : readdirSync(directory)
        .filter((file) => file.endsWith('.yml'))
        .sort()

/** A directory below one that is checked. It is no link: only the directory of a Schedule may be one, to a place below `within`. */
export function below(parent: string, part: string, within?: string): string | undefined {
  const path = join(parent, part)
  const found = lstatSync(path, { throwIfNoEntry: false })
  if (!found) return undefined
  if (found.isDirectory()) return path
  // One to nothing is said as any other that leads nowhere it may.
  if (found.isSymbolicLink() && within !== undefined && existsSync(path)) {
    const real = realpathSync(path)
    if (real.startsWith(within + sep) && lstatSync(real).isDirectory()) return real
  }
  throw refused(`the directory ${part} is a link to another place, or no directory`)
}

/** The directory as `below` gives it, or nothing for an entry that is none the page reads or may open. */
function readable(parent: string, part: string): string | undefined {
  try {
    const directory = below(parent, part)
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
async function question(within: string, path: string, round: boolean): Promise<Read> {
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

/** The topic that a file name gives, by the rule of `@system/reports` (`namesOf`): one that is no `<topic>--<question>` is of the topic named as the Schedule. */
const topicOf = (file: string, schedule: string) => /^([a-z0-9]+(?:-[a-z0-9]+)*)--[a-z0-9]+(?:-[a-z0-9]+)*\.yml$/.exec(file)?.[1] ?? schedule

/** Why the Host would not admit a Question for the Workflow of the entry of its Schedule; nothing where it would. */
function refusal(entry: Record<string, unknown>, task: Record<string, unknown>): string | undefined {
  const declared = workflows[entry.workflow as string]?.task
  if (declared === undefined) return 'the Schedule names no Workflow'
  return taskErrors(entry.round === undefined ? task : { ...task, round: String(entry.round) }, declared).join('; ') || undefined
}

export function createQuestions(schedules: Schedules) {
  const { home } = schedules

  /** The directory of the Schedule of an entry, and the one of the Schedules of its Project, which holds it. */
  function folder(entry: Record<string, unknown>): { within: string; directory: string | undefined } {
    // The two names become parts of a path, so they are what the Host takes for them.
    try {
      validateSchedules({ schedules: [{ name: entry.name, project: entry.project, workflow: 'research', at: 'daily' }] })
    } catch (error) {
      throw refused((error as Error).message)
    }
    let path: string | undefined = realpathSync(home)
    for (const part of ['projects', entry.project as string, 'schedules']) path &&= below(path, part)
    return path === undefined ? { within: '', directory: undefined } : { within: path, directory: below(path, entry.name as string, path) }
  }

  /** The files of a directory, at most `MOST_LISTED` of them, and how many more there are. */
  async function listed(within: string, directory: string | undefined, round: boolean): Promise<[Listed[], number]> {
    const files = ymls(directory)
    const found: Listed[] = []
    for (const file of files.slice(0, MOST_LISTED)) {
      const one = await question(within, join(directory!, file), round)
      found.push({ file, ...('title' in one ? { title: shown(one.title)! } : { why: one.why }) })
    }
    return [found, files.length - found.length]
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

  /** The times of each cadence. They hold until the first of them has passed. */
  const elapses = new Map<unknown, { until: number; times: Promise<string[]> }>()
  /** The next times of `at`; none where the calendar does not tell, which is asked again after a minute. */
  function timesOf(at: unknown): Promise<string[]> {
    for (const [key, { until }] of elapses) if (schedules.now() >= until) elapses.delete(key)
    const known = elapses.get(at)
    if (known) return known.times
    const asked = {
      until: Infinity,
      times: schedules
        .times(at, MOST_LISTED)
        .catch((): string[] => [])
        .then((times) => {
          asked.until = times.length ? Date.parse(times[0]!) : schedules.now() + 60_000
          return times
        }),
    }
    elapses.set(at, asked)
    return asked.times
  }

  async function turn(entry: Record<string, unknown>): Promise<Turn> {
    const name = entry.name as string
    try {
      const { within, directory } = folder(entry)
      const state = stateOf(name)
      const last = typeof state.lastQuestion === 'string' ? state.lastQuestion : ''
      const files = ymls(directory)
      const order = [...files.filter((file) => file > last), ...files.filter((file) => file <= last)]
      const asked: Asked[] = []
      const none: { file: string; why: string; topic: string }[] = []
      // The place of the first that the Host refuses at admission: it asks that one again each time, and none after it.
      let stop = Infinity
      for (const file of order.slice(0, MOST_LISTED)) {
        const one = await question(within, join(directory!, file), entry.round !== undefined)
        const topic = topicOf(file, name)
        if ('title' in one) {
          const why = stop === Infinity ? refusal(entry, one.task) : undefined
          if (why !== undefined) stop = asked.length
          asked.push({ title: shown(one.title)!, topic, ...(why === undefined ? {} : { why: shown(`the Host refuses it, and asks none after it: ${why}`)! }) })
        } else (one.unread ? asked : none).push({ file, why: one.why, topic })
      }
      const more = Math.max(0, order.length - MOST_LISTED)
      // With more files than are read, how many of them have a turn is not known.
      const times = asked.length && !more ? await timesOf(entry.at) : []
      const nextAt =
        entry.paused !== true && state.at === entry.at && typeof state.nextAt === 'string' && !Number.isNaN(Date.parse(state.nextAt)) ? state.nextAt : undefined
      const ahead = nextAt !== undefined && Date.parse(nextAt) > schedules.now()
      // The times after the stored one follow it only where the calendar gives that one too.
      const follow = ahead && times[0] !== undefined && Date.parse(times[0]) === Date.parse(nextAt)
      const questions = asked.map((one, n) => {
        const at = n >= stop ? undefined : n === 0 ? (ahead ? nextAt : undefined) : follow ? times[n] : undefined
        return at === undefined ? one : { ...one, at }
      })
      return {
        name,
        ...(nextAt === undefined ? {} : { nextAt }),
        questions,
        ...(more ? { more } : {}),
        refused: none,
        resting: ymls(directory && readable(directory, 'retired')).length,
      }
    } catch (error) {
      return { name, failed: error instanceof Refused ? error.message : `the Questions could not be read (${codeOf(error)})` }
    }
  }

  async function list(name: unknown): Promise<Listing> {
    const entry = schedules.entries().find((one) => one.name === name)
    if (!entry) throw refused('the settings have no Schedule of this name')
    const { within, directory } = folder(entry)
    const round = entry.round !== undefined
    const [questions, more] = await listed(within, directory, round)
    const [resting, restingMore] = await listed(within, directory && below(directory, 'retired'), round)
    return { questions, resting, ...(more ? { more } : {}), ...(restingMore ? { restingMore } : {}) }
  }

  return {
    list,

    /** The turn of each Schedule of the settings; none where these cannot be read, which the view of the Schedules says. */
    async turns(): Promise<Turn[]> {
      let entries: Record<string, unknown>[] = []
      try {
        entries = schedules.entries()
      } catch {
        // Said with the entries.
      }
      return Promise.all(entries.map(turn))
    },
  }
}
