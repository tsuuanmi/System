/**
 * The local transport of the client contract: JSON-RPC 2.0 over a Unix socket in the Host home, one JSON object per line.
 * It is wiring, not contract: `index.ts` names no transport. A request made for another machine has its name in `machine`,
 * beside `method` and `params`; the Host decides what that machine may ask.
 */
import { lstatSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { inspect } from 'node:util'
import { ApiError, type ErrorCode, type Input, type OperationName, type Result } from './index.ts'

/** A line longer than this is refused on either side; a long Artifact is read in parts. */
const MAX_FRAME = 1024 * 1024
/** How long a client waits for an answer when it names no time. */
export const ANSWER_LIMIT_MS = 30_000
/** How long `close` waits for requests in flight. */
const STOP_GRACE_MS = 2000

const CODES: Record<Exclude<ErrorCode, 'not_connected' | 'not_answering'>, number> = {
  invalid_params: -32602,
  unknown_operation: -32601,
  internal: -32603,
  refused: -32000,
  not_found: -32004,
}
const NAMES = new Map<number, ErrorCode>(Object.entries(CODES).map(([name, code]) => [code, name as ErrorCode]))

/** The Host home: `SYSTEM_HOME`, or `~/.system`. The Host, the CLI and the MCP server all find each other through it. */
export function hostHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.SYSTEM_HOME ? resolve(env.SYSTEM_HOME) : join(homedir(), '.system')
}

/** Where a Host of `home` listens. `sockaddr_un` holds 108 bytes, so a long home is refused instead of truncated. */
export function socketPath(home: string): string {
  const path = join(home, 'host.sock')
  if (Buffer.byteLength(path) > 100) throw new ApiError('refused', `the socket path ${path} is too long for a Unix socket; use a shorter Host home`)
  return path
}

export interface Served {
  /** Stops accepting, aborts request signals, waits briefly for requests in flight, then closes every connection. */
  close(): Promise<void>
}

/**
 * Listen on `path` and answer each request line with `handle`. A socket file already there is removed first: the caller
 * holds the Host lock, so the file is a dead Host's. Only the user of this process can open the new one.
 */
export async function serve(
  path: string,
  handle: (operation: string, params: unknown, signal: AbortSignal, machine?: string) => Promise<unknown>,
): Promise<Served> {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) rmSync(path)
  const sockets = new Set<Socket>()
  const inflight = new Set<Promise<void>>()
  let stopping = false
  const stoppingCalls = new AbortController()

  const answer = async (socket: Socket, line: string, signal: AbortSignal): Promise<void> => {
    let requestId: number | string | null = null
    const reply = (body: object) => void socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, ...body })}\n`)
    let request: { id?: unknown; method?: unknown; params?: unknown; machine?: unknown } | null
    try {
      request = JSON.parse(line) as typeof request
    } catch {
      return reply({ error: { code: -32700, message: 'the request is not JSON' } })
    }
    if ((typeof request?.id !== 'number' && typeof request?.id !== 'string') || typeof request.method !== 'string') {
      return reply({ error: { code: -32600, message: 'a request needs an id and a method' } })
    }
    requestId = request.id
    const { machine } = request
    // Read as no machine, it would have every operation.
    if (machine !== undefined && typeof machine !== 'string') return reply({ error: { code: -32600, message: 'the machine of a request is a text' } })
    try {
      reply({ result: (await handle(request.method, request.params, signal, machine)) ?? null })
    } catch (error) {
      const code = error instanceof ApiError && error.code in CODES ? CODES[error.code as keyof typeof CODES] : CODES.internal
      // `null` and `undefined` have no `message` to read.
      reply({ error: { code, message: error == null ? `the request failed with ${error}` : (error as Error).message } })
    }
  }

  const server = createServer((socket) => {
    sockets.add(socket)
    const disconnected = new AbortController()
    const signal = AbortSignal.any([disconnected.signal, stoppingCalls.signal])
    let buffered = Buffer.alloc(0)
    let refused = false
    /** The rest of what the client sends is read, so that it gets this answer, and is thrown away. */
    const refuse = () => {
      refused = true
      buffered = Buffer.alloc(0)
      socket.end(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: CODES.invalid_params, message: 'the request line is longer than 1 MiB' } })}\n`)
    }
    socket.on('data', (chunk: Buffer) => {
      if (refused) return
      buffered = Buffer.concat([buffered, chunk])
      for (let end = buffered.indexOf(10); end >= 0; end = buffered.indexOf(10)) {
        if (end > MAX_FRAME) return refuse()
        const line = buffered.subarray(0, end).toString('utf8')
        buffered = buffered.subarray(end + 1)
        if (stopping || !line.trim()) continue
        // Whatever `answer` throws is written to stderr, without the request, and ends this connection, so its caller is
        // not left waiting. It never ends the process.
        const work: Promise<void> = answer(socket, line, signal)
          .catch((error: unknown) => {
            socket.destroy()
            process.stderr.write(`api: answering a request failed: ${error instanceof Error ? error.stack : inspect(error, { depth: 0 })}\n`)
          })
          .finally(() => inflight.delete(work))
        inflight.add(work)
      }
      if (buffered.length > MAX_FRAME) refuse()
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      sockets.delete(socket)
      disconnected.abort()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    // `listen` binds a path before it returns, so the socket is made with this umask and nothing else on this thread is.
    // The umask is the whole process's and the file threads of Node share it: no asynchronous making of a file or
    // directory may be under way here, or it could get this umask too.
    const umask = process.umask(0o177)
    try {
      server.listen(path, () => {
        server.off('error', reject)
        resolve()
      })
    } finally {
      process.umask(umask)
    }
  })

  return {
    async close() {
      stopping = true
      stoppingCalls.abort()
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      let timer: NodeJS.Timeout | undefined
      await Promise.race([Promise.allSettled([...inflight]), new Promise((resolve) => (timer = setTimeout(resolve, STOP_GRACE_MS)))])
      clearTimeout(timer)
      for (const socket of sockets) socket.destroy()
      await closed
    },
  }
}

