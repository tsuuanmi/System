/**
 * The Host client: the one module that knows how to call the Host. A call is
 * `call(method, params)` with a method of the operation table (see the API
 * reference of @system/host-protocol); the table says whether it only reads and whether
 * it takes a `commandId`, so the CLI and `system mcp` reach the Host by the same
 * policy and a new row needs no mapping here. A read goes over the session (while
 * the Host upgrades, over a read-only one); a write never does, carries a fresh
 * `commandId` and is sent once more with it after `NotAnswering`. The CLI reads
 * files itself and sends their contents.
 */
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CLOCKS, TERMINAL, type z } from '@system/work/contract'
import type { Caller, WorkRecord, WorkState } from '@system/work'
import {
  NotAnswering,
  NotRunning,
  REFUSED,
  RpcError,
  UPGRADING,
  VERSION,
  codeRoot,
  connectHello,
  tableOf,
  type Client,
  type HelloOptions,
  type Methods,
} from './index.ts'
import { operations, type Services } from './operations.ts'
import { socketPath } from './socket.ts'

/** The operator a CLI call acts for (ADR-0004 decision 1). */
export function operatorId(): string {
  return process.env.SYSTEM_OPERATOR_ID || userInfo().username
}

/** Who made this CLI call (ADR-0011): a human only at a terminal; SYSTEM_CALLER=agent may lower that, nothing raises it. */
export function caller(): Caller {
  const type = process.env.SYSTEM_CALLER === 'agent' || !process.stdin.isTTY ? 'agent' : 'human'
  return type === 'human' ? { type, operatorId: operatorId(), channel: { type: 'terminal' } } : { type, operatorId: operatorId() }
}

/** What an operator reads when a command fails: one line, and the stack only with SYSTEM_DEBUG=1. */
export function errorLine(error: unknown): string {
  const failure = error instanceof Error ? error : new Error(String(error))
  return process.env.SYSTEM_DEBUG === '1' && failure.stack ? `system: ${failure.stack}\n` : `system: ${failure.message}\n`
}

/** Error class checks that also match instances from another release's `host-protocol` module (returned by `openCurrent`). */
/** The Host's unit as a follower sees it: on its way (`coming`), stopped (`gone`) or not known (`unknown`: no unit for this home). */
export type Away = 'coming' | 'gone' | 'unknown'

/** The Host's unit stayed stopped while a follower waited for it: the Work is not lost, it is the unit that is down. Exit 6 (`work wait`'s too). */
export class HostGone extends NotRunning {
  readonly workId: string
  constructor(message: string, workId: string) {
    super(message)
    this.workId = workId
  }
}

const isNotRunning = (error: unknown): error is NotRunning => error instanceof NotRunning || (error instanceof Error && error.constructor.name === 'NotRunning')
const isNotAnswering = (error: unknown): error is NotAnswering =>
  error instanceof NotAnswering || (error instanceof Error && error.constructor.name === 'NotAnswering')
const isRpcError = (error: unknown): error is RpcError =>
  error instanceof RpcError || (error instanceof Error && error.constructor.name === 'RpcError' && typeof (error as { code?: unknown }).code === 'number')

/** The operator-facing error for what the transport reports, or the error itself. */
export function explain(error: unknown, home: string): unknown {
  if (error instanceof HostGone)
    return new Error(
      `the System Host for ${home} is stopped; ${error.workId} was not lost and goes on when it is back: systemctl --user start system, then system work wait ${error.workId}`,
      { cause: error },
    )
  if (isNotRunning(error)) return new Error(`the System Host is not running for ${home}: systemctl --user start system (or run: system host)`, { cause: error })
  if (isNotAnswering(error))
    return new Error(`the System Host for ${home} is not answering (${error.message}): see docs/operations/recovery.md, "The Host is not answering"`, {
      cause: error,
    })
  return error
}

/** The operation table of the code this client runs with: the one source of method names and params. */
type Table = ReturnType<typeof operations>
export type Method = keyof Table & string
/** What a caller gives for `method`: the row's params, without the `commandId` the client adds. */
export type Params<M extends Method> = Omit<z.input<NonNullable<Table[M]['params']>>, 'commandId'>
/** What the row's handler answers. */
export type Result<M extends Method> = Awaited<ReturnType<Table[M]['handler']>>

