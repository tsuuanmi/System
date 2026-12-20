import { ATTEMPT_ENV } from '@system/work/processes'
/**
 * One Attempt of a Worker, whatever the Runtime: one turn in a worktree or an empty directory,
 * the change captured as one exact commit or the text returned, and the cleanup. Also the process helper, over DSH's
 * subprocess service, and the environment every Worker is started with.
 */
import { mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { addWorktree, captureTree, IDENTITY, pin, removeWorktree } from '@system/git'
import type { WorkerRequest, WorkerResult } from '@system/work'
import { workerReport, type WorkerReport } from '@system/api'
import { z } from 'zod'

/** Claude Code does not support the draft declaration emitted by zod. */
function cliSchema(schema: z.ZodType): string {
  const { $schema, ...result } = z.toJSONSchema(schema)
  return JSON.stringify(result)
}

/** Both CLIs request the same change report that the Work record stores. */
export const FINAL_RESULT_SCHEMA = cliSchema(workerReport)
const textResultSchema = workerReport.pick({ status: true, reason: true }).extend({ text: z.string() })
export const TEXT_FINAL_RESULT_SCHEMA = cliSchema(textResultSchema)

/** The shared prompt: the role, step, Memory, Task and the instructions for its kind of result. */
export function prompt(request: WorkerRequest, worktree: string): string {
  if (request.produces === 'text') return [
    'You are a Worker for System, a work control plane, that writes a text. Complete this one step, then stop.',
    'You change no repository, and nothing you write to disk is kept.',
    ...(request.base ? [`Your working directory is a git checkout of commit ${request.base.commit}; what you change there is thrown away.`] : []),
    '',
    `Step: ${request.step}`,
    ...(request.stepInstructions ? ['', request.stepInstructions.trimEnd()] : []),
    ...(request.memory ? ['', 'Memory of this Project: facts about it that stay true, written by the operator and by coordinators.', '', request.memory.trimEnd()] : []),
    '',
    'Instructions:',
    request.instructions,
    ...(request.inputs ?? []).flatMap((input) => ['', `Text of step ${input.step}:`, input.text]),
    ...(request.evidence ? ['', 'Evidence:', request.evidence.trimEnd()] : []),
    '',
    `Your working directory is ${worktree}.`,
    'Do not read or change anything outside the working directory.',
    'A command you run may write to the system\'s temporary directory: leave `TMPDIR` as it is.',
    'Run each command in the foreground and wait for it, however long it takes while it keeps printing; do not start background jobs or monitors.',
    '',
    'End with the structured result: status "done" when the text is complete, or "blocked" with the reason when you cannot complete it.',
    'Put the whole text in text of the final result, in Markdown, and reason is one line saying what it is.',
  ].join('\n')
  return [
    'You are a Worker for System, a work control plane. Complete this one step, then stop.',
    '',
    `Step: ${request.step}`,
    ...(request.stepInstructions ? ['', request.stepInstructions.trimEnd()] : []),
    ...(request.memory ? ['', 'Memory of this Project: facts about it that stay true, written by the operator and by coordinators.', '', request.memory.trimEnd()] : []),
    '',
    'Instructions:',
    request.instructions,
    '',
    `Your working directory is ${worktree}.`,
    `It is a git checkout of commit ${request.base!.commit}. Make your changes there and leave them in the working tree: System captures the working tree as one commit.`,
    'Committing is not needed, and the sandbox may refuse it. Do not push, stash or open pull requests.',
    '',
    'Do not read or change anything outside the working directory.',
    'A command you run may write to the system\'s temporary directory: leave `TMPDIR` as it is.',
    'Run each command in the foreground and wait for it, however long it takes while it keeps printing; do not start background jobs or monitors.',
    `Run this Check in your working directory before you report: \`${request.check!.run}\`. Fix your change until it passes. If you cannot make it pass, report the affected criteria as unmet or blocked and say what failed. This is a Preflight; System still runs the Check on the exact candidate, and only that run is a Verdict.`,
    '',
    'End with the structured result: status "done" when the change is complete, or "blocked" with the reason when you cannot complete it.',
    'Include criteria: exactly one entry for every acceptance criterion, with its id, status (met, unmet or blocked) and nonempty evidence. Evidence for met names something a reader can open: a test, a file and line, or a command with its output. Name a file by its path in the repository.',
  ].join('\n')
}


const REASON_CHARS = 500
export const clip = (text: string) => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= REASON_CHARS ? one : `${one.slice(0, REASON_CHARS - 1)}…`
}

/** The final result for the step kind, or what is wrong with it. */
export function finalResult(value: unknown, produces?: WorkerRequest['produces']): { status: 'done' | 'blocked'; reason: string; text?: string; criteria?: WorkerReport['criteria'] } | string {
  if (value === undefined) return 'missing structured final result'
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'invalid structured final result: expected an object'
  if (produces !== 'text') {
    const parsed = workerReport.safeParse(value)
    return parsed.success ? parsed.data : `invalid structured final result: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`
  }
  const parsed = textResultSchema.safeParse(value)
  return parsed.success ? parsed.data : 'invalid structured final result: expected {status: done|blocked, reason, text}'
}

