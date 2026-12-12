/**
 * The `work` row: provides `ctx.capabilities` (the Worker and verifier
 * registry) and `ctx.work` (what the Host core is built over) over the DSH
 * storage domain `system_work`, one key per Work (ADR-0004 decision 9).
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve as resolvePath } from 'node:path'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import Schema from '@deepseek-ai/schemastery'
import { defineDomain, domainTable, type DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { isUnreadable, readStored, type Artifacts, type Envelope } from '@system/artifacts/contract'
import { guardedWorkTable, type GuardedWorkTable, type NewerWork, type RawWorkTable } from './tolerant.ts'
import { SPEC_KIND, SPEC_SCHEMA_VERSION, resolvedSpecSchema, type SpecStore, type WorkTable } from './controller.ts'
import { putVerdict } from './verification.ts'
import { CONVERSATION_KIND, conversationSchema } from './conversation.ts'
import { changedTests } from './changed-tests.ts'
import { exists, remoteRef } from './refs.ts'
import { git, readAt, resolve } from '@system/git'
import { ensureOriginBranch, fetchOrigin, freshBranch, milestoneItems, snapshot } from './git.ts'
import { batchPattern, parseRepositoryConfig } from './repository.ts'
import { repoRef } from './refs.ts'
import { OperatorRecords, recordKind, registerRecordKinds } from './operator-records.ts'
import { readStatus, type ClaimTable, type GateOptions } from './gate.ts'
import { AnchorError, WorkError } from './errors.ts'
import { doneWhenFileTests, itemFileAnchorProblems } from './anchors.ts'
import { Host, type HostOptions } from './host.ts'
import { ITEM_KIND, itemSchema, type ItemFile } from './item.ts'
import type { Item } from './status-parse.ts'
import { DEFAULT_STALL_MINUTES } from './live.ts'
import { DEFAULT_MAX_CPU_PRESSURE, type PressureReader } from './pressure.ts'
import { GIT_TREE_KIND, TASK_KIND, VERDICT_KIND, gitTreeSchema, taskSchema, verdictSchema, type GitTreeContent, type Task, type Verdict } from './kinds.ts'
import type { Caller, WorkRecord } from './record.ts'
import { factsOf } from './facts.ts'
import { isDone, statusContext, worksIndex } from './status.ts'
import { claimSchema, workRecordSchema } from './record.ts'
import { Capabilities } from './registry.ts'
import type { ResolvedSpec } from './workflow.ts'

/** The Anchor rule over an `item@1` file at `commit` of the repository at `top`. */
async function anchorProblemsAt(top: string, commit: string, file: ItemFile): Promise<string[]> {
  const files = new Map<string, string | undefined>()
  const paths = [...new Set([...file.anchors.map((a) => a.path), ...file.files.filter((f) => !f.new).map((f) => f.path)])]
  for (const path of paths) files.set(path, await readAt(top, commit, path))
  const entryText = await readAt(top, commit, '.system/repository.yaml')
  let entryTests: string[] = []
  try {
    entryTests = entryText === undefined ? [] : parseRepositoryConfig(entryText).entryTests
  } catch {
    // a file this release cannot read turns rule 4 off; the repository's own config read has already refused an invalid one
  }
  return itemFileAnchorProblems(file, (path) => files.get(path), entryTests)
}

/** What other packages import from `@system/work` (everything else is reached through `@system/work/contract` or stays inside the row). */
export { type Admission, type SpecStore, type WorkChange, WorkController, type WorkTable, resolvedSpecSchema } from './controller.ts'
export { CONVERSATION_KIND, type Conversation, NOTICE, addConversation, conversationSchema } from './conversation.ts'
export { type FailureFields } from './failure.ts'
export { NewerReleaseError, type NewerWork } from './tolerant.ts'
export { pin, snapshot } from './git.ts'
export { type QuotaReading } from './headroom.ts'
export { Host, type HostOptions } from './host.ts'
export { type LiveAttempt } from './live.ts'
export { type RangeReport } from './measures.ts'
export { type OutsideRun } from './outside.ts'
export { type Failure } from './summary.ts'
export { GIT_TREE_KIND, type GitTreeContent, TASK_KIND, type Task, VERDICT_KIND, type Verdict, gitTreeSchema, taskSchema, verdictSchema } from './kinds.ts'
export {
  type AttemptSummary,
  type Caller,
  type ExecutorRecord,
  type FinalResult,
  type PortCause,
  TERMINAL,
  type UsageObserved,
  type WorkEvent,
  type WorkRecord,
  type WorkState,
} from './record.ts'
export {
  Capabilities,
  type EffectIntent,
  type EffectOutcome,
  type Progress,
  type Reconciled,
  type Tier,
  type VerifierPort,
  type VerifyRequest,
  type VerifyResult,
  type WorkerPort,
  type WorkerRequest,
  type WorkerResult,
} from './registry.ts'
export { usageRecord } from './usage.ts'
export { type VerificationStore, putVerdict } from './verification.ts'
export { type ResolvedSpec, directTask, parseWorkflow, resolve } from './workflow.ts'

