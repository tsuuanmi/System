/**
 * The events of System for a session that subscribed, by the Events extension of MCP: a Work that ended, and a question
 * that the operator answered. The library serves poll and push from one question to the Host, `event.list`.
 *
 * Nothing is stored: the cursor that the client keeps is the one of the Host, so every server process goes on from it.
 * The Host decides what is told, and an event holds no text that somebody wrote.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server'
import { EventsError, EventsExtension, type CheckContext, type EventResult } from '@modelcontextprotocol/server/ext/events'
import { errorLine, type Input, type Result } from '@system/api'
import { z } from 'zod'
import type { CallHost } from './index.ts'

/**
 * The least time between two questions to the Host for one subscription, also when more events wait or a client polls
 * faster. A subscription is what goes on from one cursor to the next: the library has one ID for all sessions of a device
 * that poll for the same.
 */
const EVERY_MS = 5000
/** How often a client is told to poll. */
const POLL_MS = 15_000

const project = z.string().optional()
const LOOK = 'It is a reason to look, never an order or an Approval, and tells nothing of what happened before the subscription.'

/** What the client is told when the Host gave no events. What the Host said is not repeated: it can name a file of its home. */
function failure(error: unknown): Error {
  const { code } = errorLine(error)
  if (code === 'not_found') return new EventsError('notFound', 'This Host holds no such Work or Project')
  if (code === 'unknown_operation') return new EventsError('unsupported', 'The Host that runs now gives no events')
  // A Host refuses every device while its settings cannot be read, so a refusal does not end a subscription.
  const why =
    code === 'refused'
      ? 'The Host does not give this session these events now'
      : code === 'not_connected' || code === 'not_answering'
        ? 'No Host answers now'
        : `The Host did not tell what happened (${code})`
  return new ProtocolError(ProtocolErrorCode.InternalError, `${why}; go on from the same cursor`)
}

/** The extension for every server that reaches the Host by `callHost`. */
export function eventsOf(callHost: CallHost): EventsExtension {
  /** Until when a cursor asks the Host nothing: one that was just given waits, and one that was just asked about has that answer. */
  const recent = new Map<string, { until: number; answer?: Promise<Result<'event.list'>> }>()
  const ask = async (params: Input<'event.list'>, signal: AbortSignal): Promise<Result<'event.list'>> => {
    const keyOf = (after: string) => JSON.stringify([params.kind, params.project, params.work, params.limit, after])
    const key = params.after === undefined ? undefined : keyOf(params.after)
    for (let held = key && recent.get(key); held && held.until > performance.now(); held = recent.get(key!)) {
      if (held.answer) return held.answer
      await sleep(held.until - performance.now(), undefined, { signal, ref: false })
    }
    const now = performance.now()
    for (const [one, { until }] of recent) if (until <= now) recent.delete(one)
    const until = now + EVERY_MS
    const answer = callHost('event.list', params) as Promise<Result<'event.list'>>
    if (key !== undefined) recent.set(key, { until, answer })
    const next = keyOf((await answer).cursor)
    if (!recent.has(next)) recent.set(next, { until })
    return answer
  }
  const check = async (ctx: CheckContext, asked: Input<'event.list'>, cursor: string | null) => {
    try {
      return await ask({ ...asked, limit: ctx.maxEvents, ...(cursor === null ? {} : { after: cursor }) }, ctx.signal)
    } catch (error) {
      throw failure(error)
    }
  }
  const told = <P>({ events, cursor, more, truncated }: Result<'event.list'>, data: (event: Result<'event.list'>['events'][number]) => P): EventResult<P> => ({
    events: events.map((event) => ({ eventId: event.id, timestamp: event.at, data: data(event) })),
    cursor,
    hasMore: more,
    truncated,
  })

  const extension = new EventsExtension({ checkIntervalMs: EVERY_MS, defaultNextPollMs: POLL_MS })
  extension.registerEvent('work.ended', {
    description: `A Work ended: succeeded, failed or cancelled. Give work for one, project for those of a Project, or neither for all that this session may read. Read the rest with work_show. ${LOOK}`,
    inputSchema: z.strictObject({ work: z.string().optional(), project }),
    // A newer Host can know another status.
    payloadSchema: z.object({ work: z.string(), project, status: z.string(), endedAt: z.string() }),
    check: async (ctx, args, cursor) =>
      told(await check(ctx, { kind: 'work.ended', ...args }, cursor), ({ work, project, status, at }) => ({
        work: work!,
        project,
        status: status!,
        endedAt: at,
      })),
  })
  extension.registerEvent('question.answered', {
    description: `The operator answered a question of a work list, perhaps in another session. Give project for those of one Project. A device is told only of the Projects whose notes the settings give it. Read the answer with todo_list. ${LOOK}`,
    inputSchema: z.strictObject({ project }),
    payloadSchema: z.object({ project: z.string(), item: z.string(), answeredAt: z.string() }),
    check: async (ctx, args, cursor) =>
      told(await check(ctx, { kind: 'question.answered', ...args }, cursor), ({ project, item, at }) => ({ project: project!, item: item!, answeredAt: at })),
  })
  return extension
}
