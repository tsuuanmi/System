/**
 * The dashboard's Questions: the files of `<home>/projects/<project>/schedules/<name>/`, which it lists, adds to, rests
 * and wakes. Nothing outside that directory is written, and a file of it is never written over: a new name is made with
 * a link, which fails where the name is taken. The Project and name come from an entry of the settings, and a file name
 * of the page is taken only when the directory lists it.
 */
import { randomBytes } from 'node:crypto'
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { validateSchedules } from '@system/schedule/declaration'
import { taskErrors } from '@system/work/task'
import { workflows } from '@system/work/workflows'
import { isScalar, parse, stringify, visit } from 'yaml'
import { codeOf, MOST_FILE, parsed, read, refused, Refused, shown, type Schedules } from './schedules.ts'

/** The most files of one directory the page is given; the rest are counted. */
export const MOST_LISTED = 200
/** The most characters of a field of a new Question. */
const MOST_FIELD = 20_000
const MOST_TITLE = 300
const MOST_SLUG = 60
const sameTitle = (schedule: string) =>
  refused(`title: the Schedule ${schedule} of this Project has another Question, active or resting, of this title: choose another title`)

/** `unread`: a file the page does not read and the Host asks. */
type Read = { title: string; task: Record<string, unknown> } | { why: string; unread?: true }
export type Listed = { file: string } & ({ title: string } | { why: string })
/** What one press made, so that a refusal can take it away again. */
interface Made {
  directories: string[]
  file?: { path: string; ino: number }
}
type Asked = { topic: string } & ({ title: string; why?: string } | { file: string; why: string })
/**
 * The turn of a Schedule in use: its Questions from the one after the last asked, round to that one, each with its next
 * time where that can be told, or why the Host stops at it; how many more there are, `split` where one of these has another
 * topic than that of the Schedule; and the files that are none. Each has its topic.
 */
