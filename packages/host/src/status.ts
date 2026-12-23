/**
 * The answer of `status`: how this System is doing, computed when asked from what the rows hold, the notes in the Host
 * home and one question to the git host for each repository. It stores nothing and asks no Account.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Result } from '@system/api'
import { countingWindows, destinationRepository, failureClass, openPullRequests, type Facts, type WorkService } from '@system/work'
import type { Readiness } from './index.ts'
import { inRelease } from './release.ts'

type Status = Result<'status'>
type Work = Facts['works'][number]

export interface Sources {
  /** The Host home, and the directory the Host's code runs from. */
  home: string
  root: string
  readiness: Readiness
  settings: NonNullable<Result<'host.status'>['settings']>
  schedules: Result<'host.status'>['schedules']
  work: Pick<WorkService, 'facts' | 'show' | 'workers' | 'capacity'>
}

/** The most items of each list. */
const MOST = { names: 10, running: 20, failures: 10, works: 3, latest: 10, accounts: 30, schedules: 10, repositories: 5, pullRequests: 15, notes: 8 }
/** The most characters of each text. */
const TITLE = 120
const REASON = 240
const NOTE = 1500

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const cut = <T>(list: readonly T[], most: number) => ({ items: list.slice(0, most), omitted: Math.max(0, list.length - most) })
/** A Worker, a provider or a person wrote these texts, so an email in one is taken out. */
const withoutEmails = (text: string) => text.replace(/[^\s@<>()"'`,;:]{1,64}@[^\s@<>()"'`,;:]{1,255}\.[A-Za-z]{2,}/g, '[email]')
/** A text on one line, within `most` characters. */
const line = (text: string, most = REASON) => {
  const letters = [...withoutEmails(text).replace(/\s+/g, ' ').trim()]
  return letters.length <= most ? letters.join('') : `${letters.slice(0, most - 1).join('')}…`
}

const endOf = ({ events }: Work) => events.findLast((event) => event.type === 'terminal')?.at
const scheduled = ({ events }: Work) => events[0]?.type === 'admitted' && events[0].key.startsWith('schedule/')

async function describe({ view, title }: Work) {
  const text = await title()
  return { id: view.id, ...(text === undefined ? {} : { title: line(text, TITLE) }), workflow: view.workflow.id, ...(view.project === undefined ? {} : { project: view.project }) }
}

/** Why a Work failed, with what differs between two Works that failed for one reason taken out. */
const sameReason = (reason: string) =>
  reason
    .replace(/\bw-[0-9a-f]{16}\b/g, '<work>')
    .replace(/\b(?:[0-9a-f]{40}|[0-9a-f]{12})\b/g, '<commit>')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<time>')

async function endedOf(works: readonly Work[], since: number): Promise<Status['ended']> {
  const ended = works
    .flatMap((work) => {
      const endedAt = endOf(work)
      const { status } = work.view
      return endedAt === undefined || status === 'running' || Date.parse(endedAt) < since ? [] : [{ work, endedAt, status }]
    })
    .sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt))
  const submitted = ended.filter(({ work }) => !scheduled(work))
  const counted = (list: typeof ended) => {
    const failed = list.filter(({ status }) => status === 'failed').length
    return { succeeded: list.length - failed, failed }
  }
  const groups = new Map<string, { class: ReturnType<typeof failureClass>; reason: string; ids: string[] }>()
  for (const { work: { view }, status } of ended) {
    if (status !== 'failed') continue
    const kind = failureClass(view)
    const reason = sameReason(view.reason ?? 'no reason was recorded')
    const group = groups.get(`${kind} ${reason}`)
    if (group) group.ids.push(view.id)
    else groups.set(`${kind} ${reason}`, { class: kind, reason, ids: [view.id] })
  }
  const latest = cut(submitted, MOST.latest)
  return {
    since: new Date(since).toISOString(),
    submitted: counted(submitted),
    schedules: counted(ended.filter(({ work }) => scheduled(work))),
    failures: cut([...groups.values()].sort((a, b) => b.ids.length - a.ids.length).map((group) => ({ class: group.class, reason: line(group.reason), count: group.ids.length, works: cut(group.ids, MOST.works) })), MOST.failures),
    latest: {
      ...latest,
      items: await Promise.all(latest.items.map(async ({ work, endedAt, status }) => ({
        ...(await describe(work)), status, endedAt,
        ...(work.view.publication?.url === undefined ? {} : { pullRequest: work.view.publication.url }),
        ...(work.view.result === undefined ? {} : { result: work.view.result }),
      }))),
    },
  }
}