/** What a command that follows a Work accepts: Ctrl-C detaches, or with this cancels the Work and goes on following it. */
interface FollowOptions {
  cancelOnInterrupt?: boolean
  /** Aborting it ends the following without a word; the result is `stopped`. */
  signal?: AbortSignal
  /** Keep reading across a Host restart or a slow Host for as long as it takes to come back (`work wait`, which only watches); its own `--timeout` is the only bound. */
  patient?: boolean
  /** Told whether the last call failed (true) or was answered (false); for `waitFor`. */
  outage?: (down: boolean) => void
  /** Told of each event as it is read (`approve` and `deny` print one line per event). */
  onEvent?: (event: { seq: number; type: string; stepId?: string }) => void
}

/** What `work wait` accepts: with `any` it returns at the first Work that ended, otherwise when all have; after `timeoutMs` it gives up. */
export interface WaitOptions {
  any: boolean
  timeoutMs?: number
}

/** The Works as they are when the wait returned, and the one whose ending decided it (none on a timeout or Ctrl-C). */
export interface Waited {
  records: WorkRecord[]
  decided?: string
  timedOut: boolean
  /** The Host did not answer for the bound; the Works were not read. */
  unreachable?: string
}

/** A Work's record once it is terminal, or `detached` when the operator left it running in the Host. */
export type Followed = WorkRecord | 'detached' | 'stopped'

interface RemoteLoginView {
  url: string
  port: number
  ssh: string
  expiresAt: number
}

/** The Host as the CLI uses it: one call per table row, and the flows that are more than one call. */
export interface HostClient {
  /** One operation of the table; `timeout` overrides the connection's for this call. */
  call<M extends Method>(method: M, params: Params<M>, options?: { timeout?: number }): Promise<Result<M>>
  /** Start the Work in the Host and follow it until it is terminal. */
  run(workId: string, follow?: FollowOptions): Promise<Followed>
  retry(params: Params<'work.retry'>, follow?: FollowOptions): Promise<Followed>
  /** A decision is a human's: its own connection says so. `recorded` is called as soon as the Host has it, then the Work is followed, `onEvent` told of each event. */
  decide(params: Params<'approval.decide'>, operatorId: string, hooks?: { recorded?: () => void; onEvent?: FollowOptions['onEvent'] }): Promise<Followed>
  /** Wait until nothing runs the Work, as after a cancel was requested. */
  wait(workId: string, follow?: FollowOptions): Promise<Followed>
  /** Wait for every one of `workIds`, or with `any` the first, to end, be held or await approval. */
  waitFor(workIds: string[], options: WaitOptions): Promise<Waited>
  /** The remote sign-in: `show` is given where to reach the viewer once it is up; resolves when it ends. Ctrl-C cancels it. */
  loginRemote(ref: string, show: (view: RemoteLoginView) => void): Promise<{ signedIn: boolean; detail: string }>
}

/** What the call policy needs of a table row. */
export interface Row {
  /** It only reads: a repeat is harmless, and a read-only connection may serve it. */
  read: boolean
  /** Its params declare `commandId`: the Host does it once per id. */
  takesId: boolean
  /** Its Authority is the Operator's: it is called over the operator socket. */
  operator: boolean
}

/** The rows of a table, by method; for its shapes only (no handler runs). */
export function rowsOf(table: Methods): Map<string, Row> {
  return new Map(
    Object.entries(table).map(([name, row]) => [
      name,
      {
        read: row.read === true,
        takesId: 'commandId' in ((row.params as unknown as { shape?: object } | undefined)?.shape ?? {}),
        operator: row.authority === 'operator',
      },
    ]),
  )
}

/** The rows of the code this client runs with. */
export const rows = rowsOf(operations({} as Services))

/** `params` of a write that takes a `commandId`, with one (the caller's, else a fresh one made now so that a repeat reuses it); reads and other writes unchanged. */
export function withCommandId<P extends object>(row: Row | undefined, params: P, prefix = ''): P {
  if (!row || row.read || !row.takesId) return params
  return typeof (params as { commandId?: unknown }).commandId === 'string' ? params : { ...params, commandId: `${prefix}${randomUUID()}` }
}

/** Whether sending `params` again is harmless: a read, or a write with a `commandId` (the Host answers a repeat from its receipt). */
export const repeatable = (row: Row | undefined, params: object): boolean =>
  row?.read === true || typeof (params as { commandId?: unknown }).commandId === 'string'

/** How often `work.events` is asked while following a Work (PROP-0004 C13). */
const POLL_MS = CLOCKS.workPollMs

/** The cap of the backoff between the retries of a patient read. */
const BACKOFF_CAP_MS = CLOCKS.clientBackoffCapMs