/** What a turn is given. */
export interface TurnContext {
  /** The Worker's working directory: a detached checkout for a change or for a text step that names a repository (never captured), an empty directory for any other text. */
  worktree: string
  /** The Attempt's own directory, outside the worktree, for files the Runtime needs and the Worker must not capture. */
  dir: string
  /** Aborted on a cancel and on the time limit; the turn must then stop what it started. */
  signal: AbortSignal
}

/** What the adapter found. A `failure` is the one-line reason the turn failed; without one the turn is taken as done. */
export interface TurnOutcome {
  report?: WorkerReport
  /** The CLI ended normally with a valid final result, including a blocked result. */
  completed?: boolean
  failure?: string
  /** With a failure: the Worker itself could not work (out of quota, signed out), so another Worker may take the step. */
  unavailable?: WorkerResult['unavailable']
  summary?: string
  text?: string
  log?: string
  prompt?: string
  usage?: WorkerResult['usage']
  /** The model passed to the CLI; absent when the CLI chose its own. */
  model?: string
  /** The Quota reading the CLI printed during the turn. */
  quota?: WorkerResult['quota']
}

export interface AttemptOptions {
  request: WorkerRequest
  /** The directory the Attempt directories go in. */
  root: string
  /** A backstop for a turn that hangs, not a budget. Absent, only a cancel stops the turn. */
  timeoutMs?: number
  turn(context: TurnContext): Promise<TurnOutcome>
}

/** The attempt id as one safe path segment: nothing but letters, digits, `.`, `_` and `-`, and never starting with a dot. */
function pathSafe(id: string): string {
  const safe = id.replace(/[^A-Za-z0-9._-]/g, '_')
  return safe.startsWith('.') ? `_${safe}` : safe || '_'
}

