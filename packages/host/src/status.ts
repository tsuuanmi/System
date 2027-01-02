/**
 * The answer of `status`: how this System is doing, computed when asked from what the rows hold and a few questions to the git host for each repository. It stores nothing and asks no Account.
 * `todo.list` is answered here too, so that it and `status` derive the state of an item with the same code.
 */
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { ApiError, type Params, type Result } from '@system/api'
import { MERGE_ANSWERS, MERGE_ANSWERS_KIB, mergeAnswers } from '@system/api/merge-answers'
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
import { z } from 'zod'
import type { Readiness } from './index.ts'
import { projectNames } from './projects.ts'
import { inRelease } from './release.ts'
import type { Item, Tasks } from './tasks.ts'
import {
  linkerOf,
  nameOf,
  pullOf,
  runs,
  statesOf,
  stopOf,
  withAwaited,
  type Linked,
  type Lookup,
  type Pull,
  type Row as ItemRow,
  type Serves,
  type Stated,
} from './todo.ts'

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
  tasks: Pick<Tasks, 'lists' | 'knows'>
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
  asked: 15,
  lists: 8,
  unlistedPullRequests: 15,
}
/** The most pull requests of all repositories together, which share them equally. */
const PULL_REQUESTS = 15
/** The most repositories asked at once, of those that are listed and of the others, and the most pull requests one question asks for. */
const AT_ONCE = 5
const NUMBERS = 100
/** The most items of all lists that are not done, the most done ones of each list, and how long a done item, or a Work of no item that failed or was not published, is shown. */
const ITEMS = 60
const DONE_ITEMS = 5
const DONE_MS = 7 * 24 * 3_600_000
/** The most bytes of the answer as the command line prints it: the items of the lists have the room the other parts leave. */
const BYTES = 68 * 1024
/** The most bytes of each text (a reason in `latest` has those of a title: its group in `failures` has the longer one), of a question and its recommendation, and of what the details of all questions have together, which those shown share equally. */
const TITLE = 120
const SLUG = 40
const BECAUSE = 220
const REASON = 200
const ASKED = 300
const DETAILS = 4500
/** The most bytes of why a pull request is not merged, and how long the last run of the merge program, which a timer starts every few minutes, tells of the present. */
const WHY = 400
const MERGE_MS = 3_600_000
/** The most bytes of why the state of a pull request of a question is not known: 15 questions have up to 10 of them each. */
const PULL_REASON = 60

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
 * each destination, for the first `MOST.repositories` destinations alone, and of the others those of `always` for the states. Without it, every repository of `wanted` is asked.
 */
