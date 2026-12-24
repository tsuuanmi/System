/** What the Work Controller does with a Work, from its admission to its end, on the Host of `support/controller.ts`. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { Session } from 'node:inspector/promises'
import { pathToFileURL } from 'node:url'
import { join, resolve as resolvePath } from 'node:path'
import { test, type TestContext } from 'node:test'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { ApiError, workView, type Input, type WorkView } from '@system/api'
import { addWorktree, captureTree, git, removeWorktree, resolve } from '@system/git'
import { fold } from '../src/record.ts'
import { workIdOf } from '../src/index.ts'
import { status } from '../../host/src/status.ts'
import type { WorkerRequest, WorkerResult, Worker } from '../src/index.ts'
import { profile, scratch, home, repo, stranger, unapproved, thirdRepo, CHECK, ctx, work, seen, unregister, behave, change, passing, start, registerWorker, registerCheck, use, forget, wakeLane, failWrites, eventsOf, taskObject, next, report, submit, listPage, every, finished, refused, read, branch, head, until } from './support/controller.ts'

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
  assert.deepEqual(view.workflow, { id: 'development', version: 8 })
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

  assert.deepEqual(seen.worker.map(({ work: id, attempt, step, instructions, base: from, check }) => ({ id, attempt, step, instructions, from, check })), [
    { id: view.id, attempt: `${view.id}.implement.1`, step: 'implement', instructions: 'title:\nTest Task\n\ngoal:\nAdd added.txt with a test.\n\nconstraints:\n- First constraint.\n- Second constraint.\n\nacceptance:\n- add-file: Add the file.\n', from: receipt.base, check: CHECK },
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

test('workspace names and incomplete pull request destinations are refused when the row starts', async () => {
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
  await assert.rejects(submit({ repository: unapproved }), refused(/is not a workspace of this Host/))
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

  behave.worker = async () => ({ status: 'succeeded' })
  assert.match((await finished((await submit()).work)).reason ?? '', /reported success and returned no change/)

  behave.worker = async () => {
    throw new Error('the adapter broke')
  }
  assert.equal((await finished((await submit()).work)).reason, 'step implement failed: the Worker could not be run: the adapter broke')

  assert.equal(seen.check.length, 0, 'the Check ran for none of them')
  for (const view of [failed, unchanged, stacked, invented]) assert.equal(await branch(view.id), undefined)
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
      use(await boot('work-test', profile, [{ id: 'work', config: { slots: 40, workspaces: [{ path: repo, check: CHECK }] } }]))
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
  let remove = [port('kept/1', 'kept'), port('moved/1', 'old-login'), port('full/1', 'full'), port('tired/1', 'tired'), port('able/1', 'able')]
  try {
    quotas.set('kept', async () => ({ unavailable: 'signed-out' }))
    quotas.set('old-login', async () => ({ unavailable: 'signed-out' }))
    quotas.set('full', async () => ({ unavailable: 'quota' }))
    const succeed = behave.worker
    behave.worker = (request, ref) => ref === 'tired/1' ? Promise.resolve({ status: 'failed', unavailable: 'overloaded' }) : succeed(request, ref)
    assert.equal((await finished((await submit()).work)).status, 'succeeded')
    const marked = { 'kept/1': 'signed-out', 'full/1': 'over', 'tired/1': 'resting', 'able/1': 'blind' }
    assert.deepEqual(states(), { ...marked, 'moved/1': 'signed-out' })

    // The step becomes ready in the gap: every Worker is out and none is in yet.
    let ready = ''
    await work.replaceWorkers(async () => {
      for (const one of remove) one()
      ready = (await submit()).work
      await new Promise(done => setTimeout(done, 50))
      assert.deepEqual([work.show(ready)?.status, work.show(ready)?.waiting], ['running', 'the Workers: an edit of their settings is being applied'])
      remove = [port('kept/1', 'kept'), port('moved/1', 'new-login'), port('full/1', 'full'), port('tired/1', 'tired'), port('able/1', 'able')]
    })
    assert.deepEqual(states(), { ...marked, 'moved/1': 'blind' })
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
    for (const one of remove) one()
    unregister.worker = registerWorker()
  }
})

test('stopping the Host records cancellation without finishing, also when what it runs is killed by the same stop, and the same Work goes on', { timeout: 300_000 }, async (t) => {
  await ctx.fiber.dispose()
  await start(2)
  const done = await finished((await submit({ task: taskObject('Finished before the restart.') })).work)
  forget()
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
  forget()
  behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!, 'after-restart.txt') })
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
  let answer: Awaited<ReturnType<NonNullable<Worker['quota']>>> = { quota: reading(5) }
  // Under a name of its own: earlier tests recorded Attempts of the others later than this clock.
  const askable = () => work.registerWorker({
    ref: 'probed/1',
    runtime: 'fake',
    login: 'three',
    concurrency: 2,
    capabilities: ['develop.implement'],
    run: async (request) => { await hold; return { ...(await succeed(request, 'probed/1')), report } },
    quota: async () => (asked++, answer),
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
  const signedOut = async () => {
    const host = { home, root: home, readiness: { ready: true, rows: [] }, sandbox: {}, settings: { pendingRestart: [] }, schedules: [], work }
    return [work.workers().find((one) => one.ref === 'probed/1')!.state, (await status(host, 24)).operator.signedOut.items.map(({ account, since }) => [account, since])]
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
  for (const gone of others) gone()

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

  for (const [unavailable, state] of [['overloaded', 'resting'], ['quota', 'over'], ['signed-out', 'signed-out']] as const) {
    const ref = `${unavailable}/1`
    const remove = add(ref)
    for (const rest of [10, 20, 40, 80, 160, 160]) {
      assert.deepEqual(await step(ref, { unavailable }), [true, state, rest])
      minutes(rest - 1)
      if (rest === 20) assert.deepEqual(await step(ref), [false, state, 1], 'no step before the rest has ended')
      minutes(1)
    }
    // What says nothing of the Account changes nothing; a success starts the rule again.
    assert.deepEqual(await step(ref, { unavailable: 'too-long' }), [true, 'blind'])
    assert.deepEqual(await step(ref, {}), [true, 'blind'])
    assert.deepEqual(await step(ref, { unavailable }), [true, state, 160])
    minutes(160)
    assert.deepEqual(await step(ref), [true, 'blind'])
    assert.deepEqual(await step(ref, { unavailable }), [true, state, 10])
    remove()
  }

  // The reasons count together, and an end the service named is kept as it is, shorter or longer than the rest would be.
  let remove = add('named/1')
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

test('a prose step fails on missing, blank or oversized text, and an unavailable Worker hands it to another', async (t) => {
  const remove = registerWorker('prose/1', ['brainstorm.idea', 'brainstorm.synthesis'])
  t.after(remove)
  for (const [text, reason] of [[undefined, /without writing anything/], [' \n\t', /without writing anything/], ['é'.repeat(128 * 1024 + 1), /256 KiB/]] as const) {
    behave.worker = async () => ({ status: 'succeeded', text })
    const view = await finished((await work.submit({ task: { title: 'Text', goal: `Invalid text ${next()}` }, workflow: 'brainstorm' })).work)
    assert.equal(view.status, 'failed')
    assert.match(view.reason ?? '', reason)
    assert.equal(view.steps[0]!.attempts[0]!.output, undefined)
    assert.equal(view.result, undefined)
  }
  behave.worker = async () => ({ status: 'succeeded', text: 'é'.repeat(128 * 1024) })
  const boundary = await finished((await work.submit({ task: { title: 'Text', goal: 'Text at the byte limit.' }, workflow: 'brainstorm' })).work)
  assert.equal(boundary.status, 'succeeded', boundary.reason)
  assert.equal(Buffer.byteLength((await read(boundary.result))!, 'utf8'), 256 * 1024)
  const second = registerWorker('prose/2', ['brainstorm.idea', 'brainstorm.synthesis'])
  t.after(second)
  let first = true
  behave.worker = async () => first ? (first = false, { status: 'failed', unavailable: 'quota', reason: 'out of quota' }) : { status: 'succeeded', text: 'A proposal.' }
  const view = await finished((await work.submit({ task: { title: 'Text', goal: 'Try another Worker.' }, workflow: 'brainstorm' })).work)
  assert.equal(view.status, 'succeeded', view.reason)
  const attempts = view.steps[0]!.attempts
  assert.deepEqual(attempts.map((a) => [a.status, a.unavailable]), [['failed', 'quota'], ['succeeded', undefined]])
  assert.notEqual(attempts[0]!.worker, attempts[1]!.worker)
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
