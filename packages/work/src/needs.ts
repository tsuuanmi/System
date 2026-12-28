/**
 * The needs of a Work: words the operator gives a machine in the settings (`offers`), all of which the machine of an Attempt
 * or a Check has to have. What the controller and the rows with other machines share of them.
 */
import { slug } from '@system/api'
import { z } from 'zod'

/** What the operator says the Host's own machine offers. */
export const offersHere = z.array(slug).default([])
/** What the operator says another machine offers. */
export const offersThere = z.array(slug.refine((word) => word !== 'macos', 'Attempts and Checks run on another machine on Linux only: leave macos out')).optional()

export const meets = (offers: readonly string[] | undefined, needs: readonly string[]): boolean => needs.every((need) => offers?.includes(need) === true)

/** What a request says of the needs of its Work: the words, and whether the Host's own machine meets them. Where it does not, nothing of the Attempt may run there. */
export interface Needs { words: readonly string[]; host: boolean }

/** That a port has other machines that meet some needs. */
export interface Place {
  /** Why none of them takes an Attempt now; absent when one may. It names no machine. */
  waits?: string
}
/** Why a machine takes nothing now, all of whose places are taken. */
export const TAKEN = 'every place there is taken'
/** The answer for the machines that meet the needs, each by why it takes nothing now; undefined where there is none. */
export const placeOn = (machines: readonly (string | undefined)[]): Place | undefined =>
  machines.length === 0 ? undefined : machines.includes(undefined) ? {} : { waits: [...new Set(machines)].join('; ') }

/** A Check was started nowhere: no machine that meets the needs could take it now. */
export class Unplaced extends Error {}
/** The machine a Check was started on is away, so how it ended there is not known. */
export class Interrupted extends Error {}

/** The machines that could take nothing when last asked, each with the repository it was asked for. One is asked again only while somebody wants to know, `againMs` after the last answer. */
export function machinesAway(againMs: number) {
  const away = new Map<string, { why: string; next: number; ask: () => Promise<unknown> }>()
  return {
    /** `ask` fails while the machine still can take nothing. */
    note: (name: string, repository: string, why: string, ask: () => Promise<unknown>) => void away.set(JSON.stringify([name, repository]), { why, next: performance.now() + againMs, ask }),
    why(name: string, repository: string): string | undefined {
      const key = JSON.stringify([name, repository])
      const one = away.get(key)
      if (one && performance.now() >= one.next) {
        one.next = Infinity
        // A note made meanwhile is the newer one.
        one.ask().then(() => void (away.get(key) === one && away.delete(key)), (error: unknown) => {
          one.why = error instanceof Error ? error.message : String(error)
          one.next = performance.now() + againMs
        })
      }
      return one?.why
    },
  }
}
