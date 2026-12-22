/** Schedules declared in the Host's settings. */
import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { parse } from 'yaml'
import { ApiError, operations, type Params, type Result } from '@system/api'
import { hostHome } from '@system/api/socket'
import { reportsRefusal, workIdOf, type WorkService } from '@system/work'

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
  calendar(at: string): Promise<string>
}
const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function validateSchedules(raw: unknown): Declaration[] {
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
interface Pending { firing: number; file: string; request: Request; retry: boolean; missedAt?: string }
type Trouble = NonNullable<Result<'host.status'>['schedules'][number]['trouble']>[number]
interface State {
  settledFiring?: number
  trouble?: Trouble[]
  skipped?: { since: string; count: number }
  next: number
  at?: string
  nextAt?: string
  lastQuestion?: string
  last?: Pending & { work: string; retryAsked?: boolean }
  pending?: Pending
  reason?: string
}
export interface ScheduleService {
  validate(config: unknown): void
  start(): void
  stop(): Promise<void>
  tick(): Promise<void>
  status(): Result<'host.status'>['schedules']
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** Time and the machine's calendar command can be controlled without replacing the row's rules. */
export function createSchedules(raw: unknown, io: Io): ScheduleService {
  const entries = validateSchedules(raw).map(plan => {
    const path = join(io.home, 'schedules', `${plan.name}.json`)
    let state: State = { next: 0 }
    let persisted: string | undefined
    let unreadable: string | undefined
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8'))
      if (!isMap(saved) || !Number.isSafeInteger(saved.next) || (saved.next as number) < 0) throw new Error('state is not one this Schedule wrote')
      state = saved as unknown as State
      persisted = JSON.stringify(state)
      if (state.at !== plan.at) delete state.nextAt
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unreadable = `${path}: ${message(error)}`
    }
    return { plan, path, state, unreadable, persisted, calendarAfter: 0, admissionAfter: 0, turning: undefined as Promise<void> | undefined }
  })
  function save(entry: typeof entries[number]): void {
    const contents = JSON.stringify(entry.state)
    if (contents === entry.persisted) return
    mkdirSync(dirname(entry.path), { recursive: true })
    const temporary = `${entry.path}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(entry.state, null, 2)}\n`)
    renameSync(temporary, entry.path)
    entry.persisted = contents
  }
  async function calendar(entry: typeof entries[number]): Promise<void> {
    try {
      entry.state.nextAt = parseCalendar(await io.calendar(entry.plan.at))
      entry.state.at = entry.plan.at
    } catch (error) {
      entry.calendarAfter = io.now() + 60_000
      throw error
    }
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
  async function submit(entry: typeof entries[number]): Promise<void> {
    const { plan, state } = entry
    const pending = state.pending!
    const key = `schedule/${plan.name}/${pending.firing}${pending.retry ? '/retry' : ''}`
    try {
      let work = workIdOf(key)
      if (pending.request.project === plan.project) {
        const receipt = await io.work.submit({ ...pending.request, key })
        if (receipt.key !== key) throw new Error(`receipt is for ${receipt.key}, expected ${key}`)
        work = receipt.work
      } else if (!io.work.show(work)) {
        // Settings no longer name that Project: a Work it already admitted is kept, and nothing new is admitted there.
        throw new ApiError('refused', `the Project is now ${plan.project}, so the request for ${pending.request.project} is dropped: it was never admitted`)
      }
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
      delete state.reason
      save(entry)
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'refused' || error.code === 'invalid_params')) {
        delete state.pending
        if (pending.retry) outcome(entry)
      } else entry.admissionAfter = io.now() + 60_000
      throw error
    }
  }
  async function turn(entry: typeof entries[number]): Promise<void> {
    const { plan, state } = entry
    if (entry.unreadable) { state.reason = entry.unreadable; return }
    let askedCalendar = false
    try {
      // A request with an uncertain receipt keeps the original Task and idempotency key.
      if (state.pending) {
        if (io.now() < entry.admissionAfter) return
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
        try {
          if (!state.last || io.work.show(state.last.work)?.status !== 'running') {
            const directory = join(io.home, 'projects', plan.project, 'schedules', plan.name)
            const files = readdirSync(directory).filter(file => file.endsWith('.yml')).sort()
            if (!files.length) throw new Error(`${directory}: Question directory is empty`)
            const file = files.find(file => state.lastQuestion === undefined || file > state.lastQuestion) ?? files[0]!
            const path = join(directory, file)
            const task: unknown = parse(readFileSync(path, 'utf8'))
            if (!isMap(task)) throw new Error(`${path}: Question must be a YAML map`)
            if (plan.round !== undefined && 'round' in task) throw new Error(`${path}: Question holds round beside the Schedule's round`)
            state.pending = { firing: state.next, file, retry: false, ...(Date.parse(state.nextAt) < servingSince && io.now() - Date.parse(state.nextAt) > 60_000 ? { missedAt: state.nextAt } : {}), request: {
              workflow: plan.workflow, project: plan.project, ...(plan.tier === undefined ? {} : { tier: plan.tier }), ...(plan.reports === undefined ? {} : { reports: plan.reports }),
              task: { ...task, ...(plan.round === undefined ? {} : { round: String(plan.round) }) },
            } }
            save(entry)
            await submit(entry)
          } else {
            state.skipped ??= { since: state.nextAt, count: 0 }
            state.skipped.count++
            if (state.skipped.count >= 2) {
              state.trouble = [...(state.trouble ?? []).filter(item => item.kind !== 'overrun'), {
                kind: 'overrun', since: state.skipped.since, count: state.skipped.count, work: state.last.work,
                message: `${state.skipped.count} consecutive Firings skipped while Work ${state.last.work} runs.`,
              }]
            }
          }
        } finally {
          // Consume this due time even on a skipped or refused Firing. A restart never queues missed times.
          delete state.nextAt
          save(entry)
        }
      }
      if (state.nextAt === undefined && io.now() >= entry.calendarAfter) {
        askedCalendar = true
        await calendar(entry)
        delete state.reason
        save(entry)
      }
    } catch (error) {
      state.reason = message(error)
      // Still ask for the next time after a Question or admission failure.
      if (state.nextAt === undefined && !askedCalendar && io.now() >= entry.calendarAfter) {
        try { await calendar(entry) } catch (error) { state.reason += `; ${message(error)}` }
      }
      save(entry)
    }
  }
  let timer: NodeJS.Timeout | undefined
  let stopped = false
  // Only a time that passed before the row served can have been missed.
  let servingSince = io.now()
  const service: ScheduleService = {
    validate(config) { validateSchedules(config) },
    start() {
      if (timer || !entries.length) return
      stopped = false
      servingSince = io.now()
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
      await Promise.all(entries.map(entry => entry.turning ??= turn(entry)
        .catch(error => { entry.state.reason = message(error) })
        .finally(() => { entry.turning = undefined })))
    },
    status() {
      return entries.map(({ plan, state }) => ({ name: plan.name, ...(state.nextAt === undefined ? {} : { nextAt: state.nextAt }),
        ...(state.last === undefined ? {} : { last: { work: state.last.work, status: io.work.show(state.last.work)?.status ?? 'failed', retry: state.last.retry } }),
        ...(state.reason === undefined ? {} : { reason: state.reason }),
        ...(!state.trouble?.length ? {} : { trouble: state.trouble }),
      }))
    },
  }
  return service
}

