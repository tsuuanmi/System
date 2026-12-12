/**
 * The Item gate: the one place that answers "may this Item get a Task, a Claim or a Work?" (ADR-0012: an Item's
 * state is derived from STATUS.md and the Works, never stored; the Host never picks an Item). It reads STATUS.md
 * (git, behind `readStatus`, which a test replaces), derives Ready, Blocked, busy and claimed, owns the Claim
 * table, and words every refusal. Reading is async and happens before the commit lane; deciding is synchronous
 * and runs in the lane, so "busy" cannot race.
 */
import { parse as parseYaml } from 'yaml'
import { CLOCKS } from './clocks.ts'
import { ItemFinishedError, WorkError } from './errors.ts'
import { git, readAt, resolve, toplevel } from '@system/git'
import { batchPattern } from './branch-names.ts'
import { fetchOrigin, snapshot } from './git.ts'
import { itemSchema, type ItemFile } from './item.ts'
import { repositoryConfig } from './repository.ts'
import { dependencyProblems, type Item, type ParsedStatus } from './status-parse.ts'
import type { Caller, Claim, WorkRecord } from './record.ts'
import { releaseMap } from './release-map.ts'
import { factsOf, type ItemRef } from './facts.ts'
import { activeWork, blockedText, itemBlockedBy, itemNote } from './status.ts'
import type { NewerWork } from './tolerant.ts'

const ITEMS_DIR = '.system/items/'

/** The claims on Items: one key per Item of a repository (see `claimKey`). */
export interface ClaimTable {
  get(key: string): Claim | undefined
  put(key: string, value: Claim): Promise<void>
  delete(key: string): Promise<boolean>
  keys(): IterableIterator<string>
}

export interface StatusFile extends ParsedStatus {
  /** True when the tip has no `.system/items/` (then `items` is empty and `problems` holds the one root problem). */
  missing?: true
  /** Parsed `item@1` files by ID when the tip has `.system/items/`. */
  itemFiles?: ReadonlyMap<string, ItemFile>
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
  } catch {
    return undefined
  }
}

/** `status` fetches `origin dev` when the last fetch of the repository (by this process) is older than `CLOCKS.statusFetchMaxAgeMs`. */
const lastFetch = new Map<string, number>()

interface ReadStatusOptions {
  /** Fetch again when the last fetch is older than this (default `CLOCKS.statusFetchMaxAgeMs`); 0 always fetches. */
  fetchAfterMs?: number
}

async function readItemFiles(repository: string, commit: string, batchPrefix: string): Promise<ParsedStatus & { itemFiles: ReadonlyMap<string, ItemFile> }> {
  const out = await git(repository, ['ls-tree', '-z', `${commit}:.system/items`])
  const names = out
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf('\t')
      const [, type] = entry.slice(0, tab).split(' ')
      return { type, name: entry.slice(tab + 1) }
    })
    .filter((e) => e.type === 'blob' && e.name.endsWith('.yaml'))
    .map((e) => e.name)
    .sort()
  const batch = batchPattern(batchPrefix)
  const items: Item[] = []
  const problems: string[] = []
  const itemFiles = new Map<string, ItemFile>()
  for (const name of names) {
    const path = `.system/items/${name}`
    const text = await readAt(repository, commit, path)
    let raw: unknown
    try {
      raw = parseYaml(text ?? '')
    } catch (error) {
      problems.push(`${path}: ${(error as Error).message}`)
      continue
    }
    const parsed = itemSchema.safeParse(raw)
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => `${i.path.join('.') || 'item'}: ${i.message}`).join('; ')
      problems.push(`${path}: ${why}`)
      continue
    }
    const data = parsed.data
    if (name !== `${data.id}.yaml`) {
      problems.push(`${path}: file name does not match id ${data.id}`)
      continue
    }
    if (itemFiles.has(data.id)) {
      problems.push(`${path}: Item ${data.id} is listed already`)
      continue
    }
    if (data.branch !== undefined && !batch.test(data.branch)) {
      problems.push(`${path}: Item ${data.id} has branch ${data.branch}: expected ${batchPrefix}<name>`)
    }
    itemFiles.set(data.id, data)
    items.push({
      id: data.id,
      title: data.title,
      done: false,
      ...(data.after?.length ? { after: data.after } : {}),
      ...(data.released?.length ? { released: data.released } : {}),
      ...(data.intent ? { intent: data.intent } : {}),
      ...(data.workflow ? { workflow: data.workflow } : {}),
      ...(data.branch ? { branch: data.branch } : {}),
    })
  }
  problems.push(...dependencyProblems(items, (id) => `.system/items/${id}.yaml`))
  return { aim: [], items, problems, itemFiles }
}

/**
 * `.system/items/` at the tip of the remote's integration branch (`origin/dev` by default, `.system/repository.yaml`) when the repository that contains
 * `path` has that remote-tracking ref, else of the local branch; read from git
 * and never from the working tree. Before reading it fetches `origin dev`
 * unless that was done within `fetchAfterMs`; a failed fetch is no refusal: the
 * ref it has is read and the note says the fetch failed and how old the ref is.
 */
