/**
 * The rounds of the Topics of a Project that is given to the Host: a round sends the Questions that wait, takes in those that somebody
 * else asked under the Topic, and ends its part once every answer is there. `flow.yml` of the Project says that the Host does it, and
 * `state/<topic>.json` is what is remembered of a Topic. This is the one reader and writer of both, and the one writer of `events.jsonl`.
 * Its caller gives it the Works. It reads and writes files in turn, so it runs in a thread of its own (`turn.ts`).
 */
import { appendFileSync, closeSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Result } from '@system/api'
import { pairOf } from '@system/api/questions'
import { z } from 'zod'
import { below, codeOf, isMap, parsed, read, Refused, refused, ymls } from './files.ts'
import { createInbox } from './inbox.ts'
import { eachProject, isDay, isPlain, isText, isTime, listOf, mapOf, needed, textOf } from './learning.ts'
import { privateIn, wordsOf, type Names } from './private.ts'
import { eventLine, keyOf, lackOf, planOf, taskOf, textsOf, type Asked, type Plan } from './question.ts'
import type { Row } from './results.ts'

const HOUR_MS = 3_600_000
/** How long a round waits for an answer after it was asked for, and a Schedule's Question for a round. */
const HOURS = 6
const A_DAY = 12
/** The most results from before the outline that its first round takes in. */
const BEFORE = 12
/** The state holds every Task that was sent, so it grows past what another file may have. */
const MOST_STATE = 64 * 1024 * 1024
/** How much of the end of `events.jsonl` is looked at for a line that a stop of the Host left without its place in the state. */
const TAIL = 1024 * 1024

interface Round {
  n: number
  began: string
  questions: Asked[]
  /** When every answer was there. */
  answered?: string
  /** When it was judged. */
  ended?: unknown
}
export interface State {
  rounds: Round[]
  claims: Record<string, Record<string, unknown>>
  closed: string[]
  waiting: Asked[]
  /** By point, how often it was asked without an answer. */
  tries: Record<string, unknown>
  reported: unknown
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
  task: z.record(text, z.unknown()).optional(),
})
const stateSchema = z.looseObject({
  rounds: z.array(z.looseObject({ n: z.int().nonnegative(), began: text, answered: time.optional(), questions: z.array(question) })).optional(),
  claims: z.record(text, z.looseObject({})).optional(),
  closed: z.array(text).optional(),
  waiting: z.array(z.looseObject({})).optional(),
  tries: z.record(text, z.unknown()).optional(),
})

/** What the Host gives a turn. */
export interface Host {
  now(): number
  names: Names
  /** The results of a Project, newest first. */
  results(project: string): Promise<Row[]>
  /** How a Work stands, or nothing where the Host holds none of that ID. */
  work(id: string): Promise<{ status: string; result?: string } | undefined>
  /** What a Work was asked, or nothing where that cannot be read. */
  task(id: string): Promise<{ title: string; goal: string; context?: string } | undefined>
  /** Admits the Work of this key, or finds it. `refused` is why the Host takes none now. */
  submit(order: Order): Promise<{ work: string } | { refused: string }>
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
  const path = join(directory, `${topic}.json`)
  writeFileSync(`${path}.tmp`, contents)
  renameSync(`${path}.tmp`, path)
}

/** Adds one line for a Question of a round, but where the end of the file has it: a stop can come between this and the state. */
function record(research: string, topic: string, at: string, { direction, ...what }: Record<string, unknown> & { work: string }): void {
  const path = join(research, 'events.jsonl')
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && !stat.isFile()) throw refused('events.jsonl is a link or no file')
  let tail = ''
  if (stat?.size) {
    const part = Buffer.alloc(Math.min(stat.size, TAIL))
    const fd = openSync(path, 'r')
    try {
      tail = part.toString('utf8', 0, readSync(fd, part, 0, part.length, stat.size - part.length))
    } finally {
      closeSync(fd)
    }
  }
  const marks = ['"kind": "question"', `"topic": ${JSON.stringify(topic)}`, `"work": ${JSON.stringify(what.work)}`]
  if (tail.split('\n').some((one) => marks.every((mark) => one.includes(mark)))) return
  // A line that a stop cut off stays by itself.
  appendFileSync(path, `${tail === '' || tail.endsWith('\n') ? '' : '\n'}${eventLine(at, 'question', { direction, topic, ...what })}`)
}

