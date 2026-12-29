/**
 * The answer of `status`: how this System is doing, computed when asked from what the rows hold, the notes in the Host
 * home and a few questions to the git host for each repository. It stores nothing and asks no Account.
 * `todo.list` is answered here too, so that it and `status` derive the state of an item with the same code.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { ApiError, type Params, type Result } from '@system/api'
import { git } from '@system/git'
import {
  countingWindows,
  destinationRepository,
  failureClass,
  openPullRequests,
  pullRequestStates,
  scheduleKey,
  type Facts,
  type PullRequestState,
  type WorkService,
} from '@system/work'
import { groupFailures, withoutEmails } from '@system/work/report'
import type { Readiness } from './index.ts'
import { inRelease } from './release.ts'
import { linkerOf, nameOf, pullsOf, readList, runs, statesOf, stopOf, withAwaited, type Item, type Linked, type Lookup, type Stated } from './todo.ts'

type Status = Result<'status'>
type Work = Facts['works'][number]

export interface Sources {
  /** The Host home, and the directory the Host's code runs from. */
  home: string
  root: string
  readiness: Readiness
  sandbox: Status['host']['sandbox']
  settings: NonNullable<Result<'host.status'>['settings']>
  schedules: Result<'host.status'>['schedules']
  work: Pick<WorkService, 'facts' | 'show' | 'workers' | 'capacity'>
}

/** The most items of each list; `pullRequests` for one repository. */
const MOST = {
  names: 10,
  running: 30,
  failures: 10,
  works: 3,
  latest: 10,
  accounts: 15,
  schedules: 10,
  repositories: 5,
  pullRequests: 15,
  notes: 8,
  lists: 8,
  unlistedPullRequests: 15,
}
/** The most pull requests of all repositories together, which share them equally. */
const PULL_REQUESTS = 15
/** The most repositories asked at once, and the most pull requests one question asks for. */
const AT_ONCE = 5
const NUMBERS = 100
/** The most items of all lists that are not done, the most done ones of each list, and how long a done item, or a Work of no item that failed or was not published, is shown. */
const ITEMS = 60
const DONE_ITEMS = 5
const DONE_MS = 7 * 24 * 3_600_000
/** The most bytes of the answer as the command line prints it: the items of the lists have the room the other parts leave. */
const BYTES = 68 * 1024
/** The most bytes of each text (a reason in `latest` has those of a title: its group in `failures` has the longer one), and of what all notes say together, which the Projects shown share equally. */
const TITLE = 120
const SLUG = 40
const BECAUSE = 220
const REASON = 200
const NOTE = 1500
const NOTES = 4500

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'
const cut = <T>(list: readonly T[], most: number) => ({ items: list.slice(0, most), omitted: Math.max(0, list.length - most) })
/** The first characters of a text that take at most `most` bytes: a Vietnamese letter takes up to three. */
const within = (text: string, most: number) => {
  const bytes = Buffer.from(text)
  if (bytes.length <= most) return text
  let end = most
  while ((bytes[end]! & 0xc0) === 0x80) end--
  return bytes.subarray(0, end).toString()
}
/** A text on one line, without emails, within `most` bytes. */
export const line = (text: string, most = REASON) => {
  const whole = withoutEmails(text).replace(/\s+/g, ' ').trim()
  return Buffer.byteLength(whole) <= most ? whole : `${within(whole, most - Buffer.byteLength('…'))}…`
}

const endOf = ({ events }: Work) => events.findLast((event) => event.type === 'terminal')?.at
const scheduled = ({ events }: Work) => events[0]?.type === 'admitted' && scheduleKey(events[0]) !== null

async function describe({ view, title }: Work) {
  const text = await title()
  return {
    id: view.id,
    ...(text === undefined ? {} : { title: line(text, TITLE) }),
    workflow: view.workflow.id,
    ...(view.project === undefined ? {} : { project: view.project }),
    ...(view.submittedFrom === undefined ? {} : { submittedFrom: view.submittedFrom }),
  }
}

