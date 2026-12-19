/**
 * The `work` row: provides `ctx.work`, the Work Controller with its ledger. It admits a Work, pins what the Work is about,
 * moves it through the steps of its Workflow one move at a time, and answers what a Work is doing. Workers and the Check
 * runner are other rows; they register here and carry out one Attempt when asked.
 *
 * The records live in the storage domain `system_work`. A Work ID is derived from the idempotency key, one key for two
 * different requests is refused, and a restart marks a running Attempt lost.
 */
import { readFileSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { ApiError, type Params, type Quota, type Receipt, type Result, type WorkView } from '@system/api'
import { canonicalJson, hashDomain, type Artifacts } from '@system/artifacts'
import { createBranch, resolve, snapshot, toplevel, type GitTree } from '@system/git'
import { z } from 'zod'
import { rankByHeadroom } from './headroom.ts'
import type { CheckPort, Registry, WorkerPort, WorkerResult } from './ports.ts'
import { checkSchema, fold, nextMove, recordSchema, type Admitted, type Move, type WorkEvent, type WorkRecord, type WorkState } from './record.ts'
import { workflows } from './workflows.ts'
import { taskErrors, taskCriteria, taskInstructions, reportErrors, unmetCriteria, type Task } from './task.ts'

export type { Check, CheckPort, CheckRequest, CheckResult, Registry, WorkerPort, WorkerRequest, WorkerResult } from './ports.ts'

export const name = 'work'
export const inject = ['storageDomain', 'artifacts']

const configSchema = z
  .object({
    /** The repositories this Host may work in, each with its one Check. The operator approves a repository by listing it. */
    workspaces: z
      .array(
        z
          .object({
            path: z.string().refine(isAbsolute, 'a workspace path is absolute'),
            /** The Project's name: the directory of its Memory under `projects/` in the Host home. Without one, the last segment of `path`. */
            name: z
              .string()
              .regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/, 'a Project name is letters, digits, ".", "_" and "-", and does not start with a dot')
              .optional(),
            check: checkSchema.extend({ timeoutSeconds: checkSchema.shape.timeoutSeconds.default(600) }),
          })
          .strict(),
      )
      .default([]),
    /** An Account whose quota is used this far (percent, in any window) takes no step until the window resets. */
    quotaCeilingPercent: z.number().min(1).max(100).default(80),
  })
  .strict()
export type Config = z.input<typeof configSchema>

export interface WorkService extends Registry {
  /** Admit a Work, or find the one this request already admitted. */
  submit(params: Params<'work.submit'>): Promise<Receipt>
  show(id: string): WorkView | undefined
  list(): Result<'work.list'>['works']
  /** The registered Workers, in the order they registered, with what routing knows about each. */
  workers(): Result<'worker.list'>['workers']
  counts(): { total: number; running: number }
  /** Stop starting moves, cancel the Attempt that is running, and wait until its outcome is recorded. */
  stop(): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    work: WorkService
  }
}

const domainSpec = defineDomain({ name: 'system_work', version: 1, tables: { work: domainTable<string, WorkRecord>(recordSchema) } })

/** The Work a key admits: the ID is derived, so a request sent again finds its Work without a second index. */
function workIdOf(key: string): string {
  return `w-${hashDomain('system.work/v1', key).slice('sha256:'.length, 'sha256:'.length + 16)}`
}

/** How long what routing learned about a Worker's quota is fresh. */
export const QUOTA_TTL_MS = 10 * 60_000
/** When an Account failed as out of quota and gave no reading with a window at the ceiling: its window is taken as full for this long. */
const QUOTA_FALLBACK_RESET_MS = 5 * 60 * 60_000

/** The most of a Memory that reaches a Worker. */
const MEMORY_BYTES = 16 * 1024