/**
 * Ask the Host listening on `path` for one operation. No Host there is `not_connected`. No reply in time is
 * `not_answering`, and a connection that closes before the reply is `not_connected`: the Host may still have carried the
 * request out, so reopen the Work before sending a write again. For `work.submit` both messages say how to get the Work ID.
 */
export function call<N extends OperationName>(path: string, name: N, params: Input<N>, options: { timeoutMs?: number } = {}): Promise<Result<N>> {
  return request(path, name, params, options.timeoutMs ?? ANSWER_LIMIT_MS) as Promise<Result<N>>
}

/**
 * What a caller does when `work.submit` is answered too late or its connection closes first. No Work ID is named: only the Host derives one. Without a
 * `key` it derives the key from the request and the commit it reads, so the same request is the same Work only when that
 * commit cannot have moved: a full commit ID as `ref`, or no repository and no pull request.
 */
function afterLostSubmit(params: unknown, sentAt: string): string {
  const { key, ref, repository, task } = (params ?? {}) as Partial<Input<'work.submit'>>
  const same = key !== undefined || (task?.reviews === undefined && (repository === undefined || /^[0-9a-f]{40}$/.test(ref ?? '')))
  const find = `ind the ID with work.list, which gives the newest first and takes its next as after: among the Works admitted since ${sentAt} (or earlier, if you had sent this request before), yours has the title you sent, and its Task, named by work.show and read with artifact.read, is the one you sent. If none is there yet, the Host may still be admitting it: look again`
  return same
    ? `it may still have admitted the Work. Send exactly the same request again: the Host answers with its Work ID, and it stays one Work. If that is refused or late too, f${find}`
    : `it may still have admitted the Work. Do not send it again: it has no key and what it names may have moved, which would start a second Work. F${find}`
}

/** `call` for an operation name and parameters that are only known at run time, as a CLI or an MCP tool has them; `machine` names the other machine it is made for. */
export function request(path: string, name: string, params: unknown, timeoutMs = ANSWER_LIMIT_MS, machine?: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const sentAt = new Date().toISOString()
    const socket = connect(path)
    let buffered = ''
    let settled = false
    let connected = false
    const settle = (act: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      act()
    }
    const advice = () => (name === 'work.submit' ? afterLostSubmit(params, sentAt) : 'it may still have carried it out')
    const late = () => new ApiError('not_answering', `the Host did not answer ${name} within ${timeoutMs / 1000} s; ${advice()}`)
    const closed = () => new ApiError('not_connected', `not connected: the Host closed ${path} before it answered ${name}; ${advice()}`)
    const timer = setTimeout(() => settle(() => reject(late())), timeoutMs)
    socket.setEncoding('utf8')
    socket.on('connect', () => {
      connected = true
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: name, params, machine })}\n`)
    })
    socket.on('data', (chunk: string) => {
      buffered += chunk
      const end = buffered.indexOf('\n')
      if (end < 0) {
        if (buffered.length > MAX_FRAME) settle(() => reject(new ApiError('internal', 'the reply line is longer than 1 MiB')))
        return
      }
      settle(() => {
        try {
          const message = JSON.parse(buffered.slice(0, end)) as { result?: unknown; error?: { code: number; message: string } }
          if (message.error) reject(new ApiError(NAMES.get(message.error.code) ?? 'internal', message.error.message))
          else resolve(message.result)
        } catch {
          reject(new ApiError('internal', 'the reply is not JSON'))
        }
      })
    })
    socket.on('error', (error: NodeJS.ErrnoException) => {
      // A Host that closes with the request unread, or before it is written, shows as an error and not as the end.
      if (connected && (error.code === 'ECONNRESET' || error.code === 'EPIPE')) return settle(() => reject(closed()))
      const absent = error.code === 'ENOENT' || error.code === 'ECONNREFUSED' || error.code === 'ECONNRESET'
      settle(() =>
        reject(
          new ApiError(
            absent ? 'not_connected' : 'internal',
            absent
              ? `not connected: no Host is listening on ${path}; a Host that just started can take a minute or longer to listen, so ask again, and otherwise see "When something fails" in docs/operations/setup.md`
              : error.message,
          ),
        ),
      )
    })
    socket.on('close', () => settle(() => reject(closed())))
  })
}
