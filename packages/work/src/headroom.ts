/**
 * Which Account has the most quota left. Pure: a reading, a ceiling and the clock in, an order and a state of each Worker out.
 */
import type { Quota, WorkerState } from '@system/api'

export interface Candidate {
  ref: string
  reading?: Quota
  signedOut: boolean
  /** Until when the Worker rests after an overloaded answer, in milliseconds since the epoch. */
  restsUntil?: number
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

export function rankByHeadroom(candidates: readonly Candidate[], ceiling: number, now: number): Ranking {
  const states: Ranking['states'] = {}
  const withRoom: { ref: string; headroom: number; used: number; index: number }[] = []
  const blind: { ref: string; used: number; index: number }[] = []
  candidates.forEach((candidate, index) => {
    if (candidate.signedOut) {
      states[candidate.ref] = { state: 'signed-out' }
      return
    }
    if (candidate.restsUntil !== undefined && candidate.restsUntil > now) {
      states[candidate.ref] = { state: 'resting', until: new Date(candidate.restsUntil).toISOString() }
      return
    }
    const windows = countingWindows(candidate.reading, now)
    if (windows.length === 0) {
      states[candidate.ref] = { state: 'blind' }
      blind.push({ ref: candidate.ref, used: candidate.used, index })
      return
    }
    const over = windows.filter((window) => window.percentUsed >= ceiling)
    if (over.length > 0) {
      const resets = over.flatMap((window) => (window.resetsAt === undefined ? [] : [window.resetsAt]))
      const until = resets.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1)
      states[candidate.ref] = { state: 'over', ...(until === undefined ? {} : { until }) }
      return
    }
    states[candidate.ref] = { state: 'headroom' }
    withRoom.push({ ref: candidate.ref, headroom: 100 - Math.max(...windows.map((window) => window.percentUsed)), used: candidate.used, index })
  })
  withRoom.sort((a, b) => b.headroom - a.headroom || a.used - b.used || a.index - b.index)
  blind.sort((a, b) => a.used - b.used || a.index - b.index)
  return { order: [...withRoom, ...blind].map((entry) => entry.ref), states }
}
