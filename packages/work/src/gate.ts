/**
 * The Item gate: the one place that answers "may this Item get a Task, a Claim or a Work?" (ADR-0012: an Item's
 * state is derived from STATUS.md and the Works, never stored; the Host never picks an Item). It reads STATUS.md
 * (git, behind `readStatus`, which a test replaces), derives Ready, Blocked, busy and claimed, owns the Claim
 * table, and words every refusal. Reading is async and happens before the commit lane; deciding is synchronous
 * and runs in the lane, so "busy" cannot race.
 */
import { realpathSync } from 'node:fs'
import { WorkError } from './errors.ts'
import { git } from '@system/git'
import { fetchOrigin, snapshot } from './git.ts'
import { repositoryConfig } from './repository.ts'
import { parseStatus, type ParsedStatus } from './status-parse.ts'
import type { Caller, Claim, WorkRecord } from './record.ts'
import { activeWork, blockedText, itemBlockedBy, itemNote, itemOf, mergeCommitOf, whoHas, type ItemRef } from './status.ts'

/** The claims on Items: one key per Item of a repository (see `claimKey`). */
export interface ClaimTable {
  get(key: string): Claim | undefined
  put(key: string, value: Claim): Promise<void>
  delete(key: string): Promise<boolean>
  keys(): IterableIterator<string>
}

interface StatusFile extends ParsedStatus {
  /** True when the tip has no STATUS.md at all (then `items` is empty and `problems` says so). */
  missing?: true
  /** The repository's top level, as a Work's Task records it. */
  repository: string
  /** The tip it was read at. */
  commit: string
  /** The ref it was read from: `<remote>/<integration branch>` (`origin/dev` by default) when the repository has it, else the local branch. */
  ref: string
  /** One line saying which ref was read, whether `origin dev` was fetched for it and, if git can tell, how old the ref is. */
  note: string
}

