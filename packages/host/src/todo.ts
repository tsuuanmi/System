/**
 * The work a Project lists in `projects/<name>/TODO.yml`, and the state of each item: it follows from the Works and the
 * pull requests of the item and from what the list says. This only reads the file; `todo-edit.ts` changes it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { todoFields, type Result } from '@system/api'
import type { Facts, PullRequestState } from '@system/work'
import { parse, type YAMLParseError } from 'yaml'
import { z } from 'zod'

type Work = Facts['works'][number]
export type State = NonNullable<Result<'status'>['todo']['items'][number]['list']>['items'][number]['state']

const listSchema = z.object({
  items: z.array(z.object(todoFields).strict()).superRefine((items, ctx) => {
    const seen = new Set<string>()
    items.forEach(({ id }, n) => {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', path: [n, 'id'], message: `${id} is the id of an earlier item` })
      seen.add(id)
    })
  }),
}).strict()
export type Item = z.infer<typeof listSchema>['items'][number]

const pathOf = (path: readonly PropertyKey[]) => path.map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`)).join('').replace(/^\./, '')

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
  const wrong = (issue: z.core.$ZodIssue) => (issue.code === 'unrecognized_keys' ? `a field other than ${Object.keys(issue.path.length ? todoFields : listSchema.shape).join(', ')}` : issue.message)
  return { unknown: `TODO.yml: ${read.error.issues.map((issue) => `${issue.path.length ? `${pathOf(issue.path)}: ` : ''}${wrong(issue)}`).join('; ')}` }
}

export interface Pull { repository: string; number: number }
export const nameOf = ({ repository, number }: Pull) => `${repository}#${number}`
/** A Work whose result is still being published runs, as `host.status` counts it. */
export const runs = ({ view, publishing }: Work) => view.status === 'running' || publishing

/** The pull request a Work published, or repairs. A review and a research round post a comment on one that is not theirs. */
function pullOf({ view: { repository, publication }, events: [first] }: Work): Pull[] {
  if (first?.type === 'admitted' && first.repair) return [{ repository: first.repair.repository, number: first.repair.number }]
  if (repository === undefined || publication?.repository === undefined || publication.number === undefined) return []
  return [{ repository: publication.repository, number: publication.number }]
}

export interface Linked { works: Work[]; pulls: Pull[] }

/**
 * What belongs to each item of the Project `project`. `works` are all Works, oldest first, so what a Work repairs or
 * reviews comes before it; `repository` is where the numbers of `pulls` count. The Works are walked once, and an item
 * then costs what belongs to it: a Host holds thousands of Works and a list hundreds of items.
 */
export function linker(project: string, works: readonly Work[]): (item: Item, repository: string) => Linked {
  /** The places in `works`, ascending, of those that are, repair or review an ID, and of those submitted with the key of an item. */
  const naming = new Map<string, number[]>()
  const keyed = new Map<string, number[]>()
  const put = (map: Map<string, number[]>, key: string, at: number) => {
    const places = map.get(key)
    if (places) places.push(at)
    else map.set(key, [at])
  }
  works.forEach(({ view, events: [first] }, at) => {
    for (const id of new Set([view.id, view.repairs, view.reviews?.work])) if (id !== undefined) put(naming, id, at)
    const item = view.project === project && first?.type === 'admitted' ? /^(.*)\/\d+$/s.exec(first.key)?.[1] : undefined
    if (item !== undefined) put(keyed, item, at)
  })
  return (item, repository) => {
    const found = new Set<number>()
    const todo: number[] = []
    const take = (at: number) => {
      if (found.has(at)) return
      found.add(at)
      todo.push(at)
    }
    /** For each ID, the place after which the Works that name it were taken. */
    const from = new Map<string, number>()
    /** Take the Works that name `id` and were admitted after the place `after`. */
    const follow = (id: string, after: number) => {
      const taken = from.get(id) ?? Infinity
      if (after >= taken) return
      from.set(id, after)
      const places = naming.get(id) ?? []
      let low = 0
      for (let high = places.length; low < high;) {
        const middle = (low + high) >> 1
        if (places[middle]! <= after) low = middle + 1
        else high = middle
      }
      for (; low < places.length && places[low]! <= taken; low++) take(places[low]!)
    }
    for (const id of item.works ?? []) follow(id, -1)
    for (const at of keyed.get(item.id) ?? []) take(at)
    for (const at of todo) {
      const { id, repairs } = works[at]!.view
      follow(id, at)
      // Every repair names the first Work of the change, so the next one is found by it.
      if (repairs !== undefined) follow(repairs, at)
    }
    const own = [...found].sort((a, b) => a - b).map((at) => works[at]!)
    const pulls = [...(item.pulls ?? []).map((number) => ({ repository, number })), ...own.flatMap(pullOf)]
    return { works: own, pulls: [...new Map(pulls.map((pull) => [nameOf(pull), pull])).values()] }
  }
}

