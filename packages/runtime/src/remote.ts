/**
 * Attempts of the row `claude-code` on another machine that the operator names on the row. The Host calls the program there
 * (`bin/worker-machine.ts`) through `@system/work/ssh`, and holds the only record of a Work.
 *
 * An Attempt may write what its Worker decides, so it never runs twice: from the first `start` on, only an answer of its
 * machine ends it (ADR-0004). A file in the Host home says which machine that is, so the next Host asks the same one. Until
 * that `start`, whatever is wrong leads to the next machine that the Account names, and after the last one to a run on the
 * Host's own. For a Work with needs only the machines that offer them count, and the Host's own where it does.
 */
import { git, GitError, type GitTree, pin, resolve } from '@system/git'
import type { Left, Worker, WorkerRequest, WorkerResult } from '@system/work'
import { there } from '@system/work/elsewhere'
import { machinesAway, meets, offersThere, placeOn, TAKEN, Unplaced } from '@system/work/needs'
import { absolute, bundle, BYTES_PER_MS, callMachine, pauses, Refused, repositoryName, Silence, type SshMachine, sshMachineSchema } from '@system/work/ssh'
import { closeSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { clip, FILES_STAY, filesStayAt, hostHome, keepChange, resolved, setEarlierAside } from './index.ts'
import { ANOTHER_MACHINE, answers, CHANGE_BYTES, type Outcome, PROTOCOL, type Request, type Start, TEXT_BYTES } from './machine-protocol.ts'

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
  /** How many Attempts it carries at once, of all Accounts together. Absent: as many as the Accounts have. */
  attempts: z.number().int().positive().optional(),
  /** What it offers a Work that has needs. */
  offers: offersThere,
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
  machine?: string | string[] | undefined
}
/** The machines an Account names, each once. */
export const namesOf = (machine: Account['machine']): string[] => [...new Set(machine === undefined ? [] : [machine].flat())]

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
  /** How long the bundle of the commits may take. */
  bundleMs: 600_000,
  /** How long a result waits for the removal there. */
  removeMs: 5_000,
  /** How often a result that the machine refuses to give, or that cannot be taken here, is asked for: half a minute with the waits above. */
  fetches: 6,
}

const PROGRAM = {
  label: 'claude-code',
  program: 'packages/runtime/bin/worker-machine.ts',
  version: PROTOCOL,
  answers,
  // A log and a prompt, of which JSON writes a byte as six at most, the rest of a result, and a bundle in base64.
  answerBytes: 13 * TEXT_BYTES + 2 * CHANGE_BYTES,
}
/** Which errors are asked again, and whether a failed call is told. */
interface Asking {
  again?: (error: unknown) => boolean
  quiet?: boolean
}
/** Without the mark of the Attempt, which names its processes to the program there: on one machine a stop would end the call that asks for it. */
const call = <Name extends Request['request']>(machine: SshMachine, request: Extract<Request, { request: Name }>, options: { timeoutMs: number; signal?: AbortSignal; quiet?: boolean }) => callMachine<typeof answers, Name>(machine, PROGRAM, request, options)
type About = Exclude<Request, { request: 'hello' }>
type Question<Name extends About['request']> = Omit<Extract<About, { request: Name }>, 'id'> & { request: Name; attempt: string }
/**
 * A request about an Attempt, for the machine it went to. The address can lead to another one by now, whose program refuses it,
 * or which has no such program. So only an answer or a refusal of the right one says anything; everything else is silence.
 */
const about = <Name extends About['request']>(at: Kept, question: Question<Name>, options: Parameters<typeof call>[2]) =>
  call<Name>(at, { ...question, id: at.id } as unknown as Extract<Request, { request: Name }>, options).catch((error: unknown) => {
    throw error instanceof Refused && error.refused !== ANOTHER_MACHINE ? error : new Silence(message(error))
  })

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

/** The program there gave the result without its change, which it keeps. */
const tooLarge = (reason = '') => /the change [0-9a-f]{40} cannot be sent: /.test(reason)

