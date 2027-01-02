/** A minimal MCP client for tests: it starts the real server on stdio, as a client does, or asks one over HTTP, and speaks JSON-RPC to it. */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { TestContext } from 'node:test'

export const ENTRY = join(import.meta.dirname, '..', '..', 'bin', 'mcp.ts')

export interface Client {
  /** Every line the server wrote to stdout. */
  lines: string[]
  /** What the server wrote to stderr so far. */
  errors(): string
  /** The result of the `initialize` handshake, or of `server/discover` for a client of 2026-07-28. */
  initialized: any
  /** Send one request and wait for its reply, 60 seconds unless told otherwise. */
  rpc(method: string, params?: unknown, timeoutMs?: number): Promise<{ result?: any; error?: any }>
  /** Call a tool and return its result. */
  call(name: string, args: unknown, timeoutMs?: number): Promise<any>
  /** Close the server, as a client that goes away does. */
  close(): void
  /** Ends the input of the server, which then has to end by itself: `ended` is fulfilled when it did. */
  end(): void
  ended: Promise<void>
}

/** Start the server with `args` against the Host of `home` and open the session as a client of `form` does. `node` has options of Node for its process, `entry` the file that it runs. */
export async function connect(t: TestContext, home: string, args: string[] = [], node: string[] = [], entry = ENTRY, form: Form = '2025'): Promise<Client> {
  const child = spawn(process.execPath, [...node, entry, ...args], { env: { PATH: process.env.PATH, SYSTEM_HOME: home }, stdio: 'pipe' })
  const lines: string[] = []
  const waiting = new Map<number, (message: any) => void>()
  createInterface({ input: child.stdout }).on('line', (line) => {
    lines.push(line)
    try {
      const message = JSON.parse(line)
      waiting.get(message.id)?.(message)
    } catch {}
  })
  let errors = ''
  child.stderr.setEncoding('utf8').on('data', (text) => (errors += text))
  /** Ends the wait for each reply that a server which ended no longer gives. */
  const ended = new Map<number, () => void>()
  const over = new Promise<void>((done) => child.once('close', () => (ended.forEach((end) => end()), done())))
  const close = () => void child.kill()
  t.after(close)
  let next = 0
  const rpc = (method: string, params?: unknown, timeoutMs = 60_000) =>
    new Promise<any>((resolve, reject) => {
      const id = ++next
      const timer = setTimeout(() => reject(new Error(`no reply to ${method}`)), timeoutMs)
      waiting.set(id, (message) => (clearTimeout(timer), ended.delete(id), resolve(message)))
      ended.set(id, () => (clearTimeout(timer), reject(new Error(`the server ended before its reply to ${method}: ${errors}`))))
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params: form === '2025' ? params : stateless(method, params, form).params })}\n`)
    })
  const initialized = (await (form === '2025' ? rpc('initialize', INITIALIZE) : rpc('server/discover'))).result
  if (form === '2025') child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
  return {
    lines,
    errors: () => errors,
    initialized,
    rpc,
    call: async (name, args, timeoutMs) => (await rpc('tools/call', { name, arguments: args }, timeoutMs)).result,
    close,
    end: () => void child.stdin.end(),
    ended: over,
  }
}

/** What a client of the stateless protocol 2026-07-28 adds to each request: the headers, and the envelope in `params`. */
function stateless(method: string, params: unknown, form: Form) {
  const version = '2026-07-28'
  const given = (params ?? {}) as { name?: string; uri?: string; taskId?: string; _meta?: object }
  const named = given.name ?? given.uri ?? given.taskId
  return {
    headers: { 'mcp-protocol-version': version, 'mcp-method': method, ...(named === undefined ? {} : { 'mcp-name': named }) },
    params: {
      ...given,
      _meta: {
        ...given._meta,
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientInfo': INITIALIZE.clientInfo,
        'io.modelcontextprotocol/clientCapabilities': form === 'tasks' ? { extensions: { 'io.modelcontextprotocol/tasks': {} } } : {},
      },
    },
  }
}

/** The form of a request: that of a client of the 2025 handshake, of the stateless protocol 2026-07-28, or of the same with the Tasks extension declared. */
export type Form = '2025' | '2026-07-28' | 'tasks'

/** One message to the address of a server over HTTP, as a client of `form` sends it, and the answer to it. */
export async function post(url: string, token: string | undefined, method: string, params?: unknown, signal?: AbortSignal, form: Form = '2025') {
  const sent = form === '2025' ? { headers: {}, params } : stateless(method, params, form)
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...sent.headers,
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    signal,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: sent.params }),
  })
  const text = await response.text()
  const line =
    text
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice(6) ?? text
  return { status: response.status, text, message: response.ok ? (JSON.parse(line) as { result?: any; error?: any }) : undefined }
}
export const INITIALIZE = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } }
