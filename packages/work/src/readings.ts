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
const readingSchema = z.object({
  ref: z.string(),
  observedAt: z.string(),
  windows: storedWindows,
  resets: storedResets.optional(),
  attempt: z.string().optional(),
})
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
      queue = queue
        .then(async () => {
          const oldest = Date.now() - KEPT_MS
          const key = hashDomain('system.quota/v1', [ref, observedAt])
          if (Date.parse(observedAt) >= oldest && !table.get(key))
            await table.put(key, { ref, observedAt, windows, ...(resets === undefined ? {} : { resets }), ...(attempt === undefined ? {} : { attempt }) })
          if (Date.now() - droppedAt < DROP_EVERY_MS) return
          await table.deleteMany([...table.entries()].filter(([, reading]) => !(Date.parse(reading.observedAt) >= oldest)).map(([old]) => old))
          droppedAt = Date.now()
        })
        .catch((error: unknown) => complain(`a quota reading of ${ref} could not be kept`, error))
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
/** The most an announced reset is taken to have moved when a reading is dated once its week could have begun, or two of one week are compared. */
const MOVED_MS = 60_000
/** A last reading older than this at the reset does not tell what was used by then. */
const TELLING_MS = 6 * 3600_000
/** The length of the window `seven_day`. */
const WEEK_MS = 7 * 24 * 3600_000
/** A question to an Account ends within this. */
const ASKING_MS = 2 * 60_000

export interface WeeksInput {
  readings: Reading[] | string
  /** The Accounts of the registered Workers, and whether each can be asked its quota. */
  accounts: { ref: string; asks: boolean }[]
  /** When an Attempt ended, if a Work record says so. */
  endOf: (attempt: string) => string | undefined
  from: number
  to: number
  now: number
}

interface Announced {
  resetsAt: string
  percentUsed: number
  observedAt: string
}

/**
 * When a reading was taken, as far as it can be told. A provider that gives no time dates it at the latest at the time it
 * was taken, which can be hours early. A reading dated before the week it names could begin was taken once that week ran,
 * and before its Attempt or question ended. One dated in the first minute of that week counts from its date, but can be
 * of as late as `latest`: the announced reset moves by seconds, so the week may not have run yet at that date.
 */
function takenAt({ observedAt, attempt }: Reading, reset: number, endOf: WeeksInput['endOf']): { taken: number; latest: number } {
  const dated = Date.parse(observedAt)
  const begins = reset - WEEK_MS
  const end = attempt === undefined ? dated + ASKING_MS : Date.parse(endOf(attempt) ?? '')
  // The announced reset moves, so the week surely runs only this long after its beginning. Much less is allowed for a date
  // that already fits the week: a reset that came early by more than that is still an early one.
  const running = begins + (dated < begins ? SAME_WEEK_MS : MOVED_MS)
  const latest = Math.max(dated, Number.isNaN(end) ? running : Math.min(running, end))
  return { taken: dated >= begins ? dated : latest, latest }
}

/** The weeks of one Account in the order they ran, from its readings: a week still running has no `ended`. */
function weeksOfOne(readings: Reading[], endOf: WeeksInput['endOf']): { last: Announced; early?: string }[] {
  const weeks: { last: Announced; taken: number; early?: string }[] = []
  const announced = readings.flatMap((reading) => {
    const {
      observedAt,
      windows: { seven_day: window },
    } = reading
    const reset = Date.parse(window?.resetsAt ?? '')
    // A reading that still names a reset already passed is of a service that lags behind: it says nothing of that week's end.
    if (!window?.resetsAt || !(Date.parse(observedAt) < reset)) return []
    return [{ last: { resetsAt: window.resetsAt, percentUsed: window.percentUsed, observedAt }, reset, ...takenAt(reading, reset, endOf) }]
  })
  const named: number[] = []
  // Readings can count from the same time: the week that ends first ran first, and the date decides the rest.
  for (const { last, reset, taken, latest } of announced.sort(
    (a, b) => a.latest - b.latest || a.reset - b.reset || Date.parse(a.last.observedAt) - Date.parse(b.last.observedAt),
  )) {
    const week = weeks.at(-1)
    if (week && Math.abs(reset - Date.parse(week.last.resetsAt)) <= SAME_WEEK_MS) {
      // The use of a week only grows, so of two readings taken as near as the announced reset moves the more used is the later.
      if (taken - week.taken > MOVED_MS || last.percentUsed >= week.last.percentUsed) Object.assign(week, { last, taken })
      named.push(reset)
      continue
    }
    const ahead = week !== undefined && latest < Date.parse(week.last.resetsAt)
    // While the present week runs, a reset that it has replaced is of a service that lags behind, as one already passed is.
    if (ahead && named.some((one) => Math.abs(reset - one) <= SAME_WEEK_MS)) continue
    named.push(reset)
    // Nothing used and a later reset before the old one passed: a week that starts at its first use has not started.
    if (ahead && week.last.percentUsed === 0 && reset > Date.parse(week.last.resetsAt)) {
      Object.assign(week, { last, taken })
      continue
    }
    if (ahead) week.early = new Date(taken).toISOString()
    weeks.push({ last, taken })
  }
  return weeks
}

/** For each Account, each week that ended from `from` to before `to`, and an Account of which no week is known. */
export function weeksOf({ readings, accounts, endOf, from, to, now }: WeeksInput): Week[] {
  const kept = typeof readings === 'string' ? [] : readings
  const asks = new Map(accounts.map((account) => [account.ref, account.asks]))
  return [...new Set([...asks.keys(), ...kept.map((reading) => reading.ref)])].sort().flatMap((account): Week[] => {
    const own = kept.filter((reading) => reading.ref === account)
    const weeks = weeksOfOne(own, endOf)
    if (weeks.length === 0) {
      const unknown =
        typeof readings === 'string'
          ? readings
          : own.length > 0
            ? 'no kept reading names the reset of a week'
            : asks.get(account)
              ? 'no reading of it is kept'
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
