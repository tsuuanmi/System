/**
 * The thread that answers `direction.list`, `topic.show` and `research.say` for `thread.ts`, and which Topics a Schedule passes over. It reads and writes the files through
 * `learning.ts` and `inbox.ts`, as the dashboard does; here is only the form of an answer to a session: without emails, in pages, and
 * with a word where something was shortened.
 */
import { join } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import type { Params, Result } from '@system/api'
import {
  createInbox,
  directedTopics,
  directionTakes,
  heldTopics,
  MOST_TEXT,
  MOST_WAITING,
  resultTakes,
  seenOf,
  thingOf,
  type Refusal,
  type Stood,
} from './inbox.ts'
import { Refused } from './files.ts'
import type { Undone } from './flow.ts'
import { readLearning, type Learning } from './learning.ts'
import { withoutEmails } from './private.ts'
import { flowOf, shownFlow } from './rounds.ts'

/** What is asked of the thread; `undone` is what the looks left undone of the directions; `stands` is why the Topic stands still, and `named` are the Topics, as `<project>/<topic>`, that only the Host knows; `held` are the Topics of Questions that a Schedule could ask. */
export type Asked =
  | { read: 'directions'; params: Params<'direction.list'>; undone: Undone }
  | { read: 'direction'; project: string; direction: string }
  | { read: 'topic'; params: Params<'topic.show'>; stands?: string | undefined }
  | { read: 'held'; project: string; topics: string[]; holdAt: number }
  | { read: 'directed'; project: string; topics: string[] }
  | { say: Params<'research.say'>; named: string[] }
/** What it answers: a result, or the code and the words of a refusal. */
export type Answered = { result: unknown } | { code: 'not_found' | 'refused'; why: string }

type Listed = Result<'direction.list'>
type Shown = Result<'topic.show'>

/** The most characters of a text in an entry, of the JSON of a list in it, of a page, and of a part of a report. One answer carries 1 MiB. */
const MOST = { text: 4000, list: 20_000, page: 60_000, report: 40_000 }

/** The entry without emails, each text and list in it cut to its size; `cut` says that one was. */
function shortened<T extends object>(entry: T): T & { cut?: true } {
  let cut = false
  const short = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const text = withoutEmails(value)
      if (text.length <= MOST.text) return text
      cut = true
      return `${text.slice(0, MOST.text).replace(/[\uD800-\uDBFF]$/, '')}…`
    }
    if (Array.isArray(value)) {
      const { items, omitted } = fitting(value, short, MOST.list)
      if (omitted) cut = true
      return items
    }
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, short(one)]))
    return value
  }
  const all = short(entry) as T
  return cut ? { ...all, cut: true } : all
}
/** The first of these, each as `take` gives it, whose JSON has room, and how many are left out. */
function fitting<T, R>(all: T[], take: (one: T) => R, most: number): { items: R[]; omitted: number } {
  const items: R[] = []
  let size = 0
  for (const one of all) {
    const taken = take(one)
    size += JSON.stringify(taken).length
    if (size > most) break
    items.push(taken)
  }
  return { items, omitted: all.length - items.length }
}
const some = <T extends object>(all: T[]) => fitting(all, shortened<T>, MOST.list)
/** A page from the place `from`, with at least one entry where there is one, and the place that follows it. */
function paged<T extends object>(all: T[], from: number, most: number): { items: (T & { cut?: true })[]; next?: number } {
  const rest = all.slice(from, from + most)
  const { items } = fitting(rest, shortened<T>, MOST.page)
  if (!items.length && rest.length) items.push(shortened(rest[0]!))
  const next = from + items.length
  return { items, ...(next < all.length ? { next } : {}) }
}

/** The order in which the page asks the directions that list a Topic. */
const RANK = ['approved', 'unknown', 'proposed', 'paused']
/**
 * The Topics that stand under each direction, as on the page: a Topic is of the direction that its outline names, else of the first
 * that lists it.
 */
