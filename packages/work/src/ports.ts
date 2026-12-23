/**
 * The ports of the Work Controller: what a row of the Profile implements to contribute a Worker or the Check runner.
 * The controller owns the Work record, its Attempts and what happens next; a port only carries out one Attempt.
 */
import type { Quota, Tier, Unavailable, WorkerReport } from '@system/api'
import type { GitTree } from '@system/git'
import type { Task } from './task.ts'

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
  /** Task fields under plain headings, in Workflow declaration order. */
  instructions: string
  /** The same Task by field, for a Worker that is a program. */
  task?: Task
  /** What the Workflow says of this step, whatever the Task: how such a step is done. */
  stepInstructions?: string
  /** The Project's Memory pinned at admission: facts about it that stay true. Absent when it has none. */
  memory?: string
  /** The pinned commit the change is made on; for a text step, the commit its Worker reads in a worktree that is thrown away. */
  base?: GitTree
  /** For a change step: the commit on `base` with the files of an earlier Attempt of this step that was stopped midway. The Worker starts from it when it can be checked out. */
  kept?: string
  /** The evidence a text step reads besides the Task: what the Host pinned for it. */
  evidence?: string
  /** The Check the result will have to pass, so the Worker can be told what to run before it finishes. */
  check?: Check
  /** A prose step returns text and reads the full texts of the named earlier steps, in order. */
  produces?: 'text' | 'change'
  inputs?: { step: string; text: string }[]
  /** Aborted when the Attempt must stop: the Host is stopping. */
  /** The tier the Work asks for; absent, the Worker uses its standard model. */
  tier?: Tier
  signal: AbortSignal
}


export interface WorkerResult {
  status: 'succeeded' | 'failed' | 'cancelled'
  /** The validated final result of a change step, including a blocked one. */
  report?: WorkerReport
  /**
   * The captured change: one commit on `base` holding the worktree as the Worker left it. Required when a change step succeeds.
   * A Worker that changed nothing returns `base` itself here; the controller decides what that means.
   */
  change?: GitTree
  /** The full output of a step that produces a text. */
  text?: string
  /** Why the Attempt failed or was cancelled, in one line a Coordinator can act on. */
  reason?: string
  /** The Worker itself could not work: out of quota, signed out, its service overloaded, or the text too long for it. The controller then asks another Worker; after a text too long, one of another provider. */
  unavailable?: Unavailable
  /** The Worker's own closing words. */
  summary?: string
  /** What the Worker printed, and the prompt it was given; the controller stores both as Artifacts. */
  log?: string
  prompt?: string
  /** What the Runtime reported the Attempt used. A figure it did not report is left out, never guessed. */
  /** The Quota reading the Runtime reported during the Attempt, whether it succeeded or failed. */
  quota?: Quota
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number; durationMs?: number }
  /** The model the Runtime passed to its CLI; absent when it passed none. */
  model?: string
}

/** What the Runtime is told of an Attempt that ended with its Host, as its `WorkerRequest` said it. */
export type EndedAttempt = Pick<WorkerRequest, 'work' | 'step' | 'produces' | 'base'>

/** What an ended Attempt left. A text step leaves nothing. */
export interface Left {
  /** The files its Worker had written, as one commit on `base`; absent when it had changed nothing. */
  change?: GitTree
  /** Why nothing could be kept, in one line. */
  reason?: string
}

/** A Worker never throws for a failed Attempt: it returns `failed` with a reason. */
export interface Worker {
  /** Names the Worker in records, for example `claude-code/1`; the part before the slash is its provider. */
  ref: string
  runtime: string
  /** Identity of the login; defaults to ref. */
  login?: string
  /**
   * The person's Account behind the login, for a Worker whose Account has an email: the one the operator declared, and
   * `ask`, which reads from the provider which email the credential is signed in as. It runs no Attempt and never
   * throws; `{}` when the provider did not say. An email never enters a result, log or reason: those can be published.
   */
  account?: { email?: string; ask?(signal: AbortSignal): Promise<{ email?: string; signedOut?: boolean }> }
  /** Maximum simultaneous Attempts for this login; absent means one. Shared logins use the smallest limit. */
  concurrency?: number
  /**
   * End processes left by an earlier Host; false while one may remain. Once none does, `true` or what the Attempt left:
   * the Worker then also removes its files. That takes a bounded time and never makes the answer false.
   */
  settle?(attempt: string, ended: EndedAttempt): Promise<boolean | Left>
  /** Current login values, read when asked. Never throws; unreadable values are omitted. */
  secrets?(): Promise<readonly string[]>
  capabilities: readonly string[]
  /** Capabilities offered only as a stand-by: a step goes to this Worker when no regular Worker is left for it. */
  standby?: readonly string[]
  run(request: WorkerRequest): Promise<WorkerResult>
  /**
   * Asks the Account how much quota is used, without an Attempt. It never throws: an Account it cannot read gives `{}`.
   * `unavailable` says the Account is signed out or out of quota.
   */
  quota?(signal: AbortSignal): Promise<{ quota?: Quota; unavailable?: Unavailable }>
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
export interface Checker {
  /** End processes left by an earlier Host; true only when none remain. `repository` is the one the Work records, for a port that also removes a checkout. */
  settle?(attempt: string, repository?: string): Promise<boolean>
  run(request: CheckRequest): Promise<CheckResult>
}

/** The part of `ctx.work` a contributing row uses. Each call returns the function that takes the port out again. */
export interface Registry {
  registerWorker(worker: Worker): () => void
  registerCheck(runner: Checker): () => void
}