/** The Works that ended since then. One that succeeded and whose last publication attempt failed is not published, and counts from that attempt. */
async function endedOf(works: readonly Work[], since: number): Promise<Status['ended']> {
  const ended = works
    .flatMap((work) => {
      const endedAt = endOf(work)
      const { status, publication, reason } = work.view
      if (endedAt === undefined || status === 'running' || work.publishing) return []
      const last = publication?.attempts.at(-1)
      return [
        status === 'succeeded' && last?.outcome === 'failed'
          ? { work, endedAt, at: last.at, status: 'not-published' as const, reason: last.reason }
          : { work, endedAt, at: endedAt, status, reason },
      ]
    })
    .filter(({ at }) => Date.parse(at) >= since)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const submitted = ended.filter(({ work }) => !scheduled(work))
  const counted = (list: typeof ended) => {
    const of = (one: (typeof ended)[number]['status']) => list.filter(({ status }) => status === one).length
    return { succeeded: of('succeeded'), failed: of('failed'), notPublished: of('not-published'), cancelled: of('cancelled') }
  }
  const groups = groupFailures(
    ended.flatMap(({ work: { view }, at, status, reason }) =>
      status === 'succeeded' || status === 'cancelled'
        ? []
        : [{ class: status === 'failed' ? failureClass(view) : status, reason: reason ?? 'no reason was recorded', id: view.id, at }],
    ),
  )
  const latest = cut(submitted, MOST.latest)
  return {
    since: new Date(since).toISOString(),
    submitted: counted(submitted),
    schedules: counted(ended.filter(({ work }) => scheduled(work))),
    // `ended` is newest first, so the first Work of a group gives its time.
    failures: cut(
      groups
        .sort((a, b) => b.members.length - a.members.length)
        .map(({ class: kind, reason, members }) => ({
          class: kind,
          reason: line(reason),
          count: members.length,
          lastAt: members[0]!.at,
          works: cut(
            members.map(({ id }) => id),
            MOST.works,
          ),
        })),
      MOST.failures,
    ),
    latest: {
      ...latest,
      items: await Promise.all(
        latest.items.map(async ({ work, endedAt, status, reason }) => ({
          ...(await describe(work)),
          status,
          ...(status === 'not-published' ? { reason: line(reason ?? 'no reason was recorded', TITLE) } : {}),
          endedAt,
          ...(work.view.publication?.url === undefined ? {} : { pullRequest: work.view.publication.url }),
          ...(work.view.result === undefined ? {} : { result: work.view.result }),
        })),
      ),
    },
  }
}

/** When an Attempt or a quota probe of each Worker first found it signed out after the last one that succeeded. */
function signedOutSince({ works, accounts }: Facts): Map<string, string> {
  const succeeded = new Map(accounts.flatMap(({ ref, readAt }) => (readAt === undefined ? [] : [[ref, readAt] as const])))
  const out = accounts.flatMap(({ ref, signedOutAt }) => (signedOutAt === undefined ? [] : [{ ref, at: signedOutAt }]))
  for (const { events } of works) {
    const refs = new Map<string, string>()
    for (const event of events) {
      if (event.type === 'dispatched' && event.worker !== undefined) refs.set(event.attempt, event.worker)
      if (event.type !== 'observed') continue
      const ref = refs.get(event.attempt)
      if (ref === undefined) continue
      if (event.status === 'succeeded' && event.at > (succeeded.get(ref) ?? '')) succeeded.set(ref, event.at)
      if (event.unavailable === 'signed-out') out.push({ ref, at: event.at })
    }
  }
  const since = new Map<string, string>()
  for (const { ref, at } of out) if (at > (succeeded.get(ref) ?? '') && at < (since.get(ref) ?? '~')) since.set(ref, at)
  return since
}

function accountsOf(sources: Sources, facts: Facts, now: number): Status['accounts']['items'] {
  const since = signedOutSince(facts)
  const unread = new Map(facts.accounts.flatMap(({ ref, noReadingSince }) => (noReadingSince === undefined ? [] : [[ref, noReadingSince] as const])))
  const attention = (one: Status['accounts']['items'][number]) =>
    one.state === 'signed-out' || one.signedOutSince !== undefined
      ? 0
      : one.state === 'over' || one.state === 'resting' || one.state === 'paused' || one.noReadingSince !== undefined
        ? 1
        : 2
  return sources.work
    .workers()
    .filter(({ ref }) => facts.accounts.some((account) => account.ref === ref))
    .map(({ ref, state, until, quota }) => ({
      account: ref,
      state,
      ...(until === undefined ? {} : { until }),
      ...(since.has(ref) ? { signedOutSince: since.get(ref)! } : {}),
      // While an earlier reading still counts, a question without an answer hides nothing.
      ...(state === 'blind' && unread.has(ref) ? { noReadingSince: unread.get(ref)! } : {}),
      used: Object.fromEntries(countingWindows(quota, now).map(({ name, percentUsed }) => [name, percentUsed])),
    }))
    .sort((a, b) => attention(a) - attention(b))
}

