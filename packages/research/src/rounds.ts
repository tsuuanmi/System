/**
 * The rounds of the Topics of a Project that is given to the Host: a round sends the Questions that wait, takes in those that somebody
 * else asked under the Topic, and once every answer is there has it judged by a Work and carries that answer out (`judge.ts`). Beside the
 * rounds a Work writes the report of what stands (`report.ts`), and the best of what came of it is offered (`outcomes.ts`). `flow.yml`
 * of the Project says that the Host does it, and `state/<topic>.json` is what is remembered of a Topic. This is the one reader and
 * writer of both, and the one of the Host that writes a report into `learning/<topic>.yml`. A look begins with what the operator said
 * and approved (`words.ts`).
 * Its caller gives it the Works. It reads and writes files in turn, so it runs in a thread of its own (`turn.ts`).
 */
import { lstatSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Result } from '@system/api'
import { topicIn } from '@system/api/questions'
import { z } from 'zod'
import { gathered, type Answer, type Gathered } from './answers.ts'
import { below, codeOf, isMap, MOST_FILE, parsed, read, Refused, refused, ymls } from './files.ts'
import { createInbox, type Inbox } from './inbox.ts'
import { changesOf, judgeable, judgementTask, outcomeOf, placesOf, refusedBefore, reopen, settle, withinLimit, type Changes, type Outline } from './judge.ts'
import {
  answeredAt,
  eachProject,
  isDay,
  isPlain,
  isText,
  isTime,
  isWork,
  listOf,
  mapOf,
  mapsOf,
  moment,
  MOST_ANSWERS,
  needed,
  outlineOf,
  pageOf,
  textOf,
} from './learning.ts'
import { hold, listsOf, newOf, offer, yamlOf } from './outcomes.ts'
import { MARK, maskOf, privateIn, wordsOf, type Names } from './private.ts'
import { eventLine, keyOf, lackOf, planOf, said, stepKeyOf, taskOf, textsOf, type Asked, type Plan } from './question.ts'
import { append, edited, writeWhole } from './records.ts'
import { basisOf, refusalOf, reportOf, reportTask, type Basis, type Given, type Proposed } from './report.ts'
import type { Row } from './results.ts'
import { carryApproved, carryWords } from './words.ts'

const HOUR_MS = 3_600_000
/** How long a round waits for an answer after a Worker began on it, and a Schedule's Question for a round. */
const HOURS = 6
const A_DAY = 12
/** The most results from before the outline that its first round takes in. */
const BEFORE = 12
/** The state holds every Task that was sent, so it grows past what another file may have. */
const MOST_STATE = 64 * 1024 * 1024
/** How often a judgement or a report is asked for in a row, and how long it then waits until it is asked for again. */
const IN_A_ROW = 2
const AGAIN_MS = 24 * HOUR_MS
/** Of a Topic that nothing is left to do for. */
const NOT_ACTIVE = 'the state of its outline is not active'

/** A Work that is asked to think, for a judgement or a report: again until an answer is taken. */
interface Trying {
  /** Which one it is. */
  try: number
  key?: string
  task?: Record<string, unknown>
  /** Where it runs: what a second submission has to repeat. */
  repository?: string
  commit?: string
  work?: string
  /** Why the last answer was not taken. */
  why?: string
  /** When the last try of a row was refused. */
  failed?: string
}
/** The judgement of a round that has its answers: what was taken out of them, and the Works that these came from. */
interface Judging extends Trying, Gathered {
  read: string[]
}
/** The report that is asked for, or whose answer was taken. */
interface Reporting extends Trying {
  /** After how many rounds. */
  rounds: number
  /** The Work that had written the page when this one was begun, or nothing where none had. */
  page?: string
  basis?: Basis
  /** What is still to be done of one that was taken. Each part can be done twice. */
  after?: { page: Record<string, unknown>; outcomes: Proposed[]; events: string[]; reported: Reported }
}
/** The last report that was written. A program outside the Host gives the first three. */
interface Reported {
  /** The UTC day. */
  day: string
  rounds: number
  done: boolean
  at?: string
  work?: string
}
/** What is still to be done of a judgement that is in the state. Each part can be done twice. */
interface After {
  events: string[]
  /** The Works to be marked as handled. */
  read: string[]
  outline: Changes
}
interface Round {
  n: number
  began: string
  questions: Asked[]
  /** When every answer was there. */
  answered?: string
  /** When it was judged. */
  ended?: unknown
  judging?: Judging
  after?: After
  /** The Work whose judgement was carried out, and the claims that do not stand. */
  review?: string
  dropped?: unknown[]
}
export interface State {
  rounds: Round[]
  claims: Record<string, Record<string, unknown>>
  closed: string[]
  waiting: Asked[]
  /** By point, how often it was asked without an answer. */
  tries: Record<string, unknown>
  reported: unknown
  reporting?: Reporting
  sources?: Record<string, string>
  judged?: Record<string, Record<string, unknown>>
  /** What the limits of a point count from: see `Judged` in `judge.ts`. */
  heard?: string | null
  own_from?: number | null
}
const text = z.string()
const time = text.refine((value) => !Number.isNaN(Date.parse(value)))
/** What is read of a Question. One that waits is looked at more closely before it is asked (`lackOf`). */
const question = z.looseObject({
  title: text,
  goal: text,
  point: text.nullish(),
  work: text.optional(),
  at: time.optional(),
  status: text.optional(),
  started: time.nullish(),
  task: z.record(text, z.unknown()).optional(),
  pages: z.array(text).optional(),
})
const map = z.record(text, z.looseObject({}))
const texts = z.array(text)
const trying = z.looseObject({
  try: z.int().positive(),
  key: text.optional(),
  task: z.record(text, z.unknown()).optional(),
  repository: text.optional(),
  commit: text.optional(),
  work: text.optional(),
  why: text.optional(),
  failed: time.optional(),
})
const judging = trying.extend({ claims: map, proposals: map, closed: texts, read: texts })
const points = z.record(text, z.looseObject({ state: text, level: text }))
const reporting = trying.extend({
  rounds: z.int().positive(),
  page: text.optional(),
  basis: z
    .looseObject({
      done: z.boolean(),
      method: text,
      asked: texts,
      changes: texts,
      sources: texts,
      hidden: z.array(z.tuple([text, text])),
      points,
      works: texts,
      claims: z.int(),
    })
    .optional(),
  after: z
    .looseObject({
      page: z.looseObject({}),
      outcomes: z.array(z.looseObject({ what: text, points: texts })),
      events: texts,
      reported: z.looseObject({ day: text, rounds: z.int(), done: z.boolean() }),
    })
    .optional(),
})
const after = z.looseObject({
  events: z.array(text),
  read: z.array(text),
  outline: z.looseObject({ fields: z.array(z.looseObject({ key: text })), points: z.array(z.looseObject({})), amendments: z.array(z.unknown()) }),
})
const stateSchema = z.looseObject({
  rounds: z
    .array(
      z.looseObject({
        n: z.int().nonnegative(),
        began: text,
        answered: time.optional(),
        questions: z.array(question),
        judging: judging.optional(),
        after: after.optional(),
      }),
    )
    .optional(),
  claims: map.optional(),
  closed: z.array(text).optional(),
  waiting: z.array(z.looseObject({})).optional(),
  tries: z.record(text, z.unknown()).optional(),
  reporting: reporting.optional(),
  sources: z.record(text, text).optional(),
  judged: map.optional(),
  heard: time.nullish(),
  own_from: z.int().nonnegative().nullish(),
})

