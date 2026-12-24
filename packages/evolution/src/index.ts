/**
 * The `evolution` row: provides `ctx.evolution`, which carries one finding through `investigate`, `development` and
 * `review` as one run, within the grant of ADR-0003. Each step is an ordinary Work whose key follows from the run, so
 * a run is found again from its Works after any stop. It merges nothing and chooses no finding.
 */
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { ApiError, type Params, type Result, type WorkView } from '@system/api'
import { hashDomain } from '@system/artifacts'
import { changesOf } from '@system/gate/changes'
import type { Change } from '@system/gate/rule'
import { git } from '@system/git'
import { destinationRepository, fetchBranch, ghRun, taskErrors, workflows, workIdOf } from '@system/work'
import { z } from 'zod'
import { asksOf } from './judge.ts'
import { checkTask, cut, forbidden, KINDS, next, OPEN_RUNS, providerOfWork, runSchema, stepOf, waitsFor, type Move, type OpenPull, type Run, type StepName } from './run.ts'

export const name = 'evolution'
export const inject = ['storageDomain', 'artifacts', 'work']

const configSchema = z.object({ on: z.boolean().default(false) }).strict()
const domainSpec = defineDomain({ name: 'system_evolution', version: 1, tables: { runs: domainTable<string, Run>(runSchema) } })
const OFF = 'the row evolution is off: the operator sets on: true in its config in cordis.patch.yml and restarts the Host'
/** How long a run that waits for the git host, another pull request or the operator is left alone while its Works stay as they are. */
const PAUSE_MS = 5 * 60_000
/** The most open pull requests that are read. */
const PULLS = 100