/** The repository each Project publishes to, or in its place a text that names it, with why it is `unknown`. */
async function destinationsOf(projects: Facts['projects']): Promise<Map<string, { repository: string; unknown?: string }>> {
  const destinations = new Map<string, { repository: string; unknown?: string }>()
  for (const { name, path, pullRequest } of projects) {
    if (!pullRequest) continue
    try {
      destinations.set(name, { repository: await destinationRepository(path, pullRequest) })
    } catch (error) {
      destinations.set(name, { repository: `the destination of the Project ${name}`, unknown: line(message(error)) })
    }
  }
  return destinations
}

type Unknown = { unknown: string }
const orUnknown = <T>(asked: Promise<T>): Promise<T | Unknown> => asked.catch((error) => ({ unknown: line(message(error)) }))

/** The state of each of these pull requests, or why it is not known: a question that fails leaves the answers of the others. */
async function pullStatesOf(repository: string, numbers: readonly number[]): Promise<Map<number, PullRequestState | Unknown>> {
  const parts = Array.from({ length: Math.ceil(numbers.length / NUMBERS) }, (_, n) => numbers.slice(n * NUMBERS, (n + 1) * NUMBERS))
  const answers = await Promise.all(
    parts.map(async (part): Promise<(readonly [number, PullRequestState | Unknown])[]> => {
      const read = await orUnknown(pullRequestStates(repository, part))
      return 'unknown' in read ? part.map((number) => [number, read] as const) : [...read]
    }),
  )
  return new Map<number, PullRequestState | Unknown>(answers.flat())
}

/**
 * The state of each pull request an item needs: `wanted` has their numbers. With `listed`, also the open pull requests of
 * each destination, for the first `MOST.repositories` destinations alone. Without it, every repository of `wanted` is asked.
 */
async function gitHostOf(destinations: Awaited<ReturnType<typeof destinationsOf>>, wanted: Map<string, Set<number>>, listed = true) {
  const repositories = new Map([...destinations.values()].map(({ repository, unknown }) => [repository, unknown]))
  // A repository has no space in its name: a text in place of one has, and only a destination gives the reason for it.
  const needed = () => [...wanted.keys()].filter((one) => repositories.has(one) || !one.includes(' ')).map((one) => [one, repositories.get(one)] as const)
  const { items, omitted } = listed ? cut([...repositories], MOST.repositories) : { items: needed(), omitted: 0 }
  const most = Math.min(MOST.pullRequests, Math.floor(PULL_REQUESTS / items.length))
  const ask = async ([repository, unknown]: readonly [string, string | undefined]) => {
    const numbers = [...(wanted.get(repository) ?? [])]
    const [open, states] =
      unknown !== undefined
        ? [{ unknown }, { unknown }]
        : await Promise.all([listed ? orUnknown(openPullRequests(repository)) : { read: [], more: false }, pullStatesOf(repository, numbers)])
    return [repository, { open, states }] as const
  }
  const answers: Awaited<ReturnType<typeof ask>>[] = []
  for (let n = 0; n < items.length; n += AT_ONCE) answers.push(...(await Promise.all(items.slice(n, n + AT_ONCE).map(ask))))
  const read = new Map(answers)
  const pullRequests: Status['pullRequests'] = {
    omitted,
    items: [...read].map(([repository, { open }]) =>
      'unknown' in open
        ? { repository, unknown: open.unknown }
        : {
            repository,
            open: {
              ...cut(
                open.read.map((one) => ({ ...one, title: line(one.title, TITLE) })),
                most,
              ),
              ...(open.more ? { atLeast: true as const } : {}),
            },
          },
    ),
  }
  const lookup: Lookup = ({ repository, number }) => {
    const host = read.get(repository)
    if (host === undefined) return { unknown: `the pull requests of ${repository} were not read` }
    const { states } = host
    return 'unknown' in states ? states : (states.get(number) ?? { unknown: `${repository} has no pull request #${number}` })
  }
  return {
    pullRequests,
    lookup,
    open: [...read].flatMap(([repository, { open }]) => ('unknown' in open ? [] : open.read.map(({ number }) => ({ repository, number })))),
    more: [...read.values()].some(({ open }) => !('unknown' in open) && open.more),
    unread: [...repositories.keys()].filter((repository) => {
      const open = read.get(repository)?.open
      return open === undefined || 'unknown' in open
    }),
  }
}

