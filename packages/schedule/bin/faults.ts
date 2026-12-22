/**
 * The fault exercise of the Schedule case: it kills, starves and fails scratch Hosts of its own while a Schedule fires,
 * and prints how long a killed Host took to be ready again and how many Firings were lost or carried out twice. Each
 * Host is the real launcher on a temporary home, with the stand-in Worker of the tests: no Account and no network.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import type { Result, WorkView } from '@system/api'
import { call, socketPath } from '@system/api/socket'
import { workIdOf } from '@system/work'

const packages = resolve(import.meta.dirname, '..', '..')
const launcher = join(packages, 'host', 'bin', 'host.ts')
const fakeClaude = join(packages, 'runtime', 'tests', 'fixtures', 'fake-claude.mjs')
/** Holds an admission's receipt while `hold-admission` is in the home, so a Host can be killed with it pending. */
const holdAdmission = `data:text/javascript,${encodeURIComponent(`import { registerHooks } from 'node:module'
registerHooks({ resolve(specifier, context, next) {
  if (specifier === '../src/settings.ts' && context.parentURL?.endsWith('/host/bin/host.ts')) return { url: ${JSON.stringify(pathToFileURL(join(packages, 'host', 'tests', 'fixtures', 'schedule-settings.ts')).href)}, shortCircuit: true }
  return next(specifier, context)
} })`)}`

const SCHEDULE = 'drill'
const ACCOUNTS = [1, 2]
const KILLS = 3
/** How long one condition may take before its fault counts as not measured. */
const WAIT_MS = 120_000
/** How long the Accounts stay out of quota: enough for a Work to try each of them. */
const QUOTA_RESET_MS = 20_000

type Measurement = { value: number; source: string } | { unknown: string }
type Plan = Record<string, unknown>
/** The part of a Schedule's state file the exercise reads. */
interface State { next: number; last?: { firing: number; work: string }; pending?: { firing: number } }
/** What a fault left on its Host: the Firings the Schedule began, and every Work the Host holds. */
export interface Observed { firings: readonly number[]; works: readonly WorkView[] }
interface Kills extends Observed { seconds: number[] }

const ANSWERS: Plan = { mode: 'text', text: 'An answer.' }
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const say = (line: string) => void process.stderr.write(`faults: ${line}\n`)
const workOf = (firing: number, retry = false) => workIdOf(`schedule/${SCHEDULE}/${firing}${retry ? '/retry' : ''}`)

/** The processes started for a scratch Host, a Worker that outlived it included: each has the path of its directory in its environment. */
function processesOf(directory: string): number[] {
  return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((name) => {
    try {
      return readFileSync(`/proc/${name}/environ`, 'utf8').includes(directory) ? [Number(name)] : []
    } catch {
      return [] // Another user's, or gone.
    }
  })
}

/** A home with one Schedule that fires every two seconds, and the Host on it. */
class ScratchHost {
  readonly directory: string
  readonly home: string
  readonly pids: string
  readonly #signal: AbortSignal
  #child: ChildProcess | undefined
  #begun = new Set<number>()

  constructor(under: string, signal: AbortSignal) {
    this.#signal = signal
    this.directory = realpathSync(mkdtempSync(join(under, 'system-faults-')))
    this.home = join(this.directory, 'home')
    this.pids = join(this.directory, 'pids')
    const questions = join(this.home, 'projects', 'P', 'schedules', SCHEDULE)
    mkdirSync(questions, { recursive: true })
    for (const name of ['a', 'b', 'c']) writeFileSync(join(questions, `${name}.yml`), `title: Question ${name}\ngoal: Answer ${name}.\n`)
    writeFileSync(join(this.home, '.credentials.yaml'), `version: 1\nrefs:\n${ACCOUNTS.map((n) => `  TOKEN_${n}: stand-in-${n}\n`).join('')}`, { mode: 0o600 })
    this.#settings(true)
  }

  #settings(firing: boolean): void {
    writeFileSync(join(this.home, 'cordis.patch.yml'), JSON.stringify([
      { id: 'work', config: { workspaces: [{ name: 'P', path: this.home, check: { name: 'unused', run: 'true' } }] } },
      { id: 'claude-code', config: { command: fakeClaude, root: join(this.directory, 'attempts'), accounts: ACCOUNTS.map((n) => ({ ref: `claude-code/${n}`, tokenRef: `TOKEN_${n}`, capabilities: ['brainstorm.idea', 'brainstorm.synthesis'] })) } },
      { id: 'schedule', config: { schedules: firing ? [{ name: SCHEDULE, project: 'P', workflow: 'brainstorm', at: '*-*-* *:*:0/2' }] : [] } },
    ]))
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
  async until<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
    const deadline = performance.now() + WAIT_MS
    let last = ''
    while (performance.now() < deadline) {
      this.#signal.throwIfAborted()
      if (this.#child && (this.#child.exitCode !== null || this.#child.signalCode !== null)) throw new Error(`the scratch Host ended by itself (${this.#child.exitCode ?? this.#child.signalCode}) before ${what}`)
      try {
        const found = await read()
        if (found !== undefined) return found
        last = ''
      } catch (error) {
        last = `: ${message(error)}`
      }
      await delay(50)
    }
    throw new Error(`not seen within ${WAIT_MS / 1000} s: ${what}${last}`)
  }

