/**
 * The Schedules as the page shows them: the entries of `schedules` in the config of the row `schedule` in
 * `<home>/cordis.patch.yml`, read at each call. Nothing here writes.
 */
import { join } from 'node:path'
import { parsed, read, Refused, refused } from '@system/research/files'
import { machineCalendar, parseTimes } from '@system/schedule/calendar'
import { isMap, isSeq, type YAMLMap } from 'yaml'

const MOST_AT = 200
/** How much of a text of a file the view holds. */
const MOST_SHOWN = 300

interface Io {
  calendar?: ReturnType<typeof machineCalendar>
  now?: () => number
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
