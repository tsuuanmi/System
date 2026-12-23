/**
 * The work a Project lists in `projects/<name>/TODO.yml`, and the state of each item: it follows from the Works and the
 * pull requests of the item and from what the list says. The Host only reads the file.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Result } from '@system/api'
import type { Facts, PullRequestState } from '@system/work'
import { parse, type YAMLParseError } from 'yaml'
import { z } from 'zod'

type Work = Facts['works'][number]
export type State = NonNullable<Result<'status'>['todo']['items'][number]['list']>['items'][number]['state']

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'not a slug')
const text = z.string().trim().min(1)
const itemSchema = z.object({
  id: slug,
  title: text,
  when: slug,
  works: z.array(z.string().regex(/^w-[0-9a-f]{16}$/, 'not a Work ID')).optional(),
  pulls: z.array(z.int32().positive()).optional(),
  waiting: text.optional(),
  doing: text.optional(),
  more: z.boolean().optional(),
  done: z.iso.date().optional(),
  note: z.string().optional(),
}).strict()
const listSchema = z.object({
  items: z.array(itemSchema).superRefine((items, ctx) => {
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
  const wrong = (issue: z.core.$ZodIssue) => (issue.code === 'unrecognized_keys' ? `a field other than ${Object.keys(issue.path.length ? itemSchema.shape : listSchema.shape).join(', ')}` : issue.message)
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

/** What belongs to an item. `works` are all Works, oldest first, so what a Work repairs or reviews comes before it; `repository` is where the numbers of `pulls` count. */
export function linkedTo(item: Item, project: string, works: readonly Work[], repository: string): Linked {
  const ids = new Set(item.works)
  const keyed = ({ view, events: [first] }: Work) => view.project === project && first?.type === 'admitted' && first.key.startsWith(`${item.id}/`) && /^\d+$/.test(first.key.slice(item.id.length + 1))
  const own = works.filter((work) => {
    const { id, repairs, reviews } = work.view
    if (!(ids.has(id) || (repairs !== undefined && ids.has(repairs)) || (reviews !== undefined && ids.has(reviews.work)) || keyed(work))) return false
    ids.add(id)
    // Every repair names the first Work of the change, so the next one is found by it.
    if (repairs !== undefined) ids.add(repairs)
    return true
  })
  const pulls = [...(item.pulls ?? []).map((number) => ({ repository, number })), ...own.flatMap(pullOf)]
  return { works: own, pulls: [...new Map(pulls.map((pull) => [nameOf(pull), pull])).values()] }
}

export type Lookup = (pull: Pull) => PullRequestState | { unknown: string }
/** `doneAt` is when a done item was finished; `merged` are its merged pull requests, without a `commit` where it is not known. */
export interface Stated { state: State; because: string; doneAt?: string; merged?: { repository: string; commit?: string }[] }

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
    if (unknown.length > 0) return { state: 'unknown', because: because(unknown[0]!, ...(item.waiting === undefined ? [] : [`else waiting: ${item.waiting}`])) }
    // A date sorts before every time of its day.
    const doneAt = [item.done ?? '', ...known.map(({ mergedAt }) => mergedAt ?? '')].sort().at(-1)!
    // What stopped later than that is shown, and does not only count.
    if (item.done !== undefined) return { state: 'done', because: [`done on ${item.done}, says the list`, ...told].join('; '), doneAt: [doneAt, stopped?.at ?? ''].sort().at(-1)!, merged }
    // What stopped after the last merge is in no pull request.
    if (!stopped || Date.parse(stopped.at) <= Date.parse(doneAt)) return { state: 'done', because: [`${say(of('merged'), 'is', 'are')[0]} merged, the last on ${doneAt.slice(0, 10)}`, ...told.slice(stopped ? 1 : 0)].join('; '), doneAt, merged }
  }
  if (item.waiting !== undefined) return { state: 'waiting', because: because(item.waiting) }

  if (goesOn.length > 0 && item.done !== undefined) goesOn.push(`the list says done on ${item.done}`)
  if (item.doing !== undefined) goesOn.push(item.doing)
  if (goesOn.length > 0) return { state: 'in progress', because: because(...goesOn) }
  const mergedOnes = say(of('merged'), 'is merged', 'are merged')
  const nothingFurther = unknown.length > 0 ? [unknown[0]!] : stopped ? [] : ['nothing further is linked']
  if (last?.view.status === 'succeeded' && !stopped && pullOf(last).length === 0) return { state: 'in progress', because: because(`${last.view.id} succeeded without a pull request`, ...nothingFurther) }
  if (item.more && mergedOnes.length > 0) return { state: 'in progress', because: because(...mergedOnes, ...nothingFurther) }
  if (unknown.length > 0) return { state: 'unknown', because: because(unknown[0]!) }

  return { state: 'to do', because: because(...mergedOnes, ...say(of('closed'), 'is closed', 'are closed')) || 'nothing is linked' }
}
