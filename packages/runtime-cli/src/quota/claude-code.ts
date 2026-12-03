/**
 * Claude Code's quota reader: the `get_usage` control request over stream-json, and the `rate_limit_event` of an attempt.
 * Claude Code 2.1.322: `get_usage` takes `{ subtype, skip_behaviors? }` and answers
 * `{ rate_limits_available: boolean, rate_limits: { five_hour, seven_day, ... } }`, each window
 * `{ utilization: number | null (0-100), resets_at: ISO 8601 | null }`; `rate_limit_event.rate_limit_info`
 * has `status`, `resetsAt` (Unix seconds), `rateLimitType` and `utilization` (a fraction), and
 * `unifiedWindows.{five_hour,seven_day}.{utilization,resetsAt,status}` (the same units), which carries both windows.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOCKS } from '@system/work/contract'
import {
  ISO,
  NO_PLAN_LIMITS,
  SECONDS_LIMIT,
  cliVersionOf,
  compileSchema,
  env,
  exchange,
  failed,
  isRecord,
  isShare,
  retryAfterOf,
  schemaError,
  windowOf,
  withVersion,
  report,
  type QuotaEvent,
  type QuotaReport,
  type QuotaWindow,
  type QuotaWindowName,
  type ReadOptions,
} from '../quota.ts'

/**
 * The JSON Schema (Draft 2020-12) of `get_usage`. An answer is readable when at least one 5-hour or weekly window
 * has a used share and a reset; every other entry is ignored. A window present but malformed is also refused.
 */
const CLAUDE_USAGE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  required: ['rate_limits'],
  properties: {
    rate_limits: {
      type: 'object',
      properties: { five_hour: { $ref: '#/$defs/window' }, seven_day: { $ref: '#/$defs/window' } },
      anyOf: [
        { required: ['five_hour'], properties: { five_hour: { $ref: '#/$defs/usedWindow' } } },
        { required: ['seven_day'], properties: { seven_day: { $ref: '#/$defs/usedWindow' } } },
      ],
    },
  },
  $defs: {
    window: {
      type: ['object', 'null'],
      properties: { utilization: { type: ['number', 'null'], minimum: 0, maximum: 100 }, resets_at: { type: ['string', 'null'] } },
    },
    usedWindow: {
      type: 'object',
      required: ['utilization', 'resets_at'],
      properties: { utilization: { type: 'number', minimum: 0, maximum: 100 }, resets_at: { type: 'string' } },
    },
  },
} as const
const claudeUsageValid = compileSchema(CLAUDE_USAGE_SCHEMA)

/** Claude Code's `get_usage` answer. Only `five_hour` and `seven_day` are read; every other entry is ignored unvalidated. */
export function quotaFromUsage(answer: unknown, observedAt: number): QuotaReport {
  if (!isRecord(answer)) return { unreadable: 'its get_usage answer is not an object' }
  if (typeof answer.rate_limits_available !== 'boolean') return { unreadable: 'its get_usage answer is not in the checked shape (no rate_limits_available)' }
  if (!answer.rate_limits_available) return { unreadable: NO_PLAN_LIMITS }
  const refused = schemaError(claudeUsageValid, answer, 'get_usage')
  if (refused) return { unreadable: refused }
  const limits = answer.rate_limits as Record<string, unknown>
  const windows: Partial<Record<QuotaWindowName, QuotaWindow>> = {}
  for (const name of ['five_hour', 'seven_day'] as const) {
    const entry = limits[name]
    if (entry === null || entry === undefined) continue
    if (!isRecord(entry)) return { unreadable: `its ${name} window is not an object` }
    const { utilization, resets_at: resetsAt } = entry
    if (utilization !== null && !isShare(utilization)) return { unreadable: `its ${name} utilization is not a percentage from 0 to 100` }
    let reset: number | undefined
    if (resetsAt !== null) {
      if (typeof resetsAt !== 'string' || !ISO.test(resetsAt) || !Number.isFinite(Date.parse(resetsAt)))
        return { unreadable: `its ${name} resets_at is not an ISO 8601 time` }
      reset = Date.parse(resetsAt)
    }
    if (utilization === null) continue
    windows[name] = windowOf(utilization, reset, observedAt)
  }
  return report(windows, observedAt)
}

/** One window of a `rate_limit_event`: a fraction in [0, 1], or `rejected` without a share (100%); anything else is skipped. */
function eventWindow(window: QuotaWindowName, entry: Record<string, unknown>, observedAt: number): QuotaEvent | undefined {
  const { utilization, resetsAt, status } = entry
  let percent: number
  if (typeof utilization === 'number' && Number.isFinite(utilization) && utilization >= 0 && utilization <= 1) percent = utilization * 100
  else if (status === 'rejected' && (utilization === undefined || utilization === null)) percent = 100
  else return undefined
  const reset = typeof resetsAt === 'number' && Number.isFinite(resetsAt) && Math.abs(resetsAt) <= SECONDS_LIMIT ? resetsAt * 1000 : undefined
  return { window, ...windowOf(percent, reset, observedAt) }
}