function topicsUnder({ directions, outlines }: Learning['research']): Map<Learning['research']['directions'][number], string[]> {
  const under = new Map(directions.map((one) => [one, [] as string[]]))
  const named = new Map(directions.map((one) => [`${one.project}/${one.direction}`, one]))
  const placed = new Set<string>()
  const place = (topic: string, one: (typeof directions)[number]) => {
    if (placed.has(topic)) return
    placed.add(topic)
    under.get(one)!.push(topic)
  }
  for (const { project, topic, direction } of outlines) {
    const one = direction === undefined ? undefined : named.get(`${project}/${direction}`)
    if (one) place(`${project}/${topic}`, one)
  }
  for (const one of directions.toSorted((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state))) for (const topic of one.topics) place(topic, one)
  return under
}
const newest = <T extends { at: string }>(said: T[]) => said.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))

/** What could not be read, as one list: a file, or how many files or entries. */
function unreadOf({ research, refused, more }: Learning): Listed['unread']['items'] {
  const past = (project: string, file: string, count: number) => ({ project, file, why: `${count} of its files are past the first 200, and not read` })
  return [
    ...refused.map((one) => ({ ...one, file: ['learning', 'projects'].includes(one.file) ? one.file : `learning/${one.file}` })),
    ...more.map(({ project, count }) => past(project, 'learning', count)),
    // That `projects` cannot be read is said once.
    ...research.refused.filter(({ file }) => file !== 'projects'),
    ...research.more.map(({ project, part, count }) => past(project, part, count)),
    ...research.left.map(({ project, count }) => ({
      project,
      file: 'research/outcomes.yml',
      why: `${count} of its entries cannot be used or are past the newest 500`,
    })),
  ]
}

/** Whether the Project is given to the Host; one whose file cannot be read may be. */
function isGiven(home: string, project: string): boolean {
  try {
    return flowOf(join(home, 'projects', project)) !== undefined
  } catch {
    return true
  }
}

function directions(home: string, { project, waiting, after, limit }: Params<'direction.list'>, undone: Undone): Listed {
  const { learning, feedback } = createInbox(home, 'session').shown(project)
  const { research } = learning
  const under = topicsUnder(research)
  const all = [
    ...research.directions.map((direction) => {
      const { left, ...one } = direction
      return {
        ...one,
        topics: under.get(direction)!,
        ...(one.state === 'proposed' ? { waits: true as const } : {}),
        takes: Object.keys(directionTakes(one.state)),
        ...(left === undefined ? {} : { topicsLeftOut: left }),
        feedback: newest(one.feedback),
        seen: seenOf(one),
      }
    }),
    // The moment from which one counts as not used is for the page alone.
    ...research.results.map(({ unusedFrom: _, ...one }) => ({
      ...one,
      // As the page counts them: an insight can be answered and waits for nobody.
      ...(one.state === 'proposed' && ['development', 'operations'].includes(one.kind) ? { waits: true as const } : {}),
      takes: Object.keys(resultTakes(one)),
      ...(one.id === undefined ? {} : { seen: seenOf(thingOf(one)) }),
    })),
  ].filter((one) => !waiting || one.waits)
  const { items, next } = paged(all, after, limit)
  const given = feedback.projects.filter((one) => isGiven(home, one))
  const stands = 'fault' in undone ? given.map((one) => ({ project: one, why: undone.fault })) : undone.stands.filter((one) => given.includes(one.project))
  return {
    directions: items.filter((one) => 'direction' in one),
    results: items.filter((one) => !('direction' in one)),
    starting: some(newest(feedback.starting).map(({ project, at, goal }) => ({ project, at, goal }))),
    refused: some(
      newest(feedback.refused).map(({ id: _, words: __, ...press }) => {
        if (press.kind !== 'answer') return press
        const { outcome: result, ...rest } = press
        return { ...rest, result }
      }),
    ),
    stands: some(stands),
    unread: some(unreadOf(learning)),
    ...(next === undefined ? {} : { next }),
  } as Listed
}

