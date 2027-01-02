/**
 * The one reader of what research taught and plans, for the dashboard, the operations of the Host and the rounds (`rounds.ts`). Nothing here writes.
 *
 * `<home>/projects/<project>/learning/<topic>.yml` is the page of a Topic: its report and its insights. `topic.add` writes one that only
 * names a Topic. The words come from a Worker and from websites, so a file is taken whole or left out whole, and why it is left out never
 * repeats a word of it.
 *
 * `<home>/projects/<project>/research/` has `directions/<direction>.yml`, `topics/<topic>.yml` with the outline of a Topic, and
 * `outcomes.yml`, the list of what came of the reports. Of that list an entry that cannot be used is left out by itself and counted, and so
 * is a Topic of a direction whose ID is no plain one. Only what the page shows is given, to an operation too: a direction can hold what is
 * private.
 *
 * In a Project that is given to the Host its looks write the pages, the outcomes, the first outlines (`outlines.ts`), what a judgement
 * makes of an outline and what the operator said (`words.ts`). All else here a program outside the Host writes.
 */
import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { below, codeOf, isMap, keyTwice, MOST_LISTED, parsed, read, refused, Refused, ymls } from './files.ts'

const MOST_INSIGHTS = 3
export const MOST_ANSWERS = 500
/** The most entries of a list in a file of `research/`, and the most results of a Project. */
const MOST_ENTRIES = 500
/** How long a result that was built waits for a word on its use before it counts as not used. */
const UNUSED_AFTER_MS = 7 * 24 * 60 * 60_000

export interface Insight {
  learned: string
  why: string
  do: string | null
  source: string
  since: string
}
/** When the report was written, when new results were last looked at, and when they are next, as the file writes them. */
interface Times {
  updated?: string
  looked?: string
  next?: string
}
export interface Topic extends Times {
  project: string
  topic: string
  title: string
  note: string
  insights: Insight[]
  /** The Works whose answers belong to the Topic. */
  answers: string[]
}
/** The files that are not read. `more`: how many of a Project are past the limit. */
export interface Unread {
  refused: { project: string; file: string; why: string }[]
  more: { project: string; count: number }[]
}
/** A state, a kind or a level is `unknown` where the file has another word than the ones known here. A day may be a time. */
interface Direction {
  project: string
  direction: string
  title: string
  goal: string
  state: string
  /** The day on which it was approved. */
  approved?: string
  /** The Topics it takes over, each as `<project>/<topic>`, and how many are left out because their ID is no plain one. */
  topics: string[]
  left?: number
  feedback: Said[]
}
interface Said {
  at: string
  text: string
}
interface Point {
  ask: string
  state: string
  answer?: string
  level?: string
  whyLevel: string[]
  missing?: string
  sources: string[]
}
interface Outline {
  project: string
  topic: string
  title: string
  direction?: string
  points: Point[]
  amendments: { at: string; what: string; why: string }[]
  /** What was said about the Topic, where anything was. */
  feedback?: Said[]
}
interface Result {
  /** What a press names it by. It has none where the file gives none that is plain, or gives it twice. */
  id?: string
  project: string
  topic: string
  kind: string
  what: string
  why?: string
  measure?: string
  level?: string
  state: string
  at: string
  /** It is `done` for more than seven days and has no word on its use: it counts as not used. No file says so. */
  unused?: true
  /** The moment from which it counts as not used, while it is `done` without a word and that is still to come. */
  unusedFrom?: string
}
/** Whether a result of this kind is built, so that its use is asked for once it is done. */
export const isBuilt = (kind: string) => kind === 'development' || kind === 'operations'
/** When the operator answered a result, where its entry or a press that waits says so. No reader of the results is given it. */
export const answeredAt = new WeakMap<Result, string>()
/** `left`: how many results of a Project are left out. A `file` is a path from the Project, and so is `part`, the directory of the files past the limit. */
export interface Research {
  directions: Direction[]
  outlines: Outline[]
  results: Result[]
  left: { project: string; count: number }[]
  refused: Unread['refused']
  more: { project: string; part: string; count: number }[]
}
export interface Learning extends Unread {
  topics: Topic[]
  research: Research
}

