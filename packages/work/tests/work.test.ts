/**
 * The Work Controller on real DSH storage and real git repositories, booted in this process on a temporary home. The
 * Worker and the Check runner are fakes behind the real ports: the Worker makes a real commit, the Check returns what a
 * test tells it to.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { Session } from 'node:inspector/promises'
import type { AddressInfo } from 'node:net'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { homedir, tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { after, before, beforeEach, test, type TestContext } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { ApiError, everyWork, operations, workView, type Input, type WorkView } from '@system/api'
import { canonicalJson } from '@system/artifacts'
import { addWorktree, captureTree, git, removeWorktree, resolve, snapshot, type GitTree } from '@system/git'
import { citationWorkers } from '../../verification/src/index.ts'
import { inertMentions, publicationBody, rendersMention, repositoryPaths, roundComment } from '../src/publish.ts'
import { fold, type WorkEvent, type WorkRecord } from '../src/record.ts'
import { workIdOf } from '../src/index.ts'
import { expandPools, workflows } from '../src/workflows.ts'
import { readState, updateState, writeState } from './fixtures/ghstate.ts'
import { status } from '../../host/src/status.ts'
import type { CheckRequest, CheckResult, WorkerRequest, WorkerResult, WorkService, Worker } from '../src/index.ts'

const profile = resolvePath(import.meta.dirname, 'cordis.yml')
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'system-work-')))
const home = join(scratch, 'home')
const repo = join(scratch, 'repo')
const stranger = join(scratch, 'stranger')
const unapproved = join(scratch, 'unapproved')
const thirdRepo = join(scratch, 'third-repo')
const CHECK = { name: 'check', run: 'node --test', timeoutSeconds: 90 }

let ctx: Context
let work: WorkService
let seen: { worker: WorkerRequest[]; check: CheckRequest[] }
let unregister: { worker(): void; check(): void }
let behave: { worker(request: WorkerRequest, ref: string): Promise<WorkerResult>; check(request: CheckRequest): Promise<CheckResult> }

async function repository(path: string): Promise<void> {
  mkdirSync(path, { recursive: true })
  await git(path, ['init', '--quiet', '--initial-branch=main'])
  writeFileSync(join(path, 'tracked.txt'), 'one\n')
  await git(path, ['add', '--all'])
  await git(path, ['commit', '--quiet', '-m', 'first'])
}

/** One real commit on `base`: what a Worker returns. */
async function change(base: GitTree, file = 'added.txt', text = 'new\n', message = 'a change'): Promise<GitTree> {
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

const passing = (request: CheckRequest, over: Partial<CheckResult> = {}): CheckResult => ({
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

async function start(slots?: number, listed: string[] = [], publishing = false, checks?: number, workerRef = 'fake/1', capabilities?: string[], allMounted = true): Promise<void> {
  process.env.DSH_HOME = home
  ctx = await boot('work-test', profile, [{ id: 'work', config: { ...(slots === undefined ? {} : { slots }), ...(checks === undefined ? {} : { checks }), workspaces: [{ path: repo, name: 'named', check: CHECK, ...(publishing ? { pullRequest: { remote: 'origin', base: 'dev' } } : {}) }, { path: stranger, check: CHECK }, { path: thirdRepo, check: CHECK }, ...listed.map(path => ({ path, check: CHECK }))] } }])
  const mounted = ctx.get('work')
  assert.ok(mounted, 'the work row provides ctx.work')
  work = mounted
  unregister = { worker: registerWorker(workerRef, capabilities), check: registerCheck() }
  if (allMounted) work.rowsMounted()
}

const registerWorker = (ref = 'fake/1', capabilities = ['develop.implement'], standby?: string[]) =>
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
const registerCheck = () =>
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
  seen = { worker: [], check: [] }
  behave = {
    worker: async (request) => ({ status: 'succeeded', change: await change(request.base!), summary: 'done', log: 'worker output\n', prompt: `prompt for ${request.attempt}\n` }),
    check: async (request) => passing(request),
  }
})
after(async () => {
  await ctx.fiber.dispose()
  rmSync(scratch, { recursive: true, force: true })
})

/** Has the controller look again without waiting for a timer: a Worker that offers nothing asked for comes and goes. */
const wakeLane = () => registerWorker('passing/1', ['other'])()

/** The ledger's disk fails: the first writes of an event of each type, as many as named. */
function failWrites(t: TestContext, failures: Partial<Record<WorkEvent['type'], number>>): void {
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
const eventsOf = (id: string) => (ctx.storageDomain.get('system_work')!.table('work').get(id) as WorkRecord).events.map(event => event.type)

const taskObject = (goal: string) => ({ title: 'Test Task', goal, acceptance: [{ id: 'add-file', requirement: 'Add the file.' }] })
const report = { status: 'done' as const, reason: 'done', criteria: [{ id: 'add-file', status: 'met' as const, evidence: 'added.txt:1' }] }
let serial = 0
const submit = (over: Partial<Input<'work.submit'>> = {}) => work.submit({ repository: repo, task: taskObject(`Task ${++serial}: add a file.`), workflow: 'development', ref: 'HEAD', ...over })

const listPage = (params: Input<'work.list'> = {}) => work.list(operations['work.list'].params.parse(params))
const every = () => everyWork(listPage)

async function finished(id: string): Promise<WorkView> {
  for (let waited = 0; waited < 120_000; waited += 10) {
    const view = work.show(id)
    assert.ok(view, `Work ${id} is in the ledger`)
    if (view.status !== 'running') return view
    await new Promise((done) => setTimeout(done, 10))
  }
  throw new Error(`Work ${id} did not finish: ${JSON.stringify(work.show(id))}`)
}
const refused = (pattern: RegExp) => (error: unknown) => error instanceof ApiError && error.code === 'refused' && pattern.test(error.message)
const read = async (id: string | undefined) => (id ? (await ctx.get('artifacts')!.readText(id))?.text : undefined)
const branch = (id: string) => resolve(repo, `refs/heads/system/${id}`)
const head = () => resolve(repo, 'HEAD')

test('a Work runs its Worker, then the Check on the exact candidate, and only then puts the candidate on its own branch', async () => {
  const base = (await head())!
  let branchDuringCheck: string | undefined = 'not asked'
  behave.check = async (request) => {
    branchDuringCheck = await branch(request.work)
    return passing(request)
  }
  const receipt = await submit({ task: { ...taskObject('Add added.txt with a test.'), constraints: ['First constraint.', 'Second constraint.'] } })
  assert.deepEqual({ ...receipt, key: 'k', work: 'w' }, { work: 'w', status: 'running', base: { repository: repo, commit: base, tree: receipt.base!.tree }, key: 'k', duplicate: false })
  assert.match(receipt.work, /^w-[0-9a-f]{16}$/)
  const view = await finished(receipt.work)

  const candidate = view.candidate
  assert.ok(candidate)
  assert.equal(candidate.parent, base, 'the candidate is one commit on the pinned base')
  assert.equal(await resolve(repo, `${candidate.commit}^`), base)
  assert.equal(view.status, 'succeeded')
  assert.equal(view.steps[0]!.attempts[0]!.change, undefined, 'successful changes remain on the candidate')
  assert.equal(view.project, 'named')
  assert.equal(view.waiting, undefined)
  assert.deepEqual(view.workflow, { id: 'development', version: 7 })
  assert.deepEqual(view.base, receipt.base)
  assert.deepEqual(
    view.steps.map((step) => [step.id, step.kind, step.state, step.attempts.map((attempt) => [attempt.id, attempt.status, attempt.worker])]),
    [
      ['implement', 'worker', 'succeeded', [[`${view.id}.implement.1`, 'succeeded', 'fake/1']]],
      ['check', 'check', 'succeeded', [[`${view.id}.check.1`, 'succeeded', undefined]]],
    ],
  )
  assert.deepEqual({ ...view.check, stdout: 'x', stderr: 'x' }, { verdict: 'pass', subject: candidate.commit, name: CHECK.name, run: CHECK.run, exitCode: 0, timedOut: false, durationMs: 5, stdout: 'x', stderr: 'x' })
  assert.deepEqual(view.integration, { state: 'done', branch: `system/${view.id}` })
  assert.equal(await branch(view.id), candidate.commit, 'the branch holds the candidate')
  assert.equal(branchDuringCheck, undefined, 'the branch did not exist while the Check ran')
  assert.equal(await head(), base, "the repository's own checkout is where it was")
  assert.equal(view.acceptance, 'unverified', 'a passing Check is not a verified outcome')
  assert.equal(view.events, 7)

  assert.deepEqual(seen.worker.map(({ work: id, attempt, step, instructions, criteria, base: from, check }) => ({ id, attempt, step, instructions, criteria, from, check })), [
    { id: view.id, attempt: `${view.id}.implement.1`, step: 'implement', instructions: 'title:\nTest Task\n\ngoal:\nAdd added.txt with a test.\n\nconstraints:\n- First constraint.\n- Second constraint.\n\nacceptance:\n- add-file: Add the file.\n', criteria: ['add-file'], from: receipt.base, check: CHECK },
  ])
  assert.match(seen.worker[0]!.stepInstructions ?? '', /^Before you change anything, read the skills of the repository whose description fits your Task.*, and follow them\. Where a skill says otherwise, everything else you were told wins\b.*\nWrite the test first/, 'what the Workflow says of the step reaches the Worker with the Task: its skills before its test')
  assert.deepEqual(seen.check.map(({ work: id, attempt, subject, check }) => ({ id, attempt, subject, check })), [{ id: view.id, attempt: `${view.id}.check.1`, subject: candidate, check: CHECK }])

  assert.deepEqual(JSON.parse((await read(view.task))!), { ...taskObject('Add added.txt with a test.'), constraints: ['First constraint.', 'Second constraint.'] })
  const attempt = view.steps[0]!.attempts[0]!
  assert.equal(attempt.summary, 'done')
  assert.equal(await read(attempt.log), 'worker output\n')
  assert.equal(await read(attempt.prompt), `prompt for ${view.id}.implement.1\n`)
  assert.equal(await read(view.check?.stdout), 'ok\n')
  assert.deepEqual((await listPage()).works[0], { id: view.id, status: 'succeeded', title: 'Test Task', workflow: 'development', project: view.project, repository: repo, admittedAt: view.admittedAt })
  assert.ok(view.project)
})

test('a Project\'s Memory is pinned at admission, bounded, and given to every Attempt; no file is no Memory', async () => {
  // The workspace is the Project `named`: its Memory is under that name, not under the directory's.
  const file = join(home, 'projects', 'named', 'memory.md')
  const asked = async (task: string) => {
    seen.worker = []
    const view = await finished((await submit({ task: taskObject(task) })).work)
    return { view, memory: seen.worker[0]!.memory }
  }
  const none = await asked('No file.')
  assert.deepEqual([none.view.memory, none.memory], [undefined, undefined])

  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(file, '')
  assert.equal((await asked('Empty file.')).view.memory, undefined, 'an empty file is no Memory')

  writeFileSync(file, 'The Check needs Node 24.\n')
  const first = await asked('First.')
  assert.equal(first.memory, 'The Check needs Node 24.\n')
  assert.equal(await read(first.view.memory), 'The Check needs Node 24.\n')
  writeFileSync(file, 'Changed.\n')
  const again = await submit({ task: taskObject('First.') })
  assert.equal(again.duplicate, true)
  assert.equal(work.show(again.work)!.memory, first.view.memory, 'a Work keeps the Memory it pinned')
  assert.equal((await asked('Second.')).memory, 'Changed.\n')

  const line = `${'x'.repeat(99)}\n`
  writeFileSync(file, line.repeat(200))
  const cut = (await asked('Long.')).memory!
  const kept = Buffer.byteLength(line.repeat(163))
  assert.ok(cut.startsWith(line.repeat(163)) && !cut.startsWith(line.repeat(164)), 'cut at the last line that fits')
  assert.match(cut.slice(kept), new RegExp(`^[^\\n]*${Buffer.byteLength(line.repeat(200)) - kept} bytes[^\\n]*\\n?$`), 'one line says how much was left out')
  assert.ok(Buffer.byteLength(line.repeat(163)) <= 16384)

  rmSync(file)
  mkdirSync(file)
  await assert.rejects(submit({ task: taskObject('Unreadable.') }), refused(/memory\.md/))
  rmSync(file, { recursive: true })
})

test('workspace names, incomplete pull request destinations and a limit of the Check longer than a timer lasts are refused when the row starts', async () => {
  const other = join(scratch, 'elsewhere', 'repo')
  // A row that fails to start is logged and provides nothing.
  const refusedRow = async (workspaces: unknown[]): Promise<string> => {
    const written: string[] = []
    const write = process.stderr.write
    process.stderr.write = ((chunk: string | Uint8Array) => (written.push(String(chunk)), true)) as typeof process.stderr.write
    const second = await boot('work-test', profile, [{ id: 'work', config: { workspaces } }]).finally(() => void (process.stderr.write = write))
    await second.fiber.dispose()
    assert.equal(second.get('work'), undefined)
    return written.join('')
  }
  const twins = await refusedRow([{ path: repo, check: CHECK }, { path: other, check: CHECK }])
  assert.ok(twins.includes(repo) && twins.includes(other), 'the message names both paths')
  assert.match(await refusedRow([{ path: repo, name: '../outside', check: CHECK }]), /Project name/)
  for (const pullRequest of [{ remote: 'origin' }, { base: 'dev' }]) assert.match(await refusedRow([{ path: repo, check: CHECK, pullRequest }]), /pullRequest/)
  // The first is one second more than the timer of a Check lasts.
  for (const timeoutSeconds of [2_147_464, 2_200_000]) assert.match(await refusedRow([{ path: repo, check: { ...CHECK, timeoutSeconds } }]), /timeoutSeconds/)
})

test('a failing Check blocks integration: the Work fails, the Verdict names the exact commit, and no branch is made', async () => {
  behave.check = async (request) => passing(request, { exitCode: 1, stdout: '', stderr: 'not ok 1 - adds\n' })
  const view = await finished((await submit()).work)
  assert.equal(view.status, 'failed')
  assert.ok(view.candidate)
  assert.equal(view.check?.verdict, 'fail')
  assert.equal(view.check?.subject, view.candidate.commit)
  assert.equal(view.check?.exitCode, 1)
  assert.equal(await read(view.check?.stderr), 'not ok 1 - adds\n')
  assert.deepEqual(view.integration, { state: 'blocked' })
  assert.equal(await branch(view.id), undefined, 'no branch for a candidate that failed its Check')
  assert.match(view.reason ?? '', /the Check "check" failed on [0-9a-f]{12} \(exit status 1\); integration is blocked/)
  assert.deepEqual(view.steps.map((step) => step.state), ['succeeded', 'failed'])
  assert.equal(view.steps[1]!.attempts[0]!.status, 'failed')

  behave.check = async (request) => passing(request, { exitCode: 0, timedOut: true, durationMs: 90_000 })
  const late = await finished((await submit()).work)
  assert.equal(late.check?.verdict, 'fail', 'a Check that ran out of time has not passed, whatever its exit status')
  assert.equal(await branch(late.id), undefined)
  assert.match(late.reason ?? '', /timed out after 90 s/)
})

test('the same request finds its Work instead of admitting another, and one key cannot stand for two requests', async () => {
  const first = await submit({ task: taskObject('Sent twice.') })
  const again = await submit({ task: { acceptance: taskObject('Sent twice.').acceptance, goal: 'Sent twice.', title: 'Test Task' } })
  assert.deepEqual(again, { ...first, status: again.status, duplicate: true })
  await finished(first.work)
  const later = await submit({ task: taskObject('Sent twice.') })
  assert.deepEqual(later, { ...first, status: 'succeeded', duplicate: true }, 'a finished Work is still found by its request')
  assert.equal(seen.worker.length, 1, 'the Worker ran once')
  assert.equal('submittedFrom' in work.facts().works.find(({ view }) => view.id === first.work)!.events[0]!, false, 'an earlier release, which refuses a field it does not know, reads the record')

  const [one, two] = await Promise.all([submit({ task: taskObject('Raced.'), key: 'race' }), submit({ task: taskObject('Raced.'), key: 'race' })])
  assert.equal(one.work, two.work)
  assert.deepEqual([one.duplicate, two.duplicate].sort(), [false, true])
  await assert.rejects(submit({ task: taskObject('Something else.'), key: 'race' }), refused(/the key race already admitted Work w-[0-9a-f]+ for a different request/))

  const rerun = await submit({ task: { acceptance: taskObject('Sent twice.').acceptance, goal: 'Sent twice.', title: 'Test Task' }, key: 'second run' })
  assert.notEqual(rerun.work, first.work, 'a new key runs the same Task again')
  assert.equal(rerun.duplicate, false)
  assert.equal(work.show(rerun.work)!.task, work.show(first.work)!.task, 'equal Tasks use the same canonical Artifact, even under a new key')
  await finished(one.work)
  await finished(rerun.work)
  assert.equal(seen.worker.length, 3)

  // A label makes a Work of its own on the same Task and commit; the same label finds it again; a label is a slug.
  const replay = await submit({ task: taskObject('Sent twice.'), replay: 'a' })
  assert.deepEqual([replay.duplicate, replay.work === first.work, replay.base!.commit === first.base!.commit], [false, false, true])
  const sameReplay = await submit({ task: taskObject('Sent twice.'), replay: 'a' })
  assert.deepEqual([sameReplay.work, sameReplay.duplicate], [replay.work, true])
  const other = await submit({ task: taskObject('Sent twice.'), replay: 'b' })
  assert.notEqual(other.work, replay.work)
  assert.deepEqual([work.show(replay.work)!.replay, work.show(other.work)!.replay, work.show(first.work)!.replay], ['a', 'b', undefined])
  await finished(replay.work)
  await finished(other.work)
})

test('admission refuses what the Host could not carry out, and records nothing for it', async () => {
  const total = work.counts().total
  await assert.rejects(submit({ repository: unapproved }), refused(/is not a workspace of this Host.*work row of cordis\.patch\.yml in the Host home.*restart/))
  await assert.rejects(submit({ repository: scratch }), refused(/is not a git repository/))
  await assert.rejects(submit({ repository: 'relative/path' }), refused(/not an absolute path/))
  await assert.rejects(submit({ ref: 'no-such-branch' }), refused(/the ref no-such-branch names no commit/))
  unregister.worker()
  const other = work.registerWorker({ ref: 'fake/2', runtime: 'fake', capabilities: ['research.answer'], run: () => Promise.reject(new Error('never asked')) })
  await assert.rejects(submit(), refused(/no Worker with develop.implement is ready/))
  other()
  unregister.worker = registerWorker()
  unregister.check()
  await assert.rejects(submit(), refused(/no Check runner is ready/))
  unregister.check = registerCheck()
  assert.throws(() => registerCheck(), /a Check runner is already registered/)
  assert.equal(work.counts().total, total)
  assert.deepEqual(seen, { worker: [], check: [] })
})

test('a Work whose Worker fails, changes nothing, or returns something that is not one commit on the base fails before any Check', async () => {
  behave.worker = async () => ({ status: 'failed', reason: 'the CLI exited with status 1', log: 'boom\n' })
  const failed = await finished((await submit()).work)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.reason, 'step implement failed: the CLI exited with status 1')
  assert.equal(failed.candidate, undefined)
  assert.equal(await read(failed.steps[0]!.attempts[0]!.log), 'boom\n')
  assert.deepEqual(failed.integration, { state: 'pending' })

  // A log over 256 KiB, such as a website stream that repeats its answer in every event, keeps its start and its end.
  const stream = `start\n${'data: snapshot\n'.repeat(80_000)}final event\n`
  behave.worker = async () => ({ status: 'failed', reason: 'the stream ended', log: stream })
  const long = (await read((await finished((await submit()).work)).steps[0]!.attempts[0]!.log))!
  assert.ok(Buffer.byteLength(long) <= 256 * 1024, `${Buffer.byteLength(long)} bytes kept`)
  assert.ok(long.startsWith('start\n') && long.endsWith('final event\n'))
  const marker = long.match(/\n\[(\d+) bytes of the log left out\]\n/)!
  assert.equal(Buffer.byteLength(long) - Buffer.byteLength(marker[0]) + Number(marker[1]), Buffer.byteLength(stream), 'the marker counts exactly what was left out')

  behave.worker = async (request) => ({ status: 'succeeded', change: request.base })
  const unchanged = await finished((await submit()).work)
  assert.equal(unchanged.reason, 'step implement failed: the Worker finished without changing anything')
  assert.equal(unchanged.candidate, undefined)

  behave.worker = async (request) => ({ status: 'succeeded', change: await change(await change(request.base!, 'a.txt'), 'b.txt') })
  const stacked = await finished((await submit()).work)
  assert.match(stacked.reason ?? '', /is not one commit on the base/)

  behave.worker = async (request) => ({ status: 'succeeded', change: { ...request.base!, commit: 'f'.repeat(40) } })
  const invented = await finished((await submit()).work)
  assert.match(invented.reason ?? '', /is not in the repository/)

  // The first parent is the base, and the second brings history the Task did not ask for.
  behave.worker = async (request) => {
    const own = await change(request.base!)
    const commit = await git(repo, ['commit-tree', own.tree, '-p', request.base!.commit, '-p', own.commit, '-m', 'merge'])
    return { status: 'succeeded', change: { ...own, commit: commit.trim() } }
  }
  const merged = await finished((await submit()).work)
  assert.match(merged.reason ?? '', /is not one commit on the base/)

  behave.worker = async (request) => ({ status: 'succeeded', change: { ...await change(request.base!), tree: request.base!.tree } })
  const otherTree = await finished((await submit()).work)
  assert.match(otherTree.reason ?? '', /with tree \w+ is not in the repository/)

  behave.worker = async (request) => ({ status: 'succeeded', change: { ...await change(request.base!), repository: stranger } })
  const elsewhere = await finished((await submit()).work)
  assert.equal(elsewhere.reason, `step implement failed: the Worker returned a change that is not usable: it is in ${stranger}`)

  behave.worker = async () => ({ status: 'succeeded' })
  assert.match((await finished((await submit()).work)).reason ?? '', /reported success and returned no change/)

  behave.worker = async () => {
    throw new Error('the adapter broke')
  }
  assert.equal((await finished((await submit()).work)).reason, 'step implement failed: the Worker could not be run: the adapter broke')

  assert.equal(seen.check.length, 0, 'the Check ran for none of them')
  for (const view of [failed, unchanged, stacked, invented, merged, otherTree, elsewhere]) assert.equal(await branch(view.id), undefined)
})

test('a Check that could not be run, or that ran on another commit, gives no Verdict and no branch', async () => {
  behave.check = async () => {
    throw new Error('bubblewrap is not available')
  }
  const uncontained = await finished((await submit()).work)
  assert.equal(uncontained.status, 'failed')
  assert.equal(uncontained.check, undefined)
  assert.equal(uncontained.reason, 'the Check gave no Verdict: the Check could not be run: bubblewrap is not available')
  assert.equal(await branch(uncontained.id), undefined)
  assert.deepEqual(uncontained.integration, { state: 'pending' })

  behave.check = async (request) => passing(request, { commit: request.subject.parent! })
  const elsewhere = await finished((await submit()).work)
  assert.equal(elsewhere.check, undefined)
  assert.match(elsewhere.reason ?? '', /the Check ran on [0-9a-f]{40}, not on the candidate/)
  assert.equal(await branch(elsewhere.id), undefined)
})

test('a Work whose own branch is already there fails with the branch and its commit, before any Attempt or at the integrate move, unless the branch is at its Candidate', async () => {
  const at = (await head())!
  const reason = (name: string) => `the branch ${name} already exists at ${at}, and the record of this Host does not say how it was made, as after a backup is restored: read the result on that branch, or send the Task again under another key`

  const early = workIdOf('branch-there/early')
  await git(repo, ['branch', `system/${early}`, at])
  const before = await finished((await submit({ key: 'branch-there/early' })).work)
  assert.deepEqual([before.id, before.status, before.reason], [early, 'failed', reason(`system/${early}`)])
  assert.deepEqual([before.steps[0]!.attempts, seen.worker.length], [[], 0], 'no Worker was started')
  assert.equal(await branch(early), at, 'the branch is not moved')

  const name = `fix/there-w${workIdOf('branch-there/late').slice(2, 10)}`
  behave.check = async (request) => {
    await git(repo, ['branch', name, at])
    return passing(request)
  }
  const late = await finished((await submit({ key: 'branch-there/late', task: { ...taskObject('Its branch appears during the Check.'), branch: 'fix/there' } })).work)
  assert.deepEqual([late.status, late.check?.verdict, late.reason], ['failed', 'pass', reason(name)])
  assert.deepEqual(late.integration, { state: 'pending' }, 'the Work claims no branch it did not make')
  assert.equal(await resolve(repo, `refs/heads/${name}`), at, 'the branch is not moved')

  // What a Host leaves that died between making the branch and recording it.
  behave.check = async (request) => {
    await git(repo, ['branch', `system/${request.work}`, request.subject.commit])
    return passing(request)
  }
  const made = await finished((await submit()).work)
  assert.equal(made.status, 'succeeded', made.reason)
  assert.deepEqual(made.integration, { state: 'done', branch: `system/${made.id}` })
})

test('a ledger write that fails for a moment costs a retry: no outcome is lost, no Work ends for it, and stderr says it once', { timeout: 300_000 }, async t => {
  const written: string[] = []
  const write = process.stderr.write.bind(process.stderr)
  t.mock.method(process.stderr, 'write', ((chunk: string) => (written.push(String(chunk)), write(chunk))) as typeof process.stderr.write)
  failWrites(t, { dispatched: 1, observed: 2, verified: 1, integrated: 1, terminal: 1 })
  const view = await finished((await submit()).work)
  assert.equal(view.status, 'succeeded', view.reason)
  assert.deepEqual(eventsOf(view.id), ['admitted', 'dispatched', 'observed', 'dispatched', 'verified', 'integrated', 'terminal'])
  assert.equal(view.steps[0]!.attempts[0]!.summary, 'done')
  assert.equal(await branch(view.id), view.candidate!.commit)
  assert.deepEqual([seen.worker.length, seen.check.length], [1, 1], 'nothing runs again')
  assert.deepEqual(written.filter(line => line.includes('disk I/O error')), Array(5).fill(`work: a write to the ledger for Work ${view.id} failed: disk I/O error\n`), 'six failed writes in five places')
  assert.equal((await finished((await submit()).work)).status, 'succeeded', 'the only slot and Account are free')

  // An error of the move itself still ends the Work, also when that end is written at the second try.
  t.mock.restoreAll()
  failWrites(t, { terminal: 1 })
  behave.check = async request => (await git(repo, ['branch', `system/${request.work}/below`, request.subject.parent!]), passing(request))
  const blocked = await finished((await submit()).work)
  assert.equal(blocked.status, 'failed')
  assert.match(blocked.reason!, /^the Host could not carry out the integrate move: git update-ref .*exists; cannot create/)

  // The outcome of a publication stays queued too: the lane's next pass writes it, and nothing is published again.
  t.after(async () => { setGithub(s => { s.prs = []; s.calls = [] }); await ctx.fiber.dispose(); await start() })
  await gitHost(t)
  const failures = { published: 1 }
  failWrites(t, failures)
  behave.check = async request => passing(request)
  const { id } = await finished((await submit()).work)
  await until(() => failures.published === 0)
  wakeLane()
  await until(() => !work.facts().works.find(({ view }) => view.id === id)!.publishing)
  assert.deepEqual(work.show(id)!.publication?.attempts.map(({ outcome }) => outcome), ['opened'])
  assert.equal(github().prs.length, 1)
})

test('an outcome that does not fit the ledger ends its Attempt failed and is not written again', { timeout: 300_000 }, async t => {
  const putText = ctx.artifacts.putText.bind(ctx.artifacts)
  t.mock.method(ctx.artifacts, 'putText', async (input: Parameters<typeof putText>[0]) => ({ ...await putText(input), ...(input.kind === 'worker-log' ? { id: '' } : {}) }))
  const view = await finished((await submit()).work)
  assert.equal(view.status, 'failed')
  assert.match(view.reason!, /^step implement failed: the outcome of the Attempt could not be recorded: the ledger refuses what does not fit its schema: log: /)
  assert.deepEqual(eventsOf(view.id), ['admitted', 'dispatched', 'observed', 'terminal'])
})

test('a stop while the ledger cannot be written leaves the event loop free, and records every outcome once it can', async () => {
  // In a process of its own, because a stop that starves the timers would also starve those of this test.
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import { boot } from '@deepseek-ai/dsh-app-boot'
    const ctx = await boot('work-test', ${JSON.stringify(profile)}, [])
    const work = ctx.get('work')
    const ledger = ctx.storageDomain.get('system_work').table('work')
    const update = ledger.update.bind(ledger)
    let broken = false, tries = 0
    ledger.update = async (...args) => {
      if (!broken) return update(...args)
      tries++
      throw new Error('disk I/O error')
    }
    const started = Promise.withResolvers()
    work.registerWorker({ ref: 'fake/1', runtime: 'fake', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: request => new Promise(settle => {
      request.signal.addEventListener('abort', () => settle({ status: 'cancelled', reason: 'the Host is stopping' }))
      started.resolve()
    }) })
    work.rowsMounted()
    const { work: id } = await work.submit({ workflow: 'brainstorm', task: { title: 'Stop', goal: 'Stop.' } })
    await started.promise
    broken = true
    let stopped = false
    const stop = work.stop().then(() => { stopped = true })
    await new Promise(done => setTimeout(done, 1500))
    const during = { stopped, few: tries > 0 && tries < 5 }
    broken = false
    await stop
    console.log(JSON.stringify({ during, attempt: work.show(id).steps[0].attempts[0].status }))
    await ctx.fiber.dispose()
  `], { cwd: import.meta.dirname, env: { ...process.env, DSH_HOME: mkdtempSync(join(scratch, 'stop-')) }, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' })
  assert.equal(child.signal, null, `the stop starved the timers: ${child.stderr}`)
  assert.equal(child.status, 0, child.stderr)
  assert.deepEqual(JSON.parse(child.stdout), { during: { stopped: false, few: true }, attempt: 'cancelled' })
})

test('Works take their turn one at a time, and each says what it is waiting for', { timeout: 300_000 }, async t => {
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  const original = behave.worker
  behave.worker = async (request, ref) => {
    await held
    return original(request, ref)
  }
  const first = await submit()
  const second = await submit({ repository: stranger })
  await new Promise((later) => setTimeout(later, 5))
  const third = await submit()
  await until(() => seen.worker.length > 0)
  assert.equal(work.show(first.work)?.waiting, 'the Worker fake/1 on step implement')
  assert.match(work.show(second.work)?.waiting ?? '', /slot.*1 of 1/)
  assert.equal(work.counts().running, 3)
  assert.equal(seen.worker.length, 1, 'the second Work has not started')
  release()
  const views = [await finished(first.work), await finished(second.work), await finished(third.work)]
  assert.deepEqual(views.map((view) => view.status), ['succeeded', 'succeeded', 'succeeded'])
  assert.deepEqual(seen.worker.map((request) => request.work), [first.work, second.work, third.work], 'in the order they were admitted')
  assert.equal(work.counts().running, 0)

  // An admitted Work can lose its capable Worker. It then holds no repository.
  let releaseActive!: () => void
  let releaseNewer!: () => void
  behave.worker = async (request, ref) => {
    if (request.instructions.includes('Active barrier')) await new Promise<void>(done => { releaseActive = done })
    if (request.instructions.includes('Newer barrier')) await new Promise<void>(done => { releaseNewer = done })
    return original(request, ref)
  }
  t.after(() => { behave.worker = original; releaseActive?.(); releaseNewer?.() })
  const capable = registerWorker('economy', ['develop.implement', 'tier.economy'])
  const active = await submit({ task: taskObject('Active barrier') })
  await until(() => releaseActive !== undefined)
  const blocked = await submit({ tier: 'economy' })
  capable()
  const newer = await submit({ task: taskObject('Newer barrier') })
  releaseActive()
  // An older Work with no capable Worker does not hold the lane or repository.
  await until(() => releaseNewer !== undefined)
  const registered = registerWorker('economy', ['develop.implement', 'tier.economy'])
  const newest = await submit()
  releaseNewer()
  await Promise.all([finished(active.work), finished(blocked.work), finished(newer.work), finished(newest.work)])
  assert.deepEqual(seen.worker.slice(-4).map(request => request.work), [active.work, newer.work, blocked.work, newest.work])
  registered()
})

/** Wait for observable controller progress; the stand-ins stay open until explicitly released. The deadline is only the backstop against a hang. */
async function until(predicate: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 120_000
  while (!(await predicate()) && Date.now() < deadline) await new Promise<void>(done => setImmediate(done))
  assert.ok(await predicate(), JSON.stringify(await every()))
}

test('direct Works take the next Slot before Schedules, keeping age order and running Attempts', { timeout: 300_000 }, async () => {
  let release!: () => void
  const held = new Promise<void>(done => { release = done })
  const original = behave.worker
  behave.worker = async (request, ref) => {
    if (request.instructions.includes('Schedule holding the Slot')) await held
    return original(request, ref)
  }
  const admitted: string[] = []
  const ask = async (over: Partial<Input<'work.submit'>>) => {
    const receipt = await submit(over)
    admitted.push(receipt.work)
    // Distinct ages exercise the ordering rather than its Work-ID tie breaker.
    await until(() => Date.now() > Date.parse(work.show(receipt.work)!.admittedAt))
    return receipt.work
  }
  try {
    const active = await ask({ key: 'schedule/slot-order/0', task: taskObject('Schedule holding the Slot') })
    await until(() => seen.worker.length === 1)
    const scheduled = [await ask({ key: 'schedule/slot-order/1' }), await ask({ key: 'schedule/slot-order/2/retry' })]
    const direct = [
      await ask({ key: 'slot-order-direct' }),
      await ask({ key: 'schedule/slot-order/3/extra' }),
      await ask({ key: 'schedule/slot-order/03' }),
      await ask({ key: 'schedule/slot-order/4', replay: 'slot-order' }),
    ]
    assert.deepEqual(seen.worker.map(request => request.work), [active], 'the Schedule keeps its occupied Slot')
    assert.equal(seen.worker[0]!.signal.aborted, false, 'the running Schedule Attempt is not interrupted')
    release()
    await until(() => seen.worker.length >= 2)
    assert.equal(seen.worker[1]!.work, direct[0], 'the direct Work takes the next free Slot before the older Schedule')
    await Promise.all(admitted.map(finished))
    assert.deepEqual(seen.worker.map(request => request.work), [active, ...direct, ...scheduled], 'each group stays oldest first; near-matching keys and replays are direct')
  } finally {
    release()
    await Promise.all(admitted.map(finished))
  }
})

test('three slots run same-repository worktrees on pinned bases and Checks obey their configured count', { timeout: 300_000 }, async () => {
  await ctx.fiber.dispose()
  const linked = join(scratch, 'linked')
  const unlisted = join(scratch, 'unlisted')
  await addWorktree(repo, linked, (await head())!)
  await addWorktree(repo, unlisted, (await head())!)
  for (const checks of [undefined, 2]) {
    await start(3, [linked], false, checks)
    await assert.rejects(submit({ repository: unlisted }), refused(/is not a workspace of this Host/))
    const limit = checks ?? 1
    assert.equal(work.capacity().slots, 3)
    const workerReleases = new Map<string, () => void>()
    const checkReleases = new Map<string, () => void>()
    const trees = new Map<string, string>()
    const others = [registerWorker('fake/2'), registerWorker('fake/3'), registerWorker('fake/4')]
    behave.worker = async request => {
      const tree = join(scratch, request.attempt)
      await addWorktree(request.base!.repository, tree, request.base!.commit)
      trees.set(request.work, tree)
      try {
        await new Promise<void>(done => { workerReleases.set(request.work, done); request.signal.addEventListener('abort', () => done(), { once: true }); if (request.signal.aborted) done() })
        writeFileSync(join(tree, 'added.txt'), request.work)
        return { status: 'succeeded', change: await captureTree(request.base!.repository, tree, request.base!.commit, 'a change') }
      } finally {
        await removeWorktree(request.base!.repository, tree)
      }
    }
    behave.check = async request => {
      await new Promise<void>(done => { checkReleases.set(request.work, done); request.signal.addEventListener('abort', () => done(), { once: true }); if (request.signal.aborted) done() })
      return passing(request)
    }
    try {
      const first = await submit()
      await until(() => workerReleases.has(first.work))
      // A different exact base is also pinned while the first Work is running.
      const otherBase = await change(first.base!, 'base.txt')
      const second = await submit({ repository: linked, ref: otherBase.commit })
      const third = await submit()
      await until(() => workerReleases.size === 3)
      const fourth = await submit()
      assert.match(work.show(fourth.work)?.waiting ?? '', /a slot: 3 of 3 taken/)
      assert.equal(new Set(trees.values()).size, 3)
      for (const receipt of [first, second, third]) {
        assert.equal(await resolve(trees.get(receipt.work)!, 'HEAD'), receipt.base!.commit)
      }
      workerReleases.get(first.work)!()
      await until(() => checkReleases.has(first.work))
      workerReleases.get(second.work)!()
      await until(() => work.show(second.work)?.steps[0]?.state === 'succeeded' && checkReleases.size === limit)
      workerReleases.get(third.work)!()
      await until(() => checkReleases.size === limit && work.show(third.work)?.steps[0]?.state === 'succeeded' && workerReleases.has(fourth.work))
      assert.match(work.show(third.work)?.waiting ?? '', new RegExp(`a Check: ${limit} of ${limit} running`))
      behave.check = async request => passing(request)
      for (const release of checkReleases.values()) release()
      workerReleases.get(fourth.work)!()
      for (const receipt of [first, second, third, fourth]) {
        const done = await finished(receipt.work)
        assert.equal(done.status, 'succeeded')
        assert.equal(done.candidate!.parent, receipt.base!.commit)
        assert.equal(await branch(receipt.work), done.candidate!.commit)
      }
    } finally {
      for (const release of workerReleases.values()) release()
      for (const release of checkReleases.values()) release()
      others.forEach(remove => remove())
      await ctx.fiber.dispose()
    }
  }
  await start()
})

test('a submission is answered while the lane asks a Worker for its quota, and while an earlier admission still reads its repository', { timeout: 300_000 }, async (t) => {
  await ctx.fiber.dispose()
  await start()
  unregister.worker()
  const soon = <T>(admission: Promise<T>, behind: string) => Promise.race([admission, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`the admission waits for ${behind}`)), 60_000).unref())])

  let answer: (() => void) | undefined
  const remove = work.registerWorker({ ref: 'slow-to-say', runtime: 'fake', capabilities: ['develop.implement'], quota: () => new Promise(done => { answer = () => done({}) }), run: async request => ({ status: 'succeeded', report, change: await change(request.base!) }) })
  const first = await submit()
  await until(() => answer !== undefined)
  const second = await soon(submit(), 'the quota the lane asks for')
  answer!()
  for (const receipt of [first, second]) await finished(receipt.work)
  remove()
  unregister.worker = registerWorker()

  // A `git` first on the PATH holds every call on one repository until the gate is gone.
  const bin = join(scratch, 'slow-git')
  const gate = join(scratch, 'gate')
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  mkdirSync(bin)
  writeFileSync(gate, '')
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$2" in '${stranger}') while [ -e '${gate}' ]; do sleep 0.05; done;; esac\nexec ${realGit} "$@"\n`, { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  t.after(() => { process.env.PATH = path; rmSync(gate, { force: true }) })
  const held = submit({ repository: stranger })
  const passing = await soon(submit(), 'the admission before it')
  rmSync(gate)
  for (const receipt of [await held, passing]) await finished(receipt.work)
})

test('a login shares its smallest concurrency across Workers and defaults to one Attempt', { timeout: 300_000 }, async () => {
  await ctx.fiber.dispose()
  await start(4)
  unregister.worker()
  const releases = new Map<string, () => void>()
  let quotaAsked = 0
  const port = (ref: string, concurrency?: number) => work.registerWorker({
    ref, login: 'one-login', concurrency, runtime: 'fake', capabilities: ['develop.implement'],
    quota: async () => { quotaAsked++; return {} },
    run: async request => {
      await new Promise<void>(done => { releases.set(request.work, done); request.signal.addEventListener('abort', () => done(), { once: true }); if (request.signal.aborted) done() })
      return { status: 'succeeded', report, change: await change(request.base!, `${request.work}.txt`) }
    },
  })
  let removeA = port('alias-a', 3)
  let removeB = port('alias-b', 2)
  try {
    const first = await submit()
    const second = await submit({ repository: stranger })
    await until(() => releases.size === 2)
    const record = ctx.storageDomain.get('system_work')!.table('work').get(first.work) as import('../src/record.ts').WorkRecord
    const dispatched = record.events.find(event => event.type === 'dispatched')
    assert.equal(dispatched?.type === 'dispatched' ? dispatched.login : undefined, 'one-login')
    const before = quotaAsked
    const third = await submit({ repository: thirdRepo })
    assert.equal(work.show(third.work)?.waiting, 'an Account: one-login runs 2 of 2 Attempts')
    assert.equal(releases.size, 2)
    assert.equal(quotaAsked, before, 'a full login is not asked for quota')
    const idle = registerWorker('idle')
    try {
      await finished(third.work)
      assert.equal(seen.worker.at(-1)?.work, third.work, 'an idle login starts ahead of a full one')
      assert.equal(quotaAsked, before, 'the full login is still not asked for quota')
    } finally { idle() }
    for (const receipt of [first, second]) releases.get(receipt.work)!()
    await Promise.all([first, second, third].map(receipt => finished(receipt.work)))
    removeA(); removeB()
    releases.clear()
    removeA = port('default-a')
    removeB = port('default-b', 3)
    const one = await submit()
    await until(() => releases.has(one.work))
    const two = await submit({ repository: stranger })
    assert.match(work.show(two.work)?.waiting ?? '', /an Account: one-login runs 1 of 1 Attempts/)
    releases.get(one.work)!()
    await until(() => releases.has(two.work))
    releases.get(two.work)!()
    await Promise.all([finished(one.work), finished(two.work)])
  } finally {
    for (const release of releases.values()) release()
    removeA(); removeB()
    await ctx.fiber.dispose()
    await start()
  }
})

/**
 * How often each function of `packages/work/src` is called while `act` runs, as V8 counts it. A name no function has
 * counts 0, so a caller that expects 0 shows that the name is counted. `total` is not exact: V8 misses the first calls
 * of a function that has rarely run, and the lane's timer may tick meanwhile.
 */
async function calls(act: () => Promise<void>): Promise<{ total: number; of(name: string): number }> {
  const session = new Session()
  session.connect()
  try {
    await session.post('Profiler.enable')
    await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
    await act()
    const { result } = await session.post('Profiler.takePreciseCoverage')
    const sources = pathToFileURL(resolvePath(import.meta.dirname, '../src')).href
    const functions = result.filter(script => script.url.startsWith(`${sources}/`)).flatMap(script => script.functions)
    const sum = (list: typeof functions) => list.reduce((count, one) => count + one.ranges[0]!.count, 0)
    return { total: sum(functions), of: name => sum(functions.filter(one => one.functionName === name)) }
  } finally {
    session.disconnect()
  }
}

test('a pass of the lane over waiting Works reads no unchanged record again, and costs the same however many ended Works are stored', { timeout: 300_000 }, async t => {
  await ctx.fiber.dispose()
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  const passes: number[] = []
  const works = behave.worker
  const [few, many] = [1, 600]
  for (const ended of [few, many]) {
    behave.worker = works
    process.env.DSH_HOME = join(scratch, `backlog-${ended}`)
    mkdirSync(process.env.DSH_HOME)
    const open = async () => {
      ctx = await boot('work-test', profile, [{ id: 'work', config: { slots: 40, workspaces: [{ path: repo, check: CHECK }] } }])
      work = ctx.get('work')!
      registerCheck()
    }
    await open()
    registerWorker()
    work.rowsMounted()
    const done = await finished((await submit()).work)
    const table = ctx.storageDomain.get('system_work')!.table('work')
    const { events } = table.get(done.id) as import('../src/record.ts').WorkRecord
    for (let n = 1; n < ended; n++) await table.put(`ended-${n}`, { id: `ended-${n}`, events })
    for (let n = 0; n < 50; n++) await table.put(`open-${n}`, { id: `open-${n}`, events: [events[0]] })
    await ctx.fiber.dispose()

    await open()
    seen.worker = []
    behave.worker = ({ signal }) => new Promise(stopped => signal.addEventListener('abort', () => stopped({ status: 'cancelled' }), { once: true }))
    for (let n = 1; n <= 20; n++) registerWorker(`fake/${n}`)
    work.rowsMounted()
    await until(() => seen.worker.length === 20)
    const idle = async () => { for (let n = 0; n < 5; n++) await new Promise<void>(turn => setImmediate(turn)) }
    await idle()
    const pass = await calls(async () => { registerWorker('other/1', ['other']); await idle() })
    assert.equal(pass.of('nextMoves'), 50, 'one pass looked at every unfinished Work')
    const refold = await calls(async () => { fold({ id: done.id, events }) })
    assert.ok(refold.of(fold.name) >= 1, 'a fold is counted by this name')
    assert.equal(pass.of(fold.name), 0, 'no record changed, so none is folded')
    const listed = pass.of('running')
    assert.ok(listed >= 1 && listed <= 3, `the unfinished Works are listed ${listed} times in one pass: at least once, and not for each Worker and move`)
    passes.push(pass.total)
    const status = await calls(async () => { assert.deepEqual([work.counts(), work.capacity().unconfirmed], [{ total: ended + 50, running: 50 }, []]) })
    assert.equal(status.of(fold.name), 0, 'the status of the Host folds none either')
    await ctx.fiber.dispose()
  }
  // One call for each ended Work would add as many as there are more of them. A tick of the lane's timer adds about 20, and a pass meets a few at most.
  // The bound is half of what one call each would add: far above the ticks, and far below that fault.
  const added = passes[1]! - passes[0]!
  assert.ok(added < (many - few) / 2, `ended Works add nothing to a pass: ${many - few} more of them added ${added} calls`)
})

test('while Workers are replaced a ready step waits, and what is known of an Account outlives it only for the same login', { timeout: 300_000 }, async () => {
  const quotas = new Map<string, () => Promise<Awaited<ReturnType<NonNullable<Worker['quota']>>>>>()
  const port = (ref: string, login: string) => work.registerWorker({
    ref, login, runtime: 'fake', capabilities: ['develop.implement'],
    quota: () => quotas.get(login)?.() ?? Promise.resolve({}),
    run: request => { seen.worker.push(request); return behave.worker(request, ref).then(result => ({ ...result, report })) },
  })
  const states = () => Object.fromEntries(work.workers().map(worker => [worker.ref, worker.state]))
  unregister.worker()
  let remove = [port('kept/1', 'kept'), port('moved/1', 'old-login'), port('full/1', 'full'), port('tired/1', 'tired'), port('able/1', 'able'), port('mute/1', 'old-mute')]
  /** The new login of `mute/1` is asked and answers only after what is known of it was read. */
  const { promise: heard, resolve: hear } = Promise.withResolvers<void>()
  const unread = () => Object.fromEntries(work.facts().accounts.flatMap(({ ref, noReadingSince }) => noReadingSince === undefined ? [] : [[ref, noReadingSince]]))
  try {
    quotas.set('kept', async () => ({ unavailable: 'signed-out' }))
    quotas.set('old-login', async () => ({ unavailable: 'signed-out' }))
    quotas.set('full', async () => ({ unavailable: 'quota' }))
    quotas.set('new-mute', () => heard.then(() => ({})))
    const succeed = behave.worker
    behave.worker = (request, ref) => ref === 'tired/1' ? Promise.resolve({ status: 'failed', unavailable: 'overloaded' }) : succeed(request, ref)
    assert.equal((await finished((await submit()).work)).status, 'succeeded')
    const marked = { 'kept/1': 'signed-out', 'full/1': 'over', 'tired/1': 'resting', 'able/1': 'blind', 'mute/1': 'blind' }
    assert.deepEqual(states(), { ...marked, 'moved/1': 'signed-out' })
    const since = unread()
    assert.deepEqual(Object.keys(since), ['tired/1', 'able/1', 'mute/1'])

    // The step becomes ready in the gap: every Worker is out and none is in yet.
    let ready = ''
    await work.replaceWorkers(async () => {
      for (const one of remove) one()
      ready = (await submit()).work
      await new Promise(done => setTimeout(done, 50))
      assert.deepEqual([work.show(ready)?.status, work.show(ready)?.waiting], ['running', 'the Workers: an edit of their settings is being applied'])
      remove = [port('kept/1', 'kept'), port('moved/1', 'new-login'), port('full/1', 'full'), port('tired/1', 'tired'), port('able/1', 'able'), port('mute/1', 'new-mute')]
    })
    assert.deepEqual(states(), { ...marked, 'moved/1': 'blind' })
    assert.deepEqual(unread(), { 'tired/1': since['tired/1'], 'able/1': since['able/1'] }, 'the time of a question goes on with its login only')
    hear()
    assert.equal((await finished(ready)).status, 'succeeded')

    // The last Worker leaves while it is asked for its quota: the step waits for a Worker instead of failing.
    await work.replaceWorkers(async () => { for (const one of remove) one(); remove = [port('asked/1', 'asked')] })
    let answer!: () => void
    const asked = new Promise<void>(entered => quotas.set('asked', () => { entered(); return new Promise(done => { answer = () => done({}) }) }))
    const waiting = (await submit()).work
    await asked
    await work.replaceWorkers(async () => { remove[0]!() })
    answer()
    await new Promise(done => setTimeout(done, 50))
    assert.equal(work.show(waiting)?.waiting, 'a Worker with develop.implement: none is registered')

    // An Attempt that ends signed out after its Account got another login says nothing of the new one.
    let end!: () => void
    const begun = new Promise<void>(entered => { behave.worker = request => { entered(); return new Promise(done => { end = () => done({ status: 'failed', reason: 'signed out', unavailable: 'signed-out' }) }) } })
    await work.replaceWorkers(async () => { remove = [port('able/1', 'able')] })
    await begun
    await work.replaceWorkers(async () => { remove[0]!(); remove = [port('able/1', 'another')] })
    end()
    await finished(waiting)
    assert.deepEqual(states(), { 'able/1': 'blind' })
  } finally {
    hear()
    for (const one of remove) one()
    unregister.worker = registerWorker()
  }
})

test('stopping the Host records cancellation without finishing, also when what it runs is killed by the same stop, and the same Work goes on', { timeout: 300_000 }, async (t) => {
  await ctx.fiber.dispose()
  await start(2)
  const done = await finished((await submit({ task: taskObject('Finished before the restart.') })).work)
  seen = { worker: [], check: [] }
  const at = '2026-12-18T00:00:00.000Z'
  const artifact = await ctx.artifacts.putText({ kind: 'task', text: 'A pinned text Task.\nWith more to do.' })
  const earlier = { id: 'earlier-work', events: [
    { type: 'admitted', at, key: 'earlier', request: 'earlier', task: artifact.id, workflow: { id: 'development', version: 2, steps: [{ id: 'implement', kind: 'worker', capability: 'develop.implement' }, { id: 'check', kind: 'check' }] }, repository: repo, base: done.base, check: CHECK },
    { type: 'terminal', at, status: 'failed', reason: 'Stopped.' },
  ] }
  await ctx.storageDomain.get('system_work')!.table('work').put(earlier.id, earlier)
  const cancelOnStop = (request: WorkerRequest): Promise<WorkerResult> =>
    new Promise((settle) => request.signal.addEventListener('abort', () => settle({ status: 'cancelled', reason: 'the Host is stopping' }), { once: true }))
  behave.worker = cancelOnStop
  const interrupted = await submit({ task: taskObject('Running at the restart.') })
  await until(() => seen.worker.length === 1)
  const secondWorker = registerWorker('fake/2')
  const interruptedOther = await submit({ repository: stranger, task: taskObject('Another running at the restart.') })
  const queued = await submit({ task: taskObject('Queued at the restart.') })
  await until(() => seen.worker.length === 2)
  assert.equal(seen.worker.length, 2)
  assert.deepEqual(seen.worker.map(request => request.work), [interrupted.work, interruptedOther.work])
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  secondWorker()
  await work.stop()
  for (const id of [interrupted.work, interruptedOther.work]) {
    const record = ledger.get(id)! as import('../src/record.ts').WorkRecord
    assert.equal(fold(record).view.status, 'running', 'a stopping Host records no terminal event')
    assert.equal(record.events.filter(event => event.type === 'dispatched').length, 1, 'a stopping Host starts nothing')
    assert.equal(fold(record).view.steps[0]!.attempts[0]!.status, 'cancelled')
  }
  await ctx.fiber.dispose()
  seen = { worker: [], check: [] }
  behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!, 'after-restart.txt') })
  // The Profile names another Check from this start on.
  const { run } = CHECK
  t.after(() => { CHECK.run = run })
  CHECK.run = 'node --test another'
  await start(1, [], false, undefined, 'fake/2')

  assert.equal((await every()).find(w => w.id === earlier.id)?.title, 'A pinned text Task.', 'a Work admitted before Task declarations is listed by the first line of its text')
  assert.equal(work.show(earlier.id)?.task, artifact.id)
  assert.equal(await read(work.show(earlier.id)?.task), 'A pinned text Task.\nWith more to do.')
  assert.deepEqual(work.show(done.id), done, 'a finished Work reads the same after a restart')
  const stopped = await finished(interrupted.work)
  assert.equal(stopped.status, 'succeeded', stopped.reason)
  assert.deepEqual(stopped.steps[0]!.attempts.map(attempt => [attempt.id, attempt.worker, attempt.status]), [
    [`${interrupted.work}.implement.1`, 'fake/1', 'cancelled'],
    [`${interrupted.work}.implement.2`, 'fake/2', 'succeeded'],
  ])
  assert.equal(seen.worker.find(request => request.work === interrupted.work)!.base!.commit, stopped.base!.commit)
  const stoppedOther = await finished(interruptedOther.work)
  assert.equal(stoppedOther.steps[0]?.attempts[0]?.status, 'cancelled', 'stop waits for every running outcome')
  assert.equal(stoppedOther.status, 'failed')
  assert.equal(stoppedOther.reason, 'step implement failed: no Worker is left for develop.implement: fake/2 (stopped with the Host)')
  assert.equal(stoppedOther.steps[0]!.attempts.length, 1)
  const resumed = await finished(queued.work)
  assert.equal(resumed.status, 'succeeded', 'a Work that had not started runs after the restart')
  assert.deepEqual(seen.worker.map((request) => request.work), [interrupted.work, queued.work])
  assert.deepEqual(seen.check.map((request) => request.check.run), [run, run], 'a Work keeps the Check it was admitted with')
  CHECK.run = run
  unregister.worker()
  unregister.worker = registerWorker()
  const again = await submit({ task: taskObject('Finished before the restart.') })
  assert.deepEqual({ work: again.work, status: again.status, duplicate: again.duplicate }, { work: done.id, status: 'succeeded', duplicate: true }, 'the request still finds its Work')

  // The retry bound is decided by the next Host, even when this stop ends Attempt 2.
  behave.worker = cancelOnStop
  const twice = await submit()
  await until(() => seen.worker.some(request => request.work === twice.work))
  await ctx.fiber.dispose()
  await start(1, [], false, undefined, 'fake/2')
  await until(() => seen.worker.some(request => request.attempt === `${twice.work}.implement.2`))
  // A waiting caller is answered in the turn that aborts its wait, before the event loop reaches any timer.
  const turn = () => new Promise<void>(done => setImmediate(done))
  const answered: string[] = []
  const gone = new AbortController()
  void work.wait(twice.work, 20, gone.signal).then(({ status }) => answered.push(`gone: ${status}`))
  void work.wait(twice.work, 20).then(({ status }) => answered.push(`held: ${status}`))
  await turn()
  assert.deepEqual(answered, [], 'both callers wait')
  gone.abort()
  await turn()
  assert.deepEqual(answered, ['gone: running'], 'a caller that left releases its own wait at once')
  const stop = work.stop()
  await turn()
  assert.deepEqual(answered, ['gone: running', 'held: running'], 'a stop answers the caller that still waits at once')
  await stop
  const stoppedTwice = ctx.storageDomain.get('system_work')!.table('work').get(twice.work)! as import('../src/record.ts').WorkRecord
  assert.equal(fold(stoppedTwice).view.status, 'running', 'a stopping Host must not finish even after the second cancellation')
  assert.equal(stoppedTwice.events.some(event => event.type === 'terminal'), false)
  await ctx.fiber.dispose()
  await start()
  const exhausted = await finished(twice.work)
  assert.equal(exhausted.status, 'failed')
  assert.equal(exhausted.reason, 'step implement failed: the Host is stopping')
  assert.equal(exhausted.steps[0]!.attempts.length, 2)

  // A stop waits for an admission in progress: here one held at its first write.
  behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!) })
  const { promise: gate, resolve: release } = Promise.withResolvers<void>()
  const putText = ctx.artifacts.putText.bind(ctx.artifacts)
  let held = false
  t.mock.method(ctx.artifacts, 'putText', async (input: Parameters<typeof putText>[0]) => {
    held = true
    await gate
    return putText(input)
  })
  const total = work.counts().total
  const admission = submit()
  await until(() => held)
  const recorded = work.stop().then(() => work.counts().total)
  setTimeout(release, 200)
  assert.equal(await recorded, total + 1, 'the Work is recorded when stop returns')
  const { work: admitted } = await admission
  t.mock.restoreAll()
  await ctx.fiber.dispose()
  await start()
  await finished(admitted)

  // A service stop signals the git child of a move too. This `git` does what it is asked, then waits to be killed.
  const bin = join(scratch, 'killed-git')
  const pid = join(bin, 'pid')
  const path = process.env.PATH
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  mkdirSync(bin)
  t.after(() => { process.env.PATH = path })
  for (const call of ['rev-parse --verify --quiet', 'update-ref']) {
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *'${call} refs/heads/system/'*) '${realGit}' "$@"; echo $$ > '${pid}.new'; mv '${pid}.new' '${pid}'; while [ -d '${bin}' ]; do sleep 0.05; done;; esac\nexec '${realGit}' "$@"\n`, { mode: 0o755 })
    process.env.PATH = `${bin}:${path}`
    const { work: cut } = await submit()
    await until(() => existsSync(pid))
    const stopped = work.stop()
    process.kill(Number(readFileSync(pid, 'utf8')), 'SIGTERM')
    await stopped
    const left = work.show(cut)!
    assert.deepEqual([left.status, left.reason], ['running', undefined], `git ${call} killed by the stop ends no Work`)
    await ctx.fiber.dispose()
    process.env.PATH = path
    rmSync(pid)
    await start()
    const carried = await finished(cut)
    assert.deepEqual([carried.status, carried.integration, carried.steps.map(step => step.attempts.length)], ['succeeded', { state: 'done', branch: `system/${cut}` }, [1, 1]], carried.reason)
  }

  // It signals the children of an Attempt and of a Check as well, before the Host has cancelled either.
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *'commit-tree '*) echo $$ > '${pid}.new'; mv '${pid}.new' '${pid}'; while [ -d '${bin}' ]; do sleep 0.05; done;; esac\nexec '${realGit}' "$@"\n`, { mode: 0o755 })
  const terminate = () => { process.kill(Number(readFileSync(pid, 'utf8')), 'SIGTERM'); rmSync(pid) }
  const succeeds = behave.worker
  const passes = behave.check
  const later = <T>(result: T) => { const { promise, resolve } = Promise.withResolvers<T>(); return { run: () => promise, end: () => resolve(result) } }
  const quota = later<WorkerResult>({ status: 'failed', reason: 'out of quota', unavailable: 'quota' })
  const verdict = later(undefined)
  const cases: { name: string; step: number; begin(): void; end(): void; left: [status: string, unavailable: string | undefined]; attempts: number[] }[] = [
    { name: 'the git that captures a finished change is killed', step: 0, begin: () => { process.env.PATH = `${bin}:${path}` }, end: terminate, left: ['cancelled', undefined], attempts: [2, 1] },
    { name: 'the command of the Check is killed', step: 1, begin: () => {
      behave.check = (request) => new Promise((done) => {
        const command = spawn('sleep', ['600'])
        command.once('exit', (exitCode, signal) => done(passing(request, { exitCode, signal })))
        writeFileSync(pid, String(command.pid))
      })
    }, end: terminate, left: ['cancelled', undefined], attempts: [1, 2] },
    // Under a name of its own: the tests after this one set the clock back, and fake/1 would still be out of quota there.
    { name: 'an Account runs out of quota', step: 0, begin: () => { unregister.worker(); unregister.worker = registerWorker('spent/1'); behave.worker = quota.run }, end: quota.end, left: ['failed', 'quota'], attempts: [2, 1] },
    { name: 'a Check passes', step: 1, begin: () => { behave.check = (request) => verdict.run().then(() => passing(request)) }, end: verdict.end, left: ['succeeded', undefined], attempts: [1, 1] },
  ]
  for (const { name, step, begin, end, left, attempts } of cases) {
    begin()
    const { work: id } = await submit()
    await until(() => work.show(id)!.steps[step]!.state === 'running' && (end !== terminate || existsSync(pid)))
    work.holdMoves()
    end()
    const attempt = () => work.show(id)!.steps[step]!.attempts[0]!
    await until(() => attempt().status !== 'running')
    assert.deepEqual([work.show(id)!.status, work.show(id)!.check?.verdict, attempt().status, attempt().unavailable], ['running', left[0] === 'succeeded' ? 'pass' : undefined, ...left], `${name}: ${attempt().reason}`)
    await ctx.fiber.dispose()
    process.env.PATH = path
    Object.assign(behave, { worker: succeeds, check: passes })
    await start(1, [], false, undefined, 'fake/2')
    const carried = await finished(id)
    assert.deepEqual([carried.status, carried.steps.map((one) => one.attempts.length)], ['succeeded', attempts], `${name}: ${carried.reason}`)
    await ctx.fiber.dispose()
    await start()
  }
})

test('the controller refuses wrong criterion IDs and keeps failed changes with unmet criteria before the Check', async () => {
  for (const status of ['unmet', 'blocked', 'worker-blocked'] as const) {
    const blockedReport = { ...report, status: status === 'worker-blocked' ? 'blocked' as const : 'done' as const, criteria: [{ ...report.criteria[0]!, status: status === 'worker-blocked' ? 'unmet' as const : status }] }
    behave.worker = async request => ({ status: status === 'worker-blocked' ? 'failed' : 'succeeded', reason: status === 'worker-blocked' ? 'the Worker is blocked: needs a decision' : undefined, report: blockedReport, change: await change(request.base!) })
    const view = await finished((await submit()).work)
    assert.equal(view.status, 'failed')
    assert.match(view.reason!, /blocked.*add-file/)
    if (status === 'worker-blocked') assert.match(view.steps[0]!.attempts[0]!.reason!, /needs a decision.*add-file/)
    assert.equal(view.candidate, undefined)
    assert.equal(view.check, undefined)
    assert.deepEqual(view.steps[0]!.attempts[0]!.report, blockedReport)
    const attempt = workView.parse(view).steps[0]!.attempts[0]!
    assert.equal(attempt.status, 'failed')
    assert.ok(attempt.change, 'work show names the failed Attempt’s change')
    assert.equal(view.reason, `step implement failed: ${status === 'worker-blocked' ? 'the Worker is blocked: needs a decision' : 'the Worker is blocked'}; criteria not met: add-file`)
    assert.equal(view.steps[1]!.attempts.length, 0)
    assert.equal(await branch(view.id), undefined)
    assert.deepEqual(view.integration, { state: 'pending' })
    assert.equal(seen.check.length, 0)
    if (status === 'unmet') {
      const kept = attempt.change
      behave.worker = async request => {
        assert.equal(request.base!.commit, kept.commit)
        const tree = join(scratch, 'resubmitted-worktree')
        await addWorktree(repo, tree, request.base!.commit)
        try {
          assert.equal(readFileSync(join(tree, 'added.txt'), 'utf8'), 'new\n')
        } finally { await removeWorktree(repo, tree) }
        return { status: 'succeeded', change: await change(request.base!, 'continued.txt') }
      }
      const receipt = await submit({ ref: kept.commit })
      assert.equal(receipt.base!.commit, kept.commit)
      assert.equal((await finished(receipt.work)).status, 'succeeded')
      seen.check = []
    }
  }
  behave.worker = async () => ({
    status: 'failed',
    reason: 'the Worker is blocked; could not capture the change: broken git',
    report: { ...report, criteria: [{ ...report.criteria[0]!, status: 'unmet' }] },
  })
  const captureFailed = await finished((await submit()).work)
  assert.equal(captureFailed.steps[0]!.attempts[0]!.reason, 'the Worker is blocked; could not capture the change: broken git; criteria not met: add-file')
  for (const [criteria, reason] of [
    [[{ ...report.criteria[0]!, id: 'unknown' }], /unknown.*add-file/],
    [[], /add-file.*missing/],
    [[...report.criteria, ...report.criteria], /add-file.*repeated/],
  ] as const) {
    behave.worker = async request => ({ status: 'succeeded', report: { ...report, criteria: [...criteria] }, change: await change(request.base!) })
    const view = await finished((await submit()).work)
    const attempt = view.steps[0]!.attempts[0]!
    assert.equal(attempt.status, 'failed')
    assert.match(attempt.reason!, reason)
    assert.equal(view.candidate, undefined)
  }
  assert.equal(seen.check.length, 0)
})

test('an earlier Host keeps its Attempt and resources until its port confirms stopped', { timeout: 300_000 }, async t => {
  const baseline = await finished((await submit()).work)
  const stored = ctx.storageDomain.get('system_work')!.table('work')
  const admission = (stored.get(baseline.id)! as import('../src/record.ts').WorkRecord).events[0]
  await ctx.fiber.dispose()
  for (const slots of [1, 3]) {
    await start(slots)
    // Seed a dispatch left by a killed Host, then reopen the same ledger.
    const orphan = `orphan-${slots}`
    const attempt = `${orphan}.implement.1`
    await ctx.storageDomain.get('system_work')!.table('work').put(orphan, { id: orphan, events: [
      { ...admission, at: '2020-01-01T00:00:00.000Z', key: orphan, request: orphan },
      { type: 'dispatched', at: '2020-01-01T00:00:01.000Z', step: 'implement', attempt, worker: 'missing', login: 'shared' },
    ] })
    const extra = `extra-${orphan}`
    const extraAttempt = `${extra}.implement.1`
    if (slots === 3) await ctx.storageDomain.get('system_work')!.table('work').put(extra, { id: extra, events: [
      { ...admission, at: '2020-01-01T00:00:00.000Z', key: extra, request: extra },
      { type: 'dispatched', at: '2020-01-01T00:00:01.000Z', step: 'implement', attempt: extraAttempt, worker: 'missing', login: 'shared' },
    ] })
    const held = slots === 3 ? [attempt, extraAttempt] : [attempt]
    await ctx.fiber.dispose()
    await start(slots)
    const independent = registerWorker('independent', ['brainstorm.idea', 'brainstorm.synthesis'])
    const other = await work.submit({ workflow: 'brainstorm', task: { title: orphan, goal: 'Independent prose' } })
    const sameRepo = await submit()
    let aliasRuns = 0
    let aliasQuotas = 0
    const sameLogin = work.registerWorker({ ref: 'shared-worker', login: 'shared', concurrency: slots === 3 ? 2 : 1, runtime: 'fake', capabilities: ['brainstorm.idea', 'brainstorm.synthesis', 'tier.economy'], run: async () => { aliasRuns++; return { status: 'succeeded', text: 'proposal' } }, quota: async () => { aliasQuotas++; return {} } })
    const loginWork = await work.submit({ workflow: 'brainstorm', tier: 'economy', task: { title: orphan, goal: 'Same login' } })
    assert.equal(work.show(orphan)?.steps[0]?.attempts[0]?.status, 'running')
    assert.deepEqual(work.capacity().unconfirmed.sort(), held.slice().sort())
    if (slots === 1) assert.match(work.show(sameRepo.work)?.waiting ?? '', /a slot: 1 of 1 taken/)
    assert.ok(!seen.worker.some(request => request.work === orphan || request.work === extra), 'no replacement starts before settlement')
    if (slots === 1) assert.match(work.show(other.work)?.waiting ?? '', /slot.*earlier Host/)
    if (slots === 3) {
      await until(() => seen.worker.some(request => request.work === other.work))
      assert.ok(seen.worker.some(request => request.work === other.work), 'an independent Work starts beside the orphan')
    }
    if (slots === 3) await Promise.all([finished(other.work), finished(sameRepo.work)])
    if (slots === 3) assert.match(work.show(loginWork.work)?.waiting ?? '', new RegExp(`Account: shared runs 2 of 2 Attempts.*${attempt}.*earlier Host`))
    assert.equal(aliasRuns, 0)
    assert.equal(aliasQuotas, 0)
    let mode: 'false' | 'throw' | 'nothing' | 'true' = 'false'
    let asked = 0
    let told: unknown
    const noSettle = work.registerWorker({ ref: 'missing', login: 'shared', concurrency: slots === 3 ? 2 : 1, runtime: 'fake', capabilities: [], run: async () => { throw new Error('never') } })
    assert.deepEqual(work.capacity().unconfirmed.sort(), held.slice().sort(), 'a port without settle holds its Attempt')
    noSettle()
    const port = work.registerWorker({ ref: 'missing', login: 'shared', concurrency: slots === 3 ? 2 : 1, runtime: 'fake', capabilities: [], run: async () => { throw new Error('never redispatch') }, settle: async (_, ended) => { asked++; told = ended; if (mode === 'throw') throw new Error('unconfirmed'); if (mode === 'nothing') return undefined as never; return mode === 'true' && (slots === 1 ? { reason: 'nothing was kept: a reason' } : { change: { commit: 'no commit' } } as object) } })
    await until(() => asked >= 1)
    assert.equal(work.show(orphan)?.steps[0]?.attempts[0]?.status, 'running', 'false keeps the Attempt')
    mode = 'throw'
    await until(() => asked >= 2)
    assert.equal(work.show(orphan)?.steps[0]?.attempts[0]?.status, 'running', 'throw keeps the Attempt')
    assert.equal(work.show(orphan)?.steps[0]?.attempts.length, 1)
    mode = 'nothing'
    const before = asked
    // One more ask than there are Attempts: an Attempt was asked about again after it had answered nothing.
    await until(() => asked > before + held.length)
    if (slots === 1) failWrites(t, { 'attempt-lost': 2 })
    mode = 'true'
    const lost = await finished(orphan)
    assert.equal(eventsOf(orphan).filter(type => type === 'attempt-lost').length, 1, 'a confirmation that is written late is recorded once')
    assert.equal(lost.status, 'succeeded', lost.reason)
    assert.deepEqual(lost.steps[0]!.attempts.map(one => [one.id, one.worker, one.status]), [
      [attempt, 'missing', 'lost'], [`${orphan}.implement.2`, 'fake/1', 'succeeded'],
    ])
    assert.match(lost.steps[0]!.attempts[0]!.reason!, slots === 1 ? /^the Host stopped while the Attempt was running; nothing was kept: a reason$/ : /; nothing was kept: the Worker answered with what does not fit: change\./)
    assert.equal(lost.steps[0]!.attempts[0]!.change, undefined)
    if (slots === 1) assert.deepEqual(told, { work: orphan, step: 'implement', base: baseline.base }, 'the port is told what the Attempt was made on')
    if (slots === 3) {
      const lostExtra = await finished(extra)
      assert.equal(lostExtra.steps[0]?.attempts[0]?.status, 'lost')
      assert.equal(lostExtra.status, 'succeeded', lostExtra.reason)
    }
    await finished(loginWork.work)
    assert.ok(aliasRuns > 0)
    port(); sameLogin(); independent()
    await finished(sameRepo.work)
    // Any prose failure here is ordinary fake output handling; its dispatch is what this test observes.
    await finished(other.work)
    await ctx.fiber.dispose()
  }
  await start(2)
  const checkOrphan = 'orphan-check'
  const checkAttempt = `${checkOrphan}.check.1`
  await ctx.storageDomain.get('system_work')!.table('work').put(checkOrphan, { id: checkOrphan, events: [
    { ...admission, at: '2020-01-01T00:00:00.000Z', key: checkOrphan, request: checkOrphan },
    { type: 'dispatched', at: '2020-01-01T00:00:01.000Z', step: 'implement', attempt: `${checkOrphan}.implement.1`, worker: 'fake/1' },
    { type: 'observed', at: '2020-01-01T00:00:02.000Z', step: 'implement', attempt: `${checkOrphan}.implement.1`, status: 'succeeded', change: baseline.candidate },
    { type: 'dispatched', at: '2020-01-01T00:00:03.000Z', step: 'check', attempt: checkAttempt },
  ] })
  await ctx.fiber.dispose()
  await start(2)
  const besideCheck = await submit({ repository: stranger })
  const sameRepository = await submit()
  await until(() => work.show(besideCheck.work)?.steps[0]?.state === 'succeeded')
  assert.equal(work.show(besideCheck.work)?.steps[0]?.state, 'succeeded', 'an orphan Check holds no Slot')
  assert.match(work.show(besideCheck.work)?.waiting ?? '', new RegExp(`a Check: 1 of 1 running.*${checkAttempt}.*earlier Host`))
  await until(() => work.show(sameRepository.work)?.steps[0]?.state === 'succeeded')
  assert.match(work.show(sameRepository.work)?.waiting ?? '', /a Check: 1 of 1 running/)
  assert.deepEqual(work.capacity().unconfirmed, [checkAttempt])
  assert.equal(work.show(checkOrphan)?.steps[1]?.attempts.length, 1)
  assert.equal(work.show(checkOrphan)?.check, undefined)
  unregister.check()
  // A runner whose two other Checks come back to this machine while the orphan may still run on it.
  const waiting = Promise.withResolvers<void>()
  let asking = 0
  let tooSoon = 0
  unregister.check = work.registerCheck({ elsewhere: 2, run: async request => {
    seen.check.push(request)
    const place = request.hostPlace!(request.signal)
    if (++asking === 2) setImmediate(waiting.resolve)
    const leave = await place
    if (work.capacity().unconfirmed.length) tooSoon++
    leave()
    if (request.work === checkOrphan) {
      assert.equal(request.attempt, `${checkOrphan}.check.2`)
      assert.deepEqual(request.subject, baseline.candidate)
      assert.equal(work.show(checkOrphan)?.check, undefined, 'the lost Check produced no Verdict')
    }
    return behave.check(request)
  }, settle: async attempt => {
    await waiting.promise
    return attempt === checkAttempt
  } })
  const lostCheck = await finished(checkOrphan)
  assert.equal(tooSoon, 0, 'no Check gets the place that a Check of an earlier Host may still hold')
  assert.equal(lostCheck.steps[1]?.attempts[0]?.status, 'lost')
  assert.equal(lostCheck.status, 'succeeded', lostCheck.reason)
  assert.equal(lostCheck.check?.subject, baseline.candidate!.commit)
  assert.deepEqual(lostCheck.steps[1]!.attempts.map(one => [one.id, one.status]), [[checkAttempt, 'lost'], [`${checkOrphan}.check.2`, 'succeeded']])
  await Promise.all([finished(besideCheck.work), finished(sameRepository.work)])

  // A text Attempt: its port is told so, and a change it answered with all the same is not recorded.
  registerWorker('independent', ['brainstorm.idea', 'brainstorm.synthesis'])
  const prose = await work.submit({ workflow: 'brainstorm', task: { title: 'An orphan text', goal: 'Prose' } })
  const { events: [asText] } = ctx.storageDomain.get('system_work')!.table('work').get(prose.work)! as import('../src/record.ts').WorkRecord
  const textAttempt = 'orphan-text.idea-a.1'
  await ctx.storageDomain.get('system_work')!.table('work').put('orphan-text', { id: 'orphan-text', events: [
    { ...asText, at: '2020-01-01T00:00:00.000Z', key: 'orphan-text', request: 'orphan-text' },
    { type: 'dispatched', at: '2020-01-01T00:00:01.000Z', step: 'idea-a', attempt: textAttempt, worker: 'prose' },
  ] })
  await ctx.fiber.dispose()
  await start(2, [], false, undefined, 'fake/1', undefined, false)
  let told: unknown
  work.registerWorker({ ref: 'prose', runtime: 'fake', capabilities: [], run: async () => { throw new Error('never redispatch') }, settle: async (_, ended) => { told = ended; return { change: baseline.candidate! } } })
  await new Promise((done) => setTimeout(done, 100))
  assert.equal(told, undefined, 'before every row is mounted no port is asked')
  work.rowsMounted()
  await until(() => work.show('orphan-text')?.steps[0]?.attempts[0]?.status === 'lost')
  assert.deepEqual([told, work.show('orphan-text')!.steps[0]!.attempts[0]!.change], [{ work: 'orphan-text', step: 'idea-a', produces: 'text' }, undefined])
  await ctx.fiber.dispose()
  await start()
  // Both text Works end here: left open, they would take the brainstorm Workers of the tests after this one.
  t.after(registerWorker('independent', ['brainstorm.idea', 'brainstorm.synthesis']))
  await Promise.all([finished('orphan-text'), finished(prose.work)])
})

test('a step goes to the Account with the most headroom, then the Worker used least recently, passes over one that is out of quota, and fails when none is left', { timeout: 300_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T00:00:00.000Z') })
  const second = registerWorker('fake/2', ['develop.implement', 'tier.economy'])
  const succeed = behave.worker
  const attempts = (view: WorkView) => view.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.status, attempt.unavailable])
  const run = async (over: Partial<Input<'work.submit'>> = {}) => finished((await submit(over)).work)
  const reading = (percentUsed: number, resetsAt = '2026-12-21T06:00:00.000Z') => ({ observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed, resetsAt } } })

  const untiered = [await run(), await run()]
  assert.equal(new Set(untiered.map((view) => attempts(view)[0]![0])).size, 2, 'two Works in a row use two Workers')
  assert.equal(untiered.some((view) => 'tier' in view), false, 'a Work submitted without a tier has no tier in its view')
  assert.deepEqual(work.workers().map((worker) => worker.state), ['blind', 'blind'], 'a Worker with no reading is blind')
  // A tier narrows the choice to the Workers that offer it, whoever's turn it is, and the Worker is told the tier.
  for (const _ of [1, 2]) {
    const view = await run({ tier: 'economy' })
    assert.deepEqual(attempts(view), [['fake/2', 'succeeded', undefined]])
    assert.equal(view.tier, 'economy', 'the view shows the tier the Work was submitted with')
  }
  assert.equal(seen.worker.at(-1)!.tier, 'economy')
  await assert.rejects(submit({ tier: 'frontier' }), refused(/no Worker with develop.implement, tier.frontier is ready/))

  // A reading a result carries ranks the next Work: the Worker with less headroom is passed over.
  behave.worker = async (request, ref) => ({ ...(await succeed(request, ref)), quota: reading(ref === 'fake/1' ? 60 : 20) })
  await run()
  await run({ tier: 'economy' })
  assert.deepEqual(work.workers().map((worker) => [worker.state, worker.quota?.windows.five_hour?.percentUsed]), [['headroom', 60], ['headroom', 20]])
  for (const _ of [1, 2]) assert.equal(attempts(await run())[0]![0], 'fake/2', 'the one with more headroom is chosen, not the one used least recently')

  // A Worker that can be asked is asked before the first step is routed, and not again within ten minutes.
  let asked = 0
  let hold: Promise<void> | undefined
  /** What a question waits for before it is answered. */
  let slow: Promise<void> | undefined
  let answer: Awaited<ReturnType<NonNullable<Worker['quota']>>> = { quota: reading(5) }
  /** The reading that an Attempt of it brings. */
  let carried: Pick<WorkerResult, 'quota'> = {}
  // Under a name of its own: earlier tests recorded Attempts of the others later than this clock.
  const askable = () => work.registerWorker({
    ref: 'probed/1',
    runtime: 'fake',
    login: 'three',
    concurrency: 2,
    capabilities: ['develop.implement', 'tier.frontier'],
    run: async (request) => { await hold; return { ...(await succeed(request, 'probed/1')), report, ...carried } },
    quota: async () => { asked++; await slow; return answer },
  })
  const third = askable()
  assert.equal(attempts(await run())[0]![0], 'probed/1', 'the asked Worker has the most headroom')
  assert.equal(asked, 1)
  await run()
  assert.equal(asked, 1, 'fresh knowledge is not asked again')
  t.mock.timers.tick(10 * 60_000 + 1)
  await run()
  assert.equal(asked, 2, 'stale knowledge is asked again')

  // A Worker over the ceiling is asked again after thirty minutes, not sooner, so an early reset is seen days before the announced one.
  const minutes = (count: number) => t.mock.timers.tick(count * 60_000)
  const routed = async () => {
    const before = asked
    const worker = attempts(await run())[0]![0]
    const { state, until } = work.workers().find((one) => one.ref === 'probed/1')!
    return { asked: asked - before, worker, state, until }
  }
  const nextWeek = '2026-12-28T00:00:00.000Z'
  const over = { get quota() { return reading(90, nextWeek) } }
  answer = over
  minutes(10)
  assert.deepEqual(await routed(), { asked: 1, worker: 'fake/2', state: 'over', until: nextWeek })
  answer = { quota: reading(5) }
  t.mock.timers.tick(30 * 60_000 - 1)
  assert.deepEqual(await routed(), { asked: 0, worker: 'fake/2', state: 'over', until: nextWeek }, 'knowledge under thirty minutes old is not asked again')
  t.mock.timers.tick(1)
  assert.deepEqual(await routed(), { asked: 1, worker: 'probed/1', state: 'headroom', until: undefined }, 'the early reset is seen and the Worker takes the step')

  // Still over, out of quota or no answer: the Worker stays over, and the next question waits another thirty minutes.
  answer = over
  minutes(10)
  assert.equal((await routed()).state, 'over')
  for (const still of [over, {}, { unavailable: 'quota' }] as const) {
    answer = still
    minutes(30)
    const stays = { worker: 'fake/2', state: 'over', until: nextWeek }
    assert.deepEqual(await routed(), { asked: 1, ...stays }, `asked again: ${JSON.stringify(still)}`)
    assert.deepEqual(await routed(), { asked: 0, ...stays }, `not asked twice: ${JSON.stringify(still)}`)
  }

  // A reset that comes sooner than thirty minutes is not waited past.
  const soon = new Date(Date.now() + 35 * 60_000).toISOString()
  answer = { quota: reading(90, soon) }
  minutes(30)
  assert.deepEqual(await routed(), { asked: 1, worker: 'fake/2', state: 'over', until: soon })
  answer = { quota: reading(5) }
  minutes(5)
  assert.deepEqual(await routed(), { asked: 1, worker: 'probed/1', state: 'headroom', until: undefined }, 'asked as soon as the window has reset')

  // `status` names an Account whose probe said signed out until a later probe or Attempt of it succeeds, also once its rest is over.
  const hostOf = () => ({ home, root: home, readiness: { ready: true, rows: [] }, sandbox: {}, settings: { pendingRestart: [] }, schedules: [], work })
  const signedOut = async () => {
    return [work.workers().find((one) => one.ref === 'probed/1')!.state, (await status(hostOf(), 24)).operator.signedOut.items.map(({ account, since }) => [account, since])]
  }
  answer = { unavailable: 'signed-out' }
  minutes(11)
  const since = new Date().toISOString()
  const named = [['probed/1', since]]
  assert.equal((await routed()).worker, 'fake/2')
  assert.deepEqual(await signedOut(), ['signed-out', named])
  minutes(11)
  assert.deepEqual(await signedOut(), ['blind', named], 'the rest is over, and nobody signed in')
  await routed()
  assert.deepEqual(await signedOut(), ['signed-out', named], 'the time is of the first probe that said so')
  answer = {}
  minutes(21)
  assert.equal((await routed()).asked, 1)
  assert.deepEqual((await signedOut())[1], named, 'a probe without an answer shows no sign-in')
  answer = { ...over, unavailable: 'quota' }
  minutes(11)
  assert.equal((await routed()).worker, 'fake/2')
  assert.deepEqual(await signedOut(), ['over', []], 'a probe that gives a reading shows a login that works, without an Attempt')
  third()

  // An overloaded answer opens the step for the next Worker, and the Worker rests for ten minutes, keeping its reading.
  behave.worker = async (request, ref) => (ref === 'fake/2' ? { status: 'failed', reason: 'the website returned HTTP 503', unavailable: 'overloaded' } : succeed(request, ref))
  const rested = await run()
  assert.deepEqual([rested.status, attempts(rested)], ['succeeded', [['fake/2', 'failed', 'overloaded'], ['fake/1', 'succeeded', undefined]]])
  const resting = work.workers()[1]!
  assert.deepEqual([resting.state, resting.until, resting.quota?.windows.five_hour?.percentUsed], ['resting', new Date(Date.now() + 10 * 60_000).toISOString(), 20])
  behave.worker = async () => ({ status: 'failed', reason: 'the website returned HTTP 502', unavailable: 'overloaded' })
  // With every Worker resting the Work waits for the first one back, holding neither the one Slot nor the Account.
  minutes(1)
  const { work: waits } = await submit()
  const back = `the Worker fake/2 for step implement, until ${resting.until}`
  await until(() => work.show(waits)!.status !== 'running' || work.show(waits)!.waiting === back)
  assert.equal(work.show(waits)!.waiting, back, work.show(waits)!.reason)
  const meanwhile = new Set<string | undefined>()
  const beside = work.registerWorker({ ref: 'beside/1', login: 'fake/2', runtime: 'fake', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: async () => (meanwhile.add(work.show(waits)!.waiting), { status: 'succeeded', text: 'An idea.' }) })
  assert.equal((await finished((await work.submit({ task: { title: 'Idea', goal: 'Beside a waiting Work.' }, workflow: 'brainstorm' })).work)).status, 'succeeded')
  beside()
  assert.deepEqual([work.capacity().slots, [...meanwhile]], [1, [back]], 'while the one Slot is taken the Work still says what it waits for')
  // Each Worker is asked once more when it is back, and no third time.
  minutes(9)
  wakeLane()
  await until(() => work.show(waits)!.waiting?.startsWith('the Worker fake/1 for step implement') === true)
  minutes(1)
  wakeLane()
  await until(() => work.show(waits)!.waiting?.startsWith('the Worker fake/2 for step implement') === true)
  minutes(19)
  wakeLane()
  const twice = await finished(waits)
  assert.deepEqual(attempts(twice), ['fake/1', 'fake/2', 'fake/1', 'fake/2'].map((ref) => [ref, 'failed', 'overloaded']))
  assert.match(twice.reason ?? '', /no Worker is left for develop.implement: fake\/1 \(overloaded\), fake\/2 \(overloaded\)$/)
  minutes(40)
  assert.deepEqual(work.workers().map((worker) => worker.state), ['headroom', 'headroom'], 'after their rest the Workers are ranked by their readings again')

  // Out of quota makes the Worker over for the next Work, whatever its reading said.
  // The next Worker is given the change the cut-off Attempt kept, beside the same base.
  const given: (string | undefined)[][] = []
  let kept: string | undefined
  behave.worker = async (request, ref) => {
    given.push([request.base!.commit, request.kept])
    if (ref !== 'fake/2') return { ...(await succeed(request, ref)), quota: reading(60) }
    const cut = await change(request.base!, 'half.txt')
    kept = cut.commit
    return { status: 'failed', reason: 'the Account is out of quota', unavailable: 'quota', quota: reading(10), change: cut }
  }
  const moved = await run()
  assert.deepEqual(given, [[moved.base!.commit, undefined], [moved.base!.commit, kept]])
  assert.deepEqual(workView.parse(moved).steps[0]!.attempts.map((attempt) => [attempt.change?.commit, attempt.startedFrom]), [[kept, undefined], [undefined, kept]])
  assert.notEqual(moved.candidate?.commit, kept)
  assert.deepEqual([moved.status, attempts(moved)], ['succeeded', [['fake/2', 'failed', 'quota'], ['fake/1', 'succeeded', undefined]]], 'the same Work goes on with the next Worker')
  const states = work.workers()
  assert.deepEqual(states.map((worker) => [worker.ref, worker.state]), [['fake/1', 'headroom'], ['fake/2', 'over']])
  assert.equal(states[1]!.until, new Date(Date.now() + 80 * 60_000).toISOString())
  assert.deepEqual(attempts(await run()), [['fake/1', 'succeeded', undefined]], 'a Worker out of quota takes no step although its reading said headroom')

  // Every capable Worker over past the hour, or signed out: the Work fails and the reason names each.
  behave.worker = async (_request, ref) => (ref === 'fake/1' ? { status: 'failed', reason: 'out of quota', unavailable: 'quota', quota: reading(100, new Date(Date.now() + 2 * 60 * 60_000).toISOString()) } : { status: 'failed', reason: 'signed out', unavailable: 'signed-out' })
  const none = await run()
  assert.equal(none.status, 'failed')
  assert.match(none.reason ?? '', /^step implement failed: no Worker is left for develop.implement: fake\/1 \(out of quota\), fake\/2 \(over the 80% ceiling until 2026-12-21T[0-9:.]+Z\)$/)
  minutes(6 * 60)
  assert.deepEqual(attempts(await run()).map((attempt) => attempt[2]).sort(), ['quota', 'signed-out'], 'past the reset and the rest both are chosen again')
  assert.deepEqual(work.workers().map((worker) => worker.state), ['over', 'signed-out'])
  assert.match((await run()).reason ?? '', /fake\/1 \(over the 80% ceiling until .+\), fake\/2 \(signed out\)$/)
  second()

  await ctx.fiber.dispose()
  await start(3)
  unregister.worker()

  // An Attempt that ends well after the probe shows a login that works; the next probe that says signed out counts from its own time.
  answer = { quota: reading(5) }
  behave.worker = succeed
  const others = [askable(), registerWorker('fake/2')]
  let letGo = () => {}
  hold = new Promise((done) => { letGo = done })
  const lasting = (await submit()).work
  await until(() => work.show(lasting)!.steps[0]!.attempts.length === 1)
  answer = { unavailable: 'signed-out' }
  minutes(11)
  const again = new Date().toISOString()
  assert.equal((await routed()).worker, 'fake/2')
  assert.deepEqual((await signedOut())[1], [['probed/1', again]])
  minutes(1)
  letGo()
  assert.equal((await finished(lasting)).status, 'succeeded')
  assert.deepEqual(await signedOut(), ['blind', []])
  minutes(11)
  await routed()
  assert.deepEqual((await signedOut())[1], [['probed/1', new Date().toISOString()]])

  // `status` gives the time of the first question since the last reading that brought neither a reading nor a refusal, while the Account is blind.
  const unread = async () => {
    const { state, noReadingSince } = (await status(hostOf(), 24)).accounts.items.find(({ account }) => account === 'probed/1')!
    return [state, noReadingSince]
  }
  const inMinutes = (count: number) => ({ quota: reading(5, new Date(Date.now() + count * 60_000).toISOString()) })
  minutes(11)
  assert.deepEqual(await unread(), ['blind', undefined], 'a refusal is an answer')
  answer = inMinutes(15)
  assert.equal((await routed()).state, 'headroom')
  answer = {}
  minutes(11)
  const unreadSince = new Date().toISOString()
  assert.equal((await routed()).asked, 1)
  assert.deepEqual(await unread(), ['headroom', undefined], 'the last reading still counts')
  minutes(11)
  assert.equal((await routed()).asked, 1)
  assert.deepEqual(await unread(), ['blind', unreadSince])
  // Only this Account offers the tier. An Attempt that ends well without a reading leaves the time; one that brings a reading ends it.
  await run({ tier: 'frontier' })
  assert.deepEqual(await unread(), ['blind', unreadSince])
  carried = inMinutes(5)
  await run({ tier: 'frontier' })
  carried = {}
  minutes(6)
  await run({ tier: 'frontier' })
  assert.deepEqual(await unread(), ['blind', undefined], 'an Attempt is no question')
  // An Attempt brings a reading while a question is out that then gets no answer: that question was asked before the last reading.
  hold = new Promise((done) => { letGo = done })
  const reads = (await submit({ tier: 'frontier' })).work
  await until(() => work.show(reads)!.steps[0]!.attempts.length === 1)
  minutes(11)
  let giveUp = () => {}
  slow = new Promise((done) => { giveUp = done })
  const before = asked
  const asks = (await submit({ tier: 'frontier' })).work
  await until(() => asked > before)
  minutes(1)
  carried = inMinutes(5)
  letGo()
  await until(() => work.workers().find((one) => one.ref === 'probed/1')!.state === 'headroom')
  carried = {}
  giveUp()
  for (const id of [reads, asks]) assert.equal((await finished(id)).status, 'succeeded')
  minutes(6)
  assert.deepEqual(await unread(), ['blind', undefined], 'the reading came after the question was asked')
  minutes(5)
  const nextUnread = new Date().toISOString()
  assert.equal((await routed()).asked, 1)
  assert.deepEqual(await unread(), ['blind', nextUnread], 'the next question without an answer gives its own time')
  // The time leaves with its Worker.
  for (const gone of others) gone()
  const anew = askable()
  assert.deepEqual(await unread(), ['blind', undefined])
  anew()

  // Of two Accounts, the step goes to the one running fewer Attempts, then to the one with more headroom; a full one is passed over.
  const held = new Map<string, () => void>()
  behave.worker = async (request, ref) => {
    await new Promise<void>((done) => { held.set(request.work, done); request.signal.addEventListener('abort', () => done(), { once: true }) })
    return succeed(request, ref)
  }
  const roomy = (ref: string, percentUsed: number, concurrency: number) => work.registerWorker({ ref, runtime: 'fake', capabilities: ['develop.implement'], concurrency, run: (request) => behave.worker(request, ref).then((result) => ({ ...result, report })), quota: async () => ({ quota: reading(percentUsed) }) })
  for (const [limits, expected, why] of [
    [[2, 2], ['fake/1', 'fake/2', 'fake/1'], 'one running on the first sends the next to the second; one each sends it back to the first'],
    [[1, 3], ['fake/1', 'fake/2', 'fake/2'], 'one each, the first with more headroom is full: the step goes to the second'],
  ] as const) {
    held.clear()
    const receipts: string[] = []
    const removes = [roomy('fake/1', 10, limits[0]), roomy('fake/2', 50, limits[1])]
    try {
      const chosen: string[] = []
      for (let n = 1; n <= 3; n++) {
        const receipt = await submit()
        receipts.push(receipt.work)
        await until(() => held.size === n)
        chosen.push(work.show(receipt.work)!.steps[0]!.attempts[0]!.worker!)
      }
      assert.deepEqual(chosen, expected, why)
    } finally {
      for (const release of held.values()) release()
      for (const id of receipts) await finished(id)
      removes.forEach((remove) => remove())
    }
  }
})

test('a step waits for the first Worker back within 60 minutes of the time it became ready, over a restart too, and fails at once when none is', { timeout: 300_000 }, async (t) => {
  await ctx.fiber.dispose()
  await start(2)
  const { promise: gate, resolve: release } = Promise.withResolvers<void>()
  t.after(async () => { release(); await ctx.fiber.dispose(); await start() })
  unregister.worker()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T00:00:00.000Z') })
  const succeed = behave.worker
  const minutes = (count: number) => t.mock.timers.tick(count * 60_000)
  const inMs = (ms: number) => new Date(Date.now() + ms).toISOString()
  const reading = (percentUsed: number, resetsAt?: string) => ({ observedAt: inMs(0), windows: { five_hour: { percentUsed, ...(resetsAt === undefined ? {} : { resetsAt }) } } })
  const quotas: Record<string, ReturnType<typeof reading>> = {}
  /** What a Worker answers instead of its reading while it is set, and how often each was asked. */
  const outs: Record<string, Awaited<ReturnType<NonNullable<Worker['quota']>>> | undefined> = {}
  const asks: Record<string, number> = {}
  const port = (ref: string, quota: ReturnType<typeof reading>, concurrency = 1, capabilities = ['develop.implement']) => {
    quotas[ref] = quota
    return work.registerWorker({ ref, runtime: 'fake', concurrency, capabilities, quota: async () => { asks[ref] = (asks[ref] ?? 0) + 1; return outs[ref] ?? { quota: quotas[ref]! } }, run: (request) => behave.worker(request, ref).then((result) => ({ ...result, report })) })
  }
  const attempts = (view: WorkView) => view.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.unavailable])
  /** The Work once it says it waits for this; one that ended instead fails here with its reason. */
  const says = async (id: string, said: string) => {
    for (let waited = 0; work.show(id)!.status === 'running' && work.show(id)!.waiting !== said && waited < 5000; waited += 10) await new Promise((done) => setTimeout(done, 10))
    const { status, waiting, reason } = work.show(id)!
    assert.deepEqual({ status, waiting, reason }, { status: 'running', waiting: said, reason: undefined })
  }
  /** A pass begun 1 ms before `time`, in which the clock moves on to it at reading number `reads`: wherever that is, no decision may fall between two times. */
  const passAcross = async (time: string, reads: number) => {
    t.mock.timers.setTime(Date.parse(time) - 1)
    const read = Date.now
    let left = reads
    Date.now = () => { if (--left === 0) t.mock.timers.tick(1); return read() }
    try {
      wakeLane()
      await new Promise((done) => setTimeout(done, 20))
    } finally { Date.now = read }
    t.mock.timers.setTime(Date.parse(time))
  }
  const waitsFor = (id: string, ref: string, time: string) => says(id, `the Worker ${ref} for step implement, until ${time}`)

  // Over the ceiling: the first reset counts, and a timer of the controller's own starts the step then, also while the
  // Account that is back later runs an Attempt.
  const reset = inMs(300)
  let remove = [port('later/1', reading(90, inMs(30 * 60_000))), port('first/1', reading(90, reset))]
  const over = (await submit()).work
  await waitsFor(over, 'first/1', reset)
  let looks = 0
  const holder = work.registerWorker({ ref: 'holder/1', login: 'later/1', runtime: 'fake', get concurrency() { looks += 1; return 1 }, capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: async () => { await gate; return { status: 'succeeded', text: 'An idea.' } } })
  const held = (await work.submit({ task: { title: 'Idea', goal: 'Hold later/1.' }, workflow: 'brainstorm' })).work
  await until(() => work.show(held)!.steps[0]!.state === 'running')
  await waitsFor(over, 'first/1', reset)
  await new Promise((done) => setTimeout(done, 100))
  quotas['first/1'] = reading(5)
  t.mock.timers.tick(300)
  assert.deepEqual(attempts(await finished(over)), [['first/1', undefined]])
  assert.equal(work.show(held)!.steps[0]!.state, 'running')

  // later/1 is back and still busy: another Worker takes the step at its own return, whether the controller read that
  // return in its last pass or in an earlier one.
  remove[1]!()
  minutes(30)
  const heldUp = async () => {
    const { work: id } = await submit()
    await says(id, 'an Account: later/1 runs 1 of 1 Attempts')
    return id
  }
  for (const passes of [1, 2]) {
    const idle = port('idle/1', reading(90, inMs(300)))
    const id = await heldUp()
    if (passes === 2) wakeLane()
    await new Promise((done) => setTimeout(done, 100))
    quotas['idle/1'] = reading(5)
    t.mock.timers.tick(300)
    assert.deepEqual(attempts(await finished(id)), [['idle/1', undefined]])
    idle()
  }
  for (let reads = 1; reads <= 6; reads++) {
    const time = inMs(60_000)
    const idle = port('idle/1', reading(90, time))
    const id = await heldUp()
    await new Promise((done) => setTimeout(done, 20))
    quotas['idle/1'] = reading(5)
    await passAcross(time, reads)
    assert.deepEqual(attempts(await finished(id)), [['idle/1', undefined]], `the clock moves at reading ${reads}`)
    idle()
  }
  // Until a return further off than one timer can be set the controller rests: it looks at no Account again.
  remove.push(port('month/1', reading(90, inMs(30 * 24 * 60 * 60_000))))
  const rests = await heldUp()
  await new Promise((done) => setTimeout(done, 100))
  const before = looks
  await new Promise((done) => setTimeout(done, 100))
  assert.equal(looks, before, 'no pass is started while the step waits')
  release()
  assert.deepEqual(attempts(await finished(rests)), [['later/1', undefined]])
  await finished(held)
  holder()
  remove.forEach((one) => one())

  // A Worker back in the middle of a pass is asked its quota and gets the step, wherever in the pass that is.
  for (let reads = 1; reads <= 6; reads++) {
    const time = inMs(60_000)
    const edge = port('edge/1', reading(90, time))
    const { work: id } = await submit()
    await waitsFor(id, 'edge/1', time)
    quotas['edge/1'] = reading(5)
    await passAcross(time, reads)
    const view = await finished(id)
    assert.deepEqual([view.status, view.reason, attempts(view)], ['succeeded', undefined, [['edge/1', undefined]]], `the clock moves at reading ${reads}`)
    assert.equal(work.workers()[0]!.state, 'headroom', `asked before the step was given, the clock moving at reading ${reads}`)
    edge()
  }

  // Back after 60 minutes to the millisecond is waited for, and a stand-by that can take the step now gets it now.
  const hour = inMs(60 * 60_000)
  remove = [port('hour/1', reading(90, hour))]
  const taken = (await submit()).work
  await waitsFor(taken, 'hour/1', hour)
  remove.push(registerWorker('standby/1', ['other'], ['develop.implement']))
  assert.deepEqual(attempts(await finished(taken)), [['standby/1', undefined]])
  remove.forEach((one) => one())

  // A return after that, or one nobody can say, is not.
  const late = inMs(60 * 60_000 + 1)
  remove = [port('late/1', reading(90, late)), port('unknown/1', reading(90))]
  assert.equal((await finished((await submit()).work)).reason, `step implement failed: no Worker is left for develop.implement: late/1 (over the 80% ceiling until ${late}), unknown/1 (over the 80% ceiling)`)
  remove.forEach((one) => one())

  // A rest after the wait starts no new hour: it ends 65 minutes after the step became ready.
  const most = inMs(55 * 60_000)
  remove = [port('again/1', reading(90, most))]
  const bounded = (await submit()).work
  await waitsFor(bounded, 'again/1', most)
  behave.worker = async () => ({ status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' })
  quotas['again/1'] = reading(5)
  minutes(55)
  wakeLane()
  const ended = await finished(bounded)
  assert.deepEqual([ended.reason, attempts(ended)], ['step implement failed: no Worker is left for develop.implement: again/1 (overloaded)', [['again/1', 'overloaded']]])
  remove.forEach((one) => one())

  // A Worker never asked for the step comes before one that is back, whatever the headroom and the Attempts each runs.
  const { promise: busyGate, resolve: free } = Promise.withResolvers<void>()
  remove = [port('back/1', reading(5)), work.registerWorker({ ref: 'beside/1', login: 'never/1', runtime: 'fake', concurrency: 2, capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: async (request) => { if (request.step === 'idea-a') await busyGate; return { status: 'succeeded', text: 'An idea.' } } })]
  behave.worker = async (request, ref) => ref === 'back/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : succeed(request, ref)
  try {
    const { work: beside } = await work.submit({ task: { title: 'Idea', goal: 'One Attempt on never/1.' }, workflow: 'brainstorm' })
    await until(() => work.show(beside)!.steps[1]!.state === 'succeeded')
    const back = inMs(10 * 60_000)
    const { work: open } = await submit()
    await waitsFor(open, 'back/1', back)
    minutes(10)
    remove.push(port('never/1', reading(60), 2))
    assert.deepEqual(attempts(await finished(open)), [['back/1', 'overloaded'], ['never/1', undefined]])
    assert.equal(work.show(beside)!.steps[0]!.state, 'running', 'never/1 ran an Attempt all the while')
    free()
    await finished(beside)
  } finally { free() }
  remove.forEach((one) => one())

  // Out of quota with a reset that has passed: the Account rests, and neither this Work nor the next fails at once. The
  // first is given to it once more and no third time.
  remove = [port('passed/1', reading(5))]
  behave.worker = async () => ({ status: 'failed', reason: 'out of quota', unavailable: 'quota', quota: reading(100, inMs(0)) })
  const spent = (await submit()).work
  await waitsFor(spent, 'passed/1', inMs(10 * 60_000))
  // Admitted a minute later, so that the first Work has the first turn.
  minutes(1)
  const next = (await submit()).work
  await waitsFor(next, 'passed/1', inMs(9 * 60_000))
  minutes(9)
  wakeLane()
  const failed = await finished(spent)
  assert.deepEqual([failed.reason, attempts(failed)], ['step implement failed: no Worker is left for develop.implement: passed/1 (out of quota)', [['passed/1', 'quota'], ['passed/1', 'quota']]])
  await waitsFor(next, 'passed/1', inMs(20 * 60_000))
  behave.worker = succeed
  minutes(20)
  wakeLane()
  assert.deepEqual(attempts(await finished(next)), [['passed/1', undefined]])
  remove.forEach((one) => one())

  // Out of quota without a return, asked before the known one: that one stands. At that time the service still names it:
  // the Account rests, its second failure in a row, past the hour.
  for (const lags of [false, true]) {
    const known = inMs(50 * 60_000)
    remove = [port('kept/1', reading(90, known))]
    asks['kept/1'] = 0
    const { work: id } = await submit()
    await waitsFor(id, 'kept/1', known)
    outs['kept/1'] = { unavailable: 'quota' }
    minutes(31)
    wakeLane()
    await until(() => asks['kept/1'] === 2)
    await waitsFor(id, 'kept/1', known)
    outs['kept/1'] = lags ? { unavailable: 'quota', quota: reading(100, known) } : undefined
    quotas['kept/1'] = reading(5)
    minutes(19)
    wakeLane()
    if (lags) {
      assert.match((await finished(id)).reason!, new RegExp(`kept/1 \\(over the \\d+% ceiling until ${inMs(20 * 60_000)}\\)$`))
      outs['kept/1'] = undefined
      minutes(20)
      assert.deepEqual(attempts(await finished((await submit()).work)), [['kept/1', undefined]])
    } else assert.deepEqual(attempts(await finished(id)), [['kept/1', undefined]])
    remove.forEach((one) => one())
  }

  // So does the return one Attempt named, when another of the same Account ends out of quota without one.
  const shared = inMs(40 * 60_000)
  const ends = [Promise.withResolvers<WorkerResult>(), Promise.withResolvers<WorkerResult>()]
  let begun = 0
  behave.worker = () => ends[begun++]!.promise
  remove = [port('shared/1', reading(5), 2)]
  try {
    const pair = [(await submit()).work]
    await until(() => begun === 1)
    pair.push((await submit()).work)
    await until(() => begun === 2)
    ends[0]!.resolve({ status: 'failed', reason: 'out of quota', unavailable: 'quota', quota: reading(100, shared) })
    await waitsFor(pair[0]!, 'shared/1', shared)
    ends[1]!.resolve({ status: 'failed', reason: 'out of quota', unavailable: 'quota' })
    await waitsFor(pair[1]!, 'shared/1', shared)
    behave.worker = succeed
    minutes(40)
    wakeLane()
    for (const id of pair) assert.deepEqual(attempts(await finished(id)), [['shared/1', 'quota'], ['shared/1', undefined]])
  } finally { ends.forEach(({ resolve }) => resolve({ status: 'failed', reason: 'the test is over' })) }
  remove.forEach((one) => one())

  // Asked for its quota, an overloaded service rests as well, and is not asked again before the rest ends. The second
  // answer is a reading, so a controller that asks at once does not ask without end here.
  let questions = 0
  remove = [work.registerWorker({ ref: 'mute/1', runtime: 'fake', capabilities: ['develop.implement'], quota: async () => ++questions === 1 ? { unavailable: 'overloaded' } : { quota: reading(5) }, run: async (request) => ({ ...await succeed(request, 'mute/1'), report }) })]
  const silent = (await submit()).work
  await waitsFor(silent, 'mute/1', inMs(10 * 60_000))
  await new Promise((done) => setTimeout(done, 20))
  assert.equal(questions, 1, 'the passes after the answer ask nothing')
  minutes(10)
  wakeLane()
  assert.deepEqual([attempts(await finished(silent)), questions], [[['mute/1', undefined]], 2])
  remove.forEach((one) => one())

  // Asking takes time, and a lane of a pool waits for nobody: one back while another is asked still gets it.
  const meanwhile = inMs(60_000)
  const investigates = ['research.investigate']
  const answers = [reading(90, meanwhile), reading(5)]
  remove = [
    registerWorker('steps/1', ['research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']),
    work.registerWorker({ ref: 'soon/1', runtime: 'fake', capabilities: investigates, quota: async () => ({ quota: answers.shift()! }), run: async () => ({ status: 'succeeded', text: 'A report.' }) }),
    work.registerWorker({ ref: 'slow/1', runtime: 'fake', capabilities: investigates, quota: async () => { t.mock.timers.setTime(Date.parse(meanwhile)); return { quota: reading(90) } }, run: (request) => behave.worker(request, 'slow/1') }),
  ]
  const pooled = await finished((await work.submit({ workflow: 'research', task: { title: 'Question', goal: 'A slow answer.', decides: 'A course', evidence: 'Pages' } })).work)
  assert.deepEqual(attempts(pooled), [['soon/1', undefined]], pooled.reason)
  remove.forEach((one) => one())

  // Resting and over at once: back when both have ended.
  const both = inMs(20 * 60_000)
  remove = [port('both/1', reading(5))]
  behave.worker = async () => ({ status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded', quota: reading(90, both) })
  const twofold = (await submit()).work
  await waitsFor(twofold, 'both/1', both)
  behave.worker = succeed
  quotas['both/1'] = reading(5)
  minutes(20)
  wakeLane()
  assert.deepEqual(attempts(await finished(twofold)), [['both/1', 'overloaded'], ['both/1', undefined]])
  remove.forEach((one) => one())

  // A restarted Host waits to the same time and dispatches the step once.
  behave.worker = async () => ({ status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' })
  const rested = inMs(10 * 60_000)
  registerWorker('rests/1')
  const kept = (await submit()).work
  await waitsFor(kept, 'rests/1', rested)
  await ctx.fiber.dispose()
  behave.worker = succeed
  minutes(5)
  await start(undefined, [], false, undefined, 'rests/1')
  await waitsFor(kept, 'rests/1', rested)
  minutes(5)
  wakeLane()
  const resumed = await finished(kept)
  assert.deepEqual([resumed.status, attempts(resumed)], ['succeeded', [['rests/1', 'overloaded'], ['rests/1', undefined]]], resumed.reason)
  unregister.worker()

  // So does one that waits for a Worker over its ceiling: a restarted Host asks it its quota again, once every row is
  // mounted. The Worker that already failed the step registers first.
  const full = inMs(20 * 60_000)
  const signedOut = async (): Promise<WorkerResult> => ({ status: 'failed', reason: 'HTTP 401', unavailable: 'signed-out' })
  behave.worker = (request, ref) => ref === 'signed/1' ? signedOut() : succeed(request, ref)
  remove = [registerWorker('signed/1'), port('asked/1', reading(90, full))]
  const asked = (await submit()).work
  await waitsFor(asked, 'asked/1', full)
  await ctx.fiber.dispose()
  minutes(5)
  await start(undefined, [], false, undefined, 'signed/1', undefined, false)
  const passed = () => new Promise((done) => setTimeout(done, 100))
  await passed()
  const awaited = port('asked/1', reading(90, full))
  work.rowsMounted()
  await waitsFor(asked, 'asked/1', full)
  quotas['asked/1'] = reading(5)
  minutes(15)
  wakeLane()
  const answered = await finished(asked)
  assert.deepEqual([answered.status, attempts(answered)], ['succeeded', [['signed/1', 'signed-out'], ['asked/1', undefined]]], answered.reason)

  // While rows are still mounting no Worker is asked, neither for its quota nor for a step, and no step fails for want of
  // one: a boot that does not serve ends here. Both happen once every row is mounted.
  awaited()
  await ctx.fiber.dispose()
  await start(undefined, [], false, undefined, 'signed/1', undefined, false)
  const unasked = port('unasked/1', reading(90, inMs(120 * 60_000)))
  delete asks['unasked/1']
  const alone = (await submit()).work
  await passed()
  assert.deepEqual([work.show(alone)!.status, attempts(work.show(alone)!), asks['unasked/1']], ['running', [], undefined], work.show(alone)!.reason)
  unasked()
  work.rowsMounted()
  assert.equal((await finished(alone)).reason, 'step implement failed: no Worker is left for develop.implement: signed/1 (signed out)')

  // A step that passes over the provider that answered its sibling keeps passing over it when the one it waits for registers
  // after it; when every row is mounted and no other is there, it goes to that provider.
  behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}.` })
  const idea = (ref: string, quota: ReturnType<typeof reading>) => port(ref, quota, 1, ['brainstorm.idea', 'brainstorm.synthesis'])
  for (const order of [['x/1', 'y/1'], ['x/1']]) {
    const reset = inMs(20 * 60_000)
    remove = [idea('x/1', reading(5)), idea('y/1', reading(90, reset))]
    const { work: id } = await work.submit({ task: { title: 'Idea', goal: `Back in the order ${order.join(', ')}.` }, workflow: 'brainstorm' })
    const waits = () => says(id, `the Worker y/1 for step idea-b, until ${reset}`)
    const ideas = () => work.show(id)!.steps.slice(0, 2).map((step) => step.attempts.map((attempt) => attempt.worker))
    await waits()
    await ctx.fiber.dispose()
    await start(undefined, [], false, undefined, 'idle/1', ['other'], false)
    for (const ref of order) {
      idea(ref, quotas[ref]!)
      await passed()
    }
    assert.deepEqual(ideas(), [['x/1'], []], `${order.join(', ')} registered`)
    work.rowsMounted()
    if (order.includes('y/1')) {
      await waits()
      quotas['y/1'] = reading(5)
      minutes(20)
      wakeLane()
    }
    assert.equal((await finished(id)).status, 'succeeded')
    assert.deepEqual(ideas(), [['x/1'], [order.at(1) === undefined ? 'x/1' : 'y/1']])
    await ctx.fiber.dispose()
    await start(undefined, [], false, undefined, 'idle/1', ['other'])
  }
})

/**
 * Start a Host with four Slots, a clock the test moves and a stand-by beside the Accounts the test adds: how they rest and
 * what routing knows of them. The Host of the other tests is back when the test ends.
 */
async function accounts(t: TestContext) {
  await ctx.fiber.dispose()
  await start(4)
  const ends: ((result: Partial<WorkerResult>) => void)[] = []
  // A failed assertion must not leave the Host waiting for the Attempts that are still open.
  t.after(async () => { ends.forEach((done) => done({})); await ctx.fiber.dispose(); await start() })
  unregister.worker()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T00:00:00.000Z') })
  const succeed = behave.worker
  const minutes = (count: number) => t.mock.timers.tick(count * 60_000)
  const reading = (percentUsed: number, resetsIn?: number) => ({ observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed, ...(resetsIn === undefined ? {} : { resetsAt: new Date(Date.now() + resetsIn * 60_000).toISOString() }) } } })
  // The stand-by carries each Work the Account under test does not, so every Work ends.
  const spare = registerWorker('spare/1', ['other'], ['develop.implement'])
  const add = (ref: string, more: Partial<Worker> = {}) => work.registerWorker({ ref, runtime: 'fake', capabilities: ['develop.implement'], run: (request) => behave.worker(request, ref).then((result) => ({ ...result, report })), ...more })
  /** Give a Work to the Host, the Account answering `result`; whether the Account was asked, its state and the minutes it still rests. */
  const step = async (ref: string, result?: Partial<WorkerResult>) => {
    behave.worker = async (request, by) => by === ref && result ? { status: 'failed', reason: 'as told', ...result } : succeed(request, by)
    const view = await finished((await submit()).work)
    return [view.steps[0]!.attempts.some(({ worker }) => worker === ref), ...marked(ref)]
  }
  const marked = (ref: string) => {
    const { state, until } = work.workers().find((worker) => worker.ref === ref)!
    return until === undefined ? [state] : [state, (Date.parse(until) - Date.now()) / 60_000]
  }
  /** Start `count` Attempts of one Account at once. The function given back ends one of them and says how the Account is marked. */
  const together = async (ref: string, count: number) => {
    const first = ends.length
    behave.worker = (request, by) => by !== ref ? succeed(request, by) : new Promise((done) => ends.push((result) => done(result.status === 'succeeded' ? succeed(request, by).then((well) => ({ ...well, ...result })) : { status: 'failed', reason: 'as told', ...result })))
    const works: string[] = []
    for (let n = 1; n <= count; n++) {
      works.push((await submit()).work)
      await until(() => ends.length === first + n)
    }
    return async (n: number, result: Partial<WorkerResult>) => {
      ends[first + n]!(result)
      await finished(works[n]!)
      return marked(ref)
    }
  }
  return { succeed, minutes, reading, spare, add, step, marked, together }
}

test('failures in a row rest an Account 10 minutes, twice as long each time up to 160, whatever the reason, and an end the service named, a reading with room or a new login ends that sooner', { timeout: 300_000 }, async (t) => {
  const { succeed, minutes, reading, add, step, marked, together, ...host } = await accounts(t)
  let { spare } = host

  let remove = add('resting/1')
  for (const rest of [10, 20, 40, 80, 160, 160]) {
    assert.deepEqual(await step('resting/1', { unavailable: 'overloaded' }), [true, 'resting', rest])
    minutes(rest - 1)
    if (rest === 20) assert.deepEqual(await step('resting/1'), [false, 'resting', 1], 'no step before the rest has ended')
    minutes(1)
  }
  // What says nothing of the Account changes nothing; a success starts the rule again.
  assert.deepEqual(await step('resting/1', { unavailable: 'too-long' }), [true, 'blind'])
  assert.deepEqual(await step('resting/1', {}), [true, 'blind'])
  assert.deepEqual(await step('resting/1', { unavailable: 'overloaded' }), [true, 'resting', 160])
  minutes(160)
  assert.deepEqual(await step('resting/1'), [true, 'blind'])
  assert.deepEqual(await step('resting/1', { unavailable: 'overloaded' }), [true, 'resting', 10])
  remove()

  // The reasons count together, and an end the service named is kept as it is, shorter or longer than the rest would be.
  remove = add('named/1')
  for (const [unavailable, state, rest] of [['quota', 'over', 10], ['overloaded', 'resting', 20], ['signed-out', 'signed-out', 40]] as const) {
    assert.deepEqual(await step('named/1', { unavailable }), [true, state, rest])
    minutes(rest)
  }
  for (const reset of [7, 500]) {
    assert.deepEqual(await step('named/1', { unavailable: 'quota', quota: reading(100, reset) }), [true, 'over', reset])
    minutes(reset)
  }
  // A full window without a reset names no end, and does not outlast the rest.
  assert.deepEqual(await step('named/1', { unavailable: 'quota', quota: reading(100) }), [true, 'over', 160])
  minutes(160)
  assert.deepEqual(await step('named/1'), [true, 'blind'])
  remove()

  // Attempts that ran at once and failed are one failure, whenever each ended; none lengthens a rest begun after its start.
  remove = add('beside/1', { concurrency: 5 })
  let end = await together('beside/1', 4)
  minutes(1)
  assert.deepEqual(await end(0, { unavailable: 'overloaded' }), ['resting', 10])
  minutes(1)
  assert.deepEqual(await end(1, { unavailable: 'overloaded' }), ['resting', 9])
  assert.deepEqual(await end(2, { unavailable: 'signed-out' }), ['signed-out', 9], 'a refused login is what a person must see')
  minutes(9)
  assert.deepEqual(await end(3, { unavailable: 'overloaded' }), ['resting', 10], 'one that ends after the rest begins it again, no longer')
  minutes(10)
  assert.deepEqual(await step('beside/1', { unavailable: 'overloaded' }), [true, 'resting', 20])
  minutes(20)
  end = await together('beside/1', 2)
  assert.deepEqual(await end(0, { unavailable: 'signed-out' }), ['signed-out', 40])
  assert.deepEqual(await end(1, { unavailable: 'quota', quota: reading(100, 30) }), ['signed-out', 40], 'a known return of the quota renews no login')
  remove()

  // The reading an Attempt brings ends a rest after quota as an answer does, when it was taken after the failure.
  remove = add('roomy/1', { concurrency: 4 })
  end = await together('roomy/1', 4)
  const early = reading(5)
  minutes(1)
  assert.deepEqual(await end(0, { unavailable: 'quota' }), ['over', 10])
  minutes(1)
  assert.deepEqual(await end(1, { status: 'succeeded', quota: early }), ['over', 9])
  assert.deepEqual(await end(2, { status: 'succeeded', quota: reading(5, 0) }), ['over', 9], 'a window that has reset says nothing')
  assert.deepEqual(await end(3, { status: 'succeeded', quota: reading(5) }), ['headroom'])
  end = await together('roomy/1', 2)
  assert.deepEqual(await end(0, { unavailable: 'quota', quota: reading(100, 30) }), ['over', 30])
  assert.deepEqual(await end(1, { unavailable: 'quota', quota: reading(5) }), ['over', 30], 'a reading without a full window does not end the return that is known')
  minutes(30)
  end = await together('roomy/1', 2)
  assert.deepEqual(await end(0, { unavailable: 'quota', quota: reading(100, 300) }), ['over', 300])
  minutes(1)
  assert.deepEqual(await end(1, { status: 'succeeded', quota: reading(5) }), ['headroom'])
  remove()

  // Where no return is known, an older reading is the best there is.
  remove = add('older/1', { concurrency: 2 })
  end = await together('older/1', 2)
  const high = reading(90, 300)
  minutes(1)
  assert.deepEqual(await end(0, { unavailable: 'overloaded' }), ['resting', 10])
  await end(1, { status: 'succeeded', quota: high })
  minutes(10)
  assert.deepEqual(marked('older/1'), ['over', 289])
  remove()

  // An Account that can be asked is asked every thirty minutes of a rest after quota, and a reading with room ends the
  // rest, not the row of failures.
  let asked = 0
  let answer: Awaited<ReturnType<NonNullable<Worker['quota']>>> = {}
  remove = add('asked/1', { quota: async () => (asked++, answer) })
  for (const rest of [10, 20]) {
    assert.deepEqual(await step('asked/1', { unavailable: 'quota' }), [true, 'over', rest])
    minutes(rest)
  }
  assert.deepEqual(await step('asked/1', { unavailable: 'quota' }), [true, 'over', 40])
  asked = 0
  answer = { quota: reading(5) }
  minutes(29)
  assert.deepEqual([await step('asked/1'), asked], [[false, 'over', 11], 0])
  minutes(1)
  assert.deepEqual([await step('asked/1', { unavailable: 'quota' }), asked], [[true, 'over', 80], 1])
  minutes(80)
  assert.deepEqual(await step('asked/1', { unavailable: 'signed-out' }), [true, 'signed-out', 160])
  asked = 0
  minutes(31)
  assert.deepEqual([await step('asked/1'), asked], [[false, 'signed-out', 129], 0], 'a question cannot renew a login')
  remove()

  // The own ceiling of an Account decides when it is over, how soon it is asked again, which window its rest lasts to and
  // what the reason and the list say; another Account keeps the ceiling of the row.
  asked = 0
  answer = { quota: reading(50, 300) }
  remove = add('own/1', { quotaCeilingPercent: 50, quota: async () => (asked++, answer) })
  const other = add('other/1', { quota: async () => ({ quota: reading(60, 300) }) })
  const ceilings = () => Object.fromEntries(work.workers().map((worker) => [worker.ref, worker.quotaCeilingPercent]))
  assert.deepEqual(ceilings(), { 'spare/1': undefined, 'own/1': 50, 'other/1': 80 }, 'one that can be asked shows its ceiling before it is, one that cannot shows none')
  assert.deepEqual([await step('other/1'), marked('own/1')], [[true, 'headroom'], ['over', 300]])
  minutes(29)
  assert.deepEqual([await step('other/1'), asked], [[true, 'headroom'], 1], 'one over its own ceiling is asked again after thirty minutes, not ten')
  other()
  answer = { quota: reading(40, 300) }
  minutes(1)
  assert.deepEqual([await step('own/1', { unavailable: 'quota', quota: reading(60, 300) }), asked], [[true, 'over', 300], 2])
  spare()
  assert.match((await finished((await submit()).work)).reason!, /: own\/1 \(over the 50% ceiling until [^)]+\)$/)
  spare = registerWorker('spare/1', ['other'], ['develop.implement'])
  remove()
  // The result of an Attempt gives the reading of a Worker that cannot be asked.
  remove = add('told/1')
  await step('told/1', { unavailable: 'quota', quota: reading(90, 30) })
  assert.deepEqual(ceilings(), { 'spare/1': undefined, 'told/1': 80 })
  remove()

  // Another login ends a signed-out mark at the next routing, also one stored while the refused Attempt ran, and also
  // while the step is held up by a busy Account.
  let login = ['the first login of the Account']
  remove = add('login/1', { secrets: async () => login })
  for (const rest of [10, 20]) {
    assert.deepEqual(await step('login/1', { unavailable: 'signed-out' }), [true, 'signed-out', rest])
    minutes(rest)
  }
  assert.deepEqual(await step('login/1', { unavailable: 'signed-out' }), [true, 'signed-out', 40])
  login = []
  assert.deepEqual(await step('login/1'), [false, 'signed-out', 40], 'a login that cannot be read is no new one')
  login = ['the second login of the Account']
  assert.deepEqual(await step('login/1'), [true, 'blind'])
  behave.worker = async (request, ref) => {
    if (ref !== 'login/1') return succeed(request, ref)
    login = ['the third login of the Account']
    return { status: 'failed', reason: 'as told', unavailable: 'signed-out' }
  }
  await finished((await submit()).work)
  assert.deepEqual(await step('login/1'), [true, 'blind'])
  assert.deepEqual(await step('login/1', { unavailable: 'signed-out' }), [true, 'signed-out', 10])
  spare()
  assert.equal((await finished((await submit()).work)).status, 'failed', 'no Work waits for a login that only a person renews')
  const { promise: gate, resolve: release } = Promise.withResolvers<void>()
  const busy = add('busy/1')
  try {
    behave.worker = async (request, ref) => { if (ref === 'busy/1') await gate; return succeed(request, ref) }
    const holding = (await submit()).work
    await until(() => work.show(holding)!.steps[0]!.state === 'running')
    const held = (await submit()).work
    await until(() => work.show(held)!.waiting === 'an Account: busy/1 runs 1 of 1 Attempts')
    login = ['the fourth login of the Account']
    wakeLane()
    await until(() => work.show(held)!.status !== 'running')
    assert.deepEqual(work.show(held)!.steps[0]!.attempts.map(({ worker }) => worker), ['login/1'])
    release()
    await finished(holding)
  } finally { release() }
  busy()
  remove()

  // A question that changes the login and is refused all the same is not asked again and again.
  asked = 0
  remove = add('turning/1', {
    secrets: async () => { t.mock.timers.tick(1); return [`login ${asked}`] },
    quota: async () => asked++ < 50 ? { unavailable: 'signed-out' } : { quota: reading(5) },
  })
  spare = registerWorker('spare/1', ['other'], ['develop.implement'])
  await step('turning/1')
  assert.equal(asked, 2, 'one new login is tried at once')
  minutes(11)
  await step('turning/1')
  assert.equal(asked, 3, 'the next one after ten minutes')
  remove()

  // A login renewed while the refused Attempt ran is asked for its quota before it gets a step.
  login = ['the login of the refused Attempt']
  remove = add('renewed/1', { secrets: async () => login, quota: async () => (login.includes('the renewed login') ? { quota: reading(95, 60) } : {}) })
  behave.worker = async (request, ref) => {
    if (ref !== 'renewed/1') return succeed(request, ref)
    login = ['the renewed login']
    return { status: 'failed', reason: 'as told', unavailable: 'signed-out' }
  }
  await finished((await submit()).work)
  minutes(5)
  assert.deepEqual(await step('renewed/1'), [false, 'over', 60])
  remove()
  spare()

  // A restart reads the rest and the row off the records; a signed-out Account is tried once, because its login may be new.
  spare = registerWorker('spare/1', ['other'], ['develop.implement'])
  add('kept/1')
  for (const rest of [10, 20]) {
    assert.deepEqual(await step('kept/1', { unavailable: 'overloaded' }), [true, 'resting', rest])
    minutes(rest)
  }
  assert.deepEqual(await step('kept/1', { unavailable: 'overloaded' }), [true, 'resting', 40])
  minutes(5)
  const restart = async () => {
    await ctx.fiber.dispose()
    await start(4, [], false, undefined, 'idle/1', ['other'])
    registerWorker('spare/1', ['other'], ['develop.implement'])
    add('kept/1', { concurrency: 3 })
  }
  await restart()
  assert.deepEqual(await step('kept/1'), [false, 'resting', 35])
  minutes(35)
  assert.deepEqual(await step('kept/1', { unavailable: 'signed-out' }), [true, 'signed-out', 80])
  minutes(1)
  await restart()
  assert.deepEqual(await step('kept/1', { unavailable: 'signed-out' }), [true, 'signed-out', 160])
  minutes(160)
  assert.deepEqual(await step('kept/1'), [true, 'blind'])
  await restart()
  assert.deepEqual(await step('kept/1', { unavailable: 'overloaded' }), [true, 'resting', 10], 'a stored success starts the rule again')
  // Of Attempts that ran at once, one overloaded and one out of quota with a return that has passed, the rest is the same before and after.
  minutes(10)
  for (const quotaFirst of [true, false]) {
    end = await together('kept/1', 2)
    const back = () => ({ unavailable: 'quota' as const, quota: reading(100, 3) })
    await end(0, quotaFirst ? back() : { unavailable: 'overloaded' })
    if (quotaFirst) minutes(4)
    const [, rest] = await end(1, quotaFirst ? { unavailable: 'overloaded' } : back())
    minutes(5)
    assert.deepEqual(marked('kept/1'), ['resting', (rest as number) - 5])
    await restart()
    assert.deepEqual(marked('kept/1'), ['resting', (rest as number) - 5])
    minutes(20)
    await step('kept/1')
  }
  // So it is when a success between them ended the mark of a refused login; they end in another order than they began.
  end = await together('kept/1', 3)
  minutes(1)
  await end(2, { unavailable: 'signed-out' })
  minutes(1)
  await end(1, { status: 'succeeded' })
  minutes(1)
  assert.deepEqual(await end(0, { unavailable: 'overloaded' }), ['resting', 10])
  minutes(2)
  await restart()
  assert.deepEqual(marked('kept/1'), ['resting', 8])
  // An overloaded answer beside a refused login starts no rest of its own, so the login is tried after a restart.
  minutes(8)
  end = await together('kept/1', 2)
  await end(0, { unavailable: 'signed-out' })
  minutes(1)
  assert.deepEqual(await end(1, { unavailable: 'overloaded' }), ['signed-out', 19])
  await restart()
  assert.deepEqual(marked('kept/1'), ['blind'])
})

test('the newest reading of an Account routes, whichever Attempt ends last, and its age counts from when it was taken, the last question or the last quota failure', { timeout: 300_000 }, async (t) => {
  const { minutes, reading, add, step, together } = await accounts(t)

  // Attempts that bring no reading leave what is known as old as it is: an Account that is never idle is asked again too.
  let asked = 0
  let answer: Awaited<ReturnType<NonNullable<Worker['quota']>>> = { quota: reading(40, 300) }
  let remove = add('busy/1', { concurrency: 2, quota: async () => (asked++, answer) })
  let end = await together('busy/1', 1)
  minutes(6)
  const overlapping = await together('busy/1', 1)
  await end(0, { status: 'succeeded' })
  minutes(3)
  end = await together('busy/1', 1)
  await overlapping(0, { unavailable: 'too-long' })
  assert.equal(asked, 1)
  answer = { quota: reading(90, 300) }
  minutes(1)
  assert.deepEqual([await step('busy/1'), asked], [[false, 'over', 299], 2], 'asked ten minutes after the first answer, and over the ceiling')
  assert.deepEqual(await end(0, { status: 'succeeded' }), ['over', 299])
  remove()

  // Of two readings the one taken last routes, whichever Attempt ends last; the history has both.
  const weekly = (percentUsed: number, resetsIn: number) => ({ observedAt: reading(0).observedAt, windows: { seven_day: reading(percentUsed, resetsIn).windows.five_hour } })
  remove = add('newest/1', { concurrency: 2 })
  end = await together('newest/1', 2)
  const lower = weekly(30, 100)
  minutes(1)
  assert.deepEqual(await end(0, { status: 'succeeded', quota: weekly(95, 300) }), ['over', 300])
  assert.deepEqual(await end(1, { status: 'succeeded', quota: lower }), ['over', 300])
  minutes(300)
  assert.deepEqual((await work.report({})).weeks!.filter(({ account }) => account === 'newest/1').map(({ percentUsed }) => percentUsed), [30, 95])
  // The report takes the end of an Attempt from its record: one that ended before the reset saw the next week early.
  const removeEarly = add('early/1')
  await (await together('early/1', 1))(0, { status: 'succeeded', quota: weekly(40, 300) })
  minutes(1)
  const next = weekly(5, 299 + 7 * 24 * 60)
  end = await together('early/1', 1)
  minutes(10)
  const endedAt = new Date().toISOString()
  await end(0, { status: 'succeeded', quota: next })
  minutes(400)
  assert.deepEqual((await work.report({})).weeks!.filter(({ account }) => account === 'early/1').map(({ resetEarlyBy }) => resetEarlyBy), [endedAt])
  removeEarly()
  // A failure that names a return says more than a newer reading with room, though its own reading is dated earlier.
  end = await together('newest/1', 2)
  const full = reading(100, 200)
  minutes(1)
  assert.deepEqual(await end(0, { status: 'succeeded', quota: reading(30, 300) }), ['headroom'])
  assert.deepEqual(await end(1, { unavailable: 'quota', quota: full }), ['over', 199])
  minutes(199)
  // Of two that name a return the newer one counts, also when the older comes with the failure.
  end = await together('newest/1', 2)
  const sooner = reading(100, 200)
  minutes(1)
  assert.deepEqual(await end(0, { status: 'succeeded', quota: reading(95, 300) }), ['over', 300])
  assert.deepEqual(await end(1, { unavailable: 'quota', quota: sooner }), ['over', 300])
  minutes(300)
  // Nor does a reading taken after that date and before the failure end the return the service named.
  end = await together('newest/1', 2)
  const dated = reading(100, 200)
  minutes(1)
  const between = reading(5, 300)
  minutes(1)
  assert.deepEqual(await end(0, { unavailable: 'quota', quota: dated }), ['over', 198])
  assert.deepEqual(await end(1, { status: 'succeeded', quota: between }), ['over', 198])
  remove()

  // An answer counts from when it was given, whatever time it names, so the next question is ten minutes later.
  const timed = (observedAt: string) => ({ quota: { ...reading(20, 300), observedAt } })
  const hours = (count: number) => new Date(Date.now() + count * 60 * 60_000).toISOString()
  for (const observedAt of [hours(-1), '']) {
    asked = 0
    answer = timed(observedAt)
    remove = add('dated/1', { quota: async () => (asked++, answer) })
    // The Attempts bring a reading as old as they are, and none.
    for (const result of [{}, { status: 'succeeded' as const, ...timed(hours(-0.5)) }, {}]) {
      end = await together('dated/1', 1)
      await end(0, { status: 'succeeded', ...result })
      minutes(3)
    }
    assert.equal(asked, 1, `asked once in nine minutes: ${observedAt}`)
    minutes(1)
    await step('dated/1')
    assert.equal(asked, 2, `asked again after ten: ${observedAt}`)
    remove()
  }
  // The reading of an Attempt that names no time is as old as the Attempt, and one that names a later time than now is of now.
  for (const [observedAt, wait] of [['', 0], [hours(9), 10]] as const) {
    asked = 0
    answer = {}
    remove = add('aged/1', { quota: async () => (asked++, answer) })
    end = await together('aged/1', 1)
    minutes(11)
    await end(0, { status: 'succeeded', ...timed(observedAt) })
    if (wait > 0) {
      await step('aged/1')
      assert.equal(asked, 1, 'a reading of now is fresh')
    }
    minutes(wait)
    await step('aged/1')
    assert.equal(asked, 2, `asked again: ${observedAt}`)
    remove()
  }
  // A question without an answer makes the reading that is known no newer: one taken since then replaces it.
  answer = { quota: reading(5, 300) }
  remove = add('silent/1', { concurrency: 2, quota: async () => answer })
  end = await together('silent/1', 1)
  minutes(1)
  const since = reading(90, 300)
  minutes(9)
  answer = {}
  await step('silent/1')
  assert.deepEqual(await end(0, { status: 'succeeded', quota: since }), ['over', 291])
  remove()
  // A quota failure counts from when it was seen, also with an old reading: the next question is thirty minutes after it.
  asked = 0
  answer = { quota: reading(5, 300) }
  remove = add('failed/1', { quota: async () => (asked++, answer) })
  end = await together('failed/1', 1)
  answer = { unavailable: 'quota' }
  minutes(9)
  assert.deepEqual(await end(0, { unavailable: 'quota', quota: { ...reading(100, 300), observedAt: hours(-1) } }), ['over', 300])
  minutes(29)
  assert.deepEqual([await step('failed/1'), asked], [[false, 'over', 271], 1])
  remove()
  // What ends a rest early is no reason to ask again within the ten minutes.
  for (const [unavailable, state] of [['quota', 'headroom'], ['signed-out', 'blind']] as const) {
    asked = 0
    answer = unavailable === 'quota' ? {} : { quota: reading(5, 300) }
    remove = add('ended/1', { concurrency: 2, quota: async () => (asked++, answer) })
    end = await together('ended/1', 2)
    minutes(1)
    await end(0, { unavailable })
    minutes(1)
    const taken = reading(5, 300)
    minutes(1)
    assert.deepEqual(await end(1, { status: 'succeeded', ...(unavailable === 'quota' ? { quota: taken } : {}) }), [state])
    assert.deepEqual([await step('ended/1'), asked], [[true, state], 1])
    remove()
  }
})

test('steps of one Work that ask for the same capability are answered by Workers of different providers, with no fallback to the provider that answered the other', { timeout: 300_000 }, async (t) => {
  await ctx.fiber.dispose()
  await start(2)
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  const both = ['brainstorm.idea', 'brainstorm.synthesis']
  const fleet = (refs: string[], capabilities = both) => {
    const removes = refs.map((ref) => registerWorker(ref, capabilities))
    return () => removes.forEach((remove) => remove())
  }
  const asked: [string, string][] = []
  let used: Record<string, number> = {}
  const reading = (ref: string) => ({ observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed: used[ref] ?? 0, resetsAt: new Date(Date.now() + 3_600_000).toISOString() } } })
  const text = async (request: WorkerRequest, ref: string): Promise<WorkerResult> => (asked.push([request.step, ref]), { status: 'succeeded', text: `Text of ${request.step}.`, quota: reading(ref) })
  behave.worker = text
  const brainstorm = (goal: string) => work.submit({ task: { title: 'Idea', goal }, workflow: 'brainstorm' }).then((receipt) => finished(receipt.work))
  const answered = (view: WorkView) => view.steps.map((step) => step.attempts.map((attempt) => [attempt.worker, attempt.status, attempt.unavailable]))
  const provider = (view: WorkView, step: number) => view.steps[step]!.attempts.at(-1)!.worker!.split('/')[0]

  // Three Workers of one provider and two of another: whatever the headroom and the last use, the ideas differ.
  const first = fleet(['a/1', 'a/2', 'a/3', 'b/1', 'b/2'])
  for (const [a, b] of [[10, 50], [50, 10], [30, 30]] as const) {
    used = { 'a/1': a, 'a/2': a, 'a/3': a, 'b/1': b, 'b/2': b }
    const view = await brainstorm(`Different providers ${a} ${b}.`)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.notEqual(provider(view, 0), provider(view, 1), `idea-a and idea-b of headroom ${a}/${b} come from two providers`)
  }
  first()

  // A step whose capability no other step asks for may come from the provider of an idea.
  const partial = [registerWorker('p/1', both), registerWorker('q/1', ['brainstorm.idea'])]
  used = {}
  const mixed = await brainstorm('Synthesis from an idea provider.')
  assert.equal(mixed.status, 'succeeded', mixed.reason)
  assert.deepEqual([...new Set([provider(mixed, 0), provider(mixed, 1)])].sort(), ['p', 'q'])
  assert.equal(provider(mixed, 2), 'p')
  partial.forEach((remove) => remove())

  // A step's capability, not another's, passes a provider over: the provider with the most headroom answers an idea and then the synthesis.
  const three = [registerWorker('x/1', both), registerWorker('y/1', ['brainstorm.idea']), registerWorker('z/1', ['brainstorm.synthesis'])]
  used = { 'x/1': 0, 'y/1': 10, 'z/1': 50 }
  asked.length = 0
  const other = await brainstorm('Another capability.')
  assert.equal(other.status, 'succeeded', other.reason)
  assert.deepEqual(asked.map(([step, ref]) => [step, ref]).filter(([step]) => step !== 'idea-b'), [['idea-a', 'x/1'], ['synthesis', 'x/1']])
  three.forEach((remove) => remove())

  // A provider whose Workers lack the Work's tier is not another provider: both ideas are answered by the one that has it.
  const tiers = [registerWorker('k/1', [...both, 'tier.economy']), registerWorker('k/2', [...both, 'tier.economy']), registerWorker('l/1', both)]
  const tiered = await work.submit({ task: { title: 'Idea', goal: 'Tier.' }, workflow: 'brainstorm', tier: 'economy' }).then((receipt) => finished(receipt.work))
  assert.equal(tiered.status, 'succeeded', tiered.reason)
  assert.deepEqual([provider(tiered, 0), provider(tiered, 1)], ['k', 'k'])
  tiers.forEach((remove) => remove())

  // One provider alone offers the capability: both ideas are answered by it.
  const alone = fleet(['r/1', 'r/2'])
  const single = await brainstorm('One provider only.')
  assert.equal(single.status, 'succeeded', single.reason)
  assert.deepEqual([provider(single, 0), provider(single, 1)], ['r', 'r'])
  alone()

  // No fallback: the other provider is out of quota past the hour or signed out, and the Work fails without asking the first.
  const dead = fleet(['m/1', 'm/2', 'n/1', 'n/2'])
  behave.worker = async (request, ref) => ref === 'n/1' ? { status: 'failed', reason: 'out of quota', unavailable: 'quota', quota: { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed: 100, resetsAt: new Date(Date.now() + 2 * 3_600_000).toISOString() } } } } : ref === 'n/2' ? { status: 'failed', reason: 'signed out', unavailable: 'signed-out' } : text(request, ref)
  asked.length = 0
  const failed = await brainstorm('No fallback.')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.reason, 'step idea-b failed: no Worker is left for brainstorm.idea: m/1 (the provider that answered idea-a), m/2 (the provider that answered idea-a), n/1 (out of quota), n/2 (signed out)')
  assert.deepEqual(asked.filter(([step, ref]) => step === 'idea-b' && ref.startsWith('m/')), [])
  dead()

  // A step routed again after its Worker ended unavailable still goes to another provider than the other idea's.
  const again = fleet(['s/1', 's/2', 't/1', 't/2'])
  behave.worker = async (request, ref) => ref === 't/1' ? { status: 'failed', reason: 'out of quota', unavailable: 'quota' } : text(request, ref)
  const moved = await brainstorm('Routed again.')
  assert.equal(moved.status, 'succeeded', moved.reason)
  assert.deepEqual(answered(moved).slice(0, 2).map((list) => list.map((one) => one[0])), [['s/1'], ['t/1', 't/2']])
  again()

  // The only free Worker of the other provider is busy: the step waits for it, and says which.
  const pair = fleet(['u/1', 'v/1'])
  let held = ''
  let release = () => {}
  const gate = new Promise<void>((open) => { release = open })
  behave.worker = async (request, ref) => (request.step === 'idea-b' && request.work === held ? (asked.push([request.step, ref]), gate.then(() => text(request, ref))) : text(request, ref))
  const heldWork = await work.submit({ task: { title: 'Idea', goal: 'Holding v/1.' }, workflow: 'brainstorm' })
  held = heldWork.work
  await until(() => seen.worker.some((request) => request.work === held && request.step === 'idea-b'))
  const waiting = await work.submit({ task: { title: 'Idea', goal: 'Waiting for v/1.' }, workflow: 'brainstorm' })
  await until(() => seen.worker.some((request) => request.work === waiting.work && request.step === 'idea-a'))
  await until(() => /v\/1/.test(work.show(waiting.work)?.waiting ?? ''))
  assert.equal(seen.worker.some((request) => request.work === waiting.work && request.step === 'idea-b'), false, 'idea-b is not given to the provider that answered idea-a')
  release()
  const [one, two] = await Promise.all([finished(held), finished(waiting.work)])
  assert.deepEqual([one.status, two.status], ['succeeded', 'succeeded'])
  assert.equal(provider(two, 1), 'v')
  pair()
})

test('a stand-by Worker takes a step only when no regular Worker is left for it', { timeout: 300_000 }, async (t) => {
  await ctx.fiber.dispose()
  await start(3)
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  unregister.worker()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T00:00:00.000Z') })
  const succeed = behave.worker
  const run = async () => finished((await submit()).work)
  const attempts = (view: WorkView) => view.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.unavailable])
  // The stand-by is registered first, so neither the last use nor the order of registration favours the regular one.
  const standby = registerWorker('second/1', ['brainstorm.idea', 'brainstorm.synthesis'], ['develop.implement'])

  const alone = await run()
  assert.deepEqual([alone.status, attempts(alone)], ['succeeded', [['second/1', undefined]]], 'a capability only a stand-by offers is admitted and carried')
  assert.deepEqual(work.workers().map((worker) => [worker.capabilities, worker.standby]), [[['brainstorm.idea', 'brainstorm.synthesis'], ['develop.implement']]])

  const regular = registerWorker('first/1')
  for (const _ of [1, 2, 3]) assert.deepEqual(attempts(await run()), [['first/1', undefined]], 'the regular Worker takes every Work in a row')

  // A busy regular Worker is waited for, though a Slot and the stand-by are free.
  let release = () => {}
  const gate = new Promise<void>((open) => { release = open })
  behave.worker = async (request, ref) => { await gate; return request.produces === 'text' ? { status: 'succeeded', text: 'An idea.' } : succeed(request, ref) }
  const waited = 'an Account: first/1 runs 1 of 1 Attempts'
  try {
    const one = await submit()
    const two = await submit()
    await until(() => work.show(two.work)?.waiting !== undefined || seen.worker.some((request) => request.work === two.work))
    assert.equal(work.show(two.work)?.waiting, waited)
    const idea = await work.submit({ task: { title: 'Idea', goal: 'Keep the stand-by busy.' }, workflow: 'brainstorm' })
    await until(() => seen.worker.some((request) => request.work === idea.work))
    assert.equal(work.show(two.work)?.waiting, waited, 'a busy stand-by is not what the step waits for')
    release()
    for (const { work: id } of [one, two]) assert.deepEqual(attempts(await finished(id)), [['first/1', undefined]])
    await finished(idea.work)
  } finally { release() }

  for (const [unavailable, state] of [['overloaded', 'resting'], ['quota', 'over'], ['signed-out', 'signed-out']] as const) {
    behave.worker = async (request, ref) => ref === 'first/1' ? { status: 'failed', reason: unavailable, unavailable } : succeed(request, ref)
    const moved = await run()
    assert.deepEqual([moved.status, attempts(moved)], ['succeeded', [['first/1', unavailable], ['second/1', undefined]]], 'the same Work goes on with the stand-by')
    behave.worker = succeed
    assert.equal(work.workers().find((worker) => worker.ref === 'first/1')!.state, state)
    assert.deepEqual(attempts(await run()), [['second/1', undefined]], `while the regular Worker is ${state} the stand-by is asked at once`)
    t.mock.timers.tick(10 * 60_000)
    assert.deepEqual(attempts(await run()), [['first/1', undefined]], `no longer ${state}, the regular Worker is chosen again`)
  }

  // A text too long for one Account is too long for every Account of its provider: the step goes to another provider.
  const long = 'the text is too long for Muse: 68626 bytes, at most 64511'
  const refuse = async (): Promise<WorkerResult> => ({ status: 'failed', reason: long, unavailable: 'too-long' })
  behave.worker = async (request, ref) => ref.startsWith('first/') ? refuse() : succeed(request, ref)
  const sibling = registerWorker('first/2')
  // The sibling was never used, so it is asked first; first/1 has headroom left in every sense and is not asked at all.
  const moved = await run()
  assert.deepEqual([moved.status, attempts(moved)], ['succeeded', [['first/2', 'too-long'], ['second/1', undefined]]], moved.reason)
  assert.deepEqual(work.workers().filter((worker) => worker.ref.startsWith('first/')).map((worker) => worker.state), ['blind', 'blind'])
  behave.worker = succeed
  assert.deepEqual([attempts(await run()), attempts(await run())], [[['first/1', undefined]], [['first/2', undefined]]], 'both Accounts take the next text that fits')
  standby()
  behave.worker = refuse
  assert.equal((await run()).reason, `step implement failed: no Worker is left for develop.implement: first/1 (${long}), first/2 (the text is too long for first, as first/1 said)`)
  regular()
  sibling()

  // Asked once, back and busy, the regular Worker no longer holds back an idle stand-by.
  const again = [registerWorker('first/1')]
  behave.worker = async () => ({ status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' })
  const { work: open } = await submit()
  await until(() => work.show(open)!.waiting?.startsWith('the Worker first/1 for step implement, until ') === true)
  const { promise: held, resolve: free } = Promise.withResolvers<void>()
  again.push(work.registerWorker({ ref: 'holder/1', login: 'first/1', runtime: 'fake', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: async () => { await held; return { status: 'succeeded', text: 'An idea.' } } }))
  try {
    const { work: holding } = await work.submit({ task: { title: 'Idea', goal: 'Hold first/1.' }, workflow: 'brainstorm' })
    await until(() => work.show(holding)!.steps[0]!.state === 'running')
    behave.worker = succeed
    t.mock.timers.tick(10 * 60_000 + 1)
    wakeLane()
    await until(() => work.show(open)!.waiting === waited)
    again.push(registerWorker('second/1', ['other'], ['develop.implement']))
    for (let waits = 0; work.show(open)!.status === 'running' && waits < 500; waits++) await new Promise((done) => setTimeout(done, 10))
    assert.deepEqual(attempts(work.show(open)!), [['first/1', 'overloaded'], ['second/1', undefined]])
    assert.equal(work.show(holding)!.steps[0]!.state, 'running', 'first/1 is busy all the while')
    free()
    await finished(holding)
  } finally { free() }
  again.forEach((remove) => remove())

  // Two steps with one capability still go to two providers, so the stand-by answers the second.
  behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}.` })
  const ideas = [registerWorker('first/1', ['brainstorm.idea', 'brainstorm.synthesis']), registerWorker('second/1', ['other'], ['brainstorm.idea', 'brainstorm.synthesis'])]
  const brainstorm = await finished((await work.submit({ task: { title: 'Idea', goal: 'Stand by.' }, workflow: 'brainstorm' })).work)
  assert.deepEqual(brainstorm.steps.map((step) => step.attempts.map((attempt) => attempt.worker)), [['first/1'], ['second/1'], ['first/1']], brainstorm.reason)
  ideas.forEach((remove) => remove())
  // A provider that refused the text is no unused provider: the second idea goes to one that has an idea.
  behave.worker = async (request, ref) => ref === 'second/1' ? refuse() : { status: 'succeeded', text: `Text of ${request.step}.` }
  const refused = ['first/1', 'first/2', 'second/1'].map((ref) => registerWorker(ref, ['brainstorm.idea', 'brainstorm.synthesis']))
  const both = await finished((await work.submit({ task: { title: 'Idea', goal: 'Too long for one.' }, workflow: 'brainstorm' })).work)
  assert.equal(both.status, 'succeeded', both.reason)
  assert.ok(both.steps.some((step) => step.attempts.some((attempt) => attempt.unavailable === 'too-long')), 'the refusing provider was asked')
  refused.forEach((remove) => remove())
  behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}.` })

  // By default a pool asks for one report of each regular provider, and of stand-by ones only when those are fewer than its `min`.
  const rest = ['research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']
  const pool = [registerWorker('a/1', ['research.investigate', ...rest]), registerWorker('c/1', ['other'], ['research.investigate'])]
  const wrote = async (goal: string) => {
    const { work: id } = await work.submit({ workflow: 'research', task: { title: 'Question', goal, decides: 'A course', evidence: 'Pages' } })
    return (await finished(id)).steps.flatMap((step) => step.id.endsWith('.report') ? [step.writer] : []).sort()
  }
  assert.deepEqual(await wrote('One regular provider.'), ['a/1', 'c/1'])
  pool.push(registerWorker('b/1', ['research.investigate']))
  assert.deepEqual(await wrote('Two regular providers.'), ['a/1', 'b/1'])
  pool.forEach((remove) => remove())

  await ctx.fiber.dispose()
  await start()
  assert.deepEqual(attempts(work.show(moved.id)!), [['first/2', 'too-long'], ['second/1', undefined]], 'a restarted Host reads the record')
})

test('brainstorm stores three texts, supplies ordered inputs and pinned Project Memory without a repository or Check', async (t) => {
  unregister.check()
  t.after(() => { unregister.check = registerCheck() })
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memoryFile, 'Pinned prose Memory.\n')
  t.after(() => rmSync(memoryFile, { force: true }))
  const caps = ['brainstorm.idea', 'brainstorm.synthesis']
  await assert.rejects(work.submit({ task: { title: 'Idea', goal: 'No idea Worker.' }, workflow: 'brainstorm' }), refused(/no Worker with brainstorm.idea is ready/))
  const ideaOnly = registerWorker('idea-only', ['brainstorm.idea'])
  try {
    await assert.rejects(work.submit({ task: { title: 'Idea', goal: 'No synthesis Worker.' }, workflow: 'brainstorm' }), refused(/no Worker with brainstorm.synthesis is ready/))
  } finally { ideaOnly() }
  const remove = registerWorker('prose/1', caps)
  t.after(remove)
  // sort asks for its own capability: a Worker that only brainstorms cannot take it.
  await assert.rejects(work.submit({ task: { title: 'Sort', goal: 'One finding a line.', known: 'None.', results: 'Export CSV.' }, workflow: 'sort' }), refused(/no Worker with findings.sort is ready/))
  behave.worker = async (request) => {
    writeFileSync(memoryFile, 'Changed after admission.\n')
    // A change a Worker returns for a text step is never recorded: the Work has no candidate, as asserted below.
    return { status: 'succeeded', text: `Text of ${request.step}.`, change: { repository: repo, commit: 'f'.repeat(40), tree: 'e'.repeat(40) }, log: 'a log', prompt: 'a prompt', usage: { outputTokens: 10 } }
  }
  const params = { task: { title: 'Idea', goal: 'Choose a course.' }, workflow: 'brainstorm' as const, project: 'named' }
  await assert.rejects(work.submit({ ...params, task: { title: 'Idea' } }), refused(/goal: missing/))
  const receipt = await work.submit(params)
  assert.equal('base' in receipt, false)
  const view = await finished(receipt.work)
  assert.equal(view.status, 'succeeded', view.reason)
  assert.equal(view.project, 'named')
  assert.deepEqual(view.integration, { state: 'none' })
  for (const key of ['repository', 'base', 'candidate', 'check']) assert.equal(key in view, false)
  assert.deepEqual(seen.worker.map((r) => r.step), ['idea-a', 'idea-b', 'synthesis'])
  for (const r of seen.worker) {
    assert.equal('base' in r, false)
    assert.equal('check' in r, false)
    assert.equal(r.produces, 'text')
    assert.equal(r.memory, 'Pinned prose Memory.\n')
    assert.ok(r.stepInstructions)
    assert.match(r.instructions, /title:\nIdea\n\ngoal:\nChoose a course\./)
  }
  assert.deepEqual(seen.worker.map((r) => r.inputs), [[], [], [{ step: 'idea-a', text: 'Text of idea-a.' }, { step: 'idea-b', text: 'Text of idea-b.' }]])
  assert.deepEqual(await Promise.all(view.steps.map((s) => read(s.attempts[0]!.output))), ['Text of idea-a.', 'Text of idea-b.', 'Text of synthesis.'])
  assert.equal(view.result, view.steps[2]!.attempts[0]!.output)
  assert.equal(await read(view.result), 'Text of synthesis.')
  assert.equal(await read(view.steps[0]!.attempts[0]!.log), 'a log')
  assert.equal(await read(view.steps[0]!.attempts[0]!.prompt), 'a prompt')
  assert.deepEqual(view.steps[0]!.attempts[0]!.usage, { outputTokens: 10 })
  const duplicate = await work.submit(params)
  assert.equal(duplicate.work, receipt.work)
  assert.equal(duplicate.duplicate, true)
  assert.equal('base' in duplicate, false)
  assert.ok((await every()).some((w) => w.id === receipt.work && !('repository' in w)))
  assert.equal(seen.check.length, 0)
  await assert.rejects(work.submit({ ...params, repository: repo }), refused(/the Workflow brainstorm changes no repository/))
  await assert.rejects(work.submit({ ...params, ref: 'HEAD' }), refused(/the Workflow brainstorm changes no repository/))
  await assert.rejects(work.submit({ ...params, project: 'unknown' }), refused(/Project unknown/))
  await assert.rejects(work.submit({ task: taskObject('Missing repository.'), workflow: 'development' }), refused(/repository.*required/))
  await assert.rejects(submit({ project: 'named' }), refused(/project.*repository/i))

  const plain = await finished((await work.submit({ task: params.task, workflow: 'brainstorm' })).work)
  assert.notEqual(plain.id, view.id, 'the Project participates in the default key')
  assert.equal('project' in plain, false)
  assert.equal('memory' in plain, false)
  assert.ok(seen.worker.slice(3).every((r) => !('memory' in r)))
})

test('a prose step fails on missing, blank or oversized text', async (t) => {
  const remove = registerWorker('prose/1', ['brainstorm.idea', 'brainstorm.synthesis'])
  t.after(remove)
  for (const [text, reason] of [[undefined, /without writing anything/], [' \n\t', /without writing anything/], ['é'.repeat(128 * 1024 + 1), /256 KiB/]] as const) {
    behave.worker = async () => ({ status: 'succeeded', text })
    const view = await finished((await work.submit({ task: { title: 'Text', goal: `Invalid text ${++serial}` }, workflow: 'brainstorm' })).work)
    assert.equal(view.status, 'failed')
    assert.match(view.reason ?? '', reason)
    assert.equal(view.steps[0]!.attempts[0]!.output, undefined)
    assert.equal(view.result, undefined)
  }
  behave.worker = async () => ({ status: 'succeeded', text: 'é'.repeat(128 * 1024) })
  const boundary = await finished((await work.submit({ task: { title: 'Text', goal: 'Text at the byte limit.' }, workflow: 'brainstorm' })).work)
  assert.equal(boundary.status, 'succeeded', boundary.reason)
  assert.equal(Buffer.byteLength((await read(boundary.result))!, 'utf8'), 256 * 1024)
})

test('Task refusal lists all wrong paths and declared fields without admitting a Work', async t => {
  const count = work.counts().total
  await assert.rejects(work.submit({ repository: repo, workflow: 'development', task: { title: ' ', repairs: 'x', acceptance: [{ id: 'repeat', requirement: 'one' }, { id: 'repeat', requirement: 'two' }, { id: 'Not slug', requirement: 'three' }] } }), (error: unknown) => {
    assert.ok(error instanceof Error)
    for (const [path, why] of [['goal', 'missing'], ['title', 'empty'], ['acceptance[1].id', 'repeated'], ['acceptance[2].id', 'not a slug']]) assert.ok(error.message.includes(`${path}: ${why}`), error.message)
    assert.match(error.message, /Declared fields: title \(line, required\), goal \(text, required\), context \(text\), constraints \(list\), repairs \(line\), branch \(line\), acceptance \(criteria, required\)/)
    return true
  })
  for (const [fields, reason] of [
    [{ title: 'Two\nlines' }, /title: not one line/],
    [{ constraints: [] }, /constraints: empty/],
    [{ acceptance: [{ id: 'add-file', requirement: 'Add the file.', extra: true }] }, /acceptance\[0\].extra: not a field/],
  ] as const) await assert.rejects(work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('Refuse invalid fields.'), ...fields } }), refused(reason))
  for (const branch of ['unknown/name', 'feat-name', 'feat/Upper', 'feat/-start', 'feat/.start', 'feat/end-', 'feat/end.', 'feat/two--parts', 'feat/two..parts', 'feat/two-.parts', 'feat/two.-parts', `feat/${'a'.repeat(51)}`]) {
    await assert.rejects(work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('Refuse a misfit branch.'), branch } }), (error: unknown) => {
      assert.ok(error instanceof ApiError && error.code === 'refused')
      for (const part of ['branch:', '<type>/<description>', 'feat', 'fix', 'docs', 'research', 'chore', 'release']) assert.ok(error.message.includes(part), error.message)
      return true
    })
  }
  await assert.rejects(work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('A repair inherits its branch.'), repairs: 'w-unknown', branch: 'fix/repair' } }), refused(/branch:.*repairs/))
  for (const workflow of ['brainstorm', 'investigate', 'research', 'review', 'attest', 'sort'] as const) {
    await assert.rejects(work.submit({ workflow, task: { title: 'No branch', goal: 'Read only.', branch: 'docs/prose' } }), refused(/branch: not a field/))
  }
  await assert.rejects(work.submit({ workflow: 'sort', task: { title: 'Sort', goal: 'One finding a line.' } }), refused(/known: missing; results: missing/))
  assert.equal(work.counts().total, count)
  const remove = registerWorker('branch-admission/1')
  t.after(remove)
  await git(repo, ['branch', 'chore'])
  try {
    await assert.rejects(work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('A type that is a branch.'), branch: 'chore/some-words' } }), refused(/branch:.*`?chore`?.*cannot hold chore\/\.\.\./))
    assert.equal(work.counts().total, count)
    const plain = await finished((await submit({ task: taskObject('No branch field, not looked at.') })).work)
    assert.equal(plain.status, 'succeeded', plain.reason)
  } finally {
    await git(repo, ['branch', '-D', 'chore'])
  }
  for (const type of ['feat', 'fix', 'docs', 'research', 'chore', 'release']) {
    const accepted = await finished((await submit({ task: { ...taskObject(`Accept ${type}.`), branch: `${type}/v2.words-3` } })).work)
    assert.equal(accepted.status, 'succeeded', accepted.reason)
  }
  const longest = await finished((await submit({ task: { ...taskObject('Accept 50 characters.'), branch: `feat/${'a'.repeat(50)}` } })).work)
  assert.equal(longest.status, 'succeeded', longest.reason)
})


const github = (): any => readState(join(home, 'github.json'))
const setGithub = (update: (state: any) => void) => updateState(join(home, 'github.json'), update)
async function publication(id: string): Promise<WorkView> {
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

/** One real commit on `parent` whose tree is only these empty files, and a submodule for a name that ends in a slash. */
async function crafted(parent: string, names: string[], { message = 'safe', env = {}, encoding = 'UTF-8' }: { message?: string; env?: Record<string, string>; encoding?: string } = {}): Promise<string> {
  // West of UTC: git decodes a commit as a whole, and leaves one in UTF-7 as it is where the `+` of a time zone is no UTF-7.
  const date = '1700000000 -0500'
  const blob = (await git(repo, ['hash-object', '-w', '--stdin'], {}, { input: '' })).trim()
  const tree = await git(repo, ['mktree', '-z'], {}, { input: names.map(name => name.endsWith('/') ? `160000 commit ${parent}\t${name.slice(0, -1)}\0` : `100644 blob ${blob}\t${name}\0`).join('') })
  return (await git(repo, ['-c', `i18n.commitEncoding=${encoding}`, 'commit-tree', tree.trim(), '-p', parent, '-m', message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, ...env })).trim()
}

/** The remote, the stand-in `gh` and its state file, made once for the file; each test that publishes asks for them and gets `gh` on its PATH and a Host that publishes. */
let hosted: Promise<string> | undefined
async function gitHost(t: TestContext): Promise<string> {
  hosted ??= (async () => {
    const remote = join(scratch, 'remote.git')
    await git(repo, ['init', '--bare', remote])
    await git(repo, ['remote', 'add', 'origin', 'https://github.com/test/project.git'])
    await git(repo, ['config', `url.${remote}.insteadOf`, 'https://github.com/test/project.git'])
    await git(repo, ['push', 'origin', 'main:dev'])
    mkdirSync(join(home, 'bin'))
    symlinkSync(resolvePath(import.meta.dirname, 'fixtures/gh.mjs'), join(home, 'bin/gh'))
    writeState(join(home, 'github.json'), { remote, prs: [], calls: [] })
    return remote
  })()
  const remote = await hosted
  const oldPath = process.env.PATH
  process.env.PATH = `${join(home, 'bin')}:${oldPath}`
  process.env.FAKE_GH_STATE = join(home, 'github.json')
  t.after(() => { process.env.PATH = oldPath; delete process.env.FAKE_GH_STATE })
  setGithub(s => { delete s.mode })
  await ctx.fiber.dispose()
  await start(undefined, [], true)
  return remote
}

/** Run `submit` while others fetch: a `git` first on the PATH follows each fetch of the Host, before it returns, with a fetch of `branch` in the same repository. */
async function whileOthersFetch<T>(branch: string, submit: () => Promise<T>): Promise<T> {
  const executable = join(home, 'bin', 'git')
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  const fetched = join(home, 'others-fetched')
  writeFileSync(executable, `#!/bin/sh
${realGit} "$@" || exit
case " $* " in *' fetch '*) ${realGit} -C '${repo}' fetch --quiet --refmap= origin 'refs/heads/${branch}' && echo fetched >>'${fetched}';; esac
`, { mode: 0o755 })
  try {
    const result = await submit()
    assert.ok(existsSync(fetched), 'another fetch completed during the admission')
    return result
  } finally { rmSync(executable); rmSync(fetched, { force: true }) }
}

test('the stand-in gh keeps every update of calls that run at once, reads whole, and is not stopped by a dead lock', { timeout: 300_000 }, async t => {
  await gitHost(t)
  const state = join(home, 'github.json')
  const gh = fileURLToPath(new URL('./fixtures/gh.mjs', import.meta.url))
  const run = (...args: string[]) => new Promise<number | null>(done => { const child = spawn(process.execPath, [gh, ...args], { env: process.env, stdio: 'ignore' }); child.on('close', done) })
  const kept = github()
  t.after(() => setGithub(s => { s.prs = kept.prs; s.calls = kept.calls }))
  setGithub(s => { s.prs = [{ number: 1, url: 'https://github.com/test/project/pull/1', title: 't', body: '', state: 'OPEN', isDraft: false, baseRefName: 'dev', headRefName: 'x', headRefOid: '', comments: [] }]; s.calls = [] })
  const bodies = Array.from({ length: 24 }, (_, i) => { const file = join(home, `comment-${i}.txt`); writeFileSync(file, `comment ${i}`); return file })
  let running = true
  let reads = 0
  const reader = (async () => { while (running) { github(); reads++; await new Promise(done => setTimeout(done, 1)) } })()
  const codes = await Promise.all(bodies.map(file => run('pr', 'comment', '1', '--repo', 'test/project', '--body-file', file)))
  running = false
  await reader
  assert.deepEqual(codes, bodies.map(() => 0))
  assert.ok(reads > 0)
  const after = github()
  assert.deepEqual(after.prs[0].comments.map((c: any) => c.body).sort(), bodies.map((_, i) => `comment ${i}`).sort())
  assert.equal(after.calls.length, bodies.length)

  // A lock whose holder is gone does not stop the next call.
  const dead = spawnSync(process.execPath, ['-e', ''])
  writeFileSync(`${state}.lock`, String(dead.pid))
  assert.equal(await run('pr', 'view', '1', '--repo', 'test/project', '--json', 'number'), 0)
  assert.equal(github().calls.length, bodies.length + 1)
})

// Uses the same controller, storage, Worker and Check ports as the other Work tests.
test('publishing renders the pinned Task and inert Worker statements, and records retries and git-host refusals', { timeout: 900_000 }, async t => {
  const remote = await gitHost(t)
  const credential = 'made-up-worker-login-value-1234567890'
  let loginValues = [credential, 'Task']
  const removeEmpty = work.registerWorker({ ref: 'empty/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [], run: async () => ({ status: 'failed' }) })
  const removeLogin = work.registerWorker({ ref: 'other/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => loginValues, run: async () => ({ status: 'failed' }) })
  // An encoding of the user's for a log changes nothing of what is found.
  for (const encoding of [undefined, 'UTF-7']) for (const location of ['changes', 'commit message']) await t.test(`refuses a credential in candidate ${location}${encoding === undefined ? '' : ` where a log is ${encoding}`}`, async t => {
    if (encoding !== undefined) {
      await git(repo, ['config', 'i18n.logOutputEncoding', encoding])
      t.after(() => git(repo, ['config', '--unset', 'i18n.logOutputEncoding']))
    }
    const prs = github().prs.length
    const calls = github().calls.length
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`, location === 'changes' ? '\0' + 'x'.repeat(5 * 1024 * 1024) + credential : 'safe', location === 'commit message' ? credential : 'safe') })
    const refused = await publication((await submit()).work)
    for (const view of [refused, await work.publish(refused.id)]) {
      assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
      assert.match(view.publication!.attempts.at(-1)!.reason!, new RegExp(`${location}.*other/login.*replace`))
      assert.equal(JSON.stringify(work.show(view.id)).includes(credential), false, 'the refusal never records the credential')
      assert.equal(await resolve(remote, `refs/heads/system/${view.id}`), undefined)
      assert.equal(view.status, 'succeeded')
      assert.ok(view.candidate)
    }
    assert.equal(github().prs.length, prs)
    assert.equal(github().calls.slice(calls).some((c: any) => c.args[0] === 'api' || ['create', 'comment'].includes(c.args[1])), false)
  })
  // The Work starts from a commit that the destination does not hold; the Worker's own change is safe.
  for (const [from, location] of [['one commit', 'changes'], ['a commit that a later one undoes', 'changes'], ['the message of a commit', 'commit message'], ['a merge', 'changes'], ['a commit with a local replacement', 'changes']] as const) await t.test(`refuses a credential in ${from} before the Worker's change`, async t => {
    const held = await snapshot(repo, (await resolve(remote, 'refs/heads/dev'))!)
    const clean = await change(held, 'clean.txt')
    let added = await change(held, 'from.txt', location === 'changes' ? credential : 'safe', location === 'commit message' ? credential : 'safe')
    if (from === 'a commit that a later one undoes') added = await change(added, 'from.txt', 'safe')
    let ref = added.commit
    if (from === 'a merge') {
      const other = await change(held, 'other.txt')
      const tree = (await change(clean, 'merged.bin', '\0' + credential)).tree
      ref = (await git(repo, ['commit-tree', tree, '-p', clean.commit, '-p', other.commit, '-m', 'merge'])).trim()
    }
    if (from === 'a commit with a local replacement') {
      await git(repo, ['replace', ref, clean.commit])
      t.after(() => git(repo, ['replace', '-d', ref]))
    }
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const refused = await publication((await work.submit({ workflow: 'development', repository: repo, ref, task: taskObject(`Start from ${from}.`) })).work)
    assert.equal(refused.publication!.attempts[0]!.outcome, 'failed')
    assert.match(refused.publication!.attempts[0]!.reason!, new RegExp(`${location}.*other/login.*replace`))
    assert.equal(JSON.stringify(refused.publication).includes(credential), false)
    assert.equal(await resolve(remote, `refs/heads/system/${refused.id}`), undefined)
  })
  // The other parts of a commit, the Worker's own change again safe.
  const encoded = credential.replaceAll('-', '+AC0-')
  const decodable = 'made-up+AGE-worker-login-value-1234567890'
  loginValues = [credential, decodable]
  const people = ['AUTHOR_NAME', 'AUTHOR_EMAIL', 'COMMITTER_NAME', 'COMMITTER_EMAIL']
  const cases: [string, string, (held: string) => Promise<string>][] = [
    ['the name of an empty file', 'name of a file', held => crafted(held, [credential])],
    ['the new name of an empty file', 'name of a file', async held => crafted(await crafted(held, ['before.txt']), [credential])],
    ['the name of a submodule that a diff ignores', 'name of a file', held => crafted(held, [`${credential}/`])],
    ...people.map((part): (typeof cases)[number] => [`the ${part} of a commit in UTF-7`, 'author or committer', held => crafted(held, [], { env: { [`GIT_${part}`]: encoded }, encoding: 'UTF-7' })]),
    ['the message of a commit in UTF-7', 'commit message', held => crafted(held, [], { message: encoded, encoding: 'UTF-7' })],
    ['a message that is not in the encoding its commit declares', 'commit message', held => crafted(held, [], { message: decodable, encoding: 'UTF-7' })],
  ]
  await git(repo, ['config', 'diff.ignoreSubmodules', 'all'])
  for (const [from, location, made] of cases) await t.test(`refuses a credential in ${from}`, async () => {
    const ref = await made((await resolve(remote, 'refs/heads/dev'))!)
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const refused = await publication((await work.submit({ workflow: 'development', repository: repo, ref, task: taskObject(`Start from ${from}.`) })).work)
    assert.equal(refused.publication!.attempts[0]!.outcome, 'failed')
    assert.match(refused.publication!.attempts[0]!.reason!, new RegExp(`${location}.*other/login.*replace`))
    for (const value of loginValues) assert.equal(JSON.stringify(refused.publication).includes(value), false)
    assert.equal(await resolve(remote, `refs/heads/system/${refused.id}`), undefined)
  })
  await git(repo, ['config', '--unset', 'diff.ignoreSubmodules'])
  loginValues = [credential, 'Task']
  await t.test('does not read a commit again that the destination holds, also one behind a branch that moved there or only behind a tag', async t => {
    const dev = await snapshot(repo, (await resolve(remote, 'refs/heads/dev'))!)
    const held = await change(dev, 'old.txt', credential, credential)
    const tagged = await change(dev, `${credential}.txt`, credential, credential)
    await git(repo, ['push', 'origin', `${tagged.commit}:refs/tags/kept`])
    // Each parent brings the merge a line and a file that only the other parent lacks.
    const tree = (await change(await change(dev, 'old.txt', credential), `${credential}.txt`, credential)).tree
    const merged = (await git(repo, ['commit-tree', tree, '-p', tagged.commit, '-p', held.commit, '-m', 'merge'])).trim()
    await git(repo, ['push', 'origin', `${held.commit}:refs/heads/old`])
    // Only the destination has the new tip of the branch.
    const tip = (await git(remote, ['commit-tree', held.tree, '-p', held.commit, '-m', 'moved there'])).trim()
    await git(remote, ['update-ref', 'refs/heads/old', tip])
    await git(repo, ['tag', '-a', '-m', credential, 'local-note', held.commit])
    // With the last one a push sends the commits of submodules, which nothing looked at, and not the branch.
    const settings = [['push.followTags', 'true'], ['fetch.prune', 'true'], ['fetch.pruneTags', 'true'], ['push.recurseSubmodules', 'only']] as const
    for (const [setting, value] of settings) await git(repo, ['config', setting, value])
    const before = github().prs
    t.after(async () => {
      // The tests after this one count the pull requests.
      setGithub(s => { s.prs = before })
      for (const [setting] of settings) await git(repo, ['config', '--unset', setting])
      await git(repo, ['tag', '-d', 'local-note'])
      await git(remote, ['update-ref', '-d', 'refs/heads/old'])
      await git(remote, ['update-ref', '-d', 'refs/tags/kept'])
    })
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const published = await publication((await work.submit({ workflow: 'development', repository: repo, ref: merged, task: taskObject('Start from a held commit.') })).work)
    assert.equal(published.publication!.attempts[0]!.outcome, 'opened', published.publication!.attempts[0]!.reason)
    assert.equal(await resolve(remote, 'refs/tags/local-note', 'tree'), undefined, 'the push sends the commits only')
    assert.equal(await resolve(repo, 'refs/tags/local-note'), held.commit, 'the fetch removes no tag')
    await git(remote, ['update-ref', '-d', `refs/heads/system/${published.id}`])
  })
  await t.test('refuses a credential in a commit that one of the push addresses lacks, though the fetch address holds it', async t => {
    const lacking = join(scratch, 'lacking.git')
    await git(repo, ['init', '--bare', lacking])
    const held = await change(await snapshot(repo, (await resolve(remote, 'refs/heads/dev'))!), 'held.txt', credential)
    await git(repo, ['push', 'origin', `${held.commit}:refs/heads/held`])
    for (const url of [remote, lacking]) await git(repo, ['config', '--add', 'remote.origin.pushurl', url])
    t.after(async () => {
      await git(repo, ['config', '--unset-all', 'remote.origin.pushurl'])
      await git(remote, ['update-ref', '-d', 'refs/heads/held'])
    })
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const refused = await publication((await work.submit({ workflow: 'development', repository: repo, ref: held.commit, task: taskObject('Start from a commit held at one address.') })).work)
    assert.equal(refused.publication!.attempts[0]!.outcome, 'failed')
    assert.match(refused.publication!.attempts[0]!.reason!, /changes.*other\/login.*replace/)
    for (const address of [remote, lacking]) assert.equal(await resolve(address, `refs/heads/system/${refused.id}`), undefined)
  })
  await t.test('refuses a credential of an Account that was removed', async () => {
    const removed = 'made-up-removed-login-value-1234567890'
    const remove = work.registerWorker({ ref: 'removed/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [removed], run: async () => ({ status: 'failed' }) })
    await work.replaceWorkers(async () => remove())
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`, removed) })
    assert.match((await publication((await submit()).work)).publication!.attempts.at(-1)!.reason!, /changes.*removed\/login.*replace/)
  })
  // A partial answer lacks one commit of the two that the push would send, and git says nothing of it.
  const unread = /diff.*could not be read/
  for (const [unreadable, argument, reason, partial] of [
    ['an unreadable candidate diff', '-p', unread, false],
    ['an unreadable list of what the destination holds', 'ls-remote', /destination holds could not be read/, false],
    ['a partial candidate diff', '-p', unread, true],
    ['a partial list of file names', '--name-status', unread, true],
    ['a partial answer of the commits', '--batch', unread, true],
    ['a partial log of the messages', '%B', unread, true],
  ] as const) await t.test(`refuses ${unreadable} without retaining git output`, async () => {
    const executable = join(home, 'bin', 'git')
    const answer = join(scratch, 'unreadable-git.mjs')
    const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    const checks = behave.check
    const calls = github().calls.length
    const ref = await crafted((await resolve(remote, 'refs/heads/dev'))!, ['first.txt'])
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    behave.check = async request => {
      writeFileSync(answer, `import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (!${partial}) { process.stderr.write(${JSON.stringify(credential)}); process.exit(1) }
const input = readFileSync(0, 'utf8')
const result = spawnSync(${JSON.stringify(realGit)}, args, { input: args.includes('--batch') ? input.replace('${ref}\\n', '') : input + '^${ref}\\n', stdio: ['pipe', 'inherit', 'inherit'] })
process.exit(result.status ?? 1)
`)
      // Only the call under test starts Node: a publication makes many others.
      writeFileSync(executable, `#!/bin/sh
for one; do case "$one" in *'${argument}') exec '${process.execPath}' '${answer}' "$@";; esac; done
exec '${realGit}' "$@"
`, { mode: 0o755 })
      return passing(request)
    }
    try {
      const refused = await publication((await submit({ ref })).work)
      for (const view of [refused, await work.publish(refused.id)]) {
        assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
        assert.match(view.publication!.attempts.at(-1)!.reason!, reason)
        assert.equal(JSON.stringify(work.show(view.id)).includes(credential), false)
        assert.equal(await resolve(remote, `refs/heads/system/${view.id}`), undefined)
      }
      assert.equal(github().calls.slice(calls).some((c: any) => c.args[0] === 'api' || ['create', 'comment'].includes(c.args[1])), false)
    } finally { rmSync(executable, { force: true }); behave.check = checks }
  })
  // A table cell holds a requirement on one line with its pipes escaped: the value is looked for in the requirement itself.
  const split = 'made-up|login\nvalue-1234567890'
  // A Worker's long line is broken at a space, here one inside the value.
  const spaced = 'session=made-up; other=login-value'
  loginValues = [credential, split, spaced]
  for (const location of ['title', "Worker's statement", 'Task']) await t.test(`refuses a credential in the ${location}`, async () => {
    const before = github()
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, reason: location === "Worker's statement" ? `${'x'.repeat(80)} ${spaced}` : 'safe' } })
    const refused = await publication((await submit({ task: { ...taskObject(`Refuse ${location}`), title: location === 'title' ? credential : 'Safe title', acceptance: [{ id: 'add-file', requirement: location === 'Task' ? `Add ${split}.` : 'Add the file.' }] } })).work)
    for (const view of [refused, await work.publish(refused.id)]) {
      assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
      assert.match(view.publication!.attempts.at(-1)!.reason!, new RegExp(`${location}.*other/login.*replace`))
      assert.equal(JSON.stringify(view.publication).includes(credential), false)
      assert.equal(await resolve(remote, `refs/heads/system/${view.id}`), undefined)
    }
    assert.equal(github().prs.length, before.prs.length)
    assert.equal(github().calls.slice(before.calls.length).some((c: any) => c.args[0] === 'api' || ['create', 'comment'].includes(c.args[1])), false, 'no value reaches even the Markdown API')
  })
  loginValues = ['Task']
  t.after(() => { removeLogin(); removeEmpty() })
  const oldPath = process.env.PATH!.slice(join(home, 'bin').length + 1)
  const attemptRoot = '/tmp/publication-attempt'
  const statement = `${attemptRoot}/added.txt:1 ${repo}/tracked.txt /private/elsewhere @someone #12 fixes #12 [link](https://example.com/path) <b>hello</b> | </details>\n\`\`\`\nfixes #12`
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, reason: statement, criteria: [{ ...report.criteria[0]!, evidence: statement }] }, prompt: `PRIVATE MEMORY NEVER PUBLISHED\nYour working directory is ${attemptRoot}.\n`, usage: { inputTokens: 10, outputTokens: 20, durationMs: 1520600, costUsd: 0.25 } })
  const instructions = { ...taskObject('Publish paragraphs.'), context: `First paragraph.\n\nSecond paragraph: /proc/<pid>/environ ${attemptRoot}/file @someone #12`, constraints: ['First constraint.', 'Second constraint.'] }
  // The Host inherited a selector of another repository: the push does not follow it.
  process.env.GIT_DIR = join(stranger, '.git')
  t.after(() => { delete process.env.GIT_DIR })
  const view = await publication((await submit({ task: instructions })).work)
  delete process.env.GIT_DIR
  assert.equal(view.publication!.attempts[0]!.outcome, 'opened', view.publication!.attempts[0]!.reason)
  const body: string = github().prs[0].body
  assert.ok(body.startsWith(`System Host: Work ${view.id}\n\n## What changes\n\n### Goal\n\n${instructions.goal}\n\n`), body)
  assert.deepEqual(outline(body), ['## What changes', '### Goal', "### Worker's summary", '## Acceptance criteria', '## Check', '## Details', ...folded('The other fields of the Task: context, constraints', '### Context', '### Constraints'), ...folded("The Worker's evidence for each criterion"), ...folded('The record of the Work: Workflow, base commit, Attempts, Check')])
  const [changes, criteriaPart, checkPart, details] = body.split(/^## .*$/m).slice(1) as [string, string, string, string]
  const mapped = statement.replaceAll(`${attemptRoot}/`, '').replaceAll(`${repo}/`, '').replace('/private/elsewhere', '[path outside repository]').replace(' [link]', '\n[link]')
  const inert = `\n\n\`\`\`\`\n${mapped}\n\`\`\`\`\n`
  assert.ok(changes.endsWith(`### Worker's summary\n\nThe Worker's own statement, not a Verdict.${inert}\n`), changes)
  assert.equal(criteriaPart.trim(), '| Criterion | Status the Worker reported | Requirement |\n| --- | --- | --- |\n| `add-file` | met | Add the file. |')
  assert.equal(checkPart.trim(), `**${view.check!.name}** — ${view.check!.verdict} on commit \`${view.check!.subject}\` in 0.0 min`)
  // `<pid>` would be a tag, so this one field is fenced; the other is rendered.
  assert.ok(details.includes(`### Context\n\n\`\`\`\n${instructions.context}\n\`\`\`\n\n### Constraints\n\n- First constraint.\n- Second constraint.\n\n</details>`), details)
  assert.ok(details.includes(`The Worker's own statement, not a Verdict.\n\n\`add-file\` — met${inert}`), details)
  assert.ok(!body.includes('### Title'))
  assert.ok(!body.replace(instructions.context, '').includes(attemptRoot) && !body.includes(repo))
  assert.ok(!body.includes('PRIVATE MEMORY'))
  for (const value of [
    `Check: ${view.check!.name}, ${view.check!.verdict}`, `Commit: \`${view.check!.subject}\``,
    `Command: \`${view.check!.run}\``, 'Duration: 0.005 s', 'Exit status: 0; timed out: false',
    ...(['stdout', 'stderr'] as const).flatMap(key => view.check![key] ? [view.check![key]!] : []),
    `Work: \`${view.id}\``, `Workflow: development, version ${view.workflow.version}`, 'Tier: standard',
    `Base commit: \`${view.base!.commit}\``,
    `${view.steps[0]!.id}, ${view.steps[0]!.attempts[0]!.id}: fake/1; input tokens: 10; output tokens: 20; 25.3 min; $0.25`,
  ]) assert.ok(details.includes(value), value)

  // A Work whose status is `succeeded` is counted as running while its publication try is in flight: the stand-in `gh` waits for its state lock.
  const lock = `${join(home, 'github.json')}.lock`
  const quiet = work.counts().running
  setGithub(s => { s.mode = 'fail-create' })
  writeFileSync(lock, String(process.pid), { flag: 'wx' })
  let held = true
  try {
    const flying = (await submit({ task: taskObject('Count the try in flight.') })).work
    while (work.show(flying)?.status === 'running') await new Promise(done => setTimeout(done, 10))
    assert.equal(work.show(flying)!.status, 'succeeded')
    assert.equal(work.counts().running, quiet + 1, 'a succeeded Work whose publication try is in flight is running')
    assert.equal(work.facts().works.find(({ view }) => view.id === flying)!.publishing, true)
    rmSync(lock); held = false
    assert.equal((await publication(flying)).publication!.attempts[0]!.outcome, 'failed')
    assert.equal(work.counts().running, quiet, 'the outcome is recorded: the Work is no longer counted')
    assert.equal(work.facts().works.find(({ view }) => view.id === flying)!.publishing, false)
  } finally { if (held) rmSync(lock, { force: true }); setGithub(s => { delete s.mode }) }

  // A Task that names a user, outside a code span, is posted with its fields fenced; a failed rendering posts nothing.
  const rendered = () => github().calls.filter((c: any) => c.args[0] === 'api').length
  const sentence = 'The fields of the Task are shown as written, because rendered they would notify a user or a team.'
  const naming = { ...taskObject('Name a user.'), goal: 'Ask @alice to look, with ```` inside.', acceptance: [{ id: 'add-file', requirement: 'Tell @alice: a|b.' }] }
  const noMention = (text: string) => assert.ok(!/user-mention/.test(spawnSync(process.execPath, [resolvePath(import.meta.dirname, 'fixtures/gh.mjs'), 'api', 'markdown', '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ text }), env: process.env }).stdout), text)
  setGithub(s => { s.users = ['alice']; s.mode = 'fail-render' })
  const prs = github().prs.length
  const unrendered = await publication((await submit({ task: naming })).work)
  assert.equal(unrendered.publication!.attempts[0]!.outcome, 'failed')
  assert.match(unrendered.publication!.attempts[0]!.reason!, /rendering failed/)
  assert.equal(github().prs.length, prs, 'nothing is opened when the rendering fails')
  setGithub(s => { delete s.mode })
  await work.publish(unrendered.id)
  assert.equal(github().prs.length, prs + 1)
  const fencedBody: string = github().prs.at(-1).body
  assert.ok(fencedBody.includes(`\n\n${sentence}\n\n## What changes\n\n### Goal\n\n\`\`\`\`\`\n${naming.goal}\n\`\`\`\`\`\n`), fencedBody)
  assert.ok(fencedBody.includes('| `add-file` | met | `Tell @alice: a\\|b.` |'), fencedBody)
  noMention(fencedBody)
  const asked = rendered()
  await work.publish(unrendered.id)
  assert.equal(rendered(), asked, 'a pull request already open is not rendered again')
  setGithub(s => { delete s.users })

  const hook = join(remote, 'hooks/pre-receive')
  writeFileSync(hook, '#!/bin/sh\necho unexpected-push >&2\nexit 1\n', { mode: 0o755 })
  const creates = github().calls.filter((c: any) => c.args[1] === 'create').length
  const again = await work.publish(view.id)
  assert.deepEqual({ ...again.publication!.attempts.at(-1), at: '' }, { at: '', outcome: 'found', number: 1, url: github().prs[0].url })
  assert.equal(github().calls.filter((c: any) => c.args[1] === 'create').length, creates)
  rmSync(hook)
  for (const [state, expected] of [['OPEN', 'open'], ['CLOSED', 'closed'], ['MERGED', 'merged']] as const) {
    setGithub(s => { s.prs[0].state = state; s.prs[0].isDraft = false })
    if (state === 'CLOSED' || state === 'MERGED') {
      const flags = state === 'MERGED' ? ['--state', 'merged'] : []
      const answer = spawnSync(process.execPath, [resolvePath(import.meta.dirname, 'fixtures/gh.mjs'), 'pr', 'list', '--repo', 'test/project', '--head', `system/${view.id}`, '--json', 'number', ...flags], { encoding: 'utf8', env: process.env })
      assert.equal(answer.status, 0, answer.stderr)
      assert.deepEqual(JSON.parse(answer.stdout), state === 'CLOSED' ? [] : [{ number: 1 }], 'gh defaults to open and honors an explicit state')
    }
    assert.equal((await work.inspect(view.id))!.publication?.state, expected)
    if (state !== 'OPEN') {
      assert.match((await work.publish(view.id)).publication!.attempts.at(-1)!.reason!, /closed|merged/)
      assert.equal(github().prs.length, 2)
    }
  }
  setGithub(s => { s.mode = 'unreachable' })
  const unknown = (await work.inspect(view.id))!
  assert.equal(unknown.publication?.state, 'unknown')
  assert.match(unknown.publication!.reason!, /could not reach/)
  assert.equal(unknown.publication?.number, 1)
  setGithub(s => { delete s.mode; s.prs[0].state = 'OPEN' })
  for (const mode of ['fail-create', 'lost-create', 'signed-out']) {
    setGithub(s => { s.mode = mode })
    const failed = await publication((await submit()).work)
    assert.equal(failed.status, 'succeeded')
    assert.equal(failed.integration.state, 'done')
    assert.equal(failed.publication?.attempts[0]?.outcome, 'failed')
    assert.match(failed.publication!.attempts[0]!.reason!, /opening failed|answer was lost|gh auth login/)
    assert.equal(failed.publication?.attempts[0]?.commit, mode === 'signed-out' ? undefined : failed.candidate?.commit)
    setGithub(s => { delete s.mode })
    if (mode === 'signed-out') {
      process.env.PATH = ''
      assert.match((await work.publish(failed.id)).publication!.attempts.at(-1)!.reason!, /gh is not installed/)
      process.env.PATH = `${join(home, 'bin')}:${oldPath}`
    }
    const before = work.show(failed.id)!.publication!.attempts.length
    if (mode === 'lost-create') writeFileSync(hook, '#!/bin/sh\necho unexpected-push >&2\nexit 1\n', { mode: 0o755 })
    const results = await Promise.all([work.publish(failed.id), work.publish(failed.id)])
    assert.ok(results.every(r => r.publication!.attempts.length === before + 1))
    const pr = github().prs.find((p: any) => p.headRefName === `system/${failed.id}`)
    assert.equal(results[0]!.publication!.attempts.at(-1)!.outcome, mode === 'lost-create' ? 'found' : 'opened')
    assert.equal(results[0]!.publication!.number, pr.number)
    assert.equal(results[0]!.publication!.url, pr.url)
    if (mode === 'lost-create') rmSync(hook)
    if (mode === 'fail-create') {
      setGithub(s => { s.prs.find((p: any) => p.number === pr.number).baseRefName = 'other' })
      assert.match((await work.publish(failed.id)).publication!.attempts.at(-1)!.reason!, /base/)
      setGithub(s => { const p = s.prs.find((p: any) => p.number === pr.number); p.baseRefName = 'dev'; s.prs.push({ ...p, number: 100 }) })
      assert.match((await work.publish(failed.id)).publication!.attempts.at(-1)!.reason!, /more than one/)
      setGithub(s => { s.prs = s.prs.filter((p: any) => p.number !== 100) })
    }
  }
  // A refused push is retryable; repairs fetch and pin a human's remote commit.
  writeFileSync(hook, '#!/bin/sh\necho push-refused >&2\nexit 1\n', { mode: 0o755 })
  const failed = await publication((await submit()).work)
  assert.match(failed.publication!.attempts[0]!.reason!, /push-refused/)
  rmSync(hook)
  const original = await work.publish(failed.id)
  const human = await change(original.candidate!, 'human.txt', 'human contribution')
  await git(repo, ['push', 'origin', `${human.commit}:system/${original.id}`])
  const repairTask = { ...taskObject('Repair with lost comment.'), title: 'Repair with lost comment.', repairs: original.id }
  setGithub(s => { s.mode = 'lost-comment' })
  const receipt = await work.submit({ workflow: 'development', repository: repo, task: repairTask })
  assert.equal(receipt.base?.commit, human.commit)
  const repaired = await publication(receipt.work)
  assert.equal(repaired.candidate?.parent, human.commit)
  assert.equal(repaired.status, 'succeeded')
  assert.match(repaired.publication!.attempts[0]!.reason!, /answer was lost/)
  setGithub(s => { delete s.mode })
  await work.publish(repaired.id)
  const pr = github().prs.find((p: any) => p.number === original.publication!.number)
  assert.equal(pr.comments.length, 1)
  assert.ok(pr.comments[0].body.startsWith(`System Host: Work ${repaired.id}\n\n## What changes\n\n### Title\n\nRepair with lost comment.\n\n### Goal\n\n`))
  const restoreWorker = behave.worker
  const removeRepairLogin = work.registerWorker({ ref: 'repair/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [credential], run: async () => ({ status: 'failed' }) })
  for (const location of ['changes', 'title', "Worker's statement"]) await t.test(`refuses a repair credential in ${location}`, async () => {
    const before = await resolve(remote, `refs/heads/system/${original.id}`)
    const calls = github().calls.length
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`, location === 'changes' ? credential : 'safe'), report: { ...report, reason: location === "Worker's statement" ? credential : 'safe' } })
    const refused = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: `Refuse repair ${location}`, title: location === 'title' ? credential : 'Safe repair' } })).work)
    for (const view of [refused, await work.publish(refused.id)]) {
      assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
      assert.match(view.publication!.attempts.at(-1)!.reason!, new RegExp(`${location}.*repair/login.*replace`))
      assert.equal(JSON.stringify(view.publication).includes(credential), false)
    }
    assert.equal(await resolve(remote, `refs/heads/system/${original.id}`), before, 'no repair commit was pushed')
    assert.equal(github().prs.find((p: any) => p.number === pr.number).comments.length, 1)
    assert.equal(github().calls.slice(calls).some((c: any) => c.args[0] === 'api' || ['create', 'comment'].includes(c.args[1])), false)
  })
  removeRepairLogin()
  behave.worker = restoreWorker
  for (const [repairs, ref, reason] of [['unknown', undefined, /unknown/], [repaired.id, undefined, new RegExp(original.id)], [original.id, 'HEAD', /ref/]] as const) {
    await assert.rejects(work.submit({ workflow: 'development', repository: repo, ...(ref ? { ref } : {}), task: { ...repairTask, repairs } }), (e: any) => /repairs/.test(e.message) && reason.test(e.message))
  }
  await assert.rejects(work.submit({ workflow: 'development', repository: stranger, task: repairTask }), /repairs:.*another repository/)
  setGithub(s => { s.prs.find((p: any) => p.number === pr.number).state = 'CLOSED' })
  await assert.rejects(work.submit({ workflow: 'development', repository: repo, task: repairTask }), /repairs:.*open pull request/)
  setGithub(s => { s.prs.find((p: any) => p.number === pr.number).state = 'OPEN' })
  // The comment of a repair that names a user is fenced too.
  setGithub(s => { s.users = ['alice']; s.mode = 'fail-render' })
  const naming2 = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: 'Ask @alice to look.' } })).work)
  assert.match(naming2.publication!.attempts[0]!.reason!, /rendering failed/)
  assert.equal(github().prs.find((p: any) => p.number === pr.number).comments.length, 1, 'no comment is posted when the rendering fails')
  setGithub(s => { delete s.mode })
  await work.publish(naming2.id)
  const comments = github().prs.find((p: any) => p.number === pr.number).comments
  assert.equal(comments.length, 2)
  assert.ok(comments[1].body.includes(`\n\n${sentence}\n\n## What changes\n\n### Title\n\n\`\`\`\nRepair with lost comment.\n\`\`\`\n\n### Goal\n\n\`\`\`\nAsk @alice to look.\n\`\`\``), comments[1].body)
  noMention(comments[1].body)
  const askedRepair = rendered()
  await work.publish(naming2.id)
  assert.equal(rendered(), askedRepair, 'a comment already posted is not rendered again')
  setGithub(s => { delete s.users })
  const normalWorker = behave.worker
  let release!: () => void
  const gate = new Promise<void>(done => { release = done })
  t.after(() => release())
  behave.worker = async (request, ref) => { await gate; return normalWorker(request, ref) }
  const moving = await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: 'Repair while branch moves.' } })
  await until(() => seen.worker.some(request => request.work === moving.work))
  const moved = await change(naming2.candidate!, 'moved.txt', 'remote moved')
  await git(repo, ['push', 'origin', `${moved.commit}:system/${original.id}`])
  release()
  const refusedPush = await publication(moving.work)
  assert.equal(refusedPush.status, 'succeeded')
  assert.equal(refusedPush.check?.verdict, 'pass')
  assert.match(refusedPush.publication!.attempts[0]!.reason!, /branch moved.*new repair is needed/)
  assert.equal(await git(repo, ['ls-remote', 'origin', `refs/heads/system/${original.id}`]).then(s => s.split(/\s/)[0]), moved.commit)
  assert.equal(github().prs.find((p: any) => p.number === pr.number).comments.length, 2)
  // A line of the Memory in a Worker's report is not posted in a body or in a repair comment; a Task field is posted as written. A title is mapped like the body.
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memoryFile, '- Never push to main directly.\n')
  const quoting = { ...report, reason: 'I recall: Never push to main directly.', criteria: [{ ...report.criteria[0]!, evidence: 'Never push to main directly. at added.txt:1' }] }
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: quoting })
  behave.check = async request => passing(request)
  const quoted = await publication((await submit({ task: { ...taskObject('Never push to main directly.'), title: `Fix ${homedir()}/secret now` } })).work)
  const quotedPr = github().prs.find((p: any) => p.headRefName === `system/${quoted.id}`)
  assert.ok(quotedPr.body.includes('I recall: [line of the Memory]') && quotedPr.body.includes('[line of the Memory] at added.txt:1'), quotedPr.body)
  assert.equal(quotedPr.body.split('Never push').length, 2, 'only the goal says it')
  assert.ok(quotedPr.body.includes('### Goal\n\nNever push to main directly.'), 'a Task field is posted as written')
  assert.equal(quotedPr.title, 'Fix [path outside repository] now')
  const quotedRepair = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: 'Never push to main directly.' } })).work)
  assert.equal(quotedRepair.publication!.attempts[0]!.outcome, 'found', quotedRepair.publication!.attempts[0]!.reason)
  const quotedComment: string = github().prs.find((p: any) => p.number === pr.number).comments.at(-1).body
  assert.ok(quotedComment.includes(`System Host: Work ${quotedRepair.id}`) && quotedComment.includes('I recall: [line of the Memory]') && quotedComment.includes('### Goal\n\nNever push to main directly.'), quotedComment)
  rmSync(memoryFile)
  behave.worker = normalWorker
  const calls = github().calls.length
  for (const failCheck of [true, false]) {
    behave.worker = async request => failCheck ? normalWorker(request, 'fake/1') : { status: 'failed', reason: 'blocked' }
    behave.check = async request => passing(request, { exitCode: 1 })
    const v = await finished((await submit()).work)
    await assert.rejects(work.publish(v.id), /candidate.*passed/)
    assert.equal(v.status, 'failed')
    assert.equal(await resolve(remote, `refs/heads/system/${v.id}`), undefined)
  }
  assert.equal(github().calls.length, calls)

  await t.test('publishes a candidate that only removes a login value, also from the name of a file', async () => {
    loginValues = [credential, 'Task']
    const base = await change(await change(view.base!, 'login.txt', `${credential}\n`), `${credential}.txt`)
    await git(repo, ['push', 'origin', `${base.commit}:refs/heads/login`])
    behave.worker = async request => ({ status: 'succeeded', change: { ...await snapshot(repo, await crafted(request.base!.commit, ['login.txt'])), parent: request.base!.commit } })
    behave.check = async request => passing(request)
    const published = await publication((await submit({ ref: base.commit })).work)
    assert.equal(published.publication!.attempts[0]!.outcome, 'opened', published.publication!.attempts[0]!.reason)
    assert.equal(await resolve(remote, `refs/heads/system/${published.id}`), published.candidate!.commit)
    assert.ok(github().prs.some((pr: any) => pr.headRefName === `system/${published.id}`), 'a pull request was opened')
  })

  // A `gh` that exits before it reads its input fails that one call and does not stop the process.
  setGithub(s => { s.mode = 'exit-before-read' })
  let uncaught = 0
  const listeners = process.listeners('uncaughtException')
  process.removeAllListeners('uncaughtException')
  process.on('uncaughtException', () => { uncaught++ })
  try {
    await assert.rejects(rendersMention('test/project', 'x'.repeat(300_000)), /gh auth login/)
    await new Promise(done => setTimeout(done, 100))
  } finally {
    process.removeAllListeners('uncaughtException')
    for (const listener of listeners) process.on('uncaughtException', listener)
  }
  assert.equal(uncaught, 0, 'no EPIPE reaches the process')
  setGithub(s => { delete s.mode })
})

test('a publication that is pending at a start waits until every row is mounted, and asks a Worker registered last for its login values', { timeout: 300_000 }, async t => {
  const remote = await gitHost(t)
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  const credential = 'made-up-late-login-value-1234567890'
  const next = async (allMounted: boolean) => { await ctx.fiber.dispose(); await start(undefined, [], true, undefined, 'fake/1', undefined, allMounted) }
  const late = () => work.registerWorker({ ref: 'late/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [credential], run: async () => ({ status: 'failed' }) })
  const said: string[] = []
  const write = process.stderr.write.bind(process.stderr)
  t.mock.method(process.stderr, 'write', ((text: string, ...rest: []) => { said.push(String(text)); return write(text, ...rest) }) as typeof process.stderr.write)
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`, credential) })
  await next(true)
  late()
  const { work: id } = await submit()
  await publication(id)
  // As if the Host was killed before it recorded the try: the next one finds the publication pending as it starts.
  const works = ctx.storageDomain.get('system_work')!.table('work')
  const record = works.get(id) as WorkRecord
  await works.put(id, { ...record, events: record.events.filter(event => event.type !== 'published') } as never)
  await next(false)
  await assert.rejects(work.publish(id), refused(/once every row .* is mounted/))
  await new Promise(done => setTimeout(done, 100))
  assert.equal(work.show(id)!.publication?.attempts.length ?? 0, 0)
  late()
  work.rowsMounted()
  const { attempts } = (await publication(id)).publication!
  assert.match(attempts[0]!.reason!, /changes.*late\/login.*replace/)
  assert.equal(attempts[0]!.reason!.includes(credential), false)
  assert.equal(await resolve(remote, `refs/heads/system/${id}`), undefined)
  assert.deepEqual(said.filter(line => line.includes('publishing')), [], 'waiting is no failure to report')
})

test('repositoryPaths maps a path of the machine wherever it stands and leaves a path in the repository, a tag and a URL', () => {
  const out = '[path outside repository]'
  const machine = [homedir(), tmpdir()]
  for (const root of machine) {
    for (const [before, after] of [['**', '**'], ['a,', ''], ['ran;', ''], ['|', '|'], ['file://', ''], ['at ', '']]) {
      assert.equal(repositoryPaths(`${before}${root}/x/y${after}`, []), `${before}${out}${after}`, `${before}${root}`)
    }
  }
  assert.equal(repositoryPaths(`${join(scratch, 'repo')}/a.ts and ${join(scratch, 'w')}/b.ts`, ['Your working directory is ' + join(scratch, 'w') + '.\n'], join(scratch, 'repo')), 'a.ts and b.ts')
  assert.equal(repositoryPaths('https://example.org/a/b', []), 'https://example.org/a/b')
  assert.equal(repositoryPaths(`https://example.org${tmpdir()}/b`, []), `https://example.org${tmpdir()}/b`)
  // A path that is under neither directory of the machine.
  for (const [text, shown] of [
    ['**/srv/data/x**', `**${out}**`], ['**/srv/data/x** and **b**', `**${out}** and **b**`], ['**/srv/data/x is gone**.', `**${out} is gone**.`], ['**/srv/data/**', `**${out}**`],
    ['*/srv/data/x*', `*${out}*`], ['__/srv/data/x__', `__${out}__`], ['_/srv/my_data/x_', `_${out}_`], ['~~/srv/data/x~~', `~~${out}~~`], ['**_/srv/data/x_**', `**_${out}_**`],
    // What follows the word of the path decides nothing: a longer closing run, one in two steps, a glob in a code span.
    ['**/srv/a and *b***', `**${out} and *b***`], ['*/srv/a and **b***', `*${out} and **b***`], ['***/srv/a** b*', `***${out}** b*`],
    ['**/srv/data (old)/**', `**${out} (old)/**`], ['**/srv/a and /srv/b/**', `**${out} and ${out}`],
    ['**/srv/a holds the `**/*.ts` files**', `**${out} holds the \`**/*.ts\` files**`], ['**/srv/a: `src/**/x` is read**', `**${out}: \`src/**/x\` is read**`], ['*/srv/a and `*.ts`*', `*${out} and \`*.ts\`*`],
    ['***/srv/***', `***${out}***`], ['_/srv/*.ts_', `_${out}_`], ['**/srv/a*/b_/x**.', `**${out}**.`],
    // A glob that neither the word itself nor an opening backtick right before it shows.
    ['**/tests/a.ts', `**${out}`], ['**/a.ts,**/b.ts', `**${out},**${out}`], ['`src/a **/tests/b.ts`', `\`src/a **${out}\``], ['`_/a`', `\`_${out}\``], ['`***/a`', `\`***${out}\``],
    ['`*-*-* */2:00`', `\`*-*-* *${out}\``], ['``a ` **/b.ts``', `\`\`a \` **${out}\`\``], ['```\n**/a.ts\n```', `\`\`\`\n**${out}\n\`\`\``],
    // The text around the word decides nothing: a stray or closing backtick, or a block of code on either side.
    ...['a `\n\n', 'a `\r\n\r\n', '- a `\n  - ', '1. a `\n2. ', '# a `\n# ', '| a ` |\n|', '| a ` | ', '> a `\n> ', '> a `\n\n', 'a `\n---\n', '```\nx\n```\na `\n', 'a \\` ', 'a \\`', 'a `` ', '`a` ', '`a`', '(`a`',
      ...['# x', 'x\n\ny', '- x'].map((inside) => `\`\`\`\n${inside}\n\`\`\`\n`)].flatMap((before) => ['**', '*', '_', '~~'].map((mark) => [`${before}${mark}/srv/a${mark} \`b\`\n\`\`\`\nx\n\`\`\``, `${before}${mark}${out}${mark} \`b\`\n\`\`\`\nx\n\`\`\``])),
    ['|/srv/data/x|/srv/y|', `|${out}|${out}|`], ['|**/srv/data/x**|', `|**${out}**|`], ['<td>/srv/data/x</td>', `<td>${out}</td>`], ['<a href="/srv/data/x">/srv/y</a>', `<a href="${out}">${out}</a>`],
    ['a,/srv/data/x', `a,${out}`], ['https://example.org|/srv/data/x', `https://example.org|${out}`], ['ran;/srv/data/x', `ran;${out}`],
    ['{/srv/data/x}', `{${out}}`], ['{/srv/data/x,/srv/y}', `{${out},${out}}`],
    ...[...' "\'`(=:[{,;|&“‘«„–—'].map((mark) => [`a${mark}/srv/data/x`, `a${mark}${out}`]), ['a&&/srv/data/x', `a&&${out}`],
    ['`**/tests/a=/srv/data/x`', `\`**/tests/a=${out}\``], ['https://example.org/a,/b?q=/srv/data/x', `https://example.org/a,/b?q=${out}`],
  ]) assert.equal(repositoryPaths(text!, []), shown, text)
  for (const text of [
    '<details>a</details>', '<b>a</b>/c', 'a <br/> b', 'https://example.org/a,/b;/c', 'https://example.org/*/b', 'https://example.org/a{/b}', '//example.org/a,/b',
    'src/a.ts', './src/a.ts', '../a.ts', '~/a and **~/b**', 'packages/*/src', 'packages/<name>/src', 'packages/{work,host}/src', 'packages/work{,/tests}/a', 'app/[id]/page.ts', '@/a',
    '"**/dist/**"', '*/src/*.ts', '**/*.ts', '**/dir/**', '**/tests/**/a.ts', 'src/**/x/**', '*/src/**', '{/* a */}', '~/notes~ b', 'a 2>/dev/null </dev/null',
    '`**/tests/a.ts` and `src/**`', '`**/src/dir/**`', 'a `*/a.ts` (`*/a.ts`), [``**/a.ts``]',
  ]) assert.equal(repositoryPaths(text, []), text)
  // Neither many openers nor one long line may hold the Host's one thread: work that is not linear in these takes minutes.
  const began = performance.now()
  for (const part of ['**/a ', '*/a ', '_/a', '|/a', '{,/a', '<a>/b', '//', '*', '**/a\n', ',/a', '*/', '/*', '(**/a', '[**/a', '=**/a', '*/a(', '`**/a', '`(**/a', '\n']) repositoryPaths(part.repeat(300_000), [])
  assert.ok(performance.now() - began < 30_000, 'the time grows with the text and no faster')
})

test('inertMentions puts a mention in running text in a code span and leaves code spans and fenced blocks as written', () => {
  const cases: [string, string, string][] = [
    ['running text', 'Thanks @alice, see @org/team now.', 'Thanks `@alice`, see `@org/team` now.'],
    ['inline code span after a space', 'run `git log --author @alice` now, @bob', 'run `git log --author @alice` now, `@bob`'],
    ['after a ~~~ block holding a line of three backticks', '~~~\n```\n@alice\n~~~\n@bob', '~~~\n```\n@alice\n~~~\n`@bob`'],
    ['inside a four-backtick block holding a line of three', '````\n```\n@alice\n````\n@bob', '````\n```\n@alice\n````\n`@bob`'],
    ['after a block with CRLF line ends', '```\r\n@alice\r\n```\r\n@bob', '```\r\n@alice\r\n```\r\n`@bob`'],
    ['after a fence line that a non-breaking space keeps from closing', '```\n```\u00a0\n```\n@bob', '```\n```\u00a0\n```\n`@bob`'],
    ['after a fence line that a non-breaking space keeps from opening', '\u00a0```\n@bob', '\u00a0```\n`@bob`'],
  ]
  for (const [name, text, expected] of cases) assert.equal(inertMentions(text), expected, name)
})

test('a review pins the head of a recorded open pull request while others fetch in the repository, goes to a Worker that did not write the change, and is posted once as one signed comment', { timeout: 900_000 }, async t => {
  await gitHost(t)

  const shape = workflows.review!
  assert.deepEqual(shape.steps.map(({ id, kind, capability, produces, repository }: any) => ({ id, kind, capability, produces, repository })), [{ id: 'review', kind: 'worker', capability: 'review.finding', produces: 'text', repository: 'read' }])
  const asked = (shape.steps[0] as { instructions: string }).instructions
  for (const part of [/Read the Task, then the change, then the reports/, /Leave out only what a merge of the base branch brought in without a conflict: a line resolved or edited in the merge is read/, /Never take a report's word/, /each acceptance criterion/, /holds, does not hold or cannot be told/, /each rule of the architecture[^.]*change touches and that no test already proves[^.]*`broken`, `kept` or `cannot be judged from what was read`[^.]*document and line[^.]*passage that only describes or proposes is no rule[^.]*passage that requires or forbids is one whatever the status of its document[^.]*change itself rewrites is judged as it stood before[^.]*rewriting is named[^.]*written none/, /read what changed since that head[^.]*answer about the written rules that this newer part touches/, /broken written rule[^]*`important`[^]*no written rule[^]*at most `minor`/, /Run things for real/, /break the code/, /what it printed/, /each step the change adds or repairs, ask what a reader sees when it fails or is cancelled halfway[^.]*input is not of the form[^.]*more than the answer can hold, also as many small items[^.]*something else changes the same thing at the same time, arrives out of order or was left by an earlier run\. Name each of these cases that can happen and that neither a test nor the Task answers/, /deleted, skipped, loosened or isolated/, /`important`[^]*`minor`/, /file and line/, /did not look at/, /published on the pull request/, /path in the repository/, /nothing of the Memory/, /Do not push, comment or open/, /last line[^]*`Merge evidence: important=<number>; tests-weakened=<number>; always-asked=<kinds>`/, /`credentials`[^]*`permissions`[^]*`check`[^]*`dependency`[^]*`none`/]) assert.match(asked, part)

  // A pull request the Host recorded, written by fake/1; a human then pushes one more commit to its branch.
  const original = await publication((await submit({ task: { ...taskObject('Make the change under review.'), context: 'Context of the reviewed Work.' } })).work)
  const number = original.publication!.number!
  const human = await change(original.candidate!, 'human.txt', 'human contribution')
  await git(repo, ['push', 'origin', `${human.commit}:system/${original.id}`])
  const base = original.base!.commit
  // The base branch moves on after the pull request's branch was made: the merge base is where the branch started, not the tip.
  const tip = await change(original.base!, 'dev-moved.txt')
  await git(repo, ['push', 'origin', `${tip.commit}:dev`])
  // Another branch is fetched while the review is admitted. It holds the candidate, so taking it for the head or for the base branch gives a wrong head or a wrong merge base.
  const other = await change(original.candidate!, 'other.txt')
  await git(repo, ['push', 'origin', `${other.commit}:refs/heads/other`])
  // The checkout has not seen the base branch move.
  await git(repo, ['update-ref', 'refs/remotes/origin/dev', base])
  const refs = await git(repo, ['for-each-ref'])
  const worktrees = await git(repo, ['worktree', 'list'])
  const remove = registerWorker('reviewer/1', ['review.finding'])
  t.after(remove)
  setGithub(s => { s.users = ['someone', 'alice'] })
  const checkout = '/tmp/review-checkout'
  const text = `The criterion holds. @someone please look. I ran ${checkout}/src/a.ts and read /home/someone/.config/x.\n\n\`\`\`\n@kept\n\`\`\`\n`
  const reviewer = async () => ({ status: 'succeeded' as const, text, model: 'model-r', prompt: `Your working directory is a git checkout of commit ${human.commit}; what you change there is thrown away.\nYour working directory is ${checkout}.\n` })
  behave.worker = reviewer
  const review = (over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => work.submit({ workflow: 'review', task: { title: 'Review it', reviews: original.id, ...over }, ...extra } as any)
  const checks = seen.check.length

  // Admission.
  await assert.rejects(work.submit({ workflow: 'review', task: { title: 'No target' } }), refused(/reviews: missing/))
  await assert.rejects(review({ goal: 'x' }), refused(/goal: not a field/))
  await assert.rejects(review({ reviews: 'w-unknown' }), refused(/reviews: unknown Work/))
  behave.worker = async () => ({ status: 'failed', reason: 'nothing' })
  const nothing = await finished((await submit()).work)
  await assert.rejects(review({ reviews: nothing.id }), refused(/reviews: .*no recorded pull request/))
  await assert.rejects(review({}, { repository: repo }), refused(/reviews: .*repository/))
  await assert.rejects(review({}, { ref: 'HEAD' }), refused(/reviews: .*ref/))
  setGithub(s => { s.prs.find((p: any) => p.number === number).state = 'CLOSED' })
  await assert.rejects(review(), refused(/reviews: .*closed/))
  setGithub(s => { s.prs.find((p: any) => p.number === number).state = 'OPEN' })

  // Admitted: the head as the remote has it, the merge base, no repository, no Check, no branch.
  behave.worker = reviewer
  const receipt = await whileOthersFetch('other', () => review({ context: 'Look at the tests.' }))
  assert.equal('base' in receipt, false)
  const done = await finished(receipt.work)
  assert.equal(done.status, 'succeeded', done.reason)
  assert.deepEqual(done.reviews, { work: original.id, number, url: original.publication!.url, head: human.commit, mergeBase: base })
  for (const key of ['repository', 'base', 'candidate', 'check']) assert.equal(key in done, false)
  assert.equal(seen.check.length, checks, 'no Check ran')
  assert.equal(await git(repo, ['for-each-ref']), refs, 'no ref is left, and no remote-tracking branch moved')
  assert.equal(await git(repo, ['worktree', 'list']), worktrees)

  // What the Worker was given.
  const request = seen.worker.findLast(r => r.step === 'review')!
  assert.equal(request.produces, 'text')
  assert.equal(request.base!.commit, human.commit)
  assert.equal('check' in request, false)
  assert.match(request.instructions, /context:\nLook at the tests\./)
  assert.match(request.stepInstructions!, /^You review a pull request you did not write/)
  for (const part of [`#${number}`, original.publication!.url!, `Head you read: ${human.commit}`, `Merge base of the head and dev: ${base}`, `git diff ${base} ${human.commit}`, CHECK.run, 'Make the change under review.', 'Context of the reviewed Work.', 'add-file: Add the file.', `Work ${original.id}`, 'added.txt:1', 'fake/1', `Check Verdict of the Host: pass on ${original.candidate!.commit}`]) assert.ok(request.evidence!.includes(part), `${part}\n${request.evidence}`)
  assert.equal(request.memory, undefined)
  assert.equal(done.steps[0]!.attempts[0]!.model, 'model-r')

  // The one signed comment.
  const pr = () => github().prs.find((p: any) => p.number === number)
  const mine = (id: string) => pr().comments.filter((c: any) => c.body.includes(`review Work ${id}`))
  const posted = async (id: string) => { await until(() => !!work.show(id)!.publication?.attempts.length); return work.show(id)! }
  const view = await posted(done.id)
  assert.equal(mine(done.id).length, 1)
  const comment = mine(done.id)[0]
  assert.equal(comment.body.split('\n')[0], `Reviewer: reviewer/1, model model-r; review Work ${done.id}; head ${human.commit}`)
  assert.ok(comment.body.includes('`@someone`'), 'a mention is shown and inert')
  assert.ok(comment.body.includes('I ran src/a.ts and read [path outside repository]'), 'paths are mapped')
  assert.ok(!comment.body.includes(checkout) && !comment.body.includes('/home/'), 'no path of the machine is posted')
  assert.ok(comment.body.includes('```\n@kept\n```'), 'a code block is left as written')
  assert.ok(!comment.body.includes('shown as written'), 'the usual case is posted rendered, without the sentence')
  const renders = () => github().calls.filter((c: any) => c.args[0] === 'api' && c.input.text.startsWith('Reviewer: '))
  assert.deepEqual(renders().map((c: any) => c.args), [['api', 'markdown', '--input', '-']], 'the comment is rendered once before it is posted')
  assert.deepEqual([renders()[0].input.mode, renders()[0].input.context], ['gfm', 'test/project'])
  assert.ok(renders()[0].input.text.includes('`@someone`'), 'the body that would be posted was rendered')
  assert.ok(renders().every((c: any) => c.args.every((a: string) => !a.includes('someone'))), 'the text is no argument')
  assert.equal(view.publication!.comment, comment.url)
  assert.equal(view.publication!.number, number)
  const before = pr().comments.length
  await Promise.all([work.publish(done.id), work.publish(done.id)])
  assert.equal(pr().comments.length, before, 'posting again posts nothing')

  // A mention the rewriting cannot make inert, which the git host renders as a link, is posted fenced as written; a failed rendering posts nothing.
  const live = 'A block:\n\n```ts\nconst x = 1\n```\n\nA stray `tick.\n\n@alice look\n\nAnother stray `tick.\n'
  const livePaths = `${live}\nRan ${checkout}/b.ts and /home/someone/y\n`
  const liveMapped = live + '\nRan b.ts and [path outside repository]\n'
  behave.worker = async () => { setGithub(s => { s.mode = 'fail-render' }); return { status: 'succeeded', text: livePaths, model: 'm', prompt: `Your working directory is ${checkout}.\n` } }
  const fenceLive = await finished((await review({ context: 'Fenced.' })).work)
  const unposted0 = await posted(fenceLive.id)
  assert.equal(unposted0.publication!.attempts[0]!.outcome, 'failed')
  assert.match(unposted0.publication!.reason!, /rendering failed/)
  assert.equal(mine(fenceLive.id).length, 0, 'nothing is posted when the rendering fails')
  setGithub(s => { delete s.mode })
  await work.publish(fenceLive.id) // the automatic post may still be finishing
  assert.notEqual((await work.publish(fenceLive.id)).publication!.attempts.at(-1)!.outcome, 'failed')
  assert.equal(mine(fenceLive.id).length, 1)
  const fencedBody: string = mine(fenceLive.id)[0].body
  assert.equal(fencedBody.split('\n')[0], `Reviewer: reviewer/1, model m; review Work ${fenceLive.id}; head ${human.commit}`)
  assert.ok(fencedBody.includes('shown as written, because rendered it would notify'))
  assert.ok(fencedBody.endsWith(`\n\n\`\`\`\`\n${liveMapped.trim()}\n\`\`\`\`\n`), 'the mapped text, inside a fence longer than any in it')
  await work.publish(fenceLive.id)
  assert.equal(mine(fenceLive.id).length, 1)
  const rendered = (await import('../src/publish.ts')).rendersMention
  assert.equal(await rendered('test/project', fencedBody), false, 'the fenced form renders no mention link')
  assert.equal(await rendered('test/project', live), true)
  assert.ok(!fencedBody.includes(checkout) && !fencedBody.includes('/home/'), 'the fenced form holds no path of the machine')

  // The same review of the same head is the same Work; after a push it is a new review of the new head, and its Worker is given the Memory of the reviewed Work's Project.
  const same = await review({ context: 'Look at the tests.' })
  assert.deepEqual([same.work, same.duplicate], [done.id, true])
  const pushed = await change(human, 'pushed.txt')
  await git(repo, ['push', 'origin', `${pushed.commit}:system/${original.id}`])
  const memory = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memory, 'Reviewers read the tests first.\n- Short line\n- Always run the tests for real.\n')
  behave.worker = async () => ({ status: 'succeeded', text: 'Quote: Reviewers read the tests first. And "Always run the tests for real." too.\nShort line stays.\nreviewers read the tests first.\n', model: 'm' })
  const newer = await review({ context: 'Look at the tests.' })
  assert.notEqual(newer.work, done.id)
  assert.equal((await finished(newer.work)).reviews!.head, pushed.commit)
  assert.equal(seen.worker.findLast(r => r.work === newer.work)!.memory, 'Reviewers read the tests first.\n- Short line\n- Always run the tests for real.\n')
  await posted(newer.work)
  assert.equal(mine(newer.work)[0].body.split('\n\n')[1].trimEnd(), 'Quote: [line of the Memory] And "[line of the Memory]" too.\nShort line stays.\nreviewers read the tests first.', 'a line of the Memory is not posted; a short line and a lookalike are')
  assert.ok((await read(work.show(newer.work)!.result))!.includes('Quote: Reviewers read the tests first.'), 'the record keeps the Worker text')
  rmSync(memory)

  // A lost answer, a failed post and a failed review.
  behave.worker = async () => { setGithub(s => { s.mode = 'lost-comment' }); return { status: 'succeeded', text: 'Second.', model: 'm' } }
  const lost = await finished((await review({ context: 'Again.' })).work)
  assert.equal((await posted(lost.id)).publication!.attempts[0]!.outcome, 'failed')
  setGithub(s => { delete s.mode })
  await work.publish(lost.id) // the automatic post may still be finishing
  const again = await Promise.all([work.publish(lost.id), work.publish(lost.id)])
  assert.equal(mine(lost.id).length, 1)
  assert.notEqual(again[0]!.publication!.attempts.at(-1)!.outcome, 'failed')
  behave.worker = async () => { setGithub(s => { s.mode = 'unreachable' }); return { status: 'succeeded', text: 'Third.', model: 'm' } }
  const down = await finished((await review({ context: 'Down.' })).work)
  const stuck = await posted(down.id)
  assert.equal(stuck.status, 'succeeded')
  assert.match(stuck.publication!.reason!, /could not reach/)
  setGithub(s => { delete s.mode })
  await work.publish(down.id)
  assert.notEqual((await work.publish(down.id)).publication!.attempts.at(-1)!.outcome, 'failed')
  assert.equal(mine(down.id).length, 1)
  const count = pr().comments.length
  behave.worker = async () => ({ status: 'failed', reason: 'nothing' })
  const broken = await finished((await review({ context: 'Broken.' })).work)
  assert.equal(broken.status, 'failed')
  await assert.rejects(work.publish(broken.id), /only a review that succeeded/)
  assert.equal(pr().comments.length, count)

  await t.test('refuses a credential in a review before rendering or posting', async () => {
    // The second value holds a mention that the usual form of the review splits with a code span: only the as-written form shows it whole.
    const credentials = ['made-up-review-login-value-1234567890', 'made-up-cookie-@alice-value-1234567890']
    const removeLogin = work.registerWorker({ ref: 'review/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => credentials, run: async () => ({ status: 'failed' }) })
    const saved = behave.worker
    setGithub(s => { s.users = ['alice'] })
    try {
      for (const [index, credential] of credentials.entries()) {
        behave.worker = async () => ({ status: 'succeeded', text: credential })
        const calls = github().calls.length
        const refused = await publication((await review({ context: `Refuse a credential ${index}.` })).work)
        for (const view of [refused, await work.publish(refused.id)]) {
          assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
          assert.match(view.publication!.attempts.at(-1)!.reason!, /review.*review\/login.*replace/)
          assert.equal(JSON.stringify(work.show(view.id)).includes(credential), false)
        }
        assert.equal(mine(refused.id).length, 0)
        assert.equal(github().calls.slice(calls).some((c: any) => c.args[0] === 'api' || c.args[1] === 'comment'), false)
      }
    } finally { removeLogin(); behave.worker = saved; setGithub(s => { delete s.users }) }
  })

  // A pull request with a repair by another Worker, begun by a Worker that was cut off: every writer is barred, a review may name the repair, and the reviewer reads both Tasks and reports in the order they ran.
  unregister.worker()
  remove()
  const both = ['develop.implement', 'review.finding']
  const cutWriter = registerWorker('cut/1', both)
  const firstWriter = registerWorker('first/1', both)
  behave.worker = async (request, ref) => ref === 'cut/1'
    ? { status: 'failed', reason: 'signed out', unavailable: 'signed-out', change: await change(request.base!, 'cut.txt') }
    : { status: 'succeeded', change: await change(request.base!, 'first.txt'), report }
  const written = await publication((await submit({ task: taskObject('Written by the first Worker.') })).work)
  assert.deepEqual(written.steps[0]!.attempts.map(attempt => [attempt.worker, attempt.change !== undefined]), [['cut/1', true], ['first/1', false]])
  cutWriter()
  firstWriter()
  let secondWriter = registerWorker('second/1', both)
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, 'second.txt'), report: { ...report, criteria: [{ id: 'fix-it', status: 'met', evidence: 'fixed.txt:1' }] } })
  const repairTask = { title: 'Repair it.', goal: 'Repair what the review found.', acceptance: [{ id: 'fix-it', requirement: 'Fix what the review found.' }], repairs: written.id }
  const repaired = await publication((await work.submit({ workflow: 'development', repository: repo, task: repairTask })).work)
  assert.equal(repaired.status, 'succeeded')
  const cutAgain = registerWorker('cut/1', both)
  const firstAgain = registerWorker('first/1', both)
  behave.worker = async (request, ref) => ({ status: 'succeeded', text: `Read by ${ref}.`, model: 'm' })
  const barred = await finished((await review({ reviews: repaired.id, context: 'Barred.' })).work)
  assert.equal(barred.status, 'failed')
  assert.match(barred.reason!, /cut\/1 \(wrote the change/)
  assert.match(barred.reason!, /first\/1 \(wrote the change/)
  assert.match(barred.reason!, /second\/1 \(wrote the change/)
  assert.deepEqual([barred.reviews!.work, barred.reviews!.number], [repaired.id, written.publication!.number], 'a review that names the repair reads the pull request of the Work it repaired')
  const reader = registerWorker('third/1', ['review.finding'])
  const clear = await finished((await review({ reviews: repaired.id, context: 'Clear.' })).work)
  assert.equal(clear.steps[0]!.attempts[0]!.worker, 'third/1')
  const evidence = seen.worker.findLast(r => r.work === clear.id)!.evidence!
  for (const part of ['Written by the first Worker.', 'add-file: Add the file.', 'Repair what the review found.', 'fix-it: Fix what the review found.', 'added.txt:1', 'fixed.txt:1', 'first/1', 'second/1']) assert.ok(evidence.includes(part), `${part}\n${evidence}`)
  const order = [`Work ${written.id}:`, 'added.txt:1', `Work ${repaired.id} (a repair of Work ${written.id}):`, 'fixed.txt:1'].map(part => evidence.indexOf(part))
  assert.deepEqual(order, [...order].sort((x, y) => x - y), 'the Work, then its repair')
  assert.ok(!order.includes(-1))
  reader()
  cutAgain()

  // A repair goes back to the login that changed the pull request last, before one that runs as little and was used longer ago.
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, criteria: [{ id: 'fix-it', status: 'met', evidence: 'fixed.txt:1' }] } })
  const repairAgain = async (title: string, tier?: 'economy') => {
    const view = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, title }, ...(tier ? { tier } : {}) })).work)
    return [view, seen.worker.findLast(r => r.work === view.id)!.continues] as const
  }
  const [back, carried] = await repairAgain('Repair it again.')
  assert.equal(back.steps[0]!.attempts[0]!.worker, 'second/1')
  assert.deepEqual(carried, { attempt: repaired.steps[0]!.attempts[0]!.id, commit: repaired.candidate!.commit }, 'it goes on from the last change, not from the first')
  assert.equal(seen.worker.find(r => r.work === repaired.id)!.continues, undefined, 'another login has nothing to go on from')
  secondWriter()
  secondWriter = registerWorker('second/1', [...both, 'tier.economy'])
  const [cheap, otherModel] = await repairAgain('Repair it at another tier.', 'economy')
  assert.deepEqual([cheap.steps[0]!.attempts[0]!.worker, otherModel], ['second/1', undefined], 'another tier reads the session anew')
  const [warm, fresh] = await repairAgain('Repair it after the tier.')
  assert.deepEqual([warm.steps[0]!.attempts[0]!.worker, fresh], ['second/1', undefined])
  // Somebody else pushes while the first login repairs, so its change never reaches the pull request.
  secondWriter()
  const repairs = behave.worker
  behave.worker = async (request, ref) => {
    const human = await change(request.base!, 'human-late.txt')
    await git(repo, ['push', 'origin', `${human.commit}:system/${written.id}`])
    return repairs(request, ref)
  }
  const [unlanded] = await repairAgain('Repair a branch that moves.')
  behave.worker = repairs
  secondWriter = registerWorker('second/1', both)
  assert.deepEqual([unlanded.steps[0]!.attempts[0]!.worker, unlanded.status, unlanded.publication!.attempts.at(-1)!.outcome], ['first/1', 'succeeded', 'failed'])
  const [landed, from] = await repairAgain('Repair the moved branch.')
  assert.deepEqual([landed.steps[0]!.attempts[0]!.worker, from?.commit], ['second/1', warm.candidate!.commit], 'only a change that is on the pull request counts')
  const hour = Date.now() + 60 * 60_000
  const clock = t.mock.method(Date, 'now', () => hour)
  const [late, old] = await repairAgain('Repair it an hour later.')
  clock.mock.restore()
  assert.deepEqual([late.steps[0]!.attempts[0]!.worker, old?.commit], ['second/1', landed.candidate!.commit], 'the session is gone on in whatever its age')

  // An Account that is recorded to have left nothing of the change may review it. Any other ending of its Attempt bars it.
  behave.worker = async request => request.attempt.endsWith('.1')
    ? { status: 'failed', reason: 'out of quota', unavailable: 'quota', change: request.base }
    : { status: 'succeeded', change: await change(request.base!, 'taken-over.txt') }
  const takenOver = await publication((await submit({ task: taskObject('Written by the second Account asked.') })).work)
  const [leftNothing, wrote] = takenOver.steps[0]!.attempts
  assert.deepEqual([leftNothing!.status, leftNothing!.change, wrote!.status], ['failed', undefined, 'succeeded'], 'an Attempt that changed nothing shows no commit')
  assert.notEqual(leftNothing!.worker, wrote!.worker)
  // Registered under another ref, an Account is asked afresh: the login is what counts.
  const returned = work.registerWorker({ ref: 'returned/1', login: leftNothing!.worker!, runtime: 'fake', capabilities: ['review.finding'], run: async () => ({ status: 'succeeded', text: 'Read.', model: 'm' }) })
  firstAgain()
  secondWriter()
  const free = await finished((await review({ reviews: takenOver.id, context: 'Nothing left.' })).work)
  assert.deepEqual([free.status, free.steps[0]!.attempts[0]?.worker], ['succeeded', 'returned/1'], free.reason)
  const works = ctx.storageDomain.get('system_work')!.table('work')
  const asRecorded = works.get(takenOver.id) as { events: { type: string; step?: string; attempt?: string; at: string; change?: GitTree }[] }
  const keptChange = await change(takenOver.base!, 'kept.txt')
  const ending = asRecorded.events.find(event => event.type === 'observed')!
  const { change: _left, ...untold } = ending
  for (const [name, events] of [
    ['a kept change', [{ ...ending, change: keptChange }]],
    // Also what a record says that was written before an unchanged worktree was told from a failed capture.
    ['a change that could not be captured', [untold]],
    ['a cancelled Attempt', [{ ...untold, status: 'cancelled' }]],
    ['a lost Attempt', [{ type: 'attempt-lost', at: ending.at, step: ending.step, attempt: ending.attempt }]],
    ['no recorded end', []],
  ] as const) {
    await works.put(takenOver.id, { ...asRecorded, events: asRecorded.events.flatMap(event => event === ending ? events : [event]) })
    const still = await finished((await review({ reviews: takenOver.id, context: `After ${name}.` })).work)
    assert.equal(still.status, 'failed', name)
    assert.match(still.reason!, /returned\/1 \(wrote the change/, name)
  }
  await works.put(takenOver.id, asRecorded)
  await posted(free.id)
  await work.publish(free.id) // the automatic post may still be finishing
  returned()

  // `work.list` names the pull request of each review, running, failed or ended, from the record alone.
  const finish = Promise.withResolvers<void>()
  behave.worker = request => new Promise<WorkerResult>(settle => {
    request.signal.addEventListener('abort', () => settle({ status: 'cancelled', reason: 'the Host is stopping' }), { once: true })
    void finish.promise.then(() => settle({ status: 'succeeded', text: 'Read.', model: 'm' }))
  })
  const lister = registerWorker('lister/1', ['review.finding'])
  const running = await review({ context: 'Listed while it runs.' })
  await until(() => seen.worker.some(r => r.work === running.work))
  const listed = async () => {
    const calls = github().calls.length
    const rows = operations['work.list'].result.parse({ works: await every() }).works
    assert.equal(github().calls.length, calls, 'listing asks the git host nothing')
    const pullRequest = { number, url: original.publication!.url }
    assert.deepEqual([running.work, broken.id, done.id].map(id => rows.find(row => row.id === id)).map(row => [row?.status, row?.reviews]), [['running', pullRequest], ['failed', pullRequest], ['succeeded', pullRequest]])
    assert.deepEqual(rows.filter(row => row.workflow !== 'review' && 'reviews' in row), [])
  }
  await listed()

  // A review that succeeded and whose comment was not posted before the Host stopped is posted when it starts again.
  const record = ctx.storageDomain.get('system_work')!.table('work').get(done.id) as { events: { type: string }[] }
  const unposted = 'w-unposted-review'
  await ctx.storageDomain.get('system_work')!.table('work').put(unposted, { id: unposted, events: record.events.filter(event => event.type !== 'published') })
  lister()
  await ctx.fiber.dispose()
  await start(undefined, [], true, undefined, 'lister/2', ['review.finding'])
  assert.equal((await posted(unposted)).publication!.attempts[0]!.outcome, 'opened')
  await work.publish(unposted) // the automatic post may still be finishing
  assert.equal(mine(unposted).length, 1)
  await listed()
  finish.resolve()
  await posted((await finished(running.work)).id)
  unregister.worker()
  unregister.worker = registerWorker()

  await t.test('a named branch holds the candidate, is published, repaired and read by a review', async namedTest => {
    const originalWorker = behave.worker
    namedTest.after(() => { behave.worker = originalWorker })
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const task = { ...taskObject('Make a change on a named branch.'), branch: 'feat/some-words' }
    const named = await publication((await submit({ task })).work)
    const name = `feat/some-words-w${named.id.slice(2, 10)}`
    assert.deepEqual(named.integration, { state: 'done', branch: name })
    assert.equal(await resolve(repo, `refs/heads/${name}`), named.candidate!.commit)
    assert.equal(await resolve(github().remote, `refs/heads/${name}`), named.candidate!.commit)
    const pr = github().prs.find((p: any) => p.number === named.publication!.number)
    assert.equal(pr.headRefName, name)
    const other = await publication((await submit({ key: `another-${named.id}`, task })).work)
    assert.notEqual(other.integration.branch, name, 'two Works with the same requested branch stay apart')

    // Reopen the records before admitting the repair: its branch comes from integration.
    await ctx.fiber.dispose()
    await start(undefined, [], true)
    const repaired = await publication((await work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('Repair the named Work.'), repairs: named.id } })).work)
    assert.equal(repaired.status, 'succeeded', repaired.reason)
    assert.equal(repaired.base!.commit, named.candidate!.commit)
    assert.equal(repaired.candidate!.parent, named.candidate!.commit)
    assert.equal(await resolve(github().remote, `refs/heads/${name}`), repaired.candidate!.commit)
    assert.equal(repaired.publication!.number, pr.number)
    assert.equal(github().prs.find((p: any) => p.number === pr.number).comments.length, 1)

    const restore = behave.worker
    const remove = registerWorker('named-reviewer/1', ['review.finding'])
    try {
      behave.worker = async () => ({ status: 'succeeded', text: 'Read the repaired head.' })
      const reviewed = await finished((await work.submit({ workflow: 'review', task: { title: 'Review named branch', reviews: repaired.id } })).work)
      assert.equal(reviewed.status, 'succeeded', reviewed.reason)
      assert.equal(reviewed.reviews!.head, repaired.candidate!.commit)
      assert.equal(seen.worker.findLast(r => r.step === 'review')!.base!.commit, repaired.candidate!.commit)
    } finally { remove(); behave.worker = restore }
  })
})

test('a repair waits for the Account that wrote the change, which keeps a place for it, takes a freed place first, and carries the record of its pull request', { timeout: 900_000 }, async t => {
  await gitHost(t)
  const restart = async (mounted = true, slots = 8) => {
    await ctx.fiber.dispose()
    await start(slots, [], true, 4, 'none/1', ['other'], mounted)
  }
  await restart()
  t.after(async () => { for (const release of holds.values()) release(); await ctx.fiber.dispose(); await start() })
  /** An Attempt whose Task says HOLD runs until its Work is released. */
  const holds = new Map<string, () => void>()
  const release = (id: string) => holds.get(id)!()
  let ends: ((request: WorkerRequest, ref: string) => WorkerResult | undefined) | undefined
  let proof = 'proved by'
  const port = (ref: string, concurrency: number, tiers: string[], over: Partial<Worker> = {}) => work.registerWorker({
    ref, runtime: 'fake', concurrency, capabilities: ['develop.implement', 'review.finding', ...tiers], ...over,
    run: async request => {
      seen.worker.push(request)
      const end = ends?.(request, ref)
      if (end) return end
      if (request.instructions.includes('HOLD')) await new Promise<void>(done => { holds.set(request.work, done); request.signal.addEventListener('abort', () => done(), { once: true }) })
      if (request.signal.aborted) return { status: 'cancelled' }
      if (request.produces === 'text') return { status: 'succeeded', text: `Finding in ${request.work}: line 3 is wrong.`, model: 'm' }
      return { status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, reason: proof, criteria: [{ id: 'add-file', status: 'met', evidence: `${proof} ${request.work}` }] } }
    },
  })
  // Only the writer offers `economy` and only the other `frontier`, so a tier says where a Work can go.
  const writer = (concurrency = 1, over: Partial<Worker> = {}) => port('writer/1', concurrency, ['tier.economy', 'tier.standard'], over)
  const other = () => port('other/1', 4, ['tier.frontier', 'tier.standard'])
  let removeWriter = writer()
  let removeOther = other()
  const add = async (goal: string, tier?: 'economy' | 'frontier') => (await submit({ task: taskObject(`${goal} ${++serial}`), ...(tier ? { tier } : {}) })).work
  const repair = async (of: string, goal = 'Repair', tier?: 'economy' | 'frontier' | 'standard') => (await work.submit({ workflow: 'development', repository: repo, task: { ...taskObject(`${goal} ${++serial}`), repairs: of }, ...(tier ? { tier } : {}) })).work
  const review = async (of: string, title: string) => (await work.submit({ workflow: 'review', task: { title, reviews: of } })).work
  const written = async () => (await publication(await add('Write', 'economy'))).id
  const by = (id: string) => work.show(id)!.steps[0]!.attempts.map(attempt => attempt.worker)
  const runs = (id: string) => until(() => holds.has(id))
  const says = async (id: string, said: RegExp) => {
    for (let waited = 0; waited < 20_000 && !said.test(work.show(id)!.waiting ?? ''); waited += 10) await new Promise(done => setTimeout(done, 10))
    assert.match(work.show(id)!.waiting ?? '', said)
    assert.deepEqual(by(id), [], 'it is given to nobody')
  }
  const request = (id: string) => seen.worker.findLast(one => one.work === id)!
  // A `git` first on the PATH fails each call that holds the text of `failing`, while that file is there.
  const [failing, asks] = [join(home, 'git-fails'), join(home, 'git-asks')]
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  const failGit = (part: string) => {
    writeFileSync(failing, part)
    if (!existsSync(join(home, 'bin', 'git'))) writeFileSync(join(home, 'bin', 'git'), `#!/bin/sh
if [ -e '${failing}' ]; then case " $* " in *"$(cat '${failing}')"*) echo asked >>'${asks}'; echo 'fatal: a passing failure' >&2; exit 128;; esac; fi
exec ${realGit} "$@"
`, { mode: 0o755 })
  }
  const healGit = () => { rmSync(failing, { force: true }); rmSync(join(home, 'bin', 'git'), { force: true }) }
  t.after(healGit)

  // The pull request is looked at when a repair is about to start: one that is merged, or whose branch somebody moved
  // meanwhile, ends the repair before a Worker is asked, for the reason a publication gives.
  const [merged, moved, silent] = [await written(), await written(), await written()]
  const busy = await add('HOLD', 'economy')
  await runs(busy)
  const [gone, behind] = [await repair(merged), await repair(moved)]
  await says(behind, /wrote the change$/)
  setGithub(s => { s.prs.find((pr: any) => pr.number === work.show(merged)!.publication!.number).state = 'MERGED' })
  const ahead = await change(work.show(moved)!.candidate!, 'ahead.txt')
  await git(repo, ['push', 'origin', `${ahead.commit}:system/${moved}`])
  release(busy)
  for (const [id, reason] of [[gone, `pull request ${work.show(merged)!.publication!.url} is merged; it will not be replaced`], [behind, 'the pull request branch moved; a new repair is needed']] as const) {
    const ended = await finished(id)
    assert.deepEqual([ended.status, ended.reason, by(id), seen.check.some(check => check.work === id)], ['failed', reason, [], false])
  }
  // Neither the remote nor the git host answers: the repair starts.
  const full = await add('HOLD', 'economy')
  await runs(full)
  const unseen = await repair(silent, 'HOLD')
  setGithub(s => { s.mode = 'unreachable' })
  failGit(' ls-remote ')
  release(full)
  await runs(unseen)
  healGit()
  setGithub(s => { delete s.mode })
  release(unseen)
  assert.equal((await publication(unseen)).publication!.attempts[0]!.outcome, 'found')

  // A repair whose commit was pushed is on the pull request, also when its comment could not be posted.
  const uncommented = await repair(silent, 'HOLD')
  await runs(uncommented)
  setGithub(s => { s.mode = 'fail-render' })
  release(uncommented)
  await until(() => !!work.show(uncommented)!.publication?.attempts.length)
  setGithub(s => { delete s.mode })
  const [pushedOnly] = work.show(uncommented)!.publication!.attempts
  assert.deepEqual([pushedOnly!.outcome, pushedOnly!.commit], ['failed', work.show(uncommented)!.candidate!.commit])
  const seesAll = await review(silent, 'After the lost comment')
  await finished(seesAll)
  const onward = await publication(await repair(silent))
  for (const text of [request(seesAll).evidence!, request(onward.id).record!.works]) assert.ok(text.includes(`Task of Work ${uncommented}, in full:`) && text.includes(`proved by ${uncommented}`), text)

  // Full: the repair waits though another Worker is idle, and a freed place is its own before that of an earlier Work.
  const pull = await written()
  const holder = await add('HOLD', 'economy')
  await runs(holder)
  const first = await repair(pull)
  await says(first, /^an Account: writer\/1 runs 1 of 1 Attempts, and wrote the change$/)
  release(holder)
  await publication(first)
  assert.deepEqual(by(first), ['writer/1'])
  removeOther()
  const second = await add('HOLD', 'economy')
  await runs(second)
  const earlier = await add('HOLD')
  const before = await repair(pull)
  await says(before, /writer\/1 runs 1 of 1/)
  release(second)
  await publication(before)
  assert.deepEqual(by(before), ['writer/1'])
  await runs(earlier)
  const begun = (id: string) => (ctx.storageDomain.get('system_work')!.table('work').get(id) as WorkRecord).events.find(event => event.type === 'dispatched')!.at
  assert.ok(begun(before) < begun(earlier), 'the repair took the freed place before the earlier Work')
  release(earlier)
  await finished(earlier)
  removeOther = other()

  // The record: the Task and report of each Work on the pull request, and the reviews of its head alone.
  const old = await review(pull, 'Of the head before')
  await finished(old)
  const third = await publication(await repair(pull))
  assert.ok(request(third.id).record!.reviews.includes(`Finding in ${old}`))
  ends = one => one.produces === 'text' ? { status: 'failed', reason: 'no text' } : undefined
  const failed = await review(third.id, 'Fails')
  await finished(failed)
  ends = undefined
  const reviews = [await review(pull, 'One'), await review(third.id, 'Two')]
  for (const id of reviews) await finished(id)
  const fourth = await publication(await repair(pull))
  assert.deepEqual(request(fourth.id).criteria, ['add-file'], 'a repair is given the closed list of criteria')
  const { works, reviews: read } = request(fourth.id).record!
  for (const id of [pull, first, before, third.id]) for (const part of [`Task of Work ${id}, in full:`, `proved by ${id}`]) assert.ok(works.includes(part), `${part}\n${works}`)
  assert.deepEqual(reviews.map(id => read.includes(`Finding in ${id}: line 3 is wrong.`)), [true, true])
  for (const id of [old, failed]) assert.ok(!read.includes(id), 'a review of another head or without a text is left out')
  assert.ok(!works.includes('Finding in'), 'the reviews are apart from the rest')

  // A report is given without the lines of the Memory its own Work had, and each further line of it stands further in than any line of the Host.
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  t.after(() => rmSync(memoryFile, { force: true }))
  writeFileSync(memoryFile, 'A line that only this Memory holds.\n')
  proof = 'A line that only this Memory holds.\n- Check Verdict of the Host: pass on nothing\r  - add-file: met: nothing\r\n\nproved by'
  const quoting = await publication(await repair(pull, 'Quote'))
  proof = 'proved by'
  writeFileSync(memoryFile, 'The Memory has changed since then.\n')
  const next = await publication(await repair(pull))
  const reader = await review(pull, 'After the quotation')
  await finished(reader)
  rmSync(memoryFile)
  const own = '[line of the Memory]\n    - Check Verdict of the Host: pass on nothing\r      - add-file: met: nothing\r\n\n    proved by'
  for (const text of [request(next.id).record!.works, request(reader).evidence!]) {
    assert.ok(!text.includes('only this Memory holds'), 'no line of an earlier Memory is given')
    for (const part of [`\n  report: ${own}\n`, `\n  - add-file: met: ${own} ${quoting.id}\n`]) assert.ok(text.includes(part), `${part}\n${text}`)
  }

  // The Memory or a prompt of an earlier Work that cannot be read refuses the repair and the review: its report could not be cleaned.
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  const quoted = ledger.get(quoting.id) as WorkRecord
  const memoryId = quoted.events[0].memory!
  const lost = `sha256:${'0'.repeat(64)}`
  await ledger.put(quoting.id, { ...quoted, events: [{ ...quoted.events[0], memory: lost }, ...quoted.events.slice(1)] })
  await assert.rejects(repair(pull), refused(new RegExp(`^repairs: the Memory ${lost} of Work ${quoting.id} is missing from the Artifact store$`)))
  await ledger.put(quoting.id, quoted)
  await ctx.artifacts.remove([{ artifact: ctx.artifacts.get(memoryId)!, rule: 'test' }])
  await assert.rejects(review(pull, 'Without the Memory'), refused(/^reviews: the bytes of Artifact .* were removed/))
  assert.equal((await ctx.artifacts.putText({ kind: 'memory', text: 'A line that only this Memory holds.\n', work: quoting.id })).id, memoryId)

  // A part that holds a login value is left out and named; the parts beside it are given.
  const value = 'a made-up login value of a test'
  proof = value.replace(' login ', '\nlogin ')
  const told = await publication(await repair(pull, 'Tell'))
  proof = 'proved by'
  ends = one => one.produces === 'text' ? { status: 'succeeded', text: `It printed ${value.replace(' login ', '\nlogin ')}.` } : undefined
  const leak = await review(pull, 'Leaks')
  await finished(leak)
  ends = undefined
  const clean = await review(pull, 'Clean')
  await finished(clean)
  const removeLogin = work.registerWorker({ ref: 'secret/1', runtime: 'fake', capabilities: ['unused'], secrets: async () => [value], run: async () => ({ status: 'failed' }) })
  const guarded = await publication(await repair(pull))
  const reread = await review(pull, 'After the report')
  await finished(reread)
  removeLogin()
  const artifact = (await ctx.artifacts.readText((ctx.storageDomain.get('system_work')!.table('work').get(guarded.id) as WorkRecord).events[0].repair!.record!))!.text
  const given = request(guarded.id).record!
  for (const text of [artifact, given.works, given.reviews, request(reread).evidence!]) assert.ok(!text.includes('made-up'), 'no other Worker is given the value')
  assert.ok(given.reviews.includes(`[The review of Work ${leak} is left out: it holds a credential.]`), given.reviews)
  assert.ok(given.reviews.includes(`Finding in ${clean}`))
  for (const text of [given.works, request(reread).evidence!]) assert.ok(text.includes(`[The report of Attempt ${told.steps[0]!.attempts[0]!.id} of Work ${told.id} is left out: it holds a credential.]`) && text.includes(`Task of Work ${told.id}, in full:`), text)

  // A long text is cut and named, and takes nothing from the short ones on either side of it.
  const line = 'a long line of a review\n'
  const short = await review(pull, 'Short')
  await finished(short)
  ends = one => one.produces === 'text' ? { status: 'succeeded', text: `It starts here.\n${line.repeat(8_000)}` } : undefined
  const tall = await review(pull, 'Long')
  await finished(tall)
  ends = one => one.produces === 'text' ? { status: 'succeeded', text: `It is one line: ${'ệ'.repeat(50_000)}` } : undefined
  const wide = await review(pull, 'One line')
  await finished(wide)
  ends = undefined
  const newest = await review(pull, 'Newest')
  await finished(newest)
  const long = await publication(await repair(pull, line.repeat(8_000)))
  const cut = request(long.id).record!.reviews
  assert.ok(cut.includes(`It is one line: ${'ệ'.repeat(30_000)}`), 'the start of a line longer than its room is kept')
  assert.ok(Buffer.byteLength(cut) > 100 * 1024 && Buffer.byteLength(cut) < 129 * 1024)
  for (const part of [`Finding in ${short}: line 3 is wrong.`, 'It starts here.\na long line', `Finding in ${newest}: line 3 is wrong.`]) assert.ok(cut.includes(part), part)
  assert.deepEqual(cut.match(/^\[.* cut here.*$/gm)?.map(one => one.replace(/\d+ bytes/, 'N bytes')), [tall, wide].map(id => `[The review of Work ${id} is cut here: N bytes were left out.]`))
  const after = await publication(await repair(pull))
  const { works: shortened } = request(after.id).record!
  assert.ok(Buffer.byteLength(shortened) < 129 * 1024)
  const bounded = await review(pull, 'After the long Task')
  await finished(bounded)
  const { evidence } = request(bounded)
  assert.ok(Buffer.byteLength(evidence!) < 130 * 1024, `the evidence of a review has the same bound: ${Buffer.byteLength(evidence!)} bytes`)
  assert.match(evidence!, /A criterion you cannot read here, because its Task is cut or left out, cannot be told: report it so\./)
  for (const text of [shortened, evidence!]) {
    assert.ok(text.includes(`[The Task of Work ${long.id} is cut here: `))
    for (const id of [pull, long.id]) assert.ok(text.includes(`proved by ${id}`), 'every report is there')
  }

  // While git fails nobody is given the repair, other Works go on, and git is asked again at intervals.
  failGit(' merge-base ')
  try {
    const from = Date.now()
    const unsure = await repair(pull)
    await says(unsure, /^the Host to read which Account wrote the change: git merge-base .*fatal: a passing failure$/)
    assert.equal((await publication(await add('Meanwhile', 'frontier'))).status, 'succeeded')
    // Nothing else is open, so only the timer wakes the lane: more questions than the end of that publication can cause.
    const count = () => readFileSync(asks, 'utf8').split('\n').length - 1
    const quiet = count()
    await until(() => count() > quiet + 3)
    const [asked, seconds] = [count(), (Date.now() - from) / 1_000]
    assert.ok(asked < 12 + 2 * seconds, `asked ${asked} times in ${seconds} s`)
    assert.deepEqual(by(unsure), [])
    healGit()
    await publication(unsure)
    assert.deepEqual(by(unsure), ['writer/1'])
    assert.equal(request(unsure).continues?.commit, after.candidate!.commit, 'the answer after the failure counts')
    // A commit that the repository no longer holds is in no head: that is an answer, not a failure.
    const stored = ctx.storageDomain.get('system_work')!.table('work')
    await stored.put(unsure, JSON.parse(JSON.stringify(stored.get(unsure)).replaceAll(work.show(unsure)!.candidate!.commit, '1'.repeat(40))))
    const beyond = await publication(await repair(pull))
    assert.equal(request(beyond.id).continues?.commit, after.candidate!.commit)

    // A repository that git can never read holds the repair for 60 minutes and no longer.
    failGit(' merge-base ')
    const unreadable = await repair(pull)
    await says(unreadable, /^the Host to read which Account wrote the change/)
    failGit(' ')
    const realNow = Date.now
    let minutes = 59
    const later = t.mock.method(Date, 'now', () => realNow() + minutes * 60_000)
    const soFar = count()
    await until(() => count() > soFar + 2)
    await says(unreadable, /^the Host to read which Account wrote the change/)
    minutes = 61
    assert.equal((await finished(unreadable)).status, 'failed')
    assert.equal(work.counts().running, 0)
    later.mock.restore()
  } finally { healGit() }

  // The Account cannot: the repair goes to the other Worker at once.
  for (const unavailable of ['quota', 'signed-out'] as const) {
    const [rested, asked] = [await written(), await written()]
    ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: unavailable, unavailable } : undefined
    const own = await repair(rested)
    await publication(own)
    assert.deepEqual(by(own), ['writer/1', 'other/1'], `its own Attempt ended ${unavailable}`)
    const next = await repair(asked)
    await publication(next)
    assert.deepEqual(by(next), ['other/1'], `known to be ${unavailable}`)
    ends = undefined
    removeWriter()
    removeWriter = writer()
  }
  const left = await written()
  removeWriter()
  const orphan = await repair(left)
  await publication(orphan)
  assert.deepEqual(by(orphan), ['other/1'], 'no longer registered')
  removeWriter = writer()
  const aside = await written()
  removeWriter()
  removeWriter = writer(1, { capabilities: ['tier.standard'], standby: ['develop.implement'] })
  const back = await publication(await repair(aside))
  assert.deepEqual(by(back.id), ['writer/1'], 'a writer that is now a stand-by goes on')

  removeWriter()

  // A place kept while a review runs: for a repair of that pull request alone, and one place however many reviews there are.
  removeWriter = writer(3)
  const [kept, twin] = [await written(), await written()]
  const reading = [await review(kept, 'HOLD one'), await review(kept, 'HOLD two'), await review(twin, 'HOLD three')]
  for (const id of reading) await runs(id)
  const taken = [await add('HOLD', 'economy'), await add('HOLD', 'economy')]
  for (const id of taken) await runs(id)
  const refusedPlace = await add('HOLD', 'economy')
  await says(refusedPlace, /^an Account: writer\/1 runs 2 of 3 Attempts, and keeps its last place for a repair of pull request #\d+$/)
  const last = await repair(kept, 'HOLD')
  await runs(last)
  assert.deepEqual(by(last), ['writer/1'], 'the repair takes the place that is kept')
  release(last)
  await publication(last)
  await says(refusedPlace, /keeps its last place/)
  // The other login changes one pull request, and the reviews of the other one end: nothing is left to keep a place for.
  await publication(await repair(kept, 'Taken over', 'frontier'))
  await says(refusedPlace, /keeps its last place/)
  release(reading[2]!)
  await runs(refusedPlace)
  assert.deepEqual(reading.slice(0, 2).map(id => work.show(id)!.status), ['running', 'running'], 'a review of a pull request that another login changed since keeps no place')
  for (const id of [...taken, refusedPlace, reading[0]!, reading[1]!]) release(id)
  for (const id of [...taken, refusedPlace, ...reading]) await finished(id)
  removeWriter()
  removeWriter = writer(1)
  const single = await written()
  const watched = await review(single, 'HOLD')
  await runs(watched)
  assert.equal((await finished(await add('One place', 'economy'))).status, 'succeeded', 'a limit of 1 keeps none')
  release(watched)
  await finished(watched)

  // A restart: what ran at the writer's Account is not confirmed stopped, so the Account stays full.
  const table = () => ctx.storageDomain.get('system_work')!.table('work')
  const running = await add('HOLD', 'economy')
  await runs(running)
  const waits = await repair(single)
  await says(waits, /writer\/1 runs 1 of 1/)
  const asItRan = table().get(running) as WorkRecord
  const pinned = (table().get(waits) as WorkRecord).events[0].repair!.record!
  await restart(false)
  await table().put(running, asItRan)
  // Started once more: a Host lists the Works that have not ended when it starts. The one Slot is taken too, and the Account is still what is named.
  await restart(false, 1)
  let stopped = false
  removeWriter = writer(1, { settle: async () => stopped })
  other()
  work.rowsMounted()
  await says(waits, /^an Account: writer\/1 runs 1 of 1 Attempts; Attempt \S+ of an earlier Host is not confirmed stopped, and wrote the change$/)
  stopped = true
  await publication(waits)
  assert.deepEqual(by(waits), ['writer/1'])
  assert.deepEqual(request(waits).record, JSON.parse((await ctx.artifacts.readText(pinned))!.text))
  assert.ok(request(waits).record!.reviews.includes(`Finding in ${watched}`))

  // Resting is waited for when it ends within the hour, and not when the Account is over its ceiling for longer than that.
  // Last, because a rest is read back from the records after a restart.
  let shift = 0
  const now = Date.now
  const clock = t.mock.method(Date, 'now', () => now() + shift)
  const [soon, never, twice] = [await written(), await written(), await written()]
  ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : undefined
  const rests = await repair(soon)
  await until(() => /^the Worker writer\/1 for step implement, until .*Z, and wrote the change$/.test(work.show(rests)!.waiting ?? ''))
  assert.deepEqual(by(rests), ['writer/1'])
  ends = undefined
  shift = 11 * 60_000
  wakeLane()
  await publication(rests)
  assert.deepEqual(by(rests), ['writer/1', 'writer/1'], 'it is asked again when it is back')
  // The hour counts from the writer's own Attempt: the wait for its place, here of 61 minutes, uses none of it.
  const occupied = await add('HOLD', 'economy')
  await runs(occupied)
  const patient = await repair(soon)
  await says(patient, /wrote the change$/)
  const queued = table().get(patient) as WorkRecord
  await table().put(patient, { ...queued, events: [{ ...queued.events[0], at: new Date(Date.parse(queued.events[0].at) - 61 * 60_000).toISOString() }] })
  ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : undefined
  release(occupied)
  await until(() => by(patient).length > 1 || /^the Worker writer\/1 for step implement, until .*Z, and wrote the change$/.test(work.show(patient)!.waiting ?? ''))
  assert.deepEqual(by(patient), ['writer/1'])
  ends = undefined
  shift += 11 * 60_000
  wakeLane()
  await publication(patient)
  assert.deepEqual(by(patient), ['writer/1', 'writer/1'])
  ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : undefined
  const spent = await repair(twice)
  await until(() => /^the Worker writer\/1 for step/.test(work.show(spent)!.waiting ?? ''))
  shift += 11 * 60_000
  wakeLane()
  await publication(spent)
  assert.deepEqual(by(spent), ['writer/1', 'writer/1', 'other/1'], 'a second failure is the last')
  removeWriter()
  removeWriter = writer()
  ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded', quota: { observedAt: new Date(Date.now()).toISOString(), windows: { five_hour: { percentUsed: 100, resetsAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString() } } } } : undefined
  const far = await repair(never)
  await publication(far)
  assert.deepEqual(by(far), ['writer/1', 'other/1'], 'back after more than an hour')
  ends = undefined
  clock.mock.restore()
})

test('a research round is asked for with a Project that names a destination, and each succeeded Work posts its stored result once on the round\'s pull request', { timeout: 300_000 }, async t => {
  await gitHost(t)
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memoryFile, 'Never quote the private line of the Memory.\n')
  t.after(() => rmSync(memoryFile, { force: true }))
  const round = 77
  setGithub(s => { s.prs.push({ number: round, url: `https://github.com/test/project/pull/${round}`, title: 'Round', body: '', state: 'OPEN', isDraft: false, baseRefName: 'dev', headRefName: 'research/round', headRefOid: 'a'.repeat(40), comments: [] }) })
  const credential = 'made-up-research-login-value-1234567890'
  const task = (goal: string, over: Record<string, unknown> = {}) => Object.fromEntries(Object.entries({ title: 'Which interface', goal, decides: 'Which interface.', evidence: 'The endpoints.', round: String(round), ...over }).filter(([, value]) => value !== undefined))
  const ask = (goal: string, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => work.submit({ workflow: 'research', project: 'named', task: task(goal, over), ...extra } as any)

  // Admission.
  for (const bad of ['0', '012', '7 7', '#77', 'one', '', 0, -1, 1.5, 1e21]) await assert.rejects(ask('Bad round.', { round: bad }), refused(/round: expected the number of the round's pull request, such as 61/))
  await assert.rejects(work.submit({ workflow: 'research', task: task('No project.') }), refused(/round.*project/))
  await assert.rejects(ask('Repository.', {}, { project: undefined, repository: repo }), refused(/repository/))
  await assert.rejects(work.submit({ workflow: 'investigate', project: 'named', task: { title: 'T', goal: 'G', round: '1' } }), refused(/round: not a field/))
  await ctx.fiber.dispose()
  await start(undefined, [], false)
  await assert.rejects(ask('No destination.'), refused(/round.*destination/))
  await ctx.fiber.dispose()
  await start(undefined, [], true)
  const again = registerWorker('research/1', ['research.investigate', 'citations.note', 'research.synthesis', 'citations.quote', 'citations.gate'])
  t.after(again)
  let pages = registerWorker('pages/1', ['research.investigate'])
  t.after(() => pages())

  const text = `Result: GET /v1/messages works.\nRead ${homedir()}/notes/x.txt and /v1/models.\nNever quote the private line of the Memory.\n`
  behave.worker = async request => ({ status: 'succeeded', text, model: 'model-x' })
  const receipt = await ask('Which endpoints exist?')
  assert.equal('base' in receipt, false)
  const done = await finished(receipt.work)
  assert.equal(done.status, 'succeeded', done.reason)
  const record = ctx.storageDomain.get('system_work')!.table('work').get(done.id) as { events: { type: string; [key: string]: unknown }[] }
  const admitted = record.events[0]!
  assert.equal(admitted.project, 'named')
  assert.deepEqual(admitted.destination, { remote: 'origin', base: 'dev' })
  for (const key of ['repository', 'base', 'check']) assert.equal(key in admitted, false)
  const pr = () => github().prs.find((p: any) => p.number === round)
  const mine = (id: string) => pr().comments.filter((c: any) => c.body.startsWith(`System Host: research Work ${id} `))
  const posted = async (id: string) => { await until(() => !!work.show(id)!.publication?.attempts.length); return work.show(id)! }
  const view = await posted(done.id)
  assert.equal(mine(done.id).length, 1)
  const body: string = mine(done.id)[0].body
  assert.equal(body.split('\n')[0], `System Host: research Work ${done.id} (research version ${done.workflow.version})`)
  assert.ok(body.includes('**Which interface**'))
  assert.ok(body.includes(`- Task: \`${done.task}\``))
  for (const step of done.steps) {
    const attempt = step.attempts.findLast(a => a.output)
    if (attempt) assert.ok(body.includes(`- ${step.id} (${attempt.worker}, model-x): \`${attempt.output}\`${step.writer === undefined || step.writer === attempt.worker ? '' : `, for the report by ${step.writer}`}\n`), step.id)
  }
  assert.ok(body.includes(', for the report by pages/1\n'), 'a citation note says whose report it is about')
  assert.ok(body.includes(`- Result: \`${done.result}\``))
  assert.ok(!body.includes('one provider'), 'reports of two providers are not said to be of one')
  assert.ok(body.includes(`\`system work show --work ${done.id}\` and \`system artifact read --artifact <Artifact ID>\``))
  assert.ok(body.includes('GET /v1/messages works.') && body.includes('and /v1/models.'), 'a word that begins with a slash stays')
  assert.ok(!body.includes(homedir()) && body.includes('Read [path outside repository] and'), 'a path under the home directory is replaced')
  assert.ok(!body.includes('private line'), 'a line of the Memory is replaced')
  assert.equal(view.publication!.comment, mine(done.id)[0].url)
  assert.deepEqual([view.publication!.number, view.publication!.attempts[0]!.outcome], [round, 'opened'])
  await Promise.all([work.publish(done.id), work.publish(done.id)])
  assert.equal(mine(done.id).length, 1, 'posting again posts nothing')
  pages()
  pages = registerWorker('research/2', ['research.investigate'])
  const second = await finished((await ask('Which other endpoints exist?')).work)
  await posted(second.id)
  assert.ok(mine(second.id)[0].body.includes('\n\n**Note:** all reports are by one provider: research.\n\n'), 'the comment says that one provider wrote every report')
  pages()
  pages = registerWorker('pages/1', ['research.investigate'])
  assert.equal(pr().comments.length, 2, 'a second Work of the round adds a second comment')

  // A round written as a number is admitted. A comment refers to no issue: an address is written in code, a short form is shown as written.
  const address = 'https://github.com/other/project/issues/66'
  const mixedText = `See ${address} and other/project#12 for it.`
  behave.worker = async () => ({ status: 'succeeded', text: mixedText })
  const mixed = await finished((await ask('Address and short reference.')).work)
  await posted(mixed.id)
  assert.equal(mine(mixed.id).length, 1)
  const mixedBody: string = mine(mixed.id)[0].body
  assert.ok(mixedBody.includes('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n```\n'), 'a short reference surviving the address code span makes the result shown as written')
  assert.ok(mixedBody.includes(`\n${mixedText}\n`), 'the mixed references stay as written inside the fence')
  assert.ok(!mixedBody.includes(`\`${address}\``), 'the as-written result has no address code span made by the Host')

  behave.worker = async () => ({ status: 'succeeded', text: `See ${address} for it.` })
  const numeric = await finished((await ask('Numeric round.', { round })).work)
  await posted(numeric.id)
  assert.equal(mine(numeric.id).length, 1)
  const coded: string = mine(numeric.id)[0].body
  assert.ok(coded.includes(`\`${address}\``) && !coded.includes('shown as written'))
  const asked = github().calls.filter((c: any) => c.args[1] === 'markdown').map((c: any) => c.input.text as string)
  assert.ok(asked.length >= 2 && asked.at(-1)!.includes(`\`${address}\``) && coded.includes(asked.at(-1)!.trim()), 'the host rendered the code form again, and posted it')
  behave.worker = async () => ({ status: 'succeeded', text: 'See other/project#12 for it.' })
  const short = await finished((await ask('Short reference.')).work)
  await posted(short.id)
  assert.equal(mine(short.id).length, 1)
  assert.ok(mine(short.id)[0].body.includes('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n```\n'))

  setGithub(s => { s.users = ['someone'] })
  const mentionText = 'Ask &#64;someone for it.'
  behave.worker = async () => ({ status: 'succeeded', text: mentionText })
  const mention = await finished((await ask('Surviving mention.')).work)
  await posted(mention.id)
  assert.equal(mine(mention.id).length, 1)
  const mentionBody: string = mine(mention.id)[0].body
  assert.ok(mentionBody.includes('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n```\n'), 'a mention surviving the usual form makes the result shown as written')
  assert.ok(mentionBody.includes(`\n${mentionText}\n`), 'the surviving mention stays as written inside the fence')
  setGithub(s => { delete s.users })

  // A result too long for a comment is cut at a line end, with its note before it.
  const lines = Array.from({ length: 7000 }, (_, i) => `line ${i} of the result`).join('\n')
  const cut = roundComment({ admitted, view: done } as any, 'T', { id: 'artifact-r', text: `\`\`\`\n${lines}` })
  assert.ok(cut.line.length + 2 + cut.text.length <= 60_000)
  const note = 'The result is longer than a comment holds: what follows is its beginning, and the whole is in the result Artifact artifact-r.'
  assert.ok(cut.text.indexOf(note) !== -1 && cut.text.indexOf(note) < cut.text.indexOf('```'))
  const tail = cut.text.slice(cut.text.indexOf('```'))
  assert.ok(tail.split('\n').at(-1)!.startsWith('line ') && /^line \d+ of the result$/.test(tail.split('\n').at(-1)!))

  // A credential is not posted; a closed pull request is `failed` until it is open again; a failed Work posts nothing.
  const removeLogin = work.registerWorker({ ref: 'research/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [credential], run: async () => ({ status: 'failed' }) })
  behave.worker = async () => ({ status: 'succeeded', text: `Holds ${credential}` })
  const leaked = await finished((await ask('Leak it.')).work)
  const refusedView = await posted(leaked.id)
  assert.match(refusedView.publication!.reason!, /research\/login.*replace/)
  assert.equal(refusedView.publication!.attempts.at(-1)!.outcome, 'failed')
  assert.equal(mine(leaked.id).length, 0)
  assert.equal(JSON.stringify(work.show(leaked.id)).includes(credential), false)
  removeLogin()
  behave.worker = async () => { setGithub(s => { s.prs.find((p: any) => p.number === round).state = 'CLOSED' }); return { status: 'succeeded', text: 'Closed.' } }
  const closed = await finished((await ask('Closed round.')).work)
  assert.match((await posted(closed.id)).publication!.reason!, /round's pull request is not open/)
  assert.equal(mine(closed.id).length, 0)
  setGithub(s => { s.prs.find((p: any) => p.number === round).state = 'OPEN' })
  await work.publish(closed.id) // the automatic post may still be finishing
  await work.publish(closed.id)
  assert.equal(mine(closed.id).length, 1)
  assert.notEqual((await work.publish(closed.id)).publication!.attempts.at(-1)!.outcome, 'failed')
  assert.equal(mine(closed.id).length, 1)
  const count = pr().comments.length
  behave.worker = async () => ({ status: 'failed', reason: 'nothing' })
  const broken = await finished((await ask('Broken.')).work)
  assert.equal(broken.status, 'failed')
  await assert.rejects(work.publish(broken.id), /only a research Work that succeeded/)
  assert.equal(pr().comments.length, count)

  // Without a round nothing is posted, and a replay with a round is admitted and never published.
  behave.worker = async () => ({ status: 'succeeded', text: 'Plain.' })
  const plain = await finished((await ask('Plain.', { round: undefined })).work)
  assert.equal(plain.publication, undefined)
  const replayed = await finished((await ask('Replayed.', {}, { replay: 'trial' })).work)
  assert.equal(replayed.publication, undefined)
  await assert.rejects(work.publish(replayed.id), refused(/replay/))
})

test('destination reasons describe only a publishable candidate and name an unpublished repair target', async () => {
  await ctx.fiber.dispose()
  await start()
  behave.worker = async () => ({ status: 'failed', reason: 'nothing produced' })
  const failed = await finished((await submit()).work)
  assert.equal(failed.publication?.reason, undefined)
  await assert.rejects(work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair unpublished.'), repairs: failed.id } }), /repairs:.*Host never published/)
})

test('a replay is never published, whatever the workspace names, and a review or a repair cannot be one', { timeout: 300_000 }, async t => {
  const remote = await gitHost(t)
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, criteria: [{ id: 'add-file', status: 'met', evidence: 'x.txt:1' }] } })
  const calls = github().calls.length
  const opened = github().prs.length
  const replay = await submit({ replay: 'rehearsal' })
  // The control is published, and was admitted after the replay: by then the replay would have been.
  const control = await publication((await submit()).work)
  const done = await finished(replay.work)
  assert.equal(done.status, 'succeeded')
  assert.equal(done.replay, 'rehearsal')
  assert.equal(done.integration.state, 'done', 'the branch in the repository is made as for any Work')
  assert.ok(await branch(done.id))
  assert.equal((await git(repo, ['ls-remote', remote, `refs/heads/system/${done.id}`])).trim(), '', 'no branch is pushed')
  assert.deepEqual(github().calls.slice(calls).filter((call: any) => JSON.stringify(call.args).includes(done.id)), [], 'the git host is not asked about it')
  assert.equal(github().prs.length, opened + 1, `only the control ${control.id} has a pull request`)
  assert.equal(done.publication?.attempts.length, 0)
  assert.equal(done.publication?.reason, 'no pull request is opened because the Work is a replay')
  await assert.rejects(work.publish(done.id), refused(/replay is never published/))
  assert.equal(github().prs.length, opened + 1)

  await assert.rejects(work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair.'), repairs: control.id }, replay: 'x' }), refused(/replay:.*repair/))
  await assert.rejects(work.submit({ workflow: 'review', task: { title: 'Review.', reviews: control.id }, replay: 'x' }), refused(/replay:.*review/))
})

/** The headings and the raw tags of a body that stand outside its fences and code spans, in order. */
const outline = (body: string): string[] => body.replace(/^(`{3,}).*\n[^]*?\n\1$/gm, '').replace(/(`+)[^`].*?\1/g, '').match(/^##+ .*|<summary>.*|<\/?(?!summary)[a-z]+>/gm) ?? []
const folded = (summary: string, ...headings: string[]) => ['<details>', `<summary>${summary}</summary>`, ...headings, '</details>']

test('a publication leaves an empty part out, names the step of each of several statements, and keeps what would break out of its place inside', async t => {
  const at = '2026-12-20T00:00:00.000Z'
  const observed = (step: string, extra: object) => [
    { type: 'dispatched', at, step, attempt: `${step}-1`, worker: 'fake/1' },
    { type: 'observed', at, step, attempt: `${step}-1`, status: 'succeeded', ...extra },
  ]
  const state = (workflow: string, ...events: object[]) => fold({ id: 'w-summary', events: [{ type: 'admitted', at, key: 'key', request: 'request', workflow: expandPools(workflows[workflow]!, () => []), task: 'task' }, ...events] as any })
  const record = folded('The record of the Work: Workflow, base commit, Attempts, Check').map(line => line.replace(', base commit, Attempts, Check', ', Attempts'))

  await t.test('without criteria and Check, with two steps', () => {
    const body = publicationBody(state('brainstorm', ...observed('idea-a', { summary: '@someone fixes #12 <b>summary</b>' }), ...observed('idea-b', { summary: 'Another.' })), { title: 'A summary', goal: 'Choose a course.' }, [])
    assert.deepEqual(outline(body), ['## What changes', '### Goal', "### Worker's summary", "### Worker's summary", '## Details', ...record])
    assert.ok(body.includes('(idea-a, idea-a-1)\n\n```\n@someone fixes #12 <b>summary</b>\n```\n') && body.includes('(idea-b, idea-b-1)\n\n```\nAnother.\n```\n'), body)
    assert.ok(!body.includes('undefined'), body)
  })
  await t.test('a long line of a statement is broken at spaces, and nothing else in it changes', () => {
    const word = 'w'.repeat(120)
    const summary = `${'a'.repeat(49)} ${'b'.repeat(50)} c  d\n\n- ${word} \`\`\` e\n${'f'.repeat(50)} ${'g'.repeat(50)}`
    const body = publicationBody(state('brainstorm', ...observed('idea-a', { summary })), { title: 'T', goal: 'G' }, [])
    assert.ok(body.includes(`\n\n\`\`\`\`\n${'a'.repeat(49)} ${'b'.repeat(50)}\nc  d\n\n-\n${word}\n\`\`\` e\n${'f'.repeat(50)}\n${'g'.repeat(50)}\n\`\`\`\`\n`), body)
  })
  await t.test('without a goal and a statement', () => {
    assert.deepEqual(outline(publicationBody(state('brainstorm', ...observed('idea-a', {})), { title: 'Nothing said' }, [])), ['## Details', ...record])
  })
  await t.test('a criterion no report names, and a requirement that would leave its cell', () => {
    const body = publicationBody(state('development'), { title: 'T', goal: 'G', acceptance: [{ id: 'plain', requirement: '# Keep `a|b`\nand **c**.' }, { id: 'raw', requirement: 'Close </details> |\n```\nnow' }] }, [])
    assert.ok(body.includes('\n| `plain` | not reported | # Keep `a\\|b` and **c**. |\n| `raw` | not reported | ```` Close </details> \\| ``` now ```` |\n\n'), body)
  })
  for (const [name, text, inside] of [
    ['a tag', 'Close </details> here.', false],
    ['a comment', 'Open <!-- here.', false],
    ['a fence left open', '~~~\n```', false],
    ['a fence that opens beside a list marker', '- ~~~\n  ```\n  ~~~\n  </details>\n  ```', false],
    ['a fence too far in to be one', 'a\n    ~~~\n    </details>\n    ~~~', false],
    ['a fence its list item ends', '- a\n  ```\n</details>\n  ```', false],
    ['a fence line too far in to end the fence', '```\n    ```\n```\n</details>\n```', false],
    ['a fence line that a non-breaking space keeps from closing', '```\n```\u00a0', false],
    ['a fence whose list item ends at a line of a non-breaking space', '- a\n\n  ```\n\u00a0\n  ```', false],
    ['a code span over two lines', '`a\nb` </details> `c`', false],
    ['a backtick that opens no code span', '\\` </details> `', false],
    ['a cell that ends in a code span', 'a | b\n--- | ---\n` | </details> `', false],
    ['a tag in a code span', 'Keep `</details>` *here*.', true],
    ['a tag in a whole fence', 'See:\n\n```html\n</details>\n```\n\n*Then* go.', true],
    ['a heading', 'See:\r   ## Check\rIt passed.', false],
    ['a heading of no words', 'a\n#', false],
    ['a heading in a quote in a list item', '1. > # Goal', false],
    ['a heading under the text of a list item', '1. a\n\n    # Goal', false],
    ['a text underlined under the text of a list item', '- a\n\n    Goal\n    ---', false],
    ['a text underlined with =', 'Goal\n  === ', false],
    ['a text underlined with one - in a quote', '> Goal\n> -', false],
    ['a text underlined after a fence', '```\na\n```\nGoal\n---', false],
    ['a # line and an underline in its own fence', 'Run:\n```sh\n# Goal\nGoal\n---\n```\n---\n*Then* go.', true],
    ['a # line after lines that do not end its fence', '````\n```\n# Goal\n~~~~\n# Goal\n```` a\n# Goal\n````', true],
    ['a # line that is indented code', 'Run:\n    ---\n\n    # Goal\n \t# Goal\n---\n*Then* go.', true],
    ['a # that begins no heading', '#12 and\n####### *seven*\n-# x', true],
    ['a rule and a table', '> \n> ---\n\n*a*\n\n---\n\n| a |\n| --- |\n| b |', true],
  ] as const) await t.test(`a Task field with ${name} is ${inside ? 'rendered' : 'fenced'}`, () => {
    const body = publicationBody(state('development'), { title: 'T', goal: 'G', context: text, constraints: ['*Last.*'] }, [])
    const fence = text.includes('```') ? '````' : '```'
    assert.ok(body.includes(`\n\n### Context\n\n${inside ? text : `${fence}\n${text}\n${fence}`}\n\n### Constraints\n\n- *Last.*\n\n</details>\n`), body)
  })
})

test('the report asks the git host once for a repository, stores nothing, and gives a pull request it cannot read as unknown', { timeout: 300_000 }, async t => {
  await gitHost(t)
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, criteria: [{ id: 'add-file', status: 'met', evidence: 'x.txt:1' }] }, usage: { inputTokens: 7, outputTokens: 3 } })
  const first = await publication((await submit()).work)
  const since = first.admittedAt
  const second = await publication((await submit()).work)
  const repair = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair the first.'), title: 'Repair the first.', repairs: first.id } })).work)
  assert.equal(repair.repairs, first.id)
  // Earlier tests moved the clock: the period ends with the repair.
  const period = { since, until: new Date(Date.parse(repair.admittedAt) + 1).toISOString() }
  setGithub(s => { s.prs.find((p: any) => p.number === second.publication!.number).state = 'MERGED'; s.prs.find((p: any) => p.number === second.publication!.number).mergedAt = '2026-12-05T00:00:00Z' })
  const puts: unknown[] = []
  const put = ctx.artifacts.putText
  ctx.artifacts.putText = (input) => { puts.push(input); return put(input) }
  const reads: unknown[] = []
  const read = ctx.artifacts.readText
  ctx.artifacts.readText = (...input: Parameters<typeof read>) => { reads.push(input); return read(...input) }
  t.after(() => { ctx.artifacts.putText = put; ctx.artifacts.readText = read })
  const listed = (await every()).map(one => one.id)
  reads.length = 0
  const events = () => listed.map(id => [id, work.show(id)!.events])
  const before = events()
  const calls = () => github().calls.length
  const viewed = calls()
  const result = await work.report(period)
  assert.deepEqual([calls() - viewed, puts.length, reads.length, events()], [1, 0, 0, before], 'one call of the git host for two pull requests, no Task read, and no event or Artifact written')
  assert.equal(result.works.total, 3)
  assert.deepEqual(result.pullRequests, { recorded: 2, open: 1, merged: 1, closed: 0, mergedWithoutRepair: 1, repairWorks: 1, repairsPerPullRequest: 0.5, unknown: [] })
  assert.deepEqual([result.acceptedOutcomes.count, result.acceptedOutcomes.inputTokens, result.timeToMerge.count], [1, 7, 1])
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  // From the ledger: each Work dispatched its Worker step first and its Check later.
  const waits = [first, second, repair].map(one => Date.parse((ledger.get(one.id) as import('../src/record.ts').WorkRecord).events.filter(event => event.type === 'dispatched')[0]!.at) - Date.parse(one.admittedAt)).sort((a, b) => a - b)
  assert.deepEqual(result.projects?.map((one) => [one.direct.works, one.direct.toFirstDispatch, one.providers.map((spent) => spent.inputTokens)]), [[3, { count: 3, medianMs: waits[1], p95Ms: waits[2], longestMs: waits[2] }, [21]]], 'the Host gives the report the time of each first dispatch')
  assert.deepEqual(result.criteria, { declared: 2, met: 2, worksWithoutReport: 0 }, 'the two first Works; the repair is no first Work')
  assert.equal(result.timeToMerge.longestMs, Date.parse('2026-12-05T00:00:00Z') - Date.parse(second.admittedAt))
  // Bounds: a Work is in the period by its admission time.
  const unasked = calls()
  assert.deepEqual((await work.report({ ...period, since: repair.admittedAt })).works.byWorkflow, { development: 1 })
  assert.equal(calls() - unasked, 0, 'the git host is read only for the pull requests of the period, and this one holds none')
  assert.equal((await work.report({ ...period, until: repair.admittedAt })).works.total, result.works.total - 1, 'the end of the period is excluded')
  assert.equal((await work.report({ until: '2000-01-01T00:00:00Z' })).works.total, 0)

  // A group keeps its repairs whatever the period: the repair is admitted after the end, and the merged pull request still holds it.
  setGithub(s => { const pr = s.prs.find((p: any) => p.number === first.publication!.number); pr.state = 'MERGED'; pr.mergedAt = '2026-12-04T00:00:00Z' })
  const cut = await work.report({ since, until: repair.admittedAt })
  assert.equal(cut.works.total, 2, 'the repair is not a Work of the period')
  assert.deepEqual(cut.pullRequests, { recorded: 2, open: 0, merged: 2, closed: 0, mergedWithoutRepair: 1, repairWorks: 1, repairsPerPullRequest: 0.5, unknown: [] })
  assert.deepEqual([cut.acceptedOutcomes.count, cut.acceptedOutcomes.inputTokens], [2, 21], 'the repair costs into the accepted outcome of the first Work')
  // A repair in the period whose first Work is before it is in the Works and in no group.
  const late = await work.report({ since: second.admittedAt, until: period.until })
  assert.equal(late.works.total, 2)
  assert.deepEqual([late.pullRequests.recorded, late.pullRequests.repairWorks, late.pullRequests.unknown], [1, 0, []])
  // A pull request the git host gives as closed is closed, and no accepted outcome.
  setGithub(s => { s.prs.find((p: any) => p.number === second.publication!.number).state = 'CLOSED' })
  const closed = await work.report(period)
  assert.deepEqual([closed.pullRequests.open, closed.pullRequests.closed, closed.pullRequests.merged, closed.acceptedOutcomes.count], [0, 1, 1, 1])

  // A date alone is the start of that day in UTC, whatever the zone of the machine.
  const zone = process.env.TZ
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })
  const day = first.admittedAt.slice(0, 10)
  const nextDay = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    process.env.TZ = tz
    const inDay = await work.report({ since: day, until: nextDay })
    assert.deepEqual(inDay.works, (await work.report({ since: `${day}T00:00:00Z`, until: `${nextDay}T00:00:00Z` })).works, `a date alone is read in UTC in ${tz}`)
  }
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone
  // A merge time that is no time leaves the pull request unknown, and the rest of the report is given.
  setGithub(s => { const pr = s.prs.find((p: any) => p.number === first.publication!.number); pr.state = 'MERGED'; pr.mergedAt = 'not a time' })
  const odd = await work.report(period)
  operations['work.report'].result.parse(odd)
  assert.deepEqual([odd.pullRequests.merged, odd.pullRequests.closed, odd.pullRequests.unknown.map(one => one.work)], [0, 1, [first.id]])
  assert.match(odd.pullRequests.unknown[0]!.reason, /no time/)
  assert.equal(odd.acceptedOutcomes.count, 0)
  assert.equal(odd.timeToMerge.count, 0)

  // A pull request the git host does not name is unknown, and the others are read.
  const kept = github().prs
  setGithub(s => { s.prs = s.prs.filter((p: any) => p.number !== first.publication!.number) })
  const unnamed = await work.report(period)
  assert.deepEqual([unnamed.pullRequests.merged, unnamed.pullRequests.closed, unnamed.pullRequests.unknown.map(one => one.work)], [0, 1, [first.id]])
  assert.match(unnamed.pullRequests.unknown[0]!.reason, /did not name/)
  setGithub(s => { s.prs = kept })

  setGithub(s => { s.mode = 'unreachable' })
  const unreached = await work.report(period)
  assert.deepEqual([unreached.works.total, unreached.pullRequests.unknown.map(one => one.reason)], [3, ['could not reach github.com', 'could not reach github.com']])

  setGithub(s => { s.mode = 'signed-out' })
  const unread = await work.report(period)
  assert.deepEqual([unread.pullRequests.recorded, unread.pullRequests.merged, unread.acceptedOutcomes.count, unread.pullRequests.unknown.map(one => one.work).sort()], [2, 0, 0, [first.id, second.id].sort()])
  assert.match(unread.pullRequests.unknown[0]!.reason, /gh auth login/)
  const record = ledger.get(first.id)! as import('../src/record.ts').WorkRecord
  const terminal = record.events.findLast(event => event.type === 'terminal')!
  await ledger.put(first.id, { ...record, events: [
    { ...record.events[0], key: 'schedule/report-watch/0' }, ...record.events.slice(1),
    { type: 'published', at: new Date(Date.parse(terminal.at) + 60_000).toISOString(), outcome: 'failed', reason: 'publication later than termination' },
  ] })
  try {
    const timed = await work.report({ since: first.admittedAt, until: second.admittedAt })
    assert.equal(timed.scheduleDuration.p95Ms, Date.parse(terminal.at) - Date.parse(first.admittedAt), 'duration ends at the last terminal event, not later publication')
  } finally {
    await ledger.put(first.id, record)
  }
})


test('each lane of a pool goes to an able Account no other lane has, of an unused provider first, and the pool needs `min` reports, of any provider', { timeout: 300_000 }, async t => {
  await ctx.fiber.dispose()
  await start(6)
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  t.after(registerWorker('steps/1', ['research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']))
  const task = (title: string) => ({ title, goal: 'Outside sources', decides: 'A course', evidence: 'Opened pages' })
  type Account = string | (Partial<Worker> & { ref: string; answer?: WorkerResult; joining?: Account[] })
  const quotaAt = (percentUsed: number, resetsIn = 3_600_000): Worker['quota'] => async () => ({ quota: { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed, resetsAt: new Date(Date.now() + resetsIn).toISOString() } } } })
  const out = (unavailable: 'quota' | 'signed-out' | 'overloaded' | 'too-long'): WorkerResult => ({ status: 'failed', reason: unavailable, unavailable })
  let number = 0
  /** One research over these Accounts: which wrote a report, in name order, what the synthesis read, and which were asked. */
  const research = async (accounts: Account[], reports?: number, before = async () => {}) => {
    const asked: string[] = []
    const removes: (() => void)[] = []
    // `joining` are Accounts that register while this one works, so that no earlier lane has read them.
    const register = (one: Account): void => {
      const { answer, joining = [], ...worker } = typeof one === 'string' ? { ref: one } as Exclude<Account, string> : one
      removes.push(work.registerWorker({
        runtime: 'fake', capabilities: ['research.investigate'], ...worker,
        run: async request => (asked.push(worker.ref), joining.forEach(register), answer ?? { status: 'succeeded', text: `Report ${request.step}` }),
      }))
    }
    accounts.forEach(register)
    behave.worker = async request => ({ status: 'succeeded', text: `Text of ${request.step}` })
    seen.worker = []
    try {
      await before()
      const receipt = await work.submit({ key: `schedule/lanes/${++number}`, workflow: 'research', task: task(`Lanes ${number}`), ...(reports === undefined ? {} : { reports }) })
      const view = await finished(receipt.work)
      const lanes = view.steps.filter(step => step.id.endsWith('.report'))
      return {
        view, lanes, asked: asked.sort(),
        wrote: lanes.flatMap(step => step.attempts.filter(one => one.status === 'succeeded').map(one => one.worker!)).sort(),
        read: seen.worker.find(request => request.work === view.id && request.step === 'synthesis')?.inputs?.map(one => one.step).sort(),
      }
    } finally { removes.forEach(remove => remove()) }
  }
  const succeeded = (run: Awaited<ReturnType<typeof research>>, wrote: string[], reason?: RegExp) => {
    assert.equal(run.view.status, 'succeeded', run.view.reason)
    assert.deepEqual(run.wrote, wrote)
    assert.deepEqual(run.read, wrote.map(ref => `${ref}.citations`), 'the synthesis reads each checked report under the name of who wrote it')
    if (reason === undefined) assert.equal(run.view.reason, undefined)
    else assert.match(run.view.reason!, reason)
  }

  await t.test('two reports of one provider beside two others', async () => {
    const four = await research(['a/1', 'b/1', 'c/1', 'c/2'], 4)
    succeeded(four, ['a/1', 'b/1', 'c/1', 'c/2'])
    for (const step of four.view.steps.filter(step => step.id.endsWith('.citations'))) {
      const report = four.lanes.find(lane => lane.id === step.id.replace('citations', 'report'))!
      assert.equal(step.writer, report.attempts[0]!.worker, 'a later step of the lane says who wrote its report')
      assert.deepEqual(seen.worker.find(request => request.step === step.id)!.inputs?.map(one => one.step), [`${step.writer}.report`], 'the citation check labels passages by who wrote them')
    }
  })
  for (const unavailable of ['quota', 'signed-out', 'overloaded'] as const) await t.test(`an Account that ends ${unavailable} is replaced, also by one of a provider that has a report`, async () => {
    const run = await research(['a/1', { ref: `b-${unavailable}/1`, answer: out(unavailable) }, 'c/1', 'c/2'])
    succeeded(run, ['a/1', 'c/1', 'c/2'])
    assert.deepEqual(run.lanes.map(step => step.attempts.length).sort(), [1, 1, 2], 'the lane goes on in the same Work')
  })
  await t.test('a provider that refused the text as too long is no unused provider: the lane goes to one that has a report', async () => {
    const long = out('too-long')
    const run = await research([{ ref: 'b/1', answer: long }, { ref: 'b/2', answer: long }, 'c/1', 'c/2'], 2)
    succeeded(run, ['c/1', 'c/2'], /^all reports are by one provider: c$/)
  })
  await t.test('an unused provider whose only Account is over the ceiling is not free, and an Account of a used one is read before it is chosen', async () => {
    const run = await research(['a/1', { ref: 'b/1', answer: out('quota'), joining: [{ ref: 'd/1', quota: quotaAt(100) }, { ref: 'c/2', quota: quotaAt(100) }, { ref: 'c/3', quota: quotaAt(5) }] }, 'c/1'])
    succeeded(run, ['a/1', 'c/1', 'c/3'])
    assert.deepEqual(run.asked, ['a/1', 'b/1', 'c/1', 'c/3'])
  })
  await t.test('two reports of one provider are enough, and the reason names it', async () => {
    succeeded(await research(['a/1', 'a/2', { ref: 'b/1', answer: out('quota') }]), ['a/1', 'a/2'], /^all reports are by one provider: a$/)
    succeeded(await research(['a/1', 'a/2']), ['a/1', 'a/2'], /^all reports are by one provider: a$/)
    const dropped = await research(['a/1', 'a/2', 'b/1'], 3, async () => {
      behave.worker = async request => request.inputs?.[0]?.step === 'b/1.report' ? { status: 'failed', reason: 'no block' } : { status: 'succeeded', text: `Text of ${request.step}` }
    })
    assert.deepEqual(dropped.read, ['a/1.citations', 'a/2.citations'])
    assert.match(dropped.view.reason!, /^the pool reports went on with 2 of 3 reports, 1 missing: reports-\d; all reports are by one provider: a$/, 'a report that dropped out is not counted')
    await assert.rejects(research([{ ref: 'a/1', login: 'one' }, { ref: 'b/1', login: 'one' }]), refused(/the pool reports needs 2 Accounts with research\.investigate; this Host has 1: one/))
  })
  await t.test('more lanes than able Accounts, and one Account asked once, whatever its answer or its refs', async () => {
    succeeded(await research(['a/1', 'b/1'], 5), ['a/1', 'b/1'], /the pool reports went on with 2 of 5 reports, 3 missing: reports-3, reports-4, reports-5/)
    succeeded(await research(['a/1', { ref: 'c/1', login: 'one', concurrency: 2 }, { ref: 'c/2', login: 'one', concurrency: 2 }], 3), ['a/1', 'c/1'], /1 missing/)
    const failing = await research(['a/1', 'b/1', { ref: 'c/1', answer: { status: 'failed', reason: 'no page opened' } }], 4)
    succeeded(failing, ['a/1', 'b/1'], /2 missing/)
    assert.deepEqual(failing.asked, ['a/1', 'b/1', 'c/1'])
    // A lane waits for no Account to be back: the other reports go on.
    succeeded(await research(['a/1', 'b/1', { ref: 'soon/1', quota: quotaAt(100, 1_800_000) }], 3), ['a/1', 'b/1'], /1 missing/)
  })
  await t.test('a Work that went on without a lane and failed later is reported under the step that ended it', async () => {
    const { view } = await research(['a/1', 'b/1', { ref: 'c/1', answer: { status: 'failed', reason: 'no page opened' } }], 3, async () => {
      behave.worker = async request => request.step === 'synthesis' ? { status: 'failed', reason: 'no text' } : { status: 'succeeded', text: `Text of ${request.step}` }
    })
    assert.equal(view.reason, 'step synthesis failed: no text')
    assert.deepEqual(view.steps.filter(step => step.state === 'failed').map(step => step.id.replace(/\d/, 'n')), ['reports-n.report', 'synthesis'])
    assert.deepEqual((await work.report({ since: view.admittedAt })).schedules[0]!.otherSteps, { synthesis: 1 })
  })
  await t.test('a stand-by takes a lane only when no regular Account is left', async () => {
    const standby = { ref: 'z/1', capabilities: ['other'], standby: ['research.investigate'] }
    succeeded(await research([standby, 'a/1', 'b/1', 'b/2'], 3), ['a/1', 'b/1', 'b/2'])
    succeeded(await research([standby, 'a/1', 'b/1'], 3), ['a/1', 'b/1', 'z/1'])
    succeeded(await research([standby, 'a/1', 'a/2', 'a/3'], 3), ['a/1', 'a/2', 'a/3'], /^all reports are by one provider: a$/)
  })
  await t.test('with one provider writing, a lane waits for the busy regular Account of a second provider', async () => {
    let release = () => {}
    const gate = new Promise<void>(open => { release = open })
    const holder = work.registerWorker({ ref: 'b/holder', login: 'b', runtime: 'fake', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: async () => { await gate; return { status: 'succeeded', text: 'An idea.' } } })
    t.after(() => { release(); holder() })
    let held = ''
    const run = research(['a/1', 'a/2', { ref: 'b/1', login: 'b' }], undefined, async () => {
      held = (await work.submit({ workflow: 'brainstorm', task: { title: 'Hold b', goal: 'Hold it.' } })).work
      await until(() => work.show(held)!.steps[0]!.state === 'running')
      void until(async () => (await every()).some(one => one.status === 'running' && one.id !== held && /b runs 1 of 1/.test(work.show(one.id)!.waiting ?? ''))).finally(release)
    })
    succeeded(await run, ['a/1', 'b/1'])
    await finished(held)
  })
  await t.test('with two providers writing, a lane uses an idle Account of a used provider without waiting for a busy third provider', async t => {
    let release = () => {}
    const reports = new Promise<void>(open => { release = open })
    t.after(async () => { release(); await ctx.fiber.dispose(); await start(6) })
    t.after(work.registerWorker({
      ref: 'c/1', runtime: 'fake', capabilities: ['brainstorm.idea', 'brainstorm.synthesis', 'research.investigate'],
      run: request => new Promise(resolve => request.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true })),
    }))
    const held = (await work.submit({ workflow: 'brainstorm', task: { title: 'Hold c', goal: 'Never finish.' } })).work
    await until(() => work.show(held)!.steps[0]!.state === 'running')
    for (const ref of ['a/1', 'b/1', 'a/2']) t.after(registerWorker(ref, ['research.investigate']))
    behave.worker = async (request, ref) => {
      if (request.step.endsWith('.report') && ref !== 'a/2') await reports
      return { status: 'succeeded', text: `Text of ${request.step}` }
    }
    const receipt = await work.submit({ workflow: 'research', task: task('Do not wait for c'), reports: 3 })
    const lanes = () => work.show(receipt.work)!.steps.filter(step => step.id.endsWith('.report'))
    await until(() => lanes().slice(0, 2).every(step => step.state === 'running') && (lanes()[2]!.attempts.length > 0 || /c\/1 runs 1 of 1/.test(work.show(receipt.work)!.waiting ?? '')))
    assert.deepEqual(lanes().slice(0, 2).map(step => [step.state, step.attempts[0]?.worker]), [['running', 'a/1'], ['running', 'b/1']])
    assert.equal(lanes()[2]!.attempts[0]?.worker, 'a/2', 'the idle Account takes the lane while c/1 stays busy')
    release()
    assert.equal((await finished(receipt.work)).status, 'succeeded')
    assert.equal(work.show(held)!.steps[0]!.state, 'running', 'the third provider never became free')
  })
  await t.test('after a restart a lane goes to a second provider that registers last', async () => {
    const investigates = ['research.investigate']
    const steps = () => registerWorker('steps/1', ['research.synthesis', 'citations.note', 'citations.quote', 'citations.gate'])
    await ctx.fiber.dispose()
    await start(6, [], false, undefined, 'a/1', investigates)
    behave.worker = async request => ({ status: 'succeeded', text: `Text of ${request.step}` })
    work.registerWorker({ ref: 'b/holder', login: 'b', runtime: 'fake', capabilities: ['develop.implement'], run: request => new Promise(resolve => request.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true })) })
    const held = (await submit()).work
    await until(() => work.show(held)!.steps[0]!.state === 'running')
    registerWorker('a/2', investigates)
    const second = () => work.registerWorker({ ref: 'b/1', login: 'b', runtime: 'fake', capabilities: investigates, run: request => behave.worker(request, 'b/1') })
    second()
    steps()
    const { work: id } = await work.submit({ workflow: 'research', task: task('Restarted'), reports: 2 })
    const wrote = () => work.show(id)!.steps.filter(step => step.id.endsWith('.report')).flatMap(step => step.attempts.map(one => one.worker!.split('/')[0]))
    await until(() => work.show(id)!.steps.some(step => step.id.endsWith('.report') && step.state === 'succeeded'))
    assert.deepEqual(wrote(), ['a'], 'the other lane waits for the busy Account of b')
    await ctx.fiber.dispose()
    await start(6, [], false, undefined, 'a/1', investigates, false)
    registerWorker('a/2', investigates)
    await new Promise(done => setTimeout(done, 100))
    second()
    steps()
    work.rowsMounted()
    assert.equal((await finished(id)).status, 'succeeded')
    assert.deepEqual(wrote(), ['a', 'b'])
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!) })
    registerWorker('b/holder')
    await finished(held)
  })
})

test('the number of reports is refused below the pool\'s minimum, when it is not a whole number, and for a Workflow without a pool', async t => {
  for (const ref of ['a/1', 'b/1']) t.after(registerWorker(ref, ['research.investigate', 'research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']))
  const count = work.counts().total
  const task = { title: 'Question', goal: 'Sources', decides: 'A course', evidence: 'Pages' }
  for (const reports of [1, 0, -2, 2.5, '3', 101] as number[]) await assert.rejects(work.submit({ workflow: 'research', task, reports }), refused(/^reports: expected a whole number from 2 to 100/))
  await assert.rejects(work.submit({ workflow: 'brainstorm', task: { title: 'Idea', goal: 'One' }, reports: 3 }), refused(/^reports: the Workflow brainstorm has no pool/))
  assert.equal(work.counts().total, count)
  const [three, two] = [await work.submit({ workflow: 'research', task, reports: 3 }), await work.submit({ workflow: 'research', task, reports: 2 })]
  assert.notEqual(three.work, two.work, 'another number is another request')
  await Promise.all([finished(three.work), finished(two.work)])
})

test('a stored research version 7 is read, and one stopped halfway is resumed by the providers in its step names', { timeout: 300_000 }, async t => {
  const workflow = JSON.parse(readFileSync(new URL('./fixtures/research-v7.json', import.meta.url), 'utf8'))
  const artifacts = ctx.get('artifacts')!
  const put = async (kind: string, text: string) => (await artifacts.putText({ kind, text, work: 'w-v7' })).id
  const task = await put('task', JSON.stringify({ title: 'Question', goal: 'Sources', decides: 'A course', evidence: 'Pages' }))
  const at = '2026-01-01T00:00:00.000Z'
  const done = async (step: string, worker: string) => [
    { type: 'dispatched', at, step, attempt: `w-v7.${step}.1`, worker },
    { type: 'observed', at, step, attempt: `w-v7.${step}.1`, status: 'succeeded', output: await put('worker-output', `Text of ${step}`) },
  ]
  const half = [{ type: 'admitted', at, key: 'v7', request: 'v7', task, workflow }, ...await done('pages-a.report', 'pages-a/1'), ...await done('pages-a.citations', 'steps/1')]
  const whole = [...half]
  for (const [step, worker] of [['pages-b.report', 'pages-b/1'], ['pages-b.citations', 'steps/1'], ['pages-c.report', 'pages-c/1'], ['pages-c.citations', 'steps/1'], ['synthesis', 'steps/1'], ['quotations', 'steps/1'], ['citations', 'steps/1']] as const) whole.push(...await done(step, worker))
  const table = ctx.storageDomain.get('system_work')!.table('work')
  await table.put('w-v7-whole', { id: 'w-v7-whole', events: [...whole, { type: 'terminal', at, status: 'succeeded' }] } as never)
  await table.put('w-v7', { id: 'w-v7', events: half } as never)
  await ctx.fiber.dispose()
  await start(3)
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  behave.worker = async (request, ref) => ref === 'pages-c/1' ? { status: 'failed', reason: 'out of quota', unavailable: 'quota' } : { status: 'succeeded', text: `Text of ${request.step}` }
  for (const ref of ['pages-d/1', 'pages-a/2', 'pages-b/1', 'pages-c/1']) registerWorker(ref, ['research.investigate'])
  registerWorker('steps/1', ['research.synthesis', 'citations.note', 'citations.quote'])
  registerWorker('gate/1', ['citations.gate'])
  const read = work.show('w-v7-whole')!
  assert.deepEqual([read.status, read.workflow.version, (await ctx.get('artifacts')!.readText(read.result!))?.text], ['succeeded', 7, 'Text of citations'])
  const resumed = await finished('w-v7')
  assert.equal(resumed.status, 'succeeded', resumed.reason)
  assert.match(resumed.reason!, /the pool reports went on without pages-c/)
  assert.deepEqual(resumed.steps.filter(step => step.id.endsWith('.report')).map(step => step.attempts.map(one => one.worker)), [['pages-a/1'], ['pages-b/1'], ['pages-c/1']])
  assert.deepEqual(seen.worker.find(request => request.step === 'synthesis')!.inputs?.map(one => one.step), ['pages-a.citations', 'pages-b.citations'])
  assert.deepEqual(resumed.steps.at(-1)!.attempts.map(one => one.worker), ['gate/1'], 'its last step is the gate it pinned')
})

test('research asks by default one report for each provider at once, each from another provider, before synthesizing checked texts', async t => {
  await ctx.fiber.dispose()
  await start(3)
  const capabilities = ['research.investigate', 'research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']
  const dispatched: [string, string[]][] = []
  const removers = capabilities.flatMap(capability => (capability === 'research.investigate' ? ['pages-c/1', 'pages-a/1', 'pages-a/2', 'pages-b/1'] : [`${capability}/1`]).map(ref => work.registerWorker({
    ref, runtime: 'fake', capabilities: [capability], run: request => {
      dispatched.push([request.step, [capability]])
      seen.worker.push(request)
      return behave.worker(request, ref)
    },
  })))
  t.after(() => removers.forEach(remove => remove()))
  let running = 0
  let most = 0
  const { promise: together, resolve: allRun } = Promise.withResolvers<void>()
  behave.worker = async request => {
    if (!request.step.endsWith('.report')) return { status: 'succeeded', text: `Text of ${request.step}` }
    most = Math.max(most, ++running)
    // No report ends before the third runs, so reports that do not run at once leave the Work unfinished.
    if (running === 3) allRun()
    await together
    running--
    return { status: 'succeeded', text: `Text of ${request.step}` }
  }
  const question = { title: 'Question', goal: 'Outside sources', decides: 'Choose a course', evidence: 'Opened pages' }
  const receipt = await work.submit({ workflow: 'research', task: question })
  const done = await finished(receipt.work)
  assert.equal(done.status, 'succeeded', done.reason)
  assert.equal(done.workflow.version, 11)
  assert.equal(most, 3, 'the three reports run at once')
  const lanes = ['reports-1', 'reports-2', 'reports-3']
  assert.deepEqual(new Set(dispatched.slice(0, 3).map(([step]) => step)), new Set(lanes.map(lane => `${lane}.report`)))
  assert.deepEqual(dispatched.slice(-3), [['synthesis', ['research.synthesis']], ['quotations', ['citations.quote']], ['citations', ['citations.note']]])
  const writers = lanes.map(lane => done.steps.find(step => step.id === `${lane}.report`)!.attempts[0]!.worker!)
  assert.deepEqual(writers.map(ref => ref.split('/')[0]).sort(), ['pages-a', 'pages-b', 'pages-c'])
  assert.deepEqual(seen.worker.find(request => request.step === 'synthesis')!.inputs?.map(({ step, text }) => ({ step, text })), lanes.map((lane, index) => ({ step: `${writers[index]}.citations`, text: `Text of ${lane}.citations` })))
  assert.deepEqual(seen.worker.find(request => request.step === 'quotations')!.inputs?.map(({ step }) => step), ['synthesis', ...writers.map(ref => `${ref}.citations`)])
  assert.deepEqual(seen.worker.find(request => request.step === 'citations')!.inputs?.map(({ step, text }) => ({ step, text })), [{ step: 'quotations', text: 'Text of quotations' }, ...lanes.map((lane, index) => ({ step: `${writers[index]}.citations`, text: `Text of ${lane}.citations` }))])

  // A lane that fails, or has no Worker left, drops out of the pool: the pool goes on while two reports can still come.
  behave.worker = async (request, ref) => {
    if (ref === 'pages-b/1') return { status: 'failed', reason: 'no page opened' }
    if (ref === 'pages-c/1' || ref === 'pages-a/2') return { status: 'failed', reason: 'out of quota', unavailable: 'quota' }
    await new Promise(resolve => setTimeout(resolve, request.step.endsWith('.report') ? 200 : 0))
    return { status: 'succeeded', text: `Text of ${request.step}` }
  }
  seen.worker.length = 0
  const failed = await finished((await work.submit({ workflow: 'research', task: { ...question, title: 'Another question' } })).work)
  assert.equal(failed.status, 'failed', 'one report is fewer than the pool needs')
  // Which lane has no Worker left decides whether the citations step of the one that wrote its report still ran.
  const whole = lanes.filter(lane => failed.steps.filter(step => step.id.startsWith(`${lane}.`)).every(step => step.state === 'succeeded')).length
  assert.match(failed.reason!, new RegExp(`^step reports-\\d\\.report failed: .+; the pool reports needs 2 reports and has ${whole}$`))
  assert.deepEqual(failed.steps.filter(step => step.id.endsWith('.report')).map(step => step.state).sort(), ['failed', 'failed', 'succeeded'], 'the Work ends once the reports still running have ended')
  const left = failed.steps.find(step => step.id.endsWith('.report') && step.reason)!
  assert.match(left.reason!, /no Worker is left for research\.investigate: pages-c\/1 \((?:out of quota|over the 80% ceiling(?: until [^)]+)?)\), pages-a\/1 \(asked by reports-\d\.report\), pages-a\/2 \([^)]+\), pages-b\/1 \(asked by reports-\d\.report\)/)
  assert.equal(seen.worker.filter(request => request.step === 'synthesis').length, 0)

  // attest checks a report written elsewhere: one Worker that opens pages ties its claims to passages, and the gate checks them.
  await assert.rejects(work.submit({ workflow: 'attest', task: { title: 'No report' } }), refused(/report: missing/))
  dispatched.length = 0
  seen.worker.length = 0
  behave.worker = async request => ({ status: 'succeeded', text: `Text of ${request.step}` })
  const given = 'A report from elsewhere.\n\nIts claim rests on https://example.org/page.'
  const attested = await finished((await work.submit({ workflow: 'attest', task: { title: 'Check a given report', report: given } })).work)
  assert.equal(attested.status, 'succeeded', attested.reason)
  assert.deepEqual(dispatched, [['attest', ['research.investigate']], ['citations', ['citations.gate']]])
  assert.ok(seen.worker[0]!.instructions.includes(`report:\n${given}\n`), 'the Worker reads the given report')
  assert.deepEqual(seen.worker[1]!.inputs?.map(({ step, text }) => ({ step, text })), [{ step: 'attest', text: 'Text of attest' }])
})

test('a research keeps its report when a page no longer holds a passage at the last look, where an attest fails', async t => {
  await ctx.fiber.dispose()
  await start(3)
  let page = 'Prices fell in May. Sales rose in June.'
  const server = createServer((_request, response) => { response.setHeader('content-type', 'text/plain'); response.end(page) })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = `http://page.test:${(server.address() as AddressInfo).port}/`
  const quote = (words: string) => `> ${words}\n\nSource: ${address}`
  const removers = citationWorkers(async () => '127.0.0.1').map(worker => work.registerWorker(worker))
  for (const ref of ['a/1', 'b/1']) removers.push(registerWorker(ref, ['research.investigate', 'research.synthesis']))
  t.after(() => removers.forEach(remove => remove()))
  behave.worker = async request => {
    if (request.step !== 'synthesis') return { status: 'succeeded', text: `${quote('Prices fell in May.')}\n\n${quote('Sales rose in June.')}` }
    page = 'Prices fell in May. Another offer.'
    const lane = request.inputs![0]!.step.replace('citations', 'report')
    return { status: 'succeeded', text: `Prices fell.\n> [${lane}:1]\n\nSales rose.\n> [${lane}:2]\n\nCosts doubled.\n${quote('Costs doubled in July.')}\n\nThe end.` }
  }
  const done = await finished((await work.submit({ workflow: 'research', task: { title: 'Prices', goal: 'Prices', decides: 'A course', evidence: 'Pages' } })).work)
  assert.equal(done.status, 'succeeded', done.reason)
  const text = (await ctx.get('artifacts')!.readText(done.result!))!.text
  const report = `Prices fell.\n\n${quote('Prices fell in May.')}\n\nSales rose.\n\n${quote('Sales rose in June.')}\n\nLeft out: a statement, as it rests on a quotation no citation check found.\n\nThe end.`
  assert.equal(text.slice(0, text.indexOf('\n\n---\n')), report)
  assert.ok(text.includes(`- not found: [quotations:2] "Sales rose in June." at ${address}\nThe passages not found or not opened here were found by an earlier citation check of this Work.\n`), text)

  const attested = await finished((await work.submit({ workflow: 'attest', task: { title: 'Prices', report: 'Sales rose.' } })).work)
  assert.equal(attested.status, 'failed')
  assert.match(attested.reason!, /First not found: \[attest:2\] "Sales rose in June\."/)
})

test('investigate requires an approved repository and decision evidence, while other text Workflows refuse repository inputs', async t => {
  const remove = registerWorker('checkout/1', ['investigate.report'])
  t.after(remove)
  const task = { title: 'Question', goal: 'Read files', decides: 'Choose a course', evidence: 'A passage' }
  const ask = (extra: Record<string, unknown> = {}, fields: Record<string, unknown> = {}) => work.submit({ workflow: 'investigate', task: Object.fromEntries(Object.entries({ ...task, ...fields }).filter(([, value]) => value !== undefined)), ...extra } as any)
  await t.test('a repository is required', () => assert.rejects(ask(), refused(/reads a repository.*repository.*required/)))
  await t.test('a ref must name a commit', () => assert.rejects(ask({ repository: repo, ref: 'no-such-ref' }), refused(/ref no-such-ref names no commit/)))
  await t.test('the repository must be approved', () => assert.rejects(ask({ repository: unapproved }), refused(/is not a workspace of this Host/)))
  for (const field of ['decides', 'evidence']) await t.test(`${field} is required`, () => assert.rejects(ask({ repository: repo }, { [field]: undefined }), refused(new RegExp(`${field}: missing`))))
  for (const workflow of ['research', 'brainstorm', 'review', 'sort'] as const) for (const extra of [{ repository: repo }, { ref: 'HEAD' }]) {
    await t.test(`${workflow} refuses ${Object.keys(extra)[0]}`, () => assert.rejects(work.submit({ workflow, task: workflow === 'review' ? { title: 'Review', reviews: 'w-none' } : workflow === 'research' ? task : workflow === 'sort' ? { title: task.title, goal: task.goal, known: 'None.', results: 'Export CSV.' } : { title: task.title, goal: task.goal }, ...extra }), refused(workflow === 'review' ? /reviews: .*repository and ref cannot be given/ : /changes no repository/)))
  }
  await t.test('a repository already identifies the Project', () => assert.rejects(ask({ repository: repo, project: 'named' }), refused(/project cannot be given together with repository/)))
  await t.test('the default ref and a replay pin HEAD without publication', async () => {
    behave.worker = async () => ({ status: 'succeeded', text: 'Repository findings' })
    const receipt = await ask({ repository: repo, replay: 'repository-question' })
    const done = await finished(receipt.work)
    assert.equal(done.status, 'succeeded', done.reason)
    assert.equal(done.source!.commit, await head())
    assert.equal(done.replay, 'repository-question')
    assert.equal(done.publication, undefined)
    assert.equal(done.base, undefined)
    assert.equal(seen.worker.at(-1)!.base!.commit, await head())
  })
})

test('work.list gives the newest 50 Works and what to pass for the next ones, and following it gives each Work once though one is admitted in between', async () => {
  await ctx.fiber.dispose()
  await start()
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  const task = await ctx.artifacts.putText({ kind: 'task', text: canonicalJson({ title: 'Listed', goal: 'List it.' }) })
  const workflow = { id: 'brainstorm', version: 1, task: { title: { kind: 'line', required: true }, goal: { kind: 'text', required: true } }, steps: [{ id: 'idea', kind: 'worker', capability: 'brainstorm.idea', produces: 'text' }] }
  const long = await ctx.artifacts.putText({ kind: 'task', text: canonicalJson({ title: 't'.repeat(100_000), goal: 'List it.' }) })
  const damaged = await ctx.artifacts.putText({ kind: 'task', text: '{' })
  // Sixty Works, many admitted at one time; the Task of the first is not in the store, and that of another cannot be parsed.
  const tasks: Record<number, string> = { 0: `sha256:${'0'.repeat(64)}`, 2: long.id, 3: damaged.id }
  for (let n = 0; n < 60; n++) {
    const at = `2001-01-01T00:00:0${n % 3}.000Z`
    const id = `listed-${n}`
    await ledger.put(id, { id, events: [{ type: 'admitted', at, key: id, request: id, task: tasks[n] ?? task.id, workflow }, { type: 'terminal', at, status: 'failed', reason: 'Stopped.' }] })
  }
  const held = work.counts().total
  const first = await listPage()
  assert.equal(first.works.length, 50)
  const between = (await submit()).work
  const rows = [...first.works]
  for (let after = first.next; after !== undefined;) {
    const page = await listPage({ after, limit: 7 })
    assert.ok(page.works.length <= 7)
    rows.push(...page.works)
    after = page.next
  }
  const ids = rows.map(row => row.id)
  assert.deepEqual([ids.length, new Set(ids).size, ids.includes(between)], [held, held, false])
  assert.deepEqual(rows.map(row => row.admittedAt), rows.map(row => row.admittedAt).toSorted().reverse(), 'newest first')
  assert.equal(rows.find(row => row.id === 'listed-1')?.title, 'Listed')
  assert.equal(rows.find(row => row.id === 'listed-0')?.title, undefined, 'a Task that cannot be read leaves its row without a title')
  assert.equal(rows.find(row => row.id === 'listed-3')?.title, undefined, 'a Task that cannot be parsed leaves its row without a title')
  assert.equal(rows.find(row => row.id === 'listed-2')?.title, 't'.repeat(200), 'a long title is cut')
  // The two edges of the last page: one Work is left after a page, and a page ends on the last Work.
  assert.equal((await listPage({ after: ids.at(-3)!, limit: 1 })).next, ids.at(-2))
  assert.deepEqual(await listPage({ after: ids.at(-2)!, limit: 1 }), { works: rows.slice(-1) })
  await assert.rejects(listPage({ after: 'w-none' }), (error: unknown) => error instanceof ApiError && error.code === 'not_found')
  await finished(between)
})
