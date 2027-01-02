/**
 * What came of the reports of a Project: `research/outcomes.yml` has the outcomes that are offered or have an answer, and
 * `research/held.yml` those that wait behind them. The Topics of a Project share both, so each change is read, reckoned and written
 * without a pause. An entry that goes from one file to the other is first written down in `state/.outcomes.json`: what a stop leaves
 * half done is brought to its end before either file is read again.
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { z } from 'zod'
import { alike } from './answers.ts'
import { below, isMap, MOST_FILE, read, Refused, refused } from './files.ts'
import { resultTakes } from './inbox.ts'
import { LEVELS } from './judge.ts'
import { documentOf, isDay, isPlain, isText, isTime, mapOf, moment, resultOf } from './learning.ts'
import { eventLine, said } from './question.ts'
import { append, tailOf, writeWhole } from './records.ts'
import type { Proposed } from './report.ts'

/** The most that waits for the operator in one direction: things to do, and insights. */
const OFFERED = { todo: 3, insight: 2 }
/** From this share of common words on, two outcomes are not offered together, and a new one repeats one that was told. */
const SAME = 0.6
const REPEATS = 0.7
/** The most new outcomes of a report, and the most of one Topic that wait. */
const NEW = 2
const WAITING = 4

type Entry = Record<string, unknown>
const FILES = { every: 'outcomes.yml', held: 'held.yml' } as const
interface Lists {
  every: unknown[]
  held: unknown[]
}
const pendingSchema = z.object({
  /** Each entry that changes, and whether it is offered then. */
  entries: z.array(z.object({ entry: z.looseObject({ id: z.string() }), offered: z.boolean() })),
  lines: z.array(z.string()),
})
type Pending = z.infer<typeof pendingSchema>
const pendingOf = (research: string) => join(research, 'state', '.outcomes.json')

