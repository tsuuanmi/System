/**
 * The ports of the Work Controller: what a row of the Profile implements to contribute a Worker or the Check runner.
 * The controller owns the Work record, its Attempts and what happens next; a port only carries out one Attempt.
 *
 * Shaped after System v1's `WorkerPort` and its check run record (tsuuanmi/system-version-1 at c6276472,
 * packages/work/src/registry.ts and packages/verifiers/src/checks.ts), cut to what one Worker and one Check need.
 */
import type { GitTree } from '@system/git'

/** The one Check of a repository, as the operator approved it in the Host Profile. */
export interface Check {
  name: string
  /** Run with `/bin/sh -c` in a checkout of the exact candidate commit. */
  run: string
  /** A backstop for a Check that hangs, not a budget. */
  timeoutSeconds: number
}

export interface WorkerRequest {
  work: string
  attempt: string
  step: string
  /** The Task's instructions, as the caller wrote them. */
  instructions: string
  /** The pinned commit the change is made on. */
  base: GitTree
  /** The Check the result will have to pass, so the Worker can be told what to run before it finishes. */
  check: Check
  /** Aborted when the Attempt must stop: the Host is stopping. */
  signal: AbortSignal
}

export interface WorkerResult {
  status: 'succeeded' | 'failed' | 'cancelled'
  /**
   * The captured change: one commit on `base` holding the worktree as the Worker left it. Required when `succeeded`.
   * A Worker that changed nothing returns `base` itself here; the controller decides what that means.
   */
  change?: GitTree
  /** Why the Attempt failed or was cancelled, in one line a caller can act on. */
  reason?: string
  /** The Worker's own closing words. */
  summary?: string
  /** What the Worker printed, and the prompt it was given; the controller stores both as Artifacts. */
  log?: string
  prompt?: string
  /** What the Runtime reported the Attempt used. A figure it did not report is left out, never guessed. */
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number; durationMs?: number }
}

/** A Worker never throws for a failed Attempt: it returns `failed` with a reason. */
export interface WorkerPort {
  /** Names the Worker in records, for example `claude-code/1`. */
  ref: string
  runtime: string
  capabilities: readonly string[]
  run(request: WorkerRequest): Promise<WorkerResult>
}

export interface CheckRequest {
  work: string
  attempt: string
  /** The exact commit to check. */
  subject: GitTree
  check: Check
  signal: AbortSignal
}

/** What happened when the Check's command ran. The controller turns it into the Check Verdict. */
export interface CheckResult {
  name: string
  run: string
  /** The commit that was checked out. */
  commit: string
  exitCode: number | null
  signal: string | null
  timedOut: boolean
  durationMs: number
  /** The end of each output stream. */
  stdout: string
  stderr: string
}

/**
 * Runs a Check on an exact commit under enforced containment. It rejects when the command could not be run as required,
 * for example when the containment is not available: that is no Verdict, and the controller fails the Attempt.
 */
export interface CheckPort {
  run(request: CheckRequest): Promise<CheckResult>
}

/** The part of `ctx.work` a contributing row uses. Each call returns the function that takes the port out again. */
export interface Registry {
  registerWorker(worker: WorkerPort): () => void
  registerCheck(runner: CheckPort): () => void
}