/** Whether the commit the Host runs contains a merged commit; `unknown` for the code of another repository. */
async function containsOf(root: string): Promise<(repository: string, commit: string) => 'yes' | 'no' | 'unknown'> {
  try {
    const own = (await destinationRepository(root, { remote: 'origin' })).toLowerCase()
    const commits = new Set((await git(root, ['rev-list', 'HEAD'])).split('\n'))
    const shallow = (await git(root, ['rev-parse', '--is-shallow-repository'])).trim() !== 'false'
    return (repository, commit) => (repository.toLowerCase() !== own ? 'unknown' : commits.has(commit) ? 'yes' : shallow ? 'unknown' : 'no')
  } catch {
    return () => 'unknown'
  }
}

/** Whether the commit the Host runs contains what was merged for a done item. */
const releasedOf = ({ merged }: Stated, contains: Awaited<ReturnType<typeof containsOf>>): { released?: 'yes' | 'no' | 'unknown' } => {
  if (!merged?.length) return {}
  const answers = merged.map(({ repository, commit }) => (commit === undefined ? 'unknown' : contains(repository, commit)))
  return { released: answers.includes('no') ? 'no' : answers.includes('unknown') ? 'unknown' : 'yes' }
}
/** Done so long ago that it is only counted. */
const isEarlier = ({ doneAt }: Stated, now: number) => doneAt !== undefined && now - Date.parse(doneAt) > DONE_MS
/** `because` within its bytes: what the item waits for has at least half of them, and the parts before it are cut. */
function becauseOf({ because, waits }: Stated): string {
  if (waits === undefined || waits === because || Buffer.byteLength(line(because, Infinity)) <= BECAUSE) return line(because, BECAUSE)
  const before = because.slice(0, -`; ${waits}`.length)
  const last = line(waits, Math.max(BECAUSE / 2, BECAUSE - Buffer.byteLength(line(before, Infinity)) - 2))
  return `${line(before, BECAUSE - Buffer.byteLength(last) - 2)}; ${last}`
}
/** What an item and its state say, as every answer gives them. */
const rowOf = (item: Item, stated: Stated, contains: Awaited<ReturnType<typeof containsOf>>) => ({
  id: line(item.id, SLUG),
  title: line(item.title, TITLE),
  when: line(item.when, SLUG),
  state: stated.state,
  because: becauseOf(stated),
  ...releasedOf(stated, contains),
})
const containedBy = async (root: string, linked: readonly Linked[]) =>
  linked.some(({ pulls }) => pulls.length > 0) ? containsOf(root) : () => 'unknown' as const

const oldestFirst = ({ works }: Facts) => works.toSorted((a, b) => Date.parse(a.view.admittedAt) - Date.parse(b.view.admittedAt))
/** Where the pull request numbers of a list count; without a destination, a text that names the Project. */
const repositoryOf = (destinations: Awaited<ReturnType<typeof destinationsOf>>, project: string) =>
  destinations.get(project)?.repository ?? `the Project ${project}, which has no destination,`
const wantedOf = (pulls: Linked['pulls']) => {
  const wanted = new Map<string, Set<number>>()
  for (const { repository, number } of pulls) wanted.set(repository, (wanted.get(repository) ?? new Set()).add(number))
  return wanted
}

/** The state of one item, as `status` gives it, beside the `items` of its list. The git host is asked only when the state needs a pull request. */
export async function itemState(facts: Facts, project: string, item: Item, items: readonly Item[]): Promise<Pick<Stated, 'state' | 'because'>> {
  const destinations = await destinationsOf(facts.projects.filter(({ name }) => name === project))
  const repository = repositoryOf(destinations, project)
  const linkedTo = linkerOf(oldestFirst(facts))
  const rows = withAwaited(items, [item]).map((one) => ({ item: one, linked: linkedTo(one, project, repository) }))
  const pulls = rows.flatMap((row) => pullsOf(row, repository))
  const { lookup } = await gitHostOf(pulls.length === 0 ? new Map() : destinations, wantedOf(pulls))
  const { state, because } = statesOf(rows, facts.works, repository, lookup).get(item.id)!
  return { state, because }
}

type List = NonNullable<Status['todo']['items'][number]['list']>
type Row = List['items'][number]
/** A list and what it may show: what waits, goes on or is to do, then what may be done long ago, then the done ones, the last done first. */
interface Queue {
  list: List
  open: Row[]
  unknown: Row[]
  done: Row[]
}