export interface EvolutionService {
  /** Every Worker is mounted: from now on the runs go on, while the row is on. */
  start(): void
  begin(params: Params<'evolution.start'>): Promise<Result<'evolution.start'>>
  list(params: Params<'evolution.list'>): Promise<Result<'evolution.list'>>
}
declare module '@deepseek-ai/cordis' {
  interface Context { evolution: EvolutionService }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
type Steps = { step: StepName; view: WorkView }[]
/** All that `next` reads of the steps but their texts, which never change: while it is the same, so is the next move. */
const markOf = (steps: Steps) => JSON.stringify(steps.map(({ step, view }) => [step, view.result, stepOf(view)]))
const changeOf = (steps: Steps) => steps.findLast(({ step }) => step.startsWith('change-'))?.view
/** `clean` that does each text once. */
function once(clean: (text: string) => string): (text: string) => string {
  const kept = new Map<string, string>()
  return (text) => {
    const done = kept.get(text) ?? clean(text)
    kept.set(text, done)
    return done
  }
}
/** What a turn found: the state of the steps it began with, and the move that follows from them unless a text could not be read. */
interface Seen { mark: string; move?: Move }
const workOf = (run: Run, step: StepName) => workIdOf(`evolution/${run.id}/${step}`)
const pulls = z.array(z.object({ number: z.number().int(), changedFiles: z.number().int(), files: z.array(z.object({ path: z.string() })) }))

/** A file that a check names, for the merge rule: judged by its path, with the least text of its kind, because what the change does in it is not known yet. */
const unchanged = (path: string): Change => {
  const text = path.endsWith('/package.json') ? '{}' : ''
  return { path, added: 0, deleted: 0, before: text, after: text }
}

/** The open pull requests into a branch, each with its files. It throws when not all are known. */
async function openPulls(repository: string, base: string): Promise<OpenPull[]> {
  const found = pulls.parse(JSON.parse(await ghRun(['pr', 'list', '--repo', repository, '--base', base, '--state', 'open', '--limit', String(PULLS + 1), '--json', 'number,changedFiles,files'])))
  if (found.length > PULLS) throw new Error(`more than ${PULLS} pull requests are open, so which files they change is not known`)
  const open: OpenPull[] = []
  for (const { number, changedFiles, files } of found) {
    // The list names at most 100 files of each.
    const paths = files.length === changedFiles ? files.map(({ path }) => path)
      : (await ghRun(['api', '--paginate', '--jq', '.[].filename | @json', `repos/${repository}/pulls/${number}/files?per_page=100`])).split('\n').filter(Boolean).map((line) => z.string().parse(JSON.parse(line)))
    if (paths.length < changedFiles) throw new Error(`the git host names ${paths.length} of the ${changedFiles} files of the open pull request ${number}, so which files it changes is not known`)
    open.push({ number, files: paths })
  }
  return open
}

export async function apply(ctx: Context, raw: unknown): Promise<void> {
  const { on } = configSchema.parse(raw ?? {})
  const { artifacts, work } = ctx
  const domain = await ctx.storageDomain.open(domainSpec)
  const close = () => domain.close().catch((error: unknown) => void process.stderr.write(`evolution: closing the store failed: ${message(error)}\n`))
  // A dispose requested during the open has already disabled new effects on this fiber.
  if (ctx.fiber.uid === null) return close()
  const table = domain.table('runs')

  let timer: NodeJS.Timeout | undefined
  const turning = new Set<string>()
  /** Until when a run is left alone while its steps are as they were seen, and why it waits. In memory: a new Host looks at once. */
  const pauses = new Map<string, Seen & { until: number; reason?: string | undefined }>()
  /** The final texts of the Works of open runs, and what makes a part of each fit to publish. They never change. */
  const texts = new Map<string, { text: string; clean: (text: string) => string }>()

  const stepsOf = (run: Run): Steps => KINDS.flatMap((kind) => {
    const found: Steps = []
    for (let n = 1, view; (view = work.show(workOf(run, `${kind}-${n}`))); n++) found.push({ step: `${kind}-${n}`, view })
    return found
  }).sort((a, b) => (a.view.admittedAt < b.view.admittedAt ? -1 : 1))

  /** The next move from these steps, which are not read again: one that ends while a text is read here has its text only at the next turn. */
  async function moveOf(run: Run, steps: Steps): Promise<Move> {
    for (const { view: { id, status, result } } of steps) {
      if (status === 'succeeded' && result !== undefined && !texts.has(id)) texts.set(id, { text: (await artifacts.readText(result))?.text ?? '', clean: once(await work.redaction(id)) })
    }
    const proposal = run.proposedBy === undefined ? undefined : work.show(run.proposedBy)
    return next(run, (step) => {
      const view = steps.find((one) => one.step === step)?.view
      return view && stepOf(view, texts.get(view.id)?.text)
    }, (id, text) => texts.get(id)!.clean(text), proposal && providerOfWork(proposal))
  }

  async function end(run: Run, state: 'merged' | 'closed' | 'stopped', reason: string): Promise<void> {
    await table.put(run.id, { ...run, ended: { at: new Date().toISOString(), state, reason: cut(reason) } })
    for (const { view } of stepsOf(run)) texts.delete(view.id)
    pauses.delete(run.id)
  }
  const pause = (run: Run, seen: Seen, reason?: string, length = PAUSE_MS) => void pauses.set(run.id, { ...seen, until: Date.now() + length, reason })

  async function submit(run: Run, seen: Seen, move: Extract<Move, { kind: 'submit' }>, open: () => Promise<OpenPull[]>, own: number | undefined, path: string, base: { remote: string; base: string }): Promise<void> {
    const { expected, made } = move
    if (expected || made) {
      // From where the branch left the base branch as it is now: what a join brought in is no change of the run.
      const from = made && (await git(path, ['merge-base', made, await fetchBranch(path, base.remote, base.base)])).trim()
      const changes = made ? await changesOf((...args) => git(path, args), from!, made) : expected!.map(unchanged)
      const paths = changes.map((change) => change.path)
      // What ends the run comes first: it must not wait for a pull request only to be stopped after it.
      const limit = forbidden(paths) ?? (await asksOf(changes)).join('; ')
      if (limit) return end(run, 'stopped', limit)
      const waits = waitsFor(paths, await open(), own)
      if (waits !== undefined) return pause(run, seen, waits)
    }
    const { workflow, task } = move.request
    const pinned = workflow === 'review' || task.repairs !== undefined
    const ref = pinned ? undefined : await fetchBranch(path, base.remote, base.base)
    await work.submit({ ...move.request, key: `evolution/${run.id}/${move.step}`, ...(workflow === 'review' ? {} : { repository: path }), ...(ref === undefined ? {} : { ref }) })
  }

  async function turn(run: Run): Promise<void> {
    const steps = stepsOf(run)
    const seen: Seen = { mark: markOf(steps) }
    const paused = pauses.get(run.id)
    // First of all: what follows parses and redacts the answer of the check.
    if (paused?.mark === seen.mark && paused.until > Date.now()) return
    try {
      await go(run, steps, seen)
    } catch (error) {
      pause(run, seen, message(error))
    }
  }

  async function go(run: Run, steps: Steps, seen: Seen): Promise<void> {
    const move = seen.move = await moveOf(run, steps)
    // Only a change of a step ends this.
    if (move.kind === 'wait') return pause(run, seen, move.reason, Infinity)
    const change = changeOf(steps)
    const asked = change?.publication?.number === undefined ? undefined : (await work.inspect(change.id))!.publication!
    if (asked?.state === 'merged' || asked?.state === 'closed') return end(run, asked.state, `the pull request ${asked.url} is ${asked.state}`)
    if (asked?.state === 'unknown') return pause(run, seen, `the git host does not say whether the pull request ${asked.url} is open: ${asked.reason}`)
    if (move.kind === 'stop') return end(run, 'stopped', move.reason)
    if (move.kind === 'ready') return pause(run, seen)
    const project = work.facts().projects.find((one) => one.name === run.project)
    if (!project?.pullRequest) return pause(run, seen, `the Project ${run.project} is no workspace with a pull request destination`)
    const { path, pullRequest } = project
    const open = async () => openPulls(await destinationRepository(path, pullRequest), pullRequest.base)
    if (move.kind === 'submit') return submit(run, seen, move, open, change?.publication?.number, path, pullRequest)
    // Only a git host that answers has refused the change, and only that counts as a try.
    await open()
    if ((await work.publish(move.work)).publication?.attempts.at(-1)?.outcome !== 'failed') return
    // The failed try is itself a change of the step, and must not end the pause that follows it.
    const after = stepsOf(run)
    const then = await moveOf(run, after)
    if (then.kind === 'stop') return end(run, 'stopped', then.reason)
    pause(run, { mark: markOf(after), move: then }, 'reason' in then ? then.reason : undefined)
  }

  function tick(): void {
    for (const [id, run] of table.entries()) {
      if (run.ended || turning.has(id)) continue
      turning.add(id)
      void turn(run).catch((error: unknown) => void process.stderr.write(`evolution: the run ${id} could not be looked at: ${message(error)}\n`)).finally(() => turning.delete(id))
    }
  }

  /** What is known of an open run: what its last turn saw while that still holds, else what its steps say now. */
  async function knownOf(run: Run, steps: Steps): Promise<{ move?: Move; reason?: string | undefined }> {
    const paused = pauses.get(run.id)
    if (paused?.mark === markOf(steps)) return paused
    try {
      const move = await moveOf(run, steps)
      return { move, reason: move.kind === 'wait' ? move.reason : undefined }
    } catch (error) {
      return { reason: message(error) }
    }
  }

  async function viewOfRun(run: Run): Promise<Result<'evolution.list'>['runs'][number]> {
    const { id, finding, project, proposedBy, began, ended } = run
    const steps = stepsOf(run)
    const known = ended ? { reason: ended.reason } : await knownOf(run, steps)
    // A run whose text cannot be read says so also while the row is off.
    const reason = ended || on || !known.move ? known.reason : OFF
    const url = changeOf(steps)?.publication?.url
    return {
      run: id, finding, project, ...(proposedBy === undefined ? {} : { proposedBy }),
      state: ended?.state ?? (known.move?.kind === 'ready' ? 'ready' : reason === undefined ? 'running' : 'waiting'),
      ...(reason === undefined ? {} : { reason: cut(reason) }), began, ...(ended ? { ended: ended.at } : {}), ...(url === undefined ? {} : { pullRequest: url }),
      steps: steps.map(({ step, view }) => ({ step, work: view.id, status: view.status })),
    }
  }

  let beginning: Promise<unknown> = Promise.resolve()
  async function begin({ project, finding, task, proposedBy }: Params<'evolution.start'>): Promise<Result<'evolution.start'>> {
    const refuse = (why: string): never => { throw new ApiError('refused', why) }
    if (!on) refuse(OFF)
    const id = `e-${hashDomain('system.evolution.run/v1', { project, finding, task }).slice('sha256:'.length, 'sha256:'.length + 16)}`
    if (table.get(id)) return { run: id, duplicate: true }
    if (!work.facts().projects.find((one) => one.name === project)?.pullRequest) refuse(`project: ${project} is no workspace of this Host with a pull request destination`)
    const wrong = taskErrors(checkTask(task), workflows.investigate!.task)
    if (wrong.length) refuse(`task: it does not fit investigate: ${wrong.join('; ')}`)
    if (proposedBy !== undefined) {
      const proposal = work.show(proposedBy)
      if (!proposal || providerOfWork(proposal) === undefined) refuse(`proposedBy: this Host holds no Work ${proposedBy} that a provider answered`)
    }
    const open = [...table.entries()].filter(([, run]) => !run.ended)
    if (open.length >= OPEN_RUNS) refuse(`${open.length} runs are open, and at most ${OPEN_RUNS} may be: ${open.map(([id]) => id).join(', ')}`)
    await table.put(id, { id, finding, project, task, ...(proposedBy === undefined ? {} : { proposedBy }), began: new Date().toISOString() })
    return { run: id, duplicate: false }
  }

  const service: EvolutionService = {
    start() {
      if (!on || timer) return
      timer = setInterval(tick, 1_000)
      timer.unref()
    },
    // One at a time: the open runs are counted before one is written.
    begin(params) {
      const begun = beginning.then(() => begin(params))
      beginning = begun.catch(() => {})
      return begun
    },
    async list({ run, after, limit }) {
      const all = [...table.entries()].map(([, one]) => one).sort((a, b) => (a.began < b.began ? 1 : a.began > b.began ? -1 : a.id < b.id ? -1 : 1))
      for (const id of [run, after]) if (id !== undefined && !table.get(id)) throw new ApiError('not_found', `this Host holds no run ${id}`)
      const wanted = run === undefined ? all : all.filter(({ id }) => id === run)
      const from = after === undefined ? 0 : wanted.findIndex(({ id }) => id === after) + 1
      const page = wanted.slice(from, from + limit)
      return { on, runs: await Promise.all(page.map(viewOfRun)), ...(from + limit < wanted.length ? { next: page.at(-1)!.id } : {}) }
    },
  }
  ctx.effect(() => () => {
    clearInterval(timer)
    return close()
  }, 'evolution')
  ctx.provide('evolution', service)
}