export const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
export const isDay = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
export const isTime = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value) && !Number.isNaN(Date.parse(value))
/** The moment of a day or time of a file. One without a zone is in UTC. */
export const moment = (value: string) => Date.parse(/T.*(?:Z|[+-]\d\d:?\d\d)$/.test(value) || !value.includes('T') ? value : `${value}Z`)
/** The ID of a Topic, as the Host takes it. Any other could keep the page from making an address of it. */
export const isPlain = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)
export const isWork = (value: unknown): value is string => typeof value === 'string' && /^w-[0-9a-f]{16}$/.test(value)
export const isAddress = (value: unknown) => typeof value === 'string' && /^https:\/\/[^\s<>"]+$/.test(value) && URL.canParse(value)
/** What turns the direction of writing could hide an email, or the end of an address. */
export const straight = (value: string) => value.replace(/\p{Bidi_Control}/gu, '')

function insightOf(value: unknown, nth: string): Insight {
  if (!isMap(value)) throw refused(`${nth} is no map`)
  const { learned, why, do: next = null, source, since } = value
  if (!isText(learned)) throw refused(`learned of ${nth} is no text`)
  if (!isText(why)) throw refused(`why of ${nth} is no text`)
  if (next !== null && !isText(next)) throw refused(`do of ${nth} is neither a text nor null`)
  if (!isAddress(source)) throw refused(`source of ${nth} is no https address`)
  if (!isDay(since)) throw refused(`since of ${nth} is no day`)
  return { learned: straight(learned), why: straight(why), do: next && straight(next), source: straight(source as string), since: since as string }
}

/** What a file holds, or nothing where it is gone. */
export function documentOf(path: string): { value: unknown } | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  // Taken away since it was listed.
  if (!stat) return undefined
  if (!stat.isFile()) throw refused('is a link or no file')
  const found = read(path, '')
  if (!found) return undefined
  const { document, value } = parsed(found.bytes.toString(), '', false)
  if (keyTwice(document)) throw refused('is not YAML that can be read: DUPLICATE_KEY')
  return { value }
}
/** The map that a YAML file holds, or nothing where the file is not there. */
export function mapOf(path: string): Record<string, unknown> | undefined {
  const found = documentOf(path)
  if (!found) return undefined
  if (!isMap(found.value)) throw refused('is not a YAML map')
  return found.value
}

/** The page of a Topic, `learning/<topic>.yml`, or a throw of what is wrong with it. */
export function pageOf(value: Record<string, unknown>, file: string): Omit<Topic, 'project'> {
  const { topic, title, work, insights, note, answers = [] } = value
  if (typeof topic !== 'string' || `${topic}.yml` !== file) throw refused('topic is not the name of the file')
  if (!isText(title)) throw refused('title is no text')
  if (!Array.isArray(answers) || answers.length > MOST_ANSWERS || !answers.every(isWork))
    throw refused(`answers is no list of at most ${MOST_ANSWERS} Work IDs`)
  const times: Times = {}
  for (const key of ['updated', 'looked', 'next'] as const) {
    const time = value[key]
    if (time === undefined) continue
    if (!isTime(time)) throw refused(`${key} is no time`)
    times[key] = time
  }
  const named = { topic, title: straight(title), answers, ...times }
  // One that has no insight yet only names its Topic.
  if ([times.updated, work, insights, note].every((one) => one === undefined)) return { ...named, note: '', insights: [] }
  if (!times.updated) throw refused('updated is no time')
  if (!isWork(work)) throw refused('work is no Work ID')
  if (typeof note !== 'string') throw refused('note is no text')
  if (!Array.isArray(insights) || insights.length > MOST_INSIGHTS) throw refused(`insights is no list of at most ${MOST_INSIGHTS}`)
  return { ...named, note: straight(note), insights: insights.map((one, n) => insightOf(one, `insight ${n + 1}`)) }
}

/** Runs `run`; what it cannot use is noted as this file. */
export function tried(refused: Unread['refused'], project: string, file: string, run: () => void) {
  try {
    run()
  } catch (error) {
    refused.push({ project, file, why: error instanceof Refused ? error.message.trim() : `could not be read (${codeOf(error)})` })
  }
}

/** Gives `take` the directory of each Project of the Host home, or of the one named `only`. */
export function eachProject(home: string, refused: Unread['refused'], take: (project: string, directory: string) => void, only?: string) {
  tried(refused, '', 'projects', () => {
    const projects = below(realpathSync(home), 'projects')
    if (projects === undefined) return
    // The directory of a Project is no link, as for its Schedules.
    for (const { name } of readdirSync(projects, { withFileTypes: true })
      .filter((one) => one.isDirectory() && (only === undefined || one.name === only))
      .sort((a, b) => (a.name < b.name ? -1 : 1)))
      take(name, join(projects, name))
  })
}

