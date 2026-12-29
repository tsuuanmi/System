/** When an `at` expression elapses: asked of systemd, or computed where there is none. */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { promisify } from 'node:util'

/** What systemd says of `at`, in its words: its next time, or with `list` the first `count` times after `after`. */
export type Calendar = (at: string, list?: { after: string; count: number }) => Promise<string>

export const systemdCalendar: Calendar = async (at, list) => {
  const range = list ? [`--base-time=${list.after.slice(0, 19).replace('T', ' ')} UTC`, `--iterations=${list.count}`] : []
  try {
    const { stdout } = await promisify(execFile)('systemd-analyze', ['calendar', ...range, at], {
      env: { ...process.env, LC_ALL: 'C', SYSTEMD_LOG_COLOR: '0' },
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
    })
    return stdout
  } catch (error) {
    const failure = error as Error & { stderr?: string }
    throw new Error(`systemd-analyze calendar: ${failure.stderr?.trim() || failure.message}`)
  }
}

/** Read only systemd's UTC times, never the machine's local abbreviation. */
export function parseTimes(output: string): string[] {
  // Where the zone is UTC, systemd prints no `(in UTC):` line and names the zone UTC or GMT. London in winter ends its
  // local lines in GMT too, so an `(in UTC):` line leaves only such lines to count.
  const label = output.includes('(in UTC):') ? String.raw`\(in UTC\):` : String.raw`Next elapse:|Iter(?:\.|ation) #\d+:`
  const found = [...output.matchAll(new RegExp(String.raw`(?:${label})\s+\w+ (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) (?:UTC|GMT)(?:\s|$)`, 'g'))]
  if (!found.length && !/Next elapse:\s*never/.test(output)) throw new Error('systemd-analyze calendar gave no next UTC time')
  return found.map(([, date, clock]) => new Date(`${date}T${clock}Z`).toISOString())
}

/** The calculation for a machine without systemd, answering as `systemd-analyze calendar` does. */
export function localCalendar(now: () => number): Calendar {
  return async (at, list) => {
    readZoneAgain()
    const expression = read(at)
    // Whole seconds, as the base time handed to systemd is.
    let after = Math.floor((list ? Date.parse(list.after) : now()) / 1000) * 1000
    const found: string[] = []
    while (found.length < (list?.count ?? 1)) {
      const next = elapse(expression, after)
      if (next === undefined) break
      after = next
      const time = new Date(next).toISOString()
      found.push(`Next elapse: ${WEEKDAYS[(new Date(next).getUTCDay() + 6) % 7]!.slice(0, 3)} ${time.slice(0, 10)} ${time.slice(11, 19)} UTC\n`)
    }
    return found.join('') || 'Next elapse: never\n'
  }
}

/**
 * Node reads the machine's time zone once and keeps it. Setting `TZ` and taking it back makes Node read it again.
 * Nothing may await in between, so that nothing else sees the `TZ` set here.
 */
function readZoneAgain(): void {
  const set = process.env.TZ
  process.env.TZ = 'UTC'
  if (set === undefined) delete process.env.TZ
  else process.env.TZ = set
}

/**
 * What tells the machine's time zone from another: the zone `TZ` names, else the rules in the file it names or in
 * `/etc/localtime`. Node's own name of the zone is the one it read first.
 */
export function machineZone(): string {
  const named = process.env.TZ?.replace(/^:/, '') ?? '/etc/localtime'
  if (!named.startsWith('/')) return named
  try {
    return createHash('sha256').update(readFileSync(named)).digest('hex')
  } catch {
    return 'UTC'
  }
}

