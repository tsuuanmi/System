/**
 * The quota readings routing learned of each Account, kept in the storage domain `system_quota`, and what each week lost
 * at its reset. The domain is of their own, apart from the Work records: a release that does not know it never opens it.
 * Keeping is beside the work: a reading that cannot be kept is said on stderr, and nothing waits for it or fails.
 */
import { defineDomain, domainTable, type DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { quota, type Quota, type Result } from '@system/api'
import { hashDomain } from '@system/artifacts'
import { z } from 'zod'

/** A field a later release added is left out here, not refused: one record that is refused closes the whole store. */
const storedWindows = z.record(z.string(), quota.shape.windows.valueType.strip())
const { available, known } = quota.shape.resets.unwrap().shape
const storedResets = z.object({ available, known: z.array(known.element.strip()) })
const readingSchema = z.object({ ref: z.string(), observedAt: z.string(), windows: storedWindows, resets: storedResets.optional(), attempt: z.string().optional() })
export type Reading = z.infer<typeof readingSchema>

const domainSpec = defineDomain({ name: 'system_quota', version: 1, tables: { readings: domainTable<string, Reading>(readingSchema) } })

/** How long a reading is kept, by the time it was observed. */
const KEPT_MS = 90 * 24 * 3600_000
/** Looking for readings to drop copies them all, so it is not done at each reading kept. */
const DROP_EVERY_MS = 24 * 3600_000

export interface Readings {
  /** Keep a reading of an Account, once. At the first and then once a day, drop those observed more than 90 days ago. Returns at once. */
  keep(ref: string, reading: Quota, attempt?: string): void
  /** Every reading kept, or why they cannot be read. */
  all(): Reading[] | string
  /** Write what is queued, then close the domain. */
  close(): Promise<void>
}

const complain = (what: string, error: unknown) => void process.stderr.write(`work: ${what}: ${error instanceof Error ? error.message : String(error)}\n`)

export async function openReadings(storage: DomainFacility): Promise<Readings> {
  let domain
  try {
    domain = await storage.open(domainSpec)
  } catch (error) {
    complain('the quota readings cannot be opened, and none is kept', error)
    const why = `the kept readings cannot be read: ${error instanceof Error ? error.message : String(error)}`
    return { keep: () => {}, all: () => why, close: async () => {} }
  }
  const table = domain.table('readings')
  /** One at a time, so that a reading learned twice finds the first. */
  let queue: Promise<unknown> = Promise.resolve()
  let droppedAt = -Infinity
  return {
    keep(ref, { observedAt, windows, resets }, attempt) {
      queue = queue.then(async () => {
        const oldest = Date.now() - KEPT_MS
        const key = hashDomain('system.quota/v1', [ref, observedAt])
        if (Date.parse(observedAt) >= oldest && !table.get(key)) await table.put(key, { ref, observedAt, windows, ...(resets === undefined ? {} : { resets }), ...(attempt === undefined ? {} : { attempt }) })
        if (Date.now() - droppedAt < DROP_EVERY_MS) return
        await table.deleteMany([...table.entries()].filter(([, reading]) => !(Date.parse(reading.observedAt) >= oldest)).map(([old]) => old))
        droppedAt = Date.now()
      }).catch((error: unknown) => complain(`a quota reading of ${ref} could not be kept`, error))
    },
    all: () => [...table.entries()].map(([, reading]) => reading),
    async close() {
      await queue
      await domain.close().catch((error: unknown) => complain('closing the quota readings failed', error))
    },
  }
}

export type Week = NonNullable<Result<'work.report'>['weeks']>[number]

/** The reset time a provider announces moves by seconds between readings: two this near name one week. */
const SAME_WEEK_MS = 3600_000
/** A last reading older than this at the reset does not tell what was used by then. */
const TELLING_MS = 6 * 3600_000

export interface WeeksInput {
  readings: Reading[] | string
  /** The Accounts of the registered Workers, and whether each can be asked its quota. */
  accounts: { ref: string; asks: boolean }[]
  from: number
  to: number
  now: number
}

interface Announced { resetsAt: string; percentUsed: number; observedAt: string }

/** The weeks of one Account in the order they ran, from its readings: a week still running has no `ended`. */
function weeksOfOne(readings: Reading[]): { last: Announced; early?: string }[] {
  const weeks: { last: Announced; early?: string }[] = []
  for (const { observedAt, windows } of readings.toSorted((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))) {
    const window = windows.seven_day
    const reset = Date.parse(window?.resetsAt ?? '')
    // A reading that still names a reset already passed is of a service that lags behind: it says nothing of that week's end.
    if (!window?.resetsAt || !(Date.parse(observedAt) < reset)) continue
    const last = { resetsAt: window.resetsAt, percentUsed: window.percentUsed, observedAt }
    const week = weeks.at(-1)
    if (week && Math.abs(reset - Date.parse(week.last.resetsAt)) <= SAME_WEEK_MS) {
      week.last = last
      continue
    }
    // Nothing used and a later reset before the old one passed: a week that starts at its first use has not started.
    if (week && week.last.percentUsed === 0 && reset > Date.parse(week.last.resetsAt) && Date.parse(observedAt) < Date.parse(week.last.resetsAt)) {
      week.last = last
      continue
    }
    if (week && Date.parse(observedAt) < Date.parse(week.last.resetsAt)) week.early = observedAt
    weeks.push({ last })
  }
  return weeks
}

/** For each Account, each week that ended from `from` to before `to`, and an Account of which no week is known. */
export function weeksOf({ readings, accounts, from, to, now }: WeeksInput): Week[] {
  const kept = typeof readings === 'string' ? [] : readings
  const asks = new Map(accounts.map((account) => [account.ref, account.asks]))
  return [...new Set([...asks.keys(), ...kept.map((reading) => reading.ref)])].sort().flatMap((account): Week[] => {
    const own = kept.filter((reading) => reading.ref === account)
    const weeks = weeksOfOne(own)
    if (weeks.length === 0) {
      const unknown = typeof readings === 'string' ? readings
        : own.length > 0 ? 'no kept reading names the reset of a week'
        : asks.get(account) ? 'no reading of it is kept'
        : 'its provider gives no quota reading'
      return [{ account, unknown }]
    }
    return weeks.flatMap(({ last, early }): Week[] => {
      const ended = Date.parse(early ?? last.resetsAt)
      if (!(ended >= from && ended < to && ended <= now)) return []
      const week = { account, ...last }
      if (early !== undefined) return [{ ...week, resetEarlyBy: early }]
      if (ended - Date.parse(last.observedAt) > TELLING_MS) return [{ ...week, unknown: 'the last reading is more than 6 hours older than the reset' }]
      return [{ ...week, lost: 100 - last.percentUsed }]
    })
  })
}