/** Gives `take` the map of each `.yml` file of a directory, and the answer is how many are past the limit; `front` stands before the name of a file that cannot be used. */
function mapsIn(
  refused: Unread['refused'],
  project: string,
  directory: string | undefined,
  front: string,
  take: (value: Record<string, unknown>, file: string) => void,
): number {
  const files = ymls(directory)
  for (const file of files.slice(0, MOST_LISTED))
    tried(refused, project, front + file, () => {
      const value = mapOf(join(directory!, file))
      if (value) take(value, file)
    })
  return Math.max(0, files.length - MOST_LISTED)
}

/** Gives `take` the map of each file `projects/<project>/<part>/*.yml` of the Host home; the files it cannot use are the answer. */
export function eachFile(home: string, part: string, take: (project: string, value: Record<string, unknown>, file: string) => void, only?: string): Unread {
  const unread: Unread = { refused: [], more: [] }
  eachProject(
    home,
    unread.refused,
    (project, directory) =>
      tried(unread.refused, project, part, () => {
        const count = mapsIn(unread.refused, project, below(directory, part), '', (value, file) => take(project, value, file))
        if (count) unread.more.push({ project, count })
      }),
    only,
  )
  return unread
}

/** The text of a field, or nothing where the field is not there or empty. */
export function textOf(value: unknown, what: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (!isText(value)) throw refused(`${what} is no text`)
  return straight(value)
}
export function needed(value: unknown, what: string): string {
  const text = textOf(value, what)
  if (text === undefined) throw refused(`${what} is no text`)
  return text
}
/** One of these words. Another one is of a later version. */
const wordOf = (value: unknown, words: string[], what: string) => (words.includes(needed(value, what)) ? (value as string) : 'unknown')
const levelOf = (value: unknown, what: string) =>
  textOf(value, what) === undefined ? {} : { level: wordOf(value, ['high', 'moderate', 'low', 'very low'], what) }
function whenOf(value: unknown, what: string): string {
  if (!isDay(value) && !isTime(value)) throw refused(`${what} is no day or time`)
  return value as string
}
export function listOf<One>(value: unknown, what: string, take: (one: unknown, nth: string) => One): One[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > MOST_ENTRIES) throw refused(`${what} is no list of at most ${MOST_ENTRIES}`)
  return value.map((one, n) => take(one, `entry ${n + 1} of ${what}`))
}
export const mapsOf = <One>(value: unknown, what: string, take: (one: Record<string, unknown>, of: string) => One) =>
  listOf(value, what, (one, nth) => {
    if (!isMap(one)) throw refused(`${nth} is no map`)
    return take(one, ` of ${nth}`)
  })
/** The field under this name, or nothing where there is no text. */
const some = <Key extends string>(key: Key, text: string | undefined) => (text === undefined ? {} : { [key]: text }) as { [K in Key]?: string }

const saidOf = (value: unknown) => mapsOf(value, 'feedback', ({ at, text }, of): Said => ({ at: whenOf(at, `at${of}`), text: needed(text, `text${of}`) }))

/** What the page shows of a direction, or a throw of what is wrong with it. */
export function directionOf(project: string, value: Record<string, unknown>, file: string): Direction {
  const { title, goal, state, approved, topics, feedback } = value
  if (approved !== undefined && approved !== null && !isMap(approved)) throw refused('approved is no map')
  const named = listOf(topics, 'topics', (one, nth) => {
    const topic = needed(one, nth)
    const key = topic.includes('/') ? topic : `${project}/${topic}`
    if (!/^[^/]+\/[^/]+$/.test(key)) throw refused(`${nth} names no Topic`)
    return key
  })
  const plain = named.filter((key) => key.isWellFormed() && isPlain(key.slice(key.indexOf('/') + 1)))
  return {
    project,
    direction: file.slice(0, -'.yml'.length),
    title: needed(title, 'title'),
    goal: textOf(goal, 'goal') ?? '',
    state: wordOf(state, ['proposed', 'approved', 'paused'], 'state'),
    ...(approved ? { approved: whenOf(approved.at, 'at of approved') } : {}),
    topics: plain,
    ...(plain.length < named.length ? { left: named.length - plain.length } : {}),
    feedback: saidOf(feedback),
  }
}