  async start(...options: string[]): Promise<void> {
    this.#signal.throwIfAborted()
    const { DSH_HOME: _, ...env } = process.env
    // A killed Host leaves its temporary files, so they go in the directory that is deleted.
    const temporary = join(this.directory, 'tmp')
    mkdirSync(temporary, { recursive: true })
    const child = spawn(process.execPath, [...options, launcher, 'serve'], { env: { ...env, SYSTEM_HOME: this.home, TMPDIR: temporary }, stdio: ['ignore', 'ignore', 'inherit'] })
    this.#child = child
    await this.until('a ready answer of host.status', async () => {
      const status = await this.ask('host.status', {})
      return (status.ready && status.pid === child.pid) || undefined
    })
  }

  /** SIGKILL the Host and wait until it is gone. */
  async kill(): Promise<void> {
    const child = this.#child
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const gone = once(child, 'exit')
    child.kill('SIGKILL')
    await gone
  }

  readonly ask = <N extends 'host.status' | 'work.list' | 'worker.list' | 'work.show' | 'artifact.read'>(name: N, params: Parameters<typeof call<N>>[2]): Promise<Result<N>> => call(socketPath(this.home), name, params)

  /** The Schedule's state on disk; each Firing it names has begun, whatever a later state says. */
  state(): State {
    const state = JSON.parse(readFileSync(join(this.home, 'schedules', `${SCHEDULE}.json`), 'utf8')) as State
    for (let firing = 0; firing < state.next; firing++) this.#begun.add(firing)
    for (const one of [state.last, state.pending]) if (one) this.#begun.add(one.firing)
    return state
  }