export interface Remote {
  /** A connection that has said `host.hello` as `caller`; with `readOnly`, one a Host upgrading to other code still serves its reads on; with `operator`, one on the operator socket (ADR-0016), the only one that serves an `operator` operation. */
  open(caller: Caller, options?: { readOnly?: boolean; operator?: boolean }): Promise<Client>
  /** A bound on one outage of a patient read; none when absent (tests set one, to end a wait against a Host that never comes back). */
  reconnectMs?: number
  /** Replaces `POLL_MS` as the first wait between retries of a patient read; for tests. */
  retryMs?: number
  /** Where the Host's unit stands; asked at each failed try of a follower. Absent, or `unknown`: the follower fails at once. */
  away?(): Promise<Away>
  /** Notes for the operator, such as that a Work was left running. */
  err(text: string): void
}

/** A write: it carries a `commandId` when its row takes one, and after a timeout is sent once more with the same one, so the Host does it once. */
async function mutate(client: Client, method: string, params: object, timeout?: number): Promise<unknown> {
  const given = withCommandId(rows.get(method), params)
  try {
    return await client.call(method, given, timeout)
  } catch (error) {
    if (!isNotAnswering(error) || !repeatable(rows.get(method), given)) throw error
    return client.call(method, given, timeout)
  }
}