/** The moment of a day or time of a file. One without a zone is in UTC. */
const moment = (value: string) => Date.parse(/T.*(?:Z|[+-]\d\d:?\d\d)$/.test(value) || !value.includes('T') ? value : `${value}Z`)

/** A Topic with its outline and direction, as one turn found them. */
interface Topic {
  project: string
  topic: string
  /** The directory `projects/` of the Host home. */
  projects: string
  research: string
  outline: Record<string, unknown>
  direction: string
  plan: Plan
  words: string[]
  state: State
  /** The state file as it was read, or nothing where there was none. */
  bytes: Buffer | undefined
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
        for (const file of ymls(directory).filter((one) => pairOf(one)?.topic === topic))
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

const rests = (n: number) => `round ${n} has its answers, and is not judged: until it is, nothing more is asked`

/** Takes the Topic one step on. The answer is why it stands still, or nothing while a round runs. */
async function step(found: Topic, aDay: number, host: Host): Promise<string | undefined> {
  const { project, topic, research, outline, direction, plan, words, state } = found
  const now = () => `${new Date(host.now()).toISOString().slice(0, 19)}Z`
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
  const isPrivate = (whole: string) => privateIn(whole, words, host.names) !== undefined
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

  let round = state.rounds.at(-1)
  if (round?.ended) round = undefined
  if (round) await follow(round)
  if (round?.answered) return rests(round.n)

  // What somebody else asked. A hand waits for no round, and a Schedule for one or for some hours: one judgement for all.
  const since = textOf(outline.since, 'since')
  if (since !== undefined && !isDay(since) && !isTime(since)) throw refused('since of the outline is no day or time')
  const from = since === undefined ? -Infinity : moment(since)
  const known = new Set(questions().flatMap((one) => [one.work ?? [], keyOf(project, topic, one)].flat()))
  // One whose receipt never came is known by its key alone.
  const rows = (await resultsUnder(found, host)).filter(({ work, key }) => !known.has(work) && !known.has(key))
  const late = rows.filter(
    ({ admittedAt, status, scheduled }) => Date.parse(admittedAt) >= from && (!scheduled || status === 'running' || status === 'succeeded'),
  )
  const due = round !== undefined || late.some(({ scheduled, admittedAt }) => !scheduled || host.now() - Date.parse(admittedAt) > HOURS * HOUR_MS)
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
    if (!state.waiting.length) return 'no Question waits'
    const day = now().slice(0, 10)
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
  if (running.length && host.now() - Math.max(...running.map(({ at }) => Date.parse(at ?? ''))) < HOURS * HOUR_MS) return undefined
  round.answered = now()
  keep()
  return rests(round.n)
}

/** Reads a Topic, or says why it stands still. */
function topicOf(home: string, projects: string, project: string, research: string, topic: string): Topic | string {
  const of = <T>(what: string, run: () => T): T => {
    try {
      return run()
    } catch (error) {
      throw refused(`${what} cannot be used: ${whyOf(error)}`)
    }
  }
  const outline = of('the outline', () => mapOf(join(research, 'topics', `${topic}.yml`)) ?? {})
  if (outline.state !== 'active') return 'the state of its outline is not active'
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
  return { project, topic, projects, research, outline, direction, plan, words, state, bytes }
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
      for (const file of ymls(below(research, 'topics'))) {
        const topic = file.slice(0, -'.yml'.length)
        if (!isPlain(topic)) continue
        const key = `${project}/${topic}`
        try {
          const found = topicOf(home, join(directory, '..'), project, research, topic)
          stands.set(key, typeof found === 'string' ? found : await step(found, dayOf(found, flow.aDay), host))
        } catch (error) {
          stands.set(key, whyOf(error))
        }
      }
    } catch (error) {
      stands.set(project, whyOf(error))
    }
  }
  return stands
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
    waiting: state.waiting.length,
    // The state is newer than the end of the turn that wrote it.
    ...(round?.answered !== undefined && !round.ended ? { stands: rests(round.n) } : stands === undefined ? {} : { stands }),
  }
}
