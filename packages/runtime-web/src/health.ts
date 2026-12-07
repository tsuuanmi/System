/**
 * The per-Account circuit breaker of the `web` Runtime (WW6d, PROP-0005): a durable state in the Account's directory
 * (`state.json`), moved by the outcome of each attempt. A sign-in wall or a challenge quarantines the Account at once and only
 * a recheck (recheck.ts) leads out; a site error or a suspected rate limit cools it down for a while and a success clears
 * that. A failure the Host explains (Chrome did not start, a page timeout under load, anything before the browser reached the
 * Site) never changes it, and no timeout counts, so the Host's load needs no reading. While not `ready` the Account offers no capability, so routing skips it as it does any unavailable
 * Worker, and `system workers` shows the state and what to do. Each state change is noticed once.
 */
import { chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { ProviderErrorKind } from './driver/index.ts'
import type { WorkerPort } from '@system/work/contract'

export type HealthState = 'ready' | 'cooling' | 'needs-sign-in' | 'challenged'

interface HealthRecord {
  schema: 'web-account@1'
  state: HealthState
  /** What moved the Account to this state, in words. */
  reason?: string
  /** When it entered this state (ISO time). */
  since: string
  /** While cooling: when it is eligible again. */
  cooldownUntil?: string
  /** Site errors in a row, cleared by a success; the cooldown grows with it. */
  consecutive: number
  /** Consecutive `ui_drift` failures since the last success or other failure. */
  driftConsecutive?: number
  /** When the last site error that counted was recorded (ISO time): attempts that started before it belong to the same incident. */
  lastSiteError?: string
  lastSuccess?: string
  /** The last notice given: the state it announced, when, and its text. */
  lastNotice?: { state: HealthState; at: string; text: string }
}

export interface HealthSettings {
  /** Cooldown after the 1st, 2nd... consecutive site error, in seconds; the last one repeats. */
  cooldownSeconds: number[]
  /** Consecutive `ui_drift` failures that move the Account to `cooling`. */
  driftFailures: number
}

export const HEALTH_DEFAULTS: HealthSettings = { cooldownSeconds: [120, 300, 900, 3600], driftFailures: 3 }

/** What an attempt ended with, as far as the Account's state is concerned. */
export interface Failure {
  /** The stage the evidence names as failed. */
  failedStage?: string
  /** The kind of the driver's error that ended the attempt, when one did. */
  kind?: ProviderErrorKind
  /** Whether the browser got as far as opening the Site (its `open` stage began). */
  reachedSite: boolean
}

/**
 * The state a failure puts the Account in, or undefined when it says nothing about the Account: anything before the Site was
 * reached is the Host's, and a timeout says nothing. It reads the driver's error kind, never its words.
 */
export function classify(failure: Failure): Exclude<HealthState, 'ready'> | undefined {
  if (!failure.reachedSite || failure.failedStage === 'launch') return undefined
  if (failure.kind === 'challenge') return 'challenged'
  if (failure.kind === 'reauth_required') return 'needs-sign-in'
  if (failure.kind === 'overloaded' || failure.kind === 'quota_exhausted' || failure.kind === 'ui_drift') return 'cooling'
  return undefined
}

const SCHEMA = 'web-account@1'
/** N-1: the record's name before ADR-0026, which the previous release wrote; remove it (and its read below) in the release after the one that ships ADR-0026. */
const PREVIOUS_SCHEMA = 'chatgpt-web-account@1'
const STATES: readonly string[] = ['ready', 'cooling', 'needs-sign-in', 'challenged']
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

interface HealthOptions {
  now?: () => number
  /** Where a notice goes: the Host's log. */
  log?: (line: string) => void
  settings?: HealthSettings
}

export class AccountHealth {
  private data: HealthRecord
  private readonly file: string
  private readonly dir: string
  readonly ref: string
  private readonly now: () => number
  private readonly log: (line: string) => void
  private readonly settings: HealthSettings

  /** `dir` is the Account's directory; its `state.json` is read here, and a missing, corrupt or foreign one is a ready Account. */
  constructor(dir: string, ref: string, options: HealthOptions = {}) {
    this.dir = dir
    this.ref = ref
    this.file = join(dir, 'state.json')
    this.now = options.now ?? Date.now
    this.log = options.log ?? (() => {})
    this.settings = options.settings ?? HEALTH_DEFAULTS
    this.data = this.read() ?? { schema: SCHEMA, state: 'ready', since: new Date(this.now()).toISOString(), consecutive: 0 }
  }

  private read(): HealthRecord | undefined {
    let raw: string
    try {
      raw = readFileSync(this.file, 'utf8')
    } catch {
      return undefined
    }
    try {
      const found = JSON.parse(raw) as Omit<HealthRecord, 'schema'> & { schema: string }
      const known = found?.schema === SCHEMA || found?.schema === PREVIOUS_SCHEMA
      const validCooldown = found?.state !== 'cooling' || (typeof found.cooldownUntil === 'string' && Number.isFinite(Date.parse(found.cooldownUntil)))
      if (known && STATES.includes(found.state) && typeof found.since === 'string' && Number.isInteger(found.consecutive) && validCooldown) {
        return { ...found, schema: SCHEMA }
      }
    } catch {
      // Fall through to drop the unreadable record.
    }
    this.log(`${this.ref}: dropped malformed state record in ${this.file}`)
    return undefined
  }

  get record(): Readonly<HealthRecord> {
    return this.data
  }

  /** Why the Account is not eligible now, with what to do; undefined when it is. A cooldown that has ended ends here. */
  unavailable(): string | undefined {
    if (this.data.state === 'cooling' && this.now() >= Date.parse(this.data.cooldownUntil!)) this.enter('ready', undefined, 'ready again after its cooldown')
    return this.data.state === 'ready' ? undefined : this.describe()
  }

  private describe(): string {
    const { state, reason, since, cooldownUntil } = this.data
    const when = hhmm(Date.parse(since))
    const login = `run \`system workers login ${this.ref} --remote\`, then \`system workers recheck ${this.ref}\``
    if (state === 'needs-sign-in') return `needs sign-in since ${when}: ${login}`
    if (state === 'challenged') return `challenged since ${when}: pass the check by hand in the viewer: ${login}`
    return `cooling down since ${when} after ${reason}, until ${hhmm(Date.parse(cooldownUntil!))}; it ends by itself`
  }

  /** Whether an attempt that started at `startedAt` was already running when the last site error was recorded: it says nothing new about the Site. */
  private sameIncident(startedAt: number): boolean {
    return this.data.lastSiteError !== undefined && startedAt < Date.parse(this.data.lastSiteError)
  }

  /**
   * An attempt that started at `startedAt` succeeded: the site works, so a cooldown and the count of errors end. A quarantine
   * stays: only a recheck leaves it. One that was already running when the site error was recorded ends nothing.
   */
  success(startedAt: number = this.now()): void {
    const at = new Date(this.now()).toISOString()
    this.unavailable()
    if (this.sameIncident(startedAt)) {
      this.data = { ...this.data, lastSuccess: at }
      return this.save()
    }
    this.data = { ...this.data, consecutive: 0, driftConsecutive: 0, lastSuccess: at }
    if (this.data.state === 'cooling') this.enter('ready', undefined, 'ready again after a success')
    else this.save()
  }

  /** An attempt that started at `startedAt` failed: the state it leads to, if any. Site errors of attempts that ran at the same time count once. */
  failure(failure: Failure, startedAt: number = this.now()): void {
    const to = classify(failure)
    if (!to) {
      if (failure.reachedSite && failure.failedStage !== 'launch' && this.data.driftConsecutive) {
        this.data = { ...this.data, driftConsecutive: 0 }
        this.save()
      }
      return
    }
    this.unavailable()
    if (to === 'cooling') {
      if (this.sameIncident(startedAt)) return
      const driftConsecutive = failure.kind === 'ui_drift' ? (this.data.driftConsecutive ?? 0) + 1 : 0
      if (failure.kind === 'ui_drift' && driftConsecutive < this.settings.driftFailures) {
        this.data = { ...this.data, driftConsecutive }
        return this.save()
      }
      const lastSiteError = new Date(this.now()).toISOString()
      const consecutive = this.data.consecutive + 1
      const seconds = this.settings.cooldownSeconds[Math.min(consecutive - 1, this.settings.cooldownSeconds.length - 1)] ?? 120
      this.data = {
        ...this.data,
        consecutive,
        driftConsecutive,
        lastSiteError,
        cooldownUntil: new Date(this.now() + seconds * 1000).toISOString(),
      }
      // A quarantine is not softened by a cooldown.
      if (this.data.state === 'needs-sign-in' || this.data.state === 'challenged') return this.save()
      const reason =
        failure.kind === 'ui_drift' ? 'the page no longer fits the map' : failure.kind === 'quota_exhausted' ? 'a suspected rate limit' : 'a site error'
      this.enter('cooling', reason)
    } else {
      this.data = { ...this.data, driftConsecutive: 0 }
      this.enter(to, to === 'challenged' ? 'a challenge' : 'a sign-in wall')
    }
  }

  /** The recheck passed: ready, whatever state it was in. */
  recheckPassed(): void {
    this.data = { ...this.data, consecutive: 0, driftConsecutive: 0 }
    if (this.data.state === 'ready') this.save()
    else this.enter('ready', undefined, 'ready again: the recheck passed')
  }

  /** Move to `state`; a change is noticed once (a log line and `lastNotice`), the same state seen again is not. */
  private enter(state: HealthState, reason: string | undefined, ready?: string): void {
    if (this.data.state === state) return this.save()
    const since = new Date(this.now()).toISOString()
    const { reason: _reason, cooldownUntil, ...rest } = this.data
    this.data = { ...rest, state, since, ...(reason ? { reason } : {}), ...(state === 'cooling' ? { cooldownUntil } : {}) }
    const text = state === 'ready' ? ready! : this.describe()
    this.data.lastNotice = { state, at: since, text }
    this.save()
    this.log(`${this.ref}: ${text}`)
  }

  private writing: Promise<void> = Promise.resolve()

  /** Resolves when every save so far has reached the disk (or failed: the state stays in memory). */
  settled(): Promise<void> {
    return this.writing
  }

  /** Atomic, owner-only, in the order saved. A disk that cannot be written must not end an attempt: the state stays in memory. */
  private save(): void {
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      chmodSync(this.dir, 0o700)
    } catch (error) {
      this.log(`${this.ref}: cannot write ${this.file}: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    const text = JSON.stringify(this.data, null, 2)
    this.writing = this.writing
      .then(() => writeFileAtomic(this.file, text, { mode: 0o600 }))
      .catch((error) => this.log(`${this.ref}: cannot write ${this.file}: ${error instanceof Error ? error.message : String(error)}`))
  }
}

/**
 * The Worker as routing sees it: while `unavailable` gives a reason (its Account is not ready, a sign-in holds its browser) it
 * offers no capability, so it is skipped and `available()` leaves its capabilities out; it stays registered for a Work that names it.
 */
export function unavailableWorker(port: WorkerPort, unavailable: () => string | undefined): WorkerPort {
  return Object.create(port, { capabilities: { get: () => (unavailable() ? [] : port.capabilities), enumerable: true } }) as WorkerPort
}
