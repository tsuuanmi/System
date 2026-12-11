/**
 * Quota readers, the shared part: how much of an account's 5-hour and weekly window is used, and when each resets.
 *
 * An owner-approved selective port from System 1 (`/home/tan/workspaces/system-agents`, commit
 * `15e2bd5`), from two files only (Claude Code's `get_usage`, Codex's `account/rateLimits/read`).
 * System 1's ledger, pools, reservations and per-model windows are not ported.
 *
 * Each vendor's reader is its own module in [quota/](quota/): `claude-code.ts`, `codex.ts`, `antigravity.ts`. They plug into
 * this module: the report types, one JSON Schema compiler (`compileSchema`/`schemaError`), the window builders (`windowOf`, `report`), the
 * probe process (`exchange`, `cliVersionOf`), the failure shape (`failed`, `retryAfterOf`) and the cache (`createQuotaCache`).
 * This module imports no vendor module; adapters (`adapters/<runtime>.ts`) pick the reader of their Runtime.
 *
 * No reader runs a model turn (but the Claude Code probe, ss-5). An answer is readable or `unreadable` as a whole: one malformed
 * entry or an answer that does not match the reader's JSON Schema is never a guess. The CLI's version is
 * not a gate (Item q-1): it is probed and kept beside a reading as `cliVersion`, evidence only.
 */
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { CLOCKS } from '@system/work/contract'
import { isSignedOut } from './vendor-text.ts'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'

export interface QuotaWindow {
  /** 0 to 100. */
  percentUsed: number
  /** ISO time; absent when the reset is not believed. */
  resetsAt?: string
}
export type QuotaWindowName = 'five_hour' | 'seven_day'
export type QuotaReport =
  | {
      observedAt: string
      windows: { five_hour?: QuotaWindow; seven_day?: QuotaWindow }
      source?: 'rate_limit_event' /** The CLI's version when probed: evidence, never a gate. */
      cliVersion?: string
    }
  | {
      unreadable: string /** The read failed with an authentication error: the Account is signed out until a later read succeeds (authgate-1). */
      signedOut?: true
      locked?: true /** The provider locked the Account (lockkind-3). */
      /** A `retry-after` the provider gave, in milliseconds: the cache does not read again before it. */
      retryAfterMs?: number
    }

/** Why `get_usage` has no plan limits (a `setup-token` token without the profile scope); the cache falls back to attempt events only for it. */
export const NO_PLAN_LIMITS = 'no plan limits: API key, third-party provider or no profile scope'

/** One window as a `rate_limit_event` of an attempt tells it. */
export interface QuotaEvent extends QuotaWindow {
  window: QuotaWindowName
}

const ajv = new Ajv2020({ strict: true, allErrors: false, validateFormats: false })
/** Compile a reader's JSON Schema (Draft 2020-12). */
export const compileSchema = (schema: object): ValidateFunction => ajv.compile(schema)
/** The schema error of an answer, or undefined when it matches. */
export function schemaError(validate: ValidateFunction, answer: unknown, label: string): string | undefined {
  if (validate(answer)) return undefined
  return `its ${label} answer does not match the checked schema: ${ajv.errorsText(validate.errors, { dataVar: 'answer' })}`.slice(0, 300)
}

/** A reset time further than this from the reading is not believed (System 1's PLAUSIBLE_MS). */
const PLAUSIBLE_MS = 400 * 86_400_000
export const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
/** Above this a Unix time is in milliseconds, not seconds. */
export const SECONDS_LIMIT = 1e11
const MAX_LINE = 1 << 20
/** How long a reader waits for a CLI's next output is an idle bound (`CLOCKS.quotaReadIdleMs`, `quotaProbeIdleMs`), restarted by each chunk, never a total time; the row's `quota.readIdleMs` replaces both. A read gone quiet is "quota unknown" (`unreadable`), which ranks last and never stops a step from being admitted. */
/** The first semantic version (with its prerelease) in a `--version` line: the CLIs wrap it in words that change between releases. */
const SEMVER = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/

export const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const round2 = (n: number) => Math.round(n * 100) / 100
export const isShare = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100

