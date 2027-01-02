/**
 * How a client waits for a Work: as a task of the Tasks extension of MCP, where the request declares it, and else in one
 * call, as long as its `limit` says.
 *
 * A task is stored nowhere. Its ID holds that of the Work, and its state is what the Host says of the Work at each
 * question, so every server process answers for it, whatever was started anew since. It is a wait and not the Work:
 * nothing here can end a Work.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { ProtocolError, ProtocolErrorCode, type CallToolResult, type ServerContext } from '@modelcontextprotocol/server'
import { declaresTasksExtension, TasksExtension, type TaskStore } from '@modelcontextprotocol/server/ext/tasks'
import { errorLine, type Operation, type Result } from '@system/api'
import { ANSWER_LIMIT_MS } from '@system/api/socket'
import type { CallHost } from './index.ts'

/** The limit, in seconds, of a call that only asks how the Work is now: the least that the Host does not refuse. */
const NOW = 0.001
/** The longest, in seconds, that the Host lets one call wait. */
const ROUND = 20
/** How much longer than the wait it asks for a question has: the Host may answer only when that wait ends. */
const MARGIN_MS = 2000
/** The least time from one question of a wait to the next: a Host that stops answers at once, and one that is gone fails at once. */
const PAUSE_MS = 1000
/** How often a wait sends progress. */
const TELL_MS = 5000
/** How often a client is told to ask for a task: a Work runs for minutes. */
const POLL_MS = 15_000
/** The most characters of what a Work waits for that the message of a task repeats. */
const MOST_SAID = 200

/** An answer of the Host as the result of a tool. */
export const resultOf = (answer: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(answer, null, 2) }],
  structuredContent: answer as Record<string, unknown>,
})

/** Whether no Host answered: it may be starting anew, and a read can be sent again. */
const unanswered = (error: unknown) => ['not_connected', 'not_answering'].includes(errorLine(error).code)

const outcome = (callHost: CallHost, params: object, timeoutMs?: number) => callHost('work.wait', params, timeoutMs) as Promise<Result<'work.wait'>>

/** The Work and the time of creation that a task ID holds: `<Work ID>.<milliseconds in base 36>`, so two waits for one Work are two tasks. */
function readId(taskId: string): { work: string; createdAt: string } | undefined {
  const [, work, time] = /^([\w:-]{1,100})\.([0-9a-z]{8})$/.exec(taskId) ?? []
  return work === undefined ? undefined : { work, createdAt: new Date(Number.parseInt(time!, 36)).toISOString() }
}

/** The tasks that wait for a Work, read from the Host at each question. */
function workTasks(callHost: CallHost): TaskStore {
  /** Whether the Host holds the Work of the task. Where no Host answers that is not known, and the task is not refused. */
  const held = async (taskId: string) => (await get(taskId)) !== undefined
  const get: TaskStore['get'] = async (taskId) => {
    const named = readId(taskId)
    if (!named) return undefined
    const { work, createdAt } = named
    const task = (updatedAt: string) => ({
      taskId,
      createdAt,
      // The last event of the Work can be older than the wait for it.
      lastUpdatedAt: updatedAt > createdAt ? updatedAt : createdAt,
      ttlMs: null,
      pollIntervalMs: POLL_MS,
    })
    try {
      const { status, waiting, updatedAt } = (await callHost('work.show', { work })) as Result<'work.show'>
      if (status !== 'running') return { ...task(updatedAt), status: 'completed', result: resultOf(await outcome(callHost, { work, limit: NOW })) }
      const said = waiting === undefined ? '' : `, waiting for ${waiting.length > MOST_SAID ? `${waiting.slice(0, MOST_SAID)}…` : waiting}`
      return { ...task(updatedAt), status: 'working', statusMessage: `Work ${work} runs${said}` }
    } catch (error) {
      const { code } = errorLine(error)
      if (code === 'not_found') return undefined
      if (unanswered(error))
        return { ...task(new Date().toISOString()), status: 'working', statusMessage: `No Host answers now: how Work ${work} is can be told once one does` }
      // What the Host said is not repeated: it can name a file of its home.
      throw new ProtocolError(ProtocolErrorCode.InternalError, `The Host did not tell how the Work is (${code}); ask with work_show`)
    }
  }
  return {
    create: async ({ context }) => {
      const now = Date.now()
      const at = new Date(now).toISOString()
      return { taskId: `${context!.work}.${now.toString(36)}`, status: 'working', createdAt: at, lastUpdatedAt: at, ttlMs: null, pollIntervalMs: POLL_MS }
    },
    get,
    // A task asks for no input, and the end of a wait is the client's alone: the Work goes on.
    update: held,
    cancel: held,
  }
}

