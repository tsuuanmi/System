/**
 * The reads of System: the operations of `@system/api` that the view is made of, asked over the socket of the Host
 * home. Nothing else is asked, and none of these changes anything.
 */
import type { Input, OperationName } from '@system/api'
import { request, socketPath } from '@system/api/socket'
import { ApiError, projectName } from '@system/api'
import { readNames } from './names.ts'
import type { Rows } from './runs.ts'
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
/** The most answers of research that one page of `research.list` gives. */
const RESULTS = 100
/** A read that takes longer fails. */
const READ_MS = 60_000
/** So does a short read, which an answer waits for. */
const RUNS_MS = 10_000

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

/** The whole text of an answer of research, or, where it has none, why. */
export function readAnswer(
  session: Session,
  work: string,
  ms = READ_MS,
): Promise<{ text?: string; reason?: string | undefined; failed?: string; missing?: true }> {
  const answer = asker(session)
  const reading = async () => {
    const shown = await answer('research.show', { work })
    if ('failed' in shown) return shown
    const { result: artifact, reason } = shown.result
    if (artifact === undefined) return { reason }
    let text = ''
    for (let offset: number | undefined = 0; offset !== undefined; ) {
      const part: Answer<'artifact.read'> = await answer('artifact.read', { artifact, offset })
      if ('failed' in part) return part
      text += part.result.text
      offset = part.result.next
    }
    return { text, reason }
  }
  return within(session, ms, reading())
}

/** Every item of the list of a Project: the pages of `todo.list` joined. A page that fails fails the whole. */
async function whole(answer: ReturnType<typeof asker>, project: string, over: () => boolean): Promise<Answer<'todo.list'>> {
  const items: Extract<Answer<'todo.list'>, { result: unknown }>['result']['items'] = []
  let after: string | undefined
  let doneEarlier = 0
  for (let page = 0; page < PAGES && !over(); page++) {
    const next = await answer('todo.list', { project, limit: 200, after })
    if ('failed' in next) return next
    items.push(...next.result.items)
    doneEarlier += next.result.doneEarlier
    after = next.result.next
    if (after === undefined) return { result: { project, items, doneEarlier } }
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
  // The lists have a third of the read, and end before it does also after a slow `status`.
  // A Project under a name that the operations do not take can have no item.
  const listed = status.result.todo.items.map(({ project }) => project).filter((project) => projectName.safeParse(project).success)
  const listing = listsOf(answer, listed, Math.max(0, Math.min(ms / 3, ms * 0.9 - (performance.now() - began))))
  const showing = Promise.all(
    status.result.running.items.slice(0, SHOWN).map(async ({ id }): Promise<[string, Answer<'work.show'>]> => [id, await answer('work.show', { work: id })]),
  )
  const [host, workers, research, works, shown] = await Promise.all([
    answer('host.status', {}),
    answer('worker.list', {}),
    answer('research.list', { limit: RESULTS }),
    answer('work.list', { limit: 200 }),
    showing,
  ])
  const lists = await listing
  const names = namesFile === undefined ? undefined : await readNames(namesFile)
  return view({ status, host, workers, research, works, shown, lists, ...(names ? { names } : {}) })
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

/**
 * What runs now, within `ms`, from the rows of `work.list` alone: those of every Work that runs and of each that ran in
 * `last`, the last whole read. It asks no operation that asks the git host, and fails where a page does.
 */
export function readRuns(session: Session, last: View, ms = RUNS_MS): Promise<Rows> {
  const answer = asker(session)
  const reading = async () => {
    const rows: Rows = new Map()
    const missing = new Set(last.running.map(({ id }) => id))
    let after: string | undefined
    for (let page = 0; page < PAGES; page++) {
      const next: Answer<'work.list'> = await answer('work.list', { after, limit: 200 })
      if ('failed' in next) throw new Error(next.failed)
      for (const row of next.result.works) {
        rows.set(row.id, row)
        missing.delete(row.id)
      }
      after = next.result.next
      // The newest come first, also before these Works those that `status` left out, which are the newest that run.
      if (after === undefined || !missing.size) return rows
    }
    throw new Error(`the list of Works has over ${PAGES} pages`)
  }
  return within(session, ms, reading())
}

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