/** The rounds of the Topic, or that it is not known whether the Host asks them. */
function flowIn(home: string, project: string, topic: string, stands: string | undefined): Pick<Shown, 'flow'> | { why: string } {
  try {
    const flow = shownFlow(home, project, topic, stands)
    if (!flow) return {}
    const short = shortened(flow)
    const omitted = (flow.round?.questions.length ?? 0) - (short.round?.questions.length ?? 0)
    return { flow: short.round && omitted ? { ...short, round: { ...short.round, omitted } } : short }
  } catch (error) {
    if (error instanceof Refused) return { why: error.message.trim() }
    throw error
  }
}

function topic(home: string, { project, topic, point, offset }: Params<'topic.show'>, stands: string | undefined): Shown | undefined {
  const { learning, feedback } = createInbox(home, 'session').shown(project)
  const isIt = (one: { project: string; topic: string }) => one.project === project && one.topic === topic
  const outline = learning.research.outlines.find(isIt)
  const known = learning.topics.find(isIt)
  const at = { outline: `research/topics/${topic}.yml`, report: `learning/${topic}.yml` }
  // A file past the first 200 is one of these only where that of the Topic was not found.
  const parts = ['projects', 'research', 'research/inbox', ...(outline ? [] : ['research/topics', at.outline]), ...(known ? [] : ['learning', at.report])]
  // A word that waits or was refused may be of this Topic, and which it is of is not known where its file cannot be read.
  const unread = unreadOf(learning).filter(({ file }) => parts.includes(file) || file.startsWith('research/inbox/'))
  const flow = (outline || unread.some(({ file }) => file === at.outline)) && !point && !offset ? flowIn(home, project, topic, stands) : {}
  if ('why' in flow) unread.push({ project, file: 'research/flow.yml', why: flow.why })
  const waiting = feedback.said.filter(isIt)
  const refused = feedback.refused.flatMap((one) => (one.kind === 'feedback' && 'topic' in one && isIt(one) ? { at: one.at, text: one.text } : []))
  if (!outline && !known && !unread.length && !waiting.length && !refused.length) return undefined
  const points = outline && paged(outline.points, point, outline.points.length)
  const text = withoutEmails(known?.note ?? '')
  let end = Math.min(text.length, offset + MOST.report)
  // No part ends within a character of two halves.
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1] ?? '')) end--
  const title = outline?.title ?? known?.title
  const said = newest([...(outline?.feedback ?? []), ...waiting.map(({ at, text }) => ({ at, text }))])
  return {
    ...shortened({ project, topic, ...(title === undefined ? {} : { title }), ...(point || offset ? {} : { feedback: said }) }),
    ...(points && !offset
      ? {
          outline: {
            ...shortened({ ...(outline.direction === undefined ? {} : { direction: outline.direction }), amendments: newest(outline.amendments) }),
            points: points.items,
            count: outline.points.length,
            ...(points.next === undefined ? {} : { nextPoint: points.next }),
          },
        }
      : {}),
    ...('flow' in flow ? flow : {}),
    ...(known?.updated !== undefined && !point
      ? {
          report: {
            ...shortened({
              updated: known.updated,
              ...(known.looked === undefined ? {} : { looked: known.looked }),
              ...(known.next === undefined ? {} : { nextLook: known.next }),
              insights: known.insights,
              works: known.answers,
            }),
            text: text.slice(offset, end),
            characters: text.length,
            ...(end < text.length ? { nextOffset: end } : {}),
          },
        }
      : {}),
    ...(point || offset ? {} : { refused: some(newest(refused)) }),
    unread: some(unread),
  }
}