export const name = 'system-work'
export const inject = ['storageDomain', 'artifacts']

/** The highest `i-<n>` the Host allocated for a repository (ADR-0041), by repository identity (`repositoryIdentity`). */
const itemIdsSchema = z.object({ n: z.number().int().nonnegative() }).strict()
interface ItemIdsTable {
  get(key: string): { n: number } | undefined
  put(key: string, value: { n: number }): Promise<void>
}
export const workDomain = defineDomain({
  name: 'system_work',
  version: 1,
  // Every table reads through `readStored` (Item i-39): a key this release does not know is dropped, anything else is an `UnreadableRecord`, so no stored row stops the open.
  tables: { work: domainTable(readStored(workRecordSchema)), claims: domainTable(readStored(claimSchema)), item_ids: domainTable(readStored(itemIdsSchema)) },
})

/** A table whose unreadable rows count as absent (the claims and the Item counts: a newer release's row is ignored, not fatal). */
function readable(table: {
  get(key: string): unknown
  put(key: string, value: never): Promise<void>
  delete(key: string): Promise<boolean>
  keys(): IterableIterator<string>
}) {
  return {
    get: (key: string) => {
      const value = table.get(key)
      return isUnreadable(value) ? undefined : value
    },
    put: (key: string, value: never) => table.put(key, value),
    delete: (key: string) => table.delete(key),
    keys: () => [...table.keys()].filter((key) => !isUnreadable(table.get(key)))[Symbol.iterator](),
  }
}

const AUTO_ID = /^i-([0-9]+)$/

/** The identity a repository's count is kept under, shared by its checkouts: the URL of its remote, else its git common directory. */
async function repositoryIdentity(top: string, remote: string): Promise<string> {
  try {
    const url = (await git(top, ['config', '--get', `remote.${remote}.url`])).trim()
    if (url) return url
  } catch {
    // no such remote: the common directory identifies the repository
  }
  return realpathSync(resolvePath(top, (await git(top, ['rev-parse', '--git-common-dir'])).trim()))
}

/** The row's configuration. */
export interface Config {
  /** How long a running attempt may be quiet before the Host reports it stalled; default `DEFAULT_STALL_MINUTES` (10). */
  stallMinutes: number
  /** Admission of attempts (psi-1). */
  admission: {
    /** The Host opens no new attempt while `/proc/pressure/cpu` "some avg60" is above this percent; default `DEFAULT_MAX_CPU_PRESSURE` (30). Off without that file. */
    maxCpuPressure: number
  }
  /** Approvals through `system mcp` (ADR-0036): a switch for each kind (default on) and the clients that may give them (default `['claude-code']`). */
  approval: ApprovalPolicy
}

