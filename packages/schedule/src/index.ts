/** Schedules declared in the Host's settings. */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { LineCounter, parseDocument, visit, type Document, type YAMLError } from 'yaml'
import { ApiError, operations, type Params, type Result } from '@system/api'
import { questionEntries } from '@system/api/questions'
import { hostHome } from '@system/api/socket'
import { reportsRefusal, workIdOf, type WorkService } from '@system/work'
import { machineCalendar, type Calendar } from './calendar.ts'

interface Declaration {
  name: string
  project: string
  workflow: Params<'work.submit'>['workflow']
  at: string
  tier?: Params<'work.submit'>['tier']
  round?: number
  reports?: number
}
interface Io {
  home: string
  work: Pick<WorkService, 'submit' | 'show'>
  now(): number
  calendar: Calendar
  /** What the Host keeps when an edit makes the row anew. Without it, the row begins with a Host of its own. */
  host?: Serving
}
/** How the turns of a Schedule went since its last settled time. */
interface Turns {
  /** When the last turn ended. */
  ended: number
  /** The waits of a minute or more until the next turn began. */
  idle: { from: number; until: number }[]
  calendarError?: { at: number; reason: string }
}
interface Serving { since?: number; turns: Map<string, Turns> }
const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The Schedules of the row's config, none when it is empty; it throws for one that does not fit. */
export function validateSchedules(config: unknown): Declaration[] {
  const raw = config ?? { schedules: [] }
  if (!isMap(raw) || Object.keys(raw).some(key => key !== 'schedules') || !Array.isArray(raw.schedules)) throw new Error('the config of the schedule row must hold only schedules, a list')
  const names = new Set<string>()
  return raw.schedules.map((value, index) => {
    const label = isMap(value) && typeof value.name === 'string' ? value.name : `at index ${index + 1} (unnamed)`
    const refuse = (reason: string): never => { throw new Error(`Schedule ${label}: ${reason}`) }
    if (!isMap(value)) return refuse('expected a map')
    for (const key of Object.keys(value)) if (!['name', 'project', 'workflow', 'at', 'tier', 'round', 'reports'].includes(key)) refuse(`unknown field ${key}`)
    for (const key of ['name', 'project', 'workflow', 'at']) if (typeof value[key] !== 'string' || !value[key].trim()) refuse(`${key} is required, a non-empty string`)
    if (typeof value.name !== 'string' || value.name.length > 40 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value.name)) refuse('name must be 1 to 40 lowercase letters or digits with single hyphens')
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(value.project as string)) refuse('project must be a Project name')
    if (!operations['work.submit'].params.shape.workflow.safeParse(value.workflow).success) refuse('workflow must name a Workflow')
    if (!operations['work.submit'].params.shape.tier.safeParse(value.tier).success) refuse('tier must be economy, standard or frontier')
    if (value.round !== undefined && (typeof value.round !== 'number' || !Number.isSafeInteger(value.round) || value.round < 1)) refuse('round must be a positive whole number')
    const wrong = value.reports === undefined ? undefined : reportsRefusal(value.workflow as string, value.reports)
    if (wrong !== undefined) refuse(wrong)
    if (names.has(value.name as string)) refuse('name is used twice')
    names.add(value.name as string)
    return value as unknown as Declaration
  })
}

