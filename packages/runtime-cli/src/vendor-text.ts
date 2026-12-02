/**
 * THE VENDOR-TEXT EXCEPTION. Everything downstream of an adapter reads the failure fields (`@system/work`, `failure.ts`); where a
 * vendor's CLI offers no machine-readable error (a code, an HTTP status, a typed event), the adapter reads its message here and
 * turns it into those fields at the boundary, and nowhere else. The patterns are the vendors' wording, so they are listed in
 * adapters/README.md ("The vendor-text exception") and a vendor's reword is fixed in this one file.
 */
import type { FailureFields } from '@system/work'

/** The messages that mean an Account is out of quota or credits, or rate limited. */
const QUOTA_LIMITED = /rate.?limit|too many requests|\b429\b|usage limit|out of credits|quota exceeded|hit your (?:[\w-]+ )?limit|RESOURCE_EXHAUSTED|exhausted your capacity/i

/** What the Runtimes print when the Account is signed out: Antigravity "authentication failed or timed out" and "Authentication required", Claude Code "Invalid API key · Please run /login" and "OAuth token has expired", Codex "Not logged in" and "...please log out and sign in again" (authgate-1). */
const SIGNED_OUT = /authentication (?:failed|required)|not (?:logged|signed) in|please run \/login|invalid api key|oauth token (?:has )?expired|authentication_error|\b401 unauthori[sz]ed|log out and sign in again|refresh token (?:was|has been) (?:already used|revoked|expired)/i

/** The sandbox lacked the toolchain the repository asks for (printed by the CLI's own shell, so only its words say so). */
const TOOLCHAIN = /(?:corepack\/pnpm|node \d+).*not accessible inside the sandbox|only (?:\/usr\/bin\/)?node v?10\.\d+|sandbox has only node 10\.\d+/i

/** The CLI refused the model name it was given. */
const ADAPTER = /invalid model selection/i

/** The zone's offset from UTC at an instant, in ms; undefined for a name Intl does not know. */
function zoneOffset(zone: string, at: number): number | undefined {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(new Date(at)).map((p) => [p.type, Number(p.value)]))
    return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!) - Math.floor(at / 1000) * 1000
  } catch { return undefined }
}

/** The next instant after `now` at hour:minute on the wall clock of `zone`; undefined for an unknown zone. */
function nextClockInZone(zone: string, hour: number, minute: number, now: number): number | undefined {
  const offset = zoneOffset(zone, now)
  if (offset === undefined) return undefined
  const local = new Date(now + offset)
  let wall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute)
  for (let n = 0; n < 2; n++) {
    const at = wall - (zoneOffset(zone, wall - offset) ?? offset)
    if (at > now) return at
    wall += 86_400_000
  }
  return undefined
}

/** A reset further than this from now is not believed. */
const MAX_RESET_MS = 8 * 86_400_000

/**
 * When the error text says the quota resets, as epoch milliseconds in (now, now + 8 days]: an ISO time, a Unix time after `|`,
 * "in N hours|minutes", or "resets 3pm" (the next such time, UTC when the text says so, in the IANA zone it names in parentheses, else local). Undefined otherwise.
 */
export function quotaResetFrom(reason: string | undefined, now: number): number | undefined {
  const text = reason ?? ''
  const candidates: number[] = []
  const iso = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/.exec(text)?.[0]
  if (iso) candidates.push(Date.parse(iso))
  const unix = /\|(\d{10})\b/.exec(text)?.[1]
  if (unix) candidates.push(Number(unix) * 1000)
  const relative = /\bin (\d+(?:\.\d+)?) (hours?|minutes?|mins?)\b/i.exec(text)
  if (relative) candidates.push(now + Number(relative[1]) * (/^h/i.test(relative[2]!) ? 3_600_000 : 60_000))
  const clock = /\bresets?(?: at)? (\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(text)
  if (clock) {
    const hour = Number(clock[1]) % 12 + (clock[3]!.toLowerCase() === 'pm' ? 12 : 0)
    const minute = Number(clock[2] ?? 0)
    const utc = /\(UTC\)/i.test(text)
    const zone = /\(([A-Za-z_]+(?:\/[A-Za-z_+-]+)+)\)/.exec(text)?.[1]
    const zoned = zone && !utc ? nextClockInZone(zone, hour, minute, now) : undefined
    const at = new Date(now)
    if (zoned !== undefined) at.setTime(zoned)
    else if (utc) at.setUTCHours(hour, minute, 0, 0)
    else at.setHours(hour, minute, 0, 0)
    if (zoned === undefined && at.getTime() <= now) at.setTime(at.getTime() + 86_400_000)
    candidates.push(at.getTime())
  }
  return candidates.find((at) => Number.isFinite(at) && at > now && at <= now + MAX_RESET_MS)
}

/** Whether a quota-read or failure text says the Account is signed out. */
export const isSignedOut = (text?: string): boolean => SIGNED_OUT.test(text ?? '')

/** Whether a failure text says the Account is out of quota (the quota reader's use; an attempt's failure carries `vendorFailure`'s fields). */
export const isQuotaLimited = (text?: string): boolean => QUOTA_LIMITED.test(text ?? '')

/** The fields a vendor's failure message states, or undefined when it names none of the kinds (the failure then has no fields and classes `unknown`). `now` anchors a stated reset. */
export function vendorFailure(text: string | undefined, now: number = Date.now()): FailureFields | undefined {
  const message = text ?? ''
  if (QUOTA_LIMITED.test(message)) {
    const reset = quotaResetFrom(message, now)
    return { kind: 'quota', cause: 'vendor-text', ...(reset === undefined ? {} : { resetsAt: new Date(reset).toISOString() }) }
  }
  if (SIGNED_OUT.test(message)) return { kind: 'signed-out', cause: 'vendor-text' }
  if (TOOLCHAIN.test(message)) return { kind: 'toolchain', cause: 'vendor-text' }
  if (ADAPTER.test(message)) return { kind: 'adapter', cause: 'vendor-text' }
  return undefined
}
