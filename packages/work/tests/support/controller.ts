/**
 * The Work Controller on real DSH storage and real git repositories, booted in this process on a temporary home. The
 * Worker and the Check runner are fakes behind the real ports: the Worker makes a real commit, the Check returns what a
 * test tells it to. A test file that imports this has a Host, a home and repositories of its own.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { after, before, beforeEach, type TestContext } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { ApiError, everyWork, operations, type Input, type WorkView } from '@system/api'
import { addWorktree, captureTree, git, removeWorktree, resolve, type GitTree } from '@system/git'
import type { WorkEvent, WorkRecord } from '../../src/record.ts'
import { workflows } from '../../src/workflows.ts'
import { readState, updateState, writeState } from '../fixtures/ghstate.ts'
import type { CheckRequest, CheckResult, WorkerRequest, WorkerResult, WorkService } from '../../src/index.ts'

export const profile = resolvePath(import.meta.dirname, '..', 'cordis.yml')
export const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'system-work-')))
export const home = join(scratch, 'home')
export const repo = join(scratch, 'repo')
export const stranger = join(scratch, 'stranger')
export const unapproved = join(scratch, 'unapproved')
export const thirdRepo = join(scratch, 'third-repo')
export const CHECK = { name: 'check', run: 'node --test', timeoutSeconds: 90 }

export let ctx: Context
export let work: WorkService
export let seen: { worker: WorkerRequest[]; check: CheckRequest[] }
export let unregister: { worker(): void; check(): void }
export let behave: { worker(request: WorkerRequest, ref: string): Promise<WorkerResult>; check(request: CheckRequest): Promise<CheckResult> }

export async function repository(path: string): Promise<void> {
  mkdirSync(path, { recursive: true })
  await git(path, ['init', '--quiet', '--initial-branch=main'])
  writeFileSync(join(path, 'tracked.txt'), 'one\n')
  await git(path, ['add', '--all'])
  await git(path, ['commit', '--quiet', '-m', 'first'])
}

/** One real commit on `base`: what a Worker returns. */
export async function change(base: GitTree, file = 'added.txt', text = 'new\n', message = 'a change'): Promise<GitTree> {
  const dir = realpathSync(mkdtempSync(join(scratch, 'attempt-')))
  const tree = join(dir, 'work')
  await addWorktree(base.repository, tree, base.commit)
  try {
    writeFileSync(join(tree, file), text)
    return await captureTree(base.repository, tree, base.commit, message)
  } finally {
    await removeWorktree(base.repository, tree)
  }
}

export const passing = (request: CheckRequest, over: Partial<CheckResult> = {}): CheckResult => ({
  name: request.check.name,
  run: request.check.run,
  commit: request.subject.commit,
  exitCode: 0,
  signal: null,
  timedOut: false,
  durationMs: 5,
  stdout: 'ok\n',
  stderr: '',
  ...over,
})

export async function start(slots?: number, listed: string[] = [], publishing = false, checks?: number, workerRef = 'fake/1', capabilities?: string[], allMounted = true): Promise<void> {
  process.env.DSH_HOME = home
  ctx = await boot('work-test', profile, [{ id: 'work', config: { ...(slots === undefined ? {} : { slots }), ...(checks === undefined ? {} : { checks }), workspaces: [{ path: repo, name: 'named', check: CHECK, ...(publishing ? { pullRequest: { remote: 'origin', base: 'dev' } } : {}) }, { path: stranger, check: CHECK }, { path: thirdRepo, check: CHECK }, ...listed.map(path => ({ path, check: CHECK }))] } }])
  const mounted = ctx.get('work')
  assert.ok(mounted, 'the work row provides ctx.work')
  work = mounted
  unregister = { worker: registerWorker(workerRef, capabilities), check: registerCheck() }
  if (allMounted) work.rowsMounted()
}

export const registerWorker = (ref = 'fake/1', capabilities = ['develop.implement'], standby?: string[]) =>
  work.registerWorker({
    ref,
    runtime: 'fake',
    ...(standby === undefined ? {} : { standby }),
    capabilities,
    run: (request) => {
      seen.worker.push(request)
      return behave.worker(request, ref).then(result => result.status === 'succeeded' && request.produces !== 'text' ? { ...result, report: result.report ?? report } : result)
    },
  })
export const registerCheck = () =>
  work.registerCheck({
    run: (request) => {
      seen.check.push(request)
      return behave.check(request)
    },
  })

before(async () => {
  mkdirSync(home)
  await repository(repo)
  await repository(stranger)
  await repository(unapproved)
  await repository(thirdRepo)
  await start()
})
beforeEach(() => {
  forget()
  behave = {
    worker: async (request) => ({ status: 'succeeded', change: await change(request.base!), summary: 'done', log: 'worker output\n', prompt: `prompt for ${request.attempt}\n` }),
    check: async (request) => passing(request),
  }
})
after(async () => {
  await ctx.fiber.dispose()
  rmSync(scratch, { recursive: true, force: true })
})

/** Another Host, booted by a test itself, is the one the helpers here speak to. */
export function use(booted: Context): void {
  ctx = booted
  work = ctx.get('work')!
}
/** Nothing has been asked of a fake yet. */
export function forget(): void {
  seen = { worker: [], check: [] }
}