/** The machine an Attempt went to, with the `id` that its `hello` gave. */
const keptSchema = sshMachineSchema.extend({ id: z.string() })
type Kept = z.infer<typeof keptSchema>
/** The file that says an Attempt went to another machine, and which. It is there from before the first `start` until the end of the Attempt is proven. */
const fileOf = (attempt: string) => join(hostHome(), 'elsewhere', `${attempt}.json`)
function note(attempt: string, { name, ssh, checkout, node, id }: Kept): void {
  const file = fileOf(attempt)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(`${file}.new`, JSON.stringify({ name, ssh, checkout, node, id }), { mode: 0o600, flush: true })
  renameSync(`${file}.new`, file)
  // Its name too is on disk before the `start` is sent, and that of its directory.
  for (const path of [dirname(file), hostHome()]) {
    const directory = openSync(path, 'r')
    try {
      fsyncSync(directory)
    } finally {
      closeSync(directory)
    }
  }
}
const noted = (attempt: string): Kept => keptSchema.parse(JSON.parse(readFileSync(fileOf(attempt), 'utf8')))
const forget = (attempt: string) => rmSync(fileOf(attempt), { force: true })

/** The Attempts for which a machine was chosen and not written down yet. Of all rows of this Host: a change of the settings makes the Workers anew. */
const chosen = new Map<string, SshMachine>()
/**
 * Whether all places of `machine` are taken. A place is held by the file of an Attempt, which outlasts the Host. The entry can
 * have had another name or address when the file was written, so either one counts; a file that cannot be read can be of any machine.
 */
function full(machine: WorkerMachine): boolean {
  if (machine.attempts === undefined) return false
  const held = new Map<string, SshMachine | undefined>(chosen)
  const directory = dirname(fileOf(''))
  for (const file of there(directory) ? readdirSync(directory) : []) {
    if (!file.endsWith('.json')) continue
    const attempt = file.slice(0, -'.json'.length)
    try {
      held.set(attempt, noted(attempt))
    } catch {
      held.set(attempt, undefined)
    }
  }
  return [...held.values()].filter((at) => !at || at.name === machine.name || at.ssh === machine.ssh).length >= machine.attempts
}

/** The first tracked `.gitattributes` of `commit` that gives the filter `lfs`. No file has to match it yet: an Attempt can write one. */
async function namesLfs(repository: string, commit: string, signal: AbortSignal): Promise<string | undefined> {
  const given = '^[[:space:]]*[^#[:space:]].*[[:space:]]filter=lfs([[:space:]]|$)'
  try {
    return (await git(repository, ['grep', '--no-color', '--no-recurse-submodules', '-l', '-E', '-e', given, commit, '--', ':(top,glob)**/.gitattributes'], {}, { signal })).split('\n')[0]!.slice(commit.length + 1)
  } catch (error) {
    if (error instanceof GitError && error.exitCode === 1) return undefined
    throw error
  }
}

/** What the machine gave is not the change it names, and asking again gives the same. Any other failure to take it can pass, as one of the disk here. */
class Unfit extends Error {}

