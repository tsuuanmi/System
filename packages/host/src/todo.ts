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
const listSchema = z.object({
  items: z.array(z.object({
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
  }).strict()).superRefine((items, ctx) => {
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
  return { unknown: `TODO.yml: ${read.error.issues.map(({ path, message }) => `${path.length ? `${pathOf(path)}: ` : ''}${message}`).join('; ')}` }
}

export interface Pull { repository: string; number: number }
export const nameOf = ({ repository, number }: Pull) => `${repository}#${number}`
/** A Work whose result is still being published runs, as `host.status` counts it. */
export const runs = ({ view, publishing }: Work) => view.status === 'running' || publishing

/** The pull request a Work published. A review and a research round post a comment on one that is not theirs. */
function pullOf({ view: { repository, publication } }: Work): Pull[] {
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

/** The state of an item: the first that fits, in the order `docs/operations/coordinator-notes.md` gives them. */
export function stateOf(item: Item, { works, pulls }: Linked, repository: string, lookup: Lookup): Stated {
  const seen = pulls.map((pull) => ({ repository: pull.repository, name: pull.repository === repository ? `#${pull.number}` : nameOf(pull), ...lookup(pull) }))
  const known = seen.flatMap((one) => ('unknown' in one ? [] : [one]))
  const unknown = seen.flatMap((one) => ('unknown' in one ? [one.unknown] : []))
  const of = (state: PullRequestState['state']) => known.filter((one) => one.state === state).map(({ name }) => name)
  const merged = seen.flatMap((one) => ('unknown' in one ? [{ repository: one.repository }] : one.state === 'merged' ? [one] : []))
  if (item.done !== undefined) return { state: 'done', because: `done on ${item.done}, says the list`, doneAt: item.done, merged }

  const running = works.filter(runs).map(({ view }) => view.id)
  const mayBeDone = !item.more && pulls.length > 0 && running.length === 0 && known.every(({ state }) => state === 'merged')
  if (mayBeDone && unknown.length === 0) {
    const doneAt = known.map(({ mergedAt }) => mergedAt ?? '').sort().at(-1)!
    return { state: 'done', because: `${say(of('merged'), 'is', 'are')[0]} merged, the last on ${doneAt.slice(0, 10)}`, doneAt, merged }
  }
  if (mayBeDone) return { state: 'unknown', because: [unknown[0]!, ...(item.waiting === undefined ? [] : [`else waiting: ${item.waiting}`])].join('; ') }
  if (item.waiting !== undefined) return { state: 'waiting', because: item.waiting }

  const goesOn = [...say(running, 'runs', 'run'), ...say(of('open'), 'is open', 'are open'), ...(item.doing === undefined ? [] : [item.doing])]
  if (goesOn.length > 0) return { state: 'in progress', because: goesOn.join('; ') }
  const ids = new Set(works.map(({ view }) => view.id))
  /** A review of a Work of the item carries nothing further, so it is not the last one. */
  const last = works.findLast(({ view }) => view.reviews === undefined || !ids.has(view.reviews.work))
  const failed = last?.view.status === 'failed' ? [`its last Work ${last.view.id} failed`] : []
  const mergedOnes = say(of('merged'), 'is merged', 'are merged')
  const nothingFurther = failed.length > 0 ? failed : unknown.length > 0 ? [unknown[0]!] : ['nothing further is linked']
  if (last?.view.status === 'succeeded' && pullOf(last).length === 0) return { state: 'in progress', because: [`${last.view.id} succeeded without a pull request`, ...nothingFurther].join('; ') }
  if (item.more && mergedOnes.length > 0) return { state: 'in progress', because: [...mergedOnes, ...nothingFurther].join('; ') }
  if (unknown.length > 0) return { state: 'unknown', because: unknown[0]! }

  const missing = (item.works ?? []).filter((id) => !ids.has(id))
  const rests = [...failed, ...mergedOnes, ...say(of('closed'), 'is closed', 'are closed'), ...(missing.length === 0 ? [] : [`the Host holds no Work ${some(missing)}`])]
  return { state: 'to do', because: rests.join('; ') || 'nothing is linked' }
}
