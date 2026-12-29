/**
 * The fault exercise of the Schedule case: it kills, starves and fails scratch Hosts of its own while a Schedule fires,
 * and prints how long a killed Host took to be ready again and how many Firings were lost or carried out twice. Each
 * Host is the real launcher on a temporary home, with the stand-in Worker of the tests: no Account and no network.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import type { Result, WorkView } from '@system/api'
import { call, socketPath } from '@system/api/socket'
import { workIdOf } from '@system/work'
import { ATTEMPT_ENV } from '@system/work/processes'

const packages = resolve(import.meta.dirname, '..', '..')
const launcher = join(packages, 'host', 'bin', 'host.ts')
const fakeClaude = join(packages, 'runtime', 'tests', 'fixtures', 'fake-claude.mjs')
/** Holds an admission's receipt while `hold-admission` is in the home, so a Host can be killed with it pending. */
const holdAdmission = `data:text/javascript,${encodeURIComponent(`import { registerHooks } from 'node:module'
registerHooks({ resolve(specifier, context, next) {
  if (specifier === '../src/settings.ts' && context.parentURL?.endsWith('/host/bin/host.ts')) return { url: ${JSON.stringify(pathToFileURL(join(packages, 'host', 'tests', 'fixtures', 'schedule-settings.ts')).href)}, shortCircuit: true }
  return next(specifier, context)
} })`)}`

const ACCOUNTS = [1, 2]
const KILLS = 3
/** How long one condition may take. A Host not ready by then gives this wait as its recovery, a Work not ended by then is lost, and any other fault counts as not measured. */
const WAIT_MS = 120_000
/** How long the Accounts stay out of quota: enough for a Work to try each of them. */
const QUOTA_RESET_MS = 20_000

type Measurement = { value: number; source: string } | { unknown: string }
type Plan = Record<string, unknown>
/** The part of a Schedule's state file the exercise reads. */
interface State {
  next: number
  last?: { firing: number; work: string }
  pending?: { firing: number }
}
/** A Firing whose Work was running when its Host was killed. `work` is what that Host said of it before the signal. */
interface Struck {
  firing: number
  work: WorkView
  /** A Worker of the killed Host was seen running after the next Host had started another in its place, or the retry of its Work. */
  beside: boolean
  /** The next Firing was not waited for to the end, so a retry may still answer a failed Work. */
  open?: boolean
}
/** What a fault left on its Host: the Firings the Schedule began, every Work the Host holds, the Firings its kills struck, and the title of the Question of each Work read, by Work ID. */
export interface Observed {
  schedule: string
  firings: readonly number[]
  works: readonly WorkView[]
  struck?: readonly Struck[]
  asked?: Readonly<Record<string, string>>
}
/** What the kills showed, filled in as they go, so that a kill that could not be carried out hides nothing seen before it. */
interface Kills {
  seconds: number[]
  notReady?: string
  seen?: Observed
}

const ANSWERS: Plan = { mode: 'text', text: 'An answer.' }
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const say = (line: string) => void process.stderr.write(`faults: ${line}\n`)
const workOf = (schedule: string, firing: number, retry = false) => workIdOf(`schedule/${schedule}/${firing}${retry ? '/retry' : ''}`)
/** The waiting for a condition ended, on a Host that still ran. */
class NotSeen extends Error {}

/** Why the exercise does not run on this platform; false where it does. */
export const unsupported = process.platform !== 'linux' && 'the faults command needs Linux: it finds the processes of its scratch Hosts in /proc'

/** The environment of a process; empty for another user's, or one that is gone. */
function environmentOf(pid: number): string {
  try {
    return readFileSync(`/proc/${pid}/environ`, 'utf8')
  } catch {
    return ''
  }
}
const processes = (match: (environment: string) => boolean) =>
  readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
    .filter((pid) => match(environmentOf(pid)))
const isOf = (attempt: string) => (environment: string) => environment.split('\0').includes(`${ATTEMPT_ENV}=${attempt}`)

