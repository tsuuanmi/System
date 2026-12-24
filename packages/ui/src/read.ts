/**
 * One read of System: the operations of `@system/api` that the view is made of, asked over the socket of the Host home
 * or of a command that speaks MCP on stdio. Nothing else is asked, and none of these changes anything.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type { Input, OperationName } from '@system/api'
import { request, socketPath } from '@system/api/socket'
import { readNames } from './names.ts'
import { view, type Answer, type View } from './view.ts'

/** The route to the Host for one read. */
export interface Session {
  ask(name: OperationName, params: unknown): Promise<unknown>
  close(): Promise<void>
}

/** The most running Works a read shows one by one. */
const SHOWN = 20
/** A read that takes longer fails. */
const READ_MS = 60_000

/** Over the socket in the Host home. */
export const hostSession = (home: string): Session => ({
  ask: async (name, params) => request(socketPath(home), name, params, READ_MS),
  close: async () => {},
})

/** Close a transport and wait until its process is gone: the library does not wait after it has killed one. */
async function ended(pid: number | null, close: () => Promise<void>) {
  await close()
  while (pid !== null && alive(pid)) await sleep(10)
}

function alive(pid: number): boolean {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

/** Over a command that speaks MCP on stdio, such as `ssh` with a key limited to `system mcp --read-only`. One process. */
export function commandSession([command, ...args]: [string, ...string[]]): Session {
  let opened: { close(): Promise<void> }[] = []
  /** Loaded here, so that the route over the socket needs no MCP library. */
  const connect = async () => {
    const [{ Client }, { StdioClientTransport }] = await Promise.all([import('@modelcontextprotocol/client'), import('@modelcontextprotocol/client/stdio')])
    // The read may have ended while the library was loading.
    if (closed) throw new Error('the read is over')
    // The whole environment: without one the transport passes a few names only, and `ssh` needs its agent.
    const transport = new StdioClientTransport({ command, args, env: process.env as Record<string, string>, stderr: 'inherit' })
    const client = new Client({ name: 'system-ui', version: '0.0.0' })
    // The client closes the transport itself after a failed handshake, and does not wait: every caller gets that one close.
    const close = transport.close.bind(transport)
    let closing: Promise<void> | undefined
    transport.close = () => (closing ??= ended(transport.pid, close))
    opened = [client, transport]
    await client.connect(transport)
    return client
  }
  let connected: ReturnType<typeof connect> | undefined
  let closed = false
  return {
    async ask(name, params) {
      if (closed) throw new Error('the read is over')
      const client = await (connected ??= connect())
      const answer = await client.callTool({ name: name.replaceAll('.', '_'), arguments: params as Record<string, unknown> }, { timeout: READ_MS })
      if (answer.isError) throw new Error(answer.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ').replace(/\s+/g, ' ').trim())
      return answer.structuredContent
    },
    async close() {
      closed = true
      await Promise.allSettled(opened.map((one) => one.close()))
    },
  }
}

async function answers(session: Session, namesFile: string | undefined): Promise<View> {
  const answer = async <N extends OperationName>(name: N, params: Input<N>): Promise<Answer<N>> => {
    try {
      return { result: (await session.ask(name, params)) as never }
    } catch (error) {
      return { failed: (error as Error).message }
    }
  }
  const status = await answer('status', {})
  // Nothing else is asked of a Host that cannot be read.
  if ('failed' in status) throw new Error(status.failed)
  const [host, workers, research, works] = await Promise.all([answer('host.status', {}), answer('worker.list', {}), answer('research.list', {}), answer('work.list', { limit: 200 })])
  const shown = await Promise.all(status.result.running.items.slice(0, SHOWN).map(async ({ id }): Promise<[string, Answer<'work.show'>]> => [id, await answer('work.show', { work: id })]))
  const names = namesFile === undefined ? undefined : await readNames(namesFile)
  return view({ status, host, workers, research, works, shown, ...(names ? { names } : {}) })
}

/**
 * Read once, within `ms`, with the names file when one is given; the route is closed afterwards, also when the read
 * fails.
 */
export async function read(session: Session, ms = READ_MS, namesFile?: string): Promise<View> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([answers(session, namesFile), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`the read took over ${ms / 1000} s`)), ms)))])
  } finally {
    clearTimeout(timer)
    await session.close()
  }
}