export function hostClient(remote: Remote): HostClient {
  let session: Promise<Client> | undefined
  const link = (): Promise<Client> =>
    (session ??= remote.open(caller()).catch((error) => {
      session = undefined
      throw error
    }))
  let reading: Promise<Client> | undefined
  const readOnly = (): Promise<Client> =>
    (reading ??= remote.open(caller(), { readOnly: true }).catch((error) => {
      reading = undefined
      throw error
    }))
  /** A read goes over the session; while the Host waits on attempts to upgrade to other code, over a read-only one. */
  const read = async (method: string, params?: object, timeout?: number): Promise<unknown> => {
    let client: Client
    try {
      client = await link()
    } catch (error) {
      if (!(isRpcError(error) && error.code === UPGRADING)) throw error
      session = undefined
      client = await readOnly()
    }
    try {
      return await client.call(method, params, timeout)
    } catch (error) {
      if (isNotRunning(error) || isNotAnswering(error)) {
        session = undefined
        reading = undefined
      }
      throw error
    }
  }
  /**
   * A read that outlives a Host's swap for new code: a connection it closed is opened again (`open` waits for the next Host), once.
   * With `patient` (`work wait`, which only watches) it outlives a Host's restart and a Host too slow to answer too: while the Host
   * is not running, upgrading or not answering, connections are dropped and the same request is sent again after a backoff
   * (from `retryMs ?? POLL_MS`, doubling up to 10 s), for as long as the outage lasts (`reconnectMs` bounds it in tests; the caller's abort signal, from `work wait --timeout`, ends it). The followers that act
   * (`run`, `retry`, `decide`) still fail at once when the Host is killed.
   * `outage` is told when a call fails and when one answers, so the caller knows whether the Host is unreachable now.
   */
  const reread = async (method: string, params?: object, patient = false, signal?: AbortSignal, outage?: (down: boolean) => void): Promise<unknown> => {
    let since: number | undefined
    let delay = remote.retryMs ?? POLL_MS
    let gone = 0
    let said = false
    for (let tries = 0; ; tries++) {
      try {
        const answer = await read(method, params)
        outage?.(false)
        return answer
      } catch (error) {
        const transient = isNotRunning(error) || (patient && (isNotAnswering(error) || (isRpcError(error) && error.code === UPGRADING)))
        if (!transient) throw error
        outage?.(true)
        since ??= Date.now()
        // A follower that acts waits while the unit is coming; two looks at `gone` in a row, a backoff apart, end it.
        const away = !patient && isNotRunning(error) ? await remote.away?.() : undefined
        if (away === 'coming' || away === 'gone') {
          gone = away === 'gone' ? gone + 1 : 0
          if (gone >= 2) throw new HostGone(error.message, String((params as { workId?: unknown } | undefined)?.workId ?? ''))
          if (away === 'coming' && !said) {
            said = true
            remote.err('system: the Host is away (its unit is starting or restarting); the Work goes on, waiting for it\n')
          }
          session = undefined
          reading = undefined
          await new Promise<void>((done) => setTimeout(done, delay))
          delay = Math.min(delay * 2, Math.max(BACKOFF_CAP_MS, remote.retryMs ?? 0))
          continue
        }
        if (patient ? (remote.reconnectMs !== undefined && Date.now() - since > remote.reconnectMs) || signal?.aborted : tries >= 1) throw error
        session = undefined
        reading = undefined
        if (patient) {
          await new Promise<void>((done) => {
            const timer = setTimeout(done, delay)
            signal?.addEventListener(
              'abort',
              () => {
                clearTimeout(timer)
                done()
              },
              { once: true },
            )
          })
          if (signal?.aborted) throw error
          delay = Math.min(delay * 2, Math.max(BACKOFF_CAP_MS, remote.retryMs ?? 0))
        }
      }
    }
  }
  /** A call of the table: a read goes over the session or the read-only one, a write over the session only. */
  const call = async (method: string, params?: object, options?: { timeout?: number }): Promise<unknown> => {
    if (rows.get(method)?.operator) return onOperatorSocket(method, params ?? {}, options?.timeout)
    return rows.get(method)?.read ? read(method, params, options?.timeout) : mutate(await link(), method, params ?? {}, options?.timeout)
  }
  /** An operation of the Operator's Authority: its own connection to the operator socket, as the caller the CLI computes (a human at a terminal, else an agent, which the Host refuses). */
  const onOperatorSocket = async (method: string, params: object, timeout?: number, who: Caller = caller()): Promise<unknown> => {
    const client = await remote.open(who, { operator: true })
    try {
      return await mutate(client, method, params, timeout)
    } finally {
      client.close()
    }
  }

  /** Poll `work.events` until the Work is terminal. Ctrl-C detaches, or cancels first with `cancelOnInterrupt`. */
  async function follow(workId: string, options: FollowOptions = {}): Promise<Followed> {
    let after = -1
    let cancelling: Promise<unknown> | undefined
    let interrupt!: () => void
    const interrupted = new Promise<'interrupted'>((resolve) => {
      interrupt = () => resolve('interrupted')
    })
    // `signal` ends the following quietly: the caller has what it came for.
    const stopped = new Promise<'stopped'>((resolve) => {
      if (options.signal?.aborted) resolve('stopped')
      else options.signal?.addEventListener('abort', () => resolve('stopped'), { once: true })
    })
    const onInterrupt = () => {
      if (options.cancelOnInterrupt && !cancelling) {
        cancelling = call('work.cancel', { workId, reason: 'cancelled by the operator: interrupted' })
        // A failure is raised when the Work has ended, below.
        cancelling.catch(() => {})
        return
      }
      interrupt()
    }
    process.on('SIGINT', onInterrupt)
    const detach = (): Followed => {
      remote.err(`detached; ${workId} goes on in the Host\n`)
      return 'detached'
    }
    try {
      for (;;) {
        const polled = await Promise.race([
          reread('work.events', { workId, after }, options.patient, options.signal, options.outage) as Promise<{
            events: { seq: number; type: string; stepId?: string }[]
            status: WorkState['status']
          }>,
          interrupted,
          stopped,
        ])
        if (polled === 'stopped') return 'stopped'
        if (polled === 'interrupted') return detach()
        for (const event of polled.events) options.onEvent?.(event)
        after = polled.events.at(-1)?.seq ?? after
        if (TERMINAL.has(polled.status)) {
          await cancelling
          return (await reread('work.show', { workId }, options.patient, options.signal, options.outage)) as Followed
        }
        const slept = await Promise.race([new Promise<'slept'>((done) => setTimeout(() => done('slept'), POLL_MS)), interrupted, stopped])
        if (slept === 'stopped') return 'stopped'
        if (slept === 'interrupted') return detach()
      }
    } finally {
      process.off('SIGINT', onInterrupt)
    }
  }

  return {
    call: call as HostClient['call'],
    async run(workId, options) {
      await call('work.run', { workId })
      return follow(workId, options)
    },
    async retry(params, options) {
      await call('work.retry', params)
      return follow(params.workId, options)
    },
    async decide(params, operator, hooks) {
      // A decision is a human's: its own connection, on the operator socket, says so, whoever the other calls are.
      await onOperatorSocket('approval.decide', params, undefined, { type: 'human', operatorId: operator, channel: { type: 'terminal' } })
      hooks?.recorded?.()
      return follow(params.workId, { onEvent: hooks?.onEvent })
    },
    wait: (workId, options) => follow(workId, options),
    async waitFor(workIds, { any, timeoutMs }: WaitOptions): Promise<Waited> {
      const stop = new AbortController()
      let timedOut = false
      let down = false
      let decided: string | undefined
      const outage = (now: boolean) => {
        down = now
      }
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              timedOut = true
              stop.abort()
            }, timeoutMs)
      // Each Work is followed as `work run` follows one; a Work that ended (held and awaiting approval included) decides.
      const ended = workIds.map(async (workId) => {
        const followed = await follow(workId, { signal: stop.signal, patient: true, outage })
        if (typeof followed === 'object' && !(any && decided)) decided = workId
      })
      const unreachable = (error: unknown): string => {
        if (isNotAnswering(error) || isNotRunning(error) || (isRpcError(error) && error.code === UPGRADING)) return error.message
        throw error
      }
      let gone: string | undefined
      try {
        await (any ? Promise.race(ended) : Promise.all(ended))
      } catch (error) {
        gone = unreachable(error)
      } finally {
        clearTimeout(timer)
        stop.abort()
        for (const one of ended) one.catch(() => {})
      }
      // The timeout fired while a call was failing: the Host was unreachable, not merely slow to finish.
      if (gone === undefined && timedOut && down) gone = 'the Host did not answer before the timeout'
      if (gone !== undefined) return { records: [], timedOut: false, unreachable: gone }
      // The records as they are now, whichever ended: a read, so it works while the Host upgrades.
      try {
        const records = await Promise.all(workIds.map((workId) => reread('work.show', { workId }, true, undefined, outage) as Promise<WorkRecord>))
        return { records, decided: timedOut ? undefined : decided, timedOut }
      } catch (error) {
        return { records: [], timedOut: false, unreachable: unreachable(error) }
      }
    },
    // A manual sign-in waits for the operator: the call is kept alive by the Host's keepalive, so it needs no time of its own.
    loginRemote: async (ref, show) => {
      show((await call('workers.loginRemote', { ref })) as RemoteLoginView)
      // `workers.loginWait` goes over the operator socket like `workers.loginRemote`, each call on its own connection
      // (`onOperatorSocket` opens one per call), so the Ctrl-C cancel is not queued behind the pending wait.
      // Ctrl-C ends the session in the Host; the wait below then returns its report.
      const onInterrupt = () => {
        void onOperatorSocket('workers.loginWait', { ref, cancel: true }).catch(() => {})
      }
      process.once('SIGINT', onInterrupt)
      try {
        return (await onOperatorSocket('workers.loginWait', { ref })) as { signedIn: boolean; detail: string }
      } finally {
        process.off('SIGINT', onInterrupt)
      }
    },
  }
}