export async function readStatus(path: string, options: ReadStatusOptions = {}): Promise<StatusFile> {
  const top = await toplevel(path)
  const { integrationBranch, remote: origin, batchPrefix } = await repositoryConfig(top)
  const was = lastFetch.get(top)
  const maxAge = options.fetchAfterMs ?? CLOCKS.statusFetchMaxAgeMs
  let fetched = was !== undefined && Date.now() - was < maxAge ? `fetched ${Math.round((Date.now() - was) / 1000)} s ago` : undefined
  let failed: string | undefined
  if (!fetched) {
    const result = await fetchOrigin(top, integrationBranch)
    if (result.state === 'fetched') {
      lastFetch.set(top, Date.now())
      fetched = 'fetched just now'
    } else if (result.state === 'failed') failed = result.error
  }
  const remote = (await resolve(top, `refs/remotes/${origin}/${integrationBranch}`)) !== undefined
  const ref = remote ? `${origin}/${integrationBranch}` : integrationBranch
  const { repository, commit } = await snapshot(top, remote ? `refs/remotes/${ref}` : integrationBranch)
  const age = remote && !fetched ? await refAge(repository, ref) : undefined
  const how = fetched ?? (failed ? `fetch failed (${failed}), not fetched: ${age ?? 'age unknown'}` : `not fetched: ${age ?? 'age unknown'}`)
  const note = `read ${ref} (${commit.slice(0, 12)})${remote ? `, ${how}` : `, no ${origin}/${integrationBranch} here`}`
  const itemsDir = await git(repository, ['ls-tree', '-z', commit, '--', '.system/items'])
  const hasItemsDir = itemsDir
    .split('\0')
    .filter(Boolean)
    .some((entry) => entry.slice(0, entry.indexOf('\t')).split(' ')[1] === 'tree')
  if (hasItemsDir) {
    const parsed = await readItemFiles(repository, commit, batchPrefix)
    return { repository, commit, ref, note, ...parsed }
  }
  // STATUS.md is never read: an absent `.system/items/` at the tip is one problem naming the directory and the ref read.
  return {
    repository,
    commit,
    ref,
    note,
    missing: true as const,
    aim: [],
    items: [],
    problems: [`no ${ITEMS_DIR} on ${ref} (${commit.slice(0, 12)}) in ${repository}; commit ${ITEMS_DIR}.gitkeep or create the first Item with item.new`],
  }
}

/** The `who` a Pass claims as: `scheduled/<schedule name>`. */
const SCHEDULED_WHO = /^scheduled\/[A-Za-z0-9._-]+$/

const claimKey = (repository: string, item: string): string => `${repository}\n${item}`

/** A claim table in memory, for a gate built without one. */
function memoryClaims(): ClaimTable {
  const rows = new Map<string, Claim>()
  return {
    get: (key) => rows.get(key),
    put: async (key, value) => {
      rows.set(key, value)
    },
    delete: async (key) => rows.delete(key),
    keys: () => rows.keys(),
  }
}

/** A STATUS.md read for an Item's repository: the file, or why there is none (never thrown, so the decision can word it). */
interface Reading {
  repository?: string
  status?: StatusFile
  error?: unknown
  released?: (mergeCommit: string) => boolean | undefined
}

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
  /** The Works a newer release wrote (i-49): an Item one names is busy, whatever its record says. */
  newer?: () => NewerWork[]
  claims?: ClaimTable
  /** Reads a repository's STATUS.md; default `readStatus` (git). */
  readStatus?: (path: string) => Promise<StatusFile>
  /** The commit of a stored change, for the note's earlier Works. */
  commitOf?: (id: string) => string | undefined
  /** Whether `commit` is in the running release of `repository`: false when not, undefined when unknown. */
  releaseHolds?: (repository: string, commit: string) => Promise<boolean | undefined>
}

const unreadable = (repository: string, error: unknown): string =>
  `Items of ${repository} could not be read: ${(error as Error).message.replace(/\s+/g, ' ').trim()}; to go on without it, give force`
const noLine = (item: string, status: Pick<StatusFile, 'ref' | 'repository'>): string =>
  `Item ${item} has no file ${ITEMS_DIR}${item}.yaml on ${status.ref} of ${status.repository}; to go on without it, give force`
/** An absent Item directory is one root problem, not a second no-file refusal per Item. */
const rootProblem = (status: StatusFile): string => `${status.problems[0]}; to go on without it, give force`

export class ItemGate {
  private readonly claimed: ClaimTable
  private readonly read: (path: string) => Promise<StatusFile>
  private readonly options: GateOptions

  constructor(options: GateOptions) {
    this.options = options
    this.claimed = options.claims ?? memoryClaims()
    this.read = options.readStatus ?? readStatus
  }