/** What the Host gives a turn. */
export interface Host {
  now(): number
  names: Names
  /** The number of results waiting for the operator from which a direction holds its Topics back; 0 holds none. */
  holdAt: number
  /** The results of a Project, newest first. */
  results(project: string): Promise<Row[]>
  /** How a Work stands and when its first Attempt began, or nothing where the Host holds none of that ID. */
  work(id: string): Promise<{ status: string; started: string | null; result?: string } | undefined>
  /** What a Work was asked, or nothing where that cannot be read. */
  task(id: string): Promise<{ title: string; goal: string; context?: string } | undefined>
  /** Admits the Work of this key, or finds it. `refused` is why the Host takes none now. */
  submit(order: Order): Promise<{ work: string } | { refused: string }>
  /** Where a judgement or a report runs, or what is missing for one. */
  place(): Promise<{ repository: string; commit: string } | { missing: string }>
  /** Admits the judgement or the report of this key, or finds it, as `submit` does. */
  judge(order: JudgeOrder): Promise<{ work: string } | { refused: string }>
  /** What an Artifact says, or nothing where it cannot be read. */
  text(artifact: string): Promise<string | undefined>
  /** The answers of the website Workers of a research, each with its citation check; one that cannot be read is not among them. */
  reports(work: string): Promise<Answer['reports']>
  /** Marks the results as handled, but for one that has a mark. */
  mark(order: { works: string[]; note: string }): Promise<{ refused?: string }>
  /** Puts an item on the work list of the Project, or finds it there. */
  list(item: { project: string; id: string; title: string; note: string }): Promise<{ refused?: string }>
  /** When each of these items was done, by the day or the time, of those that are; one that was only read about is not. */
  finished(order: { project: string; items: string[] }): Promise<{ done: Record<string, string> } | { refused: string }>
}
export interface JudgeOrder {
  key: string
  topic: string
  repository: string
  commit: string
  task: Record<string, unknown>
}
export interface Order {
  key: string
  project: string
  topic: string
  reports: number
  task: Record<string, unknown>
}

/** The most of its own Questions that a Topic asks in a UTC day, or why the file cannot be followed; nothing where the Project is not given to the Host. */
export function flowOf(project: string): { aDay: number } | { fault: string } | undefined {
  const research = below(project, 'research')
  const value = research === undefined ? undefined : mapOf(join(research, 'flow.yml'))
  if (value?.by !== 'host') return undefined
  const { aDay = A_DAY } = value
  return Number.isSafeInteger(aDay) && (aDay as number) >= 0 ? { aDay: aDay as number } : { fault: 'aDay of flow.yml is no whole number from 0 on' }
}

function bytesOf(research: string, topic: string): Buffer | undefined {
  const directory = below(research, 'state')
  const path = join(directory ?? research, `${topic}.json`)
  const stat = directory === undefined ? undefined : lstatSync(path, { throwIfNoEntry: false })
  if (stat && !stat.isFile()) throw refused('is a link or no file')
  return stat && read(path, 'it', MOST_STATE)?.bytes
}

/** What is remembered of a Topic: a Topic without a file has no rounds. What is not known here stays in it. */
export function readState(research: string, topic: string): { state: State; bytes: Buffer | undefined } {
  const bytes = bytesOf(research, topic)
  let saved: unknown = {}
  try {
    if (bytes) saved = JSON.parse(bytes.toString())
  } catch {
    // The words of the parser quote the file.
    throw refused('is not JSON')
  }
  const wrong = stateSchema.safeParse(saved).error?.issues[0]
  if (wrong) throw refused(isMap(saved) ? `has not the form of a state in ${String(wrong.path[0])}` : 'is no map')
  // As it was written and not as it was parsed.
  return { state: { rounds: [], claims: {}, closed: [], waiting: [], tries: {}, reported: null, ...(saved as Partial<State>) }, bytes }
}

const written = (state: State) => `${JSON.stringify(state, null, 2)}\n`
function writeState(research: string, topic: string, contents: string): void {
  const directory = join(research, 'state')
  mkdirSync(directory, { recursive: true })
  writeWhole(join(directory, `${topic}.json`), contents)
}

/** Adds the line for a Question of a round, which is known by its Work. */
function record(research: string, topic: string, at: string, { direction, ...what }: Record<string, unknown> & { work: string }): void {
  const marks = ['"kind": "question"', `"topic": ${JSON.stringify(topic)}`, `"work": ${JSON.stringify(what.work)}`]
  append(research, [eventLine(at, 'question', { direction, topic, ...what })], (_, there) =>
    [...there].some((one) => marks.every((mark) => one.includes(mark))),
  )
}

