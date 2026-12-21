/**
 * The schedule client: a timer runs `schedule fire --file <declaration>`, and each firing submits at most one Task of the
 * declared list through the client contract. The position and the request in flight are one file in the Host home.
 *
 * Exit status as the command line: 0 done; 1 the Host refused or failed the request; 2 usage; 3 not connected.
 */
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { ApiError, type OperationName } from '@system/api'
import { parse } from 'yaml'

export interface Io {
  /** Ask the Host for one operation: the result, or a rejection with an `ApiError`. */
  call(name: OperationName, params: unknown): Promise<unknown>
  /** The Host home: the states are in `<home>/schedules`. */
  home: string
  stdout(text: string): void
  stderr(text: string): void
}

class Usage extends Error {}

interface Declaration {
  name: string
  workflow: string
  fields: Record<string, string>
  /** The research round the declaration names, written into each Task. */
  round?: string
  at?: string | string[]
  tasks: string[]
}

interface State {
  next: number
  previous?: string
  pending?: { firing: number; file: string; request: Record<string, unknown> }
}

const FIELDS = ['name', 'workflow', 'project', 'repository', 'ref', 'tier', 'round', 'tasks', 'at']
const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function readYaml(path: string): unknown {
  try {
    return parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Usage(`${path}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`)
  }
}

function declaration(file: string): Declaration {
  const path = resolve(file)
  const read = readYaml(path)
  if (!isMap(read)) throw new Usage(`${path}: the top level must be a map`)
  for (const key of Object.keys(read)) if (!FIELDS.includes(key)) throw new Usage(`${path}: unknown field ${JSON.stringify(key)}; the fields are ${FIELDS.join(', ')}`)
  const { name, workflow, tasks } = read
  if (typeof name !== 'string' || name.length > 40 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) throw new Usage(`${path}: name must be 1 to 40 lowercase letters or digits with single hyphens between them`)
  if (typeof workflow !== 'string' || workflow === '') throw new Usage(`${path}: workflow must be a non-empty string`)
  if (!Array.isArray(tasks) || tasks.length === 0 || tasks.some((task) => typeof task !== 'string' || task === '')) throw new Usage(`${path}: tasks must be a list of at least one path to a Task file`)
  const at = read.at
  if (at !== undefined) {
    const times = Array.isArray(at) ? at : [at]
    if (times.length === 0 || times.some((time) => typeof time !== 'string' || time.trim() === '' || /[\r\n]/.test(time))) throw new Usage(`${path}: at must be a non-empty single-line calendar expression or a list of at least one`)
  }
  const fields: Record<string, string> = {}
  for (const key of ['project', 'repository', 'ref', 'tier']) {
    if (read[key] === undefined) continue
    if (typeof read[key] !== 'string' || read[key] === '') throw new Usage(`${path}: ${key} must be a non-empty string`)
    fields[key] = read[key]
  }
  let round: string | undefined
  if (read.round !== undefined) {
    if (typeof read.round !== 'number' || !Number.isSafeInteger(read.round) || read.round < 1) throw new Usage(`${path}: round must be a positive whole number`)
    if (fields.project === undefined) throw new Usage(`${path}: round needs project`)
    round = String(read.round)
  }
  return { name, workflow, fields, round, at: at as Declaration['at'], tasks: (tasks as string[]).map((task) => resolve(dirname(path), task)) }
}

const statePath = (io: Io, name: string) => join(io.home, 'schedules', `${name}.json`)

function readState(path: string): State {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { next: 0 }
    throw error
  }
  try {
    const state = JSON.parse(text) as State
    if (Number.isSafeInteger(state.next) && state.next >= 0) return state
  } catch {}
  throw new Usage(`${path}: the state is not one this schedule wrote`)
}