type Request = Omit<Params<'work.submit'>, 'key'>
interface Pending { firing: number; file: string; request: Request; retry: boolean; due?: string; missedAt?: string }
type Trouble = NonNullable<Result<'host.status'>['schedules'][number]['trouble']>[number]
type DueTimes = NonNullable<Result<'work.report'>['dueTimes']>[number]
/** Why no Firing was made on time for the due times from `since` through `until`. */
type Gap = Omit<DueTimes['gaps'][number], 'message'> & { detail?: string }
interface State {
  /** The expressions the Schedule ran under, each from the time it was adopted until it was replaced or the Schedule removed. */
  cadences?: { at: string; since: string; until?: string }[]
  gaps?: Gap[]
  /** Set when the time before it cannot be told: older records were dropped, or the file was written without a record. */
  recordedSince?: string
  /** The first due time not settled yet: `nextAt`, or while that is not known the last due time that was. */
  dueFrom?: string
  /** The digest of the fields that are not the record. A release that keeps no record changes them and leaves this. */
  seal?: string
  settledFiring?: number
  trouble?: Trouble[]
  skipped?: { since: string; count: number }
  next: number
  at?: string
  nextAt?: string
  lastQuestion?: string
  last?: Pending & { work: string; retryAsked?: boolean }
  pending?: Pending
  /** Both `reasons` in one text. A release that keeps no `reasons` changes only this. */
  reason?: string
  /** The files the last Firing refused while it asked another. It stays when a Work is admitted, which ends `reason`. */
  refusedFiles?: string
  /** Why no Firing was admitted, until one is, and why the next time is not known, until the calendar gives one. */
  reasons?: Reasons
}
interface Reasons { firing?: string; calendar?: string }
export interface ScheduleService {
  start(): void
  stop(): Promise<void>
  tick(): Promise<void>
  status(): Result<'host.status'>['schedules']
  /** What became of the due times of a period. */
  history(period: Params<'work.report'>): Promise<DueTimes[]>
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

const MINUTE = 60_000
const GAP_DAYS = 31
const GAP_LIMIT = 1000
/** How many gaps of a period one answer shows, and the largest number of due times it counts. */
const GAPS_SHOWN = 100
const LIST_SIZE = 1000
const LIST_PAGES = 100
/** How many refused files a reason names. */
const REFUSED_SHOWN = 10
const iso = (time: number) => new Date(time).toISOString()

/** A parser's own message quotes the file and every client reads a reason, so a fault is told by its kind and place only. */
const fault = (kind: string, at?: { line: number; col: number }) => `${kind}${at ? ` at line ${at.line}, column ${at.col}` : ''}`

function parseQuestion(contents: string): unknown {
  const lines = new LineCounter()
  let document: Document.Parsed | undefined
  try {
    document = parseDocument(contents, { lineCounter: lines, logLevel: 'error' })
    if (document.errors[0]) throw document.errors[0]
    return document.toJS()
  } catch (error) {
    const { name, code = name, linePos } = error as Partial<YAMLError> & Error
    let at = linePos?.[0]
    // An alias without its anchor is found only as the value is made, by an error with no place.
    if (!at && document) {
      const parsed = document
      visit(parsed, { Alias(_, alias) {
        if (alias.resolve(parsed)) return
        at = lines.linePos(alias.range![0])
        return visit.BREAK
      } })
    }
    throw new Error(fault(code, at))
  }
}

function readState(path: string): State {
  const contents = readFileSync(path, 'utf8')
  let saved: unknown
  try { saved = JSON.parse(contents) } catch (error) {
    // The state holds the Question's text. The parser names a place only for some faults.
    const at = /\(line (\d+) column (\d+)\)$/.exec(message(error))
    throw new Error(fault('SyntaxError', at ? { line: Number(at[1]), col: Number(at[2]) } : undefined))
  }
  if (!isMap(saved) || !Number.isSafeInteger(saved.next) || (saved.next as number) < 0) throw new Error('state is not one this Schedule wrote')
  return saved as unknown as State
}

function digest({ cadences: _, gaps: __, recordedSince: ___, dueFrom: ____, seal: _____, ...rest }: State): string {
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex')
}

/** What is written for a state, sealed. */
function contentsOf(state: State): string {
  state.seal = digest(state)
  return `${JSON.stringify(state, null, 2)}\n`
}

const joined = (...reasons: (string | undefined)[]) => reasons.filter(reason => reason !== undefined).join('; ') || undefined

function explain(state: State, change: Reasons): void {
  const { firing, calendar } = { ...state.reasons, ...change }
  const reason = joined(firing, calendar)
  if (reason === undefined) {
    delete state.reasons
    delete state.reason
    return
  }
  state.reasons = { ...(firing === undefined ? {} : { firing }), ...(calendar === undefined ? {} : { calendar }) }
  state.reason = reason
}

/** Whether the stored time is still the one the pending request was made for, as after a kill before the admission answered. */
const unanswered = ({ pending, nextAt, dueFrom }: State) => pending !== undefined && !pending.retry && nextAt !== undefined
  && (pending.due === undefined ? nextAt < dueFrom! : nextAt === pending.due)

function writeState(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, contents)
  renameSync(temporary, path)
}