/** systemd is Linux's. macOS has none, so the row computes there. */
export function machineCalendar(platform: NodeJS.Platform, now: () => number): Calendar {
  return platform === 'darwin' ? localCalendar(now) : systemdCalendar
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const FIELDS = [
  ['year', 1970, 2199],
  ['month', 1, 12],
  ['day', 1, 31],
  ['hour', 0, 23],
  ['minute', 0, 59],
  ['second', 0, 59],
] as const
/** A number, a range `start..stop`, or a step `start/repeat`, which stops at the end of its field. */
interface Item {
  start: number
  stop?: number
  repeat: number
}
/** The items of each field, and the allowed weekdays from Monday as 0 when some are named. */
interface Expression {
  fields: Item[][]
  weekdays?: Set<number>
}

function read(at: string): Expression {
  const unsupported = (what: string): never => {
    throw new Error(`calendar expression '${at}' is not supported: ${what}`)
  }
  const invalid = (what: string): never => {
    throw new Error(`calendar expression '${at}' is invalid: ${what}`)
  }
  if (/^ | $/.test(at)) invalid('it begins or ends with a space')
  const parts = at.split(/ +/)
  const dates = parts.at(-2)?.split('-')
  const times = parts.at(-1)!.split(':')
  if (parts.length > 3 || dates?.length !== 3 || times.length !== 3)
    unsupported('the form is [weekdays] year-month-day hour:minute:second, without a shorthand or a time zone')

  const fields = [...dates!, ...times].map((text, index): Item[] => {
    const [field, min, max] = FIELDS[index]!
    if (text === '*') return [{ start: min, stop: max, repeat: 1 }]
    return text.split(',').map((item) => {
      const match = /^(\d+)(?:(\.\.|\/)(\d+))?$/.exec(item)
      if (!match) unsupported(`the ${field} '${item}' is not *, a number, a range a..b or a step a/n`)
      const [, first, operator, second] = match!
      // Two digits of a year are of this century up to 69, and of the last one from 70.
      const value = (digits: string) => {
        const number = Number(digits)
        return field !== 'year' || number >= 100 ? number : number + (number < 70 ? 2000 : 1900)
      }
      const from = value(first!)
      if (from < min || from > max) invalid(`the ${field} ${first} is out of range`)
      if (operator === '..') {
        const to = value(second!)
        if (to <= from || to > max) invalid(`the ${field} range ${item} does not rise within ${min}..${max}`)
        return { start: from, stop: to, repeat: 1 }
      }
      if (operator === '/') {
        const step = Number(second)
        if (step < 1 || from + step > max) invalid(`the ${field} step ${item} does not repeat within ${min}..${max}`)
        return { start: from, stop: max, repeat: step }
      }
      return { start: from, repeat: 0 }
    })
  })

  if (parts.length === 2) return { fields }
  const weekdays = new Set<number>()
  const weekday = (name: string) => {
    const index = WEEKDAYS.findIndex((day) => name.toLowerCase() === day || name.toLowerCase() === day.slice(0, 3))
    return index < 0 ? invalid(`'${name}' is no weekday`) : index
  }
  for (const item of parts[0]!.replace(/,$/, '').split(',')) {
    const ends = item.split('..')
    if (ends.length > 2 || item.includes('-')) unsupported(`the weekdays '${item}' are not a name or a range Mon..Fri`)
    const from = weekday(ends[0]!)
    const to = weekday(ends.at(-1)!)
    if (to < from) invalid(`the weekday range ${item} does not rise from Monday to Sunday`)
    for (let day = from; day <= to; day++) weekdays.add(day)
  }
  return { fields, weekdays }
}

/** The first value from `least` that an item names. */
function first(items: Item[], least: number): number | undefined {
  const values = items.flatMap(({ start, stop, repeat }) => {
    if (start >= least) return [start]
    const value = start + repeat * Math.ceil((least - start) / repeat)
    return repeat === 0 || (stop !== undefined && value > stop) ? [] : [value]
  })
  return values.length ? Math.min(...values) : undefined
}

/** Year, month from 1, day, hour, minute and second, as a clock on the wall shows them. */
type Wall = [number, number, number, number, number, number]

/** The wall clock as if it were UTC, which also carries a field past its end into the next. */
const asUtc = ([year, month, day, hour, minute, second]: Wall) => Date.UTC(year, month - 1, day, hour, minute, second)

function wallOf(time: number): Wall {
  const date = new Date(time)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()]
}

const offsetAt = (time: number) => asUtc(wallOf(time)) - time

/**
 * `mktime` as glibc does it for systemd. It tries the offset of the time it last read first, so that offset decides
 * which of the two times a repeated local time is. A local time that does not exist is read as the later one.
 */
function localTimes(start: number): (wall: Wall) => number {
  let offset = offsetAt(start)
  return (wall) => {
    const wanted = asUtc(wall)
    let time = wanted - offset
    const missed = wanted - asUtc(wallOf(time))
    if (missed !== 0) {
      const other = time + missed
      time = asUtc(wallOf(other)) === wanted ? other : Math.max(time, other)
    }
    offset = wanted - time
    return time
  }
}

/**
 * The first time after `after`, a whole second, or nothing when there is none. It searches field by field as `find_next`
 * of systemd does (`src/shared/calendarspec.c`), and at daylight saving changes answers as `systemd-analyze` 245 does.
 */
function elapse({ fields, weekdays }: Expression, after: number): number | undefined {
  const mktime = localTimes(after)
  let wall = wallOf(after)
  // The second of `after` itself has passed.
  let passed = 1
  // Start again at the next value of the field before `field`.
  const carry = (field: number) => {
    wall[field - 1]!++
    for (let index = field; index < 6; index++) wall[index] = index < 3 ? 1 : 0
    passed = 0
  }
  /**
   * Move `field` to its next allowed value, or say that it has none left. A time that is not on the calendar, as a day
   * past its month's end or an hour a clock skips, becomes the one `mktime` reads it as, and the search starts over.
   */
  const match = (field: number): 'on' | 'none' | 'moved' => {
    const least = wall[field]! + (field === 5 ? passed : 0)
    const value = first(fields[field]!, least)
    if (value === undefined) return 'none'
    if (value !== wall[field]) {
      wall[field] = value
      for (let index = field + 1; index < 6; index++) wall[index] = index < 3 ? 1 : 0
      passed = 0
    }
    // A day past its month's end: go on from the first of the next month, not from as many days into it.
    if (wall[2] > new Date(asUtc([wall[0], wall[1] + 1, 0, 0, 0, 0])).getUTCDate()) {
      wall = [wall[0], wall[1] + 1, 1, 0, 0, 0]
      return 'moved'
    }
    const read = wallOf(mktime(wall))
    if (read.every((part, index) => part === wall[index])) return 'on'
    wall = read
    return 'moved'
  }
  search: for (;;) {
    wall = wallOf(mktime(wall))
    for (let field = 0; field < 6; field++) {
      const found = match(field)
      // A year has nothing to carry into.
      if (found === 'none' && field === 0) return undefined
      if (found === 'none') carry(field)
      if (found !== 'on') continue search
      if (field === 2 && weekdays && !weekdays.has((new Date(asUtc(wall)).getUTCDay() + 6) % 7)) {
        carry(3)
        continue search
      }
    }
    return mktime(wall)
  }
}