/** For another reader of YAML too, which can take a day or a `no` without quotes for something else. */
export const yamlOf = (value: unknown) =>
  stringify(value, { lineWidth: 0, defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN', aliasDuplicateObjects: false })

function listIn(research: string, file: string): unknown[] {
  try {
    const all = documentOf(join(research, file))?.value ?? []
    if (!Array.isArray(all)) throw refused('is no YAML list')
    return all
  } catch (error) {
    throw error instanceof Refused ? refused(`${file} cannot be used: ${error.message.trim()}`) : error
  }
}
const filesOf = (research: string): Lists => ({ every: listIn(research, FILES.every), held: listIn(research, FILES.held) })
const idOf = (entry: unknown) => (isMap(entry) && typeof entry.id === 'string' ? entry.id : undefined)
/** The number of an ID such as `O12`. */
const numberOf = (id: string | undefined) => Number(/^\D{0,20}(\d{1,9})$/.exec(id ?? '')?.[1] ?? Number.POSITIVE_INFINITY)

/** The lists with these changes. One that has them stays as it is, and so does an entry that the operator answered meanwhile. */
function changed({ every, held }: Lists, { entries }: Pending): Lists {
  const byId = (list: readonly unknown[]) => new Map(list.flatMap((one) => (isMap(one) ? [[idOf(one), one] as const] : [])))
  const [shown, waiting] = [byId(every), byId(held)]
  const isAnswered = (id: string) => (shown.get(id)?.state ?? 'proposed') !== 'proposed'
  const moves = new Set(entries.map(({ entry }) => entry.id))
  const rest = (one: unknown) => !moves.has(idOf(one) ?? '')
  const lists: Lists = { every: every.filter((one) => rest(one) || isAnswered(idOf(one)!)), held: held.filter(rest) }
  for (const { entry, offered } of entries)
    if (!isAnswered(entry.id))
      lists[offered ? 'every' : 'held'].push({
        ...(shown.get(entry.id) ?? waiting.get(entry.id) ?? entry),
        ...(entry.level === undefined ? {} : { level: entry.level }),
        // Of one that goes from the one list to the other with its answer.
        ...(entry.answer === undefined ? {} : { state: entry.state, answer: entry.answer }),
      })
  const inOrder = (list: unknown[]) =>
    list.sort((a, b) => {
      const [x, y] = [numberOf(idOf(a)), numberOf(idOf(b))]
      return x === y ? 0 : x - y
    })
  return { every: inOrder(lists.every), held: inOrder(lists.held) }
}

/** Brings to its end what a stop left half done. */
function mend(research: string): void {
  const state = below(research, 'state')
  const path = pendingOf(research)
  const found = state === undefined ? undefined : read(path, 'state/.outcomes.json', 16 * MOST_FILE)
  if (!found) return
  let pending: Pending | undefined
  try {
    pending = pendingSchema.safeParse(JSON.parse(found.bytes.toString())).data
  } catch {
    // Told below, in no word of the file.
  }
  if (!pending) throw refused('state/.outcomes.json cannot be used: it has not the form of a change of the outcomes')
  const before = filesOf(research)
  const after = changed(before, pending)
  const texts = (['held', 'every'] as const).flatMap((key) => {
    const text = yamlOf(after[key])
    return text === yamlOf(before[key]) ? [] : [[FILES[key], text] as const]
  })
  for (const [file, text] of texts) writeWhole(join(research, file), text)
  append(research, pending.lines)
  rmSync(path)
}

/** Both lists as they stand, with nothing half done. */
export function listsOf(research: string): Lists {
  mend(research)
  return filesOf(research)
}
const isRepeated = (what: string, told: readonly unknown[]) => told.some((one) => isMap(one) && (one.what === what || alike(what, said(one.what)) >= REPEATS))

/** The outcomes of a report that are new to the Project, as many as may wait of one Topic. */
export function newOf(research: string, topic: string, outcomes: readonly Proposed[]): Proposed[] {
  const { every, held } = listsOf(research)
  const told = [...every, ...held]
  const waiting = told.filter((one) => isMap(one) && one.topic === topic && one.state === 'proposed').length
  return outcomes.filter(({ what }) => !isRepeated(what, told)).slice(0, Math.max(0, Math.min(NEW, WAITING - waiting)))
}

/** The direction of a Topic and the levels of its points; nothing without an outline, and `unread` where it cannot be read. */
function outlineIn(research: string, topic: unknown): { direction: unknown; levels: Map<unknown, unknown> } | 'unread' | undefined {
  if (!isPlain(topic)) return undefined
  try {
    const topics = below(research, 'topics')
    const outline = topics === undefined ? undefined : mapOf(join(topics, `${topic}.yml`))
    if (!outline) return undefined
    const points = (Array.isArray(outline.points) ? outline.points : []).filter(isMap)
    return { direction: outline.direction, levels: new Map(points.map(({ id, level }) => [id, level])) }
  } catch {
    // The Topic itself says what is wrong with it.
    return 'unread'
  }
}
const rankOf = (level: unknown) => Math.max(0, LEVELS.indexOf(said(level)))

function textOf(list: unknown[]): string {
  const text = yamlOf(list)
  if (Buffer.byteLength(text) > MOST_FILE) throw refused(`a list of the outcomes would be over ${MOST_FILE / 1024 / 1024} MiB`)
  return text
}

/** Throws where a list with these changes would be one that the readers could not take. */
function requireRoom(lists: Lists, pending: Pending): void {
  for (const list of Object.values(changed(lists, pending))) textOf(list)
}
/** Writes these changes of the lists, with their records, so that a stop in between loses none. */
function commit(research: string, lists: Lists, pending: Pending): void {
  requireRoom(lists, pending)
  mkdirSync(join(research, 'state'), { recursive: true })
  writeWhole(pendingOf(research), JSON.stringify(pending))
  mend(research)
}

/** An answer of the operator, as the entry of its outcome holds it. */
export interface Answer {
  at: string
  by: string
  said: string
  why: string
}
/**
 * What writes the answer to the outcome, or why it takes none, in no word of a file. One that is held then stands among those that were
 * told. An answer that stands there already is not written again.
 */
export function answering(research: string, { topic, outcome }: { topic: string; outcome: string }, answer: Answer): (() => void) | string {
  const lists = listsOf(research)
  const all = [...lists.every, ...lists.held].filter(isMap)
  const entry = all.find((one) => one.id === outcome && one.topic === topic)
  if (!entry) return 'the outcome is not there'
  // The lists tell their entries by the ID alone.
  if (all.filter(({ id }) => id === outcome).length > 1) return 'another outcome has the same ID'
  const { answer: last } = entry
  if (isMap(last) && last.at === answer.at && last.said === answer.said) return () => {}
  const result = resultOf('', entry, 0)
  if (!result) return 'the entry of the outcome cannot be used'
  if (!Object.hasOwn(resultTakes(result), answer.said)) return 'the outcome does not take that answer in its state'
  const answered = { ...entry, id: outcome, state: answer.said, answer }
  if (lists.held.includes(entry)) {
    const pending: Pending = { entries: [{ entry: answered, offered: true }], lines: [] }
    // Before the word is begun: one that was begun and cannot be ended would keep back every later one.
    requireRoom(lists, pending)
    return () => commit(research, lists, pending)
  }
  const text = textOf(lists.every.map((one) => (one === entry ? answered : one)))
  return () => writeWhole(join(research, FILES.every), text)
}

type Listed = Entry & { id: string; state?: unknown; topic: string; what: string }
/**
 * The outcomes that were approved and are not done, how many of them cannot go on the work list, and those with an item there that the
 * operator turned down since.
 */
export function approvedIn(research: string): { approved: Listed[]; left: number; turned: Listed[] } {
  const { every, held } = listsOf(research)
  const ids = [...every, ...held].map(idOf)
  const all = every.filter((one) => isMap(one) && one.state === 'approved') as Entry[]
  const isListable = (one: unknown): one is Listed =>
    isMap(one) && /^O\d{1,9}$/.test(said(one.id)) && ids.filter((id) => id === one.id).length === 1 && isPlain(one.topic) && isText(one.what)
  const approved = all.filter(isListable)
  const turned = every.filter(isListable).filter(({ state, item }) => (state === 'dropped' || state === 'later') && isText(item))
  return { approved, left: all.length - approved.length, turned }
}
/** Sets these fields of an outcome that is in this state still; one that is `undefined` goes. */
export function setListed(research: string, { id, state }: Pick<Listed, 'id' | 'state'>, fields: Entry): void {
  const { every } = listsOf(research)
  const text = textOf(every.map((one) => (isMap(one) && one.id === id && one.state === state ? { ...one, ...fields } : one)))
  writeWhole(join(research, FILES.every), text)
}

/** Puts what a report brought behind what waits, each with a number of its own. Whether the operator is shown one, `offer` says. */
export function hold(research: string, at: string, { topic, work, outcomes }: { topic: string; work: string; outcomes: readonly Proposed[] }): void {
  const lists = listsOf(research)
  const told = [...lists.every, ...lists.held]
  const news = outcomes.filter(({ what }) => !isRepeated(what, told))
  if (!news.length) return
  // The records tell also of one that somebody took out of the lists.
  const ids = [...told.map(idOf), ...[...tailOf(research).matchAll(/"outcome": "(O\d{1,9})"/g)].map(([, id]) => id)]
  let last = ids
    .map(numberOf)
    .filter(Number.isFinite)
    .reduce((most, one) => Math.max(most, one), 0)
  const pending: Pending = { entries: [], lines: [] }
  for (const outcome of news) {
    const entry = { id: `O${++last}`, topic, ...outcome, state: 'proposed', at }
    const { kind, points, level } = outcome
    pending.entries.push({ entry, offered: false })
    pending.lines.push(eventLine(at, 'outcome', { topic, outcome: entry.id, outcome_kind: kind, points, level, report: work }))
  }
  commit(research, lists, pending)
}

/** The moment that a field names, or one before all where it names none. */
const whenOf = (value: unknown) => (isDay(value) || isTime(value) ? moment(value as string) : -Infinity)
/** Whether nothing is left to do of a result: it is done, and a word on its use changes nothing of that. */
const isEnded = ({ kind, state }: Entry) => state === 'done' || Object.hasOwn(resultTakes({ id: '', kind: said(kind), state: said(state) }), 'unused')

/**
 * Chooses which outcomes wait for the operator: the best few of each direction. The others are held. An answer alone brings none of them
 * up: one comes when its evidence gets better, or when nothing that was approved in its direction is left to do, and then until the next
 * answer there. `gone` are the approved ones whose item the work list does not have any more: nobody will build them, so they count for none.
 */
export function offer(research: string, at: string, gone: ReadonlySet<string> = new Set()): void {
  const lists = listsOf(research)
  const { every, held } = lists
  const counts = new Map<string, number>()
  for (const one of [...every, ...held]) {
    const id = idOf(one)
    if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const outlines = new Map<unknown, ReturnType<typeof outlineIn>>()
  const outlineOf = (topic: unknown) => {
    if (!outlines.has(topic)) outlines.set(topic, outlineIn(research, topic))
    return outlines.get(topic)
  }

  /** By direction, the last answer, when the last result was done, and whether an approved one is not done yet. */
  const answered = new Map<unknown, { last: number; ended: number; isBusy: boolean }>()
  const ofDirection = (direction: unknown) => answered.get(direction ?? null) ?? { last: -Infinity, ended: -Infinity, isBusy: false }
  /** An answer stands under a Topic whose direction is not known now: it may be one of any. */
  let isUnsure = false
  for (const one of every) {
    if (!isMap(one) || one.state === 'proposed' || (one.state === 'approved' && gone.has(idOf(one) ?? ''))) continue
    const outline = outlineOf(one.topic)
    if (outline === 'unread') {
      isUnsure = true
      continue
    }
    const of = { ...ofDirection(outline?.direction) }
    const said = isMap(one.answer) ? whenOf(one.answer.at) : -Infinity
    if (isEnded(one)) of.ended = Math.max(of.ended, isTime(one.done_at) ? moment(one.done_at) : said)
    else of.last = Math.max(of.last, said)
    of.isBusy ||= one.state === 'approved'
    answered.set(outline?.direction ?? null, of)
  }

  const waiting: { entry: Entry & { id: string }; was: unknown; shown: boolean; isFree: boolean; direction: unknown }[] = []
  const add = (entry: unknown, shown: boolean) => {
    // What has no ID of its own cannot be told from another entry, and stays where it is.
    if (!isMap(entry) || typeof entry.id !== 'string' || counts.get(entry.id) !== 1) return
    const { id, topic, points, level: was } = entry
    const outline = outlineOf(topic)
    if (outline === 'unread') return
    const weakest =
      outline && Array.isArray(points) && points.length ? points.reduce((least, one) => Math.min(least, rankOf(outline.levels.get(one))), 3) : undefined
    const level = weakest === undefined ? was : LEVELS[weakest]
    const { last, ended, isBusy } = ofDirection(outline?.direction)
    const isFree = shown || (!isUnsure && !isBusy && (last === -Infinity || Math.max(whenOf(entry.at), ended) > last))
    waiting.push({ entry: { ...entry, id, ...(level === undefined ? {} : { level }) }, was, shown, isFree, direction: outline?.direction })
  }
  for (const one of every) if (isMap(one) && one.state === 'proposed') add(one, true)
  for (const one of held) add(one, false)

  // What the operator may have seen stays before what is new. The best of each Topic comes before the second of any, so that no Topic
  // hides another one of its direction.
  const nth = new Map<string, number>()
  const order = waiting
    .filter(({ entry, was, isFree }) => !entry.same && rankOf(entry.level) > 0 && (isFree || rankOf(entry.level) > rankOf(was)))
    .sort((a, b) => {
      const [x, y] = [said(a.entry.at), said(b.entry.at)]
      return Number(b.shown) - Number(a.shown) || rankOf(b.entry.level) - rankOf(a.entry.level) || (x < y ? -1 : x > y ? 1 : 0)
    })
    .map((one) => {
      const key = JSON.stringify([one.entry.topic, one.entry.kind === 'insight'])
      nth.set(key, (nth.get(key) ?? 0) + 1)
      return { one, nth: nth.get(key)! }
    })
    .sort((a, b) => a.nth - b.nth)
  const room = new Map<string, number>()
  const chosen = new Set<(typeof waiting)[number]>()
  for (const { one } of order) {
    const isInsight = one.entry.kind === 'insight'
    const key = JSON.stringify([one.direction ?? null, isInsight])
    const count = room.get(key) ?? 0
    if (count >= OFFERED[isInsight ? 'insight' : 'todo']) continue
    if ([...chosen].some(({ entry }) => alike(said(one.entry.what), said(entry.what)) >= SAME)) continue
    room.set(key, count + 1)
    chosen.add(one)
  }

  // A rise that finds no room today is seen as one again at the next look.
  for (const one of waiting) if (!one.shown && !chosen.has(one) && rankOf(one.entry.level) > rankOf(one.was)) one.entry.level = one.was
  const changes = waiting.filter((one) => chosen.has(one) !== one.shown || one.entry.level !== one.was)
  if (!changes.length) return
  const lines = changes.flatMap((one) => {
    const { id, topic, level } = one.entry
    return chosen.has(one) === one.shown ? [] : [eventLine(at, 'offer', { topic, outcome: id, level: level ?? null, offered: chosen.has(one) })]
  })
  commit(research, lists, { entries: changes.map((one) => ({ entry: one.entry, offered: chosen.has(one) })), lines })
}