/** When the remote-tracking ref was last updated (its newest reflog entry), if git has that. */
async function refAge(repository: string, ref: string): Promise<string | undefined> {
  try {
    const at = (await git(repository, ['log', '-g', '-1', '--format=%cI', `refs/remotes/${ref}`])).trim()
    const ms = Date.now() - Date.parse(at)
    if (!at || Number.isNaN(ms)) return undefined
    const hours = Math.max(0, Math.floor(ms / 3_600_000))
    return `updated ${hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} days`} ago, ${at}`
  } catch { return undefined }
}

/** `status` fetches `origin dev` when the last fetch of the repository (by this process) is older than this. */
const STATUS_FETCH_MAX_AGE_MS = 3 * 60_000
const lastFetch = new Map<string, number>()

interface ReadStatusOptions {
  /** Fetch again when the last fetch is older than this (default `STATUS_FETCH_MAX_AGE_MS`); 0 always fetches. */
  fetchAfterMs?: number
}

/**
 * `STATUS.md` at the tip of the remote's integration branch (`origin/dev` by default, `.system/repository.yaml`) when the repository that contains
 * `path` has that remote-tracking ref, else of the local branch; read from git
 * and never from the working tree. Before reading it fetches `origin dev`
 * unless that was done within `fetchAfterMs`; a failed fetch is no refusal: the
 * ref it has is read and the note says the fetch failed and how old the ref is.
 */
export async function readStatus(path: string, options: ReadStatusOptions = {}): Promise<StatusFile> {
  const top = realpathSync((await git(path, ['rev-parse', '--show-toplevel'])).trim())
  const { integrationBranch, remote: origin, batchPrefix } = await repositoryConfig(top)
  const was = lastFetch.get(top)
  const maxAge = options.fetchAfterMs ?? STATUS_FETCH_MAX_AGE_MS
  let fetched = was !== undefined && Date.now() - was < maxAge ? `fetched ${Math.round((Date.now() - was) / 1000)} s ago` : undefined
  let failed: string | undefined
  if (!fetched) {
    const result = await fetchOrigin(top, integrationBranch)
    if (result.state === 'fetched') { lastFetch.set(top, Date.now()); fetched = 'fetched just now' } else if (result.state === 'failed') failed = result.error
  }
  const remote = await git(top, ['rev-parse', '--verify', '--quiet', `refs/remotes/${origin}/${integrationBranch}^{commit}`]).then(() => true, () => false)
  const ref = remote ? `${origin}/${integrationBranch}` : integrationBranch
  const { repository, commit } = await snapshot(top, remote ? `refs/remotes/${ref}` : integrationBranch)
  const age = remote && !fetched ? await refAge(repository, ref) : undefined
  const how = fetched ?? (failed ? `fetch failed (${failed}), not fetched: ${age ?? 'age unknown'}` : `not fetched: ${age ?? 'age unknown'}`)
  const note = `read ${ref} (${commit.slice(0, 12)})${remote ? `, ${how}` : `, no ${origin}/${integrationBranch} here`}`
  let text: string | undefined
  try {
    text = await git(repository, ['show', `${commit}:STATUS.md`])
  } catch { /* none at that commit */ }
  const parsed = text === undefined ? { aim: [], items: [], problems: [`no STATUS.md on ${ref} (${commit.slice(0, 12)}) in ${repository}`] } : parseStatus(text, { batchPrefix })
  return { repository, commit, ref, note, ...(text === undefined ? { missing: true as const } : {}), ...parsed }
}

/** The `who` a Pass claims as: `scheduled/<schedule name>`. */
const SCHEDULED_WHO = /^scheduled\/[A-Za-z0-9._-]+$/

const claimKey = (repository: string, item: string): string => `${repository}\n${item}`

/** A claim table in memory, for a gate built without one. */
function memoryClaims(): ClaimTable {
  const rows = new Map<string, Claim>()
  return { get: (key) => rows.get(key), put: async (key, value) => { rows.set(key, value) }, delete: async (key) => rows.delete(key), keys: () => rows.keys() }
}

/** A STATUS.md read for an Item's repository: the file, or why there is none (never thrown, so the decision can word it). */
interface Reading { repository?: string; status?: StatusFile; error?: unknown; released?: (mergeCommit: string) => boolean | undefined }

/** What deciding an Item for a Work gives the controller: the note for its Task, and what to do once the Work's record is written. */
export interface Decision {
  note: string
  /** A Work for the Item takes over a session's Claim on it. */
  taken(): Promise<void>
}

/** The decision for one Item, made in the commit lane from a STATUS.md read before it; throws a `WorkError` to refuse. */
export type Decide = (item: ItemRef) => Decision

export interface GateOptions {
  /** The Works, as they are now. */
  records: () => WorkRecord[]
  claims?: ClaimTable
  /** Reads a repository's STATUS.md; default `readStatus` (git). */
  readStatus?: (path: string) => Promise<StatusFile>
  /** The commit of a stored change, for the note's earlier Works. */
  commitOf?: (id: string) => string | undefined
  /** Whether `commit` is in the running release of `repository`: false when not, undefined when unknown. */
  releaseHolds?: (repository: string, commit: string) => Promise<boolean | undefined>
}

const unreadable = (repository: string, error: unknown): string =>
  `STATUS.md of ${repository} could not be read: ${(error as Error).message.replace(/\s+/g, ' ').trim()}; to go on without it, give force`
const noLine = (item: string, status: Pick<StatusFile, 'ref' | 'repository'>): string =>
  `Item ${item} has no line in STATUS.md on ${status.ref} of ${status.repository}; to go on without it, give force`

export class ItemGate {
  private readonly claimed: ClaimTable
  private readonly read: (path: string) => Promise<StatusFile>
  private readonly options: GateOptions

  constructor(options: GateOptions) {
    this.options = options
    this.claimed = options.claims ?? memoryClaims()
    this.read = options.readStatus ?? readStatus
  }

  private async releaseMap(status: StatusFile, item?: string): Promise<((mergeCommit: string) => boolean | undefined) | undefined> {
    if (!this.options.releaseHolds) return undefined
    const target = item ? status.items.find((i) => i.id === item) : undefined
    const needed = target?.released ?? []
    if (!needed.length) return undefined
    const wanted = new Set(needed)
    const commits = new Set(
      this.options.records()
        .filter((r) => { const ref = itemOf(r); return ref && ref.repository === status.repository && wanted.has(ref.id) })
        .flatMap((r) => mergeCommitOf(r) ?? []),
    )
    if (!commits.size) return undefined
    const held = new Map<string, boolean | undefined>()
    for (const commit of commits) held.set(commit, await this.options.releaseHolds(status.repository, commit).catch(() => undefined))
    return (commit) => held.get(commit)
  }

  private async reading(repository: string, item?: string): Promise<Reading> {
    try {
      const status = await this.read(repository)
      const released = await this.releaseMap(status, item)
      return { repository, status, released }
    } catch (error) { return { repository, error } }
  }

  /** The line check for an Item of a repository: STATUS.md readable, a line for the Item, not Blocked. */
  private refuse(item: string, reading: Reading, blockedEnd: string): void {
    if (!reading.status) throw new WorkError(unreadable(reading.repository!, reading.error))
    const { status } = reading
    if (!status.items.some((i) => i.id === item)) throw new WorkError(noLine(item, status))
    const why = itemBlockedBy(status, status.repository, this.options.records(), item, reading.released)
    if (why) throw new WorkError(`Item ${item} is ${blockedText(why)}; ${blockedEnd}`)
  }

  private busy(item: ItemRef): WorkRecord | undefined {
    return activeWork(this.options.records(), item)
  }

  /**
   * Before the lane: read the STATUS.md for an Item a Work is to be admitted for (async, git). Returns the decision to
   * run in the lane, or undefined when the Task names no Item.
   */
  async deciding(item: ItemRef | undefined, force?: boolean): Promise<Decide | undefined> {
    if (!item) return undefined
    const reading: Reading = item.repository ? await this.reading(item.repository, item.id) : {}
    return (named) => {
      if (!force) {
        const busy = this.busy(named)
        if (busy) throw new WorkError(`Item ${named.id} already has Work ${busy.id} (${busy.state.status}, ${whoHas(busy).account ?? 'no Worker yet'}); to run another on purpose, give force (--force)`)
        if (named.repository) this.refuse(named.id, reading, 'to run it on purpose, give force (--force)')
      }
      return {
        note: itemNote(named, this.options.records(), this.options.commitOf, reading.status, reading.released),
        taken: async () => { if (named.repository) await this.claimed.delete(claimKey(named.repository, named.id)) },
      }
    }
  }

  /** `task.new`: refuse an Item of a repository that is Blocked, has no line or has no readable STATUS.md, unless `force`. */
  async checkTask(item: string | undefined, repository: string | undefined, force?: boolean): Promise<void> {
    if (!item || !repository || force) return
    this.refuse(item, await this.reading(repository, item), 'to store its Task on purpose, give force')
  }

  /** Before the lane, for `item.claim`: the repository as STATUS.md names it; refused without a line unless `force`. */
  async claimTarget(repository: string, item: string, force?: boolean): Promise<string> {
    const reading = await this.reading(repository)
    if (force) return reading.status?.repository ?? repository
    if (!reading.status) throw new WorkError(unreadable(repository, reading.error))
    if (!reading.status.items.some((i) => i.id === item)) throw new WorkError(noLine(item, reading.status))
    return reading.status.repository
  }

  /** The claims on Items, by session. */
  claims(): Claim[] {
    return [...this.claimed.keys()].map((key) => this.claimed.get(key)!)
  }

  /**
   * Claim an Item for `caller` before submitting a Work for it. Refused while a Work for the Item is running or held,
   * and while another caller holds the claim unless `force`. Call it in the commit lane.
   */
  async claim(repository: string, item: string, caller: Caller, force = false, who?: string): Promise<Claim> {
    if (who !== undefined && !SCHEDULED_WHO.test(who)) throw new WorkError(`who must be scheduled/<name>, not ${who}`)
    const holder = who ?? caller.operatorId
    const busy = this.busy({ id: item, repository })
    if (busy) throw new WorkError(`Item ${item} already has Work ${busy.id} (${busy.state.status}, ${whoHas(busy).account ?? 'no Worker yet'})`)
    const held = this.claimed.get(claimKey(repository, item))
    if (held && held.who !== holder && !force) throw new WorkError(`Item ${item} is claimed by ${held.who} since ${held.at}; to take it over on purpose, give force (--force)`)
    const claim: Claim = { repository, item, who: holder, at: new Date().toISOString() }
    await this.claimed.put(claimKey(repository, item), claim)
    return claim
  }
}