/** Sets in the outline what a judgement changed, in the document as it stands now, with all else in it. The file is written whole. */
function writeOutline(research: string, topic: string, changes: Changes): void {
  const path = join(research, 'topics', `${topic}.yml`)
  const contents = outlineWith(outlineBytes(research, topic), changes)
  if (contents !== undefined) writeWhole(path, contents)
}
function outlineBytes(research: string, topic: string): Buffer {
  const path = join(below(research, 'topics') ?? research, `${topic}.yml`)
  const found = lstatSync(path, { throwIfNoEntry: false })?.isFile() ? read(path, 'the outline') : undefined
  if (!found) throw refused('the outline is gone, or a link')
  return found.bytes
}
/** The text of an outline with the changes, or nothing where it has them. One that the readers of the outline could not take is refused. */
function outlineWith(bytes: Buffer, changes: Changes): string | undefined {
  const contents = edited(bytes.toString(), 'the outline', (document, value) => {
    const places = placesOf(judgeable(value), changes)
    for (const { path, value } of places) value === undefined ? document.deleteIn(path) : document.setIn(path, document.createNode(value))
    return places.length > 0
  })
  if (contents !== undefined) outlineOf('', mapOfText(contents), 'x.yml')
  return contents
}
function mapOfText(contents: string): Record<string, unknown> {
  const { value } = parsed(contents, 'the outline')
  if (!isMap(value)) throw refused('the outline is not a YAML map')
  return value
}

/** The page of a Topic as it stands, with the fields that nothing here knows; one that its readers could not take is mended by a person. */
function presentPage(projects: string, project: string, topic: string): Record<string, unknown> {
  const file = `${topic}.yml`
  try {
    const learning = below(join(projects, project), 'learning')
    const page = (learning === undefined ? undefined : mapOf(join(learning, file))) ?? {}
    if (Object.keys(page).length) pageOf(page, file)
    return page
  } catch (error) {
    throw refused(`learning/${file} cannot be used: ${whyOf(error)}`)
  }
}

/** The last report as the state has it, or nothing where there was none. */
function reportedOf({ reported }: State): Reported | undefined {
  if (!isMap(reported)) return undefined
  const { day, rounds, done, at, work } = reported
  return {
    day: said(day),
    rounds: Number.isSafeInteger(rounds) ? (rounds as number) : 0,
    done: done === true,
    ...(isText(at) ? { at } : {}),
    ...(isText(work) ? { work } : {}),
  }
}
/** Whether a new report is to be written now: once a round was judged and none is out. */
function isReportDue(state: State, outline: Record<string, unknown>, today: string): boolean {
  const { rounds } = state
  const newest = rounds.at(-1)
  if (!newest?.ended || newest.after) return false
  const last = reportedOf(state)
  // Without one, a report on almost nothing would tell nobody anything.
  if (!last) {
    const points = Array.isArray(outline.points) ? outline.points.filter(isMap) : []
    return rounds.length > 2 || points.filter((one) => (one.state ?? 'open') !== 'open').length * 2 >= points.length
  }
  return (last.rounds < rounds.length && (Boolean(outline.a_day) || last.day !== today)) || (outline.state === 'done' && !last.done)
}

/** A word of the operator on a Topic that was not acted on. `from` is the index of the first round after it, and `isNew` says that there is none. */
interface Word {
  at: string
  from: number
  isNew: boolean
}
/** The last word of the operator on the Topic, or nothing where it was acted on. Two with the same `at` are one. */
function wordOf(outline: Record<string, unknown>, { rounds, heard }: State): Word | undefined {
  let at: string | undefined
  for (const one of mapsOf(outline.feedback, 'feedback', (said) => said.at))
    if ((isDay(one) || isTime(one)) && (at === undefined || moment(one as string) > moment(at))) at = one as string
  if (at === undefined || (heard && moment(at) <= moment(heard))) return undefined
  // A word can come into the outline long after its `at`. Only a state that says nothing of words leaves open whether this one is old.
  if (heard !== undefined) return { at, from: rounds.length, isNew: true }
  const end = moment(at) + (isDay(at) ? 24 * HOUR_MS - 1 : 0)
  const after = rounds.findIndex(({ began }) => moment(began) > end)
  return { at, from: after < 0 ? rounds.length : after, isNew: after < 0 }
}
/** What a change makes of an outline, or nothing where it leaves it as it is. What it is given stays as it is. */
function changed(outline: Record<string, unknown>, change: (outline: Outline) => void): Changes | undefined {
  const before = judgeable(outline)
  const after = structuredClone(before)
  change(after)
  const changes = changesOf(before, after)
  return changes.fields.length ? changes : undefined
}

/** A Topic with its outline and direction, as one turn found them. */
interface Topic {
  project: string
  topic: string
  /** The directory `projects/` of the Host home. */
  projects: string
  research: string
  outline: Record<string, unknown>
  /** The outline as it was read. */
  written: Buffer
  direction: string
  /** What the file of the direction holds. */
  aims: Record<string, unknown>
  plan: Plan
  words: string[]
  state: State
  /** The state file as it was read, or nothing where there was none. */
  bytes: Buffer | undefined
  word: Word | undefined
}

/** The titles of the Questions that the Schedules of a Project ask for the Topic. A file that cannot be read has none: it stops no round. */
function scheduledTitles(projects: string, project: string, topic: string): Set<string> {
  const titles = new Set<string>()
  const quietly = (run: () => void) => {
    try {
      run()
    } catch {
      /* the Schedule tells of its files */
    }
  }
  quietly(() => {
    const schedules = below(join(projects, project), 'schedules')
    for (const name of schedules === undefined ? [] : readdirSync(schedules))
      quietly(() => {
        const directory = below(schedules!, name, projects)
        for (const file of ymls(directory).filter((one) => topicIn(one) === topic))
          quietly(() => {
            const { value } = parsed(read(join(directory!, file), '')!.bytes.toString(), '')
            // The records give a title cut to this length.
            if (isMap(value) && typeof value.title === 'string') titles.add(value.title.slice(0, 200))
          })
      })
  })
  return titles
}

/** The results under the Topic, and under those that its outline was made from: those that name it, and those of a Schedule whose Question is one of it. Newest first. */
async function resultsUnder({ project, topic, projects, outline }: Topic, host: Host): Promise<Row[]> {
  const from = listOf(outline.from, 'from', (one, nth) => {
    const [, where, name] = /^([A-Za-z0-9_-][A-Za-z0-9._-]*)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(needed(one, nth)) ?? []
    if (where === undefined || name === undefined) throw refused(`${nth} names no Topic`)
    return { where, name }
  })
  const found = new Map<string, Row>()
  for (const { where, name } of [{ where: project, name: topic }, ...from]) {
    const titles = scheduledTitles(projects, where, name)
    for (const row of await host.results(where)) if (row.topic === name || (row.title !== undefined && titles.has(row.title))) found.set(row.work, row)
  }
  return [...found.values()].sort((a, b) => Date.parse(b.admittedAt) - Date.parse(a.admittedAt))
}