/**
 * Puts items into the lists while `room` bytes last. The lists take one each in turn, so they share equally and what one
 * does not need goes to the others. No item of a later part is shown, of any list, while one of an earlier part is left out.
 */
function fill(queues: Queue[], room: number): void {
  let left = ITEMS
  for (const part of ['open', 'unknown', 'done'] as const) {
    for (let n = 0; queues.some((one) => n < one[part].length); n++) {
      for (const { list, [part]: rows } of queues) {
        const row = rows[n]
        if (row === undefined) continue
        const text = JSON.stringify(row, null, 2)
        // In the answer each of its lines is indented by 12 spaces, and a comma and a line break end it.
        room -= Buffer.byteLength(text) + 12 * text.split('\n').length + 2
        if (room < 0 || (part !== 'done' && left-- === 0)) return
        list.items.push(row)
        list.omitted--
        if (part !== 'done') list.omittedNotDone--
      }
    }
  }
}

/** The work each Project lists, with the states that follow from its Works and pull requests, and what no list names. */
async function todoOf({ home, root }: Sources, facts: Facts, now: number): Promise<Pick<Status, 'pullRequests' | 'todo'> & { fill: (room: number) => void }> {
  const destinations = await destinationsOf(facts.projects)
  const works = oldestFirst(facts)
  const linkedTo = linkerOf(works)
  const { names, unknown } = projectsOf(home, facts.projects, 'TODO.yml')
  const lists = names.map((project) => {
    const read = readList(home, project)
    const repository = repositoryOf(destinations, project)
    return { project, repository, ...('items' in read ? { items: read.items.map((item) => ({ item, linked: linkedTo(item, project, repository) })) } : read) }
  })
  const linked = lists.flatMap((one) => ('items' in one ? one.items.map((item) => item.linked) : []))
  const wanted = lists.flatMap((one) => ('items' in one ? one.items.flatMap((row) => pullsOf(row, one.repository)) : []))
  const [host, contains] = await Promise.all([gitHostOf(destinations, wantedOf(wanted)), containedBy(root, linked)])
  // The Projects that have something to say first.
  const shown = cut(
    lists.toSorted((a, b) => Number('none' in a) - Number('none' in b)),
    MOST.lists,
  )
  const queues: Queue[] = []
  const items = shown.items.map((one): Status['todo']['items'][number] => {
    const { project, repository } = one
    if (!('items' in one)) return 'none' in one ? { project, none: true } : { project, unknown: line(one.unknown) }
    const states = statesOf(one.items, works, repository, host.lookup)
    const stated = one.items.map(({ item }) => ({ item, stated: states.get(item.id)! }))
    const current = stated.filter(({ stated }) => !isEarlier(stated, now))
    // Without the git host each item merged long ago is unknown, and must not push out what is known to be open, nor what waits, failed last or is worked on by hand.
    const rank = ({ stated: { state, waits, held } }: (typeof stated)[number]) =>
      waits !== undefined || held ? 0 : { waiting: 0, 'in progress': 0, 'to do': 1, unknown: 2, done: 3 }[state]
    const doneAt = (one: (typeof stated)[number]) => Date.parse(one.stated.doneAt ?? '') || 0
    const sorted = current.toSorted((a, b) => rank(a) - rank(b) || doneAt(b) - doneAt(a))
    const rowsOf = (...ranks: number[]) => sorted.filter((one) => ranks.includes(rank(one))).map(({ item, stated }): Row => rowOf(item, stated, contains))
    const [open, unknown, done] = [rowsOf(0, 1), rowsOf(2), rowsOf(3)]
    const list = { items: [] as Row[], omitted: sorted.length, omittedNotDone: open.length + unknown.length, doneEarlier: stated.length - current.length }
    queues.push({ list, open, unknown, done: done.slice(0, DONE_ITEMS) })
    return { project, list }
  })

  /** A list that cannot be read may name them, so what is of its Project is not said to belong to no item. */
  const unread = lists.filter((one) => 'unknown' in one)
  const byId = new Map(works.map(({ view }) => [view.id, view]))
  /** A review has no Project of its own: it is of the one whose Work it reads. */
  const projectOf = (view: Work['view']): string | undefined =>
    view.project ?? (view.reviews && byId.has(view.reviews.work) ? projectOf(byId.get(view.reviews.work)!) : undefined)
  const linkedWorks = new Set(linked.flatMap(({ works }) => works))
  const linkedPulls = new Set(linked.flatMap(({ pulls }) => pulls.map(nameOf)))
  const ofNoItem = works.filter((work) => !scheduled(work) && !linkedWorks.has(work) && !unread.some(({ project }) => project === projectOf(work.view)))
  /** The last Work of each change, by its first one, which every repair names. */
  const changeOf = ({ view: { id, repairs } }: Work) => repairs ?? id
  const lastOf = new Map(works.map((work) => [changeOf(work), work]))
  const endedWell = (work: Work) => {
    const last = lastOf.get(changeOf(work))!
    return !runs(last) && stopOf(last) === undefined
  }
  /** The last to stop first; what a later repair made good is not told. */
  const stopped = ofNoItem
    .flatMap((work) => {
      const stop = runs(work) || endedWell(work) ? undefined : stopOf(work)
      return stop && now - Date.parse(stop.at) <= DONE_MS ? [{ work, at: Date.parse(stop.at) }] : []
    })
    .sort((a, b) => b.at - a.at)
  return {
    fill: (room) => fill(queues, room),
    pullRequests: host.pullRequests,
    todo: {
      items,
      omitted: shown.omitted,
      ...(unknown === undefined ? {} : { unknown }),
      unlisted: {
        works: cut(
          [...ofNoItem.filter(runs), ...stopped.map(({ work }) => work)].map(({ view }) => view.id),
          MOST.running,
        ),
        pullRequests: {
          ...cut(
            host.open.filter((pull) => !linkedPulls.has(nameOf(pull)) && !unread.some(({ repository }) => repository === pull.repository)).map(nameOf),
            MOST.unlistedPullRequests,
          ),
          ...(host.more ? { atLeast: true as const } : {}),
        },
        ...(host.unread.length === 0 ? {} : { unknown: line(`the open pull requests of ${host.unread.join(', ')} were not read`) }),
      },
    },
  }
}

