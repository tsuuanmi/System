/**
 * Capability registry: Worker and verifier rows register here; admission and
 * routing read it. Routing is by capability, never by domain or vendor.
 */
import { DEFAULT_QUOTA_CEILING_PERCENT, rankByHeadroom, type QuotaReading } from './headroom.ts'
import type { FailureFields, FlakyFields } from './failure.ts'
import { Slots } from './slots.ts'
import type { AttemptSummary, ExecutorRecord, FinalResult, PortCause, UsageObserved } from './record.ts'
import type { AvailableCapabilities } from './workflow.ts'

/** What a Worker gets for one attempt: exact Artifact IDs only, no transcript. */
export interface WorkerRequest {
  workId: string
  attemptId: string
  stepId: string
  capabilities: string[]
  inputs: Record<string, string>
  outputs: string[]
  /** Outputs the Worker may leave out: written only when they apply (the step's `optionalOutputs`). Absent when the step has none. */
  optionalOutputs?: string[]
  /** The Workflow step's own instructions, if it has any. */
  instructions?: string
  /** Why a caller reopened this step (`work.retry --reason`); absent on a first run and on an automatic retry. */
  reopenReason?: string
  /** Aborted when the operator cancels; the Worker stops and reports `cancelled`. */
  signal: AbortSignal
  /** Report what the attempt has done so far; each call is activity. Kept in memory by the Host, never recorded. */
  progress?: (progress: Progress) => void
}

/** What a running attempt reports of itself, as far as its Runtime tells. */
export interface Progress {
  turns?: number
  lastTool?: string
  /** Tokens so far: fresh input, cache writes and output. */
  tokens?: number
  /** Input tokens so far, cache reads included: what a long wait re-reads (PROP-0007 decision 2). */
  inputTokens?: number
  /** Where an attempt with stages is, such as a web Runtime's evidence stage. */
  stage?: string
}

export interface WorkerResult {
  status: 'succeeded' | 'failed' | 'cancelled'
  /** Output slot -> Artifact ID; every declared slot on success. */
  outputs: Record<string, string>
  /** What a cancelled or failed attempt left behind; never accepted. */
  partial?: Record<string, string>
  reason?: string
  /** A failure that may be tried afresh: it happened before anything was sent that cannot be sent again. The Worker decides; the Workflow's `retry` says whether to. */
  retryable?: true
  /** Why a failed attempt failed, as fields (failure.ts), from the Runtime's machine-readable output; recorded with the observed event. */
  failure?: FailureFields
  /** The web Runtime's marker of an Outside failure (`attach`); recorded as `failure.kind`. */
  cause?: PortCause
  /** The Worker's own final message, if it gave one; the controller quotes it when it fails the step itself. */
  message?: string
  usage?: Omit<UsageObserved, 'state'>
  /** Why `usage` is absent, when the Worker knows (usage-1); recorded as the reason of the unavailable usage outcome. */
  usageGap?: string
  /** Whole Attempt log as an Artifact, for audit. */
  log?: string
  /** Redacted prompt given to the Worker for this attempt, as an Artifact. */
  prompt?: string
  /** fl-4: what the attempt did, computed by System from its output; recorded with the observed event. */
  summary?: AttemptSummary
  /** finish-1: structured final result reported by Codex and Antigravity attempts. */
  finalResult?: FinalResult
  executor?: ExecutorRecord
}

/** Model tiers, as System 1 names them (ADR-0073 there): a step asks for one as capability `tier.<name>`. */
export const TIERS = ['economy', 'standard', 'frontier'] as const
export type Tier = (typeof TIERS)[number]
export const tierCapability = (tier: Tier) => `tier.${tier}`

/** The tier a step's capabilities ask for, if any. */
export function requestedTier(capabilities: readonly string[]): Tier | undefined {
  return TIERS.find((tier) => capabilities.includes(tierCapability(tier)))
}

