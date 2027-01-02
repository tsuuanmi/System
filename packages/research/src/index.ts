/**
 * The `research` row: provides `ctx.research`, the stored results of `research` Works, the mark of what became of each,
 * the cleaning of raw text, and the directions of research with what the operator says of them (`directions.ts`). What a
 * result says is read off the Work once and kept in the storage domain `system_research`; the Work and its final text stay the evidence. This row starts no Work
 * and publishes nothing; the row `research-flow` (`flow.ts`) asks the Questions of a Topic and has its rounds judged.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { ApiError, operations, type Params, type Result } from '@system/api'
import { hostHome } from '@system/api/socket'
import { recordedPullRequestStates, type Facts } from '@system/work'
import { z } from 'zod'
import { choose, endedAt, type Chosen } from './clean.ts'
import type { Asked } from './directions.ts'
import type {} from './flow.ts'
import { listResearch, researchWork, showResearch, topicResults, type Fields, type Handled, type Store, type TopicResults } from './results.ts'
import { inThread } from './thread.ts'

export type { TopicResults } from './results.ts'
export const name = 'research'
export const inject = ['storageDomain', 'artifacts', 'work']

const days = (value: number) => z.number().min(0).default(value)
const configSchema = z
  .object({
    /** A result that succeeded should be handled within this many days. */
    overdueDays: days(2),
    /** How long raw text is kept, in days; `clean.ts` says what each counts from. */
    keepDays: z
      .object({ websiteLogs: days(7), logs: days(30), reports: days(30) })
      .strict()
      .prefault({}),
    /** Whether `research.clean` may remove anything. The operator says so here. */
    delete: z.boolean().default(false),
  })
  .strict()

const { handled } = operations['research.show'].result.shape
/** The fields are what `reader` wrote, and are not checked against the form of today: another reader reads the text again. */
const kept = z.object({ reader: z.number().int(), fields: z.record(z.string(), z.unknown()) }).strict() as unknown as z.ZodType<{
  reader: number
  fields: Fields
}>
const domainSpec = defineDomain({
  name: 'system_research',
  version: 1,
  tables: {
    results: domainTable<string, { reader: number; fields: Fields }>(kept),
    handled: domainTable<string, Handled>(handled.unwrap()),
  },
})

/** How many Artifacts are removed at a time: nothing can store a text or write a mark meanwhile. */
const PART = 200
/** After this long no further part begins, so that the answer comes before a client stops waiting for it (30 s). */
const PARTS_MS = 15_000

const NO_FLOW = 'the row research-flow is not mounted, so nothing is asked'

export interface ResearchService {
  list(params: Params<'research.list'>): Promise<Result<'research.list'>>
  show(work: string): Promise<Result<'research.show'>>
  topics(): TopicResults
  /** `unmarked`: a result that has a mark keeps it. */
  change(params: Params<'research.change'>, unmarked?: boolean): Promise<Result<'research.change'>>
  clean(params: Params<'research.clean'>): Promise<Result<'research.clean'>>
  /** A call of `directions`, `topic` and `say` whose `signal` ends before its turn comes is not carried out. */
  directions(params: Params<'direction.list'>, signal?: AbortSignal): Promise<Result<'direction.list'>>
  /** Refuses a direction that `direction.list` does not give, or of which that could not be read. */
  requireDirection(project: string, direction: string): Promise<void>
  topic(params: Params<'topic.show'>, signal?: AbortSignal): Promise<Result<'topic.show'>>
  /** `scheduled`: the topics that the Schedules of the Project name. */
  say(params: Params<'research.say'>, scheduled: string[], signal?: AbortSignal): Promise<Result<'research.say'>>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    research: ResearchService
  }
}