/** The reset as an ISO time when it is believed; dropped (undefined) when already past at 100% or too far from `observedAt`. */
function believedReset(reset: number, percentUsed: number, observedAt: number): string | undefined {
  if (!Number.isFinite(reset)) return undefined
  if (percentUsed >= 100 && reset <= observedAt) return undefined
  if (Math.abs(reset - observedAt) > PLAUSIBLE_MS) return undefined
  return new Date(reset).toISOString()
}
export function windowOf(percentUsed: number, reset: number | undefined, observedAt: number): QuotaWindow {
  const percent = round2(percentUsed)
  const resetsAt = reset === undefined ? undefined : believedReset(reset, percent, observedAt)
  return { percentUsed: percent, ...(resetsAt ? { resetsAt } : {}) }
}
export const report = (windows: Partial<Record<QuotaWindowName, QuotaWindow>>, observedAt: number): QuotaReport =>
  Object.keys(windows).length === 0 ? { unreadable: 'it reports neither five_hour nor seven_day' } : { observedAt: new Date(observedAt).toISOString(), windows }

/** The host variables an account's reader keeps; credentials come only from the account. */
const KEEP = ['PATH', 'LANG', 'LC_ALL', 'TZ']
export function env(own: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...own }
  for (const key of KEEP) if (process.env[key]) out[key] = process.env[key]!
  return out
}

export interface ReadOptions {
  /** The DSH subprocess service: every process a reader starts is spawned, and ended, through it. */
  subprocess: SubprocessRuntime
  command: string
  signal?: AbortSignal
  /** How long to wait for the CLI's next output (idle, not total); default `CLOCKS.quotaReadIdleMs`. */
  timeoutMs?: number
  /** The clock for `observedAt`, in milliseconds. */
  now?: () => number
}

export type Outcome = { value: unknown } | { fail: string; retryAfterMs?: number }

export interface ExchangeOptions {
  subprocess: SubprocessRuntime
  command: string
  args: string[]
  env: Record<string, string>
  cwd: string
  start: Record<string, unknown>[]
  /** Called for each JSON object line; returns the outcome once the answer has come. */
  onMessage(message: Record<string, unknown>, send: (message: Record<string, unknown>) => void): Outcome | undefined
  signal?: AbortSignal
  timeoutMs: number
}

/** Run `command args`, send `start`, read JSON lines until `onMessage` answers. Never throws; the process range is always ended. */
export function exchange(options: ExchangeOptions): Promise<Outcome> {
  return new Promise((resolve) => {
    let child: SubprocessHandle
    try {
      child = options.subprocess.spawn({
        argv: [options.command, ...options.args],
        cwd: options.cwd,
        env: options.env,
        graceMs: CLOCKS.quotaKillMs,
        stdio: { stdin: 'pipe', stdout: 'pipe', stderr: { maxBytes: 4096 } },
      })
    } catch (error) {
      resolve({ fail: `it could not be started: ${String((error as Error).message).slice(0, 200)}` })
      return
    }
    let settled = false
    let buffered = ''
    const send = (message: Record<string, unknown>) => {
      child.stdin?.write(`${JSON.stringify(message)}\n`)
    }
    const finish = (outcome: Outcome) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', stopped)
      child.stdin?.end()
      child.terminate()
      resolve(outcome)
    }
    const stopped = () => finish({ fail: 'the read was stopped' })
    // An idle bound: each chunk of output restarts it, so a CLI that is answering slowly under load is waited for.
    let timer: NodeJS.Timeout
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(() => finish({ fail: `the read timed out: no output for ${options.timeoutMs} ms` }), options.timeoutMs)
    }
    arm()
    child.stdin?.on('error', () => undefined)
    child.done.then(
      (outcome) => finish({ fail: `its output ended before it answered (exit ${outcome.exitCode ?? outcome.signal ?? 'unknown'})` }),
      (error: Error) => finish({ fail: `it could not be started: ${String(error.message).slice(0, 200)}` }),
    )
    child.stdout?.on('data', (chunk: Buffer | string) => {
      if (!settled) arm()
      buffered += chunk.toString()
      let end = buffered.indexOf('\n')
      while (end >= 0 && !settled) {
        const line = buffered.slice(0, end).trim()
        buffered = buffered.slice(end + 1)
        end = buffered.indexOf('\n')
        if (!line) continue
        let message: unknown
        try {
          message = JSON.parse(line)
        } catch {
          finish({ fail: 'it wrote a line that is not JSON' })
          return
        }
        if (!isRecord(message)) {
          finish({ fail: 'it wrote a line that is not a JSON object' })
          return
        }
        const outcome = options.onMessage(message, send)
        if (outcome) {
          finish(outcome)
          return
        }
      }
      if (buffered.length > MAX_LINE) finish({ fail: `it wrote a line longer than ${MAX_LINE} bytes` })
    })
    if (options.signal?.aborted) {
      stopped()
      return
    }
    options.signal?.addEventListener('abort', stopped, { once: true })
    for (const message of options.start) send(message)
  })
}