/** Why the last answer was refused, and when it is asked for again. */
const laterOf = ({ why, failed }: Trying, sooner = '') =>
  `${why}; it is asked for again ${sooner}from ${new Date(Date.parse(failed!) + AGAIN_MS).toISOString().slice(0, 16)}Z on`
const SOONER = 'after the next round, or '
const unwritten = (why: string) => `no new report is written, and the present page stays as it is (${why})`
const rests = (n: number, why?: string) =>
  `round ${n} has its answers, and is not judged${why === undefined ? '' : ` (${why})`}: until it is, nothing more is asked`

/**
 * Why the Topic opens no round but one by hand, or nothing where it may: enough results of its direction wait for the operator, who said
 * nothing on the direction since the Topic last opened a round of its own. A Question of its own has no `by`.
 */
function heldBy({ topic, direction, state }: Topic, holdAt: number, shown: Inbox['shown']): string | undefined {
  const own = state.rounds.findLast(({ questions }) => questions.some(({ by }) => !by))
  if (!holdAt || !own) return undefined
  const { learning, feedback } = shown()
  const { directions, outlines, results, refused: left } = learning.research
  const whyLeft = (file: string) => left.find((one) => one.file === `research/${file}`)?.why
  const unread = whyLeft('outcomes.yml')
  if (unread !== undefined) return `research/outcomes.yml cannot be used: ${unread}`
  const under = outlines.filter((one) => one.direction === direction)
  const topics = new Set([topic, ...under.map((one) => one.topic)])
  const came = results.filter((one) => topics.has(one.topic))
  const wait = came.filter(({ kind, state }) => state === 'proposed' && (kind === 'development' || kind === 'operations')).length
  if (wait < holdAt) return undefined
  const aims = directions.find((one) => one.direction === direction)
  // Whether the operator said something on it is not known.
  if (!aims) return `its direction cannot be used: ${whyLeft(`directions/${direction}.yml`) ?? 'its file is past those that are read'}`
  const words = [
    aims.approved,
    ...[...aims.feedback, ...under.flatMap((one) => one.feedback ?? []), ...feedback.said.filter((one) => topics.has(one.topic))].map(({ at }) => at),
    // The mark `done` a session makes by itself, also where it counts as not used by now.
    ...came.filter((one) => one.state !== 'done').map((one) => answeredAt.get(one)),
  ]
  if (words.some((at) => at !== undefined && moment(at) > moment(own.began))) return undefined
  return `${wait} ${wait === 1 ? 'result of its direction waits' : 'results of its direction wait'} for the operator's answer: no round of its own is opened before the next word of the operator`
}

/** The time as the files have it, in UTC. */
const timeOf = (host: Host) => `${new Date(host.now()).toISOString().slice(0, 19)}Z`