/**
 * Waits for a Work that runs until it has ended or `limit` seconds since `began` are over, also over a new start of the Host where this
 * process outlives it: on stdio. The server over HTTP ends with its Host, and the call with it.
 */
async function waitLong(callHost: CallHost, params: { work: string; limit: number }, began: number, { mcpReq }: ServerContext): Promise<Result<'work.wait'>> {
  const { signal, _meta, notify } = mcpReq
  const progressToken = _meta?.progressToken
  const total = params.limit
  const left = () => total * 1000 - (performance.now() - began)
  let message = `Work ${params.work} runs`
  const tell = () => {
    if (progressToken === undefined || signal.aborted) return
    const progress = (performance.now() - began) / 1000
    notify({ method: 'notifications/progress', params: { progressToken, progress, total, message } }).catch(() => {})
  }
  tell()
  const telling = setInterval(tell, TELL_MS)
  try {
    for (;;) {
      const asked = performance.now()
      let answer: Result<'work.wait'> | undefined
      let missing: unknown
      try {
        const limit = Math.max(NOW, Math.min(ROUND, left() / 1000))
        answer = await outcome(callHost, { ...params, limit }, Math.ceil(limit * 1000) + MARGIN_MS)
        message = `Work ${params.work} runs`
      } catch (error) {
        if (!unanswered(error)) throw error
        missing = error
        message = 'No Host answers now; asking again'
      }
      if (answer && answer.status !== 'running') return answer
      if (left() <= 0 || signal.aborted) {
        if (answer) return answer
        throw missing
      }
      const pause = Math.min(PAUSE_MS - (performance.now() - asked), left())
      // A client that is gone ends the pause, and the next answer the wait.
      if (pause > 0) await sleep(pause, undefined, { signal }).catch(() => {})
    }
  } finally {
    clearInterval(telling)
  }
}

/** The extension for a server, and what its tool `work_wait` does, with the `params` of the release that the session has. */
export function waits(callHost: CallHost) {
  const extension = new TasksExtension(workTasks(callHost))
  const wait = async (params: Operation['params'], args: unknown, ctx: ServerContext): Promise<CallToolResult> => {
    const given = params.safeParse(args).data as { work: string; limit: number } | undefined
    const tasks = declaresTasksExtension(ctx)
    // What does not fit is refused by the Host, in its words. Without a limit, a client may end a call that takes long.
    if (!given || !(tasks || (args as { limit?: number }).limit !== undefined)) return resultOf(await callHost('work.wait', args))
    const began = performance.now()
    // A task has no limit. The Host may be busy, so that a wait gives this question the usual time where its limit allows it.
    const now = await outcome(callHost, { ...given, limit: NOW }, tasks ? undefined : Math.min(ANSWER_LIMIT_MS, Math.ceil(given.limit * 1000) + MARGIN_MS))
    if (now.status !== 'running') return resultOf(now)
    if (tasks) return extension.create(ctx, { context: { work: now.id } })
    return resultOf(await waitLong(callHost, given, began, ctx))
  }
  return { extension, wait }
}