/** What the profile says of an Approval given through `system mcp`; the Host refuses one the policy does not allow. */
export interface ApprovalPolicy {
  /** The decision on held Works (`approval.decide`). */
  heldWork: boolean
  /** A verify step asked again (`work.verifyAgain`). */
  verifyAgain: boolean
  /** A release approved at a commit (`release.approve`). */
  releaseApprove: boolean
  /** An Account rechecked or signed in remotely (`workers.recheck`, `workers.loginRemote`, ADR-0038). A profile without it reads as on. */
  accounts: boolean
  /** The names (`clientInfo`) of the MCP clients that see the tools. */
  clients: string[]
}
export const DEFAULT_APPROVAL: ApprovalPolicy = { heldWork: true, verifyAgain: true, releaseApprove: true, accounts: true, clients: ['claude-code'] }
export const Config: Schema<Config> = Schema.object({
  stallMinutes: Schema.number()
    .min(0)
    .default(DEFAULT_STALL_MINUTES)
    .description('Minutes a running attempt may produce no activity before the Host emits a stall notice.'),
  admission: Schema.object({
    maxCpuPressure: Schema.number()
      .min(0)
      .default(DEFAULT_MAX_CPU_PRESSURE)
      .description('Maximum /proc/pressure/cpu some avg60 percentage above which the Host holds new attempts.'),
  })
    .default({ maxCpuPressure: DEFAULT_MAX_CPU_PRESSURE })
    .description('Admission controls that decide whether the Host may start a new attempt.'),
  approval: Schema.object({
    heldWork: Schema.boolean().default(true).description('Whether a held Work may be approved or denied through `system mcp`.'),
    verifyAgain: Schema.boolean().default(true).description('Whether a verify step may be asked again through `system mcp`.'),
    releaseApprove: Schema.boolean().default(true).description('Whether a release may be approved through `system mcp`.'),
    accounts: Schema.boolean()
      .default(true)
      .description('Whether an Account may be rechecked or signed in remotely through `system mcp` (`workers.recheck`, `workers.loginRemote`).'),
    clients: Schema.array(Schema.string()).default(['claude-code']).description('Names of the MCP clients (their `clientInfo`) that see the approval tools.'),
  })
    .default(DEFAULT_APPROVAL)
    .description('Approvals through `system mcp` (ADR-0036).'),
})

/** What the Host core is built over: the row's own table and specs. */
interface HostStorage {
  table: GuardedWorkTable
  claims: ClaimTable
  itemIds: ItemIdsTable
  specs: SpecStore
}

/** What the Host serves besides Works: inputs for Tasks, and the Host core itself. */

export class WorkService {
  private readonly capabilities: Capabilities
  private readonly artifacts: Artifacts
  private readonly storage: HostStorage
  private readonly config: Config
  /** The operator's records (Intents, Escaped defects, confirmations, release approvals). */
  readonly operatorRecords: OperatorRecords

  constructor(
    capabilities: Capabilities,
    artifacts: Artifacts,
    storage: HostStorage,
    config: Config = { stallMinutes: DEFAULT_STALL_MINUTES, admission: { maxCpuPressure: DEFAULT_MAX_CPU_PRESSURE }, approval: DEFAULT_APPROVAL },
  ) {
    this.capabilities = capabilities
    this.artifacts = artifacts
    this.storage = storage
    this.config = config
    this.operatorRecords = new OperatorRecords(artifacts)
  }

  /** The profile's policy for Approvals through `system mcp`. */
  approvalPolicy(): ApprovalPolicy {
    return { ...DEFAULT_APPROVAL, ...this.config.approval }
  }

  /** The Host core over this row's table, specs and capabilities (PROP-0004 C1): takes the lock for `home`, then recovers. */
  startHost(
    home: string,
    options: { releaseHolds?: GateOptions['releaseHolds']; cpuPressure?: PressureReader; logger?: HostOptions['logger'] } = {},
  ): Promise<Host> {
    return Host.start({
      home,
      capabilities: this.capabilities,
      ...this.storage,
      stallMinutes: this.config.stallMinutes,
      maxCpuPressure: this.config.admission.maxCpuPressure,
      ...(options.cpuPressure ? { cpuPressure: options.cpuPressure } : {}),
      ...(options.releaseHolds ? { releaseHolds: options.releaseHolds } : {}),
      ...(options.logger ? { logger: options.logger } : {}),
    })
  }

  /** The Work table's keys and records, read-only, for the operator's store walk (`system doctor --store`). */
  records(): Pick<WorkTable, 'keys' | 'get'> {
    return this.storage.table
  }

  /** The Works a newer release wrote: frozen (read without keys this release does not know) or unreadable. */
  newer(): NewerWork[] {
    return this.storage.table.newer()
  }

