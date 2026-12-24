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
/** How long a run that waits for the git host, another pull request or the operator is left alone. */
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
  /** Until when a run is left alone, and why it waits. In memory: a new Host looks at once. */
  const pauses = new Map<string, { until: number; reason?: string | undefined }>()
  /** The final texts of the Works of open runs, and what makes a part of each fit to publish. They never change. */
  const texts = new Map<string, { text: string; clean: (text: string) => string }>()

  const viewOf = (run: Run, step: StepName) => work.show(workOf(run, step))
  const stepsOf = (run: Run): { step: StepName; view: WorkView }[] => KINDS.flatMap((kind) => {
    const found: { step: StepName; view: WorkView }[] = []
    for (let n = 1, view; (view = viewOf(run, `${kind}-${n}`)); n++) found.push({ step: `${kind}-${n}`, view })
    return found
  }).sort((a, b) => (a.view.admittedAt < b.view.admittedAt ? -1 : 1))
  const changeOf = (run: Run) => stepsOf(run).findLast(({ step }) => step.startsWith('change-'))?.view

  async function moveOf(run: Run): Promise<Move> {
    // Read once: a step that ends while a text below is read has its text only at the next turn.
    const steps = stepsOf(run)
    for (const { view: { id, status, result } } of steps) {
      if (status === 'succeeded' && result !== undefined && !texts.has(id)) texts.set(id, { text: (await artifacts.readText(result))?.text ?? '', clean: await work.redaction(id) })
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
  const pause = (run: Run, reason?: string) => void pauses.set(run.id, { until: Date.now() + PAUSE_MS, reason })

  async function submit(run: Run, move: Extract<Move, { kind: 'submit' }>, open: () => Promise<OpenPull[]>, own: number | undefined, path: string, base: { remote: string; base: string }): Promise<void> {
    const { expected, made } = move
    if (expected || made) {
      const changes = made ? await changesOf((...args) => git(path, args), made.from, made.to) : expected!.map(unchanged)
      const paths = changes.map((change) => change.path)
      // What ends the run comes first: it must not wait for a pull request only to be stopped after it.
      const limit = forbidden(paths) ?? (await asksOf(changes)).join('; ')
      if (limit) return end(run, 'stopped', limit)
      const waits = waitsFor(paths, await open(), own)
      if (waits !== undefined) return pause(run, waits)
    }
    const { workflow, task } = move.request
    const pinned = workflow === 'review' || task.repairs !== undefined
    const ref = pinned ? undefined : await fetchBranch(path, base.remote, base.base)
    await work.submit({ ...move.request, key: `evolution/${run.id}/${move.step}`, ...(workflow === 'review' ? {} : { repository: path }), ...(ref === undefined ? {} : { ref }) })
    pauses.delete(run.id)
  }

  async function turn(run: Run): Promise<void> {
    const move = await moveOf(run)
    if (move.kind === 'wait') return
    if (move.kind === 'stop') return end(run, 'stopped', move.reason)
    if ((pauses.get(run.id)?.until ?? 0) > Date.now()) return
    const change = changeOf(run)
    const seen = change?.publication?.number === undefined ? undefined : (await work.inspect(change.id))!.publication!
    if (seen?.state === 'merged' || seen?.state === 'closed') return end(run, seen.state, `the pull request ${seen.url} is ${seen.state}`)
    if (seen?.state === 'unknown') return pause(run, `the git host does not say whether the pull request ${seen.url} is open: ${seen.reason}`)
    if (move.kind === 'ready') return pause(run)
    const project = work.facts().projects.find((one) => one.name === run.project)
    if (!project?.pullRequest) return pause(run, `the Project ${run.project} is no workspace with a pull request destination`)
    const { path, pullRequest } = project
    const open = async () => openPulls(await destinationRepository(path, pullRequest), pullRequest.base)
    if (move.kind === 'submit') return submit(run, move, open, change?.publication?.number, path, pullRequest)
    // Only a git host that answers has refused the change, and only that counts as a try.
    await open()
    if ((await work.publish(move.work)).publication?.attempts.at(-1)?.outcome === 'failed') pause(run, move.reason)
    else pauses.delete(run.id)
  }

  function tick(): void {
    for (const [id, run] of table.entries()) {
      if (run.ended || turning.has(id)) continue
      turning.add(id)
      void turn(run).catch((error: unknown) => pause(run, message(error))).finally(() => turning.delete(id))
    }
  }

  async function viewOfRun(run: Run): Promise<Result<'evolution.list'>['runs'][number]> {
    const { id, finding, project, proposedBy, began, ended } = run
    const move = ended ? undefined : await moveOf(run)
    const reason = ended?.reason ?? (on ? pauses.get(id)?.reason ?? (move?.kind === 'wait' ? move.reason : undefined) : OFF)
    const url = changeOf(run)?.publication?.url
    return {
      run: id, finding, project, ...(proposedBy === undefined ? {} : { proposedBy }),
      state: ended?.state ?? (move!.kind === 'ready' ? 'ready' : reason === undefined ? 'running' : 'waiting'),
      ...(reason === undefined ? {} : { reason: cut(reason) }), began, ...(ended ? { ended: ended.at } : {}), ...(url === undefined ? {} : { pullRequest: url }),
      steps: stepsOf(run).map(({ step, view }) => ({ step, work: view.id, status: view.status })),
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
