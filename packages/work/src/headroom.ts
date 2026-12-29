/**
 * Which Account a step goes to first: one whose week is about to reset, then the one furthest below its ceiling.
 * Pure: a reading, a ceiling and the clock in, an order and a state of each Worker out.
 */
import type { Quota, WorkerState } from '@system/api'

export interface Candidate {
  ref: string
  reading?: Quota
  /** The rest after its last failure: the state it shows and when it ends, in milliseconds since the epoch; `Infinity` for one that time does not end. */
  rest?: { state: WorkerState; until: number }
  /** The Account's own ceiling; absent, the one given for all. */
  ceiling?: number | undefined
  /** The use counter: higher is more recent. */
  used: number
}

export interface Ranking {
  order: string[]
  states: Record<string, { state: WorkerState; until?: string }>
}

/** The windows of a reading that still count at `now`: one whose reset has passed says nothing. */
export function countingWindows(reading: Quota | undefined, now: number): { name: string; percentUsed: number; resetsAt?: string }[] {
  if (!reading) return []
  return Object.entries(reading.windows)
    .filter(([, window]) => window.resetsAt === undefined || Date.parse(window.resetsAt) > now)
    .map(([name, window]) => ({ name, ...window }))
}

/** A week that resets this soon is used first: what is left of it is lost at the reset. */
const EXPIRING_MS = 48 * 60 * 60 * 1000

export function rankByHeadroom(candidates: readonly Candidate[], sharedCeiling: number, now: number): Ranking {
  const states: Ranking['states'] = {}
  const withRoom: { ref: string; expires: number; headroom: number; used: number; index: number }[] = []
  const blind: { ref: string; used: number; index: number }[] = []
  candidates.forEach((candidate, index) => {
    if (candidate.rest !== undefined && candidate.rest.until > now) {
      states[candidate.ref] = {
        state: candidate.rest.state,
        ...(candidate.rest.until === Infinity ? {} : { until: new Date(candidate.rest.until).toISOString() }),
      }
      return
    }
    const windows = countingWindows(candidate.reading, now)
    if (windows.length === 0) {
      states[candidate.ref] = { state: 'blind' }
      blind.push({ ref: candidate.ref, used: candidate.used, index })
      return
    }
    const ceiling = candidate.ceiling ?? sharedCeiling
    const over = windows.filter((window) => window.percentUsed >= ceiling)
    if (over.length > 0) {
      const resets = over.flatMap((window) => (window.resetsAt === undefined ? [] : [window.resetsAt]))
      const until = resets.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1)
      states[candidate.ref] = { state: 'over', ...(until === undefined ? {} : { until }) }
      return
    }
    states[candidate.ref] = { state: 'headroom' }
    const weekReset = Date.parse(windows.find((window) => window.name === 'seven_day')?.resetsAt ?? '')
    // Every week that is not about to reset compares equal, so the order below decides among them.
    const expires = weekReset - now <= EXPIRING_MS ? weekReset : Number.MAX_SAFE_INTEGER
    withRoom.push({ ref: candidate.ref, expires, headroom: ceiling - Math.max(...windows.map((window) => window.percentUsed)), used: candidate.used, index })
  })
  withRoom.sort((a, b) => a.expires - b.expires || b.headroom - a.headroom || a.used - b.used || a.index - b.index)
  blind.sort((a, b) => a.used - b.used || a.index - b.index)
  return { order: [...withRoom, ...blind].map((entry) => entry.ref), states }
}