export type Lookup = (pull: Pull) => PullRequestState | { unknown: string }
/**
 * `doneAt` is when a done item was finished; `merged` are its merged pull requests, without a `commit` where it is not
 * known. `byHand` names the field of the list whose words the state rests on, when it rests on such words. `waits` is
 * the last part of `because` where that says what the item waits for.
 */
export interface Stated { state: State; because: string; byHand?: 'waiting' | 'doing' | 'done'; waits?: string; doneAt?: string; merged?: { repository: string; commit?: string }[] }

/** At most three names, and how many more there are. */
const some = (names: string[]) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`
const say = (names: string[], one: string, more: string) => (names.length === 0 ? [] : [`${some(names)} ${names.length === 1 ? one : more}`])

/** When and how a Work stopped short of its result: it failed, or its result was not published. */
function stopOf({ view: { id, status, publication }, events, publishing }: Work): { at: string; because: string } | undefined {
  if (status === 'failed') return { at: events.findLast(({ type }) => type === 'terminal')!.at, because: `its last Work ${id} failed` }
  const attempt = publication?.attempts.at(-1)
  return status === 'succeeded' && !publishing && attempt?.outcome === 'failed' ? { at: attempt.at, because: `the result of its last Work ${id} was not published` } : undefined
}

/** The state of an item: the first that fits, in the order `docs/operations/coordinator-notes.md` gives them. */
export function stateOf(item: Item, { works, pulls }: Linked, repository: string, lookup: Lookup): Stated {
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
  const missing = (item.works ?? []).filter((id) => !ids.has(id))
  // Told in every state, and first: the end of a long text is cut.
  const told = [...(stopped ? [stopped.because] : []), ...(missing.length === 0 ? [] : [`the Host holds no Work ${some(missing)}`])]
  const because = (...parts: string[]) => [...told, ...parts].join('; ')

  const goesOn = [...say(running, 'runs', 'run'), ...say(of('open'), 'is open', 'are open')]
  if (goesOn.length === 0 && (item.done !== undefined || (!item.more && pulls.length > 0 && known.every(({ state }) => state === 'merged')))) {
    if (unknown.length > 0) {
      const waits = item.waiting === undefined ? undefined : `else waiting: ${item.waiting}`
      return { state: 'unknown', because: because(unknown[0]!, ...(waits === undefined ? [] : [waits])), ...(waits === undefined ? {} : { waits }) }
    }
    const lastMerge = known.map(({ mergedAt }) => mergedAt ?? '').sort().at(-1) ?? ''
    // A date sorts before every time of its day.
    const doneAt = [item.done ?? '', lastMerge].sort().at(-1)!
    /** The pull requests alone make it done: what stopped after the last merge is in none of them. */
    const allMerged = !item.more && pulls.length > 0 && known.every(({ state }) => state === 'merged') && (!stopped || Date.parse(stopped.at) <= Date.parse(lastMerge))
    // What stopped later than that is shown, and does not only count.
    if (item.done !== undefined) return { state: 'done', ...(allMerged ? {} : { byHand: 'done' as const }), because: [`done on ${item.done}, says the list`, ...told].join('; '), doneAt: [doneAt, stopped?.at ?? ''].sort().at(-1)!, merged }
    if (allMerged) return { state: 'done', because: [`${say(of('merged'), 'is', 'are')[0]} merged, the last on ${doneAt.slice(0, 10)}`, ...told.slice(stopped ? 1 : 0)].join('; '), doneAt, merged }
  }
  // A running Work is a fact, the words are somebody's. An open pull request may wait for the operator.
  if (item.waiting !== undefined && running.length === 0) return { state: 'waiting', byHand: 'waiting', because: because(item.waiting), waits: item.waiting }

  const mergedOnes = say(of('merged'), 'is merged', 'are merged')
  const noPull = last?.view.status === 'succeeded' && !stopped && pullOf(last).length === 0
  /** Nothing but `doing` would make it in progress. */
  const byHand = goesOn.length === 0 && !noPull && !(item.more && mergedOnes.length > 0)
  if (goesOn.length > 0 && item.done !== undefined) goesOn.push(`the list says done on ${item.done}`)
  if (item.doing !== undefined) goesOn.push(item.doing)
  const waits = item.waiting === undefined ? undefined : `the list says it waits for: ${item.waiting}`
  if (waits !== undefined) goesOn.push(waits)
  if (goesOn.length > 0) return { state: 'in progress', ...(byHand ? { byHand: 'doing' as const } : {}), because: because(...goesOn), ...(waits === undefined ? {} : { waits }) }
  const nothingFurther = unknown.length > 0 ? [unknown[0]!] : stopped ? [] : ['nothing further is linked']
  if (noPull) return { state: 'in progress', because: because(`${last!.view.id} succeeded without a pull request`, ...nothingFurther) }
  if (item.more && mergedOnes.length > 0) return { state: 'in progress', because: because(...mergedOnes, ...nothingFurther) }
  if (unknown.length > 0) return { state: 'unknown', because: because(unknown[0]!) }

  return { state: 'to do', because: because(...mergedOnes, ...say(of('closed'), 'is closed', 'are closed')) || 'nothing is linked' }
}