/** When each Worker's first signed-out Attempt after its last successful one ended. */
function signedOutSince(works: readonly Work[]): Map<string, string> {
  const succeeded = new Map<string, string>()
  const out: { ref: string; at: string }[] = []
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

function accountsOf(sources: Sources, { works, accounts }: Facts, now: number): Status['accounts']['items'] {
  const since = signedOutSince(works)
  const attention = (one: Status['accounts']['items'][number]) => (one.state === 'signed-out' || one.signedOutSince !== undefined ? 0 : one.state === 'over' || one.state === 'resting' ? 1 : 2)
  return sources.work.workers()
    .filter(({ ref }) => accounts.some((account) => account.ref === ref))
    .map(({ ref, state, until, quota }) => ({
      account: ref, state, ...(until === undefined ? {} : { until }), ...(since.has(ref) ? { signedOutSince: since.get(ref)! } : {}),
      used: Object.fromEntries(countingWindows(quota, now).map(({ name, percentUsed }) => [name, percentUsed])),
    }))
    .sort((a, b) => attention(a) - attention(b))
}

async function pullRequestsOf(projects: Facts['projects']): Promise<Status['pullRequests']> {
  const repositories = new Map<string, string | undefined>()
  for (const { name, path, pullRequest } of projects) {
    if (!pullRequest) continue
    try {
      repositories.set(await destinationRepository(path, pullRequest), undefined)
    } catch (error) {
      repositories.set(`the destination of the Project ${name}`, line(message(error)))
    }
  }
  const { items, omitted } = cut([...repositories], MOST.repositories)
  return {
    omitted,
    items: await Promise.all(items.map(async ([repository, unknown]) => {
      if (unknown !== undefined) return { repository, unknown }
      try {
        return { repository, open: cut((await openPullRequests(repository)).map((one) => ({ ...one, title: line(one.title, TITLE) })), MOST.pullRequests) }
      } catch (error) {
        return { repository, unknown: line(message(error)) }
      }
    })),
  }
}

/** What the notes of a Project say was asked of the operator: `docs/operations/coordinator-notes.md` gives the heading its place. */
function askedOf(home: string, project: string): Status['operator']['asked']['items'][number] {
  const file = join(home, 'projects', project, 'HANDOFF.md')
  try {
    const changedAt = statSync(file).mtime.toISOString()
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    const heading = lines.findIndex((one) => /^## Asked of the operator\s*$/.test(one))
    if (heading === -1) return { project, changedAt, unknown: 'the notes do not tell: HANDOFF.md has no heading "## Asked of the operator"' }
    const after = lines.slice(heading + 1)
    const next = after.findIndex((one) => /^##? /.test(one))
    const letters = [...withoutEmails(after.slice(0, next === -1 ? undefined : next).join('\n')).trim()]
    return { project, changedAt, text: letters.slice(0, NOTE).join(''), omitted: Math.max(0, letters.length - NOTE) }
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return { project, unknown: `the notes do not tell: ${code === 'ENOENT' ? 'there is no HANDOFF.md' : `HANDOFF.md could not be read (${code ?? 'unknown error'})`}` }
  }
}

/** The approved Projects, and every other directory of notes: a repository that is not approved has them too. */
function notesOf(home: string, projects: Facts['projects']): Status['operator']['asked']['items'] {
  const directory = join(home, 'projects')
  const kept = existsSync(directory) ? readdirSync(directory).filter((name) => existsSync(join(directory, name, 'HANDOFF.md'))) : []
  return [...new Set([...kept, ...projects.map(({ name }) => name)])].map((name) => askedOf(home, name))
    .sort((a, b) => (a.changedAt ?? '') < (b.changedAt ?? '') ? 1 : -1)
}

export async function status(sources: Sources, hours: number): Promise<Status> {
  const now = Date.now()
  const { work, settings, schedules, home, root } = sources
  const facts = work.facts()
  const { slots, unconfirmed } = work.capacity()
  const running = cut(facts.works.filter(({ view }) => view.status === 'running').sort((a, b) => Date.parse(a.view.admittedAt) - Date.parse(b.view.admittedAt)), MOST.running)
  /** The controller names a busy Account by its login, which is no part of this answer. */
  const waiting = (id: string) => {
    const text = work.show(id)?.waiting
    return text === undefined ? {} : { waiting: line(facts.accounts.reduce((said, { ref, login }) => said.replaceAll(`${login} runs `, `${ref} runs `), text)) }
  }
  const accounts = accountsOf(sources, facts, now)
  const [runs, ended, pullRequests] = await Promise.all([
    Promise.all(running.items.map(async (one) => ({ ...(await describe(one)), admittedAt: one.view.admittedAt, ...waiting(one.view.id) }))),
    endedOf(facts.works, now - hours * 3_600_000),
    pullRequestsOf(facts.projects),
  ])
  const reason = settings.reason === undefined ? undefined : line(settings.reason)
  return {
    at: new Date(now).toISOString(),
    host: {
      ready: sources.readiness.ready,
      release: inRelease(realpathSync(home), root) ? basename(root) : root,
      slots,
      unconfirmed: cut(unconfirmed, MOST.names),
      notMounted: cut(sources.readiness.rows.filter((row) => row.state === 'not mounted').map((row) => row.id), MOST.names),
      settings: { pendingRestart: cut(settings.pendingRestart, MOST.names), ...(reason === undefined ? {} : { reason }) },
    },
    running: { items: runs, omitted: running.omitted },
    ended,
    accounts: cut(accounts, MOST.accounts),
    schedules: {
      total: schedules.length,
      troubled: cut(schedules.filter((one) => one.reason !== undefined || one.trouble?.length).map((one) => ({
        name: one.name, ...(one.nextAt === undefined ? {} : { nextAt: one.nextAt }), ...(one.reason === undefined ? {} : { reason: line(one.reason) }),
        // At most one of each of the three kinds.
        trouble: (one.trouble ?? []).map(({ message }) => line(message)),
      })), MOST.schedules),
    },
    pullRequests,
    operator: {
      signedOut: cut(accounts.filter((one) => one.state === 'signed-out' || one.signedOutSince !== undefined).map((one) => ({ account: one.account, ...(one.signedOutSince === undefined ? {} : { since: one.signedOutSince }) })), MOST.accounts),
      ...(reason === undefined ? {} : { settings: reason }),
      asked: cut(notesOf(home, facts.projects), MOST.notes),
    },
  }
}