/** Whether the attempt changes a repository: it has the ability `repo.write`. */
export const writesRepository = (capabilities: readonly string[]): boolean => capabilities.includes('repo.write')

/** An Account as `system workers` shows it, supplied by the Runtime that registers its Worker (ADR-0018 decision 1). */
export interface WorkerStatus {
  /** The Runtime that serves the Account (`claude-code`, `codex`, `web`...). */
  runtime: string
  available: boolean
  reason: string
  /** What it offers, the one list a step is matched against: its Runtime's abilities with the Roles and Tiers the profile grants. */
  capabilities: string[]
  /** The model of each configured tier (never a credential). */
  models?: Record<string, string>
  label?: string
  note?: string
  /** The provider's own account ID (never a token). */
  providerAccount?: string
  command?: string
}

/** An Account that is listed but is not a Worker (yet): still registering, or refused. Never routed. */
export interface AccountListing {
  ref: string
  status(): WorkerStatus | Promise<WorkerStatus>
  quota?(fresh?: boolean): Promise<QuotaReading>
  version?(): Promise<string>
}

/** One row of `system workers`: the Account's status, its quota and its version. */
export type AccountView = WorkerStatus & { ref: string; version?: string; quota: QuotaReading }

/** What an Account's sign-in asks of its Runtime (ADR-0018 decision 2): sign in now (by cookie file contents, or by hand where a display exists), start a remote sign-in, or wait for / cancel the running remote one. */
export type SignInStep = { step: 'login'; cookies?: string } | { step: 'remote' } | { step: 'wait'; cancel: boolean }

export interface SignInReport {
  signedIn: boolean
  detail: string
  imported?: number
  skipped?: number
}

/** Where a remote sign-in's viewer is, and until when. */
export interface RemoteSignIn {
  url: string
  port: number
  ssh: string
  expiresAt: number
}

/** What a recheck found: whether the Account is `ready` again, its state, and what the page showed. */
export interface RecheckReport {
  ready: boolean
  state: string
  detail: string
}

export interface WorkerPort {
  /** A stable name, recorded in routing decisions. */
  ref: string
  capabilities: readonly string[]
  /** The Account's Provider (GLOSSARY), as its Runtime names it (`openai`, `google`); absent: not known, and never the same as another's. */
  provider?: string
  /** The Account's view for `system workers`; absent: available, with these capabilities. */
  status?(): WorkerStatus | Promise<WorkerStatus>
  /** The version of the Runtime's tool, asked when listed; absent: none shown. */
  version?(): Promise<string>
  /** Sign the Account in (`system workers login`); absent: its Runtime has no sign-in, and the operation answers "not supported by runtime X". */
  signIn?(request: SignInStep): Promise<SignInReport | RemoteSignIn>
  /** Check the Account without sending anything and make it ready again only when that passes (`system workers recheck`); absent: not supported. */
  recheck?(): Promise<RecheckReport>
  /** How many attempts of this Account run at once; default 1. */
  maxConcurrentAttempts?: number
  /** Accounts with the same key share one slot (one sign-in): at most one attempt runs across them. Absent: the Account has its own. */
  slotKey?: string
  /** The share of a quota window (percent used) from which the Account is not chosen; default 80. The row's `quotaCeilingPercent`. */
  quotaCeilingPercent?: number
  /** The Account's quota windows (a cached read, no model turn); absent for an Account with none (`web`), which ranks after every readable one. */
  quota?(fresh?: boolean): Promise<QuotaReading>
  /** Whether the process of an attempt is confirmed gone: what settles a lost attempt, which until then keeps its Account's slot. Absent: never confirmed. */
  gone?(attemptId: string): Promise<boolean>
  /** A lost attempt whose process is alive: end it (its whole process group) only when its identity (pid, group, start time) is verified, and say whether it is now gone. False: the identity cannot be verified or the process stayed; nothing unverified is signalled. Absent: never ended. */
  end?(attemptId: string): Promise<boolean>
  run(request: WorkerRequest): Promise<WorkerResult>
}

