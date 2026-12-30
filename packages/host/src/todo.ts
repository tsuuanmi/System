/**
 * The work a Project lists in `projects/<name>/TODO.yml`, and the state of each item: it follows from the Works and the
 * pull requests of the item and from what the list says. This only reads the file; `todo-edit.ts` changes it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { awaitedOf, todoFields, waitsForItself, type Result } from '@system/api'
import type { Facts, PullRequestState } from '@system/work'
import { parse, type YAMLParseError } from 'yaml'
import { z } from 'zod'

type Work = Facts['works'][number]
export type State = NonNullable<Result<'status'>['todo']['items'][number]['list']>['items'][number]['state']

const listSchema = z
  .object({
    items: z.array(z.object(todoFields).strict()).superRefine((items, ctx) => {
      const seen = new Set<string>()
      items.forEach((item, n) => {
        const { id } = item
        if (seen.has(id)) ctx.addIssue({ code: 'custom', path: [n, 'id'], message: `${id} is the id of an earlier item` })
        if (waitsForItself.holds(item)) ctx.addIssue({ code: 'custom', path: [n, 'until'], message: waitsForItself.error })
        seen.add(id)
      })
    }),
  })
  .strict()
export type Item = z.infer<typeof listSchema>['items'][number]

const pathOf = (path: readonly PropertyKey[]) =>
  path
    .map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`))
    .join('')
    .replace(/^\./, '')

/** The list of a Project; without the file, `none`. */
export function readList(home: string, project: string): { items: Item[] } | { none: true } | { unknown: string } {
  let whole: string
  try {
    whole = readFileSync(join(home, 'projects', project, 'TODO.yml'), 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown error'
    return code === 'ENOENT' ? { none: true } : { unknown: `TODO.yml could not be read (${code})` }
  }
  return parseList(whole)
}

/** The list a text holds, or what is wrong with it. */
export function parseList(whole: string): { items: Item[] } | { unknown: string } {
  let value: unknown
  try {
    value = parse(whole)
  } catch (error) {
    // The parser's own message quotes the broken line.
    const { name, code = name, linePos } = error as YAMLParseError
    return { unknown: `TODO.yml is not YAML: ${code}${linePos ? ` at line ${linePos[0].line}, column ${linePos[0].col}` : ''}` }
  }
  const read = listSchema.safeParse(value)
  if (read.success) return read.data
  // A field that is not known is not quoted: it may be a part of a text that was not put in quotes.
  const wrong = (issue: z.core.$ZodIssue) =>
    issue.code === 'unrecognized_keys' ? `a field other than ${Object.keys(issue.path.length ? todoFields : listSchema.shape).join(', ')}` : issue.message
  return { unknown: `TODO.yml: ${read.error.issues.map((issue) => `${issue.path.length ? `${pathOf(issue.path)}: ` : ''}${wrong(issue)}`).join('; ')}` }
}

export interface Pull {
  repository: string
  number: number
}
export const nameOf = ({ repository, number }: Pull) => `${repository}#${number}`
/** A Work whose result is still being published runs, as `host.status` counts it. */
export const runs = ({ view, publishing }: Work) => view.status === 'running' || publishing

/** The pull request a Work published, or repairs. A review, and a stored research Work that posted its result, has a comment on one that is not its own. */
function pullOf({ view: { repository, publication }, events: [first] }: Work): Pull[] {
  if (first?.type === 'admitted' && first.repair) return [{ repository: first.repair.repository, number: first.repair.number }]
  if (repository === undefined || publication?.repository === undefined || publication.number === undefined) return []
  return [{ repository: publication.repository, number: publication.number }]
}

export interface Linked {
  works: Work[]
  pulls: Pull[]
}

/**
 * What belongs to an item of a Project. `works` are all Works, oldest first, so what a Work repairs or reviews comes
 * before it. They are looked through once, here, and then only the Works of the item are; `repository` is where the
 * numbers of `pulls` count.
 */
export function linkerOf(works: readonly Work[]): (item: Item, project: string, repository: string) => Linked {
  /** The places in `works`, in order, of the Works that are, repair or review the Work of an ID, and of those with the key of an item. */
  const naming = new Map<string, number[]>()
  const keyed = new Map<string, number[]>()
  const add = (places: Map<string, number[]>, name: string, place: number) => {
    const list = places.get(name)
    if (list) list.push(place)
    else places.set(name, [place])
  }
  const keyOf = (project: string, item: string) => JSON.stringify([project, item])
  works.forEach(({ view: { id, repairs, reviews, project }, events: [first] }, place) => {
    for (const name of new Set([id, repairs, reviews?.work])) if (name !== undefined) add(naming, name, place)
    const item = project !== undefined && first?.type === 'admitted' ? /^(.*)\/\d+$/s.exec(first.key)?.[1] : undefined
    if (item !== undefined) add(keyed, keyOf(project!, item), place)
  })
  return (item, project, repository) => {
    const own = new Set(keyed.get(keyOf(project, item.id)))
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
    return { works: linked, pulls: [...new Map(pulls.map((pull) => [nameOf(pull), pull])).values()] }
  }
}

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
  byHand?: 'waiting' | 'doing' | 'done'
  waits?: string
  held?: true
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

/**
 * The state of an item: the first that fits, in the order `docs/operations/coordinator-notes.md` gives them. `missing` says
 * what of `until` has not come; without it the wait that `until` stands for is over, and so is its text.
 */
export function stateOf(item: Item, { works, pulls }: Linked, repository: string, lookup: Lookup, missing?: string): Stated {
  const seen = pulls.map((pull) => ({ repository: pull.repository, name: pull.repository === repository ? `#${pull.number}` : nameOf(pull), ...lookup(pull) }))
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
  const notHeld = (item.works ?? []).filter((id) => !ids.has(id))
  // Told in every state, and first: the end of a long text is cut.
  const told = [...(stopped ? [stopped.because] : []), ...(notHeld.length === 0 ? [] : [`the Host holds no Work ${some(notHeld)}`])]
  const because = (...parts: string[]) => [...told, ...parts].join('; ')

  const held = item.done === undefined && (stopped || item.doing !== undefined) ? { held: true as const } : {}
  const goesOn = [...say(running, 'runs', 'run'), ...say(of('open'), 'is open', 'are open')]
  const text = item.until?.length && missing === undefined ? undefined : item.waiting
  const wait = [text, missing].filter((one) => one !== undefined)
  const waiting = (): Stated => ({ state: 'waiting', ...(missing === undefined ? { byHand: 'waiting' } : {}), because: because(...wait), waits: wait.at(-1)! })
  // What it waits for is a fact too, so its merged pull requests do not make it done.
  if (missing !== undefined && running.length === 0) return waiting()

  const noPull = last?.view.status === 'succeeded' && !stopped && pullOf(last).length === 0
  /** The last Work changes no repository and ended well: when it ended. */
  const answeredAt = noPull && last!.view.repository === undefined ? last!.events.findLast(({ type }) => type === 'terminal')?.at : undefined
  /** Every Work of the item is held and an answer: a change, or a review of one, can leave a pull request open or to be made. */
  const onlyAnswers = notHeld.length === 0 && works.every(({ view }) => view.repository === undefined && view.reviews === undefined)
  /** Its last Work alone would make it done, were it not for `doing` or a wait. */
  const answered = answeredAt !== undefined && !item.more && pulls.length === 0 && onlyAnswers
  const closes = answered && item.doing === undefined && text === undefined
  if (goesOn.length === 0 && (item.done !== undefined || closes || (!item.more && pulls.length > 0 && known.every(({ state }) => state === 'merged')))) {
    if (unknown.length > 0) {
      const waits = text === undefined ? undefined : `else waiting: ${text}`
      return { state: 'unknown', because: because(unknown[0]!, ...(waits === undefined ? [] : [waits])), ...(waits === undefined ? {} : { waits }), ...held }
    }
    const lastMerge =
      known
        .map(({ mergedAt }) => mergedAt ?? '')
        .sort()
        .at(-1) ?? ''
    // A date sorts before every time of its day.
    const doneAt = [item.done ?? '', lastMerge].sort().at(-1)!
    /** The pull requests alone make it done: what stopped after the last merge is in none of them. */
    const allMerged =
      !item.more && pulls.length > 0 && known.every(({ state }) => state === 'merged') && (!stopped || Date.parse(stopped.at) <= Date.parse(lastMerge))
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
  // A running Work is a fact, the words are somebody's. An open pull request may wait for the operator.
  if (text !== undefined && running.length === 0) return waiting()

  const mergedOnes = say(of('merged'), 'is merged', 'are merged')
  /** Nothing but `doing` would make it in progress. */
  const byHand = goesOn.length === 0 && (!noPull || answered) && !(item.more && mergedOnes.length > 0)
  if (goesOn.length > 0 && item.done !== undefined) goesOn.push(`the list says done on ${item.done}`)
  if (item.doing !== undefined) goesOn.push(item.doing)
  if (wait.length > 0) goesOn.push(`the list says it waits for: ${wait[0]}`, ...wait.slice(1))
  const waits = wait.length > 0 ? goesOn.at(-1) : undefined
  if (goesOn.length > 0)
    return { state: 'in progress', ...(byHand ? { byHand: 'doing' as const } : {}), because: because(...goesOn), ...(waits === undefined ? {} : { waits }) }
  const nothingFurther = unknown.length > 0 ? [unknown[0]!] : stopped ? [] : ['nothing further is linked']
  if (noPull) return { state: 'in progress', because: because(`${last!.view.id} succeeded without a pull request`, ...nothingFurther) }
  if (item.more && mergedOnes.length > 0) return { state: 'in progress', because: because(...mergedOnes, ...nothingFurther) }
  if (unknown.length > 0) return { state: 'unknown', because: because(unknown[0]!), ...held }

  return { state: 'to do', because: because(...mergedOnes, ...say(of('closed'), 'is closed', 'are closed')) || 'nothing is linked' }
}

/** What ends the wait of an item. `done` in the list ends it already. */
const awaitedBy = ({ done, until = [] }: Item) => (done === undefined ? [...new Set(until)].map((entry) => awaitedOf(entry)!) : [])

/** These items of a list and every item they wait for, also through others, each once. */
export function withAwaited(items: readonly Item[], some: readonly Item[]): Item[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const reached = new Set(some)
  // The set grows while it is read.
  for (const item of reached)
    for (const one of awaitedBy(item)) {
      const next = 'item' in one ? byId.get(one.item) : undefined
      if (next) reached.add(next)
    }
  return [...reached]
}

/** An item of a list with what belongs to it. */
export interface Row {
  item: Item
  linked: Linked
}
/** The pull requests whose state the state of an item needs. */
export const pullsOf = ({ item, linked }: Row, repository: string): Pull[] => [
  ...linked.pulls,
  ...awaitedBy(item).flatMap((one) => ('pull' in one ? [{ repository, number: one.pull }] : [])),
]

/**
 * The state of each of these items of one list, by its ID. They hold every item that one of them waits for, as
 * `withAwaited` gives them. `works` are all Works; a day begins in the time zone of this process.
 */
export function statesOf(rows: readonly Row[], works: readonly Work[], repository: string, lookup: Lookup): Map<string, Stated> {
  const namedBy = new Map(rows.map(({ item }) => [item.id, new Set(item.until)]))
  const workOf = new Map(works.map((work) => [work.view.id, work]))
  const now = new Date()
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
  const stated = new Map<string, Stated>()
  let circle: ReadonlySet<string> = new Set()
  /** The items that wait for something that can never come. */
  const hopeless = new Set<string>()

  /** Why an entry has not come; `never` when it cannot any more. */
  const lacks = (id: string, one: ReturnType<typeof awaitedBy>[number]): { why: string; never?: true } | undefined => {
    if ('day' in one) return one.day <= today ? undefined : { why: `${one.day} has not begun` }
    if ('pull' in one) {
      const answer = lookup({ repository, number: one.pull })
      if ('unknown' in answer) return { why: `#${one.pull} is unknown: ${answer.unknown}` }
      if (answer.state === 'merged') return undefined
      return answer.state === 'open' ? { why: `#${one.pull} is open` } : { why: `#${one.pull} is closed without a merge`, never: true }
    }
    if ('work' in one) {
      const work = workOf.get(one.work)
      if (work === undefined) return { why: `the Host holds no Work ${one.work}`, never: true }
      if (runs(work)) return { why: `${one.work} runs` }
      const { status } = work.view
      return status === 'succeeded' ? undefined : { why: `${one.work} ${status === 'failed' ? 'failed' : 'was cancelled'}`, never: true }
    }
    const others = namedBy.get(one.item)
    if (others === undefined) return { why: `the list has no item ${one.item}`, never: true }
    if (circle.has(one.item))
      return {
        why: others.has(id)
          ? `the item ${one.item} and this one wait for each other`
          : `the item ${one.item} can never be done: it waits in or for a circle of items that wait for each other`,
        never: true,
      }
    if (hopeless.has(one.item)) return { why: `the item ${one.item} can never be done: it waits for what can never come`, never: true }
    const { state } = stated.get(one.item)!
    return state === 'done' ? undefined : { why: `the item ${one.item} is not done (${state})` }
  }
  const settle = ({ item, linked }: Row) => {
    const lacking = awaitedBy(item).flatMap((one) => lacks(item.id, one) ?? [])
    if (lacking.some(({ never }) => never)) hopeless.add(item.id)
    // What needs somebody first: only three are named.
    const said = lacking.toSorted((a, b) => Number(b.never ?? false) - Number(a.never ?? false)).map(({ why }) => why)
    const missing = said.length === 0 ? undefined : `${said.slice(0, 3).join('; ')}${said.length > 3 ? ` and ${said.length - 3} more` : ''}`
    stated.set(item.id, stateOf(item, linked, repository, lookup, missing))
  }

  /** How many items each one still waits for, and which wait for it: an item comes after all it waits for, without a call inside a call for a long chain. */
  const left = new Map<string, number>()
  const waiters = new Map<string, Row[]>()
  for (const row of rows) {
    const others = awaitedBy(row.item).flatMap((one) => ('item' in one && namedBy.has(one.item) ? [one.item] : []))
    left.set(row.item.id, others.length)
    for (const id of others) {
      const list = waiters.get(id)
      if (list) list.push(row)
      else waiters.set(id, [row])
    }
  }
  const ready = rows.filter(({ item }) => left.get(item.id) === 0)
  for (const row of ready) {
    settle(row)
    for (const waiter of waiters.get(row.item.id) ?? []) {
      const more = left.get(waiter.item.id)! - 1
      left.set(waiter.item.id, more)
      if (more === 0) ready.push(waiter)
    }
  }
  const stuck = rows.filter(({ item }) => !stated.has(item.id))
  circle = new Set(stuck.map(({ item }) => item.id))
  stuck.forEach(settle)
  return stated
}