  /**
   * ckt-8: the Task of the integration Work of Batch branch `branch`: its base is the tip of the remote's integration branch (fetched now), so the Work's
   * checks are pinned from it, and its instructions name the branch and the Items merged into it since it was cut.
   */
  async milestoneTask(repository: string, branch: string, caller: Caller): Promise<{ task: string; base?: string; items: string[] }> {
    const repo = await repoRef(repository)
    const { integrationBranch, batchPrefix, remote } = repo.config
    if (!batchPattern(batchPrefix).test(branch)) throw new WorkError(`${branch}: a Batch branch is ${batchPrefix}<name> (lower case letters, digits and -)`)
    const items = await milestoneItems(repo, branch)
    const instructions = [
      `Integrate Batch ${branch} into ${integrationBranch}.`,
      `Merge \`${remote}/${branch}\` into this tree: the working directory is the tip of ${remote}/${integrationBranch}. Run \`git merge --no-commit --no-ff ${remote}/${branch}\` (not --squash: the branch's commits must become ancestors of the result), resolve every conflict so that the result keeps what both sides mean, and leave the result in the working tree (do not commit; System captures it).`,
      `Change nothing else. System then runs the checks of the merge_group event on the result and merges it into ${integrationBranch} only when they pass.`,
      `Items merged into ${branch} since it was cut: ${items.length ? items.join(', ') : 'none found'}.`,
    ].join('\n\n')
    const made = await this.newTask(instructions, repository, `${remote}/${integrationBranch}`, caller)
    return { task: made.task, base: made.base, items }
  }

  /** Writes of new Items go one at a time: two `item.new` calls never read the same count. */
  private writing: Promise<unknown> = Promise.resolve()

  /**
   * `item.new` and `item.update` (ADR-0033 decision 5): check `file` against `itemSchema` (the caller did) and its Anchors at the tip of the
   * integration branch, then write `.system/items/<id>.yaml` into the repository's checkout. It commits and pushes nothing.
   * ADR-0041: `item.new` given an Item without `id` gives it `i-<n>`, one more than the highest the repository has had (see `highestItemNumber`).
   */
  async writeItem(
    repository: string,
    file: Omit<ItemFile, 'id'> & { id?: string },
    mode: 'new' | 'update',
  ): Promise<{ path: string; yaml: string; id: string; warnings: string[] }> {
    if (mode === 'update') {
      if (file.id === undefined) throw new WorkError('item.update needs the id of the Item to replace')
      return this.write(repository, file as ItemFile, mode)
    }
    const run = this.writing.then(() => this.write(repository, file, mode))
    this.writing = run.catch(() => undefined)
    return run
  }