/** Has the controller look again without waiting for a timer: a Worker that offers nothing asked for comes and goes. */
export const wakeLane = () => registerWorker('passing/1', ['other'])()

/** The ledger's disk fails: the first writes of an event of each type, as many as named. */
export function failWrites(t: TestContext, failures: Partial<Record<WorkEvent['type'], number>>): void {
  const ledger = ctx.storageDomain.get('system_work')!.table('work') as any
  const update = ledger.update.bind(ledger)
  t.mock.method(ledger, 'update', async (id: string, next: (record: { events: WorkEvent[] }) => { events: WorkEvent[] }) => {
    const { type } = next({ events: [] }).events.at(-1)!
    if (failures[type]) {
      failures[type]--
      throw new Error('disk I/O error')
    }
    return update(id, next)
  })
}
export const eventsOf = (id: string) => (ctx.storageDomain.get('system_work')!.table('work').get(id) as WorkRecord).events.map(event => event.type)

export const taskObject = (goal: string) => ({ title: 'Test Task', goal, acceptance: [{ id: 'add-file', requirement: 'Add the file.' }] })
export const report = { status: 'done' as const, reason: 'done', criteria: [{ id: 'add-file', status: 'met' as const, evidence: 'added.txt:1' }] }
let serial = 0
/** A number no other Task of the file has. */
export const next = () => ++serial
export const submit = (over: Partial<Input<'work.submit'>> = {}) => work.submit({ repository: repo, task: taskObject(`Task ${next()}: add a file.`), workflow: 'development', ref: 'HEAD', ...over })

export const listPage = (params: Input<'work.list'> = {}) => work.list(operations['work.list'].params.parse(params))
export const every = () => everyWork(listPage)

export async function finished(id: string): Promise<WorkView> {
  for (let waited = 0; waited < 120_000; waited += 10) {
    const view = work.show(id)
    assert.ok(view, `Work ${id} is in the ledger`)
    if (view.status !== 'running') return view
    await new Promise((done) => setTimeout(done, 10))
  }
  throw new Error(`Work ${id} did not finish: ${JSON.stringify(work.show(id))}`)
}
export const refused = (pattern: RegExp) => (error: unknown) => error instanceof ApiError && error.code === 'refused' && pattern.test(error.message)
export const read = async (id: string | undefined) => (id ? (await ctx.get('artifacts')!.readText(id))?.text : undefined)
export const branch = (id: string) => resolve(repo, `refs/heads/system/${id}`)
export const head = () => resolve(repo, 'HEAD')

/** What `look` gives once it gives something, asked every 10 ms for as long as named: a rule that is gone fails an assertion then, within the time of its test. */
export async function soon<T>(look: () => T, seconds = 60): Promise<T> {
  for (let waited = 0; waited < seconds * 100; waited++) {
    const found = look()
    if (found) return found
    await new Promise(done => setTimeout(done, 10))
  }
  return look()
}

export async function until(predicate: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 120_000
  while (!(await predicate()) && Date.now() < deadline) await new Promise<void>(done => setImmediate(done))
  assert.ok(await predicate(), JSON.stringify(await every()))
}

export const github = (): any => readState(join(home, 'github.json'))
export const setGithub = (update: (state: any) => void) => updateState(join(home, 'github.json'), update)
export async function publication(id: string): Promise<WorkView> {
  for (let count = 0; count < 12_000; count++) {
    const view = work.show(id)!
    if (view.publication?.attempts.length) {
      // Publication is recorded before the live read and the shared try finish.
      if (view.publication.number) await work.publish(id)
      return work.show(id)!
    }
    await new Promise(done => setTimeout(done, 10))
  }
  throw new Error(`Work ${id} did not publish`)
}

/** The remote, the stand-in `gh` and its state file, made once for the file; each test that publishes asks for them and gets `gh` on its PATH and a Host that publishes. */
let hosted: Promise<string> | undefined
export async function gitHost(t: TestContext, unreviewed = true): Promise<string> {
  hosted ??= (async () => {
    const remote = join(scratch, 'remote.git')
    await git(repo, ['init', '--bare', remote])
    await git(repo, ['remote', 'add', 'origin', 'https://github.com/test/project.git'])
    await git(repo, ['config', `url.${remote}.insteadOf`, 'https://github.com/test/project.git'])
    await git(repo, ['push', 'origin', 'main:dev'])
    mkdirSync(join(home, 'bin'))
    symlinkSync(resolvePath(import.meta.dirname, '..', 'fixtures/gh.mjs'), join(home, 'bin/gh'))
    writeState(join(home, 'github.json'), { remote, prs: [], calls: [] })
    return remote
  })()
  const remote = await hosted
  const oldPath = process.env.PATH
  process.env.PATH = `${join(home, 'bin')}:${oldPath}`
  process.env.FAKE_GH_STATE = join(home, 'github.json')
  t.after(() => { process.env.PATH = oldPath; delete process.env.FAKE_GH_STATE })
  setGithub(s => { delete s.mode })
  // What an earlier Work pinned, and a repair by hand has: a Work whose steps end with its Check.
  if (unreviewed) {
    const { steps } = workflows.development!
    workflows.development!.steps = steps.filter(step => (step.kind as string) !== 'review')
    t.after(() => { workflows.development!.steps = steps })
  }
  await ctx.fiber.dispose()
  await start(undefined, [], true)
  return remote
}
