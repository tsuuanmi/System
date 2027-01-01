/**
 * The state of an item of a work list: it follows from the Works and the pull requests of the item, from what the
 * list says and from the release that serves. `tasks.ts` holds the list.
 */
import type { Result } from '@system/api'
import { today } from '@system/mcp/row'
import type { Facts, PullRequestState } from '@system/work'
import type { Item } from './tasks.ts'

type Work = Facts['works'][number]
export type State = Result<'todo.list'>['items'][number]['state']

export interface Pull {
  repository: string
  number: number
}
export const nameOf = ({ repository, number }: Pull) => `${repository}#${number}`
/** A Work whose result is still being published runs, as `host.status` counts it. */
export const runs = ({ view, publishing }: Work) => view.status === 'running' || publishing

/** The pull request a Work published, or repairs. A review, and a stored research Work that posted its result, has a comment on one that is not its own. */
export function pullOf({ view: { repository, publication }, events: [first] }: Work): Pull[] {
  if (first?.type === 'admitted' && first.repair) return [{ repository: first.repair.repository, number: first.repair.number }]
  if (repository === undefined || publication?.repository === undefined || publication.number === undefined) return []
  return [{ repository: publication.repository, number: publication.number }]
}

/** `others` are the Works that the item lists and that are of another item, as their record says. */
export interface Linked {
  works: Work[]
  others: string[]
  pulls: Pull[]
  /** Those that the question of the item is about, which are not its own for that. */
  asked: Pull[]
}

/**
 * What belongs to an item of a Project. `works` are all Works, oldest first, so what a Work repairs or reviews comes
 * before it. They are looked through once, here, and then only the Works of the item are; `repository` is where the
 * numbers of `pulls` count. A Work whose record names an item is of that one alone.
 */
export function linkerOf(works: readonly Work[]): (item: Item, project: string, repository: string) => Linked {
  /** The places in `works`, in order, of the Works that are, repair or review the Work of an ID, and of those with an item in their record. */
  const naming = new Map<string, number[]>()
  const recorded = new Map<string, number[]>()
  /** The Works whose record names an item, by ID. */
  const placed = new Set<string>()
  const add = (places: Map<string, number[]>, name: string, place: number) => {
    const list = places.get(name)
    if (list) list.push(place)
    else places.set(name, [place])
  }
  const keyOf = (project: string, item: string) => JSON.stringify([project, item])
  works.forEach(({ view: { id, repairs, reviews, project, item: own } }, place) => {
    if (own !== undefined) {
      placed.add(id)
      if (project !== undefined) add(recorded, keyOf(project, own), place)
      return
    }
    for (const name of new Set([id, repairs, reviews?.work])) if (name !== undefined) add(naming, name, place)
  })
  return (item, project, repository) => {
    const own = new Set(recorded.get(keyOf(project, item.id)))
    const reach = (name: string, after: number) => {
      for (const place of naming.get(name) ?? []) if (place > after) own.add(place)
    }
    for (const id of item.works ?? []) reach(id, -1)
    // The set grows while it is read. A Work brings only later ones.
    for (const place of own) {
      const { id, repairs } = works[place]!.view
      reach(id, place)
      // Every repair names the first Work of the change, so the next one is found by it.
      if (repairs !== undefined) reach(repairs, place)
    }
    const linked = [...own].sort((a, b) => a - b).map((place) => works[place]!)
    const pulls = [...(item.pulls ?? []).map((number) => ({ repository, number })), ...linked.flatMap(pullOf)]
    const others = (item.works ?? []).filter((id) => placed.has(id) && !linked.some(({ view }) => view.id === id))
    const asked = (item.asked?.pulls ?? []).map((number) => ({ repository, number }))
    return { works: linked, others, asked, pulls: [...new Map(pulls.map((pull) => [nameOf(pull), pull])).values()] }
  }
}