/** Takes the Topic one step on. The answer is why it stands still, or nothing while a round runs. `shown` is what the files of its Project say. */
async function step(found: Topic, aDay: number, host: Host, shown: Inbox['shown']): Promise<string | undefined> {
  const { project, topic, projects, research, outline, direction, plan, words, state, word } = found
  const now = () => timeOf(host)
  const today = () => now().slice(0, 10)
  let { bytes } = found
  let kept = written(state)
  /** Writes what is new. What somebody else wrote since stays, and ends the look, also where nothing is new: what follows may be a Work. */
  const keep = () => {
    const there = bytesOf(research, topic)
    if (bytes === undefined ? there !== undefined : !there?.equals(bytes))
      throw refused('the state file was changed by another writer during the look: the next look reads it')
    const contents = written(state)
    if (contents === kept) return
    writeState(research, topic, contents)
    kept = contents
    bytes = Buffer.from(contents)
  }
  const questions = () => state.rounds.flatMap((round) => round.questions)
  /** Those since the operator's last word on the Topic. */
  const since = () => state.rounds.slice(state.own_from ?? 0).flatMap((round) => round.questions)
  const isPrivate = (whole: string) => privateIn(whole, words, host.names) !== undefined
  const mask = maskOf(words, host.names)
  /** Gives the Question its Task, or throws where that would hold what is private. */
  const prepare = (one: Asked, name: string) => {
    const made = one.task ? undefined : taskOf(plan, { claims: state.claims, closed: state.closed, questions: questions() }, one, isPrivate)
    const kind = privateIn(textsOf(made?.task ?? one.task!), words, host.names)
    if (kind !== undefined) throw refused(`${name} is not sent: its Task would hold ${kind}`)
    if (made) Object.assign(one, made)
  }
  const send = async (one: Asked, round: Round, name: string) => {
    prepare(one, name)
    // The round and the Task are on disk before the Work is asked for.
    keep()
    const reports = state.tries[one.point ?? ''] ? 3 : 2
    const receipt = await host.submit({ key: keyOf(project, topic, one), project, topic, reports, task: one.task! })
    if ('refused' in receipt) throw refused(`the Host did not take ${name}: ${receipt.refused}`)
    one.work = receipt.work
    one.at = now()
    record(research, topic, one.at, {
      direction,
      round: round.n,
      point: one.point ?? null,
      proposal: one.from ?? null,
      work: receipt.work,
      title: one.title,
      reports,
      attached: one.attached ?? false,
      by: one.by ?? 'flow',
    })
    keep()
  }
  /** Takes the status and the result of each Work that ran when it was last looked at. */
  const follow = async (round: Round) => {
    for (const one of round.questions) {
      if (one.work === undefined || (one.status ?? 'running') !== 'running') continue
      const work = await host.work(one.work)
      if (!work) throw refused(`this Host holds no Work for a Question of round ${round.n}`)
      Object.assign(one, work)
    }
    keep()
  }
  const begin = (asked: Asked[]): Round => {
    const round = { n: state.rounds.length + 1, began: now(), questions: asked }
    state.rounds.push(round)
    return round
  }

  /** Does what a judgement that is in the state still leaves to do. The outline comes last: it can end the Topic. */
  const finish = async (round: Round): Promise<string> => {
    const { events, read, outline: changes } = round.after!
    append(research, events)
    if (read.length) {
      const marked = await host.mark({ works: read, note: `read by the Host for the judgement of round ${round.n} of the Topic ${topic}` })
      if (marked.refused !== undefined) throw refused(`round ${round.n} is judged, but its results could not be marked as handled: ${marked.refused}`)
    }
    writeOutline(research, topic, changes)
    delete round.after
    keep()
    return `round ${round.n} is judged: the next look goes on from there`
  }
  /**
   * Has a Work think, one step a look, and carries its answer out: `true` once that was done, else why it stands still, or nothing while
   * the Work runs. An answer that is refused is asked for once more with the reason, and later in a new row.
   */
  const think = async <T extends Trying>(
    one: T | undefined,
    of: {
      /** What it is called, in a reason. */
      name: string
      /** The name of the step in the key of its Works. */
      step: string
      /** Remembers it in the state. */
      put(one: T): void
      /** What a new row starts from. */
      begin(): Promise<Omit<T, 'try'>>
      /** Its Task; `why` of it is why the last answer was not taken, and `task` the Task of that one. */
      task(one: T): Record<string, unknown>
      /** Carries the answer out, or says why it is not taken. */
      take(one: T, work: string, answer: string): string | undefined
      rests(why: string): string
      /** Whether a row that failed is over, whatever the time, and how that is told. */
      isOver?(one: T): boolean
      sooner?: string
    },
  ): Promise<true | string | undefined> => {
    if (one?.failed !== undefined && !of.isOver?.(one)) {
      const again = Date.parse(one.failed) + AGAIN_MS
      if (host.now() < again) return of.rests(laterOf(one, of.sooner))
    }
    if (one?.work !== undefined && one.failed === undefined) {
      const { work: id } = one
      const work = await host.work(id)
      if (work?.status === 'running') return undefined
      if (work) {
        const isDone = work.status === 'succeeded'
        const answer = isDone && work.result !== undefined ? await host.text(work.result) : ''
        if (answer === undefined) return of.rests(`the answer of the ${of.name} cannot be read`)
        const why = isDone ? of.take(one, id, answer) : `${id} không xong`
        if (why === undefined) return true
        const { key: _, repository: __, commit: ___, work: ____, ...rest } = one
        one = { ...rest, why } as T
        of.put(one)
        if (one.try % IN_A_ROW === 0) {
          delete one.task
          one.failed = now()
          keep()
          return of.rests(laterOf(one, of.sooner))
        }
        one.try++
      }
      // A Host that holds no such Work never had the answer: it is asked for by the same key.
      else delete one.work
    }
    if (one?.repository === undefined || one.commit === undefined || one.failed !== undefined) {
      const place = await host.place()
      if ('missing' in place) return of.rests(place.missing)
      // One that the Host did not take is asked for as it is, unless it holds what became private since.
      if (one?.key !== undefined && one.failed === undefined && !isPrivate(textsOf(one.task!))) Object.assign(one, place)
      else {
        const next: T = one !== undefined && one.failed === undefined ? one : ({ try: (one?.try ?? 0) + 1, ...(await of.begin()) } as T)
        const task = of.task(next)
        one = { ...next, key: stepKeyOf(project, topic, of.step, next.try, task), task, ...place }
        of.put(one)
      }
    }
    // The request is on disk before the Work is asked for.
    keep()
    const { key, task, repository, commit } = one as Required<Trying>
    const receipt = await host.judge({ key, topic, repository, commit, task })
    if ('refused' in receipt) {
      // None was admitted, so it may be asked for at the place that the settings name by then.
      delete one.repository
      keep()
      return of.rests(`the Host did not take the ${of.name}: ${receipt.refused}`)
    }
    one.work = receipt.work
    keep()
    return undefined
  }
  const judge = async (round: Round): Promise<string | undefined> => {
    const came = await think<Judging>(round.judging, {
      name: 'judgement',
      step: `review-${round.n}`,
      put: (one) => (round.judging = one),
      begin: () => gather(round),
      task({ claims, proposals, why }) {
        const outlined = judgeable(outline)
        // One that the page could not show would refuse each judgement.
        outlineOf(project, outline, `${topic}.yml`)
        return judgementTask(outlined, found.aims, state, { claims, proposals }, questions(), since(), today(), mask, why)
      },
      take: (one, work, answer) => carryOut(round, one, work, answer),
      rests: (why) => rests(round.n, why),
    })
    return came === true ? finish(round) : came
  }

  /** The Work that wrote the page of the Topic as it stands. */
  const writerNow = () => said(presentPage(projects, project, topic).work)
  /**
   * Drops the report that is asked for when another writer put a page in its place since it began: that page stays, and the rule says
   * whether a new report is due. The page that this report itself has put is no other one.
   */
  const dropReplaced = (): boolean => {
    const { reporting } = state
    const there = reporting && writerNow()
    if (!there || there === reporting.page || there === reporting.work) return false
    delete state.reporting
    keep()
    return true
  }
  /** Does what a report that was taken still leaves to do: the page, the outcomes, the record, and last what the state remembers of it. */
  const publish = ({ page, outcomes, events, reported }: NonNullable<Reporting['after']>, work: string): undefined => {
    if (dropReplaced()) return
    const contents = { ...presentPage(projects, project, topic), ...page }
    const learning = join(projects, project, 'learning')
    mkdirSync(learning, { mode: 0o700, recursive: true })
    writeWhole(join(learning, `${topic}.yml`), yamlOf(contents))
    hold(research, reported.at!, { topic, work, outcomes })
    append(research, events)
    state.reported = reported
    delete state.reporting
    keep()
  }
  /** What a report is made of: the rounds that were judged and what stands. */
  const given = (): Given => ({
    outline: judgeable(outline),
    direction: found.aims,
    rounds: state.rounds.filter(({ ended }) => ended),
    claims: state.claims,
    sources: state.sources ?? {},
    today: today(),
  })
  const basisNow = () => {
    const basis = basisOf(given(), mask)
    // Each report has a source at least, so without one no answer could be taken.
    if (!basis.sources.length) throw refused('no claim stands that names a source')
    return basis
  }
  /** Has the report of the Topic written, one step a look, beside the rounds: the answer is why none is, or nothing. */
  const report = async (): Promise<string | undefined> => {
    dropReplaced()
    const one = state.reporting
    if (one?.after) return publish(one.after, one.work!)
    const isDue = isReportDue(state, outline, today())
    const rounds = state.rounds.length
    if (!isDue && (!one || one.failed !== undefined)) return one && unwritten(laterOf(one, SOONER))
    const came = await think<Reporting>(one, {
      name: 'report',
      step: `report-${one !== undefined && one.failed === undefined ? one.rounds : rounds}`,
      put: (one) => (state.reporting = one),
      begin: async () => ({ rounds, basis: basisNow(), page: writerNow() }),
      task(next) {
        const { task, why } = next
        const refusal = why === undefined ? [] : [refusedBefore(mask(why))]
        const again = (task: Record<string, unknown>) => ({ ...task, constraints: [...(task.constraints as string[]), ...refusal] })
        // It is told what it was told before, unless that holds what became private since.
        if (task && !isPrivate(textsOf(task))) return again(task)
        next.basis = basisNow()
        const { every, held } = listsOf(research)
        return again(reportTask(given(), [...every, ...held], said(presentPage(projects, project, topic).note), mask))
      },
      take: takeReport,
      rests: unwritten,
      isOver: (failed) => failed.rounds < rounds,
      sooner: SOONER,
    })
    if (came !== true) return came
    const { after, work } = state.reporting!
    return publish(after!, work!)
  }
  /** Writes what the answer makes of the Topic into the state, or says why it is not taken. */
  const takeReport = (one: Reporting, work: string, answer: string): string | undefined => {
    const basis = one.basis!
    const present = presentPage(projects, project, topic)
    const at = now()
    const before = Array.isArray(present.answers) ? present.answers.filter(isWork) : []
    // The newest, where the page has no room for all.
    const answers = [...new Set([...before.filter((id) => !basis.works.includes(id)), ...basis.works.filter(isWork)])].slice(-MOST_ANSWERS).sort()
    let made: ReturnType<typeof reportOf>
    let page: Record<string, unknown>
    const why = refusalOf(() => {
      made = reportOf(answer, basis)
      const { note, insights } = made
      page = { topic, title: needed(outline.title, 'title of the outline'), updated: at, looked: at, work, answers, insights, note }
      const whole = { ...present, ...page }
      pageOf(whole, `${topic}.yml`)
      if (Buffer.byteLength(yamlOf(whole)) > MOST_FILE) throw refused(`the page would be over ${MOST_FILE / 1024 / 1024} MiB`)
    })
    if (why !== undefined) return why
    const outcomes = newOf(research, topic, made!.outcomes)
    const { rounds } = one
    const event = { topic, round: rounds, work, claims: basis.claims, insights: made!.insights.length, state: outline.state }
    state.reporting = {
      try: one.try,
      rounds,
      page: one.page!,
      work,
      after: { page: page!, outcomes, events: [eventLine(at, 'report', event)], reported: { day: at.slice(0, 10), rounds, done: basis.done, at, work } },
    }
    keep()
    return undefined
  }
  /** What the answers of the round say. A result that cannot be read now is not taken for none. */
  const gather = async (round: Round): Promise<Gathered & { read: string[] }> => {
    const answers = new Map<Asked, Answer>()
    for (const one of round.questions) {
      if (one.status !== 'succeeded' || one.work === undefined || one.result === undefined) continue
      const result = await host.text(one.result)
      if (result === undefined) throw refused(rests(round.n, 'a result of it cannot be read'))
      answers.set(one, { result, reports: await host.reports(one.work) })
    }
    const last = Math.max(0, ...Object.keys(state.claims).map((key) => Number(/^C(\d{1,9})$/.exec(key)?.[1] ?? 0)))
    return { ...gathered(round.questions, answers, last, today()), read: [...new Set([...answers.keys()].map(({ work }) => work!))] }
  }
  /** Writes what the answer makes of the round into the state, or says why it is not taken. */
  const carryOut = (round: Round, { read, ...one }: Judging, work: string, answer: string): string | undefined => {
    const before = judgeable(outline)
    let outcome: ReturnType<typeof outcomeOf<State>>
    let changes: Changes
    const why = refusalOf(() => {
      outcome = outcomeOf(answer, {
        state,
        outline: before,
        gathered: one,
        round: round.questions,
        asked: questions(),
        since: since(),
        topic,
        n: round.n,
        work,
        today: today(),
        // A mark in the answer stands for a word that the judge did not read: nothing is asked with it.
        isPrivate: (whole) => whole.includes(MARK) || isPrivate(whole),
      })
      changes = changesOf(before, outcome.outline as Outline)
      outlineWith(found.written, changes)
    })
    if (why !== undefined) return why
    if (!outlineBytes(research, topic).equals(found.written))
      throw refused('the outline was changed by another writer during the look: the next look judges with it')
    const at = now()
    const { claims, closed, waiting, tries, sources, judged } = outcome!.state
    Object.assign(state, { claims, closed, waiting, tries, sources, judged })
    Object.assign(round, { review: work, ...outcome!.round, ended: at })
    delete round.judging
    round.after = { events: outcome!.events.map(({ kind, what }) => eventLine(at, kind, what)), read, outline: changes! }
    keep()
    return undefined
  }

  let round = state.rounds.at(-1)
  if (round?.after) return finish(round)
  // From here on the state says that no word came yet, so that the first one is known for a new one.
  state.heard ??= null
  if (word) {
    const changes = word.isNew ? changed(outline, reopen) : undefined
    // The state comes last: after a stop in between the word is acted on again, and changes nothing more.
    if (changes) writeOutline(research, topic, changes)
    Object.assign(state, { heard: word.at, own_from: word.from })
    keep()
    if (changes) return 'a word of the operator opened the Topic again: the next look goes on from there'
  }
  // The next round does not wait for a report, and none stops it.
  const reported = await report().catch((error) =>
    state.reporting?.after ? `the new report is not yet in its place (${whyOf(error)})` : unwritten(whyOf(error)),
  )
  if (outline.state !== 'active') return reported ?? (state.reporting?.work === undefined ? NOT_ACTIVE : undefined)
  const stood = await ask().catch(whyOf)
  return [...new Set([stood, reported])].filter((one) => one !== undefined).join('; ') || undefined

  /** Takes the round one step on, or opens the next one. */
  async function ask(): Promise<string | undefined> {
    if (round?.ended) round = undefined
    if (round) await follow(round)
    if (round?.answered) return judge(round)

    // What somebody else asked. A hand waits for no round, and a Schedule for one or for some hours: one judgement for all.
    const begins = textOf(outline.since, 'since')
    if (begins !== undefined && !isDay(begins) && !isTime(begins)) throw refused('since of the outline is no day or time')
    const from = begins === undefined ? -Infinity : moment(begins)
    const known = new Set(questions().flatMap((one) => [one.work ?? [], keyOf(project, topic, one)].flat()))
    // One whose receipt never came is known by its key alone.
    const rows = (await resultsUnder(found, host)).filter(({ work, key }) => !known.has(work) && !known.has(key))
    const late = rows.filter(
      ({ admittedAt, status, scheduled }) => Date.parse(admittedAt) >= from && (!scheduled || status === 'running' || status === 'succeeded'),
    )
    const isOverdue = late.some(({ scheduled, admittedAt }) => scheduled && host.now() - Date.parse(admittedAt) > HOURS * HOUR_MS)
    const held = !round && (isOverdue || state.waiting.length) ? heldBy(found, host.holdAt, shown) : undefined
    const due = round !== undefined || late.some(({ scheduled }) => !scheduled) || (isOverdue && held === undefined)
    const joining: Asked[] = []
    const take = async ({ work, admittedAt }: Row, by: string, titles?: Set<string>) => {
      const task = await host.task(work)
      if (!task || titles?.has(task.title)) return
      titles?.add(task.title)
      const point = /THIS QUESTION SERVES (P\d+)/.exec(task.context ?? '')?.[1]
      const { title, goal } = task
      joining.push({ point: plan.points.some(({ id }) => id === point) ? point! : null, title, goal, work, at: admittedAt, by })
    }
    if (!state.rounds.length) {
      // The newest answer of each Question from before the outline.
      const titles = new Set<string>()
      for (const row of rows) if (titles.size < BEFORE && row.status === 'succeeded' && Date.parse(row.admittedAt) < from) await take(row, 'before', titles)
    }
    if (due) for (const row of late) await take(row, row.scheduled ? 'schedule' : 'hand')
    if (joining.length) {
      if (round) round.questions.push(...joining)
      else round = begin(joining)
      for (const { point, work, title, by } of joining) record(research, topic, now(), { direction, round: round.n, point, work: work!, title, by })
      // All at once: the results from before the outline are looked for only while there is no round.
      keep()
      await follow(round)
    }

    if (!round) {
      if (held !== undefined) return held
      const within = withinLimit(state.waiting, since())
      const isOver = within.length < state.waiting.length
      state.waiting = within
      const changes = plan.points.length ? changed(outline, (one) => settle(one, state, since())) : undefined
      // The state comes first: an outline that is done is not looked at again for what waits.
      if (isOver || changes) keep()
      if (changes) {
        writeOutline(research, topic, changes)
        return changes.fields.some(({ point }) => point === undefined)
          ? 'nothing waits and every point is settled: the Topic is done'
          : 'a point that was asked for three times is settled: the next look goes on from there'
      }
      if (!state.waiting.length) return 'no Question waits'
      const day = today()
      // One that was asked twice is one Work, of the day of its first asking.
      const first = new Map<string, string>()
      for (const { by, work, at } of questions()) if (!by && work !== undefined && at !== undefined && !first.has(work)) first.set(work, at)
      const left = aDay - [...first.values()].filter((at) => at.startsWith(day)).length
      if (left <= 0) return `the number of Questions for this UTC day is reached: ${aDay}`
      const chosen = state.waiting.splice(0, left)
      for (const [n, one] of chosen.entries()) {
        const lack = lackOf(one)
        if (lack !== undefined) throw refused(`waiting Question ${n + 1} has no text in ${lack}`)
      }
      // Each Task tells what is asked now, so the round is there first. Where one cannot be sent, nothing of it comes on disk.
      round = begin(chosen)
      for (const [n, one] of chosen.entries()) prepare(one, `waiting Question ${n + 1}`)
    }
    for (const [n, one] of round.questions.entries()) if (one.work === undefined) await send(one, round, `Question ${n + 1} of round ${round.n}`)

    const running = round.questions.filter((one) => (one.status ?? 'running') === 'running')
    // One that no Worker began on has no time to count from, and its answer is still to come.
    const newest = Math.max(...running.map(({ started }) => (started ? Date.parse(started) : Infinity)))
    if (running.length && host.now() - newest < HOURS * HOUR_MS) return undefined
    round.answered = now()
    keep()
    return judge(round)
  }
}