/** Add one gap and drop what is too old or too many, moving the start of the record past what was dropped. */
function record(state: State, gap: Gap, now: number): void {
  const gaps = state.gaps ?? []
  const previous = gaps.at(-1)
  // Only skips under the same cadence can cover every due time between them.
  const cadence = state.cadences?.at(-1)
  if (gap.kind === 'overrun' && previous?.kind === 'overrun' && previous.work === gap.work && cadence && previous.since >= cadence.since) {
    previous.until = gap.until
    previous.count = (previous.count ?? 1) + 1
  } else gaps.push(gap)
  const oldest = iso(now - GAP_DAYS * 86_400_000)
  const drop = (until: string) => { if (state.recordedSince === undefined || state.recordedSince < until) state.recordedSince = until }
  state.gaps = gaps.filter((entry, index) => {
    if (entry.until >= oldest && index >= gaps.length - GAP_LIMIT) return true
    drop(entry.until)
    return false
  })
  state.cadences = state.cadences?.filter(cadence => {
    if (cadence.until === undefined || cadence.until >= oldest) return true
    drop(cadence.until)
    return false
  })
}

/**
 * End the open cadence. Due times it reached and never settled are recorded, because nothing asks them any more. An
 * expression for which the calendar never gave a time is not kept: asking for its due times would fail again.
 */
function closeCadence(state: State, now: number): void {
  const open = state.cadences?.at(-1)
  if (!open || open.until !== undefined) return
  open.until = iso(now)
  let since = state.dueFrom
  const due = state.pending?.due
  if (due !== undefined && unanswered(state)) {
    // Its request is still to be sent again, so only what came after it is dropped.
    record(state, { kind: 'uncertain', since: due, until: due, detail: 'the Host ended before the answer' }, now)
    since = now - Date.parse(due) < MINUTE ? undefined : iso(Date.parse(due) + 1)
  }
  if (since !== undefined && since <= open.until) record(state, { kind: 'dropped', since, until: open.until }, now)
  if (state.at !== open.at) state.cadences = state.cadences!.filter(cadence => cadence !== open)
}

/** Whether the file was last written without keeping the record, so due times may have passed unrecorded. */
const unrecorded = (state: State) => !state.cadences || state.seal !== digest(state)

function gapMessage({ kind, since, until, count, work, detail }: Gap): string {
  const span = since === until ? `The due time ${since}` : `The due times from ${since} through ${until}`
  switch (kind) {
    case 'missed': return `${span} passed while no Host served the Schedule; one late Firing at most stands for them.`
    case 'overrun': return `${span}${count === undefined ? '' : `, ${count} in all,`} fired nothing: Work ${work} was running.`
    case 'refused': return `${span} admitted no Work: ${detail}`
    case 'uncertain': return `${span} got no receipt at once, and the request was kept to be sent again: ${detail}`
    case 'calendar': return `${span} passed while the calendar could not be read: ${detail}`
    case 'delayed': return `${span} passed while an earlier turn of the Schedule was not finished or its state could not be written; one late Firing at most stands for them.`
    case 'idle': return `${span} passed while no turn of the Schedule ran: the machine slept, the Host stood still or the clock was set forward; one late Firing at most stands for them.`
    case 'dropped': return `${span} fired nothing: the cadence was changed or the Schedule removed first.`
  }
}