export interface VerifyRequest {
  workId: string
  attemptId: string
  stepId: string
  capability: string
  /** The exact subject Artifact ID. */
  subject: string
  /** The criteria Artifact ID pinned at admission. */
  criteria: string
  /** Further exact Artifact IDs the step names (`verify.inputs`), by slot. */
  inputs?: Record<string, string>
  /** Evidence IDs of the verdicts this verify step gave earlier in the Work that were not a `pass`, oldest first. */
  earlier?: string[]
  /** The event the verification runs on (GitHub Actions' event names, `on:` of a check); set by the caller, such as the merge queue's `merge_group`; absent: the verifier's own default. */
  event?: 'pull_request' | 'merge_group' | 'release'
  /** The step `merge`s (ADR-0027 decision 1): the verifier judges the merge of the subject with the current tip of the base it will be merged into, `base` (a Batch branch the Task names) or the integration branch. */
  merge?: boolean
  base?: string
}

/**
 * A verdict and what it is about. The controller refuses (`error`) a result
 * whose subject or criteria differ from the request, a `pass` without
 * evidence, and evidence that is not stored; it then stores the `verdict@1`
 * Artifact itself (ADR-0003 decisions 6 and 8).
 */
export interface VerifyResult {
  verdict: 'pass' | 'fail' | 'inconclusive' | 'error'
  reason: string
  subject: string
  criteria: string
  /** Stored Artifact IDs supporting the verdict. */
  evidence: string[]
  /** Why the verdict is not a pass, as fields (the failed check and first failing test; `load` when the base fails it too); recorded with the verified event and in the verdict Artifact. */
  failure?: FailureFields
  /** A pass that followed a failed run of the same change (the Verifier's own re-run names its `checks`); recorded with the verified event and in the verdict Artifact. */
  flaky?: FlakyFields
  /** The Verifier's marker of an Outside verdict (`load`); recorded as `failure.kind`. */
  cause?: PortCause
  /** The checks of `.system/checks.yaml` a `code.required-checks` run left out because its `paths` do not match the change; recorded with the verified event, so a reader never parses `reason`. */
  skipped?: string[]
  /** A `fail` because the subject conflicts with the base's current tip (`failure.kind` is `conflict`): the git-tree Artifact of that tip, the base the step that made the subject is reopened on. */
  base?: string
}

interface CriteriaRequest {
  capability: string
  /** The criteria name the Workflow file gives. */
  name: string
  /** The Work's input Artifact, if any (a task naming a repository, ...). */
  input?: string
  operatorId: string
}

export interface VerifierPort {
  ref: string
  version: string
  capabilities: readonly string[]
  /** Subject Artifact kinds it can judge; anything else is an `error` verdict, never a pass. */
  accepts: readonly string[]
  /** Pin the named criteria for one Work at admission, as an Artifact; throws to refuse admission. */
  criteria(request: CriteriaRequest): Promise<string>
  verify(request: VerifyRequest): Promise<VerifyResult>
  /** A digest of what a verdict of this verifier depends on besides the subject and criteria (its configuration, the System release); recorded with each verdict, so the Host can tell a verdict of another environment. Absent, or undefined: the verdict depends on none and records none (a key the previous release does not know would stop it reading the record after a revert). */
  environment?(): string | undefined
  /** How many runs of this verifier go at once on the machine (the Host's check slots); absent: no limit. */
  maxConcurrentChecks?: number
  /** Whether the process of a run is confirmed gone: what settles a lost run, which until then keeps its check slot. Absent: never confirmed. */
  gone?(attemptId: string): Promise<boolean>
}

/**
 * One external effect, identified by `operationId` (stable for a Work, step
 * and subject). A provider applies it at most once per operation: before any
 * retry after an unknown outcome, the controller calls `reconcile`, which
 * only reads (ADR-0004 decision 10, MVP-03).
 */