/**
 * One page of the work list of a Project, in the order of the file, with what is behind each state. The git host is
 * asked only for the pull requests of the page and of what its items wait for, in every repository they are in.
 */
export async function todoList(
  { home, root, work }: Pick<Sources, 'home' | 'root' | 'work'>,
  { project, after, limit, earlier }: Params<'todo.list'>,
): Promise<Result<'todo.list'>> {
  const now = Date.now()
  const facts = work.facts()
  const read = readList(home, project)
  if ('none' in read && !facts.projects.some(({ name }) => name === project) && !existsSync(join(home, 'projects', project)))
    throw new ApiError('not_found', `project: this Host knows no Project ${project}`)
  if (!('items' in read)) return 'none' in read ? { project, none: true } : { project, unknown: line(read.unknown) }
  const from = after === undefined ? 0 : read.items.findIndex(({ id }) => id === after) + 1
  if (after !== undefined && from === 0)
    throw new ApiError('not_found', `after: the TODO.yml of the Project ${project} has no item ${after}; list it again from the start`)
  const page = read.items.slice(from, from + limit)

  const destinations = await destinationsOf(facts.projects.filter(({ name }) => name === project))
  const repository = repositoryOf(destinations, project)
  const destination = destinations.get(project)
  /** False where `repository` is a text in place of one. */
  const named = destination !== undefined && destination.unknown === undefined
  const linkedTo = linkerOf(oldestFirst(facts))
  // Those of the page first, then those of other pages that they wait for.
  const rows = withAwaited(read.items, page).map((item) => ({ item, linked: linkedTo(item, project, repository) }))
  const linked = rows.slice(0, page.length)
  const wanted = wantedOf(rows.flatMap((row) => pullsOf(row, repository)))
  const [host, contains] = await Promise.all([
    gitHostOf(destinations, wanted, false),
    containedBy(
      root,
      linked.map((one) => one.linked),
    ),
  ])

  const states = statesOf(rows, facts.works, repository, host.lookup)
  const stated = linked.map((one) => ({ ...one, stated: states.get(one.item.id)! }))
  const shown = stated.filter((one) => earlier || !isEarlier(one.stated, now))
  const foundEarlier = stated.filter((one) => one.item.found !== undefined && !shown.includes(one)).length
  return {
    project,
    items: shown.map(({ item, linked: { works, pulls }, stated }) => ({
      ...rowOf(item, stated, contains),
      // Whole, unlike in `status`: a client gives it back.
      id: item.id,
      ...(stated.byHand === undefined ? {} : { byHand: stated.byHand }),
      ...(item.found === undefined ? {} : { found: item.found }),
      ...(stated.doneAt === undefined ? {} : { doneAt: stated.doneAt }),
      works: works.toReversed().map((one) => {
        const { id, workflow, status, repairs, reviews } = one.view
        return {
          id,
          workflow: workflow.id,
          status: runs(one) ? ('running' as const) : status,
          ...(repairs === undefined ? {} : { repairs }),
          ...(reviews === undefined ? {} : { reviews: reviews.work }),
        }
      }),
      pulls: pulls.map((pull) => {
        const answer = host.lookup(pull)
        return {
          ...(named || pull.repository !== repository ? { repository: pull.repository } : {}),
          number: pull.number,
          ...('unknown' in answer ? { unknown: line(answer.unknown) } : { state: answer.state }),
        }
      }),
    })),
    ...(from + limit < read.items.length ? { next: page.at(-1)!.id } : {}),
    doneEarlier: stated.length - shown.length,
    ...(foundEarlier === 0 ? {} : { foundEarlier }),
  }
}