export type Turn = { name: string } & (
  | { failed: string }
  | {
      nextAt?: string
      questions: (Asked & { at?: string })[]
      more?: number
      split?: true
      refused: { file: string; why: string; topic: string }[]
      resting: number
    }
)
type Kept = { failed: string } | { questions: Asked[]; more?: number; split?: true }
export interface Listing {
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
function readable(parent: string, part: string, within?: string): string | undefined {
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

/**
 * The Schedule where a Question of the Project, active or resting, has this title, compared as `@system/reports` compares
 * them: it matches a result to a Question by the title alone. `within` holds the directories of the Schedules, also of those that
 * the settings do not hold now. `but` is the file of the Question itself, which may be under more names.
 */
async function titled(within: string, title: string, but?: { ino: number; dev: number }): Promise<string | undefined> {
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

/** The fields of a new Question as a Task of `research`, checked as the Host checks it at admission. */
function brief(given: Record<string, unknown>): Record<string, unknown> {
  const task: Record<string, unknown> = {}
  for (const key of ['title', 'goal', 'decides', 'evidence', 'context', 'constraints']) {
    let value = given[key]
    if (typeof value === 'string') {
      const most = key === 'title' ? MOST_TITLE : MOST_FIELD
      if (value.length > most) throw refused(`${key}: at most ${most} characters`)
      value = value.replace(/\r\n?/g, '\n').trim()
    }
    // What may be left out is left out when it is empty.
    if ((key === 'context' || key === 'constraints') && (value === undefined || value === '')) continue
    task[key] =
      key === 'constraints' && typeof value === 'string'
        ? value
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        : value
  }
  const errors = taskErrors(task, workflows.research!.task)
  if (errors.length) throw refused(errors.join('; '))
  return task
}

/** The topic that a file name gives, by the rule of `@system/reports` (`namesOf`): one that is no `<topic>--<question>` is of the topic named as the Schedule. */
const topicOf = (file: string, schedule: string) => /^([a-z0-9]+(?:-[a-z0-9]+)*)--[a-z0-9]+(?:-[a-z0-9]+)*\.yml$/.exec(file)?.[1] ?? schedule

/** How many files there are beyond those that are read, and whether the name of one gives another topic than that of the Schedule. */
function beyond(files: string[], schedule: string): { more?: number; split?: true } {
  const rest = files.slice(MOST_LISTED)
  return { ...(rest.length ? { more: rest.length } : {}), ...(rest.some((file) => topicOf(file, schedule) !== schedule) ? { split: true } : {}) }
}

const unreadFor = (error: unknown) => (error instanceof Refused ? error.message : `the Questions could not be read (${codeOf(error)})`)

/** Why the Host would not admit a Question for the Workflow of the entry of its Schedule; nothing where it would. */
function refusal(entry: Record<string, unknown>, task: Record<string, unknown>): string | undefined {
  const declared = workflows[entry.workflow as string]?.task
  if (declared === undefined) return 'the Schedule names no Workflow'
  return taskErrors(entry.round === undefined ? task : { ...task, round: String(entry.round) }, declared).join('; ') || undefined
}

/** Take away what a refused press made: its file, if the name still holds that one, and each directory that is empty. */
function undo({ file, directories }: Made): void {
  try {
    if (file && lstatSync(file.path).ino === file.ino) unlinkSync(file.path)
    for (const directory of directories.toReversed()) rmdirSync(directory)
  } catch {
    // What holds something stays, and the refusal is the answer.
  }
}

/** The text of a Question file, which reads back as the Task. */
function written(task: Record<string, unknown>): string {
  const text = stringify(task, { lineWidth: 0 })
  return isDeepStrictEqual(parse(text), task) ? text : `${JSON.stringify(task, null, 2)}\n`
}

/**
 * The start of a new file name: nothing, or where files are numbered `NN-`, the number after the highest. One that needs
 * a digit more than the highest has would sort before the others, so it takes a `z` in front, which sorts after every digit.
 */
function numberAfter(files: string[]): string {
  let top: { z: string; digits: string } | undefined
  for (const file of files) {
    const [, z, digits] = /^(z*)(\d+)-/.exec(file) ?? []
    if (digits !== undefined && (!top || z!.length - top.z.length > 0 || (z === top.z && Number(digits) > Number(top.digits)))) top = { z: z!, digits }
  }
  if (!top) return ''
  const next = String(Number(top.digits) + 1).padStart(top.digits.length, '0')
  return `${top.z}${next.length > top.digits.length ? 'z' : ''}${next}-`
}

const slugOf = (title: string) =>
  title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('đ', 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, MOST_SLUG)
    .replace(/-$/, '') || 'question'

export function createQuestions(schedules: Schedules) {
  const { home, step } = schedules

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

  /** Put a whole new file into the directory, under the first free name for its title, and give that name. */
  function add(directory: string, resting: string | undefined, title: string, text: string, made: Made): string {
    const active = ymls(directory)
    const taken = [...active, ...ymls(resting)]
    const neighbour = [...active.map((file) => join(directory, file)), ...ymls(resting).map((file) => join(resting!, file))]
      .map((path) => lstatSync(path))
      .find((found) => found.isFile())
    const number = numberAfter(taken)
    const slug = slugOf(title)
    // A name that begins with the number of its title would count as numbered.
    const stem = number + (!number && /^z*\d+(-|$)/.test(slug) ? 'q-' : '') + slug
    // Not a name that ends in .yml: a Firing may read the directory at any moment.
    const temporary = join(directory, `.${randomBytes(6).toString('hex')}.tmp`)
    try {
      const fd = openSync(temporary, 'wx', 0o600)
      try {
        writeFileSync(fd, text)
        fchmodSync(fd, neighbour ? neighbour.mode & 0o777 : 0o600)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      step('question')
      for (let n = 1; ; n++) {
        const file = `${stem}${n > 1 ? `-${n}` : ''}.yml`
        if (taken.includes(file)) continue
        try {
          linkSync(temporary, join(directory, file))
        } catch (error) {
          if (codeOf(error) === 'EEXIST') continue
          throw error
        }
        made.file = { path: join(directory, file), ino: lstatSync(join(directory, file)).ino }
        const synced = openSync(directory, 'r')
        try {
          fsyncSync(synced)
        } finally {
          closeSync(synced)
        }
        return file
      }
    } finally {
      rmSync(temporary, { force: true })
    }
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
      const { within, directory } = folder(entry, false)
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
      const rest = beyond(order, name)
      // With more files than are read, how many of them have a turn is not known.
      const times = asked.length && !rest.more ? await timesOf(entry.at) : []
      const nextAt = state.at === entry.at && typeof state.nextAt === 'string' && !Number.isNaN(Date.parse(state.nextAt)) ? state.nextAt : undefined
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
        ...rest,
        refused: none,
        resting: ymls(directory && readable(directory, 'retired')).length,
      }
    } catch (error) {
      return { name, failed: unreadFor(error) }
    }
  }

  /**
   * How many other Questions the directory holds, and how many of them the Host asks before `file`: it asks the first name
   * after the one it asked last, and again from the first.
   */
  async function standing(name: string, within: string, directory: string, file: string, round: boolean): Promise<{ before: number; there: number }> {
    const last = stateOf(name).lastQuestion
    const after = typeof last === 'string' ? last : ''
    let before = 0
    let there = 0
    for (const other of ymls(directory)) {
      if (other === file) continue
      const one = await question(within, join(directory, other), round)
      if (!('title' in one) && !one.unread) continue
      there++
      if (file > after ? other > after && other < file : other > after || other < file) before++
    }
    return { before, there }
  }

  async function list(name: unknown): Promise<Listing> {
    const entry = schedules.entry(name)
    const { within, directory } = folder(entry, false)
    const round = entry.round !== undefined
    const [questions, more] = await listed(within, directory, round)
    const [resting, restingMore] = await listed(within, directory && below(directory, 'retired', false), round)
    return { questions, resting, ...(more ? { more } : {}), ...(restingMore ? { restingMore } : {}) }
  }

  async function move(name: unknown, file: unknown, to: 'rest' | 'wake'): Promise<void> {
    const entry = schedules.entry(name)
    const { within, directory } = pressed(entry)
    const retired = directory && below(directory, 'retired', false)
    const from = to === 'rest' ? directory : retired
    if (typeof file !== 'string' || !ymls(from).includes(file)) throw refused('there is no such file here: open the Schedule again')
    const source = join(from!, file)
    const found = lstatSync(source)
    if (!found.isFile()) throw refused('this entry is a link or no file: move it by hand')
    if (to === 'rest') {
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
      return Promise.all(entries.filter((entry) => typeof entry?.name === 'string').map(turn))
    },

    /** The entries kept aside, each with its Questions and their topics, which its answers stand under, and what was not read of them as in `Turn`. */
    kept: <T extends Record<string, unknown>>(aside: T[]): Promise<(T & Kept)[]> =>
      Promise.all(
        aside.map(async (entry) => {
          const name = entry.name as string
          try {
            const { within, directory } = folder(entry, false)
            const [files] = await listed(within, directory, false)
            const questions = files.map((one) => ({ ...('title' in one ? { title: one.title } : one), topic: topicOf(one.file, name) }))
            return { ...entry, questions, ...beyond(ymls(directory), name) }
          } catch (error) {
            return { ...entry, failed: unreadFor(error) }
          }
        }),
      ),

    move: (name: unknown, file: unknown, to: 'rest' | 'wake'): Promise<void> => inTurn(() => move(name, file, to)),

    /**
     * Add a Question to the Schedule `schedule`, or with `added` to a new one; `projects` are those the page lists
     * beside the ones of the settings. Answers the next time of the Schedule and how many Questions stand before the new,
     * and for a new Schedule whose directory already held some, how many those are.
     * A brief that the directory already holds is not added again, so that a press whose answer was lost can be repeated.
     */
    async ask(
      { project, schedule, added, ...fields }: Record<string, unknown>,
      projects: string[],
    ): Promise<{ name: string; at?: string; before: number; there?: number }> {
      const task = brief(fields)
      const text = written(task)
      let entry: Record<string, unknown>
      let times: string[] = []
      if (added === undefined) {
        entry = schedules.entry(schedule)
        if (entry.project !== project) throw refused('project: this Schedule is of another Project')
        if (entry.workflow !== 'research') throw refused('only a research Schedule takes such a Question')
      } else {
        const { name, at } = added as { name?: unknown; at?: unknown }
        entry = { name, project, workflow: 'research', at }
        const { entries, aside } = schedules.view()
        if (typeof project !== 'string' || ![...projects, ...[...entries, ...aside].map((one) => one.project)].includes(project))
          throw refused('project: the page lists no Project of this name')
        try {
          validateSchedules({ schedules: [entry] })
        } catch (error) {
          throw refused((error as Error).message)
        }
        times = await schedules.check(at).catch((error: Error) => {
          throw refused(`at: ${error.message}`)
        })
      }
      const same = (path: string) => {
        const found = lstatSync(path)
        // Its size first: a file of another size is not read.
        return found.isFile() && found.size === Buffer.byteLength(text) && readFileSync(path, 'utf8') === text
      }
      const { within, directory, file } = await inTurn(async () => {
        const before = pressed(entry)
        const used = await titled(before.within, task.title as string)
        // Read and made after the last wait, and written after the Question.
        const save = added === undefined ? undefined : schedules.adding(entry as { name: string; project: string; workflow: string; at: string })
        const made: Made = { directories: [] }
        try {
          const { within, directory } = folder(entry, true, made.directories)
          const there = ymls(directory).find((one) => same(join(directory!, one)))
          // The settings hold this very entry, and its directory not this brief: the name is another Schedule's.
          if (added !== undefined && !save && there === undefined) throw refused('name: the settings have a Schedule of this name')
          if (there === undefined && used !== undefined) throw sameTitle(used)
          const file = there ?? add(directory!, below(directory!, 'retired', false), task.title as string, text, made)
          save?.()
          return { within, directory: directory!, file }
        } catch (error) {
          // A write can fail after the settings took the entry, which then needs its Question.
          let held = false
          try {
            held = added !== undefined && isDeepStrictEqual(schedules.entry(entry.name), entry)
          } catch {
            // Settings that cannot be read hold nothing for the Host.
          }
          if (!held) undo(made)
          throw error
        }
      })
      if (added === undefined) times = await schedules.check(entry.at).catch(() => [])
      const { before, there } = await standing(entry.name as string, within, directory, file, entry.round !== undefined)
      return { name: entry.name as string, ...(times[0] === undefined ? {} : { at: times[0] }), before, ...(added !== undefined && there ? { there } : {}) }
    },
  }
}
export type Questions = ReturnType<typeof createQuestions>
