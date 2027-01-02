/**
 * The `research-flow` row: about once a minute it takes each Topic of the Projects that are given to the Host one step on (`rounds.ts`),
 * in a thread of its own, admits the Works that the step asks for, those of a judgement, a report and the first outlines among them, marks the results that were judged and puts what was approved on the work list. Nothing of it is kept here but why each Topic stood still.
 */
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { Context } from '@deepseek-ai/cordis'
import { ApiError } from '@system/api'
import { hostHome } from '@system/api/socket'
import { snapshot } from '@system/git'
import { workIdOf, type Facts } from '@system/work'
import { z } from 'zod'
import type { ResearchService } from './index.ts'
import type { Names } from './private.ts'
import { rowsOf, type Row } from './results.ts'
import type { Host } from './rounds.ts'
import { inThread } from './thread.ts'
import type { Call, Data, Said } from './turn.ts'

export const name = 'research-flow'
export const inject = ['work', 'artifacts']

const configSchema = z
  .object({
    /** From the begin of a turn to the next; one that is still going on is not joined by a second. */
    everySeconds: z.number().min(1).max(86_400).default(60),
    /** So many results of a direction that wait for the operator keep its Topics from opening a round of their own, and a Schedule from asking a Question of these; 0 never does. */
    holdAt: z.number().int().min(0).default(3),
    /** Where a round is judged, a report written and a direction outlined: a repository that the row `work` approves, and what these Works take of it. Without it none of these is done. */
    judge: z
      .object({ repository: z.string().refine(isAbsolute, 'not an absolute path'), ref: z.string().min(1).default('HEAD') })
      .strict()
      .optional(),
  })
  .strict()

/** A turn that takes longer is ended. What it did is on disk, and the next one goes on from there. */
const LIMIT_MS = 10 * 60_000
/** A heap that runs out ends the thread and not the Host. */
const HEAP_MB = 1024
const NO_LIST = 'this Host has no work list'

/** What a look asks of the work lists, which the Host holds. Each throws an `ApiError` where there is none. */
export interface WorkLists {
  /** Adds the item, or finds it there: then its note has this one too. */
  add(item: Parameters<Host['list']>[0]): Promise<void>
  /** Takes off an item that nobody began. One that somebody did stays and has the note, once. */
  takeBack(item: Parameters<Host['takeBack']>[0]): Promise<{ stays: boolean }>
  /** When each of these items was done, by the day or the time, of those that are; one that was only read about is not. `gone` are those that are not there. */
  finished(project: string, items: string[]): Promise<{ done: Record<string, string>; gone: string[] }>
}

/** Why something is left undone of the directions. Without a `direction` it is of the whole Project, and `fault` is of every one that is given. */
export type Undone = { fault: string } | { stands: readonly { project: string; direction?: string; why: string }[] }
export interface FlowService {
  /** Without `lists` nothing that was approved goes on a work list. */
  start(lists?: WorkLists): void
  /** No turn begins after this, and one that goes on is ended; it is done once no admission of it is open. */
  stop(): Promise<void>
  /** What the last turn left undone of the directions, by Project and direction, or that there was no such turn: then it is known of none. */
  directions(): Undone
  /** Why nothing was asked under the Topic at the last turn, or nothing while its round runs. */
  stands(project: string, topic: string): string | undefined
  /** The setting, for who counts beside this row. */
  holdAt: number
  /** Those of these Topics whose direction holds now, each with why, in any Project. Where that cannot be read, each whose outline names a direction, as far as that can. */
  held(project: string, topics: string[], signal: AbortSignal): Promise<{ topic: string; why: string }[]>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    researchFlow: FlowService
  }
}

/** The names that no Task may hold. An Account that is no longer listed is still told by its form (`private.ts`). */
function namesOf(accounts: string[]): Names {
  const machine = hostname()
  let user: string[] = []
  try {
    user = [userInfo().username]
  } catch {
    /* a user without an entry has no name */
  }
  return { machine: [machine, machine.split('.')[0]!].filter((one) => one !== 'localhost'), user, home: homedir(), accounts }
}

/** Whether a Project has the file that can give it to the Host: without one no thread is started. */
function isAsked(home: string): boolean {
  const projects = join(home, 'projects')
  return existsSync(projects) && readdirSync(projects).some((project) => existsSync(join(projects, project, 'research', 'flow.yml')))
}