export interface EffectIntent {
  operationId: string
  workId: string
  stepId: string
  capability: string
  /** The exact Artifact ID the effect publishes. */
  subject: string
  params: Record<string, string | number | boolean>
  /** The verify steps the effect requires, with their pinned criteria: what a provider runs again on a commit it makes, such as a merge. */
  required?: { capability: string; criteria: string; verifier?: { ref: string; version: string } }[]
  /** The merge commit (a git-tree Artifact) an operator approved after the provider held it (`EffectOutcome.held`): that commit goes in without a re-check. An approval of another commit is none. */
  approvedMerge?: string
  /** ADR-0027 decision 2: the merge commit (a git-tree Artifact, parent the base's tip) the checks step checked and a required verdict names first in its evidence. Pushed as it is while the base's tip is still its parent; any other tip is merged and checked again. */
  checkedMerge?: string
  /** tr-1: the existing tests the published change modified or deleted, from the Work record (not part of the recorded intent); a provider that writes a description lists them. Absent when the record holds no list for the subject, empty when the change touched no test. */
  changedTests?: { path: string; change: 'modified' | 'deleted'; reason: string }[]
}

export interface EffectOutcome {
  state: 'applied' | 'failed'
  /** Set only on a `failed` outcome the remote observed as a refusal that a new change on a newer base can fix; `detail.base` is then the git-tree Artifact of the base tip. Never set for an unknown outcome or other failures. */
  rejected?: 'conflict' | 'merge-check' | 'build-output'
  /** Set on a `failed` outcome that holds the Work: the merge commit (a git-tree Artifact) that needs an operator's Approval, because its re-check was inconclusive or its verifier changed since admission. Nothing was published. */
  held?: string
  /** Why the publish failed, as fields (failure.ts): a conflict, or the failed check on the merge; recorded with the effect-observed event. */
  failure?: FailureFields
  /** The marker of an Outside failure (`conflict`); recorded as `failure.kind`. */
  cause?: PortCause
  reason: string
  /** What the remote side now holds, such as a branch, commit and pull request. */
  detail: Record<string, string>
}

export type Reconciled =
  | { state: 'applied'; reason: string; detail: Record<string, string> }
  | { state: 'absent'; reason: string }
  | { state: 'unknown'; reason: string }

export interface EffectPort {
  ref: string
  version: string
  capabilities: readonly string[]
  /** Subject Artifact kinds it can publish. */
  accepts: readonly string[]
  /** Refuse admission for parameters or a configuration it cannot honour. */
  validate(capability: string, params: EffectIntent['params']): void
  /** Why this intent needs an operator's approval, or `undefined` when it is routine. */
  approval(intent: EffectIntent): string | undefined
  apply(intent: EffectIntent): Promise<EffectOutcome>
  reconcile(intent: EffectIntent): Promise<Reconciled>
}

export interface Route<P> {
  selected?: P
  candidates: { ref: string; selected: boolean; reason: string }[]
  /** Some port is capable, but none has a free slot: the step waits for one instead of failing. */
  full?: boolean
  /** Every capable Account with a free slot is over its quota ceiling: the step waits (until `resetsAt`, if known) without failing. */
  quotaWait?: { resetsAt?: string }
  /** Item psi-1: the Host is under CPU pressure (percent): no Account is asked, the step waits without failing. */
  cpuWait?: { percent: number }
}

const add = <P>(list: P[], port: P): (() => void) => {
  list.push(port)
  return () => {
    list.splice(list.indexOf(port), 1)
  }
}

/** The Runtime an Account's ref names: its first part (`antigravity` of `antigravity/2`). */
const runtimeOfRef = (ref: string): string => ref.split('/')[0]!

export class Capabilities {
  /** The Host's slots (the Host sets it at start): the merge queue's re-check takes its check slots here. */
  slots: Slots = new Slots(this)
  private readonly workers: WorkerPort[] = []
  private readonly listings: AccountListing[] = []
  private readonly verifiers: VerifierPort[] = []
  private readonly effects: EffectPort[] = []

