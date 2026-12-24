/**
 * Checks on other machines that the operator names on the `checks` row. The Host calls the program there
 * (`bin/check-machine.ts`) through the installed `ssh`, one short call for each request; the other machine never calls.
 *
 * Only a pass of the exact Check on the exact commit is taken from another machine. Anything else, a command that failed
 * and silence too, ends in a run on the Host's own machine: a failure may come from a difference between the machines. A
 * Check writes nothing outside its own checkout, and one result is taken for an Attempt, so a second run is harmless
 * (ADR-0004).
 */
import { git } from '@system/git'
import type { Checker, CheckRequest, CheckResult } from '@system/work'
import { ATTEMPT_ENV, exitStatus } from '@system/work/processes'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { absolute, answers, BUNDLE_REF, LEFT, PROTOCOL, refusal, type Request } from './protocol.ts'

const machineSchema = z
  .object({
    /** What the record of a Check calls the machine. */
    name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'must be letters, digits, ".", "_" and "-"'),
    /** The destination as `ssh` takes it: `user@host`, or a name of the operator's ssh configuration. */
    ssh: z.string().regex(/^[^\s-]\S*$/, 'must be one ssh destination'),
    /** The checkout of System there. */
    checkout: absolute,
    /** The Node there. */
    node: absolute,
    /** How many Checks it runs at once. */
    checks: z.number().int().positive(),
    /** Paths there that a contained Check may read, as `readable` of the row opens paths of the Host's machine. */
    readable: z.array(absolute).optional(),
  })
  .strict()
export type Machine = z.infer<typeof machineSchema>

/** The settings of the row that hold on every machine. Its paths are of the Host's machine and are not among them. */
export interface Everywhere {
  env: Record<string, string>
  /** Undefined with the sandbox off. */
  sandbox: { network: boolean } | undefined
}

/** Take `machines` off the config of the row. A mistake is an Error that names the field, and so is any on macOS: only Linux takes a Check for a Host, and only for one on Linux. */
export function splitMachines(raw: unknown, platform: NodeJS.Platform): { machines: Machine[]; own: unknown; everywhere: Everywhere } {
  const none: Everywhere = { env: {}, sandbox: undefined }
  if (typeof raw !== 'object' || raw === null || !('machines' in raw)) return { machines: [], own: raw, everywhere: none }
  const { machines: listed, ...own } = raw as { machines: unknown; sandbox?: boolean; network?: boolean; env?: Record<string, string> }
  if (listed === undefined) return { machines: [], own, everywhere: none }
  if (platform === 'darwin') throw new Error('checks: machines means nothing on macOS, because other machines run Checks for a Host on Linux only: leave it out')
  const parsed = z.array(machineSchema).safeParse(listed)
  if (!parsed.success) throw new Error(`checks: ${parsed.error.issues.map((issue) => `${['machines', ...issue.path].join('.')}: ${issue.message}`).join('; ')}`)
  const machines = parsed.data
  if (new Set(machines.map((one) => one.name)).size !== machines.length) throw new Error('checks: machines must have distinct names')
  return { machines, own, everywhere: { env: own.env ?? {}, sandbox: own.sandbox ? { network: own.network ?? true } : undefined } }
}

export const CLOCKS = {
  /** One call, from the connection to the answer. A start gets the time of its bundle on top. */
  callMs: 30_000,
  /** Without an answer for this long, no new call is made, and the Check is run here. */
  silenceMs: 120_000,
  /** The wait before asking again, doubled each time up to the most. */
  askMs: 1_000,
  askMostMs: 10_000,
  /** What a Check may take there past its own limit: the checkout, the stop of its command and the clean-up. */
  overheadMs: 300_000,
  /** How long an ended Attempt waits for the other machine to have removed it. Under the time a stopping Host has. */
  partingMs: 5_000,
}
/** The slowest link a bundle is given time for. */
const BYTES_PER_MS = 256
/** A bundle is one string in the request, and Node holds no string of 512 MiB. */
const BUNDLE_BYTES = 256 * 1024 * 1024
const ANSWER_BYTES = 1024 * 1024

