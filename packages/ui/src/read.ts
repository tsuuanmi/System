/**
 * One read of System: the operations of `@system/api` that the view is made of, asked over the socket of the Host home
 * or of a command that speaks MCP on stdio. Nothing else is asked, and none of these changes anything.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type { Input, OperationName, Result } from '@system/api'
import { request, socketPath } from '@system/api/socket'
import { ApiError } from '@system/api'
import { readNames } from './names.ts'
import { view, type Answer, type View } from './view.ts'
import { cut } from './text.ts'
import { type Asked, detail, type Work } from './work.ts'

/** The route to the Host for one read. */
export interface Session {
  ask(name: OperationName, params: unknown): Promise<unknown>
  close(): Promise<void>
}

/** The most running Works a read shows one by one. */
const SHOWN = 20
/** The most pages one list is followed for. */
const PAGES = 100
/** The most pages of `work.list` a read follows back to the start of the period: 6,000 Works. */
const BACK = 30
/** The most answers of research that one page of `research.list` gives. */
const RESULTS = 100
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
      const tool = name.replaceAll('.', '_')
      const answer = await client.callTool({ name: tool, arguments: params as Record<string, unknown> }, { timeout: READ_MS }).catch((error: Error) => {
        // What an MCP server answers for a tool it does not have, the whole text.
        throw error.message === `Tool ${tool} not found` ? new ApiError('unknown_operation', error.message) : error
      })
      if (answer.isError) {
        const text = answer.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
        // A server newer than its Host passes on what the Host says of an operation it does not have.
        throw text.startsWith(`unknown_operation: unknown operation ${name}`) ? new ApiError('unknown_operation', text) : new Error(text)
      }
      return answer.structuredContent
    },
    async close() {
      closed = true
      await Promise.allSettled(opened.map((one) => one.close()))
    },
  }
}

const asker =
  (session: Session) =>
  async <N extends OperationName>(name: N, params: Input<N>): Promise<Answer<N>> => {
    try {
      return { result: (await session.ask(name, params)) as never }
    } catch (error) {
      const missing = error instanceof ApiError && error.code === 'unknown_operation'
      return { failed: (error as Error).message, ...(missing ? { missing } : {}) }
    }
  }

/** An `asker` whose operations have failed when they are not in after nine tenths of `ms`, so that the rest of the read still comes. */
function timely(session: Session, ms: number): ReturnType<typeof asker> {
  const answer = asker(session)
  const late = new Promise<{ failed: string }>(
    (resolve) => void setTimeout(resolve, ms * 0.9, { failed: 'it did not answer within the time of a read' }).unref(),
  )
  return (name, params) => Promise.race([answer(name, params), late])
}

/**
 * The first page of `work.list` joined with the further ones, until one ends before `since`. A further page that fails,
 * or is not in within `ms` with those before it, ends them: the Works so far are given, with why.
 */
async function back(
  answer: ReturnType<typeof asker>,
  first: Answer<'work.list'>,
  since: string,
  ms: number,
): Promise<{ works: Answer<'work.list'>; short?: string }> {
  if ('failed' in first) return { works: first }
  const works = [...first.result.works]
  let { next } = first.result
  let last = first.result.works.at(-1)
  let short: string | undefined
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<Answer<'work.list'>>(
    (resolve) => (timer = setTimeout(() => resolve({ failed: `they were not in within ${Math.round(ms) / 1000} s` }), ms)),
  )
  // A page with no Work says nothing of how far back it is, and ends them too.
  for (let page = 1; page < BACK && next !== undefined && last && last.admittedAt >= since; page++) {
    const more = await Promise.race([answer('work.list', { after: next, limit: 200 }), late])
    if ('failed' in more) {
      short = more.failed
      break
    }
    works.push(...more.result.works)
    ;({ next } = more.result)
    last = more.result.works.at(-1)
  }
  clearTimeout(timer)
  return { works: { result: { works, ...(next === undefined ? {} : { next }) } }, ...(short === undefined ? {} : { short }) }
}

/** The whole text of an answer of research with the passages it quotes, or, where it has none, why. */
export function readAnswer(
  session: Session,
  work: string,
  ms = READ_MS,
): Promise<{ text?: string; reason?: string | undefined; failed?: string; missing?: true } & Partial<Pick<Result<'research.show'>, 'citations'>>> {
  const answer = asker(session)
  const reading = async () => {
    const shown = await answer('research.show', { work })
    if ('failed' in shown) return shown
    const { result: artifact, reason, citations } = shown.result
    if (artifact === undefined) return { reason }
    let text = ''
    for (let offset: number | undefined = 0; offset !== undefined; ) {
      const part: Answer<'artifact.read'> = await answer('artifact.read', { artifact, offset })
      if ('failed' in part) return part
      text += part.result.text
      offset = part.result.next
    }
    return { text, reason, citations }
  }
  return within(session, ms, reading())
}