/** Brings the change of an answer into the repository of the Host, pinned as a change made here is. It throws for anything but one commit on the base. An abort of `signal` ends the git that runs. */
async function take(attempt: string, base: GitTree, { result: { change }, bundle: sent }: Outcome, signal: AbortSignal): Promise<GitTree | undefined> {
  if (!change) return undefined
  const { repository } = base
  const { commit, tree } = change
  const same = commit === base.commit
  if (!same) {
    if (sent === undefined) throw new Unfit('it was not sent')
    const scratch = mkdtempSync(join(tmpdir(), 'system-change-'))
    try {
      const file = join(scratch, 'bundle')
      const bytes = Buffer.from(sent, 'base64')
      // Git takes one, and says nothing of what the filter left out.
      if (bytes.subarray(0, bytes.indexOf('\n\n')).includes('\n@filter=')) throw new Unfit('its bundle has a filter, so content can be missing')
      writeFileSync(file, bytes)
      if (!(await git(repository, ['bundle', 'list-heads', file], {}, { signal })).split('\n').some((line) => line.startsWith(`${commit} `))) throw new Unfit('its bundle holds another commit')
      // Without a ref of its own until it was looked at. Asked for by its hash: a name in the bundle can be a refspec or an option.
      await git(repository, ['fetch', '--quiet', '--no-tags', '--no-auto-gc', '--no-recurse-submodules', '--no-write-fetch-head', file, commit], {}, { signal })
      if ((await git(repository, ['rev-list', '--parents', '--max-count=1', commit], {}, { signal })).trim() !== `${commit} ${base.commit}`) throw new Unfit(`it is not one commit on the base ${base.commit}`)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
  if ((await resolve(repository, commit, 'tree', signal)) !== tree) throw new Unfit(`its tree is not ${tree}`)
  const taken = { repository, commit, tree, ...(same ? {} : { parent: base.commit }) }
  await pin(repository, commit, {}, signal)
  if (!same) await keepChange(attempt, taken, {}, signal)
  return taken
}

/** The result with a first line in its log that says where the Attempt ran. */
const told = (line: string, result: WorkerResult): WorkerResult => ({ ...result, log: `[${line}]\n${result.log ?? ''}` })

/**
 * The Worker `here` of an Account, whose Attempts go to the first machine that the Account names, lists their repository and
 * has a free place. A Worker without a machine settles through this too: an Attempt may have gone before the setting was taken out.
 */
export function withMachine(here: Worker, row: Row, account?: Account, given: Partial<typeof CLOCKS> = {}): Worker {
  const clocks = { ...CLOCKS, ...given }
  const machines = namesOf(account?.machine).flatMap((named) => row.machines.filter(({ name }) => name === named))
  const say = (at: SshMachine, attempt: string, what: string) => process.stderr.write(`claude-code: ${at.name}: Attempt ${attempt}: ${what}\n`)

  /** Asks until there is an answer that `use` takes. An error of either that `again` does not take is thrown. Each time but the first, `before` comes first. */
  async function ask<Name extends About['request'], Used = z.infer<(typeof answers)[Name]>>(
    at: Kept,
    question: Question<Name>,
    signal: AbortSignal,
    { again = () => true, quiet = false, sendMs = 0, before, use = (answer) => answer as Used }: Asking & { sendMs?: number; before?: () => Promise<unknown>; use?: (answer: z.infer<(typeof answers)[Name]>) => Used | Promise<Used> } = {},
  ): Promise<Used> {
    let first = true
    for (const pause of pauses(clocks.askMs, clocks.askMostMs)) {
      try {
        if (!first) await before?.()
        first = false
        return await use(await about<Name>(at, question, { signal, timeoutMs: clocks.callMs + sendMs, quiet }))
      } catch (error) {
        signal.throwIfAborted()
        if (!again(error)) throw error
        const { request, attempt } = question
        if (!quiet) say(at, attempt, `waits for the machine to answer ${request}, and asks until it does: ${message(error)}`)
        quiet = true
      }
      await delay(pause, undefined, { signal })
    }
    throw new Error('the pauses have no end')
  }

  /** Ends an Attempt there, and says whether the machine has anything of it. */
  async function stopped(at: Kept, attempt: string, signal: AbortSignal, how: Asking = {}): Promise<boolean> {
    await ask(at, { request: 'stop', attempt }, signal, how)
    // After a stop no runner begins any more.
    return ask(at, { request: 'status', attempt }, signal, { ...how, again: (error) => !neverBegan(error) && (how.again?.(error) ?? true) }).then(({ state }) => state !== 'unknown', (error: unknown) => {
      signal.throwIfAborted()
      if (neverBegan(error)) return true
      throw error
    })
  }

  /**
   * What an Attempt that ended there left: its change is pinned here first, then everything is removed there. What could not
   * be taken stays there. A refusal can pass, as that of a bundle that could not be made, so the result is asked for
   * `fetches` times; `refused` counts them. With `once` everything is asked for once, and it throws while it can still come.
   */
  async function bring(at: Kept, attempt: string, base: GitTree | undefined, signal: AbortSignal, refused = { times: 0 }, once?: Asking): Promise<WorkerResult> {
    let outcome: Outcome | undefined
    let change: GitTree | undefined
    const over = (error: unknown) => !silent(error) && (error instanceof Unfit || refused.times >= clocks.fetches)
    try {
      change = await ask(at, { request: 'fetch', attempt }, signal, {
        ...once,
        again: (error) => {
          if (!silent(error)) refused.times++
          return !once && !over(error)
        },
        sendMs: (CHANGE_BYTES + 3 * TEXT_BYTES) / BYTES_PER_MS,
        before: async () => (outcome = undefined),
        use: async (answer) => {
          outcome = answer
          return base && take(attempt, base, answer, signal)
        },
      })
    } catch (error) {
      signal.throwIfAborted()
      if (!over(error)) throw error
      // It may still run there when that is why it has no result.
      await stopped(at, attempt, signal, once)
      forget(attempt)
      if (!outcome) return { status: 'failed', reason: clip(`the result of the machine ${at.name} could not be taken: ${message(error)}`) }
      const { change: named, ...said } = outcome.result
      const why = `the change ${named!.commit} from the machine ${at.name} is refused: ${message(error)}`
      return { ...said, status: said.status === 'cancelled' ? 'cancelled' : 'failed', reason: clip([why, said.reason].filter(Boolean).join('; ')) }
    }
    const { change: _, ...said } = outcome!.result
    // The path is one there.
    const from = change ? -1 : filesStayAt(said.reason ?? '', attempt)
    const stays = from >= 0
    if (stays) said.reason = `${said.reason!.slice(0, from)}${FILES_STAY.replace(/in $/, `on the machine ${at.name} in `)}${said.reason!.slice(from + FILES_STAY.length)}`
    // A change that is too large for an answer, or that could not be captured, is only there. One removal that fails is told on stderr; a later `hello` there removes what is left.
    if (!stays && !tooLarge(said.reason)) await about(at, { request: 'remove', attempt }, { timeoutMs: clocks.removeMs }).catch(() => undefined)
    forget(attempt)
    return { ...said, ...(change && { change }) }
  }

  const away = machinesAway(clocks.askMostMs)
  const grantedFor = (repository: string, needs: readonly string[] = []) => machines.filter(({ repositories, offers }) => meets(offers, needs) && repositories.some((path) => resolved(path) === resolved(repository)))
  /** The first question to a machine. It throws `Unplaced` when the machine is away or cannot run an Attempt, and notes that. */
  async function greet(at: WorkerMachine, repository: string, config: Start['config'], options: { signal?: AbortSignal; quiet?: boolean }) {
    try {
      const hello = await call(at, { request: 'hello', protocol: PROTOCOL, repository, config }, { ...options, timeoutMs: clocks.callMs })
      if (hello.unable !== undefined) throw new Error(`it cannot run an Attempt: ${hello.unable}`)
      return hello
    } catch (error) {
      options.signal?.throwIfAborted()
      const why = silent(error) ? 'it could not be reached' : message(error)
      if (!options.quiet) away.note(at.name, repository, clip(why), () => greet(at, repository, config, { quiet: true }))
      throw new Unplaced(why)
    }
  }

  /** What `start` asks, once the machine has said that it can run the Attempt. */
  async function prepared(at: WorkerMachine, request: WorkerRequest, token: string): Promise<{ to: Kept; start: Question<'start'> }> {
    const { attempt, signal, base, needs: _, ...worker } = request
    const { repository: path, ...named } = base!
    const from = worker.kept ?? named.commit
    const lfs = await namesLfs(path, from, signal)
    if (lfs !== undefined) throw new Error(`the files of Git LFS, which ${lfs} names, would not come back from there`)
    const { ref, tokenRef, models, sessionDays } = account!
    const { sandbox, timeoutMinutes, model } = row
    const own = Object.fromEntries(Object.keys(settings).map((key) => [key, at[key as keyof typeof settings]]))
    // Without the `configDir` of the Account, a path of the Host's machine: the program there has a place for it.
    const config = { ...own, sandbox, timeoutMinutes, model, accounts: [{ ref, tokenRef, models, sessionDays }] }
    const repository = repositoryName(path)
    const hello = await greet(at, repository, config, { signal })
    // The kept commit is one on the base, so its bundle holds both.
    const sending = await bundle(path, from, hello.has, 'refs/system/attempt', { attempt, signal, limitMs: clocks.bundleMs })
    // An Attempt here does so too: nothing under this ID may be taken for what this one left.
    await setEarlierAside(attempt, path, {})
    const to = { ...at, id: hello.id }
    note(attempt, to)
    return { to, start: { request: 'start', attempt, repository, config, token, worker: { ...worker, base: named }, ...(sending && { bundle: sending.toString('base64') }) } }
  }

  /** The Attempt on `machine`, or why nothing was started there; `waits` when that is because the machine is full or away. */
  async function onMachine(machine: WorkerMachine, request: WorkerRequest, token: string): Promise<WorkerResult | { passed: string; waits: boolean }> {
    const { attempt, base, signal } = request
    let at: Kept
    let start: Question<'start'>
    try {
      if (full(machine)) return { passed: `all its places (${machine.attempts}) are taken`, waits: true }
      // Nothing is awaited since the look, so no other Attempt took the place.
      chosen.set(attempt, machine)
      ;({ to: at, start } = await prepared(machine, request, token))
    } catch (error) {
      forget(attempt)
      return { passed: message(error), waits: error instanceof Unplaced }
    } finally {
      chosen.delete(attempt)
    }
    /** A failure of the machine and not of the Task: another Worker, or this one after a rest, goes on from the files. What the Attempt itself says is not cut: it can name files that stay. */
    const lost = (reason: string, left: WorkerResult): WorkerResult => ({ ...left, status: 'failed', unavailable: 'overloaded', reason: [clip(reason), left.reason].filter(Boolean).join(': ') })
    try {
      try {
        await ask(at, start, signal, {
          again: (error) => silent(error) || underWay(error),
          sendMs: (start.bundle?.length ?? 0) / BYTES_PER_MS,
          // It carries the token, so it is sent again only where the right machine has just answered.
          before: () => about(at, { request: 'status', attempt }, { signal, timeoutMs: clocks.callMs }).catch((error: unknown) => {
            if (!neverBegan(error)) throw error
          }),
        })
      } catch (error) {
        signal.throwIfAborted()
        // An answer to an earlier `start` can be lost. After a `stop` none begins any more.
        if (!(await stopped(at, attempt, signal))) {
          forget(attempt)
          return { passed: message(error), waits: false }
        }
        return lost(`the start on the machine ${at.name} failed: ${message(error)}`, await bring(at, attempt, base, signal))
      }
      for (const pause of pauses(clocks.askMs, clocks.lookMostMs)) {
        const { state } = await ask(at, { request: 'status', attempt }, signal, { again: (error) => !neverBegan(error) }).catch(() => {
          signal.throwIfAborted()
          return { state: 'gone' as const }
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

  /** The end of an Attempt whose Host stops or whose Work is cancelled: what its machine gives in time. */
  async function parted(at: Kept, attempt: string, base: GitTree | undefined): Promise<WorkerResult> {
    const late = AbortSignal.timeout(clocks.partingMs)
    const ended = async (): Promise<WorkerResult> => {
      if (await stopped(at, attempt, late)) return bring(at, attempt, base, late)
      forget(attempt)
      return { status: 'cancelled', reason: `cancelled before anything was started on the machine ${at.name}` }
    }
    return Promise.race([ended(), aborted(late)]).catch(() => ({ status: 'cancelled', reason: `cancelled; the machine ${at.name} did not say in time that the Attempt ended there, so it is asked again` }))
  }

  /** The Attempts that a settlement could not end yet, with the time of the next question and the results refused. */
  const waiting = new Map<string, { at: number; pauses: Generator<number, never>; refused: { times: number } }>()
  return {
    ...here,
    async run(request) {
      const { base, signal, needs } = request
      // The run here only says that it is cancelled.
      if (signal.aborted) return here.run(request)
      const notHere = needs !== undefined && !needs.host
      const granted = base ? grantedFor(base.repository, needs?.words) : []
      if (granted.length === 0) return notHere ? { status: 'failed', unplaced: true, reason: 'no machine of the Account meets the needs of the Work' } : here.run(request)
      // Read anew for each Attempt. Without one, the run here says how to sign in.
      const [token] = await here.secrets!()
      if (token === undefined) return notHere ? { status: 'failed', unavailable: 'signed-out', reason: `the credential ${account!.tokenRef} of the Account ${here.ref} is not set, so no machine that meets the needs of the Work gets its Attempt` } : here.run(request)
      const passed: string[] = []
      /** The machines that took it neither for want of a place nor because they are away. */
      const broken: { name: string; why: string }[] = []
      const because = () => (passed.length ? `, because ${passed.join('; ')}` : '')
      for (const machine of granted) {
        try {
          const result = await onMachine(machine, request, token)
          if (!('passed' in result)) return told(`this Attempt ran on the machine ${machine.name}${because()}`, result)
          // Cancelled before it ran: no other machine is asked, and the run here only says so.
          if (signal.aborted) return await here.run(request)
          passed.push(`the machine ${machine.name} did not take it: ${clip(result.passed)}`)
          if (!result.waits) broken.push({ name: machine.name, why: clip(result.passed) })
        } catch (error) {
          return { status: 'failed', reason: clip(`the Attempt on the machine ${machine.name} could not be followed: ${message(error)}`) }
        }
      }
      if (notHere) {
        const waits = broken.length < granted.length
        // Another one is waited for, so these are left alone as long as one that is away, and may be tried then.
        if (waits) for (const { name, why } of broken) away.note(name, repositoryName(base!.repository), why, async () => {})
        return { status: 'failed', ...(waits ? { unplaced: true } : {}), reason: passed.join('; ') }
      }
      return told(`this Attempt ran on the Host's machine${because()}`, await here.run(request))
    },
    place: (needs, repository) => placeOn(grantedFor(repository, needs).map((machine) => {
      try {
        return away.why(machine.name, repositoryName(repository)) ?? (full(machine) ? TAKEN : undefined)
      } catch (error) {
        return `its places cannot be counted: ${message(error)}`
      }
    })),
    async settle(attempt, ended) {
      // It throws where that cannot be read: then nothing is proven.
      if (!there(fileOf(attempt))) return here.settle!(attempt, ended)
      const wait = waiting.get(attempt)
      if (wait && performance.now() < wait.at) return false
      const refused = wait?.refused ?? { times: 0 }
      const { signal } = new AbortController()
      const once = { again: () => false, quiet: wait !== undefined }
      const why: string[] = []
      try {
        const kept = noted(attempt)
        const named = row.machines.find(({ name }) => name === kept.name)
        // The settings can name a new address of it, or another machine by the same name.
        for (const at of named && named.ssh !== kept.ssh ? [{ ...named, id: kept.id }, kept] : [{ ...kept, ...named }]) {
          try {
            if (!(await stopped(at, attempt, signal, once))) {
              // Nothing had begun there, or its change is here already.
              forget(attempt)
              return await here.settle!(attempt, ended)
            }
            const { change, reason } = await bring(at, attempt, ended.base, signal, refused, once)
            return { ...(change && change.commit !== ended.base?.commit && { change }), reason: `it ran on the machine ${at.name}${reason === undefined ? '' : `: ${reason}`}` }
          } catch (error) {
            why.push(`${at.name}: ${message(error)}`)
            // It was the right machine.
            if (!silent(error)) break
          }
        }
      } catch (error) {
        why.push(`${fileOf(attempt)}: ${message(error)}`)
      }
      const next = wait?.pauses ?? pauses(clocks.askMs, clocks.askMostMs)
      if (!wait) process.stderr.write(`claude-code: Attempt ${attempt} waits for its machine to say that it ended, and asks until it does: ${[...new Set(why)].join('; ')}\n`)
      waiting.set(attempt, { at: performance.now() + next.next().value, pauses: next, refused })
      return false
    },
  }
}
