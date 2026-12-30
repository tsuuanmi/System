/**
 * The Schedules as the page shows them: the entries of `schedules` in the config of the row `schedule` in
 * `<home>/cordis.patch.yml`, read at each call. Nothing here writes; also the readers of the files that the page reads.
 */
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { join } from 'node:path'
import { machineCalendar, parseTimes } from '@system/schedule/calendar'
import { isMap, isSeq, parseDocument, type YAMLMap } from 'yaml'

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
export function parsed(text: string, what: string, uniqueKeys = true) {
  const document = parseDocument(text, { logLevel: 'error', uniqueKeys })
  const [fault] = document.errors
  if (fault)
    throw refused(
      `${what} is not YAML that can be read: ${fault.code}${fault.linePos ? ` at line ${fault.linePos[0].line}, column ${fault.linePos[0].col}` : ''}`,
    )
  try {
    return { document, value: document.toJS() as unknown }
  } catch {
    throw refused(`${what} is not YAML that can be read`)
  }
}

/** The entries of the one row `schedule`; none for a home without the file or the row. */
function entriesIn(home: string): Record<string, unknown>[] {
  const what = 'the settings file'
  const before = read(join(home, 'cordis.patch.yml'), what)
  if (!before) return []
  const { document, value } = parsed(before.bytes.toString(), what)
  const top = document.contents
  const rows = isSeq(top) ? top.items.flatMap((item, n) => (isMap(item) && (item as YAMLMap).get('id') === 'schedule' ? [n] : [])) : []
  if (!rows.length) return []
  const schedules = (value as { config?: { schedules?: unknown } }[])[rows[0]!]!.config?.schedules
  if (rows.length > 1 || !Array.isArray(schedules)) throw refused('the settings file does not hold one row schedule with a list of schedules')
  return schedules.filter((entry) => typeof entry?.name === 'string')
}

export const shown = (value: unknown) =>
  typeof value === 'string' && value.length > MOST_SHOWN ? `${value.slice(0, MOST_SHOWN)}…` : typeof value === 'string' ? value : undefined
const fieldsOf = (entry: Record<string, unknown>) => ({
  name: shown(entry.name)!,
  project: shown(entry.project),
  workflow: shown(entry.workflow),
  at: shown(entry.at),
  reports: typeof entry.reports === 'number' && Number.isFinite(entry.reports) ? entry.reports : undefined,
  ...(entry.paused === true ? { paused: true as const } : {}),
})

export function createSchedules(home: string, { calendar = machineCalendar(process.platform, Date.now), now = Date.now }: Io = {}) {
  return {
    home,
    now,
    entries: () => entriesIn(home),

    /** The next `count` times of `at`, as the Host would read it on this machine. */
    async times(at: unknown, count: number): Promise<string[]> {
      if (typeof at !== 'string' || !at.trim() || at.length > MOST_AT || at.startsWith('-') || /\p{Cc}/u.test(at))
        throw refused('that is not a calendar expression')
      return parseTimes(await calendar(at, { after: new Date(now()).toISOString(), count })).slice(0, count)
    },

    /** The entries of the settings; `failed` says why they are not known. */
    view() {
      try {
        return { entries: entriesIn(home).map(fieldsOf) }
      } catch (error) {
        return { entries: [], failed: error instanceof Refused ? error.message : 'the Schedules could not be read' }
      }
    },
  }
}
export type Schedules = ReturnType<typeof createSchedules>
