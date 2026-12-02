/** Codex's quota reader: `codex app-server`'s `account/rateLimits/read` (0.166.0; 0.171.0 answers the same). `RateLimitWindow = { usedPercent, windowDurationMins | null, resetsAt | null }` (Unix seconds) in `GetAccountRateLimitsResponse.rateLimits.{primary, secondary}`; `InitializeParams.capabilities` is nullable. */
import { resolve as resolvePath } from 'node:path'
import { CLOCKS } from '@system/work/contract'
import { exclusiveHome } from '../exclusive-home.ts'
import {
  SECONDS_LIMIT,
  cliVersionOf,
  compileSchema,
  env,
  exchange,
  failed,
  isRecord,
  isShare,
  retryAfterOf,
  report,
  schemaError,
  windowOf,
  withVersion,
  type QuotaReport,
  type QuotaWindow,
  type QuotaWindowName,
  type ReadOptions,
} from '../quota.ts'

/** The JSON Schema (Draft 2020-12) of `account/rateLimits/read`. */
const CODEX_RATE_LIMITS_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  required: ['rateLimits'],
  properties: {
    rateLimits: {
      type: 'object',
      properties: { primary: { $ref: '#/$defs/window' }, secondary: { $ref: '#/$defs/window' } },
      anyOf: [
        { required: ['primary'], properties: { primary: { $ref: '#/$defs/usedWindow' } } },
        { required: ['secondary'], properties: { secondary: { $ref: '#/$defs/usedWindow' } } },
      ],
    },
  },
  $defs: {
    window: {
      type: ['object', 'null'],
      properties: {
        usedPercent: { type: 'number', minimum: 0, maximum: 100 },
        windowDurationMins: { type: ['integer', 'null'], minimum: 1 },
        resetsAt: { type: ['number', 'null'] },
      },
    },
    usedWindow: {
      type: 'object',
      required: ['usedPercent', 'windowDurationMins', 'resetsAt'],
      properties: {
        usedPercent: { type: 'number', minimum: 0, maximum: 100 },
        windowDurationMins: { type: 'integer', enum: [300, 10080] },
        resetsAt: { type: 'number' },
      },
    },
  },
} as const
const codexRateLimitsValid = compileSchema(CODEX_RATE_LIMITS_SCHEMA)

/** Codex's `account/rateLimits/read` result. A window is told by its length (300 or 10080 minutes), never by `primary`/`secondary`. */
export function quotaFromRateLimits(result: unknown, observedAt: number): QuotaReport {
  const refused = schemaError(codexRateLimitsValid, result, 'rateLimits')
  if (refused) return { unreadable: refused }
  const snapshot = (result as { rateLimits: Record<string, unknown> }).rateLimits
  const windows: Partial<Record<QuotaWindowName, QuotaWindow>> = {}
  for (const slot of ['primary', 'secondary'] as const) {
    const entry = snapshot[slot]
    if (entry === null || entry === undefined) continue
    if (!isRecord(entry)) return { unreadable: `its ${slot} window is not an object` }
    const { usedPercent, windowDurationMins: minutes, resetsAt } = entry
    if (!isShare(usedPercent)) return { unreadable: `its ${slot} usedPercent is not a percentage from 0 to 100` }
    if (minutes !== null && !(typeof minutes === 'number' && Number.isInteger(minutes) && minutes > 0))
      return { unreadable: `its ${slot} windowDurationMins is not a positive whole number or null` }
    if (resetsAt !== null && !(typeof resetsAt === 'number' && Number.isFinite(resetsAt) && Math.abs(resetsAt) <= SECONDS_LIMIT))
      return { unreadable: `its ${slot} resetsAt is not Unix seconds or null` }
    const name: QuotaWindowName | undefined = minutes === 300 ? 'five_hour' : minutes === 10080 ? 'seven_day' : undefined
    if (!name) continue
    if (windows[name]) return { unreadable: `two windows are ${minutes} minutes long` }
    windows[name] = windowOf(usedPercent, resetsAt === null ? undefined : resetsAt * 1000, observedAt)
  }
  if (Object.keys(windows).length === 0) return { unreadable: 'it reports no window of 300 or 10080 minutes' }
  return report(windows, observedAt)
}

interface CodexQuotaOptions extends ReadOptions {
  /** The account's CODEX_HOME. */
  codexHome: string
}

/** `codex app-server`: `initialize`, then `account/rateLimits/read`, with the account's CODEX_HOME. */
export function readCodexQuota(options: CodexQuotaOptions): Promise<QuotaReport> {
  // Not while an attempt copies the same `auth.json` in or out (codexhome-1).
  return exclusiveHome(resolvePath(options.codexHome), () => readCodexQuotaNow(options))
}

async function readCodexQuotaNow(options: CodexQuotaOptions): Promise<QuotaReport> {
  try {
    const { cliVersion, failed: notRun } = await cliVersionOf(
      options.subprocess,
      options.command,
      options.codexHome,
      options.timeoutMs ?? CLOCKS.quotaReadIdleMs,
      options.signal,
    )
    if (notRun) return { unreadable: notRun }
    const now = options.now ?? Date.now
    const outcome = await exchange({
      subprocess: options.subprocess,
      command: options.command,
      args: ['app-server'],
      env: env({ CODEX_HOME: options.codexHome, HOME: options.codexHome }),
      cwd: options.codexHome,
      start: [{ method: 'initialize', id: 1, params: { clientInfo: { name: 'system', title: 'system agents quota', version: '0' }, capabilities: null } }],
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? CLOCKS.quotaReadIdleMs,
      onMessage(message, send) {
        // The server's own requests and notifications are not answered.
        if (message.id === undefined || message.method !== undefined) return undefined
        if (message.error !== undefined) {
          const said = isRecord(message.error) && typeof message.error.message === 'string' ? message.error.message : JSON.stringify(message.error)
          return {
            fail: `the app server refused ${message.id === 1 ? 'initialize' : 'account/rateLimits/read'}: ${said.slice(0, 200)}`,
            retryAfterMs: retryAfterOf(message.error),
          }
        }
        if (message.id === 1) {
          send({ method: 'initialized' })
          send({ method: 'account/rateLimits/read', id: 2 })
        } else if (message.id === 2) return { value: message.result }
        return undefined
      },
    })
    return 'fail' in outcome ? failed(outcome) : withVersion(quotaFromRateLimits(outcome.value, now()), cliVersion)
  } catch (error) {
    return { unreadable: `the read failed: ${String((error as Error).message).slice(0, 200)}` }
  }
}
