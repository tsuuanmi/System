/**
 * The operation `event.list`: which Works ended and which questions the operator answered since a cursor, read from the
 * records. Nothing is stored for it: the cursor holds a time, how many events were known from long before it, and marks of
 * those from shortly before it.
 */
import { createHash } from 'node:crypto'
import { ApiError, type Params, type Result } from '@system/api'
import type { WorkService } from '@system/work'
import { requireProject } from './status.ts'
import type { Tasks } from './tasks.ts'

type Event = Result<'event.list'>['events'][number]

/**
 * How long before its cursor an event may be dated and still be given: one is dated before it is written, and a clock can
 * go back. The marks of the cursor tell those of this time that are known.
 */
const OVERLAP_MS = 60_000
/** What is older is no reason to wake a session. */
const KEPT_MS = 7 * 24 * 60 * 60_000

const markOf = ({ id }: Event) => createHash('sha256').update(id).digest('hex').slice(0, 12)
const writeCursor = (from: number, older: number, known: Event[]) => `${from.toString(36)}.${older}.${known.map(markOf).join('')}`
function readCursor(cursor: string): { from: number; older: number; known: Set<string> } | undefined {
  const [, from, older, marks] = /^([0-9a-z]{8})\.(\d{1,15})\.((?:[0-9a-f]{12})*)$/.exec(cursor) ?? []
  return from === undefined ? undefined : { from: Number.parseInt(from, 36), older: Number(older), known: new Set(marks!.match(/.{12}/g)) }
}

/** `tasks` gives the work lists as the asker may see them, and is called only for the answers that they hold. */
export function listEvents(
  { home, work, tasks }: { home: string; work: Pick<WorkService, 'facts'>; tasks: () => Pick<Tasks, 'answers' | 'knows'> },
  { kind, project, work: one, after, limit }: Params<'event.list'>,
  now = Date.now(),
): Result<'event.list'> {
  const facts = work.facts()
  const ended = kind === 'work.ended'
  if (project !== undefined) requireProject(home, facts, ended ? { knows: (name) => facts.works.some(({ view }) => view.project === name) } : tasks(), project)
  if (one !== undefined && !facts.works.some(({ view }) => view.id === one)) throw new ApiError('not_found', `this Host holds no Work ${one}`)
  const every: Event[] = ended
    ? facts.works.flatMap(({ view: { id, status, project }, events }) => {
        const at = events.findLast(({ type }) => type === 'terminal')?.at
        return at === undefined || (one !== undefined && id !== one)
          ? []
          : [{ id: `${kind}/${id}`, at, ...(project === undefined ? {} : { project }), work: id, status }]
      })
    : tasks()
        .answers()
        .map(({ project, item, n, at }) => ({ id: `${kind}/${project}/${item}/${n}`, at, project, item }))
  const all = every
    .filter((event) => project === undefined || event.project === project)
    .map((event) => ({ event, time: Date.parse(event.at) }))
    .sort((a, b) => a.time - b.time || (a.event.id < b.event.id ? -1 : 1))

  const read = after === undefined ? undefined : readCursor(after)
  // A cursor that lies ahead is of a clock that was wrong: what was dated since may lie before it.
  const since = read && read.from <= now + OVERLAP_MS ? read : undefined
  const olderThan = (from: number) => all.filter(({ time }) => time < from - OVERLAP_MS).length
  // Another number is of an event that was recorded later than the overlap allows, or of records that were put back.
  const missed = after !== undefined && (since === undefined || olderThan(since.from) !== since.older)
  const unseen = since ? all.filter(({ event, time }) => time >= since.from - OVERLAP_MS && !since.known.has(markOf(event))) : []
  const fresh = unseen.filter(({ time }) => time >= now - KEPT_MS)
  const given = fresh.slice(0, limit)
  const left = new Set(fresh.slice(limit))
  const from = left.size > 0 ? given.at(-1)!.time : now
  const known = all.filter((one) => one.time >= from - OVERLAP_MS && !left.has(one))
  return {
    events: given.map(({ event }) => event),
    cursor: writeCursor(
      from,
      olderThan(from),
      known.map(({ event }) => event),
    ),
    more: left.size > 0,
    truncated: missed || fresh.length < unseen.length,
  }
}