/** When the commit was made, where the release that serves contains it. */
export type Serves = (commit: string) => { at: string } | { at?: never; unknown?: string }
export type Lookup = (pull: Pull) => PullRequestState | { unknown: string }
/**
 * `doneAt` is when a done item was finished; `merged` are its merged pull requests, without a `commit` where it is not
 * known. `byHand` names the field of the list whose words the state rests on, when it rests on such words. `waits` is
 * the last part of `because` where that says what the item waits for. `held` is on an unknown item that its last Work or
 * `doing` says is not finished.
 */
export interface Stated {
  state: State
  because: string
  byHand?: 'doing' | 'done'
  waits?: string
  held?: true
  /** On an item in progress of which nothing goes on. */
  stalled?: true
  /** Whether the question of the item is open. */
  asks?: true
  doneAt?: string
  merged?: { repository: string; commit?: string }[]
}

/** At most three names, and how many more there are. */
const some = (names: string[]) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`
const say = (names: string[], one: string, more: string) => (names.length === 0 ? [] : [`${some(names)} ${names.length === 1 ? one : more}`])

/** When and how a Work stopped short of its result: it failed, was cancelled, or its result was not published. */
export function stopOf({ view: { id, status, publication }, events, publishing }: Work): { at: string; because: string } | undefined {
  if (status === 'failed' || status === 'cancelled')
    return { at: events.findLast(({ type }) => type === 'terminal')!.at, because: `its last Work ${id} ${status === 'failed' ? 'failed' : 'was cancelled'}` }
  const attempt = publication?.attempts.at(-1)
  return status === 'succeeded' && !publishing && attempt?.outcome === 'failed'
    ? { at: attempt.at, because: `the result of its last Work ${id} was not published` }
    : undefined
}

export interface Row {
  item: Item
  linked: Linked
}
/** These items and those of the list that they wait for, also over others: the state of each rests on theirs. */
export function withAwaited(items: readonly Item[], list: readonly Item[]): Item[] {
  const byId = new Map<string | undefined, Item>([...list, ...items].map((item) => [item.id, item]))
  // The set grows while it is read.
  const all = new Set(items)
  for (const { waits_for } of all) {
    const awaited = byId.get(waits_for)
    if (awaited) all.add(awaited)
  }
  return [...all]
}

/** What the states of the items of one Project rest on beside the items. `repository` is where the numbers of `pulls` count. */
export interface Known {
  repository: string
  lookup: Lookup
  serves: Serves
}
/** The state of each of these items, which have every item that one of them waits for and that the list has. */
export function statesOf(rows: readonly Row[], known: Known): Map<Item, Stated> {
  const byId = new Map<string | undefined, Row>(rows.map((row) => [row.item.id, row]))
  const day = today()
  const states = new Map<Item, Stated>()
  for (const row of rows) {
    /** The item and those it waits for, as far as their state is not known yet. In a ring the last one waits for one of them, which then counts as not done. */
    const chain = new Set<Row>()
    for (let one: Row | undefined = row; one && !states.has(one.item) && !chain.has(one); one = byId.get(one.item.waits_for)) chain.add(one)
    for (const { item, linked } of [...chain].reverse()) {
      const awaited = byId.get(item.waits_for)
      const waits = [
        ...(awaited && states.get(awaited.item)?.state !== 'done' ? [`the item ${awaited.item.id}`] : []),
        ...(item.waits_until !== undefined && item.waits_until > day ? [`the day ${item.waits_until}`] : []),
      ]
      states.set(item, stateOf(item, linked, known, waits.length === 0 ? undefined : waits.join(' and ')))
    }
  }
  return states
}

/** The state of an item: the first that fits, in the order `docs/operations/list-of-the-work.md` gives them. `text` is what it still waits for. */
function stateOf(item: Item, { works, others, pulls, asked }: Linked, { repository, lookup, serves }: Known, text: string | undefined): Stated {
  const seen = pulls.map((pull) => ({ ...pull, name: pull.repository === repository ? `#${pull.number}` : nameOf(pull), ...lookup(pull) }))
  const known = seen.flatMap((one) => ('unknown' in one ? [] : [one]))
  const unknown = seen.flatMap((one) => ('unknown' in one ? [one.unknown] : []))
  const of = (state: PullRequestState['state']) => known.filter((one) => one.state === state).map(({ name }) => name)
  const merged = seen.flatMap((one) => ('unknown' in one ? [{ repository: one.repository }] : one.state === 'merged' ? [one] : []))
  const running = works.filter(runs).map(({ view }) => view.id)
  const ids = new Set(works.map(({ view }) => view.id))
  const changes = new Set([...ids, ...works.flatMap(({ view }) => view.repairs ?? [])])
  /** A review of a Work of the item, or of one that a Work of the item repairs, carries nothing further, so it is not the last one. */
  const last = works.findLast(({ view }) => view.reviews === undefined || !changes.has(view.reviews.work))
  const stopped = last && stopOf(last)
  const notHeld = (item.works ?? []).filter((id) => !ids.has(id) && !others.includes(id))
  // Told in every state, and first: the end of a long text is cut.
  const told = [
    ...(stopped ? [stopped.because] : []),
    ...(notHeld.length === 0 ? [] : [`the Host holds no Work ${some(notHeld)}`]),
    ...say(others, 'is of another item', 'are of other items'),
  ]
  const because = (...parts: string[]) => [...told, ...parts].join('; ')

  // What is not known may be open, so the operator is still asked.
  const over = asked.length > 0 && asked.map(lookup).every((one) => 'state' in one && one.state !== 'open')
  if (item.asked && !over) {
    const waits = `the operator is asked: ${item.asked.question}`
    return { state: 'waiting', because: because(...say(running, 'runs', 'run'), waits), waits, asks: true }
  }

  const held = item.done === undefined && (stopped || item.doing !== undefined) ? { held: true as const } : {}
  const goesOn = [...say(running, 'runs', 'run'), ...say(of('open'), 'is open', 'are open')]
  const elseWaits = text === undefined ? [] : [`else waiting: ${text}`]
  const unread = (...why: string[]): Stated => ({
    state: 'unknown',
    because: because(...why, ...elseWaits),
    ...(text === undefined ? {} : { waits: elseWaits[0]! }),
    ...held,
  })

  const release = item.release === undefined ? undefined : { name: item.release.slice(0, 12), ...serves(item.release) }
  if (release?.at !== undefined) {
    const ends = works.flatMap(({ events }) => events.findLast(({ type }) => type === 'terminal')?.at ?? [])
    return {
      state: 'done',
      because: [`the release that serves contains ${release.name}`, ...goesOn, ...told].join('; '),
      doneAt: [release.at, ...ends, ...known.flatMap(({ mergedAt }) => mergedAt ?? [])].sort().at(-1)!,
      merged,
    }
  }
  if (release?.unknown !== undefined) return unread(`whether the release that serves contains ${release.name} is not known: ${release.unknown}`, ...goesOn)
  /** Something follows: what is merged or answered does not finish the item. */
  const more = item.more || release !== undefined
  const saidDone = item.done === undefined ? [] : [`the list says done on ${item.done}`]
  const notYet = release === undefined ? [] : [`the release ${release.name} does not serve`, ...saidDone]

  const noPull = last?.view.status === 'succeeded' && !stopped && pullOf(last).length === 0
  /** The last Work changes no repository and ended well: when it ended. */
  const answeredAt = noPull && last!.view.repository === undefined ? last!.events.findLast(({ type }) => type === 'terminal')?.at : undefined
  /** Every Work of the item is held and an answer: a change, or a review of one, can leave a pull request open or to be made. */
  const onlyAnswers = notHeld.length === 0 && works.every(({ view }) => view.repository === undefined && view.reviews === undefined)
  /** Its last Work alone would make it done, were it not for `doing` or a wait. */
  const answered = answeredAt !== undefined && !more && pulls.length === 0 && onlyAnswers
  /** A closed pull request holds the item, unless a later one of its repository was merged, all are known and the list has no words on what goes on. */
  const holds = ({ repository, number, state }: (typeof known)[number]) =>
    state !== 'merged' &&
    (state !== 'closed' ||
      unknown.length > 0 ||
      text !== undefined ||
      item.doing !== undefined ||
      !known.some((one) => one.state === 'merged' && one.repository === repository && one.number > number))
  const onlyMerged = !more && pulls.length > 0 && !known.some(holds)
  const closes = answered && item.doing === undefined && text === undefined
  if (goesOn.length === 0 && ((item.done !== undefined && release === undefined) || closes || onlyMerged)) {
    if (unknown.length > 0) return unread(unknown[0]!)
    const lastMerge =
      known
        .map(({ mergedAt }) => mergedAt ?? '')
        .sort()
        .at(-1) ?? ''
    // A date sorts before every time of its day.
    const doneAt = [item.done ?? '', lastMerge].sort().at(-1)!
    /** The pull requests alone make it done: what stopped after the last merge is in none of them. */
    const allMerged = onlyMerged && (!stopped || Date.parse(stopped.at) <= Date.parse(lastMerge))
    // What stopped later than that is shown, and does not only count.
    if (item.done !== undefined)
      return {
        state: 'done',
        ...(allMerged || closes ? {} : { byHand: 'done' as const }),
        because: [`done on ${item.done}, says the list`, ...told].join('; '),
        doneAt: [doneAt, stopped?.at ?? ''].sort().at(-1)!,
        merged,
      }
    if (allMerged)
      return {
        state: 'done',
        because: [`${say(of('merged'), 'is', 'are')[0]} merged, the last on ${lastMerge.slice(0, 10)}`, ...told.slice(stopped ? 1 : 0)].join('; '),
        doneAt: [doneAt, answeredAt ?? ''].sort().at(-1)!,
        merged,
      }
    if (closes)
      return { state: 'done', because: because(`${last!.view.id} succeeded on ${answeredAt.slice(0, 10)} and changes no repository`), doneAt: answeredAt }
  }
  // What goes on is a fact, though the item was to wait.
  if (text !== undefined && goesOn.length === 0) {
    const waits = `it waits for ${text}`
    return { state: 'waiting', because: because(...notYet, waits), waits }
  }

  const mergedOnes = say(of('merged'), 'is merged', 'are merged')
  /** Nothing but `doing` would make it in progress. */
  const byHand = goesOn.length === 0 && (!noPull || answered) && !(more && mergedOnes.length > 0)
  if (goesOn.length > 0 && release === undefined) goesOn.push(...saidDone)
  if (item.doing !== undefined) goesOn.push(item.doing)
  const waits = text === undefined ? undefined : `the list says it waits for: ${text}`
  if (goesOn.length > 0) goesOn.push(...notYet)
  if (waits !== undefined) goesOn.push(waits)
  if (goesOn.length > 0)
    return { state: 'in progress', ...(byHand ? { byHand: 'doing' as const } : {}), because: because(...goesOn), ...(waits === undefined ? {} : { waits }) }
  const nothingFurther = [...(unknown.length > 0 ? [unknown[0]!] : stopped || release !== undefined ? [] : ['nothing further is linked']), ...notYet]
  // What is not known, a Work of another item or, where no Work stopped, the release may still bring it on.
  const still = unknown.length === 0 && (stopped ? others.length === 0 : release === undefined) ? { stalled: true as const } : {}
  if (noPull) return { state: 'in progress', because: because(`${last!.view.id} succeeded without a pull request`, ...nothingFurther), ...still }
  if (more && mergedOnes.length > 0) return { state: 'in progress', because: because(...mergedOnes, ...nothingFurther), ...still }
  if (unknown.length > 0) return { state: 'unknown', because: because(unknown[0]!, ...notYet), ...held }

  return { state: 'to do', because: because(...mergedOnes, ...say(of('closed'), 'is closed', 'are closed'), ...notYet) || 'nothing is linked' }
}
