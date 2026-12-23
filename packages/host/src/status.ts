/**
 * The answer of `status`: how this System is doing, computed when asked from what the rows hold, the notes in the Host
 * home and one question to the git host for each repository. It stores nothing and asks no Account.
 */
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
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
  sandbox: Status['host']['sandbox']
  settings: NonNullable<Result<'host.status'>['settings']>
  schedules: Result<'host.status'>['schedules']
  work: Pick<WorkService, 'facts' | 'show' | 'workers' | 'capacity'>
}

/** The most items of each list; `pullRequests` for one repository. */
const MOST = { names: 10, running: 12, failures: 10, works: 3, latest: 10, accounts: 15, schedules: 10, repositories: 5, pullRequests: 15, notes: 8 }
/** The most pull requests of all repositories together, which share them equally. */
const PULL_REQUESTS = 15
/** The most bytes of each text (a reason in `latest` has those of a title: its group in `failures` has the longer one), and of what all notes say together, which the Projects shown share equally. */
const TITLE = 120
const REASON = 200
const NOTE = 1500
const NOTES = 4500

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'
const cut = <T>(list: readonly T[], most: number) => ({ items: list.slice(0, most), omitted: Math.max(0, list.length - most) })
/** A Worker, a provider or a person wrote these texts, so an email in one is taken out. */
const withoutEmails = (text: string) => text.replace(/[^\s@<>()"'`,;:]{1,64}@[^\s@<>()"'`,;:]{1,255}\.[A-Za-z]{2,}/g, '[email]')
/** The first characters of a text that take at most `most` bytes: a Vietnamese letter takes up to three. */
const within = (text: string, most: number) => {
  const bytes = Buffer.from(text)
  if (bytes.length <= most) return text
  let end = most
  while ((bytes[end]! & 0xc0) === 0x80) end--
  return bytes.subarray(0, end).toString()
}
/** A text on one line, within `most` bytes. */
const line = (text: string, most = REASON) => {
  const whole = withoutEmails(text).replace(/\s+/g, ' ').trim()
  return Buffer.byteLength(whole) <= most ? whole : `${within(whole, most - Buffer.byteLength('…'))}…`
}

const endOf = ({ events }: Work) => events.findLast((event) => event.type === 'terminal')?.at
const scheduled = ({ events }: Work) => events[0]?.type === 'admitted' && events[0].key.startsWith('schedule/')

async function describe({ view, title }: Work) {
  const text = await title()
  return { id: view.id, ...(text === undefined ? {} : { title: line(text, TITLE) }), workflow: view.workflow.id, ...(view.project === undefined ? {} : { project: view.project }) }
}

/** Why a Work failed, with what differs between two Works that failed for one reason taken out. */
const sameReason = (reason: string) =>
  // Before a number in one is taken out, which would hide it from the pattern.
  withoutEmails(reason)
    .replace(/\bw-[0-9a-f]{16}\b/g, '<work>')
    .replace(/\b(?:[0-9a-f]{40}|[0-9a-f]{12})\b/g, '<commit>')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<time>')

/** What may differ between two failures of one group: the Workers listed after "no Worker is left for ...:", and each number. */
const VARIES = /(?<=no Worker is left for [^:]*: )(?<workers>.+?)(?=; the pool |$)|\d+(?:[.,]\d+)*/gs
const variantsOf = (reason: string) => [...reason.matchAll(VARIES)].map(({ 0: text, groups }) => ({ text, name: groups?.workers === undefined ? '<number>' : '<Workers>' }))

/** The Works that ended since then. One that succeeded and whose last publication attempt failed is not published, and counts from that attempt. */
async function endedOf(works: readonly Work[], since: number): Promise<Status['ended']> {
  const ended = works
    .flatMap((work) => {
      const endedAt = endOf(work)
      const { status, publication, reason } = work.view
      if (endedAt === undefined || status === 'running' || work.publishing) return []
      const last = publication?.attempts.at(-1)
      return [status === 'succeeded' && last?.outcome === 'failed'
        ? { work, endedAt, at: last.at, status: 'not-published' as const, reason: last.reason }
        : { work, endedAt, at: endedAt, status, reason }]
    })
    .filter(({ at }) => Date.parse(at) >= since)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const submitted = ended.filter(({ work }) => !scheduled(work))
  const counted = (list: typeof ended) => {
    const of = (one: (typeof ended)[number]['status']) => list.filter(({ status }) => status === one).length
    return { succeeded: of('succeeded'), failed: of('failed'), notPublished: of('not-published') }
  }
  /** `variants` has what each Work of the group says alike, and a name where they differ. */
  const groups = new Map<string, { class: Status['ended']['failures']['items'][number]['class']; reason: string; variants: string[]; ids: string[] }>()
  for (const { work: { view }, status, reason: said } of ended) {
    if (status === 'succeeded') continue
    const kind = status === 'failed' ? failureClass(view) : status
    const reason = sameReason(said ?? 'no reason was recorded')
    const variants = variantsOf(reason)
    const key = `${kind} ${reason.replace(VARIES, '<>')}`
    const group = groups.get(key)
    if (group) {
      group.ids.push(view.id)
      group.variants = variants.map(({ text, name }, n) => (group.variants[n] === text ? text : name))
    } else groups.set(key, { class: kind, reason, variants: variants.map(({ text }) => text), ids: [view.id] })
  }
  const reasonOf = ({ reason, variants }: { reason: string; variants: string[] }) => {
    let n = 0
    return line(reason.replace(VARIES, () => variants[n++]!))
  }
  const latest = cut(submitted, MOST.latest)
  return {
    since: new Date(since).toISOString(),
    submitted: counted(submitted),
    schedules: counted(ended.filter(({ work }) => scheduled(work))),
    failures: cut([...groups.values()].sort((a, b) => b.ids.length - a.ids.length).map((group) => ({ class: group.class, reason: reasonOf(group), count: group.ids.length, works: cut(group.ids, MOST.works) })), MOST.failures),
    latest: {
      ...latest,
      items: await Promise.all(latest.items.map(async ({ work, endedAt, status, reason }) => ({
        ...(await describe(work)), status, ...(status === 'not-published' ? { reason: line(reason ?? 'no reason was recorded', TITLE) } : {}), endedAt,
        ...(work.view.publication?.url === undefined ? {} : { pullRequest: work.view.publication.url }),
        ...(work.view.result === undefined ? {} : { result: work.view.result }),
      }))),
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
  const attention = (one: Status['accounts']['items'][number]) => (one.state === 'signed-out' || one.signedOutSince !== undefined ? 0 : one.state === 'over' || one.state === 'resting' ? 1 : 2)
  return sources.work.workers()
    .filter(({ ref }) => facts.accounts.some((account) => account.ref === ref))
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
  const most = Math.min(MOST.pullRequests, Math.floor(PULL_REQUESTS / items.length))
  return {
    omitted,
    items: await Promise.all(items.map(async ([repository, unknown]) => {
      if (unknown !== undefined) return { repository, unknown }
      try {
        const { read, more } = await openPullRequests(repository)
        return { repository, open: { ...cut(read.map((one) => ({ ...one, title: line(one.title, TITLE) })), most), ...(more ? { atLeast: true as const } : {}) } }
      } catch (error) {
        return { repository, unknown: line(message(error)) }
      }
    })),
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

/** What the notes of a Project say was asked of the operator: `docs/operations/coordinator-notes.md` gives the heading its place. */
function askedOf(home: string, project: string, most: number): Status['operator']['asked']['items'][number] {
  const file = join(home, 'projects', project, 'HANDOFF.md')
  try {
    const changedAt = statSync(file).mtime.toISOString()
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    const headings = headingsOf(lines)
    const heading = headings.findIndex((n) => /^## Asked of the operator\s*$/.test(lines[n]!))
    if (heading === -1) return { project, changedAt, unknown: 'the notes do not tell: HANDOFF.md has no heading "## Asked of the operator"' }
    const whole = withoutEmails(lines.slice(headings[heading]! + 1, headings[heading + 1]).join('\n')).trim()
    const text = within(whole, most)
    return { project, changedAt, text, omitted: [...whole].length - [...text].length }
  } catch (error) {
    const code = codeOf(error)
    return { project, unknown: `the notes do not tell: ${code === 'ENOENT' ? 'there is no HANDOFF.md' : `HANDOFF.md could not be read (${code})`}` }
  }
}

/** The approved Projects, and every other directory of notes: a repository that is not approved has them too. */
function notesOf(home: string, projects: Facts['projects']): Status['operator']['asked'] {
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
      return lstatSync(join(directory, name, 'HANDOFF.md')) !== undefined
    } catch (error) {
      return !['ENOENT', 'ENOTDIR'].includes(codeOf(error))
    }
  })
  const all = [...new Set([...kept, ...projects.map(({ name }) => name)])]
  const most = Math.min(NOTE, Math.floor(NOTES / Math.min(all.length, MOST.notes)))
  const asked = all.map((name) => askedOf(home, name, most)).sort((a, b) => ((a.changedAt ?? '') < (b.changedAt ?? '') ? 1 : -1))
  return { ...cut(asked, MOST.notes), ...(unknown === undefined ? {} : { unknown }) }
}

export async function status(sources: Sources, hours: number): Promise<Status> {
  const now = Date.now()
  const { work, settings, schedules, home, root } = sources
  const facts = work.facts()
  const { slots, unconfirmed } = work.capacity()
  const running = cut(facts.works.filter(({ view, publishing }) => view.status === 'running' || publishing).sort((a, b) => Date.parse(a.view.admittedAt) - Date.parse(b.view.admittedAt)), MOST.running)
  /** The controller names a busy Account by its login, which is no part of this answer. */
  const waiting = (id: string) => {
    const text = work.show(id)?.waiting
    return text === undefined ? {} : { waiting: line(facts.accounts.reduce((said, { ref, login }) => said.replaceAll(`${login} runs `, `${ref} runs `), text)) }
  }
  const accounts = accountsOf(sources, facts, now)
  const [runs, ended, pullRequests] = await Promise.all([
    Promise.all(running.items.map(async (one) => ({ ...(await describe(one)), admittedAt: one.view.admittedAt, ...(one.publishing ? { waiting: 'the git host: its result is being published' } : waiting(one.view.id)) }))),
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
      sandbox: sources.sandbox,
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
      asked: notesOf(home, facts.projects),
    },
  }
}