/** Whether the Topic has an outline, or may have one. */
function isOutlined(home: string, project: string, topic: string): boolean {
  try {
    return lstatSync(join(home, 'projects', project, 'research/topics', `${topic}.yml`), { throwIfNoEntry: false }) !== undefined
  } catch {
    return true
  }
}

export function apply(ctx: Context, raw: unknown): void {
  const { everySeconds, holdAt, judge } = configSchema.parse(raw ?? {})
  const { work, artifacts } = ctx
  let stands = new Map<string, string | undefined>()
  /** Why the last turn did not come to its end. */
  let fault: string | undefined
  let turned = false
  let timer: NodeJS.Timeout | undefined
  let turning: Promise<void> | undefined
  let stopping = new AbortController()
  let lists: WorkLists | undefined
  let reading: Promise<unknown> = Promise.resolve()

  /** Admits the Work of the key, or finds it: also one whose Task was made anew after a stop came before its receipt. */
  async function admitted(order: Parameters<typeof work.submit>[0] & { key: string }): Promise<{ work: string } | { refused: string }> {
    const there = work.show(workIdOf(order.key))
    if (there) return { work: there.id }
    try {
      return { work: (await work.submit(order)).work }
    } catch (error) {
      return { refused: error instanceof ApiError ? error.message : 'it could not be recorded' }
    }
  }
  const textOf = async (artifact: string) => (await artifacts.readText(artifact).catch(() => undefined))?.text

  /** What a turn asks of the Works. The records are looked through once for a turn, and only when it asks. */
  function hostOf(): Pick<Host, Call['name']> {
    let facts: Facts | undefined
    const rows = new Map<string, Row[]>()
    return {
      // As the others a promise: what it throws ends the turn alone, and not the Host.
      async results(project) {
        facts ??= work.facts()
        const found = rows.get(project) ?? rowsOf(facts.works, project)
        rows.set(project, found)
        return found
      },
      async work(id) {
        const view = work.show(id)
        if (!view) return undefined
        // The lanes of a pool begin side by side.
        const starts = view.steps.flatMap(({ attempts }) => attempts.flatMap(({ startedAt }) => startedAt ?? []))
        return { status: view.status, started: starts.sort()[0] ?? null, ...(view.result === undefined ? {} : { result: view.result }) }
      },
      async task(id) {
        const view = work.show(id)
        const read = view && (await artifacts.readText(view.task).catch(() => undefined))
        if (!read) return undefined
        try {
          const { title, goal, context } = JSON.parse(read.text)
          if (typeof title === 'string' && typeof goal === 'string') return { title, goal, ...(typeof context === 'string' ? { context } : {}) }
        } catch {
          /* the Task of a Work from before Tasks had fields is one text */
        }
        return { title: read.text.trim().split(/\r?\n/)[0]!, goal: read.text }
      },
      submit: (order) => admitted({ ...order, workflow: 'research', tier: 'standard' }),
      async place() {
        if (judge === undefined) return { missing: 'the row research-flow has no setting judge, which names the repository where it would be' }
        try {
          return { repository: judge.repository, commit: (await snapshot(judge.repository, judge.ref)).commit }
        } catch {
          return { missing: 'the setting judge of the row research-flow names no commit of a repository that can be read' }
        }
      },
      judge: ({ commit, ...order }) => admitted({ ...order, ref: commit, workflow: 'investigate', tier: 'standard' }),
      text: textOf,
      async reports(id) {
        const steps = work.show(id)?.steps ?? []
        const found = steps.filter((step) => /-\d+\.citations$/.test(step.id))
        const reports = await Promise.all(
          found.map(async ({ id: step, attempts }) => {
            const output = attempts.at(-1)?.output
            const text = output === undefined ? undefined : await textOf(output)
            const writer = steps.find((one) => one.id === step.replace(/citations$/, 'report'))
            return text === undefined ? [] : [{ worker: writer?.attempts.at(-1)?.worker ?? '', text }]
          }),
        )
        return reports.flat()
      },
      async mark({ works, note }) {
        const research = ctx.get('research') as ResearchService | undefined
        if (!research) return { refused: 'the row research is not mounted' }
        try {
          await research.change({ works, handled: 'findings', note }, true)
          return {}
        } catch (error) {
          return { refused: error instanceof ApiError ? error.message : 'the mark could not be written' }
        }
      },
      async list(item) {
        if (!lists) return { refused: NO_LIST }
        try {
          await lists.add(item)
          return {}
        } catch (error) {
          return { refused: error instanceof ApiError ? error.message : 'the item could not be written' }
        }
      },
      async takeBack(item) {
        if (!lists) return { refused: NO_LIST }
        try {
          return await lists.takeBack(item)
        } catch (error) {
          return { refused: error instanceof ApiError ? error.message : 'the item could not be changed' }
        }
      },
      async finished({ project, items }) {
        if (!lists) return { refused: NO_LIST }
        try {
          return await lists.finished(project, items)
        } catch (error) {
          return { refused: error instanceof ApiError ? error.message : 'the list could not be read' }
        }
      },
    }
  }

  async function turn(signal: AbortSignal): Promise<void> {
    const host = hostOf()
    let thread: Worker | undefined
    let answering: Promise<unknown> | undefined
    try {
      const home = hostHome()
      if (!isAsked(home)) {
        stands = new Map()
        fault = undefined
        return
      }
      const workerData: Data = { home, names: namesOf(work.workers().map(({ ref }) => ref)), holdAt }
      const made = new Worker(new URL('./turn.ts', import.meta.url), { workerData, resourceLimits: { maxOldGenerationSizeMb: HEAP_MB } })
      thread = made
      stands = await new Promise<typeof stands>((done, failed) => {
        made.on('error', failed)
        made.on('exit', () => failed(new Error('the thread ended')))
        signal.addEventListener('abort', () => failed(signal.reason), { once: true })
        made.on('message', (said: Said) => {
          if ('stands' in said) return done(said.stands)
          if (signal.aborted) return
          answering = (host[said.name] as (given: unknown) => Promise<unknown>)(said.given).then((answer) => made.postMessage(answer), failed)
        })
      })
      fault = undefined
    } catch (error) {
      if (stopping.signal.aborted) return
      // The message of the error is not told: it can hold words of a file.
      const why = signal.aborted ? 'it took too long' : ((error as NodeJS.ErrnoException).code ?? 'unknown error')
      fault = `the last turn did not come to its end (${why})`
      process.stderr.write(`research-flow: ${fault}\n`)
    } finally {
      await answering
      await thread?.terminate()
      turned = true
    }
  }
  function tick(): void {
    turning ??= turn(AbortSignal.any([stopping.signal, AbortSignal.timeout(LIMIT_MS)])).finally(() => {
      turning = undefined
    })
  }

  const service: FlowService = {
    start(given) {
      if (timer) return
      lists = given
      stopping = new AbortController()
      timer = setInterval(tick, everySeconds * 1000)
      timer.unref()
      tick()
    },
    async stop() {
      stopping.abort()
      clearInterval(timer)
      timer = undefined
      await turning
    },
    directions() {
      if (fault !== undefined) return { fault }
      const found = [...stands].flatMap(([key, why]) => {
        // As `standsKey` makes it, or the Project alone.
        const [, project, direction] = /^([^/]+)(?:\/directions\/(.*))?$/.exec(key) ?? []
        return project === undefined || why === undefined ? [] : [{ project, ...(direction ? { direction } : {}), why }]
      })
      return { stands: found }
    },
    stands(project, topic) {
      if (fault !== undefined) return fault
      const key = `${project}/${topic}`
      if (stands.has(key)) return stands.get(key)
      return stands.get(project) ?? (turned ? 'the Host has not looked at it yet' : 'the Host has not looked at any Topic yet')
    },
    holdAt,
    async held(project, topics, signal) {
      const home = hostHome()
      const outlined = holdAt ? topics.filter((topic) => isOutlined(home, project, topic)) : []
      if (!outlined.length) return []
      // One thread at a time: each may take much memory.
      const done = reading.then(async () => {
        try {
          return (await inThread(home, { read: 'held', project, topics: outlined, holdAt }, signal)) as Awaited<ReturnType<FlowService['held']>>
        } catch (error) {
          const why = error instanceof Error ? error.message : String(error)
          const directed = (await inThread(home, { read: 'directed', project, topics: outlined }, signal).catch(() => outlined)) as string[]
          return directed.map((topic) => ({ topic, why }))
        }
      })
      reading = done
      return done
    },
  }
  ctx.provide('researchFlow', service)
  ctx.effect(() => () => service.stop(), 'the rounds of Topics')
}