/** A Memory within the bound: a longer text is cut at the last line that fits, and a line says how much was left out. */
function bounded(text: string): string {
  const bytes = Buffer.from(text, 'utf8')
  if (bytes.length <= MEMORY_BYTES) return text
  let end = bytes.subarray(0, MEMORY_BYTES).lastIndexOf(0x0a) + 1
  if (end === 0) {
    // One line longer than the bound: cut it between characters.
    end = MEMORY_BYTES
    while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--
  }
  const kept = bytes.subarray(0, end).toString('utf8')
  return `${kept}${kept.endsWith('\n') ? '' : '\n'}[The Memory is cut here: ${bytes.length - end} bytes were left out.]\n`
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const now = () => new Date().toISOString()

export async function apply(ctx: Context, raw: Config | undefined): Promise<void> {
  const parsed = configSchema.safeParse(raw ?? {})
  if (!parsed.success) throw new Error(`the config of the work row is not valid: ${z.prettifyError(parsed.error)}`)
  const config = parsed.data
  const projectName = (workspace: { path: string; name?: string | undefined }) => workspace.name ?? basename(workspace.path)
  for (const [index, one] of config.workspaces.entries()) {
    const twin = config.workspaces.slice(0, index).find((earlier) => projectName(earlier) === projectName(one))
    if (twin) throw new Error(`the workspaces ${twin.path} and ${one.path} are both the Project ${projectName(one)}; give one of them a name`)
  }
  const artifacts: Artifacts = ctx.artifacts
  const domain = await ctx.storageDomain.open(domainSpec)
  const close = () =>
    domain.close().catch((error: unknown) => {
      process.stderr.write(`work: closing the ledger failed: ${message(error)}\n`)
    })
  // A dispose requested during the open has already disabled new effects on this fiber.
  if (ctx.fiber.uid === null) return close()
  const table = domain.table('work')

  const workers: WorkerPort[] = []
  let checkRunner: CheckPort | undefined
  const stopping = new AbortController()
  let pumping: Promise<void> | undefined
  let requested = false
  let admitting: Promise<unknown> = Promise.resolve()

  const state = (id: string): WorkState | undefined => {
    const record = table.get(id)
    return record && fold(record)
  }
  const append = (id: string, event: Exclude<WorkEvent, Admitted>) => table.update(id, (record) => ({ ...record, events: [...record.events, event] }))
  /** The Works that are not finished, oldest first: the order they take their turn in. */
  const running = (): WorkState[] =>
    [...table.entries()]
      .map(([, record]) => fold(record))
      .filter((work) => work.view.status === 'running')
      .sort((a, b) => (a.view.admittedAt < b.view.admittedAt ? -1 : a.view.admittedAt > b.view.admittedAt ? 1 : a.view.id < b.view.id ? -1 : 1))

  /** What routing last learned of each Worker, by its ref, and when. In memory: a restart asks every Worker afresh. */
  const known = new Map<string, { reading?: Quota; signedOut: boolean; at: number }>()
  const used = new Map<string, number>()
  let turn = 0
  const ceiling = config.quotaCeilingPercent
  const capable = (required: readonly string[]): WorkerPort[] => workers.filter((worker) => required.every((capability) => worker.capabilities.includes(capability)))
  const rank = (list: readonly WorkerPort[]) =>
    rankByHeadroom(
      list.map((worker) => {
        const entry = known.get(worker.ref)
        // A signed-out mark is believed as long as any knowledge: a Worker that cannot be asked is then tried again.
        const signedOut = entry !== undefined && entry.signedOut && Date.now() - entry.at < QUOTA_TTL_MS
        return { ref: worker.ref, signedOut, used: used.get(worker.ref) ?? 0, ...(entry?.reading === undefined ? {} : { reading: entry.reading }) }
      }),
      ceiling,
      Date.now(),
    )
  /** The Workers that can take a step, best first: the most headroom, then blind ones; never one over, signed out, or that already tried. */
  const candidates = (required: readonly string[], tried: readonly string[] = []): WorkerPort[] => {
    const { order } = rank(capable(required))
    return order.filter((ref) => !tried.includes(ref)).map((ref) => workers.find((worker) => worker.ref === ref)!)
  }

  /** An Account out of quota is over, whatever its reading said. */
  const learnOut = (ref: string, reading: Quota | undefined): void => {
    const at = Date.now()
    const own = reading && Object.values(reading.windows).some((window) => window.percentUsed >= ceiling) ? reading : undefined
    const fallback: Quota = { observedAt: new Date(at).toISOString(), windows: { limit: { percentUsed: 100, resetsAt: new Date(at + QUOTA_FALLBACK_RESET_MS).toISOString() } } }
    known.set(ref, { reading: own ?? fallback, signedOut: false, at })
  }
  const learn = (ref: string, found: { quota?: Quota; unavailable?: 'quota' | 'signed-out' }): void => {
    const before = known.get(ref)
    if (found.unavailable === 'quota') return learnOut(ref, found.quota)
    if (found.unavailable === 'signed-out') {
      known.set(ref, { ...(found.quota === undefined ? {} : { reading: found.quota }), signedOut: true, at: Date.now() })
      return
    }
    const reading = found.quota ?? before?.reading
    known.set(ref, { ...(reading === undefined ? {} : { reading }), signedOut: false, at: Date.now() })
  }

  /** Ask each Worker that can say how much quota is used and whose knowledge is stale, all at once. */
  const refresh = async (list: readonly WorkerPort[]): Promise<void> => {
    const now = Date.now()
    const stale = list.filter((worker) => {
      if (!worker.quota) return false
      const entry = known.get(worker.ref)
      if (!entry) return true
      const { state, until } = rank([worker]).states[worker.ref]!
      if (state === 'over' && until !== undefined) return now >= Date.parse(until)
      return now - entry.at >= QUOTA_TTL_MS
    })
    await Promise.all(
      stale.map(async (worker) => {
        let found: Awaited<ReturnType<NonNullable<WorkerPort['quota']>>>
        try {
          found = await worker.quota!(stopping.signal)
        } catch {
          found = {}
        }
        if (!workers.includes(worker) || stopping.signal.aborted) return
        if (found.quota === undefined && found.unavailable === undefined) known.set(worker.ref, { ...known.get(worker.ref), signedOut: known.get(worker.ref)?.signedOut ?? false, at: Date.now() })
        else learn(worker.ref, found)
      }),
    )
  }

  /** Store what an Attempt printed. Text that cannot be stored is not worth losing the Attempt's outcome for. */
  const keep = async (kind: string, text: string | undefined, work: string, attempt: string): Promise<string | undefined> => {
    if (text === undefined) return undefined
    try {
      return (await artifacts.putText({ kind, text, work, attempt })).id
    } catch (error) {
      process.stderr.write(`work: the ${kind} of Attempt ${attempt} could not be stored: ${message(error)}\n`)
      return undefined
    }
  }

  /** What the Worker returned, bound to the repository: a success is exactly one commit on the base, or the base itself. */
  const bind = async (result: WorkerResult, base: GitTree): Promise<WorkerResult> => {
    if (result.status !== 'succeeded') return result
    const change = result.change
    if (!change) return { ...result, status: 'failed', reason: 'the Worker reported success and returned no change' }
    const refuse = (why: string): WorkerResult => ({ ...result, status: 'failed', change: undefined, reason: `the Worker returned a change that is not usable: ${why}` })
    if (change.repository !== base.repository) return refuse(`it is in ${change.repository}`)
    const tree = await resolve(base.repository, change.commit, 'tree')
    if (tree === undefined || tree !== change.tree) return refuse(`commit ${change.commit} with tree ${change.tree} is not in the repository`)
    if (change.commit === base.commit) return result
    const parents = [await resolve(base.repository, `${change.commit}^1`), await resolve(base.repository, `${change.commit}^2`)]
    if (parents[0] !== base.commit || parents[1] !== undefined) return refuse(`commit ${change.commit} is not one commit on the base ${base.commit}`)
    return { ...result, change: { repository: base.repository, commit: change.commit, tree, parent: base.commit } }
  }

  const runWorker = async (work: WorkState, move: Extract<Move, { kind: 'worker' }>, worker: WorkerPort): Promise<void> => {
    const { id } = work.view
    const task = await artifacts.readText(work.admitted.task)
    if (!task) throw new Error(`the Task ${work.admitted.task} is missing from the Artifact store`)
    if (!work.admitted.workflow.task) throw new Error('the pinned Workflow declares no Task')
    const structured = JSON.parse(task.text) as Task
    const criteria = taskCriteria(structured, work.admitted.workflow.task)
    const memory = work.admitted.memory === undefined ? undefined : await artifacts.readText(work.admitted.memory)
    if (work.admitted.memory !== undefined && !memory) throw new Error(`the Memory ${work.admitted.memory} is missing from the Artifact store`)
    await append(id, { type: 'dispatched', at: now(), step: move.step, attempt: move.attempt, worker: worker.ref })
    let result: WorkerResult
    let output: string | undefined
    try {
      const inputs = move.produces !== 'text' ? undefined : await Promise.all((move.inputs ?? []).map(async ({ step, output }) => {
        const artifact = await artifacts.readText(output)
        if (!artifact) throw new Error(`the output ${output} of step ${step} is missing from the Artifact store`)
        return { step, text: artifact.text }
      }))
      result = await worker.run({
        work: id,
        attempt: move.attempt,
        step: move.step,
        instructions: taskInstructions(structured, work.admitted.workflow.task),
        ...(memory === undefined ? {} : { memory: memory.text }),
        ...(move.instructions === undefined ? {} : { stepInstructions: move.instructions }),
        ...(move.produces === 'text' ? { produces: 'text' as const, inputs } : { base: work.admitted.base, check: work.admitted.check }),
        ...(move.tier === undefined ? {} : { tier: move.tier }),
        signal: stopping.signal,
      })
      if (move.produces === 'text') {
        if (result.status === 'succeeded') {
          if (result.text === undefined || result.text.trim() === '') result = { ...result, status: 'failed', reason: 'the Worker finished without writing anything' }
          else if (Buffer.byteLength(result.text, 'utf8') > 256 * 1024) result = { ...result, status: 'failed', reason: 'the Worker text exceeds the limit of 256 KiB' }
          else output = (await artifacts.putText({ kind: 'worker-output', text: result.text, work: id, attempt: move.attempt })).id
        }
      } else {
        if (result.status === 'succeeded' || result.report !== undefined) {
          const errors = reportErrors(result.report?.criteria, criteria)
          const unmet = errors.length || result.report === undefined ? [] : unmetCriteria(result.report.criteria)
          if (errors.length) result = { ...result, report: undefined, status: 'failed', change: undefined, reason: `invalid structured final result: ${errors.join('; ')}` }
          else if (unmet.length) {
            const reason = result.report?.status === 'blocked' ? result.reason || `the Worker is blocked: ${result.report.reason}` : 'the Worker is blocked'
            result = { ...result, status: 'failed', change: undefined, reason: `${reason}; criteria not met: ${unmet.join(', ')}` }
          }
        }
        result = await bind(result, work.admitted.base!)
      }
    } catch (error) {
      result = { status: 'failed', reason: `the Worker could not be run: ${message(error)}` }
    }
    used.set(worker.ref, ++turn)
    const away = result.status === 'failed' ? result.unavailable : undefined
    if (result.status !== 'cancelled' || result.quota !== undefined) learn(worker.ref, { ...(result.quota === undefined ? {} : { quota: result.quota }), ...(away === undefined ? {} : { unavailable: away }) })
    const log = await keep('worker-log', result.log, id, move.attempt)
    const prompt = await keep('worker-prompt', result.prompt, id, move.attempt)
    await append(id, {
      type: 'observed',
      at: now(),
      step: move.step,
      attempt: move.attempt,
      status: result.status,
      ...(move.produces === 'text' || result.change === undefined ? {} : { change: result.change }),
      ...(output === undefined ? {} : { output }),
      ...(result.reason === undefined ? {} : { reason: result.reason }),
      ...(away === undefined ? {} : { unavailable: away }),
      ...(result.report === undefined ? {} : { report: result.report }),
      ...(result.summary === undefined ? {} : { summary: result.summary }),
      ...(log === undefined ? {} : { log }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(result.usage === undefined ? {} : { usage: result.usage }),
    })
  }

  const runCheck = async (work: WorkState, move: Extract<Move, { kind: 'check' }>, runner: CheckPort): Promise<void> => {
    const { id } = work.view
    const check = work.admitted.check!
    await append(id, { type: 'dispatched', at: now(), step: move.step, attempt: move.attempt })
    const failed = (reason: string) => append(id, { type: 'observed', at: now(), step: move.step, attempt: move.attempt, status: stopping.signal.aborted ? 'cancelled' : 'failed', reason })
    let result
    try {
      result = await runner.run({ work: id, attempt: move.attempt, subject: move.subject, check, signal: stopping.signal })
    } catch (error) {
      await failed(`the Check could not be run: ${message(error)}`)
      return
    }
    // A result for another commit says nothing about this candidate.
    if (result.commit !== move.subject.commit) {
      await failed(`the Check ran on ${result.commit}, not on the candidate ${move.subject.commit}`)
      return
    }
    const stdout = await keep('check-stdout', result.stdout, id, move.attempt)
    const stderr = await keep('check-stderr', result.stderr, id, move.attempt)
    await append(id, {
      type: 'verified',
      at: now(),
      step: move.step,
      attempt: move.attempt,
      verdict: result.exitCode === 0 && !result.timedOut ? 'pass' : 'fail',
      subject: result.commit,
      name: check.name,
      run: check.run,
      exitCode: result.exitCode,
      signal: result.signal,
      timedOut: result.timedOut,
      durationMs: Math.max(0, Math.round(result.durationMs)),
      ...(stdout === undefined ? {} : { stdout }),
      ...(stderr === undefined ? {} : { stderr }),
    })
  }

  /** Put the candidate on its own branch. This is the integration of the slice, and it happens only behind a passing Check on this exact commit. */
  const integrate = async (work: WorkState, candidate: GitTree): Promise<void> => {
    const { id, check } = work.view
    if (check?.verdict !== 'pass' || check.subject !== candidate.commit) {
      throw new Error(`refusing to integrate ${candidate.commit}: the Check has not passed on it`)
    }
    const branch = `system/${id}`
    await createBranch(candidate.repository, branch, candidate.commit)
    await append(id, { type: 'integrated', at: now(), branch, commit: candidate.commit })
  }

  /** Carry out one move of the oldest unfinished Work. False when nothing can be done now. */
  const advance = async (): Promise<boolean> => {
    const work = running()[0]
    if (!work) return false
    const { id } = work.view
    const move = nextMove(work)
    try {
      switch (move.kind) {
        case 'none':
        case 'wait':
          return false
        case 'finish':
          await append(id, { type: 'terminal', at: now(), status: move.status, ...(move.reason === undefined ? {} : { reason: move.reason }) })
          return true
        case 'worker': {
          if (stopping.signal.aborted) return false
          const eligible = capable(move.capabilities)
          // No Worker at all is a wait for one to register.
          if (eligible.length === 0) return false
          await refresh(eligible)
          if (stopping.signal.aborted) return false
          const [worker] = candidates(move.capabilities, move.tried)
          if (worker) {
            await runWorker(work, move, worker)
            return true
          }
          const step = work.view.steps.find((candidate) => candidate.id === move.step)!
          const { states } = rank(capable(move.capabilities))
          const each = capable(move.capabilities).map((member) => {
            const said = step.attempts.findLast((attempt) => attempt.worker === member.ref)
            if (said?.unavailable !== undefined) return `${member.ref} (${said.unavailable === 'signed-out' ? 'signed out' : 'out of quota'})`
            const { state, until } = states[member.ref]!
            if (state === 'over') return `${member.ref} (over the ${ceiling}% ceiling${until === undefined ? '' : ` until ${until}`})`
            if (state === 'signed-out') return `${member.ref} (signed out)`
            return `${member.ref} (${said ? 'failed' : state})`
          })
          await append(id, { type: 'terminal', at: now(), status: 'failed', reason: `step ${move.step} failed: no Worker is left for ${move.capabilities.join(', ')}: ${each.join(', ')}` })
          return true
        }
        case 'check':
          if (!checkRunner || stopping.signal.aborted) return false
          await runCheck(work, move, checkRunner)
          return true
        case 'integrate':
          if (stopping.signal.aborted) return false
          await integrate(work, move.candidate)
          return true
      }
    } catch (error) {
      // A move that broke is the end of the Work, said plainly, so the lane goes on to the next one.
      await append(id, { type: 'terminal', at: now(), status: 'failed', reason: `the Host could not carry out the ${move.kind} move: ${message(error)}` })
      return true
    }
  }

  const pump = async (): Promise<void> => {
    while (requested) {
      requested = false
      try {
        while (await advance());
      } catch (error) {
        process.stderr.write(`work: the lane stopped: ${message(error)}\n`)
      }
    }
  }
  const kick = (): void => {
    requested = true
    pumping ??= pump().finally(() => {
      pumping = undefined
    })
  }

  /** What a running Work is waiting for, in words a caller can show. */
  const waiting = (work: WorkState): string | undefined => {
    if (work.view.status !== 'running') return undefined
    const head = running()[0]
    const move = nextMove(work)
    if (move.kind === 'wait') {
      const step = work.view.steps.find((candidate) => candidate.id === move.step)!
      const attempt = step.attempts.at(-1)!
      return step.kind === 'worker' ? `the Worker ${attempt.worker ?? ''} on step ${step.id}`.replace('  ', ' ') : `the Check "${work.admitted.check!.name}" on ${work.view.candidate?.commit.slice(0, 12)}`
    }
    if (head && head.view.id !== work.view.id) return `its turn: Work ${head.view.id} runs first`
    if (move.kind === 'worker' && candidates(move.capabilities, move.tried).length === 0) return `a Worker with ${move.capabilities.join(', ')}: none is ready`
    if (move.kind === 'check' && !checkRunner) return 'the Check runner: none is ready'
    return 'the Host to carry out its next move'
  }

  const workspace = (repository: string) =>
    config.workspaces.find((candidate) => {
      try {
        return realpathSync(candidate.path) === repository
      } catch {
        return false
      }
    })

  const admit = async (params: Params<'work.submit'>): Promise<Receipt> => {
    if (stopping.signal.aborted) throw new ApiError('refused', 'the Host is stopping and admits no Work')
    const workflow = workflows[params.workflow]
    if (!workflow) throw new ApiError('refused', `the Workflow ${params.workflow} is not one of ${Object.keys(workflows).join(', ')}`)
    if (!workflow.task) throw new ApiError('refused', `the Workflow ${workflow.id} declares no Task`)
    const errors = taskErrors(params.task, workflow.task)
    if (errors.length) throw new ApiError('refused', `Task does not fit ${workflow.id}: ${errors.join('; ')}. Declared fields: ${Object.entries(workflow.task).map(([key, field]) => `${key} (${field.kind}${field.required ? ', required' : ''})`).join(', ')}`)
    const prose = workflow.steps.every((step) => step.kind === 'worker' && step.produces === 'text')
    let repository: string | undefined
    let base: GitTree | undefined
    let approved: typeof config.workspaces[number] | undefined
    if (prose) {
      if (params.repository !== undefined || params.ref !== undefined) throw new ApiError('refused', `the Workflow ${workflow.id} changes no repository`)
      if (params.project !== undefined) {
        approved = config.workspaces.find((one) => projectName(one) === params.project)
        if (!approved) throw new ApiError('refused', `the Project ${params.project} is not a workspace of this Host`)
      }
    } else {
      if (params.project !== undefined && params.repository !== undefined) throw new ApiError('refused', 'project cannot be given together with repository')
      if (params.repository === undefined) throw new ApiError('refused', `repository is required for the Workflow ${workflow.id}`)
      if (!isAbsolute(params.repository)) throw new ApiError('refused', `the repository ${params.repository} is not an absolute path`)
      try {
        repository = await toplevel(params.repository)
      } catch (error) {
        throw new ApiError('refused', `${params.repository} is not a git repository: ${message(error)}`)
      }
      approved = workspace(repository)
      if (!approved) {
        throw new ApiError('refused', `the repository ${repository} is not a workspace of this Host; the operator approves one by listing it, with its Check, under workspaces in the work row of the Profile`)
      }
      try {
        base = await snapshot(repository, params.ref ?? 'HEAD')
      } catch (error) {
        throw new ApiError('refused', `the ref ${params.ref ?? 'HEAD'} names no commit in ${repository}: ${message(error)}`)
      }
    }
    const project = approved === undefined ? undefined : projectName(approved)
    const about = repository === undefined ? (project === undefined ? {} : { project }) : { repository }
    const asked = params.tier === undefined ? {} : { tier: params.tier }
    const request = hashDomain('system.work.request/v1', { ...about, task: params.task, workflow: workflow.id, ...asked })
    const key = params.key ?? hashDomain('system.work.key/v1', { ...about, task: params.task, workflow: workflow.id, ...(base === undefined ? {} : { commit: base.commit }), ...asked })
    const id = workIdOf(key)
    const existing = state(id)
    if (existing) {
      if (existing.admitted.request !== request) {
        throw new ApiError('refused', `the key ${key} already admitted Work ${id} for a different request; a new request needs a new key`)
      }
      return { work: id, status: existing.view.status, ...(existing.admitted.base === undefined ? {} : { base: existing.admitted.base }), key, duplicate: true }
    }
    for (const step of workflow.steps) {
      const required = step.kind === 'worker' ? [step.capability, ...(params.tier === undefined ? [] : [`tier.${params.tier}`])] : []
      if (step.kind === 'worker' && capable(required).length === 0) throw new ApiError('refused', `no Worker with ${required.join(', ')} is ready on this Host`)
      if (step.kind === 'check' && !checkRunner) throw new ApiError('refused', 'no Check runner is ready on this Host, so the result could not be checked')
    }
    const home = process.env.DSH_HOME
    const file = home === undefined || project === undefined ? undefined : join(home, 'projects', project, 'memory.md')
    let remembered = ''
    if (file !== undefined) {
      try {
        remembered = readFileSync(file, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new ApiError('refused', `the Memory ${file} could not be read: ${message(error)}`)
      }
    }
    const task = await artifacts.putText({ kind: 'task', text: canonicalJson(params.task), work: id })
    const memory = remembered.trim() === '' ? undefined : await artifacts.putText({ kind: 'memory', text: bounded(remembered), work: id })
    await table.put(id, {
      id,
      events: [{ type: 'admitted', at: now(), key, request, workflow, ...(repository === undefined ? {} : { repository, base, check: approved!.check }), ...(project === undefined ? {} : { project }), task: task.id, ...(memory === undefined ? {} : { memory: memory.id }), ...asked }],
    })
    kick()
    return { work: id, status: 'running', ...(base === undefined ? {} : { base }), key, duplicate: false }
  }

  const service: WorkService = {
    registerWorker(worker) {
      if (workers.some((known) => known.ref === worker.ref)) throw new Error(`a Worker named ${worker.ref} is already registered`)
      workers.push(worker)
      kick()
      return () => {
        const index = workers.indexOf(worker)
        if (index >= 0) workers.splice(index, 1)
        known.delete(worker.ref)
        used.delete(worker.ref)
      }
    },
    registerCheck(runner) {
      if (checkRunner) throw new Error('a Check runner is already registered; a Host has one')
      checkRunner = runner
      kick()
      return () => {
        if (checkRunner === runner) checkRunner = undefined
      }
    },
    // One admission at a time: two requests with one key must not both find the key unused.
    submit(params) {
      const turn = admitting.then(
        () => admit(params),
        () => admit(params),
      )
      admitting = turn.catch(() => {})
      return turn
    },
    show(id) {
      const work = state(id)
      if (!work) return undefined
      const wait = waiting(work)
      return wait === undefined ? work.view : { ...work.view, waiting: wait }
    },
    list() {
      return [...table.entries()]
        .map(([, record]) => fold(record).view)
        .sort((a, b) => (a.admittedAt < b.admittedAt ? 1 : a.admittedAt > b.admittedAt ? -1 : a.id < b.id ? -1 : 1))
        .map((view) => ({ id: view.id, status: view.status, ...(view.repository === undefined ? {} : { repository: view.repository }), admittedAt: view.admittedAt, ...(view.reason === undefined ? {} : { reason: view.reason }) }))
    },
    workers() {
      const { states } = rank(workers)
      return workers.map((worker) => {
        const { state, until } = states[worker.ref]!
        const reading = known.get(worker.ref)?.reading
        return {
          ref: worker.ref,
          runtime: worker.runtime,
          capabilities: [...worker.capabilities],
          state,
          ...(reading === undefined ? {} : { quota: reading }),
          ...(state === 'over' && until !== undefined ? { until } : {}),
        }
      })
    },
    counts() {
      return { total: table.size, running: running().length }
    },
    async stop() {
      stopping.abort(new Error('the Host is stopping'))
      await admitting
      kick()
      await pumping
    },
  }

  // An Attempt that was running when the last Host stopped is lost: nothing here knows what it did.
  for (const work of running()) {
    for (const step of work.view.steps) {
      const attempt = step.attempts.at(-1)
      if (step.state === 'running' && attempt) await append(work.view.id, { type: 'attempt-lost', at: now(), step: step.id, attempt: attempt.id })
    }
  }

  ctx.effect(() => async () => {
    await service.stop()
    await close()
  }, 'work controller')
  ctx.provide('work', service)
  kick()
}