/** Read only systemd's UTC time, never the machine's local abbreviation. */
export function parseCalendar(output: string): string {
  if (/Failed to parse calendar specification/.test(output)) throw new Error(output.trim())
  if (/Next elapse:\s*never/.test(output)) throw new Error('calendar expression never elapses')
  const found = output.match(/(?:Next elapse:|\(in UTC\):)\s+\w+ (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC(?:\s|$)/)
  if (!found) throw new Error('systemd-analyze calendar gave no next UTC time')
  const time = new Date(`${found[1]}T${found[2]}Z`)
  if (!Number.isFinite(time.getTime())) throw new Error('systemd-analyze calendar gave an invalid UTC time')
  return time.toISOString()
}

export const name = 'schedule'
export const inject = ['work']

declare module '@deepseek-ai/cordis' {
  interface Context { schedule: ScheduleService }
}

export function apply(ctx: Context, config: unknown): void {
  const execute = promisify(execFile)
  const service = createSchedules(config ?? { schedules: [] }, {
    home: hostHome(), work: ctx.work, now: Date.now,
    async calendar(at) {
      try {
        const { stdout } = await execute('systemd-analyze', ['calendar', at], { env: { ...process.env, LC_ALL: 'C', SYSTEMD_LOG_COLOR: '0' }, timeout: 10_000, maxBuffer: 64 * 1024 })
        return stdout
      } catch (error) {
        const failure = error as Error & { stderr?: string }
        throw new Error(`systemd-analyze calendar: ${failure.stderr?.trim() || failure.message}`)
      }
    },
  })
  ctx.provide('schedule', service)
  ctx.effect(() => () => service.stop(), 'Schedules')
}