  registerWorker(port: WorkerPort): () => void {
    return add(this.workers, port)
  }

  /** List an Account that is not a Worker (yet), such as one still registering or refused; its Worker, once registered, supplies the fields it knows. */
  registerListing(listing: AccountListing): () => void {
    return add(this.listings, listing)
  }

  /** Every Account, in listing order and then registration order, with its status and version, and no quota read: the Worker's own `status()` and `version()` over those of a listing of the same ref. */
  async statuses(): Promise<Omit<AccountView, 'quota'>[]> {
    return Promise.all(
      this.refs().map(async (ref) => {
        const { listing, worker } = this.sources(ref)
        const base = listing ? await listing.status() : undefined
        const own = worker
          ? await (worker.status?.() ?? { runtime: 'unknown', available: true, reason: 'registered', capabilities: [...worker.capabilities] })
          : undefined
        const version = await (worker?.version ? worker.version() : listing?.version?.())
        return { ...base, ...own, ref, ...(version !== undefined ? { version } : {}) } as Omit<AccountView, 'quota'>
      }),
    )
  }

  /**
   * Every Account as `system workers` shows it: `statuses()` and the quota of each, from the Worker's `quota()` over a listing's. The quotas are read first,
   * so an Account whose read failed with an authentication error is then listed as signed out (authgate-1).
   */
  async accounts(): Promise<AccountView[]> {
    const quotas = await Promise.all(this.refs().map((ref) => this.quotaOf(ref)))
    return (await this.statuses()).map((status, i) => ({ ...status, quota: quotas[i]! }))
  }

  /** One Account's quota, from its Worker's `quota()` or else its listing's; the cache and the readers' own timeouts bound the read, and none sends a model turn. */
  async quotaOf(ref: string, fresh?: boolean): Promise<QuotaReading> {
    const { listing, worker } = this.sources(ref)
    const read = worker?.quota ? () => worker.quota!(fresh) : listing?.quota ? () => listing.quota!(fresh) : undefined
    if (!read) return { unreadable: 'this account has no quota reader' }
    return read().catch(() => ({ unreadable: 'the quota read failed' }))
  }

  private refs(): string[] {
    return [...new Set([...this.listings.map((l) => l.ref), ...this.workers.map((w) => w.ref)])]
  }

  private sources(ref: string) {
    return { listing: this.listings.find((l) => l.ref === ref), worker: this.workers.find((w) => w.ref === ref) }
  }

  registerVerifier(port: VerifierPort): () => void {
    return add(this.verifiers, port)
  }

  registerEffect(port: EffectPort): () => void {
    return add(this.effects, port)
  }

  available(): AvailableCapabilities {
    return {
      workers: new Set(this.workers.flatMap((w) => w.capabilities)),
      verifiers: new Set(this.verifiers.flatMap((v) => v.capabilities)),
      effects: new Set(this.effects.flatMap((e) => e.capabilities)),
    }
  }