/**
 * End every process started for a scratch Host, a Worker that outlived it included, and delete its directory: each has
 * the path of the directory in its environment. `quietMs` is how long none may be seen before the directory goes.
 */
async function clear(directory: string, quietMs = 0): Promise<void> {
  const from = performance.now()
  for (let seen = from; performance.now() - from < 10_000; await delay(25)) {
    const left = processes((environment) => environment.includes(directory))
    if (left.length > 0) seen = performance.now()
    else if (performance.now() - seen >= quietMs) break
    for (const pid of left)
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* It ended by itself. */
      }
  }
  rmSync(directory, { recursive: true, force: true })
}

/** What the guard of a scratch Host does: wait until the command is gone, however it ended, then clear what it left. */
async function guard(directory: string): Promise<void> {
  // Whoever stops the command by its Attempt mark or its terminal signals the guard too, and it is still needed then.
  for (const signal of STOPS) process.on(signal, () => {})
  await new Promise<void>((gone) =>
    process.stdin
      .on('error', () => {})
      .on('close', gone)
      .resume(),
  )
  // A Host the command was just starting shows the directory only once it runs.
  await clear(directory, 1_000)
}
const STOPS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const

/** A home with one Schedule that fires every two seconds, and the Host on it. */
class ScratchHost {
  readonly directory: string
  readonly home: string
  readonly pids: string
  /** Its own, so its Work IDs, and the Attempt marks by which a starting Host stops old processes, are no other Host's. */
  readonly schedule = `drill-${randomBytes(8).toString('hex')}`
  readonly #signal: AbortSignal
  readonly #stopped: Promise<never>
  readonly #guard: ChildProcess
  #child: ChildProcess | undefined
  #begun = new Set<number>()

  constructor(under: string, signal: AbortSignal) {
    this.#signal = signal
    this.#stopped = new Promise((_, stop) => signal.addEventListener('abort', () => stop(signal.reason), { once: true }))
    this.#stopped.catch(() => {})
    const base = realpathSync(under)
    try {
      socketPath(join(base, 'system-faults-XXXXXX', 'home'))
    } catch (error) {
      throw new Error(`TMPDIR is too long: ${message(error)}`)
    }
    this.directory = mkdtempSync(join(base, 'system-faults-'))
    // It holds the read end of a pipe that closes with this process, even by SIGKILL. In a session of its own, no terminal ends it.
    this.#guard = spawn(process.execPath, [import.meta.filename, 'guard', this.directory], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
    this.home = join(this.directory, 'home')
    this.pids = join(this.directory, 'pids')
  }

  /** Write the home: its Questions, its Accounts and its settings. */
  prepare(): void {
    const questions = join(this.home, 'projects', 'P', 'schedules', this.schedule)
    mkdirSync(questions, { recursive: true })
    for (const name of ['a', 'b', 'c']) writeFileSync(join(questions, `${name}.yml`), `title: Question ${name}\ngoal: Answer ${name}.\n`)
    writeFileSync(join(this.home, '.credentials.yaml'), `version: 1\nrefs:\n${ACCOUNTS.map((n) => `  TOKEN_${n}: stand-in-${n}\n`).join('')}`, { mode: 0o600 })
    this.#settings(true)
  }