async function gitHostOf(
  destinations: Awaited<ReturnType<typeof destinationsOf>>,
  wanted: Map<string, Set<number>>,
  listed = true,
  always = new Set<string>(),
) {
  const repositories = new Map([...destinations.values()].map(({ repository, unknown }) => [repository, unknown]))
  // A repository has no space in its name: a text in place of one has, and only a destination gives the reason for it.
  const needed = () => [...wanted.keys()].filter((one) => repositories.has(one) || !one.includes(' ')).map((one) => [one, repositories.get(one)] as const)
  const { items, omitted } = listed ? cut([...repositories], MOST.repositories) : { items: needed(), omitted: 0 }
  const others = listed ? needed().filter(([one]) => always.has(one) && !items.some(([shown]) => shown === one)) : []
  const most = Math.min(MOST.pullRequests, Math.floor(PULL_REQUESTS / items.length))
  const ask = async ([repository, unknown]: readonly [string, string | undefined], listing: boolean) => {
    const numbers = [...(wanted.get(repository) ?? [])]
    const [open, states] =
      unknown !== undefined
        ? [{ unknown }, { unknown }]
        : await Promise.all([listing ? orUnknown(openPullRequests(repository)) : { read: [], more: false }, pullStatesOf(repository, numbers)])
    return [repository, { open, states }] as const
  }
  const askAll = async (all: typeof items, listing: boolean) => {
    const answers: Awaited<ReturnType<typeof ask>>[] = []
    for (let n = 0; n < all.length; n += AT_ONCE) answers.push(...(await Promise.all(all.slice(n, n + AT_ONCE).map((one) => ask(one, listing)))))
    return answers
  }
  // At the same time, so that a git host that is slow for both holds the answer no longer.
  const [answers, beyond] = await Promise.all([askAll(items, listed), askAll(others, false)])
  const read = new Map(answers)
  const states = new Map([...answers, ...beyond].map(([repository, { states }]) => [repository, states]))
  const pullRequests = {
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
    const host = states.get(repository)
    if (host === undefined) return { unknown: `the pull requests of ${repository} were not read` }
    return 'unknown' in host ? host : (host.get(number) ?? { unknown: `${repository} has no pull request #${number}` })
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

type Contains = (repository: string, commit: string) => 'yes' | 'no' | 'unknown'
/**
 * What the commit that the Host runs contains, for these items: `contains` a commit merged in a repository, `unknown` for the
 * code of another one, and `serves` the release of an item. Git is asked once, and only where an item needs it.
 */
async function releaseOf(root: string, rows: readonly ItemRow[]): Promise<{ contains: Contains; serves: Serves }> {
  const pulls = rows.some(({ linked }) => linked.pulls.length > 0)
  if (!pulls && rows.every(({ item }) => item.release === undefined)) return { contains: () => 'unknown', serves: () => ({}) }
  const own = pulls
    ? await destinationRepository(root, { remote: 'origin' })
        .then((name) => name.toLowerCase())
        .catch(() => undefined)
    : undefined
  try {
    /** The time of each commit, in seconds. */
    const commits = new Map(
      (await git(root, ['rev-list', '--timestamp', 'HEAD'])).split('\n').map((one) => {
        const [seconds, commit] = one.split(' ')
        return [commit, Number(seconds)]
      }),
    )
    const shallow = (await git(root, ['rev-parse', '--is-shallow-repository'])).trim() !== 'false'
    return {
      contains: (repository, commit) => (repository.toLowerCase() !== own ? 'unknown' : commits.has(commit) ? 'yes' : shallow ? 'unknown' : 'no'),
      serves: (commit) => {
        const seconds = commits.get(commit)
        if (seconds !== undefined) return { at: new Date(seconds * 1000).toISOString() }
        return shallow ? { unknown: 'the clone that the Host runs from is shallow, without the whole history' } : {}
      },
    }
  } catch (error) {
    return { contains: () => 'unknown', serves: () => ({ unknown: line(message(error)) }) }
  }
}

/** Whether the commit the Host runs contains what was merged for a done item. */
const releasedOf = ({ merged }: Stated, contains: Contains): { released?: 'yes' | 'no' | 'unknown' } => {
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
const rowOf = (item: Item, stated: Stated, contains: Contains) => ({
  id: line(item.id, SLUG),
  title: line(item.title, TITLE),
  when: line(item.when, SLUG),
  state: stated.state,
  because: becauseOf(stated),
  ...(stated.stalled ? { stalled: true as const } : {}),
  ...releasedOf(stated, contains),
})

const oldestFirst = ({ works }: Facts) => works.toSorted((a, b) => Date.parse(a.view.admittedAt) - Date.parse(b.view.admittedAt))
/** Where the pull request numbers of a list count; without a destination, a text that names the Project. */
const repositoryOf = (destinations: Awaited<ReturnType<typeof destinationsOf>>, project: string) =>
  destinations.get(project)?.repository ?? `the Project ${project}, which has no destination,`
/** The pull requests that the state of an item rests on. */
const neededOf = ({ pulls, asked }: Linked) => [...pulls, ...asked]
/** A pull request of a Project with its state, as an answer gives it. */
const toldFor = (destinations: Awaited<ReturnType<typeof destinationsOf>>, project: string, lookup: Lookup, most = REASON) => {
  const destination = destinations.get(project)
  /** False where the repository is a text in place of one. */
  const named = destination !== undefined && destination.unknown === undefined
  const numbered = ({ repository, number }: Pull) => ({ ...(named || repository !== repositoryOf(destinations, project) ? { repository } : {}), number })
  const told = (pull: Pull) => {
    const answer = lookup(pull)
    return { ...numbered(pull), ...('unknown' in answer ? { unknown: line(answer.unknown, most) } : { state: answer.state }) }
  }
  return { numbered, told }
}
/** An open question: its detail keeps its lines. */
function questionOf(
  { question, recommend, detail, askedAt }: NonNullable<Item['asked']>,
  { asked }: Linked,
  { told }: ReturnType<typeof toldFor>,
  most: { most: number; detail: number },
) {
  const whole = withoutEmails(detail ?? '')
  const shown = within(whole, most.detail)
  return {
    question: line(question, most.most),
    recommend: line(recommend, most.most),
    ...(whole === '' ? {} : { detail: shown === whole ? whole : `${shown}…` }),
    ...(asked.length === 0 ? {} : { pulls: asked.map(told) }),
    askedAt,
  }
}
/** The last answer, its texts cut: `todo.history` has them whole. */
const answeredOf = ({ question, recommend, answer, withdrawn, askedAt, answeredAt }: NonNullable<Item['answered']>) => ({
  question: line(question, ASKED),
  recommend: line(recommend, ASKED),
  ...(answer === undefined ? {} : { answer: line(answer, 2 * ASKED) }),
  ...(withdrawn === undefined ? {} : { withdrawn: line(withdrawn, 2 * ASKED) }),
  askedAt,
  answeredAt,
})
const wantedOf = (pulls: Linked['pulls']) => {
  const wanted = new Map<string, Set<number>>()
  for (const { repository, number } of pulls) wanted.set(repository, (wanted.get(repository) ?? new Set()).add(number))
  return wanted
}

/**
 * How each of these items of a Project stands, as `todo.list` gives it. The git host is asked only for their pull
 * requests and those of the items that they wait for in `list`, the whole list; with `waitMs`, an answer that takes longer
 * is not waited for, and what needs it is unknown.
 */
export async function standsOf(root: string, facts: Facts, project: string, items: readonly Item[], list: readonly Item[], waitMs?: number): Promise<Stated[]> {
  const destinations = await destinationsOf(facts.projects.filter(({ name }) => name === project))
  const repository = repositoryOf(destinations, project)
  const linkedTo = linkerOf(oldestFirst(facts))
  const rows = withAwaited(items, list).map((item) => ({ item, linked: linkedTo(item, project, repository) }))
  const asked = gitHostOf(destinations, wantedOf(rows.flatMap((row) => neededOf(row.linked))), false)
  const [host, { serves }] = await Promise.all([
    waitMs === undefined ? asked : Promise.race([asked, setTimeout(waitMs, undefined, { ref: false })]),
    releaseOf(
      root,
      rows.filter(({ item }) => item.release !== undefined),
    ),
  ])
  const lookup: Lookup = host?.lookup ?? (() => ({ unknown: 'the git host did not answer in time' }))
  const states = statesOf(rows, { repository, lookup, serves })
  return items.map((item) => states.get(item)!)
}
/** The state of each of these items, as the answer of a write gives it. */
export async function itemStates(...given: Parameters<typeof standsOf>): Promise<Pick<Stated, 'state' | 'because' | 'asks'>[]> {
  return (await standsOf(...given)).map(({ state, because, asks }) => ({ state, because, ...(asks ? { asks } : {}) }))
}

type List = Status['todo']['items'][number]['list']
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
async function todoOf(
  { home, root, tasks }: Sources,
  facts: Facts,
  now: number,
): Promise<Pick<Status, 'pullRequests' | 'todo'> & { asked: Status['operator']['asked']; fill: (room: number) => void }> {
  const destinations = await destinationsOf(facts.projects)
  const works = oldestFirst(facts)
  const linkedTo = linkerOf(works)
  const kept = tasks.lists()
  let names = facts.projects.map(({ name }) => name)
  let unknown: string | undefined
  try {
    names = projectNames(home, facts.projects)
  } catch (error) {
    unknown = line(message(error))
  }
  // A list stays when the directory of its Project is gone.
  const lists = [...new Set([...names, ...kept.keys()])].map((project) => {
    const repository = repositoryOf(destinations, project)
    return { project, repository, items: (kept.get(project) ?? []).map((item) => ({ item, linked: linkedTo(item, project, repository) })) }
  })
  const linked = lists.flatMap(({ items }) => items.map((item) => item.linked))
  const [host, { contains, serves }] = await Promise.all([
    gitHostOf(destinations, wantedOf(linked.flatMap(neededOf)), true, new Set(linked.flatMap(({ asked }) => asked.map(({ repository }) => repository)))),
    releaseOf(
      root,
      lists.flatMap(({ items }) => items),
    ),
  ])
  const states = new Map(lists.flatMap(({ repository, items }) => [...statesOf(items, { repository, lookup: host.lookup, serves })]))
  /** The open questions of all items, also of those that are not shown. */
  const questions = lists
    .flatMap(({ project, items }) =>
      items.flatMap(({ item, linked }) => (states.get(item)!.asks && item.asked ? [{ project, item, linked, asked: item.asked }] : [])),
    )
    .sort((a, b) => a.asked.askedAt.localeCompare(b.asked.askedAt))
  const asked = cut(questions, MOST.asked)
  // The Projects that have an item first.
  const shown = cut(
    lists.toSorted((a, b) => Number(a.items.length === 0) - Number(b.items.length === 0)),
    MOST.lists,
  )
  const queues: Queue[] = []
  const items = shown.items.map(({ project, items }): Status['todo']['items'][number] => {
    const stated = items.map(({ item }) => ({ item, stated: states.get(item)! }))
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

  const linkedWorks = new Set(linked.flatMap(({ works }) => works))
  const linkedPulls = new Set(linked.flatMap(({ pulls }) => pulls.map(nameOf)))
  const topical = ({ events: [first] }: Work) => first?.type === 'admitted' && first.topic !== undefined
  const ofNoItem = works.filter((work) => !scheduled(work) && !topical(work) && !linkedWorks.has(work))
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
    asked: {
      ...asked,
      items: asked.items.map(({ project, item, linked, asked: one }) => ({
        project,
        item: item.id,
        title: line(item.title, TITLE),
        ...questionOf(one, linked, toldFor(destinations, project, host.lookup, PULL_REASON), { most: ASKED, detail: Math.floor(DETAILS / asked.items.length) }),
      })),
    },
    pullRequests: withAnswers(host.pullRequests, home, now),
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
          ...cut(host.open.filter((pull) => !linkedPulls.has(nameOf(pull))).map(nameOf), MOST.unlistedPullRequests),
          ...(host.more ? { atLeast: true as const } : {}),
        },
        ...(host.unread.length === 0 ? {} : { unknown: line(`the open pull requests of ${host.unread.join(', ')} were not read`) }),
      },
    },
  }
}

/** Refuse a Project that `project.list` does not give and that never had an item. */
export function requireProject(home: string, { projects }: Facts, tasks: Pick<Tasks, 'knows'>, project: string): void {
  if (tasks.knows(project) || projects.some(({ name }) => name === project) || projectNames(home, projects).includes(project)) return
  throw new ApiError('not_found', `project: this Host knows no Project ${project}`)
}

/**
 * One page of the work list of a Project, in the order of the list, with what is behind each state. The git host is
 * asked only for the pull requests of the page and of the items that it waits for, in every repository they are in.
 */
export async function todoList(
  { home, root, work, tasks }: Pick<Sources, 'home' | 'root' | 'work' | 'tasks'>,
  { project, after, limit, earlier }: Params<'todo.list'>,
): Promise<Result<'todo.list'>> {
  const now = Date.now()
  const facts = work.facts()
  requireProject(home, facts, tasks, project)
  const items = tasks.lists().get(project) ?? []
  const from = after === undefined ? 0 : items.findIndex(({ id }) => id === after) + 1
  if (after !== undefined && from === 0)
    throw new ApiError('not_found', `after: the work list of the Project ${project} has no item ${after}; list it again from the start`)
  const page = items.slice(from, from + limit)

  const destinations = await destinationsOf(facts.projects.filter(({ name }) => name === project))
  const repository = repositoryOf(destinations, project)
  const linkedTo = linkerOf(oldestFirst(facts))
  // The page first, then what it waits for.
  const rows = withAwaited(page, items).map((item) => ({ item, linked: linkedTo(item, project, repository) }))
  const wanted = wantedOf(rows.flatMap((row) => neededOf(row.linked)))
  const [host, { contains, serves }] = await Promise.all([gitHostOf(destinations, wanted, false), releaseOf(root, rows)])

  const states = statesOf(rows, { repository, lookup: host.lookup, serves })
  const stated = rows.slice(0, page.length).map((one) => ({ ...one, stated: states.get(one.item)! }))
  const shown = stated.filter((one) => earlier || !isEarlier(one.stated, now))
  const foundEarlier = stated.filter((one) => one.item.found !== undefined && !shown.includes(one)).length
  const tell = toldFor(destinations, project, host.lookup)
  return {
    project,
    items: shown.map(({ item, linked, stated }) => ({
      ...rowOf(item, stated, contains),
      // Whole, unlike in `status`: a client gives it back.
      id: item.id,
      ...(stated.byHand === undefined ? {} : { byHand: stated.byHand }),
      ...(item.found === undefined ? {} : { found: item.found }),
      ...(item.goal === undefined ? {} : { goal: withoutEmails(item.goal) }),
      ...(stated.doneAt === undefined ? {} : { doneAt: stated.doneAt }),
      works: linked.works.toReversed().map((one) => {
        const { id, workflow, status, repairs, reviews } = one.view
        const [pull] = pullOf(one)
        return {
          id,
          workflow: workflow.id,
          status: runs(one) ? ('running' as const) : status,
          ...(repairs === undefined ? {} : { repairs }),
          ...(reviews === undefined ? {} : { reviews: reviews.work }),
          ...(pull === undefined ? {} : { pull: tell.numbered(pull) }),
        }
      }),
      pulls: linked.pulls.map(tell.told),
      ...(stated.asks && item.asked ? { asked: questionOf(item.asked, linked, tell, { most: Infinity, detail: Infinity }) } : {}),
      ...(item.answered === undefined ? {} : { answered: answeredOf(item.answered) }),
    })),
    ...(from + limit < items.length ? { next: page.at(-1)!.id } : {}),
    doneEarlier: stated.length - shown.length,
    ...(foundEarlier === 0 ? {} : { foundEarlier }),
  }
}

const FENCE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}(?=[^`]*$)|~{3,})/
/** The lines that stand in no fenced block, nor are `hidden`, which is asked of each line outside a block: one that is begins none. */
export function unfenced(lines: readonly string[], hidden: (line: string) => boolean = () => false): number[] {
  let fence: string | undefined
  return lines.flatMap((one, n) => {
    if (fence !== undefined) {
      // As long as the opening one or longer, of the same mark, and nothing after it.
      if (/^\s*(`+|~+)\s*$/.exec(one)?.[1]!.startsWith(fence)) fence = undefined
      return []
    }
    if (hidden(one)) return []
    fence = FENCE.exec(one)?.[1]
    return fence === undefined ? [n] : []
  })
}
/** The lines that are headings of the first two levels: a line in a fenced block, such as a comment in a script, is none. */
export const headingsOf = (lines: readonly string[], shown = unfenced(lines)) => shown.filter((n) => /^##? /.test(lines[n]!))

const HEALTH_CHECK = 'health-check.json'
/** The most KiB of that file: it holds one time. */
const HEALTH_CHECK_KIB = 4
const healthCheckFile = z.object({ at: z.iso.datetime({ offset: true }) })

/** The text of a file that a program outside the Host leaves in its home, or why it cannot be used; nothing without the file. */
function leftIn(home: string, name: string, kib: number): { text: string } | { why: string } | undefined {
  try {
    // Not blocking: opening a named pipe would wait for a writer. A link is refused: one that leads nowhere would read as no file.
    const file = openSync(join(home, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = fstatSync(file)
      if (!stat.isFile()) return { why: 'is not a file' }
      if (stat.size > kib * 1024) return { why: `is over ${kib} KiB` }
      return { text: readFileSync(file, 'utf8') }
    } finally {
      closeSync(file)
    }
  } catch (error) {
    return codeOf(error) === 'ENOENT' ? undefined : { why: `could not be read (${codeOf(error)})` }
  }
}

/** When the health check, a program outside the Host, last ended a run, from the file it leaves; nothing without the file. */
function healthCheckOf(home: string): Pick<Status['host'], 'healthCheck'> {
  const unknown = (why: string) => ({ healthCheck: { unknown: `when the health check last ran is not known: ${HEALTH_CHECK} ${why}` } })
  const left = leftIn(home, HEALTH_CHECK, HEALTH_CHECK_KIB)
  if (left === undefined) return {}
  if ('why' in left) return unknown(left.why)
  try {
    return { healthCheck: { at: new Date(healthCheckFile.parse(JSON.parse(left.text)).at).toISOString() } }
  } catch {
    return unknown('holds no time with its zone as "at"')
  }
}

type Merge = NonNullable<NonNullable<Status['pullRequests']['items'][number]['open']>['items'][number]['merge']>
/** What the merge program, which runs outside the Host, said in its last run of a pull request at this head, from the file it leaves. */
function answersOf(home: string, now: number): (repository: string, number: number, head: string) => Merge {
  const unusable = (why: string) => () => ({ unknown: `what the merge program answered is not known: ${MERGE_ANSWERS} ${why}` })
  const left = leftIn(home, MERGE_ANSWERS, MERGE_ANSWERS_KIB)
  if (left === undefined) return () => ({ unknown: 'no run of the merge program is recorded' })
  if ('why' in left) return unusable(left.why)
  let run: ReturnType<typeof mergeAnswers.parse>
  try {
    run = mergeAnswers.parse(JSON.parse(left.text))
  } catch {
    return unusable('does not hold the answers of a run')
  }
  const last = (rest: string) => ({ unknown: `the last run of the merge program, which ended at ${run.at}, ${rest}` })
  // A time ahead is that of a clock that was set back since.
  if (Math.abs(now - Date.parse(run.at)) > MERGE_MS) return () => last('is not of the last hour')
  return (repository, number, head) => {
    // Not named: a client may not know of that repository.
    if (repository.toLowerCase() !== run.repository.toLowerCase()) return last('was of another repository')
    const one = run.answers.find((answer) => answer.number === number)
    if (one === undefined) return last('left no answer for it')
    if (one.head !== head) return last(`answered for another head, ${one.head}`)
    return { answer: one.answer, why: line(one.why, WHY), head, at: run.at }
  }
}
/** The open pull requests, each with that answer in the place of its head. */
function withAnswers({ items, omitted }: Awaited<ReturnType<typeof gitHostOf>>['pullRequests'], home: string, now: number): Status['pullRequests'] {
  const answerTo = answersOf(home, now)
  return {
    omitted,
    items: items.map((one) =>
      'unknown' in one
        ? one
        : {
            ...one,
            open: { ...one.open, items: one.open.items.map(({ head, ...pull }) => ({ ...pull, merge: answerTo(one.repository, pull.number, head) })) },
          },
    ),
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
  const [shown, ended, { pullRequests, todo, asked, fill }] = await Promise.all([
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
      ...healthCheckOf(home),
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
      asked,
    },
    todo,
  }
  // A list that gets an item takes 10 bytes more than its items, and the answer stays under BYTES, not at it.
  fill(BYTES - 1 - Buffer.byteLength(JSON.stringify(answer, null, 2)) - 10 * MOST.lists)
  return answer
}
