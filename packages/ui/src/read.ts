/**
 * One read of System: the operations of `@system/api` that the view is made of, asked over the socket of the Host home
 * or of a command that speaks MCP on stdio. Nothing else is asked, and none of these changes anything.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type { Input, OperationName } from '@system/api'
import { request, socketPath } from '@system/api/socket'
import { readNames } from './names.ts'
import { detail, view, type Answer, type View, type Work } from './view.ts'

/** The route to the Host for one read. */
export interface Session {
  ask(name: OperationName, params: unknown): Promise<unknown>
  close(): Promise<void>
}

/** The most running Works a read shows one by one. */
const SHOWN = 20
/** The most pages one list is followed for. */
const PAGES = 100
/** A read that takes longer fails. */
const READ_MS = 60_000

/** Over the socket in the Host home. */
export function hostSession(home: string): Session {
  let closed = false
  return {
    async ask(name, params) {
      if (closed) throw new Error('the read is over')
      return request(socketPath(home), name, params, READ_MS)
    },
    close: async () => void (closed = true),
  }
}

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

const asker = (session: Session) => async <N extends OperationName>(name: N, params: Input<N>): Promise<Answer<N>> => {
  try {
    return { result: (await session.ask(name, params)) as never }
  } catch (error) {
    return { failed: (error as Error).message }
  }
}

/** Every item of the list of a Project: the pages of `todo.list` joined. A page that fails fails the whole. */
async function whole(answer: ReturnType<typeof asker>, project: string, over: () => boolean): Promise<Answer<'todo.list'>> {
  const items: NonNullable<Extract<Answer<'todo.list'>, { result: unknown }>['result']['items']> = []
  let after: string | undefined
  let doneEarlier = 0
  for (let page = 0; page < PAGES && !over(); page++) {
    const next = await answer('todo.list', { project, limit: 200, after })
    if ('failed' in next || !next.result.items) return next
    items.push(...next.result.items)
    doneEarlier += next.result.doneEarlier ?? 0
    after = next.result.next
    if (after === undefined) return { result: { project, items, doneEarlier } }
  }
  return { failed: `it has over ${PAGES} pages` }
}

/** The lists of these Projects, asked at once. One that is not in within `ms`, all its pages, is a failed one. */
async function listsOf(answer: ReturnType<typeof asker>, projects: string[], ms: number) {
  let over = false
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<Answer<'todo.list'>>((resolve) => (timer = setTimeout(() => {
    over = true
    resolve({ failed: `it was not in within ${Math.round(ms) / 1000} s` })
  }, ms)))
  try {
    return await Promise.all(projects.map(async (project): Promise<[string, Answer<'todo.list'>]> => [project, await Promise.race([whole(answer, project, () => over), late])]))
  } finally {
    clearTimeout(timer)
  }
}

async function answers(session: Session, namesFile: string | undefined, ms: number): Promise<View> {
  const began = performance.now()
  const answer = asker(session)
  const status = await answer('status', {})
  // Nothing else is asked of a Host that cannot be read.
  if ('failed' in status) throw new Error(status.failed)
  // The lists have a third of the read, and end before it does also after a slow `status`.
  const listed = status.result.todo.items.filter((one) => one.list).map((one) => one.project)
  const listing = listsOf(answer, listed, Math.max(0, Math.min(ms / 3, ms * 0.9 - (performance.now() - began))))
  const [host, workers, research, works] = await Promise.all([answer('host.status', {}), answer('worker.list', {}), answer('research.list', {}), answer('work.list', { limit: 200 })])
  const shown = await Promise.all(status.result.running.items.slice(0, SHOWN).map(async ({ id }): Promise<[string, Answer<'work.show'>]> => [id, await answer('work.show', { work: id })]))
  const lists = await listing
  const names = namesFile === undefined ? undefined : await readNames(namesFile)
  return view({ status, host, workers, research, works, shown, lists, ...(names ? { names } : {}) })
}

/** What `reading` gives, within `ms`; the route is closed afterwards, also when it fails. */
async function within<T>(session: Session, ms: number, reading: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([reading, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`the read took over ${ms / 1000} s`)), ms)))])
  } finally {
    clearTimeout(timer)
    await session.close()
  }
}

/** Read once, within `ms`, with the names file when one is given. */
export const read = (session: Session, ms = READ_MS, namesFile?: string): Promise<View> => within(session, ms, answers(session, namesFile, ms))

/**
 * `work.show` of each of these Works, within `ms`. A title that is not known yet is looked for in the pages of
 * `work.list` after `next`. `unconfirmed` are the Attempts that the read of the view did not know to be stopped.
 */
export function readWorks(session: Session, works: { id: string; title?: string | undefined }[], next: string | undefined, ms = READ_MS, unconfirmed?: string[]): Promise<(Work | { id: string; failed: string })[]> {
  const answer = asker(session)
  const titles = new Map(works.map(({ id, title }) => [id, title]))
  const untitled = async () => {
    /** Those not found yet: a Work the list names without a title has none, and is not looked for further. */
    const missing = new Set(works.flatMap(({ id, title }) => (title === undefined ? [id] : [])))
    let after = next
    for (let page = 0; page < PAGES && after !== undefined && missing.size > 0; page++) {
      const older = await answer('work.list', { after, limit: 200 })
      if ('failed' in older) return
      for (const { id, title } of older.result.works) if (missing.delete(id)) titles.set(id, title)
      after = older.result.next
    }
  }
  return within(session, ms, Promise.all([untitled(), ...works.map(({ id }) => answer('work.show', { work: id }))]).then(([, ...shown]) => shown.map((one, n) => {
    const { id } = works[n]!
    return 'failed' in one! ? { id, failed: one.failed } : detail(one!.result, titles.get(id), unconfirmed)
  })))
}