function describe(ms: number): string {
  return ms % 60_000 === 0 ? `${ms / 60_000} minutes` : `${ms / 1000} s`
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Runs one Attempt. The order of the result is a cancel (the request's signal), then the time limit, then the turn's own
 * failure, then success. A completed final result keeps its change even when blocked. It never throws: whatever goes
 * wrong is a `failed` result with a reason. A text step returns its text without capture. The working directory and
 * the Attempt directory are removed whatever happens.
 */
export async function runAttempt(o: AttemptOptions): Promise<WorkerResult> {
  const { request, root } = o
  const attemptEnv = { [ATTEMPT_ENV]: request.attempt }
  const text = request.produces === 'text'
  const stopper = new AbortController()
  const forward = () => stopper.abort()
  if (request.signal.aborted) forward()
  request.signal.addEventListener('abort', forward, { once: true })
  let timer: NodeJS.Timeout | undefined
  let timedOut = false
  const dir = join(root, pathSafe(request.attempt))
  const worktree = join(dir, 'work')
  let outcome: TurnOutcome = {}
  const cancelled = (): WorkerResult => ({ ...carry(outcome), status: 'cancelled', reason: 'cancelled; the Worker was stopped' })
  try {
    if (request.signal.aborted) return cancelled()
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      if (text && !request.base) mkdirSync(worktree)
      else await addWorktree(request.base!.repository, worktree, request.base!.commit, attemptEnv)
    } catch (error) {
      return { status: 'failed', reason: `could not prepare the ${text && !request.base ? 'working directory' : 'worktree'}: ${message(error)}` }
    }
    let failure: string | undefined
    if (!stopper.signal.aborted) {
      if (o.timeoutMs !== undefined)
        timer = setTimeout(() => {
          timedOut = true
          forward()
        }, o.timeoutMs)
      try {
        outcome = await o.turn({ worktree, dir, signal: stopper.signal })
        failure = outcome.failure
      } catch (error) {
        failure = `the Worker could not be run: ${message(error)}`
      }
      // The time limit measures the turn, not the capture after it.
      clearTimeout(timer)
    }
    if (request.signal.aborted) return cancelled()
    if (timedOut) return { ...carry(outcome), status: 'failed', reason: `attempt timed out after ${describe(o.timeoutMs!)}` }
    if (failure === undefined && outcome.completed && outcome.report?.criteria.some(c => c.status !== 'met')) failure = 'the Worker is blocked'
    if (failure !== undefined && (text || !outcome.completed)) return { ...carry(outcome), status: 'failed', reason: failure, ...(outcome.unavailable === undefined ? {} : { unavailable: outcome.unavailable }) }
    if (text) return { ...carry(outcome), status: 'succeeded', text: outcome.text }
    try {
      const { repository, commit } = request.base!
      const subject = request.step
      const change = await captureTree(repository, worktree, commit, `system: ${subject} of ${request.work}\n\nWork: ${request.work}\nAttempt: ${request.attempt}`, attemptEnv)
      await pin(repository, change.commit, attemptEnv)
      if (failure !== undefined) return { ...carry(outcome), status: 'failed', reason: failure, ...(change.commit === commit ? {} : { change }) }
      return { ...carry(outcome), status: 'succeeded', change }
    } catch (error) {
      return { ...carry(outcome), status: 'failed', reason: `${failure === undefined ? '' : `${failure}; `}could not capture the change: ${message(error)}` }
    }
  } finally {
    clearTimeout(timer)
    request.signal.removeEventListener('abort', forward)
    if (request.base) await removeWorktree(request.base.repository, worktree, attemptEnv)
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The parts of an outcome every result keeps; a figure the Runtime did not report is left out. */
function carry(outcome: TurnOutcome): Omit<WorkerResult, 'status'> {
  return {
    ...(outcome.report === undefined ? {} : { report: outcome.report }),
    ...(outcome.summary === undefined ? {} : { summary: outcome.summary }),
    ...(outcome.log === undefined ? {} : { log: outcome.log }),
    ...(outcome.prompt === undefined ? {} : { prompt: outcome.prompt }),
    ...(outcome.usage === undefined ? {} : { usage: outcome.usage }),
    ...(outcome.model === undefined ? {} : { model: outcome.model }),
    ...(outcome.quota === undefined ? {} : { quota: outcome.quota }),
  }
}

/** The Host home, which the launcher sets for every row. */
export const hostHome = () => process.env.DSH_HOME ?? join(homedir(), '.system')

const MAX_STDOUT_BYTES = 64 * 1024 * 1024
const MAX_STDERR_BYTES = 64 * 1024
/** Appended to a stdout that was cut at the limit, so a reader never mistakes the tail for the whole. */
const CAPTURE_CUT_MARKER = '[... truncated at 64 MiB capture limit ...]'
const DRAIN_MS = 5_000

export interface SpawnSpec {
  argv: string[]
  cwd: string
  /** Exactly the environment of the child: nothing of this process's own environment is inherited beyond it. */
  env: Record<string, string>
  /** Written to the child's standard input, which is then closed. */
  stdin: string
  signal: AbortSignal
  /** How long the child's process group has between TERM and KILL. */
  graceMs?: number
  /** How long after the child exits its process group has to empty; what is left is terminated. */
  drainMs?: number
}

export interface Spawned {
  /** Settles when the child has exited and its output has been drained; rejects when it could not be started. */
  done: Promise<{ exitCode: number | null; signal: string | null }>
  stdout(): string
  stderr(): string
}

/**
 * A process over the DSH subprocess service, which owns its process group: abort or exit ends the whole group. Output is
 * bounded (64 MiB of stdout, 64 KiB of stderr). After the child exits its group gets a bounded time to empty, and what a
 * leaked process still holds is terminated, never waited for.
 */
export function spawn(subprocess: SubprocessRuntime, spec: SpawnSpec): Spawned {
  // The service passes on the parent environment minus sensitive names, and a key set to undefined removes one.
  const env: NodeJS.ProcessEnv = { ...spec.env }
  for (const key of Object.keys(process.env)) if (!(key in spec.env)) env[key] = undefined
  const handle = subprocess.spawn({
    argv: spec.argv,
    cwd: spec.cwd,
    env,
    signal: spec.signal,
    graceMs: spec.graceMs ?? 5_000,
    stdio: { stdin: { data: spec.stdin }, stdout: { maxBytes: MAX_STDOUT_BYTES }, stderr: { maxBytes: MAX_STDERR_BYTES } },
  })
  return {
    done: handle.done.then(async (outcome) => {
      const drained = await handle.waitForExit(AbortSignal.timeout(spec.drainMs ?? DRAIN_MS)).catch(() => false)
      if (!drained) handle.terminate()
      return { exitCode: outcome.exitCode, signal: outcome.signal }
    }),
    stdout() {
      const read = handle.collected.stdout?.readFrom(0)
      if (!read) return ''
      if (!read.lossy) return read.text
      return `${read.text}${read.text.length > 0 && !read.text.endsWith('\n') ? '\n' : ''}${CAPTURE_CUT_MARKER}\n`
    },
    stderr: () => handle.collected.stderr?.readFrom(0).text ?? '',
  }
}

/** A command that refuses, so git over ssh inside an Attempt fails instead of pushing. */
const GIT_SSH_REFUSAL = `sh -c 'echo "System gives a Worker no push access." >&2; exit 1' --`
/** Names of the Host's environment every Worker keeps. */
const KEEP = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ']

/**
 * The environment of a Worker: nothing of the Host's own but `KEEP`, the commit identity of System, and a
 * `GIT_SSH_COMMAND` that refuses. A precaution against accident, not a guarantee: a Worker that
 * unsets the variable gets past it. `HOME` is the real home in this slice (README, "Known limits").
 */
export function workerEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of KEEP) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  return { ...env, GIT_SSH_COMMAND: GIT_SSH_REFUSAL, ...IDENTITY }
}