/** Time and the machine's calendar command can be controlled without replacing the row's rules. */
export function createSchedules(raw: unknown, io: Io): ScheduleService {
  const host: Serving = io.host ?? { turns: new Map() }
  const entries = validateSchedules(raw).map(plan => {
    const path = join(io.home, 'schedules', `${plan.name}.json`)
    let state: State = { next: 0 }
    let persisted: string | undefined
    let unreadable: string | undefined
    const now = io.now()
    let served = false
    try {
      state = readState(path)
      persisted = `${JSON.stringify(state, null, 2)}\n`
      if (unrecorded(state)) {
        served = true
        state.recordedSince = iso(now)
        state.cadences = []
      }
      // Another release changed the reason. It had no next time only while the calendar failed.
      if (state.reason !== joined(state.reasons?.firing, state.reasons?.calendar)) {
        const { reason } = state
        delete state.reasons
        explain(state, state.nextAt === undefined ? { calendar: reason } : { firing: reason })
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unreadable = `${path}: ${message(error)}`
      // A Schedule with a Work is not new: its state file is lost.
      else if (io.work.show(workIdOf(`schedule/${plan.name}/0`))) state.recordedSince = iso(now)
    }
    const open = state.cadences?.at(-1)
    const adopted = !open || open.until !== undefined || open.at !== plan.at
    if (adopted) closeCadence(state, now)
    if (state.at !== plan.at) delete state.nextAt
    if (adopted) {
      state.cadences = [...(state.cadences ?? []), { at: plan.at, since: iso(now) }]
      // The stored time of a Schedule added again still fires, but was due when the Schedule did not exist.
      state.dueFrom = state.nextAt !== undefined && (served || Date.parse(state.nextAt) > now) ? state.nextAt : iso(now)
    }
    const turns: Turns = (adopted ? undefined : host.turns.get(plan.name)) ?? { ended: now, idle: [] }
    host.turns.set(plan.name, turns)
    return { plan, path, state, unreadable, persisted, adopted, created: now, turns,
      /** Why the state on disk is not the one here. */
      unwritten: undefined as string | undefined,
      calendarAfter: 0, admissionAfter: 0, turning: undefined as Promise<void> | undefined }
  })
  function save(entry: typeof entries[number]): void {
    const contents = contentsOf(entry.state)
    if (contents !== entry.persisted) {
      try { writeState(entry.path, contents) } catch (error) {
        entry.unwritten = message(error)
        throw error
      }
      entry.persisted = contents
    }
    entry.unwritten = undefined
  }
  const reasonOf = ({ unreadable, state, unwritten }: typeof entries[number]) => unreadable ?? joined(state.reason, state.refusedFiles, unwritten)
  /** Why nothing settled the due times from `since` until now, a gap for each reason. A part under a minute joins its neighbour. */
  function passed(entry: typeof entries[number], since: number, now: number): Gap[] {
    const found: Gap[] = []
    const failed = entry.turns.calendarError
    let start = since
    const part = (gap: Pick<Gap, 'kind' | 'detail'>, until: number, least = MINUTE) => {
      if (until - start < least) return
      found.push({ ...gap, since: iso(start), until: iso(until) })
      start = until
    }
    const awake = (until: number) => {
      part({ kind: 'delayed' }, Math.min(until, failed?.at ?? until))
      if (failed) part({ kind: 'calendar', detail: failed.reason.slice(0, 300) }, until)
    }
    // A cadence adopted now began just before the row served.
    if (since < entry.created) part({ kind: 'missed' }, Math.min(servingSince, now), 1)
    for (const { from, until } of entry.turns.idle) {
      awake(from)
      part({ kind: 'idle' }, until)
    }
    awake(now)
    found.at(-1)!.until = iso(now)
    return found
  }
  /** Ask for the next time, or keep the reason why it is not known. */
  async function calendar(entry: typeof entries[number]): Promise<void> {
    const { state, plan, turns } = entry
    try {
      state.nextAt = parseCalendar(await io.calendar(plan.at))
      state.at = plan.at
    } catch (error) {
      turns.calendarError = { at: turns.calendarError?.at ?? io.now(), reason: message(error) }
      entry.calendarAfter = io.now() + 60_000
      explain(state, { calendar: message(error) })
      return
    }
    explain(state, { calendar: undefined })
    // systemd gives the next time from now, so whatever was due since the last settled time is passed over.
    const now = io.now()
    const since = state.dueFrom!
    const cadence = state.cadences!.at(-1)!
    if (now - Date.parse(since) >= MINUTE) {
      for (const gap of passed(entry, Date.parse(since), now)) record(state, gap, now)
    } else if (since === cadence.since) cadence.since = iso(now)
    state.dueFrom = state.nextAt
    delete turns.calendarError
    turns.idle = []
  }
  function outcome(entry: typeof entries[number]): void {
    const { plan, state } = entry
    const last = state.last
    if (!last || state.settledFiring === last.firing) return
    const status = io.work.show(last.work)?.status
    if (status === 'succeeded') {
      state.trouble = state.trouble?.filter(item => item.kind !== 'failing')
    } else if (status === 'failed' && last.request.project === plan.project && (last.retry || (last.retryAsked && !state.pending))) {
      const previous = state.trouble?.find(item => item.kind === 'failing')
      const count = (previous?.count ?? 0) + 1
      state.trouble = [...(state.trouble ?? []).filter(item => item.kind !== 'failing'), {
        kind: 'failing', since: previous?.since ?? new Date(io.now()).toISOString(), count, work: last.work,
        message: count === 1 ? '1 consecutive Question failed after its retry.' : `${count} consecutive Questions failed after their retries.`,
      }]
    } else return
    state.settledFiring = last.firing
    save(entry)
  }
  function refused(entry: typeof entries[number], due: string | undefined, error: unknown): void {
    if (due !== undefined) record(entry.state, { kind: 'refused', since: due, until: due, detail: message(error).slice(0, 300) }, io.now())
  }
  /** The request of the next Question. Every file is read afresh, so that each refused one is named at each Firing. */
  async function question({ plan, state }: typeof entries[number]): Promise<Pick<Pending, 'file' | 'request'> & { refusedFiles?: string }> {
    const directory = join(io.home, 'projects', plan.project, 'schedules', plan.name)
    type Found = { file: string; task: Record<string, unknown> }
    let first: Found | undefined
    let next: Found | undefined
    const refusals: string[] = []
    let refusedCount = 0
    for await (const entry of questionEntries(directory, parseQuestion)) {
      const refusal = entry.refusal ?? (plan.round !== undefined && 'round' in entry.task ? "holds round beside the Schedule's round" : undefined)
      if (refusal !== undefined) {
        if (++refusedCount <= REFUSED_SHOWN) refusals.push(`${entry.path}: ${refusal}`)
      } else if (entry.refusal === undefined) {
        first ??= entry
        if (state.lastQuestion === undefined || entry.file > state.lastQuestion) next ??= entry
      }
    }
    if (refusedCount > REFUSED_SHOWN) refusals.push(`and ${refusedCount - REFUSED_SHOWN} more`)
    const found = next ?? first
    if (!found) throw new Error(refusals.join('; ') || `${directory}: Question directory is empty`)
    const { file, task } = found
    return { ...(refusals.length ? { refusedFiles: refusals.join('; ') } : {}), file, request: {
      workflow: plan.workflow, project: plan.project, ...(plan.tier === undefined ? {} : { tier: plan.tier }), ...(plan.reports === undefined ? {} : { reports: plan.reports }),
      task: { ...task, ...(plan.round === undefined ? {} : { round: String(plan.round) }) },
    } }
  }
  async function submit(entry: typeof entries[number]): Promise<void> {
    const { plan, state } = entry
    const pending = state.pending!
    const key = `schedule/${plan.name}/${pending.firing}${pending.retry ? '/retry' : ''}`
    let work = workIdOf(key)
    // Any answer takes the due time away in the write that keeps the answer, so a kill cannot leave it to be handled again.
    const own = unanswered(state)
    try {
      if (pending.request.project === plan.project) {
        const receipt = await io.work.submit({ ...pending.request, key })
        if (receipt.key !== key) throw new Error(`receipt is for ${receipt.key}, expected ${key}`)
        work = receipt.work
      } else if (!io.work.show(work)) {
        // Settings no longer name that Project: a Work it already admitted is kept, and nothing new is admitted there.
        throw new ApiError('refused', `the Project is now ${plan.project}, so the request for ${pending.request.project} is dropped: it was never admitted`)
      }
    } catch (error) {
      if (own) delete state.nextAt
      if (error instanceof ApiError && (error.code === 'refused' || error.code === 'invalid_params')) {
        delete state.pending
        if (pending.retry) outcome(entry)
        else refused(entry, pending.due, error)
      } else {
        entry.admissionAfter = io.now() + 60_000
        const { due } = pending
        if (due !== undefined && !state.gaps?.some(gap => gap.kind === 'uncertain' && gap.since === due)) {
          record(state, { kind: 'uncertain', since: due, until: due, detail: message(error).slice(0, 300) }, io.now())
        }
      }
      throw error
    }
    if (own) delete state.nextAt
    if (!pending.retry) {
      delete state.skipped
      state.trouble = state.trouble?.filter(item => item.kind !== 'overrun' && item.kind !== 'missed')
    }
    if (!pending.retry && pending.missedAt !== undefined) {
      state.trouble = [...(state.trouble ?? []), {
        kind: 'missed', since: pending.missedAt, work,
        message: `Firing due ${pending.missedAt} was made more than one minute late.`,
      }]
    }
    state.last = { ...pending, work }
    state.next = pending.firing + 1
    state.lastQuestion = pending.file
    delete state.pending
    explain(state, { firing: undefined })
    save(entry)
  }
  /** Whether a Firing for `due` made now is late because no Host served at that time. */
  const missed = (due: string) => Date.parse(due) < servingSince && io.now() - Date.parse(due) > MINUTE
  async function turn(entry: typeof entries[number]): Promise<void> {
    const { plan, state, turns } = entry
    if (entry.unreadable) return
    if (io.now() - turns.ended >= MINUTE) turns.idle.push({ from: turns.ended, until: io.now() })
    // The start of a cadence, and what an earlier turn could not write, are on disk before anything is submitted.
    if (entry.adopted || entry.unwritten !== undefined) { save(entry); entry.adopted = false }
    try {
      // A request with an uncertain receipt keeps the original Task and idempotency key.
      if (state.pending) {
        if (io.now() < entry.admissionAfter) return
        const { pending } = state
        const due = pending.due ?? (unanswered(state) ? state.nextAt : undefined)
        if (!pending.retry && due !== undefined && missed(due)) pending.missedAt = due
        await submit(entry)
      }
      if (stopped) return
      outcome(entry)
      if (state.last && state.last.request.project === plan.project && !state.last.retry && !state.last.retryAsked && io.work.show(state.last.work)?.status === 'failed') {
        state.last.retryAsked = true
        const { firing, file, request } = state.last
        state.pending = { firing, file, request, retry: true }
        save(entry)
        await submit(entry)
        if (stopped) return
        // A retry may have ended already, and the due Firing below replaces it.
        outcome(entry)
      }
      if (state.nextAt !== undefined && Date.parse(state.nextAt) <= io.now()) {
        const at = state.nextAt
        // One from before the Schedule was added again fires, and is in no gap.
        const due = Date.parse(at) < Date.parse(state.dueFrom!) ? undefined : at
        const running = state.last && io.work.show(state.last.work)?.status === 'running'
        const asked = running ? undefined : await question(entry).catch((error: unknown) => ({ error }))
        // The due time is not consumed: the next start finds it.
        if (stopped) return
        // Otherwise it is, also on a skipped or refused Firing. A restart never queues missed times.
        if (asked) {
          delete state.refusedFiles
          if ('error' in asked) {
            refused(entry, due, asked.error)
            delete state.nextAt
            throw asked.error
          }
          const { refusedFiles, ...next } = asked
          if (refusedFiles !== undefined) state.refusedFiles = refusedFiles
          state.pending = { firing: state.next, retry: false, ...(due === undefined ? {} : { due }), ...(missed(at) ? { missedAt: at } : {}), ...next }
          save(entry)
          await submit(entry)
        } else {
          const { work } = state.last!
          if (due !== undefined) record(state, { kind: 'overrun', since: due, until: due, count: 1, work }, io.now())
          state.skipped ??= { since: at, count: 0 }
          state.skipped.count++
          if (state.skipped.count >= 2) {
            state.trouble = [...(state.trouble ?? []).filter(item => item.kind !== 'overrun'), {
              kind: 'overrun', since: state.skipped.since, count: state.skipped.count, work,
              message: `${state.skipped.count} consecutive Firings skipped while Work ${work} runs.`,
            }]
          }
          delete state.nextAt
          save(entry)
        }
      }
    } catch (error) {
      // A state that cannot be written is no fault of the Question or its admission, and nothing goes on without it.
      if (entry.unwritten !== undefined) throw error
      explain(state, { firing: message(error) })
      save(entry)
    }
    // Also after a Question or admission failure.
    if (state.nextAt === undefined && io.now() >= entry.calendarAfter) {
      await calendar(entry)
      save(entry)
    }
  }
  /** The state files of Schedules that are not in the settings. Throws when they cannot be listed. */
  const others = () => {
    const directory = join(io.home, 'schedules')
    let files: string[] = []
    try { files = readdirSync(directory) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    return files.filter(file => /^[a-z0-9-]+\.json$/.test(file)).map(file => join(directory, file)).filter(path => !entries.some(entry => entry.path === path))
  }
  /** The first start without a Schedule ends its cadence. A file that cannot be read or written makes the report say so. */
  let retired = false
  function retire(): void {
    if (retired) return
    retired = true
    let paths: string[] = []
    try { paths = others() } catch { return }
    for (const path of paths) {
      try {
        const state = readState(path)
        const open = state.cadences?.at(-1)
        if (unrecorded(state)) {
          state.recordedSince = iso(io.now())
          state.cadences = []
        } else if (open && open.until === undefined) closeCadence(state, io.now())
        else continue
        writeState(path, contentsOf(state))
      } catch { /* history reads the file again and gives the reason */ }
    }
  }
  /** The due times of `at` from `from` until before `to`, and the first one after them. */
  async function list(at: string, from: number, to: number): Promise<{ times: number[]; next: number }> {
    const times: number[] = []
    let after = from - 1_000
    for (let page = 0; page < LIST_PAGES; page++) {
      const found = parseTimes(await io.calendar(at, { after: iso(after), count: LIST_SIZE })).map(time => Date.parse(time))
      for (const time of found) {
        if (time >= to) return { times, next: time }
        if (time >= from) times.push(time)
      }
      if (found.length < LIST_SIZE) return { times, next: Infinity }
      after = found.at(-1)!
    }
    throw new Error(`${at} has more than ${LIST_PAGES * LIST_SIZE} due times in the period`)
  }
  /** Count the due times of one Schedule in a period, or throw why they cannot be told. */
  async function count(name: string, state: State, active: boolean, from: number, to: number): Promise<Pick<DueTimes, 'due' | 'unreported' | 'unreportedAt'>> {
    if (!active && unrecorded(state)) throw new Error('its due times have no record or the seal does not fit')
    if (state.recordedSince !== undefined && from <= Date.parse(state.recordedSince)) throw new Error(`its due times are recorded only since ${state.recordedSince}`)
    const { cadences = [], gaps = [] } = state
    const settled = Date.parse(state.dueFrom ?? '')
    const open = cadences.at(-1)
    if (open && open.until === undefined) {
      if (!active) throw new Error('it is not in the settings and its removal could not be recorded')
      if (settled < to && io.now() - settled >= MINUTE) throw new Error(`the due times from ${state.dueFrom} are not settled yet${state.reason === undefined ? '' : `: ${state.reason}`}`)
    }
    const admitted: number[] = []
    for (let firing = state.next; firing >= 0; firing--) {
      const work = io.work.show(workIdOf(`schedule/${name}/${firing}`))
      if (!work) continue
      admitted.push(Date.parse(work.admittedAt))
      if (admitted.at(-1)! < from) break
    }
    let due = 0
    const without: string[] = []
    for (const cadence of cadences) {
      const end = cadence.until === undefined ? Infinity : Date.parse(cadence.until)
      const first = Math.max(from, Date.parse(cadence.since) + 1)
      const last = Math.min(to, end)
      if (first >= last) continue
      const { times, next } = await list(cadence.at, first, last)
      for (const [index, time] of times.entries()) {
        if (cadence === open && end === Infinity && (state.nextAt === undefined ? time > settled : time >= settled)) continue
        due++
        // A Firing is made at its due time, so its Work is the one admitted before the next.
        const before = Math.min(times[index + 1] ?? next, end)
        if (admitted.some(at => at >= time && at < before) || gaps.some(gap => Date.parse(gap.since) <= time && time <= Date.parse(gap.until))) continue
        without.push(iso(time))
      }
    }
    return { due, unreported: without.length, unreportedAt: without.slice(0, 20) }
  }
  let timer: NodeJS.Timeout | undefined
  let stopped = false
  // Only a time that passed before the Host served can have been missed.
  let servingSince = host.since ?? io.now()
  const service: ScheduleService = {
    start() {
      retire()
      servingSince = host.since ??= io.now()
      if (timer || !entries.length) return
      stopped = false
      timer = setInterval(() => { void service.tick() }, 1_000)
      timer.unref()
      void service.tick()
    },
    async stop() {
      stopped = true
      clearInterval(timer)
      timer = undefined
      await Promise.all(entries.map(entry => entry.turning))
    },
    async tick() {
      if (stopped) return
      retire()
      await Promise.all(entries.map(entry => entry.turning ??= turn(entry)
        .catch(error => { entry.unwritten ??= message(error) })
        .finally(() => { entry.turning = undefined; entry.turns.ended = io.now() })))
    },
    async history({ since, until }) {
      const from = since === undefined ? -Infinity : Date.parse(since)
      // The end is not in the period, but this moment is.
      const to = Math.min(until === undefined ? Infinity : Date.parse(until), io.now() + 1)
      let removed: string[] = []
      let unlisted: DueTimes[] = []
      try { removed = others() } catch (error) {
        unlisted = [{ name: '(removed Schedules)', unknown: `the state files cannot be listed: ${message(error)}`, gaps: [] }]
      }
      // Each state is read as it is now: a turn may change it while systemd answers.
      const known = [
        ...entries.map(entry => ({ name: entry.plan.name, active: true, read: () => {
          if (entry.unreadable) throw new Error(entry.unreadable)
          return { ...structuredClone(entry.state), reason: reasonOf(entry) }
        } })),
        ...removed.map(path => ({ name: basename(path, '.json'), active: false, read: () => {
          try { return readState(path) } catch (error) { throw new Error(`${path}: ${message(error)}`) }
        } })),
      ]
      return unlisted.concat(await Promise.all(known.map(async ({ name, active, read }): Promise<DueTimes> => {
        let gaps: Gap[] = []
        const shown = () => ({
          gaps: gaps.slice(-GAPS_SHOWN).map(gap => {
            const { detail: _, ...rest } = gap
            return { ...rest, message: gapMessage(gap) }
          }),
          ...(gaps.length > GAPS_SHOWN ? { gapsOmitted: gaps.length - GAPS_SHOWN } : {}),
        })
        try {
          const state = read()
          gaps = (state.gaps ?? []).filter(gap => Date.parse(gap.since) < to && Date.parse(gap.until) >= from)
          return { name, ...await count(name, state, active, from, to), ...shown() }
        } catch (error) {
          return { name, unknown: message(error), ...shown() }
        }
      })))
    },
    status() {
      return entries.map(entry => ({ ...entry, reason: reasonOf(entry) })).map(({ plan, state, reason }) => ({ name: plan.name, ...(state.nextAt === undefined ? {} : { nextAt: state.nextAt }),
        ...(state.last === undefined ? {} : { last: { work: state.last.work, status: io.work.show(state.last.work)?.status ?? 'failed', retry: state.last.retry } }),
        ...(reason === undefined ? {} : { reason }),
        ...(!state.trouble?.length ? {} : { trouble: state.trouble }),
      }))
    },
  }
  return service
}

/** Read only systemd's UTC times, never the machine's local abbreviation. */
export function parseTimes(output: string): string[] {
  if (/Failed to parse calendar specification/.test(output)) throw new Error(output.trim())
  // Where the zone is UTC, systemd prints no `(in UTC):` line and names the zone UTC or GMT. London in winter ends its
  // local lines in GMT too, so an `(in UTC):` line leaves only such lines to count.
  const label = output.includes('(in UTC):') ? String.raw`\(in UTC\):` : String.raw`Next elapse:|Iter(?:\.|ation) #\d+:`
  const found = [...output.matchAll(new RegExp(String.raw`(?:${label})\s+\w+ (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) (?:UTC|GMT)(?:\s|$)`, 'g'))]
  if (!found.length && !/Next elapse:\s*never/.test(output)) throw new Error('systemd-analyze calendar gave no next UTC time')
  return found.map(([, date, clock]) => {
    const time = new Date(`${date}T${clock}Z`)
    if (!Number.isFinite(time.getTime())) throw new Error('systemd-analyze calendar gave an invalid UTC time')
    return time.toISOString()
  })
}

export function parseCalendar(output: string): string {
  const [next] = parseTimes(output)
  if (next === undefined) throw new Error('calendar expression never elapses')
  return next
}

export const name = 'schedule'
export const inject = ['work']

declare module '@deepseek-ai/cordis' {
  interface Context { schedule: ScheduleService }
}

/** One Host runs in a process, and the row is applied again at each edit of its config. */
const host: Serving = { turns: new Map() }

export function apply(ctx: Context, config: unknown): void {
  const service = createSchedules(config, {
    home: hostHome(), work: ctx.work, now: Date.now, calendar: machineCalendar(process.platform, Date.now), host,
  })
  ctx.provide('schedule', service)
  ctx.effect(() => () => service.stop(), 'Schedules')
}
