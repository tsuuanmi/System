/**
 * Attempts of the row `claude-code` on another machine that the operator names on the row. The Host calls the program there
 * (`bin/worker-machine.ts`) through `@system/work/ssh`, and holds the only record of a Work.
 *
 * An Attempt may write what its Worker decides, so it never runs twice: from the first `start` on, only an answer of its
 * machine ends it (ADR-0004). A file in the Host home says which machine that is, so the next Host asks the same one. Until
 * that `start`, whatever is wrong leads to a run on the Host's own machine.
 */
import { git, type GitTree, pin, resolve } from '@system/git'
import type { Left, Worker, WorkerRequest, WorkerResult } from '@system/work'
import { there } from '@system/work/elsewhere'
import { absolute, bundle, BYTES_PER_MS, callMachine, pauses, Refused, repositoryName, Silence, type SshMachine, sshMachineSchema } from '@system/work/ssh'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { clip, hostHome, keepChange, resolved, setEarlierAside } from './index.ts'
import { answers, CHANGE_BYTES, type Outcome, PROTOCOL, type Request, type Start, TEXT_BYTES } from './machine-protocol.ts'

/** What the row says of paths and the sandbox, for that machine. Absent, the default of the row there: nothing is taken from the Host's machine. */
const settings = {
  command: z.string().min(1).optional(),
  root: absolute.optional(),
  denyRead: z.array(absolute).optional(),
  allowWrite: z.array(absolute).optional(),
  allowedDomains: z.array(z.string().min(1)).optional(),
  allowLocalSockets: z.boolean().optional(),
  allowNestedNamespaces: z.boolean().optional(),
  commandHome: absolute.optional(),
}
export const workerMachineSchema = sshMachineSchema.extend({
  /** Paths on the Host's machine of the repositories whose Attempts may go there. */
  repositories: z.array(absolute).min(1),
  ...settings,
})
type WorkerMachine = z.infer<typeof workerMachineSchema>

/** What this module takes from the row: these settings hold on every machine. */
interface Row {
  machines: WorkerMachine[]
  sandbox: boolean
  timeoutMinutes: number
  model?: string | undefined
}
interface Account {
  ref: string
  tokenRef?: string | undefined
  models: Record<string, string | undefined>
  sessionDays?: number | undefined
  machine?: string | undefined
}

export const CLOCKS = {
  /** One call, from the connection to the answer. A bundle and a result get the time to send them on top. */
  callMs: 60_000,
  /** The wait before asking again, doubled each time: up to `askMostMs` without an answer, up to `lookMostMs` while the Attempt runs. */
  askMs: 1_000,
  askMostMs: 60_000,
  lookMostMs: 10_000,
  /**
   * How long a stopped Attempt waits for its machine. Under the 30 s of the Worker's contract, and over the 10 s in which a
   * Host stops: a Host that is gone by then has recorded no end that nobody proved, and the next one settles the Attempt.
   */
  partingMs: 25_000,
  /** How long a result waits for the removal there. */
  removeMs: 5_000,
}

const PROGRAM = {
  label: 'claude-code',
  program: 'packages/runtime/bin/worker-machine.ts',
  version: PROTOCOL,
  answers,
  // A log and a prompt, of which JSON writes a byte as six at most, the rest of a result, and a bundle in base64.
  answerBytes: 13 * TEXT_BYTES + 2 * CHANGE_BYTES,
}
/** Without the mark of the Attempt, which names its processes to the program there: on one machine a stop would end the call that asks for it. */
const call = <Name extends Request['request']>(machine: SshMachine, request: Extract<Request, { request: Name }>, options: { timeoutMs: number; signal?: AbortSignal; quiet?: boolean }) => callMachine<typeof answers, Name>(machine, PROGRAM, request, options)

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
/** Fails once `signal` is aborted: for what does not heed it. */
const aborted = (signal: AbortSignal) => new Promise<never>((_, fail) => {
  if (signal.aborted) fail(signal.reason)
  signal.addEventListener('abort', () => fail(signal.reason), { once: true })
})
const silent = (error: unknown) => error instanceof Silence
/** The program there still works on an earlier `start` whose answer was lost. */
const underWay = (error: unknown) => error instanceof Refused && error.refused.endsWith('is still under way')
/** `start` answers only once a runner has begun: when none has, the machine went down before it kept that. */
const neverBegan = (error: unknown) => error instanceof Refused && /^no runner of Attempt .* has begun/.test(error.refused)

