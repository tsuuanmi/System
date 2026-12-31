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
import { LEVELS } from './judge.ts'
import { documentOf, isPlain, mapOf } from './learning.ts'
import { eventLine, said } from './question.ts'
import { append, tailOf, writeWhole } from './records.ts'
import type { Proposed } from './report.ts'

/** What waits for the operator in one direction: things to do, and insights. */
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

/**
 * Chooses which outcomes wait for the operator: the best few of each direction. The others are held, and come up when an answer makes
 * room or their evidence gets better. `fresh` are those of a report that was just written: each gets its number, and is new.
 */
export function offer(research: string, at: string, fresh?: { topic: string; work: string; outcomes: readonly Proposed[] }): void {
  const { every, held } = listsOf(research)
  const told = [...every, ...held]
  const counts = new Map<string, number>()
  for (const one of told) {
    const id = idOf(one)
    if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const lines: string[] = []
  const waiting: { entry: Entry & { id: string }; shown: boolean; isNew: boolean; direction: unknown }[] = []
  const outlines = new Map<unknown, ReturnType<typeof outlineIn>>()
  const add = (entry: unknown, shown: boolean, isNew = false) => {
    // What has no ID of its own cannot be told from another entry, and stays where it is.
    if (!isMap(entry) || typeof entry.id !== 'string' || (!isNew && counts.get(entry.id) !== 1)) return
    const { topic, points } = entry
    if (!outlines.has(topic)) outlines.set(topic, outlineIn(research, topic))
    const outline = outlines.get(topic)
    if (outline === 'unread') return
    const level = outline && Array.isArray(points) && points.length ? LEVELS[Math.min(...points.map((id) => rankOf(outline.levels.get(id))))] : entry.level
    waiting.push({ entry: { ...entry, id: entry.id, ...(level === undefined ? {} : { level }) }, shown, isNew, direction: outline?.direction })
  }
  for (const one of every) if (isMap(one) && one.state === 'proposed') add(one, true)
  for (const one of held) add(one, false)
  const news = (fresh?.outcomes ?? []).filter(({ what }) => !isRepeated(what, told))
  if (fresh && news.length) {
    // The records tell also of one that somebody took out of the lists.
    const numbers = [...counts.keys(), ...[...tailOf(research).matchAll(/"outcome": "(O\d{1,9})"/g)].map(([, id]) => id!)].map(numberOf)
    let last = numbers.filter(Number.isFinite).reduce((most, one) => Math.max(most, one), 0)
    for (const outcome of news) {
      const entry = { id: `O${++last}`, topic: fresh.topic, ...outcome, state: 'proposed', at }
      add(entry, false, true)
      const { kind, points, level } = outcome
      lines.push(eventLine(at, 'outcome', { topic: fresh.topic, outcome: entry.id, outcome_kind: kind, points, level, report: fresh.work }))
    }
  }

  // What the operator may have seen stays before what is new. The best of each Topic comes before the second of any, so that no Topic
  // hides another one of its direction.
  const nth = new Map<string, number>()
  const order = waiting
    .filter(({ entry }) => !entry.same && rankOf(entry.level) > 0)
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

  const levels = new Map(told.flatMap((one) => (isMap(one) ? [[one.id, one.level] as const] : [])))
  const changes = waiting.filter((one) => one.isNew || chosen.has(one) !== one.shown || one.entry.level !== levels.get(one.entry.id))
  if (!changes.length) return
  for (const one of changes)
    if (chosen.has(one) !== one.shown) {
      const { id, topic, level } = one.entry
      lines.push(eventLine(at, 'offer', { topic, outcome: id, level: level ?? null, offered: chosen.has(one) }))
    }
  const pending: Pending = { entries: changes.map((one) => ({ entry: one.entry, offered: chosen.has(one) })), lines }
  // One that the readers could not take is not begun.
  for (const list of Object.values(changed({ every, held }, pending)))
    if (Buffer.byteLength(yamlOf(list)) > MOST_FILE) throw refused(`a list of the outcomes would be over ${MOST_FILE / 1024 / 1024} MiB`)
  mkdirSync(join(research, 'state'), { recursive: true })
  writeWhole(pendingOf(research), JSON.stringify(pending))
  mend(research)
}