function writeState(path: string, state: State): void {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`)
  renameSync(temporary, path)
}

/** A Task file as a map; when the declaration names a round, the file must not hold one. */
function taskAt(path: string, round?: string): Record<string, unknown> {
  const task = readYaml(path)
  if (!isMap(task)) throw new Usage(`${path}: the Task file must be a YAML map`)
  if (round !== undefined && 'round' in task) throw new Usage(`${path}: the Task file holds round, and the declaration names the round`)
  return task
}

/** The status of the previous Work, when there is one. */
async function statusOf(io: Io, state: State): Promise<string | undefined> {
  if (state.previous === undefined) return undefined
  return ((await io.call('work.show', { work: state.previous })) as { status: string }).status
}

const out = (io: Io, body: object) => io.stdout(`${JSON.stringify(body, null, 2)}\n`)

async function fire(file: string, io: Io): Promise<number> {
  const plan = declaration(file)
  const path = statePath(io, plan.name)
  const state = readState(path)
  if (!state.pending) {
    if ((await statusOf(io, state)) === 'running') {
      out(io, { outcome: 'waiting', work: state.previous })
      return 0
    }
    if (plan.round !== undefined) for (const task of plan.tasks) taskAt(task, plan.round)
    const index = state.next % plan.tasks.length
    const taskFile = plan.tasks[index]!
    state.pending = { firing: state.next, file: taskFile, request: { workflow: plan.workflow, ...plan.fields, task: { ...taskAt(taskFile, plan.round), ...(plan.round === undefined ? {} : { round: plan.round }) } } }
    writeState(path, state)
  }
  const { firing, file: taskFile, request } = state.pending
  const key = `schedule/${plan.name}/${firing}`
  let receipt: { work: string; key: string; duplicate: boolean }
  try {
    receipt = (await io.call('work.submit', { ...request, key })) as typeof receipt
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'refused' || error.code === 'invalid_params')) {
      const { pending: _gone, ...rest } = state
      writeState(path, rest)
    }
    throw error
  }
  if (receipt.key !== key) throw new ApiError('internal', `the receipt is for the key ${JSON.stringify(receipt.key)}, not ${JSON.stringify(key)}`)
  writeState(path, { next: firing + 1, previous: receipt.work })
  out(io, { outcome: receipt.duplicate ? 'found' : 'submitted', work: receipt.work, firing, task: taskFile })
  return 0
}

/** Unit text is shared by install and check; systemd alone interprets calendar expressions. */
function units(file: string, plan: Declaration, io: Io) {
  const path = resolve(file)
  const home = resolve(io.home)
  if (/[\s%$"'\\]/.test(home) || /[\s%$"'\\]/.test(path)) throw new Usage(`${path}: the Host home and declaration path must not hold whitespace, %, $, quotes or backslashes`)
  const directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user')
  const name = `system-schedule-${plan.name}`
  const times = Array.isArray(plan.at) ? plan.at : [plan.at!]
  return {
    service: join(directory, `${name}.service`),
    timer: join(directory, `${name}.timer`),
    serviceText: `[Unit]\nDescription=System schedule ${plan.name}: one firing\n\n[Service]\nType=oneshot\nExecStart=${home}/bin/system schedule fire --file ${path}\n`,
    timerText: `[Unit]\nDescription=System schedule ${plan.name}\n\n[Timer]\n${times.map((time) => `OnCalendar=${time}\n`).join('')}Persistent=true\n\n[Install]\nWantedBy=timers.target\n`,
    name: `${name}.timer`,
    times,
  }
}

function readUnit(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

function unitStatus(expected: ReturnType<typeof units>): 'missing' | 'declared' | 'different' {
  const service = readUnit(expected.service)
  const timer = readUnit(expected.timer)
  if (service === undefined || timer === undefined) return 'missing'
  return service === expected.serviceText && timer === expected.timerText ? 'declared' : 'different'
}

function systemd(command: string, args: string[]): number {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 10000 })
  if (result.error) throw result.error
  if (result.status === null) throw new Error(`${command} ended with ${result.signal}`)
  return result.status
}

async function install(file: string, io: Io): Promise<number> {
  const plan = declaration(file)
  if (plan.at === undefined) throw new Usage(`${resolve(file)}: install needs at`)
  const expected = units(file, plan, io)
  const written = unitStatus(expected) !== 'declared'
  if (written) {
    for (const time of expected.times) {
      if (systemd('systemd-analyze', ['calendar', time]) !== 0) throw new Usage(`${resolve(file)}: systemd-analyze calendar refused ${JSON.stringify(time)}`)
    }
    for (const [path, text] of [[expected.service, expected.serviceText], [expected.timer, expected.timerText]] as const) {
      mkdirSync(dirname(path), { recursive: true })
      const temporary = `${path}.${process.pid}.tmp`
      writeFileSync(temporary, text)
      renameSync(temporary, path)
    }
    for (const args of [['--user', 'daemon-reload'], ['--user', 'try-restart', expected.name]]) {
      if (systemd('systemctl', args) !== 0) throw new Error(`systemctl ${args.join(' ')} failed`)
    }
  }
  const status = systemd('systemctl', ['--user', 'is-active', expected.name])
  if (status !== 0 && status !== 3) throw new Error(`systemctl --user is-active ${expected.name} failed (${status})`)
  const active = status === 0
  const message = [
    ...(!written ? ['Units are unchanged'] : []),
    ...(!active ? [`Enable the timer with systemctl --user enable --now ${expected.name}`] : []),
  ].join('. ')
  out(io, { schedule: plan.name, service: expected.service, timer: expected.timer, written, active, ...(message ? { message } : {}) })
  return 0
}

async function check(file: string, io: Io): Promise<number> {
  const plan = declaration(file)
  const state = readState(statePath(io, plan.name))
  const previous = state.previous === undefined ? undefined : { work: state.previous, status: await statusOf(io, state) }
  const taskFile = state.pending?.file ?? plan.tasks[state.next % plan.tasks.length]!
  for (const task of plan.tasks) taskAt(task, plan.round)
  const round = plan.round === undefined ? undefined : state.pending ? (state.pending.request.task as { round?: string }).round : plan.round
  const action = state.pending ? 'resume' : previous?.status === 'running' ? 'wait' : 'submit'
  const cadence = plan.at === undefined ? {} : { at: plan.at, units: unitStatus(units(file, plan, io)) }
  out(io, { ...cadence, schedule: plan.name, firing: state.pending?.firing ?? state.next, task: taskFile, pending: state.pending !== undefined, round, previous, action })
  return 0
}

export async function run(argv: string[], io: Io): Promise<number> {
  try {
    const [command, flag, file, ...extra] = argv
    if ((command !== 'fire' && command !== 'check' && command !== 'install') || flag !== '--file' || !file || extra.length > 0) {
      throw new Usage('schedule fire --file <declaration> | schedule check --file <declaration> | schedule install --file <declaration>')
    }
    return await (command === 'fire' ? fire(file, io) : command === 'install' ? install(file, io) : check(file, io))
  } catch (error) {
    if (error instanceof Usage) {
      io.stderr(`usage: ${error.message}\n`)
      return 2
    }
    const code = error instanceof ApiError ? error.code : 'internal'
    const message = (error instanceof Error ? error.message : String(error)).replace(/\s*\n\s*/g, ' ').trim()
    if (code === 'not_connected') {
      io.stderr(`${message.startsWith('not connected') ? message : `not connected: ${message}`}\n`)
      return 3
    }
    io.stderr(`${code}: ${message}\n`)
    return 1
  }
}
