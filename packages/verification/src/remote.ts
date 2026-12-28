/**
 * Checks on other machines that the operator names on the `checks` row. The Host calls the program there
 * (`bin/check-machine.ts`) through `@system/work/ssh`, which makes the calls and tells their failures apart.
 *
 * Only a pass of the exact Check on the exact commit is taken from another machine. Anything else, a command that failed
 * and silence too, ends in a run on the Host's own machine: a failure may come from a difference between the machines. A
 * Check writes nothing outside its own checkout, and one result is taken for an Attempt, so a second run is harmless
 * (ADR-0004). For a Work with needs only the machines that offer them count, and the Host's own where it does. Where it does not,
 * no run here follows: a command that failed there gives the Verdict.
 */
import { git } from '@system/git'
import type { Checker, CheckRequest, CheckResult } from '@system/work'
import { exitStatus } from '@system/work/processes'
import { Interrupted, machinesAway, meets, offersThere, placeOn, TAKEN, Unplaced } from '@system/work/needs'
import { absolute, bundle, BYTES_PER_MS, callMachine, pauses, Refused, repositoryName, Silence, sshMachineSchema } from '@system/work/ssh'
import { execFile } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { ChecksConfig } from './checks.ts'
import { answers, BUNDLE_REF, LEFT, PROTOCOL, type Request } from './protocol.ts'

export const machineSchema = sshMachineSchema.extend({
  /** How many Checks it runs at once. */
  checks: z.number().int().positive(),
  /** Paths there that a contained Check may read, as `readable` of the row opens paths of the Host's machine. */
  readable: z.array(absolute).optional(),
  /** What it offers a Work that has needs. */
  offers: offersThere,
})
export type Machine = z.infer<typeof machineSchema>

export const CLOCKS = {
  /** One call, from the connection to the answer. A start gets the time of its bundle on top. */
  callMs: 30_000,
  /** Without an answer for this long, no new call is made, and the Check is run here. */
  silenceMs: 120_000,
  /** The wait before asking again, doubled each time up to the most. */
  askMs: 1_000,
  askMostMs: 10_000,
  /** Making the bundle, in all: a backstop for a git or storage that hangs, not a budget. */
  bundleMs: 300_000,
  /** What a Check may take there past its own limit: the checkout, the stop of its command and the clean-up. */
  overheadMs: 300_000,
  /** How long an ended Attempt waits for the other machine to have removed it. Under the time a stopping Host has. */
  partingMs: 5_000,
}

/** The Check comes back to the Host's machine. The message is recorded. */
class Returned extends Error {
  /** What the command printed there, when it is known how this Check ended there. Kept beside the message, never in it. */
  readonly printed: Pick<CheckResult, 'returnedStdout' | 'returnedStderr'>
  /** The result, when the command ended there by itself or by its limit. */
  readonly failed: CheckResult | undefined
  constructor(message: string, result?: CheckResult, ended = false) {
    super(message)
    this.printed = result ? { returnedStdout: result.stdout, returnedStderr: result.stderr } : {}
    this.failed = ended ? result : undefined
  }
}
/** The machine did not answer, or cannot run a Check. */
class Away extends Returned {}

/** The first `parts` numbers of a version. */
const release = (version: string, parts: number) => /\d+(\.\d+)*/.exec(version)?.[0].split('.').slice(0, parts).join('.')
/** The version of the Node that a Check here finds on its `PATH`, which need not be the one that runs the Host. Empty without one. */
const nodeOnPath = (signal: AbortSignal) => new Promise<string>((done) => {
  execFile('node', ['--version'], { cwd: '/', timeout: 30_000, killSignal: 'SIGKILL', signal }, (error, stdout) => done(error ? '' : stdout))
})
/** The program there, and what it and the Host say to each other. */
const PROGRAM = { label: 'checks', program: 'packages/verification/bin/check-machine.ts', version: PROTOCOL, answers, answerBytes: 1024 * 1024 }
const call = <Name extends Request['request']>(machine: Machine, request: Extract<Request, { request: Name }>, options: Parameters<typeof callMachine>[3]) => callMachine<typeof answers, Name>(machine, PROGRAM, request, options)

/**
 * The runner `local` with the `machines` of the row before it: a Check goes to the first machine with a free place, else it
 * runs here. The other settings taken hold on every machine; the paths of the row are of the Host's machine and are not among them.
 */