  private async reading(repository: string, item?: string): Promise<Reading> {
    try {
      const status = await this.read(repository)
      const released = await releaseMap(status, this.options.records(), this.options.releaseHolds, { of: item ? [item] : [] })
      return { repository, status, released }
    } catch (error) {
      return { repository, error }
    }
  }

  /** The line check for an Item of a repository: STATUS.md readable, a line for the Item, not Blocked. */
  private refuse(item: string, reading: Reading, blockedEnd: string): void {
    if (!reading.status) throw new WorkError(unreadable(reading.repository!, reading.error))
    const { status } = reading
    if (status.missing) throw new WorkError(rootProblem(status))
    if (!status.items.some((i) => i.id === item)) throw new WorkError(noLine(item, status))
    const why = itemBlockedBy(status, status.repository, this.options.records(), item, reading.released)
    if (why) throw new WorkError(`Item ${item} is ${blockedText(why)}; ${blockedEnd}`)
  }

  /** A Work a newer release wrote that names `item` (read leniently from its `admitted` event): the Item is doing, never free. */
  private frozenFor(item: ItemRef): NewerWork | undefined {
    return this.options.newer?.().find((w) => w.item?.id === item.id && w.item.repository === item.repository)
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
        const frozen = this.frozenFor(named)
        if (frozen)
          throw new WorkError(`Item ${named.id} already has Work ${frozen.id} (needs a newer release); to run another on purpose, give force (--force)`)
        const busy = this.busy(named)
        if (busy)
          throw new WorkError(
            `Item ${named.id} already has Work ${busy.id} (${busy.state.status}, ${factsOf(busy).account ?? 'no Worker yet'}); to run another on purpose, give force (--force)`,
          )
        if (named.repository) this.refuse(named.id, reading, 'to run it on purpose, give force (--force)')
      }
      return {
        note: itemNote(named, this.options.records(), this.options.commitOf, reading.status, reading.released),
        taken: async () => {
          if (named.repository) await this.claimed.delete(claimKey(named.repository, named.id))
        },
      }
    }
  }

  /** `task.new`: refuse an Item of a repository that is Blocked, has no line or has no readable STATUS.md, unless `force`. */
  async checkTask(item: string | undefined, repository: string | undefined, force?: boolean): Promise<void> {
    if (!item || !repository || force) return
    const reading = await this.reading(repository, item)
    this.refuse(item, reading, 'to store its Task on purpose, give force')
    // itemid-1: a new Item cannot take the ID of a finished one (a Work record keeps only the Item's ID and repository).
    const named = reading.status!.repository
    const finished = this.options.records().find((r) => {
      const facts = factsOf(r)
      return r.state.status === 'succeeded' && (facts.merged || facts.finishedItem) && facts.item?.id === item && facts.item.repository === named
    })
    if (finished) throw new ItemFinishedError(item, finished.id)
  }

  /** Before the lane, for `item.claim`: the repository as STATUS.md names it; refused without a line unless `force`. */
  async claimTarget(repository: string, item: string, force?: boolean): Promise<string> {
    const reading = await this.reading(repository)
    if (force) return reading.status?.repository ?? repository
    if (!reading.status) throw new WorkError(unreadable(repository, reading.error))
    if (reading.status.missing) throw new WorkError(rootProblem(reading.status))
    if (!reading.status.items.some((i) => i.id === item)) throw new WorkError(noLine(item, reading.status))
    return reading.status.repository
  }

  /**
   * End the Claim on an Item: `caller`'s own (or a `scheduled/<name>` one they hold the same `who` of), or anyone's with `force`.
   * Refused when there is no Claim. Call it in the commit lane.
   */
  async release(repository: string, item: string, caller: Caller, force = false, who?: string): Promise<Claim> {
    const holder = who ?? caller.operatorId
    const held = this.claimed.get(claimKey(repository, item))
    if (!held) throw new WorkError(`Item ${item} has no Claim to release`)
    if (held.who !== holder && !force)
      throw new WorkError(`Item ${item} is claimed by ${held.who}, not ${holder}; to release it on purpose, give force (--force)`)
    await this.claimed.delete(claimKey(repository, item))
    return held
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
    const frozen = this.frozenFor({ id: item, repository })
    if (frozen) throw new WorkError(`Item ${item} already has Work ${frozen.id} (needs a newer release)`)
    const busy = this.busy({ id: item, repository })
    if (busy) throw new WorkError(`Item ${item} already has Work ${busy.id} (${busy.state.status}, ${factsOf(busy).account ?? 'no Worker yet'})`)
    const held = this.claimed.get(claimKey(repository, item))
    if (held && held.who !== holder && !force)
      throw new WorkError(`Item ${item} is claimed by ${held.who} since ${held.at}; to take it over on purpose, give force (--force)`)
    const claim: Claim = { repository, item, who: holder, at: new Date().toISOString() }
    await this.claimed.put(claimKey(repository, item), claim)
    return claim
  }
}