/** Nothing where `direction.list` gives this direction, else the refusal: that it is not there, or what could not be read. */
function missing(home: string, project: string, direction: string): Extract<Answered, { code: string }> | undefined {
  const learning = readLearning(home, project)
  if (learning.research.directions.some((one) => one.direction === direction)) return undefined
  const above = ['projects', 'research', 'research/directions', `research/directions/${direction}.yml`]
  const unread = unreadOf(learning).find(({ file }) => above.includes(file))
  if (unread) return { code: 'refused', why: `whether the Project ${project} has the direction ${direction} is not known: ${unread.file} ${unread.why}` }
  return {
    code: 'not_found',
    why: `the Project ${project} has no direction ${direction}; direction.list, on the machine of the Host, gives those there are`,
  }
}

/** Each refusal in the words of a session, first the field that is wrong. */
function refusalOf(refusal: Refusal): Extract<Answered, { code: string }> {
  const list = 'direction_list gives those there are'
  const words: Record<Exclude<Refusal['why'], 'folder' | 'write'>, [code: 'not_found' | 'refused', why: string]> = {
    project: ['refused', 'project: it has no folder research that can be used in the Host home, so it takes no word on research'],
    direction: ['not_found', `direction: the Project has no such direction that can be used; ${list}`],
    topic: ['not_found', 'topic: the Project has no such Topic; project_list gives those there are'],
    result: ['not_found', `result: this Topic has no such result that can be answered; ${list}, with the topic of each`],
    answer: ['refused', 'said: this result does not take that answer in its state; takes of it in direction_list says which'],
    kind: ['refused', 'kind: there is no such kind'],
    takes: ['refused', 'kind: the direction does not take that in its state; takes of it in direction_list says what'],
    changed: [
      'refused',
      'seen: the state, the title or goal of a direction, or the what, why or level of a result changed since it was read. Read it again, tell the operator what it says now, and ask again',
    ],
    empty: ['refused', 'the words of the operator are empty'],
    long: ['refused', `the words of the operator are longer than ${MOST_TEXT.toLocaleString('en')} characters: ask them for a shorter text`],
    full: ['refused', `${MOST_WAITING} words of this Project wait to be taken: try again once they were taken, within 20 minutes as a rule`],
  }
  if (refusal.why === 'folder') return { code: 'refused', why: `nothing was kept: ${refusal.fault}` }
  if (refusal.why === 'write') return { code: 'refused', why: `nothing was kept: the folder inbox could not be written (${refusal.fault})` }
  const [code, why] = words[refusal.why]
  return { code, why }
}

async function say(home: string, { seen, result, ...params }: Params<'research.say'>, named: string[]): Promise<Answered> {
  /** The session names what stood there by `seen`, so the words and the state are those of now. */
  const stood: Stood = (words, thing, held) => (held && seen !== seenOf(thing) ? undefined : { title: thing.title.slice(0, 300), words, state: thing.state })
  const kept = await createInbox(home, 'session').press({ ...params, outcome: result }, async () => new Set(named), stood)
  if ('why' in kept) return refusalOf(kept)
  return { result: { id: kept.id, file: `projects/${params.project}/research/inbox/${kept.id}.json` } }
}

async function answer(home: string, asked: Asked): Promise<Answered> {
  if ('say' in asked) return say(home, asked.say, asked.named)
  if (asked.read === 'directions') return { result: directions(home, asked.params, asked.undone) }
  if (asked.read === 'direction') return missing(home, asked.project, asked.direction) ?? { result: null }
  if (asked.read === 'held') return { result: heldTopics(home, asked.project, asked.topics, asked.holdAt) }
  if (asked.read === 'directed') return { result: directedTopics(home, asked.project, asked.topics) }
  const result = topic(home, asked.params, asked.stands)
  if (result) return { result }
  return {
    code: 'not_found',
    why: 'topic: the Project has neither an outline nor a joined report of it, and no feedback on it waits or was refused in the last week; project_list gives its topics',
  }
}

const { home, asked } = workerData as { home: string; asked: Asked }
parentPort!.postMessage(await answer(home, asked))