/** Whether something is still to be done for a Topic that is done: of its last judgement, its last report, or for a word of the operator that opens it again. */
function isUnfinished(research: string, topic: string, outline: Record<string, unknown>, today: string): boolean {
  try {
    const { state } = readState(research, topic)
    if (state.rounds.at(-1)?.after !== undefined || state.reporting !== undefined || isReportDue(state, outline, today)) return true
    return wordOf(outline, state)?.isNew === true && changed(outline, reopen) !== undefined
  } catch {
    // Of a Topic that is done, nobody has to mend it.
    return false
  }
}

/** Reads a Topic, or says why it stands still. */
function topicOf(home: string, projects: string, project: string, research: string, topic: string, today: string): Topic | string {
  const of = <T>(what: string, run: () => T): T => {
    try {
      return run()
    } catch (error) {
      throw refused(`${what} cannot be used: ${whyOf(error)}`)
    }
  }
  // The bytes first: where the file changes in between, they are not those that stand there when it is written.
  const written = of('the outline', () => outlineBytes(research, topic))
  const outline = of('the outline', () => mapOf(join(research, 'topics', `${topic}.yml`)) ?? {})
  // A judgement that ends the Topic may have been stopped right after it said so, and the last report comes after it.
  if (outline.state !== 'active' && !(outline.state === 'done' && isUnfinished(research, topic, outline, today))) return NOT_ACTIVE
  const direction = of('the outline', () => needed(outline.direction, 'direction'))
  // Before the direction is read: a press that is carried out in between is in the direction by then.
  let waits: string | undefined
  try {
    waits = createInbox(home, 'session').waitingState(project, research, direction)
  } catch (error) {
    throw refused(`research/inbox cannot be used, and a pause may wait there: ${whyOf(error)}`)
  }
  const found = of('its direction', () => {
    if (/[/\\\0]/.test(direction)) throw refused('the outline names none')
    const directions = below(research, 'directions')
    const map = directions === undefined ? undefined : mapOf(join(directions, `${direction}.yml`))
    if (!map) throw refused('it is not there')
    return map
  })
  if ((waits ?? found.state) !== 'approved') return 'the state of its direction is not approved'
  const words = of('its direction', () => wordsOf(found.private))
  const plan = of('the outline or its direction', () => planOf(outline, found))
  const { state, bytes } = of('the state file', () => readState(research, topic))
  const word = of('the outline', () => wordOf(outline, state))
  return { project, topic, projects, research, outline, written, direction, aims: found, plan, words, state, bytes, word }
}