/** The operation table builder of another release's code, for a session that outlives an update (`system mcp`). */
export interface Code {
  operations: (services: Services) => Methods
  tableOf: typeof tableOf
}

/** How long a command keeps trying while the Host is away, in milliseconds: the swap of an upgrade takes a moment. */
export const CONNECT_RETRY = CLOCKS.connectRetryMs

/**
 * Open as `open` does; when the Host refuses this code's version and the code under the install's `current` link is
 * another one (a `system update` came after this process started), say hello again with that code's own client.
 * `system mcp` outlives updates (a session keeps it for days), and this keeps its stdio session alive without a restart:
 * a re-exec could not hand over the SDK's stdio transport, and the Host's wire protocol is what the new code's client
 * speaks. `onCode` is given the new code's operation table builder then, so `system mcp` can list that code's tools.
 */
export async function openCurrent(
  home: string,
  who: Caller,
  { onCode, ...options }: Omit<HelloOptions, 'version' | 'caller'> & { onCode?: (code: Code) => void } = {},
): Promise<Client> {
  const hello = { caller: who, ...options, retry: options.retry ?? CONNECT_RETRY }
  try {
    return await connectHello(socketPath(home), { version: VERSION, ...hello })
  } catch (error) {
    if (!(error instanceof RpcError) || error.code !== REFUSED) throw error
    // Node pins the target of a symlinked import path for the life of the process, so importing through `current`
    // would keep loading the release the link held at the first import. Import the real path, resolved on every call.
    let lib: string
    let current: typeof import('@system/host-protocol')
    try {
      lib = join(realpathSync(codeRoot()), 'packages', 'host-protocol', 'lib')
      current = await import(pathToFileURL(join(lib, 'index.js')).href)
    } catch {
      throw error
    }
    if (current.VERSION === VERSION) throw error
    const client = await current.connectHello(socketPath(home), { version: current.VERSION, ...hello })
    try {
      const { operations } = (await import(pathToFileURL(join(lib, 'operations.js')).href)) as typeof import('@system/host-protocol/operations')
      onCode?.({ operations, tableOf: current.tableOf })
    } catch {
      // The list stays as it is; the session works.
    }
    return client
  }
}