  #settings(firing: boolean): void {
    writeFileSync(
      join(this.home, 'cordis.patch.yml'),
      JSON.stringify([
        // A slot for each Account, so the first two steps of a Work run at once.
        { id: 'work', config: { slots: ACCOUNTS.length, workspaces: [{ name: 'P', path: this.home, check: { name: 'unused', run: 'true' } }] } },
        {
          id: 'claude-code',
          config: {
            command: fakeClaude,
            root: join(this.directory, 'attempts'),
            accounts: ACCOUNTS.map((n) => ({ ref: `claude-code/${n}`, tokenRef: `TOKEN_${n}`, capabilities: ['brainstorm.idea', 'brainstorm.synthesis'] })),
          },
        },
        { id: 'schedule', config: { schedules: firing ? [{ name: this.schedule, project: 'P', workflow: 'brainstorm', at: '*-*-* *:*:0/2' }] : [] } },
      ]),
    )
  }

  /** What the stand-in does from its next run on, whichever Account it runs for. */
  provider(plan: Plan): void {
    for (const n of ACCOUNTS) {
      const account = join(this.home, 'accounts', 'claude-code', String(n))
      mkdirSync(account, { recursive: true })
      writeFileSync(join(account, 'fake-plan.json'), JSON.stringify(plan))
    }
  }

  /** Wait for a condition of the running Host; what it could not read yet is not there yet. */
  async until<T>(what: string, read: () => Promise<T | undefined>, waitMs = WAIT_MS): Promise<T> {
    const deadline = performance.now() + waitMs
    let last = ''
    while (performance.now() < deadline) {
      this.#signal.throwIfAborted()
      if (this.#child && (this.#child.exitCode !== null || this.#child.signalCode !== null))
        throw new Error(`the scratch Host ended by itself (${this.#child.exitCode ?? this.#child.signalCode}) before ${what}`)
      try {
        const found = await read()
        if (found !== undefined) return found
        last = ''
      } catch (error) {
        last = `: ${message(error)}`
      }
      await delay(50)
    }
    throw new NotSeen(`not seen within ${(waitMs / 1000).toFixed(0)} s: ${what}${last}`)
  }

  async start(options: readonly string[] = [], waitMs = WAIT_MS): Promise<void> {
    this.#signal.throwIfAborted()
    const { DSH_HOME: _, ...env } = process.env
    // A killed Host leaves its temporary files, so they go in the directory that is deleted.
    const temporary = join(this.directory, 'tmp')
    mkdirSync(temporary, { recursive: true })
    const child = spawn(process.execPath, [...options, launcher, 'serve'], {
      env: { ...env, SYSTEM_HOME: this.home, TMPDIR: temporary },
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    this.#child = child
    await this.until(
      'a ready answer of host.status',
      async () => {
        const status = await this.ask('host.status', {})
        return (status.ready && status.pid === child.pid) || undefined
      },
      waitMs,
    )
  }

  /** Start the Host until one is ready, as a service manager does with one that ends by itself. Gives why none was when the waiting ended. */
  async recover(options: readonly string[], waitMs: number): Promise<string | undefined> {
    const deadline = performance.now() + waitMs
    for (;;) {
      try {
        await this.start(options, deadline - performance.now())
        return undefined
      } catch (error) {
        this.#signal.throwIfAborted()
        if (performance.now() >= deadline) return message(error)
        await delay(Math.min(500, deadline - performance.now()))
      }
    }
  }

  /** SIGKILL the Host and wait until it is gone. */
  async kill(): Promise<void> {
    const child = this.#child
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const gone = once(child, 'exit')
    child.kill('SIGKILL')
    await gone
  }

  readonly ask = <N extends 'host.status' | 'work.list' | 'worker.list' | 'work.show' | 'artifact.read'>(
    name: N,
    params: Parameters<typeof call<N>>[2],
  ): Promise<Result<N>> => Promise.race([call(socketPath(this.home), name, params), this.#stopped])

  /** The Schedule's state on disk; each Firing it names has begun, whatever a later state says. */
  state(): State {
    const state = JSON.parse(readFileSync(join(this.home, 'schedules', `${this.schedule}.json`), 'utf8')) as State
    for (let firing = 0; firing < state.next; firing++) this.#begun.add(firing)
    for (const one of [state.last, state.pending]) if (one) this.#begun.add(one.firing)
    return state
  }

  /** The first Firing after `after` whose Work, or whose retry, succeeded. `look` is called at each look for it. */
  answered(after = -1, look?: () => Promise<void>): Promise<number> {
    return this.until(`a Work of a Firing after ${after} that succeeded`, async () => {
      await look?.()
      const { last } = this.state()
      return last && last.firing > after && (await this.ask('work.show', { work: last.work })).status === 'succeeded' ? last.firing : undefined
    })
  }

  /** Take the Schedule out of the settings and let its Works end, so that nothing fires while a fault is set or counted. Gives the last Firing. */
  async pause(): Promise<number> {
    this.#settings(false)
    await this.until('the Schedule taken out of the settings and its Works ended', async () => {
      const { schedules, works } = await this.ask('host.status', {})
      return (schedules.length === 0 && works.running === 0) || undefined
    })
    return this.state().next - 1
  }
  resume(): void {
    this.#settings(true)
  }

  /** The title of the Question a Work asks. */
  async question(work: WorkView): Promise<string> {
    const { text } = await this.ask('artifact.read', { artifact: work.task })
    return (JSON.parse(text) as { title: string }).title
  }

  async observed(): Promise<Observed & { asked: Record<string, string> }> {
    await this.pause()
    const { works: listed } = await this.ask('work.list', {})
    const works = await Promise.all(listed.map(({ id }) => this.ask('work.show', { work: id })))
    const asked = Object.fromEntries(await Promise.all(works.map(async (work) => [work.id, await this.question(work)] as const)))
    return { schedule: this.schedule, firings: [...this.#begun].sort((a, b) => a - b), works, asked }
  }

  /** End every process of the Host, delete its directory and dismiss the guard. */
  async remove(): Promise<void> {
    await this.kill()
    await clear(this.directory)
    this.#guard.kill('SIGKILL')
  }
}

/**
 * Fault 1: the Host dies while a Work of its Schedule runs; the first time with the receipt of its admission pending, the
 * last time after a step of the Work succeeded. What ran is read before the signal: the next Host's record is what is tested.
 */
async function killed(host: ScratchHost, kills: Kills, { running, first, next, readyMs, endMs }: Options): Promise<void> {
  const struck: Struck[] = []
  const works: WorkView[] = []
  const asked: Record<string, string> = {}
  host.provider(ANSWERS)
  await host.start(first)
  await host.answered()
  for (let kill = 1; kill <= KILLS; kill++) {
    const [held, later] = [kill === 1, kill === KILLS]
    const before = await host.pause()
    rmSync(host.pids, { force: true })
    // Two steps start at once, each on an Account of its own: with one Account hanging, the other step succeeds.
    host.provider({ ...(later ? { ...ANSWERS, hangTokens: [`stand-in-${ACCOUNTS.at(-1)}`] } : running), pids: host.pids })
    const hold = join(host.home, 'hold-admission')
    if (held) writeFileSync(hold, '')
    host.resume()
    const { firing, work, workers } = await host.until('a Work of the Schedule in the hands of a Worker', async () => {
      const { last, pending } = host.state()
      const current = pending ?? last
      if (!current || current.firing <= before) return undefined
      const work = await host.ask('work.show', { work: workOf(host.schedule, current.firing) })
      const workers = work.steps
        .filter((step) => step.state === 'running')
        .flatMap((step) => {
          const attempt = step.attempts.at(-1)!.id
          return processes(isOf(attempt)).map((pid) => ({ pid, step: step.id, attempt }))
        })
      const hangs = existsSync(host.pids) && workers.length > 0 && (!later || work.steps.some((step) => step.state === 'succeeded'))
      return hangs || work.status !== 'running' ? { firing: current.firing, work, workers } : undefined
    })
    if (work.status !== 'running') throw new Error(`Work ${work.id} was not running when the Host was to be killed`)
    // Read last: a receipt that is not held can come while the Worker is looked for.
    const pending = host.state().pending?.firing === firing
    if (held && !pending) throw new Error(`the admission of Work ${work.id} was not pending when the Host was to be killed`)
    const from = performance.now()
    await host.kill()
    rmSync(hold, { force: true })
    host.provider(ANSWERS)
    const why = await host.recover(next, readyMs)
    const took = (performance.now() - from) / 1000
    kills.seconds.push(took)
    if (why !== undefined) {
      kills.notReady = `the Host was not ready when the waiting ended, ${took.toFixed(1)} s after kill ${kill} of ${KILLS}: ${why}`
      throw new Error(kills.notReady)
    }
    const one: Struck = { firing, work, beside: false, open: true }
    const alive = ({ pid, attempt }: (typeof workers)[number]) => isOf(attempt)(environmentOf(pid))
    let after: WorkView | undefined
    let late: unknown
    try {
      await host.until(
        `the end of Work ${work.id}`,
        async () => {
          after = undefined
          if (!(await host.ask('work.list', {})).works.some(({ id }) => id === work.id)) return true
          const shown = (after = await host.ask('work.show', { work: work.id }))
          one.beside ||= workers.some(
            (worker) =>
              shown.steps.some(
                ({ id, attempts }) => id === worker.step && attempts.some((other) => other.id === worker.attempt) && attempts.at(-1)!.id !== worker.attempt,
              ) && alive(worker),
          )
          return shown.status !== 'running' || undefined
        },
        endMs,
      )
    } catch (error) {
      if (!(error instanceof NotSeen)) throw error
      late = error
    }
    struck.push(one)
    if (after) works.push(after)
    kills.seen = { schedule: host.schedule, firings: struck.map((one) => one.firing), works, struck, asked }
    const done = work.steps.filter((step) => step.state === 'succeeded').map((step) => step.id)
    say(
      `kill ${kill} of ${KILLS}: Work ${work.id} of Firing ${firing} was running${done.length > 0 ? ` after its step ${done.join(', ')} succeeded` : ''}${pending ? ' and its admission pending' : ''}; ready again after ${took.toFixed(1)} s; ${
        after
          ? `the Work ${after.status} after Attempts ${after.steps
              .flatMap((step) => step.attempts)
              .map((attempt) => attempt.status)
              .join(', ')}`
          : 'the next Host does not hold the Work'
      }${one.beside ? '; a Worker of the killed Host ran on beside its replacement' : ''}`,
    )
    if (late) throw late
    // The next Firing is waited for after every kill: it shows which Question follows, and a retry comes before it.
    // Before the next kill it also lets the Host ask each Account for its quota, where the stand-in would hang too.
    const retryId = workOf(host.schedule, firing, true)
    let retried = false
    await host.answered(firing, async () => {
      if (!(await host.ask('work.list', {})).works.some(({ id }) => id === retryId)) return
      const retry = await host.ask('work.show', { work: retryId })
      retried = true
      one.beside ||= retry.steps.some((step) => step.attempts.length > 0) && workers.some(alive)
    })
    if (retried) works.push(await host.ask('work.show', { work: retryId }))
    const { works: listed } = await host.ask('work.list', {})
    for (const id of [work.id, workOf(host.schedule, firing + 1)].filter((id) => listed.some((other) => other.id === id)))
      asked[id] = await host.question(await host.ask('work.show', { work: id }))
    one.open = false
  }
  const observed = await host.observed()
  kills.seen = { ...observed, struck, asked: { ...asked, ...observed.asked } }
}

/** Fault 2: every run of the provider fails. */
async function failing(host: ScratchHost): Promise<Observed> {
  host.provider({ mode: 'exit3' })
  await host.start()
  const trouble = await host.until('the Schedule failing and its next Firing made', async () => {
    if ((host.state().last?.firing ?? 0) < 1) return undefined
    return (await host.ask('host.status', {})).schedules[0]?.trouble?.find((one) => one.kind === 'failing')
  })
  const observed = await host.observed()
  const asked = (id: string) => {
    const view = observed.works.find((work) => work.id === id)
    return view ? `"${observed.asked[id]}", ${view.status}` : 'no Work'
  }
  say(
    `failing provider: Firing 0 asked ${asked(workOf(host.schedule, 0))}; its retry asked ${asked(workOf(host.schedule, 0, true))}; the Schedule showed ${trouble.kind} ("${trouble.message}"); Firing 1 asked ${asked(workOf(host.schedule, 1))}`,
  )
  return observed
}

/** Fault 3: every Account is out of quota until its window resets. */
async function starved(host: ScratchHost): Promise<Observed> {
  host.provider(ANSWERS)
  await host.start()
  await host.answered()
  const before = await host.pause()
  host.provider({ mode: 'quota', rate: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.ceil((Date.now() + QUOTA_RESET_MS) / 1000) } })
  host.resume()
  await host.until('every Account out of quota', async () => {
    const accounts = (await host.ask('worker.list', {})).workers.filter((worker) => worker.runtime === 'claude-code')
    return (accounts.length === ACCOUNTS.length && accounts.every((worker) => worker.state === 'over')) || undefined
  })
  host.provider(ANSWERS)
  const after = await host.answered(before)
  const observed = await host.observed()
  const failed = observed.works.filter((work) => work.status === 'failed')
  say(
    `no quota: every Account was out of quota after Firing ${before}; ${
      failed.length === 0
        ? `the Work of Firing ${after} waited and went on when quota returned`
        : `${failed.length} Works, retries included, failed ("${failed.at(-1)!.reason}"); Firing ${after} was the first answered when quota returned`
    }`,
  )
  return observed
}

const succeeded = (work: WorkView | undefined, step: string) =>
  work?.steps
    .find((one) => one.id === step)
    ?.attempts.filter((attempt) => attempt.status === 'succeeded')
    .map((attempt) => attempt.id) ?? []

/**
 * What was lost or done twice over the faults. Lost: a Firing with no Work or one that never ended, and a Firing that a
 * kill struck with no succeeded Work, its retry included. Twice: a Work admitted twice, a step that succeeded twice, the
 * time before a kill included, a Worker of the killed Host beside its replacement or beside the retry, or a struck
 * Question that the next Firing asked again. A retry belongs to its Firing only when the first Work failed; a Work of no
 * Firing counts too.
 */
export function lostOrTwice(observed: readonly Observed[]): { value: number; source: string } {
  let firings = 0
  let lost = 0
  let unended = 0
  let twice = 0
  let dropped = 0
  let unretried = 0
  let unanswered = 0
  for (const one of observed) {
    const works = new Map(one.works.map((work) => [work.id, work]))
    for (const firing of one.firings) {
      firings++
      const [id, retryId] = [workOf(one.schedule, firing), workOf(one.schedule, firing, true)]
      const [first, retry] = [works.get(id), works.get(retryId)]
      works.delete(id)
      works.delete(retryId)
      const kill = one.struck?.find((struck) => struck.firing === firing)
      const next = one.asked?.[workOf(one.schedule, firing + 1)]
      const again = kill !== undefined && (kill.beside || first?.admittedAt !== kill.work.admittedAt || (next !== undefined && next === one.asked?.[id]))
      const repeated =
        first?.steps.some(({ id }) => new Set([...succeeded(kill?.work, id), ...succeeded(first, id)]).size > 1) ||
        retry?.steps.some(({ id }) => succeeded(retry, id).length > 1)
      if (!first) lost++
      else if (again || repeated || (retry && first.status !== 'failed')) twice++
      else if (first.status === 'running') unended++
      else if (first.status === 'failed' && retry?.status !== 'succeeded') {
        if (kill) {
          if (!kill.open) dropped++
        } else if (retry) unanswered++
        else unretried++
      }
    }
    twice += works.size
  }
  return {
    value: lost + unended + twice + dropped,
    source: `work.list and work.show of ${observed.length} scratch Hosts after their faults, and the Workers of each killed Host, ${firings} Firings: ${lost} with no Work, ${unended} whose Work did not end, ${twice} admitted or carried out twice, ${dropped} struck by a kill with no succeeded Work; not counted: ${unretried} that no kill struck whose Work failed and had no retry, ${unanswered} that no kill struck whose Work failed, its retry too; not seen: a due time whose admission was refused, which leaves no Work, a due time passed over while no Host ran, a run of a step that the Host did not record, a Question asked again later than by the Firing after the struck one, and a Worker of the killed Host that ended between two looks or was not looked for: one is looked for from the restart until the next Firing is answered`,
  }
}

interface Options {
  /** What the Worker does when its Host is killed, before the last kill. */
  running: Plan
  /** Node options of the first Host that is killed, and of every Host started after a kill. */
  first: readonly string[]
  next: readonly string[]
  /** How long a Host started after a kill may take to be ready. */
  readyMs: number
  /** How long the Work a kill struck may take to end once a Host is ready again. */
  endMs: number
}

/** Carry out the faults on scratch Hosts under a directory. */
export async function exercise({
  under = tmpdir(),
  signal = new AbortController().signal,
  running = { mode: 'hang' },
  first = ['--import', holdAdmission],
  next = [],
  readyMs = WAIT_MS,
  endMs = WAIT_MS,
}: { under?: string; signal?: AbortSignal } & Partial<Options> = {}): Promise<Record<'recovery' | 'lost-or-twice', Measurement>> {
  const reasons: string[] = []
  async function on<T>(name: string, fault: (host: ScratchHost) => Promise<T>): Promise<T | undefined> {
    let host: ScratchHost | undefined
    try {
      signal.throwIfAborted()
      host = new ScratchHost(under, signal)
      host.prepare()
      return await fault(host)
    } catch (error) {
      reasons.push(`${name}: ${message(error)}`)
      say(`${name} was not measured: ${message(error)}`)
      return undefined
    } finally {
      await host?.remove()
    }
  }
  const kills: Kills = { seconds: [] }
  await on('the Host kill', (host) => killed(host, kills, { running, first, next, readyMs, endMs }))
  const longest = () => Number(Math.max(...kills.seconds).toFixed(3))
  // Without every kill the count is at best a part, whatever the other faults show, so they are not tried.
  const others = reasons.length === 0 ? await Promise.all([on('the failing provider', failing), on('the Accounts out of quota', starved)]) : []
  const count = lostOrTwice([kills.seen, ...others].filter((one) => one !== undefined))
  const atLeast = (source: string) => (reasons.length === 0 ? source : `at least, because a fault was not measured (${reasons.join('; ')}): ${source}`)
  // A restart that was seen is kept whatever failed later, so that a slow one is not hidden.
  const recovery: Measurement =
    kills.seconds.length === 0
      ? { unknown: reasons[0]! }
      : kills.notReady !== undefined
        ? { value: longest(), source: `a lower bound, the time waited: ${kills.notReady}` }
        : {
            value: longest(),
            source: atLeast(
              `SIGKILL of a scratch Host while a Work of its Schedule ran, until host.status answered ready: the longest of ${kills.seconds.length} kills (${kills.seconds.map((one) => one.toFixed(1)).join(', ')} s), the first with an admission pending`,
            ),
          }
  // A part of the count is no value when it is 0; above 0 the losses it holds took place.
  return { recovery, 'lost-or-twice': reasons.length === 0 || count.value > 0 ? { ...count, source: atLeast(count.source) } : { unknown: reasons.join('; ') } }
}

if (import.meta.main && process.argv[2] === 'guard') {
  await guard(process.argv[3]!)
} else if (import.meta.main) {
  const unknown =
    unsupported ||
    (process.env.SYSTEM_HOME && 'SYSTEM_HOME is set: the faults command boots and kills Hosts of its own, and refuses to run beside a named Host home')
  if (unknown) {
    say(unknown)
    console.log(JSON.stringify({ recovery: { unknown }, 'lost-or-twice': { unknown } }))
    process.exitCode = 2
  } else {
    const stopper = new AbortController()
    for (const signal of STOPS)
      process.on(signal, () => {
        process.exitCode = 1
        stopper.abort(new Error(`stopped by ${signal}`))
      })
    console.log(JSON.stringify(await exercise({ signal: stopper.signal })))
  }
}