/** `<command> --version` as its bare version, or why it is not one. Nothing but `--version` is spawned. */
async function versionOf(
  subprocess: SubprocessRuntime,
  command: string,
  cwd: string,
  own: Record<string, string>,
  idleMs: number,
  signal?: AbortSignal,
): Promise<{ version: string } | { raw: string }> {
  let child: SubprocessHandle
  try {
    child = subprocess.spawn({
      argv: [command, '--version'],
      cwd,
      env: env(own),
      graceMs: CLOCKS.quotaKillMs,
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: { maxBytes: 4096 } },
    })
  } catch (error) {
    return { raw: `could not run: ${String((error as Error).message).slice(0, 100)}` }
  }
  let out = ''
  let timer: NodeJS.Timeout | undefined
  let abort: (() => void) | undefined
  // The version is evidence only: a CLI quiet for the read's idle bound is "not read", not a fault.
  let quiet: () => void = () => undefined
  child.stdout?.on('data', (chunk: Buffer | string) => {
    if (out.length < 4096) out += chunk.toString()
    quiet()
  })
  const early = new Promise<{ raw: string }>((resolve) => {
    quiet = () => {
      clearTimeout(timer)
      timer = setTimeout(() => resolve({ raw: 'timed out' }), idleMs)
    }
    quiet()
    abort = () => resolve({ raw: 'stopped' })
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
  try {
    const ended = child.done.then(
      () => 'ended' as const,
      (error: Error) => ({ raw: `could not run: ${String(error.message).slice(0, 100)}` }),
    )
    const first = await Promise.race([ended, early])
    if (first === 'ended') {
      // Let the pipe deliver what was written before the exit.
      await new Promise((resolve) => setImmediate(resolve))
      const line = out.trim().split('\n')[0] ?? ''
      const match = SEMVER.exec(line)
      return match ? { version: match[0] } : { raw: line.slice(0, 60) }
    }
    if (first.raw === 'timed out' || first.raw === 'stopped') child.terminate()
    return first
  } finally {
    clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
  }
}

/** The CLI's version as evidence beside a reading, never a gate; only a CLI that cannot be run stops the read. */
export async function cliVersionOf(
  subprocess: SubprocessRuntime,
  command: string,
  cwd: string,
  idleMs: number,
  signal?: AbortSignal,
): Promise<{ cliVersion?: string; failed?: string }> {
  const found = await versionOf(subprocess, command, cwd, {}, idleMs, signal)
  if ('version' in found) return { cliVersion: found.version }
  return found.raw.startsWith('could not run') ? { failed: `the CLI ${found.raw}` } : {}
}
/** Keep the evidence on a readable report. */
export const withVersion = (report: QuotaReport, cliVersion: string | undefined): QuotaReport =>
  cliVersion && 'windows' in report ? { ...report, cliVersion } : report
/** A `retry-after` in seconds from a provider error (a field `retryAfter`, `retry_after` or `retry-after`, or `retry-after: N` in its text), in milliseconds. */
export function retryAfterOf(error: unknown): number | undefined {
  const seconds = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value * 1000) : undefined)
  if (typeof error === 'string') {
    const m = /retry[- _]?after\D{0,3}(\d+(?:\.\d+)?)/i.exec(error)
    return m ? seconds(Number(m[1])) : undefined
  }
  if (!isRecord(error)) return undefined
  for (const holder of [error, isRecord(error.data) ? error.data : {}]) {
    for (const key of ['retryAfter', 'retry_after', 'retry-after']) {
      const found = seconds(holder[key])
      if (found) return found
    }
  }
  return typeof error.message === 'string' ? retryAfterOf(error.message) : undefined
}
export const failed = (outcome: { fail: string; retryAfterMs?: number }): QuotaReport => ({
  unreadable: outcome.fail,
  ...(isSignedOut(outcome.fail) ? { signedOut: true as const } : {}),
  ...(outcome.retryAfterMs ? { retryAfterMs: outcome.retryAfterMs } : {}),
})

// ---- cache ------------------------------------------------------------------------------------

export interface QuotaCache {
  get(): Promise<QuotaReport>
  /** Drop the cached reading; the next `get` reads again. A read in flight still resolves. */
  invalidate(): void
  /** Merge the windows an attempt's `rate_limit_event`s told; the expiry is not extended. */
  observe(events: ReadonlyArray<QuotaEvent>): void
}

export type Observed = { observedAt: number; windows: { five_hour?: QuotaWindow; seven_day?: QuotaWindow } }