/** Nothing is known of what the other machine did: the connection failed, was lost, or stayed silent. */
class Silence extends Error {}
/** The Check comes back to the Host's machine. The message is recorded, so it holds no output of ssh, which names addresses. */
class Returned extends Error {
  /** What the command printed there, when it is known how this Check ended there. Kept beside the message, never in it. */
  readonly printed: Pick<CheckResult, 'returnedStdout' | 'returnedStderr'>
  constructor(message: string, result?: CheckResult) {
    super(message)
    this.printed = result ? { returnedStdout: result.stdout, returnedStderr: result.stderr } : {}
  }
}

/** The machine keeps files of the Attempt that it cannot delete. The message names them. */
class Left extends Error {}

const OPTIONS = {
  BatchMode: 'yes',
  StrictHostKeyChecking: 'yes',
  UpdateHostKeys: 'no',
  ConnectTimeout: 10,
  ConnectionAttempts: 1,
  ServerAliveInterval: 5,
  ServerAliveCountMax: 3,
  ForwardAgent: 'no',
  GSSAPIDelegateCredentials: 'no',
  ForwardX11: 'no',
  ClearAllForwardings: 'yes',
  PermitLocalCommand: 'no',
  // Each call has a connection of its own: a shared one would outlive the call that made it.
  ControlMaster: 'no',
  ControlPath: 'none',
}
/** The first `parts` numbers of a version. */
const release = (version: string, parts: number) => /\d+(\.\d+)*/.exec(version)?.[0].split('.').slice(0, parts).join('.')
/** The version of the Node that a Check here finds on its `PATH`, which need not be the one that runs the Host. Empty without one. */
const nodeOnPath = (signal: AbortSignal) => new Promise<string>((done) => {
  execFile('node', ['--version'], { cwd: '/', timeout: 30_000, killSignal: 'SIGKILL', signal }, (error, stdout) => done(error ? '' : stdout))
})
const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`

/** Sends one request and gives the answer, checked for its shape. */
function call<Name extends Request['request']>(machine: Machine, request: Extract<Request, { request: Name }>, options: { timeoutMs: number; signal?: AbortSignal | undefined; attempt?: string }): Promise<z.infer<(typeof answers)[Name]>> {
  const command = `exec ${quoted(machine.node)} ${quoted(`${machine.checkout}/packages/verification/bin/check-machine.ts`)}`
  const args = ['-T', ...Object.entries(OPTIONS).flatMap(([key, value]) => ['-o', `${key}=${value}`]), '--', machine.ssh, command]
  // ssh sends variables that its configuration names (`SendEnv LANG LC_*` is common), so it is given only what it needs.
  const env = Object.fromEntries(['PATH', 'HOME', 'SSH_AUTH_SOCK'].flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])))
  // The mark lets the next Host end a call that this one left behind.
  if (options.attempt !== undefined) env[ATTEMPT_ENV] = options.attempt
  return new Promise((done, fail) => {
    const { timeoutMs, signal } = options
    const child = execFile('ssh', args, { env, maxBuffer: ANSWER_BYTES, timeout: Math.max(1, Math.ceil(timeoutMs)), killSignal: 'SIGKILL', signal }, (error, stdout, stderr) => {
      if (signal?.aborted) return fail(signal.reason)
      if (error) {
        const { code } = error as { code?: number | string | null }
        process.stderr.write(`checks: ${machine.name}: ${request.request}: ${stderr.trim().slice(-500) || `no answer (${code ?? error.signal})`}\n`)
        if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return fail(new Returned(`its answer to ${request.request} was too long`))
        // 255 is ssh's own status; every other one is the program's.
        if (code === 255 || error.killed || error.signal) return fail(new Silence(`it did not answer ${request.request}`))
        return fail(new Returned(typeof code === 'number' ? `its program ended with exit status ${code} on ${request.request}` : 'ssh could not be started'))
      }
      let answer: unknown
      try {
        answer = JSON.parse(stdout)
      } catch {
        return fail(new Returned(`its answer to ${request.request} was no JSON`))
      }
      const refused = refusal.safeParse(answer)
      // A program of an earlier protocol may know no field that the sandbox adds, and then it does not say which protocol it speaks.
      if (refused.success && request.request === 'hello' && refused.data.refused.startsWith('the request is not valid')) return fail(new Returned(`it does not take the hello of protocol ${PROTOCOL}: ${refused.data.refused.slice(0, 500)}`))
      if (refused.success && request.request === 'stop' && refused.data.refused.startsWith(LEFT)) return fail(new Left(refused.data.refused.slice(0, 1000)))
      if (refused.success) return fail(new Returned(`it refused ${request.request}: ${refused.data.refused.slice(0, 500)}`))
      const spoken = (answer as { protocol?: unknown } | null)?.protocol
      if (request.request === 'hello' && spoken !== PROTOCOL) return fail(new Returned(`it speaks protocol ${String(spoken).slice(0, 20)}, and this Host ${PROTOCOL}`))
      const parsed = answers[request.request].safeParse(answer)
      if (!parsed.success) return fail(new Returned(`its answer to ${request.request} was not a clean one`))
      done(parsed.data as z.infer<(typeof answers)[Name]>)
    })
    // ssh may end before it has read the request; its exit says what happened.
    child.stdin!.on('error', () => {})
    child.stdin!.end(JSON.stringify(request))
  })
}

/** Replacement refs (`git replace`) change what a commit seems to reach, and the other machine has none. */
const AS_IT_IS = { GIT_NO_REPLACE_OBJECTS: '1' }

/** `commit` as a git bundle without what `has` reaches, or undefined when that is all of it. Nothing is written to the repository. */
async function bundle(repository: string, commit: string, has: string[]): Promise<Buffer | undefined> {
  const listed = await git(repository, ['cat-file', '--batch-check=%(objecttype) %(objectname)'], AS_IT_IS, { input: has.map((sha) => `${sha}\n`).join('') })
  const known = listed.split('\n').flatMap((line) => (line.startsWith('commit ') ? [`^${line.slice('commit '.length)}`] : []))
  if (!(await git(repository, ['rev-list', '--max-count=1', commit, ...known], AS_IT_IS)).trim()) return undefined
  const scratch = mkdtempSync(join(tmpdir(), 'system-bundle-'))
  try {
    // A bundle needs a ref. It is made in a repository of its own that borrows the objects.
    const borrowing = join(scratch, 'borrowing.git')
    await git(scratch, ['init', '--quiet', '--bare', borrowing], AS_IT_IS)
    const objects = resolve(repository, (await git(repository, ['rev-parse', '--git-path', 'objects'], AS_IT_IS)).replace(/\n$/, ''))
    writeFileSync(join(borrowing, 'objects', 'info', 'alternates'), `${objects}\n`)
    await git(borrowing, ['update-ref', BUNDLE_REF, commit], AS_IT_IS)
    const file = join(scratch, 'bundle')
    await git(borrowing, ['bundle', 'create', '--quiet', file, BUNDLE_REF, ...known], AS_IT_IS)
    const { size } = statSync(file)
    if (size > BUNDLE_BYTES) throw new Returned(`the commit needs ${Math.ceil(size / 1024 / 1024)} MiB sent, over the limit of ${BUNDLE_BYTES / 1024 / 1024}`)
    return readFileSync(file)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** The runner `local` with `machines` before it: a Check goes to the first machine with a free place, else it runs here. */
export function withMachines(local: Checker, machines: readonly Machine[], { env, sandbox: contained }: Everywhere, given: Partial<typeof CLOCKS> = {}): Checker {
  const clocks = { ...CLOCKS, ...given }
  const used = new Map(machines.map((machine) => [machine, 0]))
  const pauses = function* () {
    for (let pause = clocks.askMs; ; pause = Math.min(pause * 2, clocks.askMostMs)) yield pause
  }

  /** The machines and Attempts whose files left there were told: a stop is asked again, and refused again. */
  const told = new Set<string>()
  /** Ask the machine once to stop and remove the Attempt. Files it cannot delete are reported on the first refusal. */
  async function stop(machine: Machine, attempt: string): Promise<void> {
    try {
      await call(machine, { request: 'stop', attempt }, { timeoutMs: clocks.callMs })
    } catch (error) {
      const which = `${machine.name}: Attempt ${attempt}`
      if (error instanceof Left && !told.has(which)) {
        told.add(which)
        process.stderr.write(`checks: ${which}: ${error.message}\n`)
      }
      throw error
    }
  }

  /** Ask the machine to stop and remove the Attempt until it has, or until the Check has ended there by its own limit. */
  async function clear(machine: Machine, attempt: string, endsAt: number): Promise<void> {
    for (const pause of pauses()) {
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

  /** The Check on `machine`, whose place is held until nothing of the Attempt can run there. `sent` is called before the first start. */
  async function onMachine(machine: Machine, request: CheckRequest, sent: () => void): Promise<CheckResult> {
    const { attempt, subject, check, signal } = request
    const options = { signal, attempt }
    const sandbox = contained && { sandbox: { ...contained, readable: machine.readable ?? [] } }
    let started = false
    let parting = false
    used.set(machine, used.get(machine)! + 1)
    const free = () => used.set(machine, used.get(machine)! - 1)
    try {
      const repository = createHash('sha256').update(subject.repository).digest('hex').slice(0, 32)
      const hello = await call(machine, { request: 'hello', protocol: PROTOCOL, repository, ...sandbox }, { ...options, timeoutMs: clocks.callMs }).catch((error: unknown) => {
        // Nothing was started, so there is nothing to wait for.
        throw error instanceof Silence ? new Returned('it could not be reached') : error
      })
      if (hello.unable !== undefined) throw new Returned(`it cannot run a Check: ${hello.unable.slice(0, 500)}`)
      const platform = `${process.platform}-${process.arch}`
      if (hello.platform !== platform) throw new Returned(`it is ${hello.platform.slice(0, 50)}, and this Host ${platform}`)
      // A test that skips itself for want of a feature would pass there and mean nothing here.
      const own = { git: await git('/', ['--version']), node: await nodeOnPath(signal) }
      signal.throwIfAborted()
      for (const [what, there, here, parts] of [['git', hello.git, own.git, 2], ['Node', hello.node, own.node, 1]] as const) {
        const named = (version: string) => version.trim().replace(/^git version /, '').slice(0, 50) || 'none'
        if (release(there, parts) !== release(here, parts)) throw new Returned(`it has ${what} ${named(there)}, and this Host ${named(here)}`)
      }
      const sending = await bundle(subject.repository, subject.commit, hello.has)

      /** The last answer. Nothing was asked while the bundle was made. */
      let heard = performance.now()
      /** Asks until there is an answer, or none has come for too long. Every request may be sent twice. A call has `sendMs` on top of its limit. */
      const ask = async <Name extends Request['request']>(question: Extract<Request, { request: Name }>, sendMs = 0): Promise<z.infer<(typeof answers)[Name]>> => {
        for (const pause of pauses()) {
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
        throw new Returned(`it gave no answer to ${question.request} for ${Math.round(clocks.silenceMs / 1000)} s`)
      }

      started = true
      sent()
      await ask({ request: 'start', attempt, repository, commit: subject.commit, check: { name: check.name, run: check.run, timeoutSeconds: check.timeoutSeconds }, env, ...sandbox, ...(sending === undefined ? {} : { bundle: sending.toString('base64') }) }, (sending?.length ?? 0) / BYTES_PER_MS)
      const endsAt = performance.now() + check.timeoutSeconds * 1000 + clocks.overheadMs
      for (const pause of pauses()) {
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
        throw new Returned(`the command did not pass there: ${[result.timedOut && `it timed out after ${check.timeoutSeconds} s`, status].filter(Boolean).join(', ')}`, result)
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
      const { signal } = request
      const back: string[] = []
      let printed: Returned['printed'] = {}
      let sent = false
      for (const machine of machines) {
        if (sent) break
        if (used.get(machine)! >= machine.checks) continue
        try {
          const result = await onMachine(machine, request, () => (sent = true))
          return { ...result, machine: machine.name, ...(back.length ? { returned: back.join('; ') } : {}) }
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof Returned) printed = error.printed
          back.push(`${machine.name}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      const returned = back.join('; ')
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
