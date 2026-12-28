/**
 * The ports of the Work Controller: what a row of the Profile implements to contribute a Worker or the Check runner.
 * The controller owns the Work record, its Attempts and what happens next; a port only carries out one Attempt.
 */
import type { Quota, Tier, Unavailable, WorkerReport } from '@system/api'
import type { GitTree } from '@system/git'
import type { Needs, Place } from './needs.ts'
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
  /** For a change step: the IDs of the Task's acceptance criteria, one of which each entry of the report names. Absent when it has none. */
  criteria?: string[]
  /** How this step is done, whatever the Task: what the Workflow says of it, then the common instructions and the skills of System that the repository does not have itself. */
  stepInstructions?: string
  /** The Project's Memory pinned at admission: facts about it that stay true. Absent when it has none. */
  memory?: string
  /** The pinned commit the change is made on; for a text step, the commit its Worker reads in a worktree that is thrown away. */
  base?: GitTree
  /**
   * For a repair that goes back, at the same tier, to the login that changed the pull request last: that Attempt and the
   * commit it left. A Worker that still holds the session of that Attempt goes on in it; any other starts from the Task and `record`.
   * With `say` the repair is one of the same Work: that session has the Task already, and is told this line and the reviews alone.
   */
  continues?: { attempt: string; commit: string; say?: string }
  /**
   * For a repair: the Task and reports of the earlier Works on the pull request, and the text of each review of the commit it
   * starts from, empty when there is none that can be given. That of a repair Work is pinned at its admission. A session that is gone on in is given the reviews only.
   */
  record?: { works: string; reviews: string }
  /** A stop of the Host ended an earlier Attempt of this step, which may have run in part. */
  stoppedBefore?: true
  /** For a change step: the commit on `base` with the files of an earlier Attempt of this step that was stopped midway. The Worker starts from it when it can be checked out. */
  kept?: string
  /** The evidence a text step reads besides the Task: what the Host pinned for it. */
  evidence?: string
  /** The Check the result will have to pass, so the Worker can be told what to run before it finishes. */
  check?: Check
  /** A prose step returns text and reads the full texts of the named earlier steps, in order. */
  produces?: 'text' | 'change'
  inputs?: { step: string; text: string }[]
  /** The tier the Work asks for; absent, the Worker uses its standard model. */
  tier?: Tier
  /** Absent for a Work without needs. With `host: false` the Attempt runs on another machine that meets them or not at all. */
  needs?: Needs
  /**
   * Aborted when the Attempt must stop: the Host is stopping. Aborted before `run` or while the command or website is
   * answering, the result is `cancelled`; after a complete answer, `run` may return that answer. Either way it returns
   * within 30 s, and no process of the Attempt is left.
   */
  signal: AbortSignal
}

/** `report`, `usage`, `quota`, `unavailable` and `change` each fit their schema in `@system/api`, whatever the status. */
export interface WorkerResult {
  status: 'succeeded' | 'failed' | 'cancelled'
  /** The validated final result of a change step, including a blocked one. Required when a change step succeeds. */
  report?: WorkerReport
  /**
   * The captured change: one commit on `base` holding the worktree as the Worker left it. Required when a change step succeeds.
   * A Worker that left the files of `base` returns `base` itself here, also when it failed; the controller decides what that means.
   * A failed result without it does not say whether anything was changed.
   */
  change?: GitTree
  /** The full output of a step that produces a text. Required when a text step succeeds; the controller fails a blank one. */
  text?: string
  /** Why the Attempt failed or was cancelled, in one line a Coordinator can act on. */
  reason?: string
  /** The Worker itself could not work: out of quota, signed out, its service overloaded, or the text too long for it. The controller then asks another Worker; after a text too long, one of another provider. */
  unavailable?: Unavailable
  /** With `signed-out`: the provider's own words say that it blocked the Account. The controller then pauses the provider. */
  blocked?: boolean
  /** The Attempt failed because it reached its time limit. The controller then has the change of a change step gone on from, once for the step. */
  timedOut?: boolean
  /** With `failed`, for a Work with needs: nothing was started, because the machines that meet them are full or away. The controller then has the step wait for one, and counts no Attempt. */
  unplaced?: boolean
  /** The Worker's own closing words. */
  summary?: string
  /** What the Worker printed, and the prompt it was given; the controller stores both as Artifacts. */
  log?: string
  prompt?: string
  /** The Quota reading the Runtime reported during the Attempt, whether it succeeded or failed. */
  quota?: Quota
  /** What the Runtime reported the Attempt used. A figure it did not report is left out, never guessed. `cacheReadTokens` is a part of `inputTokens`. */
  usage?: { inputTokens?: number; cacheReadTokens?: number; outputTokens?: number; costUsd?: number; durationMs?: number }
  /**
   * The model the Attempt ran: the name its CLI announced, else the one the Runtime passed to it, which may be an alias.
   * Absent when the CLI announced none and none was passed.
   */
  model?: string
}