const whyOf = (error: unknown) => (error instanceof Refused ? error.message.trim() : `a file could not be read or written (${codeOf(error)})`)

/** The most of its own Questions that the Topic asks in a day: the outline may name another number than the Project. */
function dayOf({ outline: { a_day: own } }: Topic, aDay: number): number {
  if (own === undefined || own === null) return aDay
  if (!Number.isSafeInteger(own) || (own as number) < 1) throw refused('a_day of the outline is no whole number from 1 on')
  return own as number
}

/**
 * One look at every Topic of each Project that is given to the Host. The answer says why a Topic stands still, by
 * `<project>/<topic>`, or by `<project>` alone for all of it, in no word of a file; of a Topic whose round runs it says nothing.
 */
export async function turn(home: string, host: Host): Promise<Map<string, string | undefined>> {
  const stands = new Map<string, string | undefined>()
  const projects: { project: string; directory: string }[] = []
  eachProject(home, [], (project, directory) => projects.push({ project, directory }))
  for (const { project, directory } of projects) {
    try {
      const flow = flowOf(directory)
      if (!flow) continue
      if ('fault' in flow) throw refused(flow.fault)
      const research = join(directory, 'research')
      let said: ReturnType<Inbox['shown']> | undefined
      // All the files of the Project are read for it: once a look, and only when a Topic asks.
      const shown = () => (said ??= createInbox(home, 'session').shown(project))
      const own: string[] = []
      /** What keeps a part of the look from its end, which stops no Topic. */
      const left: string[] = []
      const quietly = async (what: string, run: () => unknown) => {
        let why: string | undefined
        try {
          const kept = await run()
          if (isText(kept)) why = kept
        } catch (error) {
          why = whyOf(error)
        }
        if (why !== undefined) left.push(`${what}: ${why}`)
      }
      const mask = maskOf([], host.names)
      await quietly('a word of the operator is not carried out yet', () => carryWords(research, host.now(), mask))
      await quietly('what was approved is not all on the work list', () => carryApproved(research, project, host, mask))
      for (const file of ymls(below(research, 'topics'))) {
        const topic = file.slice(0, -'.yml'.length)
        if (!isPlain(topic)) continue
        const key = `${project}/${topic}`
        own.push(key)
        try {
          const found = topicOf(home, join(directory, '..'), project, research, topic, timeOf(host).slice(0, 10))
          stands.set(key, typeof found === 'string' ? found : await step(found, dayOf(found, flow.aDay), host, shown))
        } catch (error) {
          stands.set(key, whyOf(error))
        }
      }
      // An answer may have made room, and a judgement changed a level, whether or not a report was written.
      await quietly('what came of the reports is not sorted', () => offer(research, timeOf(host)))
      if (left.length) for (const key of own) stands.set(key, [stands.get(key), ...left].filter(isText).join('; '))
    } catch (error) {
      stands.set(project, whyOf(error))
    }
  }
  return stands
}