/** What the page shows of an outline, or a throw of what is wrong with it. */
export function outlineOf(project: string, value: Record<string, unknown>, file: string): Outline {
  const { title, direction, points, amendments, feedback } = value
  const topic = file.slice(0, -'.yml'.length)
  if (!isPlain(topic)) throw refused('the name of the file is no plain Topic ID')
  const said = saidOf(feedback)
  return {
    project,
    topic,
    title: needed(title, 'title'),
    ...some('direction', textOf(direction, 'direction')),
    points: mapsOf(points, 'points', (one, of) => ({
      ask: needed(one.ask, `ask${of}`),
      state: wordOf(one.state, ['open', 'partly', 'answered', 'not-found'], `state${of}`),
      ...some('answer', textOf(one.answer, `answer${of}`)),
      ...levelOf(one.level, `level${of}`),
      whyLevel: listOf(one.why_level, `why_level${of}`, needed),
      ...some('missing', textOf(one.missing, `missing${of}`)),
      sources: listOf(one.sources, `sources${of}`, (source, nth) => {
        if (!isAddress(source)) throw refused(`${nth} is no https address`)
        return straight(source as string)
      }),
    })),
    amendments: mapsOf(amendments, 'amendments', ({ at, what, why }, of) => ({
      at: whenOf(at, `at${of}`),
      what: needed(what, `what${of}`),
      why: needed(why, `why${of}`),
    })),
    ...(said.length ? { feedback: said } : {}),
  }
}

/** An entry of `outcomes.yml`, or nothing for one that cannot be used. */
export function resultOf(project: string, value: unknown, now: number): Result | undefined {
  if (!isMap(value) || !isPlain(value.topic)) return undefined
  try {
    const result: Result = {
      ...(typeof value.id === 'string' && /^[\w-]{1,100}$/.test(value.id) ? { id: value.id } : {}),
      project,
      topic: value.topic,
      kind: wordOf(value.kind, ['development', 'insight', 'operations'], 'kind'),
      what: needed(value.what, 'what'),
      ...some('why', textOf(value.why, 'why')),
      ...some('measure', textOf(value.measure, 'measure')),
      ...levelOf(value.level, 'level'),
      state: wordOf(value.state, ['proposed', 'used', 'dropped', 'approved', 'later', 'done', 'unused'], 'state'),
      at: whenOf(value.at, 'at'),
    }
    const { answer, done_at: doneAt } = value
    if (result.state === 'done' && isBuilt(result.kind) && isTime(doneAt)) {
      const from = Date.parse(doneAt) + UNUSED_AFTER_MS
      if (now > from) result.unused = true
      else result.unusedFrom = new Date(from).toISOString()
    }
    if (isMap(answer) && (isDay(answer.at) || isTime(answer.at))) answeredAt.set(result, answer.at as string)
    return result
  } catch (error) {
    if (error instanceof Refused) return undefined
    throw error
  }
}

function readResearch(home: string, only: string | undefined, now: number): Research {
  const found: Research = { directions: [], outlines: [], results: [], left: [], refused: [], more: [] }
  const { refused: none } = found
  eachProject(
    home,
    none,
    (project, directory) =>
      tried(none, project, 'research', () => {
        const research = below(directory, 'research')
        if (research === undefined) return
        const files = (name: string, take: (value: Record<string, unknown>, file: string) => void) => {
          const part = `research/${name}`
          tried(none, project, part, () => {
            const count = mapsIn(none, project, below(research, name), `${part}/`, take)
            if (count) found.more.push({ project, part, count })
          })
        }
        files('directions', (value, file) => found.directions.push(directionOf(project, value, file)))
        files('topics', (value, file) => found.outlines.push(outlineOf(project, value, file)))
        tried(none, project, 'research/outcomes.yml', () => {
          const all = documentOf(join(research, 'outcomes.yml'))?.value ?? []
          if (!Array.isArray(all)) throw refused('is no YAML list')
          const results = all
            .flatMap((one) => resultOf(project, one, now) ?? [])
            .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
            .slice(0, MOST_ENTRIES)
          const twice = new Set<Result>()
          for (const one of results) if (results.some((other) => other !== one && other.id === one.id && other.topic === one.topic)) twice.add(one)
          for (const one of twice) delete one.id
          found.results.push(...results)
          if (results.length < all.length) found.left.push({ project, count: all.length - results.length })
        })
      }),
    only,
  )
  return found
}

/** The Topics of every Project of the Host home, or of the one named `only`, with what stands in `research/`, and the files that cannot be used. */
export function readLearning(home: string, only?: string, now = Date.now()): Learning {
  const topics: Topic[] = []
  const unread = eachFile(home, 'learning', (project, value, file) => topics.push({ project, ...pageOf(value, file) }), only)
  return { topics, ...unread, research: readResearch(home, only, now) }
}