  private async write(
    repository: string,
    given: Omit<ItemFile, 'id'> & { id?: string },
    mode: 'new' | 'update',
  ): Promise<{ path: string; yaml: string; id: string; warnings: string[] }> {
    const status = await readStatus(repository, { fetchAfterMs: 0 })
    const key = await repositoryIdentity(status.repository, (await repoRef(status.repository)).config.remote)
    const id = given.id ?? `i-${(await this.highestItemNumber(status, key)) + 1}`
    const file = { ...given, id } as ItemFile
    const path = `.system/items/${id}.yaml`
    const target = join(status.repository, path)
    const listed = status.items.some((i) => i.id === id)
    if (mode === 'new' && (listed || existsSync(target))) throw new WorkError(`Item ${id} exists already (${path} on ${status.ref}); item.update replaces it`)
    if (mode === 'update' && !status.itemFiles?.has(id) && !existsSync(target)) throw new WorkError(`Item ${id} has no file ${path}; item.new makes one`)
    const problems = await anchorProblemsAt(status.repository, status.commit, file)
    if (problems.length) throw new AnchorError(id, problems)
    const yaml = stringifyYaml(file)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, yaml)
    const n = Number(AUTO_ID.exec(id)?.[1] ?? 0)
    if (mode === 'new' && n > (this.storage.itemIds.get(key)?.n ?? 0)) await this.storage.itemIds.put(key, { n })
    return { path, yaml, id, warnings: await this.overlapWarnings(status, file) }
  }

  /**
   * i-2: one warning for each other not-done Item whose `files` share a path with `file` (after normalising `./`) and that neither comes
   * before nor after it through `after`. Items are the tip's Item files, replaced by the checkout's file of the same ID, and a file only in the checkout.
   */
  private overlapWarnings(status: Awaited<ReturnType<typeof readStatus>>, file: ItemFile): string[] {
    const known = new Map<string, ItemFile>(status.itemFiles ?? [])
    // done as `status` derives it (a merged Work, Satisfied, no change, or the hand mark), from the same function
    const records = [...this.storage.table.keys()].flatMap((key) => this.storage.table.get(key) ?? [])
    const works = statusContext(status, records).works
    const doneIds = new Set(status.items.filter((i) => isDone(i, works({ id: i.id, repository: status.repository }))).map((i) => i.id))
    for (const id of doneIds) known.delete(id)
    const dir = join(status.repository, '.system', 'items')
    if (existsSync(dir))
      for (const name of readdirSync(dir).filter((f) => f.endsWith('.yaml'))) {
        const id = name.slice(0, -'.yaml'.length)
        if (doneIds.has(id)) continue
        try {
          const parsed = itemSchema.safeParse(parseYaml(readFileSync(join(dir, name), 'utf8')))
          if (parsed.success && parsed.data.id === id) known.set(id, parsed.data)
        } catch {
          // an unreadable file names no files
        }
      }
    known.set(file.id, file)
    const afters = (id: string) => known.get(id)?.after ?? status.items.find((i) => i.id === id)?.after ?? []
    const reaches = (from: string, to: string): boolean => {
      const seen = new Set<string>()
      const stack = [from]
      while (stack.length) {
        const at = stack.pop()!
        if (at === to) return true
        if (seen.has(at)) continue
        seen.add(at)
        stack.push(...afters(at))
      }
      return false
    }
    const norm = (path: string) => (path.startsWith('./') ? path.slice(2) : path)
    const mine = new Set((file.files ?? []).map((f) => norm(f.path)))
    const warnings: string[] = []
    for (const [id, other] of [...known].sort(([a], [b]) => a.localeCompare(b))) {
      if (id === file.id) continue
      const shared = [...new Set((other.files ?? []).map((f) => norm(f.path)).filter((p) => mine.has(p)))]
      if (!shared.length || reaches(file.id, id) || reaches(id, file.id)) continue
      warnings.push(
        `Item ${id} is not done and names the same ${shared.length === 1 ? 'file' : 'files'}: ${shared.join(', ')}; the two are not Independent (add \`after\` if one must come first)`,
      )
    }
    return warnings
  }

  /** The highest `n` of an `i-<n>` among the tip's Item files, the checkout's files, this repository's Works and earlier allocations. */
  private async highestItemNumber(status: Awaited<ReturnType<typeof readStatus>>, key: string): Promise<number> {
    const ids: string[] = [...status.items.map((i) => i.id), ...(status.itemFiles?.keys() ?? [])]
    const dir = join(status.repository, '.system', 'items')
    if (existsSync(dir))
      ids.push(
        ...readdirSync(dir)
          .filter((f) => f.endsWith('.yaml'))
          .map((f) => f.slice(0, -'.yaml'.length)),
      )
    for (const workId of this.storage.table.keys()) {
      const named = this.storage.table.get(workId)?.events[0]
      const item = named?.type === 'admitted' ? named.item : undefined
      if (item && (item.repository === undefined || item.repository === status.repository)) ids.push(item.id)
    }
    // a Work a newer release wrote still holds its Item's number, so an ID is never reused (i-49)
    for (const { item } of this.storage.table.newer()) if (item && (item.repository === undefined || item.repository === status.repository)) ids.push(item.id)
    return Math.max(this.storage.itemIds.get(key)?.n ?? 0, ...ids.map((id) => Number(AUTO_ID.exec(id)?.[1] ?? 0)))
  }

  private async place(
    status: Awaited<ReturnType<typeof readStatus>>,
    key: string,
    file: ItemFile,
    mode: 'new' | 'update',
    allocated: boolean,
  ): Promise<{ path: string; yaml: string; id: string }> {
    const path = `.system/items/${file.id}.yaml`
    const target = join(status.repository, path)
    const listed = status.items.some((i) => i.id === file.id)
    if (mode === 'new' && (listed || existsSync(target)))
      throw new WorkError(`Item ${file.id} exists already (${path} on ${status.ref}); item.update replaces it`)
    if (mode === 'update' && !status.itemFiles?.has(file.id) && !existsSync(target))
      throw new WorkError(`Item ${file.id} has no file ${path}; item.new makes one`)
    const problems = await anchorProblemsAt(status.repository, status.commit, file)
    if (problems.length) throw new AnchorError(file.id, problems)
    const yaml = stringifyYaml(file)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, yaml)
    const n = Number(AUTO_ID.exec(file.id)?.[1] ?? 0)
    if (mode === 'new' && n > (this.storage.itemIds.get(key)?.n ?? 0)) await this.storage.itemIds.put(key, { n })
    void allocated
    return { path, yaml, id: file.id }
  }

  /** i-13: for each Item named in `after`, in order, done by a succeeded Work with no effect step (the last one), that Work's results in the order its record gives. */
  private afterResults(items: Item[], after: string[], repository: string): { id: string; title: string; results: [string, string][] }[] {
    const records: WorkRecord[] = []
    for (const key of this.storage.table.keys()) {
      const record = this.storage.table.get(key)
      if (record) records.push(record)
    }
    const works = worksIndex(records)
    const found: { id: string; title: string; results: [string, string][] }[] = []
    for (const id of after) {
      const line = items.find((i) => i.id === id)
      const work = works({ id, repository }).findLast((r) => factsOf(r).finishedItem)
      const results = work ? Object.entries(work.state.results) : []
      if (line && results.length) found.push({ id, title: line.title, results })
    }
    return found
  }

  /**
   * Store a `task@1` input; with a repository, first snapshot `ref` there as a
   * `git-tree@1` Artifact the task starts from.
   */
  async newTask(
    instructions: string,
    repository: string | undefined,
    ref: string | undefined,
    caller: Caller,
    context: string[] = [],
    item?: string,
    against?: string,
  ): Promise<{ task: string; base?: string; note?: string }> {
    const producer = { type: 'operator' as const, ref: caller.operatorId }
    let base: string | undefined
    let intent: string | undefined
    let itemArtifact: string | undefined
    let branch: string | undefined
    let note: string | undefined
    let fromStatus = false
    // i-13: the results of the Items this Item comes after that were done by a Work that merges nothing.
    let carried: { id: string; title: string; results: [string, string][] }[] = []
    // The repository is resolved once for this request: its root and `.system/repository.yaml`.
    const repo = repository ? await repoRef(repository) : undefined
    if (item) {
      // Every Worker is told the Item's line, so an Item without one is refused here.
      if (!repository) throw new WorkError(`Item ${item} needs a repository: its file is read from .system/items/ of its integration branch`)
      // carrybase-3: a fresh read (the Gate's reuse of a fetch would start the Item without another Item's merge); line and base stay one commit.
      const status = await readStatus(repository, { fetchAfterMs: 0 })
      if (status.missing) throw new WorkError(`${status.problems[0]}`)
      const line = status.items.find((i) => i.id === item)
      const itemFile = status.itemFiles?.get(item)
      if (!line || !itemFile)
        throw new WorkError(`Item ${item} has no file .system/items/${item}.yaml on ${status.ref} of ${status.repository}; add the file first`)
      if (line.branch !== undefined) {
        const { batchPrefix } = repo!.config
        // ckt-7: the Item's Work takes its base from, and merges into, a Batch branch of the remote, made from its integration branch when missing.
        if (!batchPattern(batchPrefix).test(line.branch))
          throw new WorkError(`Item ${item} has (branch: ${line.branch}); a branch other than ${batchPrefix}<name> is refused`)
        branch = line.branch
      }
      // anchor-2: the line must rest on Anchors that hold at the commit it was read at; `force` does not lift it. anchorfix-1: checked before ensureOriginBranch,
      // so a refused Item leaves no Batch branch on the remote; a line with a branch the remote does not hold yet is checked at the commit the line was read at.
      {
        const tracked = branch !== undefined ? await resolve(repo!.top, `refs/remotes/${repo!.config.remote}/${branch}`) : undefined
        const commit = tracked ?? status.commit
        if (commit === undefined) throw new WorkError(`Item ${item}: the commit its line is checked at cannot be resolved`)
        const problems = await anchorProblemsAt(repo!.top, commit, itemFile)
        if (problems.length) throw new AnchorError(item, problems)
      }
      if (branch !== undefined) {
        note = await ensureOriginBranch(repo!, branch)
        ref = `${repo!.config.remote}/${branch}`
      }
      // carrybase-2: with no ref of the caller and no Batch branch, the Task starts from the commit the line was read at (no second fetch); its note is that read's.
      if (ref === undefined && branch === undefined) {
        ref = status.commit
        note = status.note
        fromStatus = true
      }
      if (line.intent) {
        // The Item's Intent travels with its Task as context, so every Worker reads what was wanted.
        const found = this.artifacts.idsByPrefix(recordKind('intent').kind, line.intent)
        if (found.length !== 1)
          throw new WorkError(`Item ${item} names intent ${line.intent}, which matches ${found.length} stored intent@1 Artifacts (needs exactly one)`)
        intent = found[0]
      }
      if (line.after?.length) carried = this.afterResults(status.items, line.after, status.repository)
      {
        // ADR-0033 decision 6: the Task of a file Item carries its `item@1` Artifact (at the commit it was read at) and its YAML in instructions.
        itemArtifact = (
          await this.artifacts.put({
            ...ITEM_KIND,
            content: itemFile,
            ...(status.commit ? { subject: { type: 'git-commit', ref: status.commit } } : {}),
            classification: 'local-private',
            producer,
          })
        ).id
        instructions = `Carry out Item ${item} (.system/items/${item}.yaml):\n\n${stringifyYaml(itemFile).trimEnd()}`
      }
      if (carried.length) {
        // i-13: one line for each such Item, so the Worker knows which report belongs to which Item; the Artifacts join `context` below.
        const lines = carried.map((c) => `Item ${c.id} (${c.title}) results: ${c.results.map(([name, id]) => `${name}: ${id}`).join(', ')}`)
        instructions = `${instructions}\n\nResults of the Items this one comes after:\n${lines.join('\n')}`
      }
    }
    if (repository) {
      // taskbase-1: no ref of the caller, no Item: the remote's integration branch, fetched now (its note below); without that ref here, the checkout's HEAD.
      if (ref === undefined) {
        const { remote, integrationBranch } = repo!.config
        const tip = `${remote}/${integrationBranch}`
        const fetched = await fetchOrigin(repo!, integrationBranch)
        if (await exists(repo!, remoteRef(repo!.config, integrationBranch))) {
          ref = tip
          note =
            fetched.state === 'failed'
              ? `fetch of ${remote} ${integrationBranch} failed (${fetched.error}); ${tip} was taken as last fetched`
              : `started from ${tip}, fetched just now`
          fromStatus = true
        } else ref = 'HEAD'
      }
      // On a Batch branch ensureOriginBranch has just fetched it; from status.commit readStatus already read it.
      if (!branch && !fromStatus) note = await freshBranch(repo!, ref)
      const tree = await snapshot(repository, ref)
      // `against`: the commit this one is a change from; the verifier's touched files are the diff between the two.
      if (against) tree.parent = (await snapshot(repository, against)).commit
      base = (
        await this.artifacts.put({
          ...GIT_TREE_KIND,
          content: tree,
          subject: { type: 'git-commit', ref: tree.commit },
          classification: 'local-private',
          producer,
        })
      ).id
    }
    if (itemArtifact && !context.includes(itemArtifact)) context = [...context, itemArtifact]
    for (const c of carried) for (const [, id] of c.results) if (!context.includes(id)) context = [...context, id]
    if (intent && !context.includes(intent)) context = [...context, intent]
    const task = await this.artifacts.put({
      ...TASK_KIND,
      content: { instructions, ...(base ? { base } : {}), ...(context.length ? { context } : {}), ...(item ? { item } : {}), ...(branch ? { branch } : {}) },
      inputs: [...(base ? [base] : []), ...context],
      classification: 'local-private',
      producer,
    })
    return { task: task.id, base, ...(note ? { note } : {}) }
  }
}