export function withMachines(local: Checker, { machines = [], env = {}, sandbox: contained, network = true }: ChecksConfig, given: Partial<typeof CLOCKS> = {}): Checker {
  const clocks = { ...CLOCKS, ...given }
  const used = new Map(machines.map((machine) => [machine, 0]))
  const waits = () => pauses(clocks.askMs, clocks.askMostMs)
  const sandboxOn = (machine: Machine) => contained && { sandbox: { network, readable: machine.readable ?? [] } }

  /** The machines and Attempts whose files left there were told: a stop is asked again, and refused again. */
  const told = new Set<string>()
  /** Ask the machine once to stop and remove the Attempt. Files it cannot delete are reported on the first refusal. */
  async function stop(machine: Machine, attempt: string): Promise<void> {
    try {
      await call(machine, { request: 'stop', attempt }, { timeoutMs: clocks.callMs })
    } catch (error) {
      const which = `${machine.name}: Attempt ${attempt}`
      if (error instanceof Refused && error.refused.startsWith(LEFT) && !told.has(which)) {
        told.add(which)
        process.stderr.write(`checks: ${which}: ${error.refused.slice(0, 1000)}\n`)
      }
      throw error
    }
  }

  /** Ask the machine to stop and remove the Attempt until it has, or until the Check has ended there by its own limit. */
  async function clear(machine: Machine, attempt: string, endsAt: number): Promise<void> {
    for (const pause of waits()) {
      try {
        await stop(machine, attempt)
        return
      } catch {
        // Silence or a refusal: the Check may still run there.
      }
      if (performance.now() + pause > endsAt) return
      await delay(pause, undefined, { ref: false })
    }
  }

  const away = machinesAway(clocks.askMostMs)
  /** Marks a machine as away until it says again that it can run a Check. */
  const noteAway = (machine: Machine, repository: string, why: string) => away.note(machine.name, repository, why, () => greet(machine, repository, new AbortController().signal, { quiet: true }))
  /** The first question to a machine: whether it can run a Check whose result counts here. */
  async function greet(machine: Machine, repository: string, signal: AbortSignal, options: { attempt?: string; quiet?: boolean }) {
    const sandbox = sandboxOn(machine)
    const hello = await call(machine, { request: 'hello', protocol: PROTOCOL, repository, ...sandbox }, { ...options, signal, timeoutMs: clocks.callMs }).catch((error: unknown) => {
      signal.throwIfAborted()
      // Nothing was started, so there is nothing to wait for.
      throw new Away(error instanceof Silence ? 'it could not be reached' : error instanceof Error ? error.message : String(error))
    })
    if (hello.unable !== undefined) throw new Away(`it cannot run a Check: ${hello.unable.slice(0, 500)}`)
    const platform = `${process.platform}-${process.arch}`
    if (hello.platform !== platform) throw new Away(`it is ${hello.platform.slice(0, 50)}, and this Host ${platform}`)
    // A test that skips itself for want of a feature would pass there and mean nothing here.
    const own = { git: await git('/', ['--version']), node: await nodeOnPath(signal) }
    signal.throwIfAborted()
    for (const [what, there, here, parts] of [['git', hello.git, own.git, 2], ['Node', hello.node, own.node, 1]] as const) {
      const named = (version: string) => version.trim().replace(/^git version /, '').slice(0, 50) || 'none'
      if (release(there, parts) !== release(here, parts)) throw new Away(`it has ${what} ${named(there)}, and this Host ${named(here)}`)
    }
    return hello
  }

  /** The Check on `machine`, whose place is held until nothing of the Attempt can run there. `sent` is called before the first start. */
  async function onMachine(machine: Machine, request: CheckRequest, sent: () => void): Promise<CheckResult> {
    const { attempt, subject, check, signal } = request
    const options = { signal, attempt }
    const sandbox = sandboxOn(machine)
    let started = false
    let parting = false
    used.set(machine, used.get(machine)! + 1)
    const free = () => used.set(machine, used.get(machine)! - 1)
    try {
      const repository = repositoryName(subject.repository)
      const hello = await greet(machine, repository, signal, { attempt })
      const sending = await bundle(subject.repository, subject.commit, hello.has, BUNDLE_REF, { attempt, signal, limitMs: clocks.bundleMs })

      /** The last answer. Nothing was asked while the bundle was made. */
      let heard = performance.now()
      /** Asks until there is an answer, or none has come for too long. Every request may be sent twice. A call has `sendMs` on top of its limit. */
      const ask = async <Name extends Request['request']>(question: Extract<Request, { request: Name }>, sendMs = 0): Promise<z.infer<(typeof answers)[Name]>> => {
        for (const pause of waits()) {
          const left = heard + clocks.silenceMs - performance.now()
          if (left <= 0) break
          try {
            const answer = await call(machine, question, { ...options, timeoutMs: Math.min(clocks.callMs, left) + sendMs })
            heard = performance.now()
            return answer
          } catch (error) {
            if (!(error instanceof Silence)) throw error
          }
          await delay(Math.min(pause, clocks.silenceMs), undefined, { signal })
        }
        throw new Away(`it gave no answer to ${question.request} for ${Math.round(clocks.silenceMs / 1000)} s`)
      }

      started = true
      sent()
      await ask({ request: 'start', attempt, repository, commit: subject.commit, check: { name: check.name, run: check.run, timeoutSeconds: check.timeoutSeconds }, env, ...sandbox, ...(sending === undefined ? {} : { bundle: sending.toString('base64') }) }, (sending?.length ?? 0) / BYTES_PER_MS)
      const endsAt = performance.now() + check.timeoutSeconds * 1000 + clocks.overheadMs
      for (const pause of waits()) {
        const { state } = await ask({ request: 'status', attempt })
        if (state === 'done') break
        if (state !== 'running') throw new Returned('it lost the Check')
        if (performance.now() > endsAt) throw new Returned('the Check was still running there long after its limit')
        await delay(pause, undefined, { signal })
      }
      const { result } = await ask({ request: 'fetch', attempt })
      if (result.commit !== subject.commit || result.name !== check.name || result.run !== check.run) throw new Returned('its result is of another Check')
      // Then the command did not end: something outside ended the process that held it.
      if (!result.timedOut && (result.exitCode === null || result.signal !== null)) throw new Returned('the Check was ended there from outside', result)
      if (result.timedOut || result.exitCode !== 0) {
        const status = result.exitCode === null ? undefined : exitStatus(result.exitCode)
        throw new Returned(`the command did not pass there: ${[result.timedOut && `it timed out after ${check.timeoutSeconds} s`, status].filter(Boolean).join(', ')}`, result, true)
      }
      parting = true
      return result
    } finally {
      if (!started) free()
      else {
        const cleared = clear(machine, attempt, performance.now() + check.timeoutSeconds * 1000 + clocks.overheadMs).finally(free)
        // A machine that did not answer is not waited for.
        if (parting || signal.aborted) await Promise.race([cleared, delay(clocks.partingMs, undefined, { ref: false })])
      }
    }
  }

  return {
    elsewhere: machines.reduce((sum, machine) => sum + machine.checks, 0),
    async run(request) {
      const { signal, needs } = request
      const notHere = needs !== undefined && !needs.host
      /** Whether each machine passed over was full or away. */
      let waits = true
      const back: string[] = []
      let printed: Returned['printed'] = {}
      let sent = false
      for (const machine of machines) {
        if (sent) break
        if ((needs && !meets(machine.offers, needs.words)) || used.get(machine)! >= machine.checks) continue
        try {
          const result = await onMachine(machine, request, () => (sent = true))
          return { ...result, machine: machine.name, ...(back.length ? { returned: back.join('; ') } : {}) }
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof Returned) printed = error.printed
          if (error instanceof Away) noteAway(machine, repositoryName(request.subject.repository), error.message)
          else waits = false
          if (notHere && error instanceof Returned && error.failed) return { ...error.failed, machine: machine.name, ...(back.length ? { returned: back.join('; ') } : {}) }
          back.push(`${machine.name}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      const returned = back.join('; ')
      if (notHere) throw !waits ? new Error(returned) : sent ? new Interrupted(returned) : new Unplaced(returned || 'no machine that meets the needs of the Work has a free place')
      const leave = await request.hostPlace?.(signal)
      try {
        return { ...(await local.run(request)), ...(returned ? { returned } : {}), ...printed }
      } catch (error) {
        signal.throwIfAborted()
        throw returned ? new Error(`${error instanceof Error ? error.message : String(error)} (before that, ${returned})`) : error
      } finally {
        leave?.()
      }
    },
    place: (needs, repository) => placeOn(machines.filter(({ offers }) => meets(offers, needs)).map((machine) => away.why(machine.name, repositoryName(repository)) ?? (used.get(machine)! >= machine.checks ? TAKEN : undefined))),
    /**
     * An Attempt of an earlier Host. The record does not say which machine had its Check, so each is asked once to stop it.
     * One that is away costs the time of that one call, and the Attempt counts as ended all the same. That is safe: what may
     * still run there writes only in its own checkout, ends by its own limit, and is never asked for its result, because
     * the Check that follows is an Attempt with another ID.
     */
    async settle(attempt, repository) {
      if (!(await local.settle!(attempt, repository))) return false
      await Promise.allSettled(machines.map((machine) => stop(machine, attempt)))
      return true
    },
  }
}