  /**
   * The Worker for a step: capable (every capability needed), allowed and, when `free` is given, with a free slot; every candidate's reason is kept.
   * Among those, `rankByHeadroom` over `readings` (the quota of each Account that has one, read by the caller): the most headroom, unreadable and quota-less Accounts last;
   * ties, those Accounts included, go to the fewest `attempts` that UTC day, then registration order. Without readings that is the first registered.
   * `only`: the one Worker allowed (`system work submit --worker`, or a takeover by `system work retry --worker`).
   * `limited`: Accounts that just failed an attempt on quota or credits are passed over (reason `limited: ...`), and the step waits when no other is left.
   * `otherThan`: the Providers the steps named by the step's `preferOtherProvider` were dispatched to; while an Account of another Provider can take the step now, the choice is among those alone.
   * Capable Workers but none free: `selected` is absent and `full` is set. All free ones over the ceiling: `selected` is absent and `quotaWait` is set.
   */
  routeWorker(
    needs: readonly string[],
    only?: string,
    free?: (worker: WorkerPort) => boolean,
    readings: ReadonlyMap<string, QuotaReading> = new Map(),
    limited: ReadonlySet<string> = new Set(),
    attempts: ReadonlyMap<string, number> = new Map(),
    excluded: ReadonlySet<string> = new Set(),
    /** route-1: the step failed retryable earlier on these Accounts and Runtimes (`runtimes` maps each capable Account to its Runtime). */
    failed?: { accounts: ReadonlySet<string>; runtimes: ReadonlySet<string>; runtimeOf: ReadonlyMap<string, string> },
    otherThan: ReadonlySet<string> = new Set(),
  ): Route<WorkerPort> {
    const rankable = this.rankable(needs, only, free)
    // lockkind-3: a locked Account's Runtime (the first part of its ref) is paused as a whole, whichever Accounts the step could use.
    const lockedBy = new Map<string, string>()
    for (const [ref, reading] of readings) if ('unreadable' in reading && reading.locked) lockedBy.set(runtimeOfRef(ref), ref)
    const paused = (w: WorkerPort) => {
      const locker = lockedBy.get(runtimeOfRef(w.ref))
      return locker !== undefined && locker !== w.ref
    }
    const passedOver = rankable.filter((w) => limited.has(w.ref) || paused(w))
    const rank = (ws: WorkerPort[]) =>
      rankByHeadroom(
        ws.map((w) => ({
          ref: w.ref,
          attempts: attempts.get(w.ref) ?? 0,
          reading: readings.get(w.ref),
          ceiling: w.quotaCeilingPercent ?? DEFAULT_QUOTA_CEILING_PERCENT,
        })),
      )
    const pool = rankable.filter((w) => !limited.has(w.ref) && !excluded.has(w.ref) && !paused(w))
    // route-1: an Account of a Runtime that did not fail the step, then one that did not fail it itself, then the rest.
    const tierOf = (w: WorkerPort) => {
      if (!failed) return 0
      const runtime = failed.runtimeOf.get(w.ref)
      if (!(runtime && failed.runtimes.has(runtime)) && !failed.accounts.has(w.ref)) return 0
      return failed.accounts.has(w.ref) ? 2 : 1
    }
    const choose = (from: WorkerPort[]) => {
      if (failed)
        for (const tier of [0, 1, 2]) {
          const ranked = rank(from.filter((w) => tierOf(w) === tier))
          if (ranked.selected) return ranked
        }
      return rank(from)
    }
    // Another Provider first: the choice among the Accounts of the others, when one of them can take the step now.
    const others = otherThan.size ? pool.filter((w) => !(w.provider !== undefined && otherThan.has(w.provider))) : []
    const apart = others.length && others.length < pool.length ? choose(others) : undefined
    const ranking = apart?.selected ? apart : choose(pool)
    const named = [...otherThan].sort().join(', ')
    const otherPreferred = (w: WorkerPort) =>
      apart?.selected && !others.includes(w) ? `capable; an Account of another Provider than ${named} preferred` : undefined
    // The step went to a Provider it prefers not to share: the record says so.
    const sameProvider = (w: WorkerPort) =>
      w.provider !== undefined && otherThan.has(w.provider) ? `; no Account of another Provider than ${named} could take the step` : ''
    let full = false
    const candidates = this.workers.map((w) => {
      const missing = needs.filter((c) => !w.capabilities.includes(c))
      if (only !== undefined && w.ref !== only) return { ref: w.ref, selected: false, reason: `only ${only} is allowed` }
      if (missing.length) return { ref: w.ref, selected: false, reason: `lacks ${missing.join(', ')}` }
      if (!rankable.includes(w)) {
        full = true
        return { ref: w.ref, selected: false, reason: 'capable; no free slot' }
      }
      if (paused(w)) return { ref: w.ref, selected: false, reason: `unavailable: ${lockedBy.get(runtimeOfRef(w.ref))} of the same Runtime is locked` }
      if (excluded.has(w.ref)) return { ref: w.ref, selected: false, reason: 'failed earlier on this step (toolchain/adapter/site)' }
      if (limited.has(w.ref)) return { ref: w.ref, selected: false, reason: 'limited: out of credits or quota (read again later)' }
      const reason = ranking.reasons[w.ref] ?? otherPreferred(w) ?? 'capable'
      const tier = tierOf(w)
      if (ranking.selected !== w.ref && tier > 0 && failed)
        return {
          ref: w.ref,
          selected: false,
          reason: tier === 2 ? 'failed earlier on this step (retryable)' : `Runtime ${failed.runtimeOf.get(w.ref)} failed earlier on this step (retryable)`,
        }
      return ranking.selected === w.ref ? { ref: w.ref, selected: true, reason: reason + sameProvider(w) } : { ref: w.ref, selected: false, reason }
    })
    const selected = rankable.find((w) => w.ref === ranking.selected)
    return {
      selected,
      candidates,
      ...(!selected && ranking.waitUntil
        ? { quotaWait: ranking.waitUntil }
        : !selected && passedOver.length
          ? { quotaWait: {} }
          : !selected && full
            ? { full }
            : {}),
    }
  }