/** Every item of the list of a Project: the pages of `todo.list` joined. A page that fails fails the whole. */
async function whole(answer: ReturnType<typeof asker>, project: string, over: () => boolean): Promise<Answer<'todo.list'>> {
  const items: NonNullable<Extract<Answer<'todo.list'>, { result: unknown }>['result']['items']> = []
  let after: string | undefined
  let doneEarlier = 0
  let foundEarlier = 0
  for (let page = 0; page < PAGES && !over(); page++) {
    const next = await answer('todo.list', { project, limit: 200, after })
    if ('failed' in next || !next.result.items) return next
    items.push(...next.result.items)
    doneEarlier += next.result.doneEarlier ?? 0
    foundEarlier += next.result.foundEarlier ?? 0
    after = next.result.next
    if (after === undefined) return { result: { project, items, doneEarlier, foundEarlier } }
  }
  return { failed: `it has over ${PAGES} pages` }
}

/** The lists of these Projects, asked at once. One that is not in within `ms`, all its pages, is a failed one. */
async function listsOf(answer: ReturnType<typeof asker>, projects: string[], ms: number) {
  let over = false
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<Answer<'todo.list'>>(
    (resolve) =>
      (timer = setTimeout(() => {
        over = true
        resolve({ failed: `it was not in within ${Math.round(ms) / 1000} s` })
      }, ms)),
  )
  try {
    return await Promise.all(
      projects.map(async (project): Promise<[string, Answer<'todo.list'>]> => [project, await Promise.race([whole(answer, project, () => over), late])]),
    )
  } finally {
    clearTimeout(timer)
  }
}

async function answers(session: Session, namesFile: string | undefined, ms: number): Promise<View> {
  const began = performance.now()
  const status = await asker(session)('status', {})
  // Nothing else is asked of a Host that cannot be read.
  if ('failed' in status) throw new Error(status.failed)
  const answer = timely(session, ms - (performance.now() - began))
  /** How long the lists, and the further pages of `work.list`, have from now. */
  const spare = () => Math.max(0, Math.min(ms / 3, ms * 0.9 - (performance.now() - began)))
  // The lists have a third of the read, and end before it does also after a slow `status`.
  const listed = status.result.todo.items.filter((one) => one.list).map((one) => one.project)
  const listing = listsOf(answer, listed, spare())
  const paging = answer('work.list', { limit: 200 }).then((first) => back(answer, first, status.result.ended.since, spare()))
  // Beside the pages, which may take all they have. The change that a running Work repairs has the pull request: it is asked
  // for as soon as that Work is told, and waits for no other answer.
  const shows = new Map<string, Answer<'work.show'> | undefined>()
  const show = async (work: string): Promise<void> => {
    if (shows.has(work)) return
    shows.set(work, undefined)
    const one = await answer('work.show', { work })
    shows.set(work, one)
    if ('result' in one && one.result.repairs) await show(one.result.repairs)
  }
  const showing = Promise.all(status.result.running.items.slice(0, SHOWN).map(({ id }) => show(id))).then(() => [...shows] as [string, Answer<'work.show'>][])
  const [host, workers, research, { works, short }, shown] = await Promise.all([
    answer('host.status', {}),
    answer('worker.list', {}),
    answer('research.list', { limit: RESULTS }),
    paging,
    showing,
  ])
  const lists = await listing
  const names = namesFile === undefined ? undefined : await readNames(namesFile)
  return view({ status, host, workers, research, works, shown, lists, ...(short === undefined ? {} : { worksShort: short }), ...(names ? { names } : {}) })
}

/** What `reading` gives, within `ms`; the route is closed afterwards, also when it fails. */
async function within<T>(session: Session, ms: number, reading: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      reading,
      new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`the read took over ${ms / 1000} s`)), ms))),
    ])
  } finally {
    clearTimeout(timer)
    await session.close()
  }
}

/** Read once, within `ms`, with the names file when one is given. */
export const read = (session: Session, ms = READ_MS, namesFile?: string): Promise<View> => within(session, ms, answers(session, namesFile, ms))

/** What the Task in this Artifact asks for, when its first page has it whole. */
async function askedOf(answer: ReturnType<typeof timely>, artifact: string): Promise<Asked | undefined> {
  const one = await answer('artifact.read', { artifact })
  if ('failed' in one || one.result.more) return undefined
  try {
    const { goal, acceptance } = JSON.parse(one.result.text) as { goal: string; acceptance: { id: string; requirement: string }[] }
    return { goal: cut(goal, 3000), needs: Object.fromEntries(acceptance.map(({ id, requirement }) => [id, cut(requirement, 600)])) }
  } catch {
    return undefined
  }
}

/**
 * `work.show` of each of these Works, within `ms`; one that does not answer in that time is a failed one. A title that is
 * not known yet is looked for in the pages of `work.list` after `next`. `unconfirmed` are the Attempts that the read of the view did not know to be stopped.
 */
export function readWorks(
  session: Session,
  works: { id: string; title?: string | undefined }[],
  next: string | undefined,
  ms = READ_MS,
  unconfirmed?: string[],
): Promise<(Work | { id: string; failed: string; missing?: true })[]> {
  const answer = timely(session, ms)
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
  return within(
    session,
    ms,
    Promise.all([
      untitled(),
      ...works.map(async ({ id }) => {
        const one = await answer('work.show', { work: id })
        return { one, asked: 'result' in one && one.result.workflow.id === 'development' ? await askedOf(answer, one.result.task) : undefined }
      }),
    ]).then(([, ...shown]) =>
      shown.map((read, n) => {
        const { one, asked } = read!
        const { id } = works[n]!
        return 'failed' in one ? { id, ...one } : detail(one.result, titles.get(id), unconfirmed, asked)
      }),
    ),
  )
}
