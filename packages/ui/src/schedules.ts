/** The readers of the files that the page reads, and the times of a Schedule. Nothing here writes. */
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { machineCalendar, parseTimes } from '@system/schedule/calendar'
import { parsed as parseYaml } from '@system/schedule/yaml'

/** A reason that the page says. It never repeats a line of a file: a line can hold an email. */
export class Refused extends Error {}
export const refused = (why: string) => new Refused(why)
export const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'

/** The most a file may hold: parsing a larger one would hold the page. */
export const MOST_FILE = 1024 * 1024
const MOST_AT = 200
/** How much of a text of a file the view holds. */
const MOST_SHOWN = 300

interface Read {
  path: string
  bytes: Buffer
}
interface Io {
  calendar?: ReturnType<typeof machineCalendar>
  now?: () => number
}

/** What a file holds, or nothing when there is none. */
export function read(path: string, what: string): Read | undefined {
  let fd: number | undefined
  try {
    const real = realpathSync(path)
    // Not blocking: opening a named pipe would hold the page.
    fd = openSync(real, constants.O_RDONLY | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw refused(`${what} is not a file`)
    if (stat.size > MOST_FILE) throw refused(`${what} is over 1 MiB`)
    const bytes = readFileSync(fd)
    if (!isUtf8(bytes)) throw refused(`${what} is not UTF-8`)
    return { path: real, bytes }
  } catch (error) {
    if (error instanceof Refused) throw error
    if (codeOf(error) === 'ENOENT') return undefined
    throw refused(`${what} could not be read (${codeOf(error)})`)
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** The document of a text; a fault is told by its kind and place only, since the parser's own words quote the file. */
export function parsed(text: string, what: string) {
  try {
    return parseYaml(text, `${what} is not YAML that can be read: `)
  } catch (error) {
    throw refused((error as Error).message)
  }
}

export const shown = (value: string) => (value.length > MOST_SHOWN ? `${value.slice(0, MOST_SHOWN)}…` : value)

export function createSchedules(home: string, { calendar = machineCalendar(process.platform, Date.now), now = Date.now }: Io = {}) {
  return {
    home,
    now,

    /** The next `count` times of `at`, as the Host would read it on this machine. */
    async times(at: unknown, count: number): Promise<string[]> {
      if (typeof at !== 'string' || !at.trim() || at.length > MOST_AT || at.startsWith('-') || /\p{Cc}/u.test(at))
        throw refused('that is not a calendar expression')
      return parseTimes(await calendar(at, { after: new Date(now()).toISOString(), count })).slice(0, count)
    },
  }
}
export type Schedules = ReturnType<typeof createSchedules>