/** The choice, counted by rule. */
function counted(chosen: readonly Chosen[], endedAt: (work: string) => string): Result<'research.clean'>['rules'] {
  return [...Map.groupBy(chosen, ({ rule }) => rule)].map(([rule, all]) => {
    const works = [...new Set(all.flatMap((one) => one.works))].sort((a, b) => (endedAt(a) < endedAt(b) ? -1 : 1))
    return {
      rule,
      days: all[0]!.days,
      artifacts: all.length,
      works: works.length,
      bytes: all.reduce((sum, { artifact }) => sum + artifact.bytes, 0),
      oldest: works[0]!,
    }
  })
}

export async function apply(ctx: Context, raw: unknown): Promise<void> {
  const config = configSchema.parse(raw ?? {})
  const { artifacts, work } = ctx
  const domain = await ctx.storageDomain.open(domainSpec)
  const close = () =>
    domain.close().catch((error: unknown) => {
      process.stderr.write(`research: closing the store failed: ${error instanceof Error ? error.message : String(error)}\n`)
    })
  // A dispose requested during the open has already disabled new effects on this fiber.
  if (ctx.fiber.uid === null) return close()
  ctx.effect(() => close, 'system_research domain')
  const results = domain.table('results')
  const marks = domain.table('handled')
  let writing: Promise<unknown> = Promise.resolve()
  /** One at a time: a mark must not change while it decides a removal. */
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const done = writing.then(run)
    writing = done.catch(() => {})
    return done
  }
  function ended(ids: readonly string[]) {
    const { works } = work.facts()
    for (const id of ids) {
      if (researchWork(works, id).view.status === 'running') throw new ApiError('refused', `Work ${id} is still running`)
    }
  }
  const store: Store = {
    fields: (id, reader) => {
      const kept = results.get(id)
      return kept?.reader === reader ? kept.fields : undefined
    },
    keep: (fields, reader) => results.put(fields.work, { reader, fields }),
    handled: (id) => marks.get(id),
    overdueMs: config.overdueDays * 86_400_000,
  }

  /** Refuse a Project of which there is no workspace, no directory in the Host home and no Work. */
  function requireProject(project: string) {
    const { works, projects } = work.facts()
    if (
      projects.some(({ name }) => name === project) ||
      existsSync(join(hostHome(), 'projects', project)) ||
      works.some(({ view }) => view.project === project)
    )
      return
    throw new ApiError('not_found', `project: this Host knows no Project ${project}`)
  }

  const stopping = new AbortController()
  ctx.effect(() => () => stopping.abort(), 'the thread that reads the directions')
  let reading: Promise<unknown> = Promise.resolve()
  /** One thread at a time: each may take much memory, and no two words are written at once. */
  function inOneThread<T>(asked: Asked, signal?: AbortSignal): Promise<T> {
    const done = reading.then(() => {
      if (signal?.aborted) throw new ApiError('refused', 'the call was ended before its turn, so nothing was done')
      return inThread(hostHome(), asked, stopping.signal)
    }) as Promise<T>
    reading = done.catch(() => {})
    return done
  }

  /** Why the Host asks nothing under the Topic now, where it is given the Project. */
  const stands = (project: string, topic: string) => {
    const flow = ctx.get('researchFlow')
    return flow ? flow.stands(project, topic) : NO_FLOW
  }

  ctx.provide('research', {
    async directions(params, signal) {
      if (params.project !== undefined) requireProject(params.project)
      const undone = ctx.get('researchFlow')?.directions() ?? { fault: NO_FLOW }
      return inOneThread({ read: 'directions', params, undone }, signal)
    },
    requireDirection: (project, direction) => inOneThread({ read: 'direction', project, direction }),
    async topic(params, signal) {
      requireProject(params.project)
      return inOneThread({ read: 'topic', params, stands: stands(params.project, params.topic) }, signal)
    },
    async say(params, scheduled, signal) {
      const { project } = params
      requireProject(project)
      const topics = [...(topicResults(work.facts().works).get(project)?.keys() ?? []), ...scheduled]
      return inOneThread({ say: params, named: topics.map((topic) => `${project}/${topic}`) }, signal)
    },
    async list(params) {
      if (params.project !== undefined) requireProject(params.project)
      return listResearch(work.facts().works, artifacts, store, params)
    },
    topics: () => topicResults(work.facts().works),
    show: (id) => showResearch(work.facts().works, artifacts, store, id),
    change: ({ works, handled: to, note }, unmarked = false) =>
      inTurn(async () => {
        const ids = unmarked ? works.filter((id) => marks.get(id) === undefined) : works
        // All are looked at before one is marked.
        ended(ids)
        const at = new Date().toISOString()
        for (const id of ids) await (to === 'no' ? marks.delete(id) : marks.put(id, { at, to, ...(note === undefined ? {} : { note }) }))
        return { changed: ids }
      }),
    async clean({ delete: remove, limit }) {
      if (remove && !config.delete) throw new ApiError('refused', 'this Host may not remove anything: the operator sets delete: true on the row research first')
      const began = Date.now()
      const failed = new Map<string, unknown>()
      const answer = (
        { views, waiting }: { views: Map<string, Facts['works'][number]>; waiting: number },
        all: readonly Chosen[],
        left: number,
      ): Result<'research.clean'> => ({
        allowed: config.delete,
        removed: remove,
        rules: counted(all, (id) => endedAt(views.get(id)!)!),
        waiting,
        ...(left > 0 ? { left } : {}),
        ...(failed.size > 0 ? { failed: { artifacts: failed.size, error: String(failed.values().next().value).replace(/^Error: /, '') } } : {}),
      })
      const pick = () => {
        const { works } = work.facts()
        const views = new Map(works.map((one) => [one.view.id, one]))
        const chosen = choose(works, artifacts.list(), (id) => marks.get(id)?.at, config.keepDays, Date.now())
        // The pull request of each Work, which for a repair can stand only on the Work that opened it.
        const published = new Map(
          [...new Set(chosen.flatMap((one) => one.works))].flatMap((id) => {
            const own = views.get(id)!.view
            const holder = own.publication?.number === undefined ? views.get(own.publication?.owner ?? '')?.view : own
            return holder?.publication?.number === undefined ? [] : [[id, holder] as const]
          }),
        )
        return { views, chosen, published }
      }
      // The git host is asked only about the Works something would be removed of.
      const states = await recordedPullRequestStates([...new Set(pick().published.values())].filter(({ publication }) => publication!.repository !== undefined))
      const free = () => {
        const { views, chosen, published } = pick()
        const waiting = new Set([...published].flatMap(([id, holder]) => (['closed', 'merged'].includes(states.get(holder.id)?.state ?? 'unknown') ? [] : id)))
        return { views, waiting: waiting.size, free: chosen.filter((one) => !one.works.some((id) => waiting.has(id))) }
      }
      if (!remove) {
        const now = free()
        return answer(now, now.free, 0)
      }
      const done: Chosen[] = []
      for (;;) {
        const now = await inTurn(async () => {
          // Chosen again for each part: a mark, a Work or its publication may have changed meanwhile.
          const now = free()
          const open = now.free.filter(({ artifact }) => !failed.has(artifact.id))
          const part = open.slice(0, Math.min(PART, limit - done.length))
          // Also for none: it ends the removals that broke off.
          const result = await artifacts.remove(part.map(({ artifact, rule, days }) => ({ artifact, rule: `${rule}, kept ${days} days` })))
          for (const [id, error] of result.failed) failed.set(id, error)
          const gone = new Set(result.removed)
          done.push(...part.filter(({ artifact }) => gone.has(artifact.id)))
          return { ...now, left: open.length - part.length }
        })
        if (now.left === 0 || done.length >= limit || Date.now() - began >= PARTS_MS) return answer(now, done, now.left)
      }
    },
  } satisfies ResearchService)
}