/** How many claims came of a judged round, and how many stand. They are counted, so that it holds also for one that was judged outside the Host. */
function countedOf({ questions, dropped }: Round, claims: State['claims']): { claims: number; stand: number } {
  const works = new Set<unknown>(questions.flatMap(({ work }) => work ?? []))
  const stand = Object.values(claims).filter(({ work }) => works.has(work)).length
  return { claims: stand + (Array.isArray(dropped) ? dropped.length : 0), stand }
}

/** What `topic.show` tells of the rounds of a Topic, or nothing where its Project is not given to the Host. `stands` is what the last turn said. */
export function shownFlow(home: string, project: string, topic: string, stands: string | undefined): Result<'topic.show'>['flow'] {
  const directory = join(home, 'projects', project)
  if (flowOf(directory) === undefined) return undefined
  let state: State
  try {
    state = readState(join(directory, 'research'), topic).state
  } catch (error) {
    return { stands: `the state file cannot be used: ${whyOf(error)}` }
  }
  const round = state.rounds.at(-1)
  const judged = state.rounds.findLast(({ review }) => isText(review))
  const { judging } = round ?? {}
  const isJudged = judging?.work !== undefined && judging.failed === undefined
  const { reporting } = state
  const last = reportedOf(state)
  return {
    ...(round
      ? {
          round: {
            n: round.n,
            began: round.began,
            ...(round.answered === undefined ? {} : { answered: round.answered }),
            questions: round.questions.map(({ title, point, by, work, status }) => ({
              title,
              ...(isText(point) ? { point } : {}),
              ...(isText(by) ? { by } : {}),
              ...(work === undefined ? {} : { work, status: status ?? 'running' }),
            })),
          },
        }
      : {}),
    ...(isJudged ? { judging: { round: round!.n, try: judging.try, work: judging.work! } } : {}),
    ...(judged ? { judged: { round: judged.n, work: judged.review!, ...countedOf(judged, state.claims) } } : {}),
    ...(reporting?.work !== undefined && reporting.failed === undefined
      ? { reporting: { rounds: reporting.rounds, try: reporting.try, work: reporting.work } }
      : {}),
    ...(last ? { reported: { at: last.at ?? last.day, rounds: last.rounds, ...(last.work === undefined ? {} : { work: last.work }) } } : {}),
    waiting: state.waiting.length,
    // The state is newer than the end of the turn that wrote it.
    ...(stands !== undefined ? { stands } : round?.answered !== undefined && !round.ended && !isJudged ? { stands: rests(round.n) } : {}),
  }
}