/** `seed` is a saved event reading (after a restart); `persist` is handed each new one. */
/** `probe` (claude-code) is the smallest attempt that yields a reading; it runs at most once per `CLOCKS.quotaProbeStaleMs`, and a reading older than that, or none, is probed before a step is dispatched (ss-5), and its events are observed like an attempt's. */
export function createQuotaCache({
  read,
  ttlMs = CLOCKS.quotaTtlMs,
  now = Date.now,
  seed,
  persist,
  probe,
}: {
  read: () => Promise<QuotaReport>
  ttlMs?: number
  now?: () => number
  seed?: Observed
  persist?: (observed: Observed) => void
  probe?: () => Promise<QuotaEvent[]>
}): QuotaCache {
  let cached: { report: QuotaReport; expiresAt: number } | undefined
  let pending: Promise<QuotaReport> | undefined
  let probedAt: number | undefined
  /** What the attempts' events told last, kept apart from the cached report so it outlives the TTL. */
  let fromEvents: Observed | undefined
  // A saved window whose reset has passed is no longer true (it would keep the account over the ceiling); none left is no reading.
  if (seed) {
    const windows = Object.fromEntries(Object.entries(seed.windows).filter(([, w]) => !w.resetsAt || !(Date.parse(w.resetsAt) <= now())))
    if (Object.keys(windows).length) fromEvents = { observedAt: seed.observedAt, windows }
  }
  const eventReading = (from: Observed): QuotaReport => ({
    observedAt: new Date(from.observedAt).toISOString(),
    windows: { ...from.windows },
    source: 'rate_limit_event',
  })
  // get_usage has no plan limits: an attempt's events are the reading then.
  const noPlanLimits = (report: QuotaReport) => 'unreadable' in report && report.unreadable === NO_PLAN_LIMITS
  /** Fold events into what the attempts told last, and persist it; returns the time. */
  const merge = (events: ReadonlyArray<QuotaEvent>): number => {
    const at = now()
    const own: { five_hour?: QuotaWindow; seven_day?: QuotaWindow } = { ...fromEvents?.windows }
    for (const { window, percentUsed, resetsAt } of events) own[window] = { percentUsed, ...(resetsAt ? { resetsAt } : {}) }
    fromEvents = { observedAt: at, windows: own }
    persist?.(fromEvents)
    return at
  }
  /** Not before the provider's `retry-after`, nor before the reset of a window that is used up: a read cannot tell more earlier. */
  const notBefore = (report: QuotaReport): number => {
    if ('unreadable' in report) return report.retryAfterMs ? now() + report.retryAfterMs : 0
    let until = 0
    for (const w of Object.values(report.windows)) if (w.percentUsed >= 100 && w.resetsAt) until = Math.max(until, Date.parse(w.resetsAt))
    return until
  }
  return {
    get() {
      if (cached && now() < cached.expiresAt) return Promise.resolve(cached.report)
      pending ??= read()
        .then(async (report) => {
          let shown = fromEvents && noPlanLimits(report) ? eventReading(fromEvents) : report
          const missing = 'unreadable' in shown
          const old = 'windows' in shown && shown.source === 'rate_limit_event' && now() - Date.parse(shown.observedAt) > CLOCKS.quotaProbeStaleMs
          if (probe && (missing || old) && (probedAt === undefined || now() - probedAt >= CLOCKS.quotaProbeStaleMs)) {
            probedAt = now()
            try {
              const events = await probe()
              if (events.length) {
                merge(events)
                shown = eventReading(fromEvents!)
              }
            } catch {
              /* the Account stays as unreadable as before; a probe never fails a step */
            }
          }
          cached = { report: shown, expiresAt: Math.max(now() + ttlMs, notBefore(shown)) }
          return shown
        })
        .finally(() => {
          pending = undefined
        })
      return pending
    },
    invalidate() {
      cached = undefined
    },
    observe(events) {
      if (events.length === 0) return
      const at = merge(events)
      if (!cached) return
      if ('windows' in cached.report) {
        const windows: { five_hour?: QuotaWindow; seven_day?: QuotaWindow } = { ...cached.report.windows }
        for (const { window, percentUsed, resetsAt } of events) windows[window] = { percentUsed, ...(resetsAt ? { resetsAt } : {}) }
        cached = {
          report: {
            observedAt: new Date(at).toISOString(),
            windows,
            ...(cached.report.source ? { source: cached.report.source } : {}),
            ...(cached.report.cliVersion ? { cliVersion: cached.report.cliVersion } : {}),
          },
          expiresAt: cached.expiresAt,
        }
      } else if (noPlanLimits(cached.report)) cached = { report: eventReading(fromEvents!), expiresAt: cached.expiresAt }
    },
  }
}