export function specStore(artifacts: Artifacts, dispose?: (() => void)[]): SpecStore {
  dispose?.push(artifacts.registerKind({ kind: SPEC_KIND, schemaVersion: SPEC_SCHEMA_VERSION, content: resolvedSpecSchema }))
  /** The stored Artifact `id`, if it is stored and (when given) of `kind`. */
  const stored = (id: string, kind?: string): Envelope | undefined => {
    const read = artifacts.get(id)
    return read.state === 'stored' && (!kind || read.envelope.kind === kind) ? read.envelope : undefined
  }
  return {
    async putSpec(spec, caller) {
      const envelope = await artifacts.put({
        kind: SPEC_KIND,
        schemaVersion: SPEC_SCHEMA_VERSION,
        content: spec,
        classification: 'operator-shared',
        producer: { type: 'operator', ref: caller.operatorId },
      })
      return envelope.id
    },
    getSpec: (specId) => artifacts.content<ResolvedSpec>(specId, SPEC_KIND),
    exists: (id) => artifacts.get(id).state === 'stored',
    kindOf: (id) => stored(id)?.kind,
    unchangedBase(id) {
      const tree = artifacts.content<GitTreeContent>(id, GIT_TREE_KIND.kind)
      return tree && tree.commit === tree.parent ? tree.commit : undefined
    },
    async changedTests(id, taskId) {
      const tree = artifacts.content<GitTreeContent>(id, GIT_TREE_KIND.kind)
      if (!tree) return undefined
      // tr-1: against the Task's base, whatever attempt produced the change; without one, the attempt's start.
      const task = taskId ? artifacts.content<Task>(taskId, TASK_KIND.kind) : undefined
      const taskBase = task?.base ? artifacts.content<GitTreeContent>(task.base, GIT_TREE_KIND.kind) : undefined
      const from = taskBase?.repository === tree.repository ? taskBase.commit : tree.parent
      return from ? changedTests(tree.repository, from, tree.commit) : undefined
    },
    async unchangedEntryTests(id, taskId) {
      const tree = artifacts.content<GitTreeContent>(id, GIT_TREE_KIND.kind)
      const task = artifacts.content<Task>(taskId, TASK_KIND.kind)
      const taskBase = task?.base ? artifacts.content<GitTreeContent>(task.base, GIT_TREE_KIND.kind) : undefined
      if (!tree || !task?.item || !taskBase || taskBase.repository !== tree.repository) return []
      const { repository, commit: base } = taskBase
      const configText = await readAt(repository, base, '.system/repository.yaml')
      // A file this release cannot read turns the rule off, as in anchorProblemsAt; the Host's own config read has refused an invalid one.
      let config: ReturnType<typeof parseRepositoryConfig> | undefined
      try {
        config = configText === undefined ? undefined : parseRepositoryConfig(configText)
      } catch {
        return []
      }
      const entryTests = config?.entryTests ?? []
      if (!entryTests.length) return []
      // The Item as the Task's base holds it: its file. A base without one (an old STATUS.md base) names no tests; STATUS.md is never read.
      const file = await readAt(repository, base, `.system/items/${task.item}.yaml`)
      const parsed = file === undefined ? undefined : itemSchema.safeParse(parseYaml(file))
      const named = parsed?.success ? doneWhenFileTests(parsed.data, entryTests) : []
      if (!named.length) return []
      const touched = new Set((await git(repository, ['diff', '--name-only', '--no-renames', '-z', base, tree.commit])).split('\0'))
      return named.filter((path) => !touched.has(path))
    },
    commitOf: (id) => artifacts.content<GitTreeContent>(id, GIT_TREE_KIND.kind)?.commit,
    taskOf(id) {
      const task = artifacts.content<Task>(id, TASK_KIND.kind)
      if (!task) return undefined
      const base = task.base ? artifacts.content<GitTreeContent>(task.base, GIT_TREE_KIND.kind) : undefined
      return { task, ...(base ? { repository: base.repository } : {}) }
    },
    async withNote(id, note, caller) {
      const task = artifacts.requireContent<Task>(id, TASK_KIND.kind)
      const producer = { type: 'operator' as const, ref: caller.operatorId }
      const text = await artifacts.putBytes({
        kind: 'file',
        schemaVersion: 1,
        data: Buffer.from(note),
        mediaType: 'text/markdown',
        classification: 'local-private',
        producer,
      })
      const context = [...(task.context ?? []), text.id]
      return (
        await artifacts.put({
          ...TASK_KIND,
          content: { ...task, context },
          inputs: [...(task.base ? [task.base] : []), ...context],
          classification: 'local-private',
          producer,
        })
      ).id
    },
    putVerdict: (verdict) => putVerdict(artifacts, verdict),
  }
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const domains = ctx.get('storageDomain') as DomainFacility
  const domain = await domains.open(workDomain)
  ctx.effect(
    () => () => {
      void domain.close()
    },
    'system_work domain',
  )
  const artifacts = ctx.get('artifacts') as Artifacts
  const dispose = [
    artifacts.registerKind({ ...TASK_KIND, content: taskSchema }),
    artifacts.registerKind({ ...ITEM_KIND, content: itemSchema }),
    ...registerRecordKinds(artifacts),
    artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema }),
    artifacts.registerKind({ ...VERDICT_KIND, content: verdictSchema }),
    artifacts.registerKind({ ...CONVERSATION_KIND, content: conversationSchema }),
  ]
  const capabilities = new Capabilities()
  const table = guardedWorkTable(domain.table('work') as unknown as RawWorkTable)
  const claims = readable(domain.table('claims') as never) as unknown as ClaimTable
  const itemIds = readable(domain.table('item_ids') as never) as unknown as ItemIdsTable
  const specs = specStore(artifacts, dispose)
  ctx.effect(
    () => () => {
      for (const d of dispose) d()
    },
    'work kinds',
  )
  ctx.provide('capabilities', capabilities)
  ctx.provide('work', new WorkService(capabilities, artifacts, { table, claims, itemIds, specs }, config))
}