/**
 * A Claude Code stream line `{ type: 'rate_limit_event', rate_limit_info }` as its windows. In 2.1.322
 * `utilization` is a fraction and `resetsAt` Unix seconds; a share outside [0, 1] is never misread.
 * `unifiedWindows.{five_hour,seven_day}` are read first; the top-level fields tell `rateLimitType`'s
 * window only when `unifiedWindows` has no entry for it. One bad window never drops the other.
 */
export function quotaFromRateLimitEvent(event: unknown, observedAt: number): QuotaEvent[] {
  if (!isRecord(event) || event.type !== 'rate_limit_event' || !isRecord(event.rate_limit_info)) return []
  const info = event.rate_limit_info
  const unified = isRecord(info.unifiedWindows) ? info.unifiedWindows : {}
  const out: QuotaEvent[] = []
  for (const name of ['five_hour', 'seven_day'] as const) {
    const entry = unified[name]
    const source = isRecord(entry) ? entry : info.rateLimitType === name ? info : undefined
    const read = source && eventWindow(name, source, observedAt)
    if (read) out.push(read)
  }
  return out
}

interface ClaudeQuotaOptions extends ReadOptions {
  /** The account's `claudeHome`, passed as HOME. */
  home: string
  /** The account's own token. */
  token: string
}

/** Claude Code's `get_usage` control request over stream-json, with the account's own token and HOME, and no model turn. */
export async function readClaudeQuota(options: ClaudeQuotaOptions): Promise<QuotaReport> {
  try {
    // A missing cwd makes spawn fail with the CLI's own ENOENT; name the directory instead of blaming the CLI.
    if (!existsSync(options.home)) return { unreadable: `its claudeHome ${options.home} does not exist and could not be created` }
    const { cliVersion, failed: notRun } = await cliVersionOf(
      options.subprocess,
      options.command,
      options.home,
      options.timeoutMs ?? CLOCKS.quotaReadIdleMs,
      options.signal,
    )
    if (notRun) return { unreadable: notRun }
    const id = randomUUID()
    const now = options.now ?? Date.now
    const outcome = await exchange({
      subprocess: options.subprocess,
      command: options.command,
      args: ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config'],
      env: env({ HOME: options.home, TMPDIR: options.home, CLAUDE_CODE_OAUTH_TOKEN: options.token }),
      cwd: options.home,
      start: [{ type: 'control_request', request_id: id, request: { subtype: 'get_usage', skip_behaviors: true } }],
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? CLOCKS.quotaReadIdleMs,
      onMessage(message) {
        if (message.type !== 'control_response' || !isRecord(message.response) || message.response.request_id !== id) return undefined
        const response = message.response
        if (response.subtype === 'success') return { value: response.response }
        if (response.subtype === 'error')
          return { fail: `get_usage failed: ${String(response.error).slice(0, 200)}`, retryAfterMs: retryAfterOf(response.error) }
        return { fail: 'get_usage answered in an unknown shape' }
      },
    })
    return 'fail' in outcome ? failed(outcome) : withVersion(quotaFromUsage(outcome.value, now()), cliVersion)
  } catch (error) {
    return { unreadable: `the read failed: ${String((error as Error).message).slice(0, 200)}` }
  }
}

interface ClaudeProbeOptions extends ReadOptions {
  home: string
  token: string
  /** The account's economy-tier model; without one the CLI's default. */
  model?: string
}

/**
 * The smallest attempt that yields a reading (ss-5): `claude -p` with a one-word prompt at the economy tier, in an
 * empty directory, with the account's own token and HOME. Ends at the first `rate_limit_event` that tells a window.
 * Never throws: a probe that fails or tells nothing is an empty list.
 */
export async function probeClaudeQuota(options: ClaudeProbeOptions): Promise<QuotaEvent[]> {
  let cwd: string | undefined
  try {
    if (!existsSync(options.home)) return []
    cwd = mkdtempSync(join(tmpdir(), 'system-probe-'))
    const now = options.now ?? Date.now
    const outcome = await exchange({
      subprocess: options.subprocess,
      command: options.command,
      args: [
        '-p',
        'hi',
        '--output-format',
        'stream-json',
        '--verbose',
        '--no-session-persistence',
        '--strict-mcp-config',
        ...(options.model ? ['--model', options.model] : []),
      ],
      env: env({ HOME: options.home, TMPDIR: options.home, CLAUDE_CODE_OAUTH_TOKEN: options.token }),
      cwd,
      start: [],
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? CLOCKS.quotaProbeIdleMs,
      onMessage(message) {
        if (message.type !== 'rate_limit_event') return undefined
        const events = quotaFromRateLimitEvent(message, now())
        return events.length ? { value: events } : undefined
      },
    })
    return 'value' in outcome ? (outcome.value as QuotaEvent[]) : []
  } catch {
    return []
  } finally {
    if (cwd) rmSync(cwd, { recursive: true, force: true })
  }
}