/** The file that says an Attempt went to another machine, and which. It is there from before the first `start` until the end of the Attempt is proven. */
const fileOf = (attempt: string) => join(hostHome(), 'elsewhere', `${attempt}.json`)
function note(attempt: string, { name, ssh, checkout, node }: SshMachine): void {
  const file = fileOf(attempt)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(`${file}.new`, JSON.stringify({ name, ssh, checkout, node }), { mode: 0o600, flush: true })
  renameSync(`${file}.new`, file)
}
const noted = (attempt: string): SshMachine => sshMachineSchema.parse(JSON.parse(readFileSync(fileOf(attempt), 'utf8')))
const forget = (attempt: string) => rmSync(fileOf(attempt), { force: true })

/** Brings the change of an answer into the repository of the Host, pinned as a change made here is. It throws for anything but one commit on the base. */
async function take(attempt: string, base: GitTree, { result: { change }, bundle: sent }: Outcome): Promise<GitTree | undefined> {
  if (!change) return undefined
  const { repository } = base
  const { commit, tree } = change
  const same = commit === base.commit
  if (!same) {
    if (sent === undefined) throw new Error('it was not sent')
    const scratch = mkdtempSync(join(tmpdir(), 'system-change-'))
    try {
      const file = join(scratch, 'bundle')
      writeFileSync(file, sent, 'base64')
      const ref = (await git(repository, ['bundle', 'list-heads', file])).split('\n').find((line) => line.startsWith(`${commit} `))?.slice(commit.length + 1)
      if (ref === undefined) throw new Error('its bundle holds another commit')
      // Without a ref of its own until it was looked at.
      await git(repository, ['fetch', '--quiet', '--no-tags', '--no-auto-gc', '--no-recurse-submodules', '--no-write-fetch-head', file, ref])
      if ((await git(repository, ['rev-list', '--parents', '--max-count=1', commit])).trim() !== `${commit} ${base.commit}`) throw new Error(`it is not one commit on the base ${base.commit}`)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
  if ((await resolve(repository, commit, 'tree')) !== tree) throw new Error(`its tree is not ${tree}`)
  const taken = { repository, commit, tree, ...(same ? {} : { parent: base.commit }) }
  await pin(repository, commit)
  if (!same) await keepChange(attempt, taken, {})
  return taken
}

/** The result with a first line in its log that says where the Attempt ran. */
const told = (line: string, result: WorkerResult): WorkerResult => ({ ...result, log: `[${line}]\n${result.log ?? ''}` })

/**
 * The Worker `here` of an Account, whose Attempts go to the machine that the Account names when their repository is listed
 * there. A Worker without a machine settles through this too: an Attempt may have gone before the setting was taken out.
 */
export function withMachine(here: Worker, row: Row, account?: Account, given: Partial<typeof CLOCKS> = {}): Worker {
  const clocks = { ...CLOCKS, ...given }
  const machine = row.machines.find(({ name }) => name === account?.machine)
  const say = (at: SshMachine, attempt: string, what: string) => process.stderr.write(`claude-code: ${at.name}: Attempt ${attempt}: ${what}\n`)

  /** Asks until there is an answer. An error that `again` does not take is thrown. */
  async function ask<Name extends Exclude<Request['request'], 'hello'>>(at: SshMachine, question: Extract<Request, { request: Name }>, signal: AbortSignal, again: (error: unknown) => boolean = () => true, sendMs = 0): Promise<z.infer<(typeof answers)[Name]>> {
    let quiet = false
    for (const pause of pauses(clocks.askMs, clocks.askMostMs)) {
      try {
        return await call<Name>(at, question, { signal, timeoutMs: clocks.callMs + sendMs, quiet })
      } catch (error) {
        signal.throwIfAborted()
        if (!again(error)) throw error
        const { request, attempt } = question as Exclude<Request, { request: 'hello' }>
        if (!quiet) say(at, attempt, `waits for the machine to answer ${request}, and asks until it does: ${message(error)}`)
        quiet = true
      }
      await delay(pause, undefined, { signal })
    }
    throw new Error('the pauses have no end')
  }

  /**
   * What an Attempt that ended there left: its change is pinned here first, then everything is removed there. Files that
   * could not be taken stay there. It throws while the machine does not answer and `again` does not ask on.
   */
  async function bring(at: SshMachine, attempt: string, base: GitTree | undefined, signal: AbortSignal, again?: (error: unknown) => boolean): Promise<WorkerResult> {
    let outcome: Outcome
    try {
      outcome = await ask(at, { request: 'fetch', attempt }, signal, again ?? silent, (CHANGE_BYTES + 3 * TEXT_BYTES) / BYTES_PER_MS)
    } catch (error) {
      signal.throwIfAborted()
      if (silent(error)) throw error
      await ask(at, { request: 'stop', attempt }, signal, again)
      forget(attempt)
      return { status: 'failed', reason: clip(`the result of the machine ${at.name} could not be taken: ${message(error)}`) }
    }
    const { change: _, ...said } = outcome.result
    let change: GitTree | undefined
    try {
      change = base && (await take(attempt, base, outcome))
    } catch (error) {
      forget(attempt)
      const refused = `the change ${outcome.result.change!.commit} from the machine ${at.name} is refused: ${message(error)}`
      return { ...said, status: said.status === 'cancelled' ? 'cancelled' : 'failed', reason: clip([refused, said.reason].filter(Boolean).join('; ')) }
    }
    // One that fails is told on stderr; a later `hello` there removes what is left.
    await call(at, { request: 'remove', attempt }, { timeoutMs: clocks.removeMs }).catch(() => undefined)
    forget(attempt)
    return { ...said, ...(change && { change }) }
  }

  /** What `start` asks, once the machine has said that it can run the Attempt. */
  async function prepared(at: WorkerMachine, request: WorkerRequest, token: string): Promise<Start> {
    const { attempt, signal, base, ...worker } = request
    const { repository: path, ...named } = base!
    const { ref, tokenRef, models, sessionDays } = account!
    const { sandbox, timeoutMinutes, model } = row
    const own = Object.fromEntries(Object.keys(settings).map((key) => [key, at[key as keyof typeof settings]]))
    // Without the `configDir` of the Account, a path of the Host's machine: the program there has a place for it.
    const config = { ...own, sandbox, timeoutMinutes, model, accounts: [{ ref, tokenRef, models, sessionDays }] }
    const repository = repositoryName(path)
    const hello = await call(at, { request: 'hello', protocol: PROTOCOL, repository, config }, { signal, timeoutMs: clocks.callMs }).catch((error: unknown) => {
      throw silent(error) ? new Error('it could not be reached') : error
    })
    if (hello.unable !== undefined) throw new Error(`it cannot run an Attempt: ${hello.unable}`)
    // The kept commit is one on the base, so its bundle holds both.
    const sending = await Promise.race([bundle(path, worker.kept ?? named.commit, hello.has, 'refs/system/attempt'), aborted(signal)])
    // An Attempt here does so too: nothing under this ID may be taken for what this one left.
    await setEarlierAside(attempt, path, {})
    note(attempt, at)
    return { request: 'start', attempt, repository, config, token, worker: { ...worker, base: named }, ...(sending && { bundle: sending.toString('base64') }) }
  }

  /** The Attempt on `at`, or why nothing was started there. */
  async function onMachine(at: WorkerMachine, request: WorkerRequest, token: string): Promise<WorkerResult | string> {
    const { attempt, base, signal } = request
    let start: Start
    try {
      start = await prepared(at, request, token)
    } catch (error) {
      forget(attempt)
      return message(error)
    }
    /** A failure of the machine and not of the Task: another Worker, or this one after a rest, goes on from the files. */
    const lost = (reason: string, left: WorkerResult): WorkerResult => ({ ...left, status: 'failed', unavailable: 'overloaded', reason: clip([reason, left.reason].filter(Boolean).join(': ')) })
    try {
      try {
        await ask(at, start, signal, (error) => silent(error) || underWay(error), (start.bundle?.length ?? 0) / BYTES_PER_MS)
      } catch (error) {
        signal.throwIfAborted()
        // An answer to an earlier `start` can be lost. After a `stop` none begins any more.
        await ask(at, { request: 'stop', attempt }, signal)
        if ((await ask(at, { request: 'status', attempt }, signal)).state === 'unknown') {
          forget(attempt)
          return message(error)
        }
        return lost(`the start on the machine ${at.name} failed: ${message(error)}`, await bring(at, attempt, base, signal))
      }
      for (const pause of pauses(clocks.askMs, clocks.lookMostMs)) {
        const state = await ask(at, { request: 'status', attempt }, signal, (error) => !neverBegan(error)).then((answer) => answer.state, (error) => {
          signal.throwIfAborted()
          return 'gone' as const
        })
        if (state === 'done') break
        if (state !== 'running') {
          await ask(at, { request: 'stop', attempt }, signal)
          break
        }
        await delay(pause, undefined, { signal })
      }
      const result = await bring(at, attempt, base, signal)
      // This Host did not stop it.
      return result.status === 'cancelled' ? lost(`its runner on the machine ${at.name} ended`, result) : result
    } catch (error) {
      if (!signal.aborted) throw error
      return parted(at, attempt, base)
    }
  }

  /** The end of an Attempt whose Host stops: what its machine gives in time. */
  async function parted(at: SshMachine, attempt: string, base: GitTree | undefined): Promise<WorkerResult> {
    const late = AbortSignal.timeout(clocks.partingMs)
    const ended = async (): Promise<WorkerResult> => {
      await ask(at, { request: 'stop', attempt }, late)
      if ((await ask(at, { request: 'status', attempt }, late)).state !== 'unknown') return bring(at, attempt, base, late)
      forget(attempt)
      return { status: 'cancelled', reason: `cancelled before anything was started on the machine ${at.name}` }
    }
    return Promise.race([ended(), aborted(late)]).catch(() => ({ status: 'cancelled', reason: `cancelled; the machine ${at.name} did not say in time that the Attempt ended there, so the next Host asks it` }))
  }

  /** The Attempts whose machine did not answer a settlement, with the time of the next question. */
  const waiting = new Map<string, { at: number; pauses: Generator<number, never> }>()
  return {
    ...here,
    async run(request) {
      const { base, signal } = request
      if (!machine || !base || signal.aborted || !machine.repositories.some((path) => resolved(path) === resolved(base.repository))) return here.run(request)
      // Read anew for each Attempt. Without one, the run here says how to sign in.
      const [token] = await here.secrets!()
      if (token === undefined) return here.run(request)
      try {
        const result = await onMachine(machine, request, token)
        if (typeof result !== 'string') return told(`this Attempt ran on the machine ${machine.name}`, result)
        return told(`this Attempt ran on the Host's machine, because the machine ${machine.name} did not take it: ${clip(result)}`, await here.run(request))
      } catch (error) {
        return { status: 'failed', reason: clip(`the Attempt on the machine ${machine.name} could not be followed: ${message(error)}`) }
      }
    },
    async settle(attempt, ended) {
      // It throws where that cannot be read: then nothing is proven.
      if (!there(fileOf(attempt))) return here.settle!(attempt, ended)
      const wait = waiting.get(attempt)
      if (wait && performance.now() < wait.at) return false
      let at: SshMachine | undefined
      try {
        const kept = noted(attempt)
        // The settings can name a new address of it.
        at = row.machines.find(({ name }) => name === kept.name) ?? kept
        const options = { timeoutMs: clocks.callMs, quiet: wait !== undefined }
        await call(at, { request: 'stop', attempt }, options)
        const { state } = await call(at, { request: 'status', attempt }, options)
        if (state === 'unknown') {
          // Nothing had begun there, or its change is here already.
          forget(attempt)
          return await here.settle!(attempt, ended)
        }
        const { change, reason } = await bring(at, attempt, ended.base, new AbortController().signal, () => false)
        return { ...(change && change.commit !== ended.base?.commit && { change }), reason: `it ran on the machine ${at.name}${reason === undefined ? '' : `: ${reason}`}` }
      } catch (error) {
        const next = wait?.pauses ?? pauses(clocks.askMs, clocks.askMostMs)
        if (!wait) process.stderr.write(`claude-code: ${at?.name ?? fileOf(attempt)}: Attempt ${attempt} of an earlier Host waits for the machine to say that it ended, and asks until it does: ${message(error)}\n`)
        waiting.set(attempt, { at: performance.now() + next.next().value, pauses: next })
        return false
      }
    },
  }
}