/** What the Runtime is told of an Attempt that ended with its Host, as its `WorkerRequest` said it. */
export type EndedAttempt = Pick<WorkerRequest, 'work' | 'step' | 'produces' | 'base'> & {
  /** `run` answered in this Host, and said what it kept: a reason of `settle` then only says what that answer could not. */
  answered?: true
}

/** What an ended Attempt left. A text step leaves nothing. */
export interface Left {
  /** The files its Worker had written, as one commit on `base`; absent when it had changed nothing. */
  change?: GitTree
  /** Why nothing could be kept, in one line. */
  reason?: string
}

/**
 * The cases of `tests/support/worker-contract.ts` hold the following rules, which the types cannot state, for the Claude
 * Code and Codex Workers and the five website Workers, on stand-ins of their commands and websites:
 * - `run` resolves to a result, also when the command or website fails, refuses or is not there. It is then `failed`,
 *   and for a refusal for want of quota `unavailable` is `quota`.
 * - Every `failed` result has a `reason` that is not blank, and every result fits the schemas named on `WorkerResult`.
 * - A successful text step has text; a successful change step has a report and a change on `base`.
 * - A signal aborted before `run`, or while the command or website is answering, gives `cancelled`. After a complete answer,
 *   `run` may return that answer. The cases allow 30 s either way.
 * - No process of the Attempt is alive when `run` answers, after success, failure or cancel. Outside the cases, an Attempt on
 *   another machine that does not answer a cancel is `cancelled` after 25 s, and may still run there.
 * - The Worker has `settle`. It answers `true`, or what the Attempt left, with no process of the Attempt alive, also
 *   for the Attempt of a Host that died, where the Worker starts processes.
 * The citation and engineering Workers of `packages/verification` run under none of these cases, and the cases hold
 * nothing of `secrets`, `quota` or `account`.
 */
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
   * End processes left by an earlier Host, or by an Attempt whose Work was cancelled, after `run` answered; false while one
   * may remain. Once none does, `true` or what the Attempt left: the Worker then also removes its files. That takes a bounded time and never makes the answer false.
   */
  settle?(attempt: string, ended: EndedAttempt): Promise<boolean | Left>
  /** Current login values, read when asked. Never throws; unreadable values are omitted. */
  secrets?(): Promise<readonly string[]>
  capabilities: readonly string[]
  /** Capabilities offered only as a stand-by: a step goes to this Worker when no regular Worker is left for it. */
  standby?: readonly string[]
  /** The percent used, in any window, from which this Account takes no step; absent, that of the `work` row. */
  quotaCeilingPercent?: number
  /** Never throws or rejects: a failed Attempt is a `failed` result with a reason. */
  run(request: WorkerRequest): Promise<WorkerResult>
  /**
   * Whether other machines that may take the Attempts for a repository meet all these needs, and why none takes one now. Asked often, so it
   * answers from what is known. Without it, or without a repository, the Worker runs on the Host's own machine alone.
   */
  place?(needs: readonly string[], repository: string): Place | undefined
  /** Every Attempt runs on another machine, of which nothing says what it offers: no Work with needs goes there. */
  elsewhere?: true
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
  /**
   * Waits for one of the Checks the Host may run at once on its own machine, and gives the function that frees it. A
   * runner with `elsewhere` calls it before it runs a Check there; for any other runner the controller has counted already.
   */
  hostPlace?(signal: AbortSignal): Promise<() => void>
  /** Absent for a Work without needs. With `host: false` the Check runs on another machine that meets them or not at all. */
  needs?: Needs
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
  /** The name of the other machine it ran on; absent for the Host's own. */
  machine?: string
  /** Which other machines were asked before, and why the Check did not end there. */
  returned?: string
  /** The end of each output stream of the command on the other machine, when it ended there without a pass. */
  returnedStdout?: string
  returnedStderr?: string
}

/**
 * Runs a Check on an exact commit under enforced containment. It rejects when the command could not be run as required,
 * for example when the containment is not available: that is no Verdict, and the controller fails the Attempt. For a Work with
 * needs it rejects with `Unplaced` or `Interrupted` (`needs.ts`) when a machine that meets them is waited for.
 */
export interface Checker {
  /** How many Checks it runs at once on other machines, besides those of the Host's own. Absent, none. */
  elsewhere?: number
  /** End processes left by an earlier Host; true only when none remain. `repository` is the one the Work records, for a port that also removes a checkout. */
  settle?(attempt: string, repository?: string): Promise<boolean>
  run(request: CheckRequest): Promise<CheckResult>
  /** As `place` of a Worker, for a Check. */
  place?(needs: readonly string[], repository: string): Place | undefined
}

/** The part of `ctx.work` a contributing row uses. Each call returns the function that takes the port out again. */
export interface Registry {
  registerWorker(worker: Worker): () => void
  registerCheck(runner: Checker): () => void
}