const FENCE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}(?=[^`]*$)|~{3,})/
/** The lines that are headings of the first two levels: a line in a fenced block, such as a comment in a script, is none. */
function headingsOf(lines: readonly string[]): number[] {
  let fence: string | undefined
  return lines.flatMap((one, n) => {
    if (fence !== undefined) {
      // As long as the opening one or longer, of the same mark, and nothing after it.
      if (/^\s*(`+|~+)\s*$/.exec(one)?.[1]!.startsWith(fence)) fence = undefined
      return []
    }
    fence = FENCE.exec(one)?.[1]
    return fence === undefined && /^##? /.test(one) ? [n] : []
  })
}

/** A text that says only that nothing is asked, or says nothing: one line, with or without the mark of a list or of emphasis. */
const NOTHING =
  /^(?:(?:[-*+]|\d{1,3}[.)])(?:[ \t]+|$))?(?:[*_(]*(?:nothing|none|n\/a|no(?: open)? questions?)(?: (?:is|asked|open|waits|now|right now|yet|currently|for now|at present|at the moment))*[.!]?[*_)]*)?$/i
/** When the question of a text that has waited longest was asked, in milliseconds: the times its items say, else when the file changed. */
function waitsSince(text: string, changedAt: string): number {
  const times = [...text.matchAll(/^(?:[-*]|\d{1,3}[.)])[ \t]+(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC: /gm)]
    .map(([, day, time]) => Date.parse(`${day}T${time}Z`))
    .filter((time) => !Number.isNaN(time))
  return times.length === 0 ? Date.parse(changedAt) : Math.min(...times)
}

/** What the notes of a Project say was asked of the operator, and since when it waits: `docs/operations/coordinator-notes.md` gives the heading its place. */
function askedOf(home: string, project: string, most: number): { note: Status['operator']['asked']['items'][number]; since?: number } {
  const file = join(home, 'projects', project, 'HANDOFF.md')
  try {
    const changedAt = statSync(file).mtime.toISOString()
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    const headings = headingsOf(lines)
    const heading = headings.findIndex((n) => /^## Asked of the operator\s*$/.test(lines[n]!))
    if (heading === -1) return { note: { project, changedAt, unknown: 'the notes do not tell: HANDOFF.md has no heading "## Asked of the operator"' } }
    const whole = withoutEmails(lines.slice(headings[heading]! + 1, headings[heading + 1]).join('\n')).trim()
    const text = within(whole, most)
    return {
      note: { project, changedAt, text, omitted: [...whole].length - [...text].length },
      ...(NOTHING.test(whole) ? {} : { since: waitsSince(whole, changedAt) }),
    }
  } catch (error) {
    const code = codeOf(error)
    return { note: { project, unknown: `the notes do not tell: ${code === 'ENOENT' ? 'there is no HANDOFF.md' : `HANDOFF.md could not be read (${code})`}` } }
  }
}

/** The approved Projects, and every other directory that holds `file`: a repository that is not approved has notes too. */
function projectsOf(home: string, projects: Facts['projects'], file: string): { names: string[]; unknown?: string } {
  const directory = join(home, 'projects')
  let unknown: string | undefined
  let names: string[] = []
  try {
    names = readdirSync(directory)
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') unknown = `the notes do not tell: projects in the Host home could not be listed (${codeOf(error)})`
  }
  /** False for a file, and for a directory without the notes; a directory that cannot be read may have them. */
  const kept = names.filter((name) => {
    try {
      return lstatSync(join(directory, name, file)) !== undefined
    } catch (error) {
      return !['ENOENT', 'ENOTDIR'].includes(codeOf(error))
    }
  })
  return { names: [...new Set([...kept, ...projects.map(({ name }) => name)])], ...(unknown === undefined ? {} : { unknown }) }
}

function notesOf(home: string, projects: Facts['projects']): Status['operator']['asked'] {
  const { names: all, unknown } = projectsOf(home, projects, 'HANDOFF.md')
  const most = Math.min(NOTE, Math.floor(NOTES / Math.min(all.length, MOST.notes)))
  // Those that ask something, the longest waiting first; then the others, the last changed first.
  const asked = all
    .map((name) => askedOf(home, name, most))
    .sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || (b.note.changedAt ?? '').localeCompare(a.note.changedAt ?? ''))
  return {
    ...cut(
      asked.map(({ note }) => note),
      MOST.notes,
    ),
    ...(unknown === undefined ? {} : { unknown }),
  }
}