  /** The Workers `routeWorker` ranks: capable, allowed, and with a free slot when `free` is given. */
  rankable(needs: readonly string[], only?: string, free?: (worker: WorkerPort) => boolean): WorkerPort[] {
    return this.workers.filter((w) => (only === undefined || w.ref === only) && needs.every((c) => w.capabilities.includes(c)) && (!free || free(w)))
  }

  /** The Workers of the Runtimes the given Workers belong to (lockkind-3: a lock on any of them pauses the Runtime). */
  ofRuntimesOf(workers: readonly WorkerPort[]): WorkerPort[] {
    const runtimes = new Set(workers.map((w) => runtimeOfRef(w.ref)))
    return this.workers.filter((w) => runtimes.has(runtimeOfRef(w.ref)))
  }

  /** The Worker (Account) of a ref. */
  workerFor(ref: string): WorkerPort | undefined {
    return this.workers.find((w) => w.ref === ref)
  }

  verifierFor(ref: string): VerifierPort | undefined {
    return this.verifiers.find((v) => v.ref === ref)
  }

  /** The operation `method` of the Worker `ref`: its Runtime's sign-in or recheck; refused by name when the Account is not registered, or its Runtime has none. */
  async operateOn<T>(ref: string, what: 'sign-in' | 'recheck', call: (worker: WorkerPort) => Promise<T> | undefined): Promise<T> {
    const worker = this.workerFor(ref)
    if (!worker) {
      const { listing } = this.sources(ref)
      if (!listing) throw new Error(`${ref} is not a registered Account (system workers)`)
      const status = await listing.status()
      throw new Error(`${ref} is not registered: ${status.reason}`)
    }
    const pending = call(worker)
    if (!pending) throw new Error(`${what} is not supported by runtime ${(await this.statuses()).find((s) => s.ref === ref)?.runtime ?? 'unknown'}`)
    return pending
  }

  workerRefs(): string[] {
    return this.workers.map((w) => w.ref)
  }

  routeVerifier(capability: string): Route<VerifierPort> {
    return route(this.verifiers, [capability])
  }

  routeEffect(capability: string): Route<EffectPort> {
    return route(this.effects, [capability])
  }
}

function route<P extends { ref: string; capabilities: readonly string[] }>(ports: readonly P[], needs: readonly string[]): Route<P> {
  let selected: P | undefined
  const candidates = ports.map((port) => {
    const missing = needs.filter((c) => !port.capabilities.includes(c))
    if (missing.length) return { ref: port.ref, selected: false, reason: `lacks ${missing.join(', ')}` }
    if (selected) return { ref: port.ref, selected: false, reason: `capable; ${selected.ref} registered first` }
    selected = port
    return { ref: port.ref, selected: true, reason: `provides ${needs.join(', ')}` }
  })
  return { selected, candidates }
}