  /** The first Firing after `after` whose Work, or whose retry, succeeded. */
  answered(after = -1): Promise<number> {
    return this.until(`a Work of a Firing after ${after} that succeeded`, async () => {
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
  resume(): void { this.#settings(true) }

  async observed(): Promise<Observed> {
    await this.pause()
    const { works } = await this.ask('work.list', {})
    return { firings: [...this.#begun].sort((a, b) => a - b), works: await Promise.all(works.map(({ id }) => this.ask('work.show', { work: id }))) }
  }

  /** End every process of the Host and delete its directory. */
  async remove(): Promise<void> {
    await this.kill()
    const deadline = performance.now() + 10_000
    for (let left = processesOf(this.directory); left.length > 0 && performance.now() < deadline; left = processesOf(this.directory)) {
      for (const pid of left) try { process.kill(pid, 'SIGKILL') } catch { /* It ended by itself. */ }
      await delay(25)
    }
    rmSync(this.directory, { recursive: true, force: true })
  }
}

/** Fault 1: the Host dies while a Work of its Schedule runs; the first time with the receipt of its admission pending. */
async function killed(host: ScratchHost, running: Plan): Promise<Kills> {
  host.provider(ANSWERS)
  await host.start('--import', holdAdmission)
  await host.answered()
  const seconds: number[] = []
  for (let kill = 1; kill <= KILLS; kill++) {
    const held = kill === 1
    const before = await host.pause()
    rmSync(host.pids, { force: true })
    host.provider({ ...running, pids: host.pids })
    const hold = join(host.home, 'hold-admission')
    if (held) writeFileSync(hold, '')
    host.resume()
    const firing = await host.until('a Work of the Schedule in the hands of a Worker', async () => {
      const { last, pending } = host.state()
      const current = pending ?? last
      if (!current || current.firing <= before) return undefined
      const { status } = await host.ask('work.show', { work: workOf(current.firing) })
      return existsSync(host.pids) || status !== 'running' ? current.firing : undefined
    })
    const from = performance.now()
    await host.kill()
    const pending = host.state().pending?.firing === firing
    rmSync(hold, { force: true })
    host.provider(ANSWERS)
    await host.start()
    const took = (performance.now() - from) / 1000
    const work = workOf(firing)
    const view = await host.until(`the end of Work ${work}`, async () => {
      const shown = await host.ask('work.show', { work })
      return shown.status === 'running' ? undefined : shown
    })
    const attempts = view.steps.flatMap((step) => step.attempts).map((attempt) => attempt.status)
    // The record of the next Host is the proof: only an Attempt that was running when the Host died is lost.
    if (!attempts.includes('lost')) throw new Error(`Work ${work} was not running when the Host was killed`)
    if (held && !pending) throw new Error(`the admission of Work ${work} was not pending when the Host was killed`)
    seconds.push(took)
    say(`kill ${kill} of ${KILLS}: Work ${work} of Firing ${firing} was running${pending ? ' and its admission pending' : ''}; ready again after ${took.toFixed(1)} s; the Work ${view.status} after Attempts ${attempts.join(', ')}`)
  }
  return { ...await host.observed(), seconds }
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
  const asked = async (id: string) => {
    const view = observed.works.find((work) => work.id === id)
    if (!view) return 'no Work'
    const { text } = await host.ask('artifact.read', { artifact: view.task })
    return `"${(JSON.parse(text) as { title: string }).title}", ${view.status}`
  }
  say(`failing provider: Firing 0 asked ${await asked(workOf(0))}; its retry asked ${await asked(workOf(0, true))}; the Schedule showed ${trouble.kind} ("${trouble.message}"); Firing 1 asked ${await asked(workOf(1))}`)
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
  say(`no quota: every Account was out of quota after Firing ${before}; ${failed.length === 0
    ? `the Work of Firing ${after} waited and went on when quota returned`
    : `${failed.length} Works, retries included, did not wait and failed ("${failed.at(-1)!.reason}"); Firing ${after} was the first answered when quota returned`}`)
  return observed
}

/**
 * What was lost or done twice over the faults: the Firings with no Work, and those whose Work was admitted twice or had
 * a step succeed twice. A retry belongs to its Firing only when the first Work failed; a Work of no Firing counts too.
 */
export function lostOrTwice(observed: readonly Observed[]): Measurement {
  let firings = 0
  let lost = 0
  let twice = 0
  let unanswered = 0
  for (const one of observed) {
    const works = new Map(one.works.map((work) => [work.id, work]))
    for (const firing of one.firings) {
      firings++
      const [first, retry] = [works.get(workOf(firing)), works.get(workOf(firing, true))]
      works.delete(workOf(firing))
      works.delete(workOf(firing, true))
      const repeated = [first, retry].some((work) => work?.steps.some((step) => step.attempts.filter((attempt) => attempt.status === 'succeeded').length > 1))
      if (!first) lost++
      else if (repeated || (retry && first.status !== 'failed')) twice++
      else if (first.status === 'failed' && retry?.status !== 'succeeded') unanswered++
    }
    twice += works.size
  }
  return { value: lost + twice, source: `work.list and work.show of ${observed.length} scratch Hosts after their faults, ${firings} Firings: ${lost} with no Work, ${twice} admitted or carried out twice; not counted: ${unanswered} whose Work was admitted once and failed, its retry too` }
}

/** Carry out the faults on scratch Hosts under a directory. `running` is what the Worker does when its Host is killed. */
export async function exercise({ under = tmpdir(), signal = new AbortController().signal, running = { mode: 'hang' } as Plan } = {}): Promise<Record<'recovery' | 'lost-or-twice', Measurement>> {
  const reasons: string[] = []
  async function on<T>(name: string, fault: (host: ScratchHost) => Promise<T>): Promise<T | undefined> {
    let host: ScratchHost | undefined
    try {
      signal.throwIfAborted()
      host = new ScratchHost(under, signal)
      return await fault(host)
    } catch (error) {
      reasons.push(`${name}: ${message(error)}`)
      say(`${name} was not measured: ${message(error)}`)
      return undefined
    } finally {
      await host?.remove()
    }
  }
  const kills = await on('the Host kill', (host) => killed(host, running))
  const recovery: Measurement = kills
    ? { value: Number(Math.max(...kills.seconds).toFixed(3)), source: `SIGKILL of a scratch Host while a Work of its Schedule ran, until host.status answered ready: the longest of ${kills.seconds.length} kills (${kills.seconds.map((one) => one.toFixed(1)).join(', ')} s), the first with an admission pending` }
    : { unknown: reasons[0]! }
  // Without the kills the count stays unknown whatever the other faults show, so they are not tried.
  const [failed, waited] = kills ? await Promise.all([on('the failing provider', failing), on('the Accounts out of quota', starved)]) : []
  return { recovery, 'lost-or-twice': kills && failed && waited ? lostOrTwice([kills, failed, waited]) : { unknown: reasons.join('; ') } }
}

if (import.meta.main) {
  if (process.env.SYSTEM_HOME) {
    const unknown = 'SYSTEM_HOME is set: the faults command boots and kills Hosts of its own, and refuses to run beside a named Host home'
    say(unknown)
    console.log(JSON.stringify({ recovery: { unknown }, 'lost-or-twice': { unknown } }))
    process.exitCode = 2
  } else {
    const stopper = new AbortController()
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
      process.exitCode = 1
      stopper.abort(new Error(`stopped by ${signal}`))
    })
    console.log(JSON.stringify(await exercise({ signal: stopper.signal })))
  }
}