export async function status(sources: Sources, hours: number): Promise<Status> {
  const now = Date.now()
  const { work, settings, schedules, home, root } = sources
  const facts = work.facts()
  const { slots, unconfirmed } = work.capacity()
  const running = cut(
    facts.works.filter(runs).sort((a, b) => Date.parse(a.view.admittedAt) - Date.parse(b.view.admittedAt)),
    MOST.running,
  )
  /** The controller names a busy Account by its login, which is no part of this answer. */
  const waiting = (id: string) => {
    const text = work.show(id)?.waiting
    return text === undefined ? {} : { waiting: line(facts.accounts.reduce((said, { ref, login }) => said.replaceAll(`${login} runs `, `${ref} runs `), text)) }
  }
  const accounts = accountsOf(sources, facts, now)
  const [shown, ended, { pullRequests, todo, fill }] = await Promise.all([
    Promise.all(
      running.items.map(async (one) => ({
        ...(await describe(one)),
        admittedAt: one.view.admittedAt,
        ...(one.publishing ? { waiting: 'the git host: its result is being published' } : waiting(one.view.id)),
      })),
    ),
    endedOf(facts.works, now - hours * 3_600_000),
    todoOf(sources, facts, now),
  ])
  const reason = settings.reason === undefined ? undefined : line(settings.reason)
  const answer: Status = {
    at: new Date(now).toISOString(),
    host: {
      ready: sources.readiness.ready,
      release: inRelease(realpathSync(home), root) ? basename(root) : root,
      // The start of this process, which runs the code of one release for as long as it lives.
      servingSince: new Date(performance.timeOrigin).toISOString(),
      slots,
      unconfirmed: cut(unconfirmed, MOST.names),
      notMounted: cut(
        sources.readiness.rows.filter((row) => row.state === 'not mounted').map((row) => row.id),
        MOST.names,
      ),
      sandbox: sources.sandbox,
      settings: { pendingRestart: cut(settings.pendingRestart, MOST.names), ...(reason === undefined ? {} : { reason }) },
    },
    running: { items: shown, omitted: running.omitted },
    ended,
    accounts: cut(accounts, MOST.accounts),
    schedules: {
      total: schedules.length,
      troubled: cut(
        schedules
          .filter((one) => one.reason !== undefined || one.trouble?.length)
          .map((one) => ({
            name: one.name,
            ...(one.nextAt === undefined ? {} : { nextAt: one.nextAt }),
            ...(one.reason === undefined ? {} : { reason: line(one.reason) }),
            // At most one of each of the three kinds.
            trouble: (one.trouble ?? []).map(({ message }) => line(message)),
          })),
        MOST.schedules,
      ),
    },
    pullRequests,
    operator: {
      signedOut: cut(
        accounts
          .filter((one) => one.state === 'signed-out' || one.signedOutSince !== undefined)
          .map((one) => ({ account: one.account, ...(one.signedOutSince === undefined ? {} : { since: one.signedOutSince }) })),
        MOST.accounts,
      ),
      ...(reason === undefined ? {} : { settings: reason }),
      asked: notesOf(home, facts.projects),
    },
    todo,
  }
  // A list that gets an item takes 10 bytes more than its items, and the answer stays under BYTES, not at it.
  fill(BYTES - 1 - Buffer.byteLength(JSON.stringify(answer, null, 2)) - 10 * MOST.lists)
  return answer
}
