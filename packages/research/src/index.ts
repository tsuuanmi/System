/**
 * The `research` row: provides `ctx.research`, the stored results of `research` Works, the mark of what became of each,
 * and the cleaning of raw text. What a result says is read off the Work once and kept in the storage domain
 * `system_research`; the Work and its final text stay the evidence. The row starts no Work and publishes nothing.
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
import { findingsTable, insightsTable, listFindings, listInsights, pendingTable, planned, store as storeEntries } from './findings.ts'
import { listResearch, researchWork, showResearch, topicResults, type Fields, type Handled, type Store, type TopicResults } from './results.ts'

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
    findings: findingsTable,
    insights: insightsTable,
    /** The write of `research.record` that is under way, under one key: the store has no write over several tables. */
    pending: pendingTable,
  },
})

/** How many Artifacts are removed at a time: nothing can store a text or write a mark meanwhile. */
const PART = 200
/** After this long no further part begins, so that the answer comes before a client stops waiting for it (30 s). */
const PARTS_MS = 15_000

export interface ResearchService {
  list(params: Params<'research.list'>): Promise<Result<'research.list'>>
  show(work: string): Promise<Result<'research.show'>>
  topics(): TopicResults
  change(params: Params<'research.change'>): Promise<Result<'research.change'>>
  findings(params: Params<'research.findings'>): Result<'research.findings'>
  insights(params: Params<'research.insights'>): Result<'research.insights'>
  record(params: Params<'research.record'>): Promise<Result<'research.record'>>
  clean(params: Params<'research.clean'>): Promise<Result<'research.clean'>>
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
  const findings = domain.table('findings')
  const insights = domain.table('insights')
  let writing: Promise<unknown> = Promise.resolve()
  /** One at a time: the number of a new entry is read from the tables, and a mark must not change while it decides a removal. */
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const done = writing.then(run)
    writing = done.catch(() => {})
    return done
  }
  const pending = domain.table('pending')
  /** Bring a write that was accepted to its end, also one that a stop or the disk broke off. */
  async function finish() {
    const write = pending.get('record')
    if (!write) return
    await storeEntries(findings, insights, write)
    for (const id of write.handled) await marks.put(id, { at: write.at, to: 'findings' })
    await pending.delete('record')
  }
  /** Before a write of its own: the refusal says that it is the earlier one that failed. */
  const finishEarlier = () =>
    finish().catch((error: unknown) => {
      throw new ApiError(
        'refused',
        `this request was not accepted and changed nothing: an earlier write is unfinished and has to end first; send this one again once the store can write: ${error instanceof Error ? error.message : String(error)}`,
      )
    })
  // The results can still be read; the next write tries again.
  await finish().catch((error: unknown) => {
    process.stderr.write(`research: a write that broke off could not be finished: ${error instanceof Error ? error.message : String(error)}\n`)
  })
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

  /** Refuse a Project of which there is no workspace, no directory in the Host home as `todo.list` takes one, no Work and no entry. */
  function requireProject(project: string) {
    const { works, projects } = work.facts()
    if (
      projects.some(({ name }) => name === project) ||
      existsSync(join(hostHome(), 'projects', project)) ||
      works.some(({ view }) => view.project === project) ||
      [findings, insights].some((table) => [...table.entries()].some(([, kept]) => kept.project === project))
    )
      return
    throw new ApiError('not_found', `project: this Host knows no Project ${project}`)
  }

  ctx.provide('research', {
    async list(params) {
      if (params.project !== undefined) requireProject(params.project)
      return listResearch(work.facts().works, artifacts, store, params)
    },
    topics: () => topicResults(work.facts().works),
    show: (id) => showResearch(work.facts().works, artifacts, store, id),
    change: ({ works: ids, handled: to, note }) =>
      inTurn(async () => {
        // A mark that an earlier write still owes would replace this one later.
        await finishEarlier()
        // All are looked at before one is marked.
        ended(ids)
        const at = new Date().toISOString()
        for (const id of ids) await (to === 'no' ? marks.delete(id) : marks.put(id, { at, to, ...(note === undefined ? {} : { note }) }))
        return { changed: ids }
      }),
    findings(params) {
      requireProject(params.project)
      return listFindings(findings, params)
    },
    insights(params) {
      requireProject(params.project)
      return listInsights(insights, params)
    },
    record: (params) =>
      inTurn(async () => {
        await finishEarlier()
        requireProject(params.project)
        ended(params.entries.handled ?? [])
        const { write, changed } = planned(findings, insights, params, (id) => marks.get(id) !== undefined)
        await pending.put('record', write)
        await finish().catch((error: unknown) => {
          const ids = [...changed.findings, ...changed.insights].join(', ')
          throw new ApiError(
            'internal',
            `the write was accepted (${ids}) and broke off: the next write or start of the Host finishes it, so do not send it again: ${error instanceof Error ? error.message : String(error)}`,
          )
        })
        return changed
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
