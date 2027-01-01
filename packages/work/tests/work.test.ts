/**
 * The Work Controller, on the Host of [work-host.ts](support/work-host.ts). Publishing, review and repair have files of
 * their own beside this one.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { ApiError, operations, workView, type Input, type WorkView } from '@system/api'
import { canonicalJson, hashDomain } from '@system/artifacts'
import { addWorktree, captureTree, git, removeWorktree, resolve, type GitTree } from '@system/git'
import { citationWorkers } from '../../verification/src/index.ts'
import { repositoryPaths } from '../src/publish.ts'
import { fold, type WorkRecord } from '../src/record.ts'
import { workIdOf } from '../src/index.ts'
import { workflows } from '../src/workflows.ts'
import { status } from '../../host/src/status.ts'
import { listResearch } from '../../research/src/results.ts'
import type { WorkerRequest, WorkerResult, Worker } from '../src/index.ts'
import { soloFrom } from './support/solo.ts'
import {
  profile,
  scratch,
  home,
  repo,
  stranger,
  unapproved,
  thirdRepo,
  repository,
  CHECK,
  ctx,
  work,
  seen,
  unregister,
  behave,
  change,
  passing,
  start,
  registerWorker,
  registerCheck,
  wakeLane,
  failWrites,
  eventsOf,
  taskObject,
  report,
  nextSerial,
  submit,
  listPage,
  every,
  finished,
  refused,
  read,
  branch,
  head,
  until,
  soon,
  github,
  setGithub,
  publication,
  gitHost,
  faultyGit,
} from './support/work-host.ts'

/** A Host, the clock, the PATH and the event loop are one for a process: the slowest tests have each their own. */
const it = soloFrom(import.meta.filename, 3)

test('a Work runs its Worker, then the Check on the exact candidate, and only then puts the candidate on its own branch', async () => {
  const base = (await head())!
  let branchDuringCheck: string | undefined = 'not asked'
  behave.check = async (request) => {
    branchDuringCheck = await branch(request.work)
    return passing(request)
  }
  const receipt = await submit({ task: { ...taskObject('Add added.txt with a test.'), constraints: ['First constraint.', 'Second constraint.'] } })
  assert.deepEqual(
    { ...receipt, key: 'k', work: 'w' },
    { work: 'w', status: 'running', base: { repository: repo, commit: base, tree: receipt.base!.tree }, key: 'k', duplicate: false },
  )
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
  assert.deepEqual(view.workflow, { id: 'development', version: 16 })
  assert.deepEqual(view.base, receipt.base)
  assert.deepEqual(
    view.steps.map((step) => [step.id, step.kind, step.state, step.attempts.map((attempt) => [attempt.id, attempt.status, attempt.worker])]),
    [
      ['implement', 'worker', 'succeeded', [[`${view.id}.implement.1`, 'succeeded', 'fake/1']]],
      ['check', 'check', 'succeeded', [[`${view.id}.check.1`, 'succeeded', undefined]]],
    ],
  )
  assert.deepEqual(
    { ...view.check, stdout: 'x', stderr: 'x' },
    { verdict: 'pass', subject: candidate.commit, name: CHECK.name, run: CHECK.run, exitCode: 0, timedOut: false, durationMs: 5, stdout: 'x', stderr: 'x' },
  )
  assert.deepEqual(view.integration, { state: 'done', branch: `system/${view.id}` })
  assert.equal(await branch(view.id), candidate.commit, 'the branch holds the candidate')
  assert.equal(branchDuringCheck, undefined, 'the branch did not exist while the Check ran')
  assert.equal(await head(), base, "the repository's own checkout is where it was")
  assert.equal(view.acceptance, 'unverified', 'a passing Check is not a verified outcome')
  assert.equal(view.events, 7)

  assert.deepEqual(
    seen.worker.map(({ work: id, attempt, step, instructions, criteria, base: from, check }) => ({ id, attempt, step, instructions, criteria, from, check })),
    [
      {
        id: view.id,
        attempt: `${view.id}.implement.1`,
        step: 'implement',
        instructions:
          'title:\nTest Task\n\ngoal:\nAdd added.txt with a test.\n\nconstraints:\n- First constraint.\n- Second constraint.\n\nacceptance:\n- add-file: Add the file.\n',
        criteria: ['add-file'],
        from: receipt.base,
        check: CHECK,
      },
    ],
  )
  assert.match(
    seen.worker[0]!.stepInstructions ?? '',
    /^Before you change anything, read the skills of the repository whose description fits your Task.*, and follow them\. Where a skill says otherwise, everything else you were told wins\b.*\nWrite the test first.*\nIn the `evidence` of each criterion, name the test of each behaviour and what turned it red[^.]*why no test holds it\. What a skill asks the report to hold goes there too\. In `reason`, say in a few sentences what changed and what the reader should know\./,
    'what the Workflow says of the step reaches the Worker with the Task: its skills, its test, then what turned each test red and a short reason',
  )
  assert.deepEqual(
    seen.check.map(({ work: id, attempt, subject, check }) => ({ id, attempt, subject, check })),
    [{ id: view.id, attempt: `${view.id}.check.1`, subject: candidate, check: CHECK }],
  )

  assert.deepEqual(JSON.parse((await read(view.task))!), {
    ...taskObject('Add added.txt with a test.'),
    constraints: ['First constraint.', 'Second constraint.'],
  })
  const attempt = view.steps[0]!.attempts[0]!
  assert.equal(attempt.summary, 'done')
  assert.equal(await read(attempt.log), 'worker output\n')
  assert.equal(await read(attempt.prompt), `prompt for ${view.id}.implement.1\n`)
  assert.equal(await read(view.check?.stdout), 'ok\n')
  assert.deepEqual((await listPage()).works[0], {
    id: view.id,
    status: 'succeeded',
    title: 'Test Task',
    workflow: 'development',
    project: view.project,
    repository: repo,
    admittedAt: view.admittedAt,
  })
  assert.ok(view.project)
})

it('a skill that the commit an Attempt starts from has of its own is not given by the Host, wherever the repository keeps it', async () => {
  const dir = join(scratch, 'own')
  await git(stranger, ['worktree', 'add', '--quiet', '--detach', dir])
  /** Which texts of System the Worker of a commit with these files is told; a value that starts with `->` is a link. */
  const told = async (files: Record<string, string>) => {
    await git(dir, ['checkout', '--quiet', '--detach', 'main'])
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      if (text.startsWith('->')) symlinkSync(text.slice(2), join(dir, path))
      else writeFileSync(join(dir, path), text)
    }
    await git(dir, ['add', '--all'])
    await git(dir, ['commit', '--quiet', '--allow-empty', '-m', 'own'])
    seen.worker = []
    const view = await finished((await submit({ repository: stranger, ref: await git(dir, ['rev-parse', 'HEAD']).then((sha) => sha.trim()) })).work)
    assert.equal(view.status, 'succeeded', view.reason)
    return ['Common instructions', 'Test first', 'Verification before a claim'].filter((title) => seen.worker[0]!.stepInstructions!.includes(`\n# ${title}\n`))
  }
  const [common, test, verify] = ['Common instructions', 'Test first', 'Verification before a claim']
  const own = 'How this repository tests.\n'
  assert.deepEqual(await told({ '.agents/skills/tests/SKILL.md': own }), [common, test, verify], 'another name is another skill')
  assert.deepEqual(await told({ '.agents/skills/test/SKILL.md': own }), [common, verify])
  assert.deepEqual(await told({ '.claude/skills/test/SKILL.md': own }), [common, verify])
  assert.deepEqual(await told({ 'tools/test/SKILL.md': own, '.claude/skills/test': '->../../tools/test' }), [common, verify], 'through a link in the commit')
  assert.deepEqual(await told({ '.claude/skills/test': '->../../gone' }), [common, test, verify], 'a link to nothing is no skill')
  assert.deepEqual(await told({ '.agents/shared/AGENTS.md': own }), [common, test, verify], 'the common instructions are given whatever the commit has')
  behave.worker = async (request) =>
    request.kept === undefined
      ? { status: 'failed', timedOut: true, reason: 'the time limit', change: await change(request.base!, '.agents/skills/test/SKILL.md', own) }
      : { status: 'succeeded', change: await change(request.base!) }
  assert.deepEqual(await told({ '.agents/skills/test/notes.md': own }), [common, test, verify])
  assert.ok(
    seen.worker[1]!.kept && !seen.worker[1]!.stepInstructions!.includes('\n# Test first\n'),
    'an Attempt that goes on from a kept change starts from that commit',
  )
  await git(stranger, ['worktree', 'remove', '--force', dir])
})

test("a Project's Memory is pinned at admission, bounded, and given to every Attempt; no file is no Memory", async () => {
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
  writeFileSync(file, '  \n\t\n')
  assert.equal((await asked('Blank file.')).view.memory, undefined, 'a file of spaces alone is no Memory')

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

test('workspace names, incomplete pull request destinations, a missing Check, patterns that lead out of a folder, a folder for results that is not absolute or is in the Host home, and a limit of the Check longer than a timer lasts are refused when the row starts', async () => {
  const other = join(scratch, 'elsewhere', 'repo')
  const written: string[] = []
  const write = process.stderr.write
  const own = { path: repo, check: CHECK }
  symlinkSync(home, join(scratch, 'to-home'))
  for (const [workspaces, reason] of [
    [[own, { path: other, check: CHECK }], new RegExp(other)],
    [[{ ...own, name: '../outside' }], /Project name/],
    [[{ ...own, pullRequest: { remote: 'origin' } }], /pullRequest/],
    // One second more than the timer of a Check lasts.
    [[{ ...own, check: { ...CHECK, timeoutSeconds: 2_147_464 } }], /timeoutSeconds/],
    [[{ path: repo }], /check: required, but for a folder with files[^]*workspaces\[0\]\.check/],
    [[{ path: repo, files: [] }], /workspaces\[0\]\.files/],
    [[{ path: repo, files: [''] }], /workspaces\[0\]\.files\[0\]/],
    [[{ path: repo, files: ['*.md'], pullRequest: { remote: 'origin', base: 'dev' } }], /workspaces\[0\]\.pullRequest/],
    ...['../*.md', 'a/../../b.md', '/etc/*.md', ':(glob)../*.md', ':!../x', ':/../x', '..'].map((pattern) => [
      [{ path: repo, files: ['*.md', pattern] }],
      /files: a pattern stays in the folder[^]*workspaces\[0\]\.files\[1\]/,
    ]),
    ...['', 'answers', './answers', '~/answers'].map((results) => [[{ ...own, results }], /results: an absolute path[^]*workspaces\[0\]\.results/]),
    // The Host home itself, a directory in it that is not there, one by way of `..` and one by way of a link.
    ...[home, join(home, 'answers'), `${scratch}/x/../home/answers`, join(scratch, 'to-home', 'answers')].map((results) => [
      [{ ...own, results }],
      /results: a folder outside the Host home[^]*workspaces\[0\]\.results/,
    ]),
  ] as [unknown[], RegExp][]) {
    // A row that fails to start is logged and provides nothing.
    written.length = 0
    process.stderr.write = ((chunk: string | Uint8Array) => (written.push(String(chunk)), true)) as typeof process.stderr.write
    const second = await boot('work-test', profile, [{ id: 'work', config: { workspaces } }]).finally(() => void (process.stderr.write = write))
    await second.fiber.dispose()
    assert.equal(second.get('work'), undefined)
    assert.match(written.join(''), reason)
  }
})

test('a failing Check fails its step and keeps its stderr, and one that ran out of time has not passed: no branch is made', async () => {
  behave.check = async (request) => passing(request, { exitCode: 1, stdout: '', stderr: 'not ok 1 - adds\n' })
  const view = await finished((await submit()).work)
  assert.equal(await read(view.check?.stderr), 'not ok 1 - adds\n')
  assert.deepEqual(
    view.steps.map((step) => step.state),
    ['succeeded', 'failed'],
  )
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
  assert.equal(
    'submittedFrom' in work.facts().works.find(({ view }) => view.id === first.work)!.events[0]!,
    false,
    'an earlier release, which refuses a field it does not know, reads the record',
  )

  const [one, two] = await Promise.all([submit({ task: taskObject('Raced.'), key: 'race' }), submit({ task: taskObject('Raced.'), key: 'race' })])
  assert.equal(one.work, two.work)
  assert.deepEqual([one.duplicate, two.duplicate].sort(), [false, true])
  await assert.rejects(
    submit({ task: taskObject('Something else.'), key: 'race' }),
    refused(/the key race already admitted Work w-[0-9a-f]+ for a different request/),
  )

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
  // A name that is no Workflow is refused, by the contract that a client and the Host hold a call to, with those there are.
  const unknown = operations['work.submit'].params.safeParse({ workflow: 'attest', task: {} })
  assert.deepEqual(
    /expected one of (.*)/
      .exec(unknown.error!.issues[0]!.message)![1]!
      .match(/[a-z-]+/g)!
      .sort(),
    Object.keys(workflows).sort(),
  )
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

test('a Work whose Worker fails, changes nothing, or returns something that is not one commit on the base fails before any Check', async (t) => {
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
  assert.equal(
    Buffer.byteLength(long) - Buffer.byteLength(marker[0]) + Number(marker[1]),
    Buffer.byteLength(stream),
    'the marker counts exactly what was left out',
  )

  // Letters of three bytes, so that neither end of what is kept falls between two letters by itself.
  behave.worker = async () => ({ status: 'failed', reason: 'the stream ended', log: 'ệ'.repeat(100_000) })
  const wide = (await read((await finished((await submit()).work)).steps[0]!.attempts[0]!.log))!
  const [start, end] = wide.split(/\n\[\d+ bytes of the log left out\]\n/) as [string, string]
  assert.match(start, /^ệ+$/, 'the kept start ends on a whole letter')
  assert.match(end, /^ệ+$/, 'the kept end starts on a whole letter')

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

  behave.worker = async (request) => ({ status: 'succeeded', change: { ...(await change(request.base!)), tree: request.base!.tree } })
  const otherTree = await finished((await submit()).work)
  assert.match(otherTree.reason ?? '', /with tree \w+ is not in the repository/)

  behave.worker = async (request) => ({ status: 'succeeded', change: { ...(await change(request.base!)), repository: stranger } })
  const elsewhere = await finished((await submit()).work)
  assert.equal(elsewhere.reason, `step implement failed: the Worker returned a change that is not usable: it is in ${stranger}`)

  behave.worker = async () => ({ status: 'succeeded' })
  assert.match((await finished((await submit()).work)).reason ?? '', /reported success and returned no change/)

  behave.worker = async () => {
    throw new Error('the adapter broke')
  }
  assert.equal((await finished((await submit()).work)).reason, 'step implement failed: the Worker could not be run: the adapter broke')

  // Git fails once as the Host looks at a finished change: what the Worker gave stays in the record.
  const faulty = faultyGit(t, repo, '^{tree}')
  let given!: GitTree
  behave.worker = async (request) => {
    given = await change(request.base!)
    faulty.failOnce()
    return { status: 'succeeded', change: given, report, log: 'its output\n', usage: { outputTokens: 7 } }
  }
  const unread = await finished((await submit()).work)
  const [kept] = unread.steps[0]!.attempts
  assert.match(unread.reason!, /^step implement failed: the change of the Worker could not be checked: git rev-parse.*the fault of this test/)
  assert.deepEqual(
    [kept!.status, kept!.change, kept!.report, kept!.usage, await read(kept!.log)],
    ['failed', given, report, { outputTokens: 7 }, 'its output\n'],
  )
  assert.equal(unread.candidate, undefined)

  assert.equal(seen.check.length, 0, 'the Check ran for none of them')
  for (const view of [failed, unchanged, stacked, invented, merged, otherTree, elsewhere, unread]) assert.equal(await branch(view.id), undefined)
})

test('a Check that could not be run, or that ran on another commit, gives no Verdict and no branch, and one whose runner is gone waits for one', async () => {
  const worker = behave.worker
  const gate = Promise.withResolvers<void>()
  behave.worker = async (request, ref) => {
    await gate.promise
    return worker(request, ref)
  }
  const { work: waits } = await submit()
  await until(() => seen.worker.some((request) => request.work === waits))
  unregister.check()
  try {
    gate.resolve()
    await until(() => work.show(waits)!.status !== 'running' || work.show(waits)!.waiting === 'the Check runner: none is ready')
    assert.deepEqual([work.show(waits)!.status, work.show(waits)!.waiting], ['running', 'the Check runner: none is ready'], work.show(waits)!.reason)
  } finally {
    unregister.check = registerCheck()
  }
  const ran = await finished(waits)
  assert.equal(ran.status, 'succeeded', ran.reason)
  behave.worker = worker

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
  const reason = (name: string) =>
    `the branch ${name} already exists at ${at}, and the record of this Host does not say how it was made, as after a backup is restored: read the result on that branch, or send the Task again under another key`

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
  const late = await finished(
    (await submit({ key: 'branch-there/late', task: { ...taskObject('Its branch appears during the Check.'), branch: 'fix/there' } })).work,
  )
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

it('Works whose repository is away for a moment at a start wait for it, say why and hold no Slot', { timeout: 300_000 }, async (t) => {
  const away = `${stranger}-away`
  t.after(async () => {
    if (existsSync(away)) renameSync(away, stranger)
  })
  // Admitted and not yet started, as the Works that wait for a Slot are when a Host stops.
  work.holdMoves()
  const ids: string[] = []
  for (let count = 0; count < 3; count++) ids.push((await submit({ repository: stranger })).work)
  await ctx.fiber.dispose()
  renameSync(stranger, away)
  await start()
  await until(() => ids.every((id) => work.show(id)!.status !== 'running' || /worker move/.test(work.show(id)!.waiting ?? '')))
  for (const id of ids) assert.match(work.show(id)!.waiting ?? work.show(id)!.reason!, /^the worker move to be made again: git rev-parse in .*cannot change to/)
  const other = await finished((await submit()).work)
  assert.equal(other.status, 'succeeded', 'a Work of another repository takes the only Slot and Account')
  renameSync(away, stranger)
  for (const id of ids) {
    const view = await finished(id)
    assert.equal(view.status, 'succeeded', view.reason)
  }
  assert.deepEqual(
    ids.map((id) => work.show(id)!.steps[0]!.attempts.length),
    [1, 1, 1],
  )
})

it('a Work whose branch cannot be written waits for up to 60 minutes and then makes it, and a branch in the way of its name ends it at once', {
  timeout: 300_000,
}, async (t) => {
  const refs = join(stranger, '.git/refs/heads/system')
  mkdirSync(refs, { recursive: true })
  t.after(() => chmodSync(refs, 0o755))
  behave.check = async (request) => {
    if (request.subject.repository === stranger) chmodSync(refs, 0o500)
    return passing(request)
  }
  const waits = async () => {
    const { work: id } = await submit({ repository: stranger })
    await until(() => work.show(id)!.status !== 'running' || /integrate move/.test(work.show(id)!.waiting ?? ''))
    assert.match(work.show(id)!.waiting ?? work.show(id)!.reason!, /^the integrate move to be made again: git update-ref in .*Permission denied/s)
    return id
  }

  const id = await waits()
  assert.equal((await finished((await submit()).work)).status, 'succeeded', 'the Check place is free for another repository')
  chmodSync(refs, 0o755)
  const made = await finished(id)
  assert.equal(made.status, 'succeeded', made.reason)
  assert.equal(await resolve(stranger, `refs/heads/system/${id}`), made.candidate!.commit)
  assert.deepEqual([seen.worker.filter((one) => one.work === id).length, seen.check.filter((one) => one.work === id).length], [1, 1])

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const late = await waits()
  t.mock.timers.tick(59 * 60_000)
  wakeLane()
  await new Promise((done) => setTimeout(done, 1_500))
  assert.equal(work.show(late)!.status, 'running', 'within the limit')
  t.mock.timers.tick(2 * 60_000)
  wakeLane()
  const ended = await finished(late)
  assert.equal(ended.status, 'failed')
  assert.match(ended.reason!, /^the Host could not carry out the integrate move: git update-ref in .*Permission denied/s)
  t.mock.timers.reset()
  chmodSync(refs, 0o755)

  // Another branch where a directory of the name would be: git refuses every branch beside it too.
  t.after(() => git(stranger, ['update-ref', '-d', 'refs/heads/docs']))
  behave.check = async (request) => (await git(stranger, ['branch', 'docs', request.subject.parent!]), passing(request))
  const blocked = await finished((await submit({ repository: stranger, task: { ...taskObject('A branch is in the way.'), branch: 'docs/way' } })).work)
  assert.equal(blocked.status, 'failed')
  assert.match(blocked.reason!, /^the Host could not carry out the integrate move: git update-ref .*exists; cannot create/s)
})

it('a ledger write that fails for a moment costs a retry: no outcome is lost, no Work ends for it, and stderr says it once', {
  timeout: 300_000,
}, async (t) => {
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
  assert.deepEqual(
    written.filter((line) => line.includes('disk I/O error')),
    Array(5).fill(`work: a write to the ledger for Work ${view.id} failed: disk I/O error\n`),
    'six failed writes in five places',
  )
  assert.equal((await finished((await submit()).work)).status, 'succeeded', 'the only slot and Account are free')

  // An error of the move itself still ends the Work, also when that end is written at the second try.
  t.mock.restoreAll()
  failWrites(t, { terminal: 1 })
  behave.check = async (request) => (await git(repo, ['branch', `system/${request.work}/below`, request.subject.parent!]), passing(request))
  const blocked = await finished((await submit()).work)
  assert.equal(blocked.status, 'failed')
  assert.match(blocked.reason!, /^the Host could not carry out the integrate move: git update-ref .*exists; cannot create/)

  // The outcome of a publication stays queued too: the lane's next pass writes it, and nothing is published again.
  t.after(async () => {
    setGithub((s) => {
      s.prs = []
      s.calls = []
    })
    await ctx.fiber.dispose()
    await start()
  })
  await gitHost(t)
  const failures = { published: 1 }
  failWrites(t, failures)
  behave.check = async (request) => passing(request)
  const { id } = await finished((await submit()).work)
  await until(() => failures.published === 0)
  wakeLane()
  await until(() => !work.facts().works.find(({ view }) => view.id === id)!.publishing)
  assert.deepEqual(
    work.show(id)!.publication?.attempts.map(({ outcome }) => outcome),
    ['opened'],
  )
  assert.equal(github().prs.length, 1)
})

test('an outcome that does not fit the ledger ends its Attempt failed and is not written again, and one whose log cannot be stored is recorded without it', {
  timeout: 300_000,
}, async (t) => {
  const putText = ctx.artifacts.putText.bind(ctx.artifacts)
  let full = false
  t.mock.method(ctx.artifacts, 'putText', async (input: Parameters<typeof putText>[0]) => {
    if (full && input.kind === 'worker-log') throw new Error('the store is full')
    return { ...(await putText(input)), ...(input.kind === 'worker-log' ? { id: '' } : {}) }
  })
  const view = await finished((await submit()).work)
  assert.equal(view.status, 'failed')
  assert.match(view.reason!, /^step implement failed: the outcome of the Attempt could not be recorded: the ledger refuses what does not fit its schema: log: /)
  assert.deepEqual(eventsOf(view.id), ['admitted', 'dispatched', 'observed', 'terminal'])

  full = true
  const unlogged = await finished((await submit()).work)
  assert.equal(unlogged.status, 'succeeded', unlogged.reason)
  assert.equal(unlogged.steps[0]!.attempts[0]!.log, undefined)
})

test('a text that cannot be stored is stored again until it is, costs the Worker nothing and is said once', { timeout: 300_000 }, async (t) => {
  const written: string[] = []
  const write = process.stderr.write.bind(process.stderr)
  t.mock.method(process.stderr, 'write', ((chunk: string) => (written.push(String(chunk)), write(chunk))) as typeof process.stderr.write)
  const putText = ctx.artifacts.putText.bind(ctx.artifacts)
  let failures = 2
  t.mock.method(ctx.artifacts, 'putText', async (input: Parameters<typeof putText>[0]) => {
    // The disk is full for every text of one Attempt, until its output was refused twice.
    if (failures && input.attempt?.endsWith('.idea-a.1') && input.kind.startsWith('worker-')) {
      if (input.kind === 'worker-output') failures--
      throw new Error('ENOSPC: no space left on device, write')
    }
    return putText(input)
  })
  const runs: string[] = []
  const usage = { inputTokens: 3, outputTokens: 5 }
  behave.worker = async (request) => {
    runs.push(request.step)
    return { status: 'succeeded', text: `text of ${request.step}`, log: `log of ${request.step}\n`, prompt: `prompt of ${request.step}\n`, usage }
  }
  t.after(registerWorker('writer/1', ['brainstorm.idea', 'brainstorm.synthesis']))
  const view = await finished((await work.submit({ workflow: 'brainstorm', task: { title: 'Kept', goal: 'Keep the text.' } })).work)
  assert.equal(view.status, 'succeeded', view.reason)
  assert.equal(failures, 0)
  assert.deepEqual(runs.toSorted(), view.steps.map((step) => step.id).toSorted(), 'each step ran its Worker once')
  for (const step of view.steps) {
    const [attempt] = step.attempts
    assert.deepEqual(
      [await read(attempt!.output), await read(attempt!.log), await read(attempt!.prompt), attempt!.usage],
      [`text of ${step.id}`, `log of ${step.id}\n`, `prompt of ${step.id}\n`, usage],
    )
  }
  const said = written.filter((line) => line.includes('ENOSPC'))
  assert.equal(said.length, 1, said.join(''))
  assert.match(
    said[0]!,
    new RegExp(`^work: the worker-output of Attempt ${view.id}\\.idea-a\\.1 could not be stored.*ENOSPC: no space left on device, write\n$`),
  )
})

it('a stop while the ledger or the text of a Worker cannot be written leaves the event loop free, and records every outcome once it can', async () => {
  // In a process of its own, because a stop that starves the timers would also starve those of this test.
  const stopWhileBroken = (what: 'ledger' | 'text') => {
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `
    import { boot } from '@deepseek-ai/dsh-app-boot'
    const ctx = await boot('work-test', ${JSON.stringify(profile)}, [])
    const work = ctx.get('work')
    const ledger = ctx.storageDomain.get('system_work').table('work')
    const update = ledger.update.bind(ledger)
    const artifacts = ctx.get('artifacts')
    const putText = artifacts.putText.bind(artifacts)
    let broken = false, tries = 0
    const failing = (what, write) => async (...args) => {
      if (!broken || what !== ${JSON.stringify(what)} || (what === 'text' && args[0].kind !== 'worker-output')) return write(...args)
      tries++
      throw new Error('disk I/O error')
    }
    ledger.update = failing('ledger', update)
    artifacts.putText = failing('text', putText)
    const started = Promise.withResolvers()
    work.registerWorker({ ref: 'fake/1', runtime: 'fake', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: request => new Promise(settle => {
      // A text is finished as the Host stops; to the ledger the Attempt is cancelled.
      request.signal.addEventListener('abort', () => settle(${JSON.stringify(what)} === 'text' ? { status: 'succeeded', text: 'finished' } : { status: 'cancelled', reason: 'the Host is stopping' }))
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
    const attempt = work.show(id).steps[0].attempts[0]
    console.log(JSON.stringify({ during, attempt: attempt.status, text: attempt.output && (await artifacts.readText(attempt.output)).text }))
    await ctx.fiber.dispose()
  `,
      ],
      {
        cwd: import.meta.dirname,
        env: { ...process.env, DSH_HOME: mkdtempSync(join(scratch, 'stop-')) },
        encoding: 'utf8',
        timeout: 60_000,
        killSignal: 'SIGKILL',
      },
    )
    assert.equal(child.signal, null, `the stop starved the timers: ${child.stderr}`)
    assert.equal(child.status, 0, child.stderr)
    return JSON.parse(child.stdout)
  }
  assert.deepEqual(stopWhileBroken('ledger'), { during: { stopped: false, few: true }, attempt: 'cancelled' })
  assert.deepEqual(stopWhileBroken('text'), { during: { stopped: false, few: true }, attempt: 'succeeded', text: 'finished' })
})

it('direct Works take the next Slot before Schedules, keeping age order and running Attempts', { timeout: 300_000 }, async () => {
  let release!: () => void
  const held = new Promise<void>((done) => {
    release = done
  })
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
    assert.deepEqual(
      seen.worker.map((request) => request.work),
      [active],
      'the Schedule keeps its occupied Slot',
    )
    assert.equal(seen.worker[0]!.signal.aborted, false, 'the running Schedule Attempt is not interrupted')
    release()
    await until(() => seen.worker.length >= 2)
    assert.equal(seen.worker[1]!.work, direct[0], 'the direct Work takes the next free Slot before the older Schedule')
    await Promise.all(admitted.map(finished))
    assert.deepEqual(
      seen.worker.map((request) => request.work),
      [active, ...direct, ...scheduled],
      'each group stays oldest first; near-matching keys and replays are direct',
    )
  } finally {
    release()
    await Promise.all(admitted.map(finished))
  }
})

it('three slots run same-repository worktrees on pinned bases and Checks obey their configured count', { timeout: 300_000 }, async () => {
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
    behave.worker = async (request) => {
      const tree = join(scratch, request.attempt)
      await addWorktree(request.base!.repository, tree, request.base!.commit)
      trees.set(request.work, tree)
      try {
        await new Promise<void>((done) => {
          workerReleases.set(request.work, done)
          request.signal.addEventListener('abort', () => done(), { once: true })
          if (request.signal.aborted) done()
        })
        writeFileSync(join(tree, 'added.txt'), request.work)
        return { status: 'succeeded', change: await captureTree(request.base!.repository, tree, request.base!.commit, 'a change') }
      } finally {
        await removeWorktree(request.base!.repository, tree)
      }
    }
    behave.check = async (request) => {
      await new Promise<void>((done) => {
        checkReleases.set(request.work, done)
        request.signal.addEventListener('abort', () => done(), { once: true })
        if (request.signal.aborted) done()
      })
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
      behave.check = async (request) => passing(request)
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
      others.forEach((remove) => remove())
      await ctx.fiber.dispose()
    }
  }
  await start()
})

test('a submission is answered while the lane asks a Worker for its quota, and while an earlier admission still reads its repository', {
  timeout: 300_000,
}, async (t) => {
  await ctx.fiber.dispose()
  await start()
  unregister.worker()
  const soon = <T>(admission: Promise<T>, behind: string) =>
    Promise.race([admission, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`the admission waits for ${behind}`)), 60_000).unref())])

  let answer: (() => void) | undefined
  const remove = work.registerWorker({
    ref: 'slow-to-say',
    runtime: 'fake',
    capabilities: ['develop.implement'],
    quota: () =>
      new Promise((done) => {
        answer = () => done({})
      }),
    run: async (request) => ({ status: 'succeeded', report, change: await change(request.base!) }),
  })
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
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$2" in '${stranger}') while [ -e '${gate}' ]; do sleep 0.05; done;; esac\nexec ${realGit} "$@"\n`, {
    mode: 0o755,
  })
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  t.after(() => {
    process.env.PATH = path
    rmSync(gate, { force: true })
  })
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
  const port = (ref: string, concurrency?: number) =>
    work.registerWorker({
      ref,
      login: 'one-login',
      concurrency,
      runtime: 'fake',
      capabilities: ['develop.implement'],
      quota: async () => {
        quotaAsked++
        return {}
      },
      run: async (request) => {
        await new Promise<void>((done) => {
          releases.set(request.work, done)
          request.signal.addEventListener('abort', () => done(), { once: true })
          if (request.signal.aborted) done()
        })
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
    const dispatched = record.events.find((event) => event.type === 'dispatched')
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
    } finally {
      idle()
    }
    for (const receipt of [first, second]) releases.get(receipt.work)!()
    await Promise.all([first, second, third].map((receipt) => finished(receipt.work)))
    removeA()
    removeB()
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
    removeA()
    removeB()
    await ctx.fiber.dispose()
    await start()
  }
})

test('while Workers are replaced a ready step waits, and what is known of an Account outlives it only for the same login', { timeout: 300_000 }, async () => {
  const quotas = new Map<string, () => Promise<Awaited<ReturnType<NonNullable<Worker['quota']>>>>>()
  const port = (ref: string, login: string) =>
    work.registerWorker({
      ref,
      login,
      runtime: 'fake',
      capabilities: ['develop.implement'],
      quota: () => quotas.get(login)?.() ?? Promise.resolve({}),
      run: (request) => {
        seen.worker.push(request)
        return behave.worker(request, ref).then((result) => ({ ...result, report }))
      },
    })
  const states = () => Object.fromEntries(work.workers().map((worker) => [worker.ref, worker.state]))
  unregister.worker()
  let remove = [
    port('kept/1', 'kept'),
    port('moved/1', 'old-login'),
    port('full/1', 'full'),
    port('tired/1', 'tired'),
    port('able/1', 'able'),
    port('mute/1', 'old-mute'),
  ]
  /** The new login of `mute/1` is asked and answers only after what is known of it was read. */
  const { promise: heard, resolve: hear } = Promise.withResolvers<void>()
  const unread = () =>
    Object.fromEntries(work.facts().accounts.flatMap(({ ref, noReadingSince }) => (noReadingSince === undefined ? [] : [[ref, noReadingSince]])))
  try {
    quotas.set('kept', async () => ({ unavailable: 'signed-out' }))
    quotas.set('old-login', async () => ({ unavailable: 'signed-out' }))
    quotas.set('full', async () => ({ unavailable: 'quota' }))
    quotas.set('new-mute', () => heard.then(() => ({})))
    const succeed = behave.worker
    behave.worker = (request, ref) => (ref === 'tired/1' ? Promise.resolve({ status: 'failed', unavailable: 'overloaded' }) : succeed(request, ref))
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
      await new Promise((done) => setTimeout(done, 50))
      assert.deepEqual([work.show(ready)?.status, work.show(ready)?.waiting], ['running', 'the Workers: an edit of their settings is being applied'])
      remove = [
        port('kept/1', 'kept'),
        port('moved/1', 'new-login'),
        port('full/1', 'full'),
        port('tired/1', 'tired'),
        port('able/1', 'able'),
        port('mute/1', 'new-mute'),
      ]
    })
    assert.deepEqual(states(), { ...marked, 'moved/1': 'blind' })
    assert.deepEqual(unread(), { 'tired/1': since['tired/1'], 'able/1': since['able/1'] }, 'the time of a question goes on with its login only')
    hear()
    assert.equal((await finished(ready)).status, 'succeeded')

    // An Attempt that ends signed out after its Account got another login says nothing of the new one.
    let end!: () => void
    const begun = new Promise<void>((entered) => {
      behave.worker = () => {
        entered()
        return new Promise((done) => {
          end = () => done({ status: 'failed', reason: 'signed out', unavailable: 'signed-out' })
        })
      }
    })
    await work.replaceWorkers(async () => {
      for (const one of remove) one()
      remove = [port('able/1', 'able')]
    })
    const refusedLogin = (await submit()).work
    await begun
    await work.replaceWorkers(async () => {
      remove[0]!()
      remove = [port('able/1', 'another')]
    })
    end()
    await finished(refusedLogin)
    assert.deepEqual(states(), { 'able/1': 'blind' })
  } finally {
    hear()
    for (const one of remove) one()
    unregister.worker = registerWorker()
  }
})

test('stopping the Host records cancellation without finishing, and the same Work goes on', {
  timeout: 300_000,
}, async (t) => {
  await ctx.fiber.dispose()
  await start(2)
  const done = await finished((await submit({ task: taskObject('Finished before the restart.') })).work)
  ;(seen.worker = []), (seen.check = [])
  const at = '2026-12-18T00:00:00.000Z'
  const artifact = await ctx.artifacts.putText({ kind: 'task', text: 'A pinned text Task.\nWith more to do.' })
  const earlier = {
    id: 'earlier-work',
    events: [
      {
        type: 'admitted',
        at,
        key: 'earlier',
        request: 'earlier',
        task: artifact.id,
        workflow: {
          id: 'development',
          version: 2,
          steps: [
            { id: 'implement', kind: 'worker', capability: 'develop.implement' },
            { id: 'check', kind: 'check' },
          ],
        },
        repository: repo,
        base: done.base,
        check: CHECK,
      },
      { type: 'terminal', at, status: 'failed', reason: 'Stopped.' },
    ],
  }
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
  assert.deepEqual(
    seen.worker.map((request) => request.work),
    [interrupted.work, interruptedOther.work],
  )
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  secondWorker()
  await work.stop()
  const atStop = work.counts().total
  await assert.rejects(submit(), refused(/the Host is stopping and admits no Work/))
  assert.equal(work.counts().total, atStop)
  for (const id of [interrupted.work, interruptedOther.work]) {
    const record = ledger.get(id)! as import('../src/record.ts').WorkRecord
    assert.equal(fold(record).view.status, 'running', 'a stopping Host records no terminal event')
    assert.equal(record.events.filter((event) => event.type === 'dispatched').length, 1, 'a stopping Host starts nothing')
    assert.equal(fold(record).view.steps[0]!.attempts[0]!.status, 'cancelled')
  }
  await ctx.fiber.dispose()
  ;(seen.worker = []), (seen.check = [])
  behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!, 'after-restart.txt') })
  // The Profile names another Check from this start on.
  const { run } = CHECK
  t.after(() => {
    CHECK.run = run
  })
  CHECK.run = 'node --test another'
  await start(1, [], false, undefined, 'fake/2')

  assert.equal(
    (await every()).find((w) => w.id === earlier.id)?.title,
    'A pinned text Task.',
    'a Work admitted before Task declarations is listed by the first line of its text',
  )
  assert.equal(work.show(earlier.id)?.task, artifact.id)
  assert.equal(await read(work.show(earlier.id)?.task), 'A pinned text Task.\nWith more to do.')
  assert.deepEqual(work.show(done.id), done, 'a finished Work reads the same after a restart')
  const stopped = await finished(interrupted.work)
  assert.equal(stopped.status, 'succeeded', stopped.reason)
  assert.deepEqual(
    stopped.steps[0]!.attempts.map((attempt) => [attempt.id, attempt.worker, attempt.status]),
    [
      [`${interrupted.work}.implement.1`, 'fake/1', 'cancelled'],
      [`${interrupted.work}.implement.2`, 'fake/2', 'succeeded'],
    ],
  )
  assert.equal(seen.worker.find((request) => request.work === interrupted.work)!.base!.commit, stopped.base!.commit)
  const stoppedOther = await finished(interruptedOther.work)
  assert.equal(stoppedOther.steps[0]?.attempts[0]?.status, 'cancelled', 'stop waits for every running outcome')
  assert.equal(stoppedOther.status, 'failed')
  assert.equal(stoppedOther.reason, 'step implement failed: no Worker is left for develop.implement: fake/2 (stopped with the Host)')
  assert.equal(stoppedOther.steps[0]!.attempts.length, 1)
  const resumed = await finished(queued.work)
  assert.equal(resumed.status, 'succeeded', 'a Work that had not started runs after the restart')
  assert.deepEqual(
    seen.worker.map((request) => request.work),
    [interrupted.work, queued.work],
  )
  assert.deepEqual(
    seen.check.map((request) => request.check.run),
    [run, run],
    'a Work keeps the Check it was admitted with',
  )
  CHECK.run = run
  unregister.worker()
  unregister.worker = registerWorker()
  const again = await submit({ task: taskObject('Finished before the restart.') })
  assert.deepEqual(
    { work: again.work, status: again.status, duplicate: again.duplicate },
    { work: done.id, status: 'succeeded', duplicate: true },
    'the request still finds its Work',
  )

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
})

test('the controller refuses wrong criterion IDs and unmet criteria before the Check, and keeps the change of either', async () => {
  for (const status of ['unmet', 'blocked', 'worker-blocked'] as const) {
    const blockedReport = {
      ...report,
      status: status === 'worker-blocked' ? ('blocked' as const) : ('done' as const),
      criteria: [{ ...report.criteria[0]!, status: status === 'worker-blocked' ? ('unmet' as const) : status }],
    }
    behave.worker = async (request) => ({
      status: status === 'worker-blocked' ? 'failed' : 'succeeded',
      reason: status === 'worker-blocked' ? 'the Worker is blocked: needs a decision' : undefined,
      report: blockedReport,
      change: await change(request.base!),
    })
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
    assert.equal(
      view.reason,
      `step implement failed: ${status === 'worker-blocked' ? 'the Worker is blocked: needs a decision' : 'the Worker is blocked'}; criteria not met: add-file`,
    )
    assert.equal(view.steps[1]!.attempts.length, 0)
    assert.equal(await branch(view.id), undefined)
    assert.deepEqual(view.integration, { state: 'pending' })
    assert.equal(seen.check.length, 0)
    if (status === 'unmet') {
      const kept = attempt.change
      behave.worker = async (request) => {
        assert.equal(request.base!.commit, kept.commit)
        const tree = join(scratch, 'resubmitted-worktree')
        await addWorktree(repo, tree, request.base!.commit)
        try {
          assert.equal(readFileSync(join(tree, 'added.txt'), 'utf8'), 'new\n')
        } finally {
          await removeWorktree(repo, tree)
        }
        return { status: 'succeeded', change: await change(request.base!, 'continued.txt') }
      }
      const receipt = await submit({ ref: kept.commit })
      assert.equal(receipt.base!.commit, kept.commit)
      assert.equal((await finished(receipt.work)).status, 'succeeded')
      seen.check = []
    }
  }
  // One left to the Check does not end the step, and is not named beside those that do.
  const mixed = (['met', 'check', 'unmet', 'blocked'] as const).map((status) => ({ id: `is-${status}`, status, evidence: 'added.txt:1' }))
  behave.worker = async (request) => ({ status: 'succeeded', report: { ...report, criteria: mixed }, change: await change(request.base!) })
  const beside = await finished(
    (await submit({ task: { ...taskObject('Report each status.'), acceptance: mixed.map(({ id }) => ({ id, requirement: 'Hold.' })) } })).work,
  )
  assert.equal(beside.reason, 'step implement failed: the Worker is blocked; criteria not met: is-unmet, is-blocked')
  assert.deepEqual([beside.steps[0]!.attempts[0]!.report!.criteria, seen.check.length], [mixed, 0])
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
    let made: Awaited<ReturnType<typeof change>> | undefined
    behave.worker = async (request) => ({ status: 'succeeded', report: { ...report, criteria: [...criteria] }, change: (made = await change(request.base!)) })
    const view = await finished((await submit()).work)
    assert.equal(view.steps[0]!.attempts.length, 1)
    const attempt = view.steps[0]!.attempts[0]!
    assert.deepEqual([view.status, attempt.status, attempt.report], ['failed', 'failed', undefined])
    assert.match(attempt.reason!, reason)
    assert.equal(view.candidate, undefined)
    assert.deepEqual(attempt.change, made, 'the change stays on the failed Attempt')
  }
  // While the Host stops, such an Attempt is cancelled as any that fails then, and another Worker goes on from its change.
  let left: string | undefined
  behave.worker = async (request) => {
    work.holdMoves()
    const made = await change(request.base!, 'left.txt')
    left = made.commit
    return { status: 'succeeded', report: { ...report, criteria: [] }, change: made }
  }
  const { work: id } = await submit()
  await until(() => work.show(id)!.steps[0]!.attempts[0]?.status === 'cancelled')
  assert.equal(seen.check.length, 0)
  await ctx.fiber.dispose()
  behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!) })
  await start(undefined, [], false, undefined, 'fake/2')
  const carried = await finished(id)
  assert.deepEqual(
    [carried.status, carried.steps[0]!.attempts.map((attempt) => [attempt.status, attempt.startedFrom])],
    [
      'succeeded',
      [
        ['cancelled', undefined],
        ['succeeded', left],
      ],
    ],
    carried.reason,
  )
  await ctx.fiber.dispose()
  await start()
})

test('a change step that reached the time limit runs once more from its kept change, also after a stop of the Host, and does not rest its Account', async () => {
  const succeed = behave.worker
  const kept: string[] = []
  /** Reaches the time limit in the first `times` Attempts, the Host being told to stop during the first. */
  const cut =
    (times: number): typeof behave.worker =>
    async (request, ref) => {
      const number = Number(request.attempt.split('.').at(-1))
      if (number > times) return succeed(request, ref)
      if (number === 1) work.holdMoves()
      const made = await change(request.base!, `part-${number}.txt`)
      kept.push(made.commit)
      // As a turn that ended with a report before it was stopped can leave one: the limit still decides.
      return { status: 'failed', reason: 'attempt timed out after 60 minutes', timedOut: true, change: made, report: { ...report, criteria: [] } }
    }
  for (const times of [1, 2]) {
    Object.assign(seen, { worker: [], check: [] })
    kept.length = 0
    behave.worker = cut(times)
    const { work: id } = await submit()
    const first = () => work.show(id)!.steps[0]!.attempts[0]!
    await until(() => first()?.status !== undefined && first().status !== 'running')
    assert.deepEqual([work.show(id)!.status, first().status, first().timedOut], ['running', 'failed', true], first().reason)
    assert.match(first().reason!, /^attempt timed out after 60 minutes; invalid structured final result: add-file: missing ID$/)
    await ctx.fiber.dispose()
    await start()
    const view = workView.parse(await finished(id))
    const attempts = view.steps[0]!.attempts
    assert.deepEqual(
      attempts.map(({ worker }) => worker),
      ['fake/1', 'fake/1'],
    )
    assert.deepEqual(
      seen.worker.map((request) => request.kept),
      [undefined, kept[0]],
    )
    assert.deepEqual(
      attempts.map((attempt) => attempt.change?.commit),
      [kept[0], times === 1 ? undefined : kept[1]],
    )
    assert.deepEqual(
      work.workers().map(({ state }) => state),
      ['blind'],
      'the Account does not rest',
    )
    assert.equal(view.status, times === 1 ? 'succeeded' : 'failed', view.reason)
    assert.equal(seen.check.length, times === 1 ? 1 : 0)
    if (times === 2) assert.match(view.reason!, /; an earlier Attempt of the step had already reached the time limit with a change$/)
  }

  // A text step has no change to go on from, whatever its Worker returns.
  const writer = registerWorker('writer/1', ['brainstorm.idea', 'brainstorm.synthesis'])
  behave.worker = async () => ({
    status: 'failed',
    reason: 'attempt timed out after 60 minutes',
    timedOut: true,
    change: await change({ repository: repo, commit: (await head())!, tree: (await resolve(repo, 'HEAD', 'tree'))! }),
  })
  const text = await finished((await work.submit({ workflow: 'brainstorm', task: { title: 'Names', goal: 'Name it.' } })).work)
  assert.deepEqual([text.status, text.steps.map((step) => step.attempts.length <= 1)], ['failed', text.steps.map(() => true)], text.reason)
  writer()
})

it('an earlier Host keeps its Attempt and resources until its port confirms stopped', { timeout: 300_000 }, async (t) => {
  const baseline = await finished((await submit()).work)
  const stored = ctx.storageDomain.get('system_work')!.table('work')
  const admission = (stored.get(baseline.id)! as import('../src/record.ts').WorkRecord).events[0]
  await ctx.fiber.dispose()
  for (const slots of [1, 3]) {
    await start(slots)
    // Seed a dispatch left by a killed Host, then reopen the same ledger.
    const orphan = `orphan-${slots}`
    const attempt = `${orphan}.implement.1`
    await ctx.storageDomain
      .get('system_work')!
      .table('work')
      .put(orphan, {
        id: orphan,
        events: [
          { ...admission, at: '2020-01-01T00:00:00.000Z', key: orphan, request: orphan },
          { type: 'dispatched', at: '2020-01-01T00:00:01.000Z', step: 'implement', attempt, worker: 'missing', login: 'shared' },
        ],
      })
    const extra = `extra-${orphan}`
    const extraAttempt = `${extra}.implement.1`
    if (slots === 3)
      await ctx.storageDomain
        .get('system_work')!
        .table('work')
        .put(extra, {
          id: extra,
          events: [
            { ...admission, at: '2020-01-01T00:00:00.000Z', key: extra, request: extra },
            { type: 'dispatched', at: '2020-01-01T00:00:01.000Z', step: 'implement', attempt: extraAttempt, worker: 'missing', login: 'shared' },
          ],
        })
    const held = slots === 3 ? [attempt, extraAttempt] : [attempt]
    await ctx.fiber.dispose()
    await start(slots)
    const independent = registerWorker('independent', ['brainstorm.idea', 'brainstorm.synthesis'])
    const other = await work.submit({ workflow: 'brainstorm', task: { title: orphan, goal: 'Independent prose' } })
    const sameRepo = await submit()
    let aliasRuns = 0
    let aliasQuotas = 0
    const sameLogin = work.registerWorker({
      ref: 'shared-worker',
      login: 'shared',
      concurrency: slots === 3 ? 2 : 1,
      runtime: 'fake',
      capabilities: ['brainstorm.idea', 'brainstorm.synthesis', 'tier.economy'],
      run: async () => {
        aliasRuns++
        return { status: 'succeeded', text: 'proposal' }
      },
      quota: async () => {
        aliasQuotas++
        return {}
      },
    })
    const loginWork = await work.submit({ workflow: 'brainstorm', tier: 'economy', task: { title: orphan, goal: 'Same login' } })
    assert.equal(work.show(orphan)?.steps[0]?.attempts[0]?.status, 'running')
    const unstopped = `Attempt ${attempt} of an earlier Host is not confirmed stopped`
    assert.equal(work.show(orphan)?.waiting, `${unstopped}: its Account missing is not in the settings`)
    assert.deepEqual(work.capacity().unconfirmed.sort(), held.slice().sort())
    if (slots === 1) assert.match(work.show(sameRepo.work)?.waiting ?? '', /a slot: 1 of 1 taken/)
    assert.ok(!seen.worker.some((request) => request.work === orphan || request.work === extra), 'no replacement starts before settlement')
    if (slots === 1) assert.match(work.show(other.work)?.waiting ?? '', /slot.*earlier Host/)
    if (slots === 3) {
      await until(() => seen.worker.some((request) => request.work === other.work))
      assert.ok(
        seen.worker.some((request) => request.work === other.work),
        'an independent Work starts beside the orphan',
      )
    }
    if (slots === 3) await Promise.all([finished(other.work), finished(sameRepo.work)])
    if (slots === 3) assert.match(work.show(loginWork.work)?.waiting ?? '', new RegExp(`Account: shared runs 2 of 2 Attempts.*${attempt}.*earlier Host`))
    assert.equal(aliasRuns, 0)
    assert.equal(aliasQuotas, 0)
    let mode: 'false' | 'throw' | 'nothing' | 'true' = 'false'
    let asked = 0
    let told: unknown
    const noSettle = work.registerWorker({
      ref: 'missing',
      login: 'shared',
      concurrency: slots === 3 ? 2 : 1,
      runtime: 'fake',
      capabilities: [],
      run: async () => {
        throw new Error('never')
      },
    })
    assert.deepEqual(work.capacity().unconfirmed.sort(), held.slice().sort(), 'a port without settle holds its Attempt')
    assert.equal(work.show(orphan)?.waiting, unstopped, 'its Account is in the settings again')
    noSettle()
    const port = work.registerWorker({
      ref: 'missing',
      login: 'shared',
      concurrency: slots === 3 ? 2 : 1,
      runtime: 'fake',
      capabilities: [],
      run: async () => {
        throw new Error('never redispatch')
      },
      settle: async (_, ended) => {
        asked++
        told = ended
        if (mode === 'throw') throw new Error('unconfirmed')
        if (mode === 'nothing') return undefined as never
        return mode === 'true' && (slots === 1 ? { reason: 'nothing was kept: a reason' } : ({ change: { commit: 'no commit' } } as object))
      },
    })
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
    assert.equal(eventsOf(orphan).filter((type) => type === 'attempt-lost').length, 1, 'a confirmation that is written late is recorded once')
    assert.equal(lost.status, 'succeeded', lost.reason)
    assert.deepEqual(
      lost.steps[0]!.attempts.map((one) => [one.id, one.worker, one.status]),
      [
        [attempt, 'missing', 'lost'],
        [`${orphan}.implement.2`, 'fake/1', 'succeeded'],
      ],
    )
    assert.match(
      lost.steps[0]!.attempts[0]!.reason!,
      slots === 1
        ? /^the Host stopped while the Attempt was running; nothing was kept: a reason$/
        : /; nothing was kept: the ledger refuses what does not fit its schema: change\./,
    )
    assert.equal(lost.steps[0]!.attempts[0]!.change, undefined)
    if (slots === 1) assert.deepEqual(told, { work: orphan, step: 'implement', base: baseline.base }, 'the port is told what the Attempt was made on')
    if (slots === 3) {
      const lostExtra = await finished(extra)
      assert.equal(lostExtra.steps[0]?.attempts[0]?.status, 'lost')
      assert.equal(lostExtra.status, 'succeeded', lostExtra.reason)
    }
    await finished(loginWork.work)
    assert.ok(aliasRuns > 0)
    port()
    sameLogin()
    independent()
    await finished(sameRepo.work)
    // Any prose failure here is ordinary fake output handling; its dispatch is what this test observes.
    await finished(other.work)
    await ctx.fiber.dispose()
  }
  await start(2)
  const checkOrphan = 'orphan-check'
  const checkAttempt = `${checkOrphan}.check.1`
  await ctx.storageDomain
    .get('system_work')!
    .table('work')
    .put(checkOrphan, {
      id: checkOrphan,
      events: [
        { ...admission, at: '2020-01-01T00:00:00.000Z', key: checkOrphan, request: checkOrphan },
        { type: 'dispatched', at: '2020-01-01T00:00:01.000Z', step: 'implement', attempt: `${checkOrphan}.implement.1`, worker: 'fake/1' },
        {
          type: 'observed',
          at: '2020-01-01T00:00:02.000Z',
          step: 'implement',
          attempt: `${checkOrphan}.implement.1`,
          status: 'succeeded',
          change: baseline.candidate,
        },
        { type: 'dispatched', at: '2020-01-01T00:00:03.000Z', step: 'check', attempt: checkAttempt },
      ],
    })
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
  let settledIn: string | undefined
  unregister.check = work.registerCheck({
    elsewhere: 2,
    run: async (request) => {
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
    },
    settle: async (attempt, repository) => {
      settledIn = repository
      await waiting.promise
      return attempt === checkAttempt
    },
  })
  const lostCheck = await finished(checkOrphan)
  assert.equal(tooSoon, 0, 'no Check gets the place that a Check of an earlier Host may still hold')
  assert.equal(settledIn, baseline.base!.repository, 'the runner is told the repository of the Check it settles')
  assert.equal(lostCheck.steps[1]?.attempts[0]?.status, 'lost')
  assert.equal(lostCheck.status, 'succeeded', lostCheck.reason)
  assert.equal(lostCheck.check?.subject, baseline.candidate!.commit)
  assert.deepEqual(
    lostCheck.steps[1]!.attempts.map((one) => [one.id, one.status]),
    [
      [checkAttempt, 'lost'],
      [`${checkOrphan}.check.2`, 'succeeded'],
    ],
  )
  await Promise.all([finished(besideCheck.work), finished(sameRepository.work)])
  await ctx.fiber.dispose()
  await start()
})

test('only a development Work without a tier gets frontier, and its key and request stay those of what was asked', async (t) => {
  const task = taskObject(`Asked twice ${nextSerial()}`)
  const first = await submit({ task })
  assert.equal((await finished(first.work)).tier, undefined, 'nobody offers it')
  const asked = { repository: repo, task, workflow: 'development' }
  const recorded = ctx.storageDomain.get('system_work')!.table('work').get(first.work) as WorkRecord
  assert.deepEqual(
    [first.key, recorded.events[0].request],
    [hashDomain('system.work.key/v1', { ...asked, commit: (await head())! }), hashDomain('system.work.request/v1', asked)],
  )

  t.after(registerWorker('strong/1', ['develop.implement', 'brainstorm.idea', 'brainstorm.synthesis', 'tier.frontier']))
  const again = await submit({ task })
  assert.deepEqual([again.work, again.duplicate], [first.work, true], 'the same request is the Work that was recorded without a tier')
  assert.equal((await finished((await submit()).work)).tier, 'frontier')
  behave.worker = async () => ({ status: 'succeeded', text: 'An idea.', model: 'm' })
  const other = await finished((await work.submit({ workflow: 'brainstorm', task: { title: 'Idea', goal: `Untiered ${nextSerial()}` } })).work)
  assert.deepEqual([other.status, other.tier, seen.worker.at(-1)!.tier], ['succeeded', undefined, undefined], other.reason)
})

it('a step goes to the Account with the most headroom, then the Worker used least recently, passes over one that is out of quota, and fails when none is left', {
  timeout: 300_000,
}, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T00:00:00.000Z') })
  const second = registerWorker('fake/2', ['develop.implement', 'tier.economy'])
  const succeed = behave.worker
  const attempts = (view: WorkView) => view.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.status, attempt.unavailable])
  const run = async (over: Partial<Input<'work.submit'>> = {}) => finished((await submit(over)).work)
  const reading = (percentUsed: number, resetsAt = '2026-12-21T06:00:00.000Z') => ({
    observedAt: new Date().toISOString(),
    windows: { five_hour: { percentUsed, resetsAt } },
  })

  const untiered = [await run(), await run()]
  assert.equal(new Set(untiered.map((view) => attempts(view)[0]![0])).size, 2, 'two Works in a row use two Workers')
  assert.equal(
    untiered.some((view) => 'tier' in view),
    false,
    'nobody offers frontier, so a Work submitted without a tier has none',
  )
  assert.deepEqual(
    work.workers().map((worker) => worker.state),
    ['blind', 'blind'],
    'a Worker with no reading is blind',
  )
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
  assert.deepEqual(
    work.workers().map((worker) => [worker.state, worker.quota?.windows.five_hour?.percentUsed]),
    [
      ['headroom', 60],
      ['headroom', 20],
    ],
  )
  for (const _ of [1, 2]) assert.equal(attempts(await run())[0]![0], 'fake/2', 'the one with more headroom is chosen, not the one used least recently')

  // A Worker that can be asked is asked before the first step is routed, and not again within ten minutes.
  let asked = 0
  let answer: Awaited<ReturnType<NonNullable<Worker['quota']>>> = { quota: reading(5) }
  // Under a name of its own: earlier tests recorded Attempts of the others later than this clock.
  const third = work.registerWorker({
    ref: 'probed/1',
    runtime: 'fake',
    login: 'three',
    concurrency: 2,
    capabilities: ['develop.implement'],
    run: async (request) => ({ ...(await succeed(request, 'probed/1')), report }),
    quota: async () => (asked++, answer),
  })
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
  const over = {
    get quota() {
      return reading(90, nextWeek)
    },
  }
  answer = over
  minutes(10)
  assert.deepEqual(await routed(), { asked: 1, worker: 'fake/2', state: 'over', until: nextWeek })
  answer = { quota: reading(5) }
  t.mock.timers.tick(30 * 60_000 - 1)
  assert.deepEqual(await routed(), { asked: 0, worker: 'fake/2', state: 'over', until: nextWeek }, 'knowledge under thirty minutes old is not asked again')
  t.mock.timers.tick(1)
  assert.deepEqual(
    await routed(),
    { asked: 1, worker: 'probed/1', state: 'headroom', until: undefined },
    'the early reset is seen and the Worker takes the step',
  )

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
  const hostOf = () => ({
    home,
    root: home,
    readiness: { ready: true, rows: [] },
    sandbox: {},
    settings: { pendingRestart: [] },
    schedules: [],
    work,
    tasks: { lists: () => new Map(), knows: () => false },
  })
  const signedOut = async () => {
    return [
      work.workers().find((one) => one.ref === 'probed/1')!.state,
      (await status(hostOf(), 24)).operator.signedOut.items.map(({ account, since }) => [account, since]),
    ]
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
  third()

  // An overloaded answer opens the step for the next Worker, and the Worker rests for ten minutes, keeping its reading.
  behave.worker = async (request, ref) =>
    ref === 'fake/2' ? { status: 'failed', reason: 'the website returned HTTP 503', unavailable: 'overloaded' } : succeed(request, ref)
  const rested = await run()
  assert.deepEqual(
    [rested.status, attempts(rested)],
    [
      'succeeded',
      [
        ['fake/2', 'failed', 'overloaded'],
        ['fake/1', 'succeeded', undefined],
      ],
    ],
  )
  const resting = work.workers()[1]!
  assert.deepEqual(
    [resting.state, resting.until, resting.quota?.windows.five_hour?.percentUsed],
    ['resting', new Date(Date.now() + 10 * 60_000).toISOString(), 20],
  )
  minutes(10)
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
  assert.deepEqual(given, [
    [moved.base!.commit, undefined],
    [moved.base!.commit, kept],
  ])
  assert.deepEqual(
    workView.parse(moved).steps[0]!.attempts.map((attempt) => [attempt.change?.commit, attempt.startedFrom]),
    [
      [kept, undefined],
      [undefined, kept],
    ],
  )
  assert.notEqual(moved.candidate?.commit, kept)
  assert.deepEqual(
    [moved.status, attempts(moved)],
    [
      'succeeded',
      [
        ['fake/2', 'failed', 'quota'],
        ['fake/1', 'succeeded', undefined],
      ],
    ],
    'the same Work goes on with the next Worker',
  )
  const states = work.workers()
  assert.deepEqual(
    states.map((worker) => [worker.ref, worker.state]),
    [
      ['fake/1', 'headroom'],
      ['fake/2', 'over'],
    ],
  )
  assert.equal(states[1]!.until, new Date(Date.now() + 20 * 60_000).toISOString())
  assert.deepEqual(attempts(await run()), [['fake/1', 'succeeded', undefined]], 'a Worker out of quota takes no step although its reading said headroom')

  // Every capable Worker over past the hour, or signed out: the Work fails and the reason names each.
  minutes(20)
  behave.worker = async (_request, ref) =>
    ref === 'fake/1'
      ? { status: 'failed', reason: 'out of quota', unavailable: 'quota', quota: reading(100, new Date(Date.now() + 2 * 60 * 60_000).toISOString()) }
      : { status: 'failed', reason: 'signed out', unavailable: 'signed-out' }
  const none = await run()
  assert.equal(none.status, 'failed')
  assert.match(none.reason ?? '', /^step implement failed: no Worker is left for develop.implement: fake\/1 \(out of quota\), fake\/2 \(signed out\)$/)
  minutes(6 * 60)
  assert.deepEqual(
    attempts(await run())
      .map((attempt) => attempt[2])
      .sort(),
    ['quota', 'signed-out'],
    'past the reset and the rest both are chosen again',
  )
  assert.deepEqual(
    work.workers().map((worker) => worker.state),
    ['over', 'signed-out'],
  )
  assert.match((await run()).reason ?? '', /fake\/1 \(over the 80% ceiling until .+\), fake\/2 \(signed out\)$/)
  second()

  await ctx.fiber.dispose()
  await start(3)
  unregister.worker()
  // Of two Accounts, the step goes to the one running fewer Attempts, then to the one with more headroom; a full one is passed over.
  const held = new Map<string, () => void>()
  behave.worker = async (request, ref) => {
    await new Promise<void>((done) => {
      held.set(request.work, done)
      request.signal.addEventListener('abort', () => done(), { once: true })
    })
    return succeed(request, ref)
  }
  const roomy = (ref: string, percentUsed: number, concurrency: number, login?: string) =>
    work.registerWorker({
      ref,
      ...(login === undefined ? {} : { login }),
      runtime: 'fake',
      capabilities: ['develop.implement'],
      concurrency,
      run: (request) => behave.worker(request, ref).then((result) => ({ ...result, report })),
      quota: async () => ({ quota: reading(percentUsed) }),
    })
  for (const [limits, expected, why, alias] of [
    [[2, 2], ['fake/1', 'fake/2', 'fake/1'], 'one running on the first sends the next to the second; one each sends it back to the first'],
    [[1, 3], ['fake/1', 'fake/2', 'fake/2'], 'one each, the first with more headroom is full: the step goes to the second'],
    [[2, 2], ['fake/1', 'fake/2', 'fake/1'], 'an Attempt of one Worker counts for every Worker of its login: a third with less headroom takes the next', true],
  ] as const) {
    held.clear()
    const receipts: string[] = []
    const removes = [
      roomy('fake/1', 10, limits[0], alias && 'shared'),
      roomy('fake/2', 50, limits[1]),
      ...(alias ? [roomy('fake/1b', 20, limits[0], 'shared')] : []),
    ]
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

it('a step waits for the first Worker back within 60 minutes of the time it became ready, over a restart too, and fails at once when none is', {
  timeout: 300_000,
}, async (t) => {
  await ctx.fiber.dispose()
  await start(2)
  const { promise: gate, resolve: release } = Promise.withResolvers<void>()
  t.after(async () => {
    release()
    await ctx.fiber.dispose()
    await start()
  })
  unregister.worker()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T00:00:00.000Z') })
  const succeed = behave.worker
  const minutes = (count: number) => t.mock.timers.tick(count * 60_000)
  const inMs = (ms: number) => new Date(Date.now() + ms).toISOString()
  const reading = (percentUsed: number, resetsAt?: string) => ({
    observedAt: inMs(0),
    windows: { five_hour: { percentUsed, ...(resetsAt === undefined ? {} : { resetsAt }) } },
  })
  const quotas: Record<string, ReturnType<typeof reading>> = {}
  const port = (ref: string, quota: ReturnType<typeof reading>, concurrency = 1, capabilities = ['develop.implement']) => {
    quotas[ref] = quota
    return work.registerWorker({
      ref,
      runtime: 'fake',
      concurrency,
      capabilities,
      quota: async () => ({ quota: quotas[ref]! }),
      run: (request) => behave.worker(request, ref).then((result) => ({ ...result, report })),
    })
  }
  const attempts = (view: WorkView) => view.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.unavailable])
  /** The Work once it says it waits for this; one that ended instead fails here with its reason. */
  const says = async (id: string, said: string) => {
    for (let waited = 0; work.show(id)!.status === 'running' && work.show(id)!.waiting !== said && waited < 5000; waited += 10)
      await new Promise((done) => setTimeout(done, 10))
    const { status, waiting, reason } = work.show(id)!
    assert.deepEqual({ status, waiting, reason }, { status: 'running', waiting: said, reason: undefined })
  }
  const waitsFor = (id: string, ref: string, time: string) => says(id, `the Worker ${ref} for step implement, until ${time}`)

  // Over the ceiling: the first reset counts, and a timer of the controller's own starts the step then, also while the
  // Account that is back later runs an Attempt.
  const reset = inMs(300)
  let remove = [port('later/1', reading(90, inMs(30 * 60_000))), port('first/1', reading(90, reset))]
  const over = (await submit()).work
  await waitsFor(over, 'first/1', reset)
  const holder = work.registerWorker({
    ref: 'holder/1',
    login: 'later/1',
    runtime: 'fake',
    capabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
    run: async () => {
      await gate
      return { status: 'succeeded', text: 'An idea.' }
    },
  })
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
  release()
  behave.worker = succeed
  await finished(held)
  holder()
  remove.forEach((one) => one())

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
  assert.equal(
    (await finished((await submit()).work)).reason,
    `step implement failed: no Worker is left for develop.implement: late/1 (over the 80% ceiling until ${late}), unknown/1 (over the 80% ceiling)`,
  )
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
  assert.deepEqual(
    [ended.reason, attempts(ended)],
    ['step implement failed: no Worker is left for develop.implement: again/1 (overloaded)', [['again/1', 'overloaded']]],
  )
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
  assert.deepEqual(
    [failed.reason, attempts(failed)],
    [
      'step implement failed: no Worker is left for develop.implement: passed/1 (out of quota)',
      [
        ['passed/1', 'quota'],
        ['passed/1', 'quota'],
      ],
    ],
  )
  await waitsFor(next, 'passed/1', inMs(20 * 60_000))
  behave.worker = succeed
  minutes(20)
  wakeLane()
  assert.deepEqual(attempts(await finished(next)), [['passed/1', undefined]])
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
  assert.deepEqual(
    [resumed.status, attempts(resumed)],
    [
      'succeeded',
      [
        ['rests/1', 'overloaded'],
        ['rests/1', undefined],
      ],
    ],
    resumed.reason,
  )
  unregister.worker()

  // So does one with a step that waits for a Worker over its ceiling: it asks that Worker its quota again, once every row is
  // mounted. The Worker that already failed the step registers first.
  const full = inMs(20 * 60_000)
  const signedOut = async (): Promise<WorkerResult> => ({ status: 'failed', reason: 'HTTP 401', unavailable: 'signed-out' })
  behave.worker = (request, ref) => (ref === 'signed/1' ? signedOut() : succeed(request, ref))
  remove = [registerWorker('signed/1'), port('asked/1', reading(90, full))]
  const asked = (await submit()).work
  await waitsFor(asked, 'asked/1', full)
  await ctx.fiber.dispose()
  minutes(5)
  await start(undefined, [], false, undefined, 'signed/1', undefined, false)
  await new Promise((done) => setTimeout(done, 100))
  port('asked/1', reading(90, full))
  work.rowsMounted()
  await waitsFor(asked, 'asked/1', full)
  quotas['asked/1'] = reading(5)
  minutes(15)
  wakeLane()
  const answered = await finished(asked)
  assert.deepEqual(
    [answered.status, attempts(answered)],
    [
      'succeeded',
      [
        ['signed/1', 'signed-out'],
        ['asked/1', undefined],
      ],
    ],
    answered.reason,
  )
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
  t.after(async () => {
    ends.forEach((done) => done({}))
    await ctx.fiber.dispose()
    await start()
  })
  unregister.worker()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T00:00:00.000Z') })
  const succeed = behave.worker
  const minutes = (count: number) => t.mock.timers.tick(count * 60_000)
  const reading = (percentUsed: number, resetsIn?: number) => ({
    observedAt: new Date().toISOString(),
    windows: { five_hour: { percentUsed, ...(resetsIn === undefined ? {} : { resetsAt: new Date(Date.now() + resetsIn * 60_000).toISOString() }) } },
  })
  // The stand-by carries each Work the Account under test does not, so every Work ends.
  const spare = registerWorker('spare/1', ['other'], ['develop.implement'])
  const add = (ref: string, more: Partial<Worker> = {}) =>
    work.registerWorker({
      ref,
      runtime: 'fake',
      capabilities: ['develop.implement'],
      run: (request) => behave.worker(request, ref).then((result) => ({ ...result, report })),
      ...more,
    })
  /** Give a Work to the Host, the Account answering `result`; whether the Account was asked, its state and the minutes it still rests. */
  const step = async (ref: string, result?: Partial<WorkerResult>) => {
    behave.worker = async (request, by) => (by === ref && result ? { status: 'failed', reason: 'as told', ...result } : succeed(request, by))
    const view = await finished((await submit()).work)
    return [view.steps[0]!.attempts.some(({ worker }) => worker === ref), ...marked(ref)]
  }
  const marked = (ref: string) => {
    const { state, until } = work.workers().find((worker) => worker.ref === ref)!
    return until === undefined ? [state] : [state, (Date.parse(until) - Date.now()) / 60_000]
  }
  /** Start `count` Attempts of one Account at once. The function given back ends one of them and says how the Account is marked; its `works` are their Works. */
  const together = async (ref: string, count: number) => {
    const first = ends.length
    behave.worker = (request, by) =>
      by !== ref
        ? succeed(request, by)
        : new Promise((done) =>
            ends.push((result) =>
              done(
                result.status === 'succeeded'
                  ? succeed(request, by).then((well) => ({ ...well, ...result }))
                  : { status: 'failed', reason: 'as told', ...result },
              ),
            ),
          )
    const works: string[] = []
    for (let n = 1; n <= count; n++) {
      works.push((await submit()).work)
      await until(() => ends.length === first + n)
    }
    return Object.assign(
      async (n: number, result: Partial<WorkerResult>) => {
        ends[first + n]!(result)
        await finished(works[n]!)
        return marked(ref)
      },
      { works },
    )
  }
  return { succeed, minutes, reading, spare, add, step, marked, together }
}

it('failures in a row rest an Account 10 minutes, twice as long each time up to 160, whatever the reason, and an end the service named, a reading with room or a new login ends that sooner', {
  timeout: 300_000,
}, async (t) => {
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
  for (const [unavailable, state, rest] of [
    ['quota', 'over', 10],
    ['overloaded', 'resting', 20],
    ['signed-out', 'signed-out', 40],
  ] as const) {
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

  // Beside a refused login another failure, or a known return of the quota, ends nothing: a person must see it.
  remove = add('beside/1', { concurrency: 3 })
  const end = await together('beside/1', 3)
  minutes(1)
  assert.deepEqual(await end(0, { unavailable: 'overloaded' }), ['resting', 10])
  assert.deepEqual(await end(1, { unavailable: 'signed-out' }), ['signed-out', 10])
  assert.deepEqual(await end(2, { unavailable: 'quota', quota: reading(100, 30) }), ['signed-out', 10], 'a known return of the quota renews no login')
  remove()

  // Asked for its quota, an overloaded service rests as well.
  let questions = 0
  remove = add('mute/1', { quota: async () => (questions++ === 0 ? { unavailable: 'overloaded' } : { quota: reading(5) }) })
  assert.deepEqual(await step('mute/1'), [false, 'resting', 10])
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
  assert.deepEqual(
    ceilings(),
    { 'spare/1': undefined, 'own/1': 50, 'other/1': 80 },
    'one that can be asked shows its ceiling before it is, one that cannot shows none',
  )
  assert.deepEqual(
    [await step('other/1'), marked('own/1')],
    [
      [true, 'headroom'],
      ['over', 300],
    ],
  )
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
    behave.worker = async (request, ref) => {
      if (ref === 'busy/1') await gate
      return succeed(request, ref)
    }
    const holding = (await submit()).work
    await until(() => work.show(holding)!.steps[0]!.state === 'running')
    const held = (await submit()).work
    await until(() => work.show(held)!.waiting === 'an Account: busy/1 runs 1 of 1 Attempts')
    login = ['the fourth login of the Account']
    wakeLane()
    await until(() => work.show(held)!.status !== 'running')
    assert.deepEqual(
      work.show(held)!.steps[0]!.attempts.map(({ worker }) => worker),
      ['login/1'],
    )
    release()
    await finished(holding)
  } finally {
    release()
  }
  busy()
  remove()

  // A question that changes the login and is refused all the same is not asked again and again.
  asked = 0
  remove = add('turning/1', {
    secrets: async () => {
      t.mock.timers.tick(1)
      return [`login ${asked}`]
    },
    quota: async () => (asked++ < 50 ? { unavailable: 'signed-out' } : { quota: reading(5) }),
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
  minutes(10)
  // When a success between Attempts that ran at once ended the mark of a refused login, a restart keeps that; they end in another order than they began.
  let ends = await together('kept/1', 3)
  minutes(1)
  await ends(2, { unavailable: 'signed-out' })
  minutes(1)
  await ends(1, { status: 'succeeded' })
  minutes(1)
  assert.deepEqual(await ends(0, { unavailable: 'overloaded' }), ['resting', 10])
  minutes(2)
  await restart()
  assert.deepEqual(marked('kept/1'), ['resting', 8])
  // An overloaded answer beside a refused login starts no rest of its own, so the login is tried after a restart.
  minutes(8)
  ends = await together('kept/1', 2)
  await ends(0, { unavailable: 'signed-out' })
  minutes(1)
  assert.deepEqual(await ends(1, { unavailable: 'overloaded' }), ['signed-out', 19])
  await restart()
  assert.deepEqual(marked('kept/1'), ['blind'])

  // The ceiling the row sets holds for an Account without one of its own, in routing and in the list.
  await ctx.fiber.dispose()
  await start(4, [], false, undefined, 'idle/1', ['other'], true, { quotaCeilingPercent: 60 })
  registerWorker('spare/1', ['other'], ['develop.implement'])
  add('row/1', { quota: async () => ({ quota: reading(70, 30) }) })
  assert.deepEqual(await step('row/1'), [false, 'over', 30])
  assert.equal(work.workers().find((worker) => worker.ref === 'row/1')!.quotaCeilingPercent, 60)
})

it('a block of one Account pauses its provider, over time and a restart, until that Account holds another login, works or is out of the settings; no other failure does', {
  timeout: 300_000,
}, async (t) => {
  const { succeed, minutes, add, together, reading, spare } = await accounts(t)
  const block = { unavailable: 'signed-out', blocked: true } as const
  const logins: Record<string, string[]> = { 'blocked/1': ['the first login'], 'blocked/2': ['the login of the second'] }
  const asked: string[] = []
  const account = (ref: string) =>
    add(ref, {
      concurrency: 3,
      secrets: async () => logins[ref]!,
      quota: async () => {
        asked.push(ref)
        return {}
      },
    })
  const both = () => [account('blocked/1'), account('blocked/2')] as const
  const refs = async () => (await finished((await submit()).work)).steps[0]!.attempts.map(({ worker }) => worker)
  const states = (of = 'blocked/') =>
    work
      .workers()
      .filter(({ ref }) => ref.startsWith(of))
      .sort((a, b) => (a.ref < b.ref ? -1 : 1))
      .map(({ state, until }) => (until === undefined ? state : [state, until]))
  const fails = (result: Partial<WorkerResult>) => {
    behave.worker = async (request, by) => (by === 'blocked/1' ? { status: 'failed', reason: 'as told', ...result } : succeed(request, by))
  }
  const restart = async (...registered: string[]) => {
    await ctx.fiber.dispose()
    await start(4, [], false, undefined, 'idle/1', ['other'])
    registerWorker('spare/1', ['other'], ['develop.implement'])
    return registered.map(account)
  }

  for (const unavailable of ['signed-out', 'quota', 'overloaded'] as const) {
    const remove = both()
    // `blocked` counts beside `signed-out` alone.
    fails({ unavailable, blocked: unavailable !== 'signed-out' })
    assert.deepEqual(await refs(), ['blocked/1', 'blocked/2'], unavailable)
    remove.forEach((one) => one())
  }

  // The CLI renews its own login while the blocked Attempt runs: that is the blocked login still.
  let [first, second] = both()
  behave.worker = async (request, by) => {
    if (by !== 'blocked/1') return succeed(request, by)
    logins['blocked/1'] = ['the first login, renewed by its CLI']
    return { status: 'failed', reason: 'as told', ...block }
  }
  asked.length = 0
  assert.deepEqual(await refs(), ['blocked/1', 'spare/1'], 'the second Account of the provider gets no step')
  asked.length = 0
  minutes(3 * 24 * 60)
  assert.deepEqual(
    [await refs(), states(), asked],
    [['spare/1'], ['signed-out', 'paused'], []],
    'time ends no pause, and no Account of the provider is asked for its quota',
  )
  spare()
  assert.match(
    (await finished((await submit()).work)).reason!,
    / blocked\/2 \(paused: the provider blocked blocked\/1, until that Account holds another login, works or is out of the settings\)/,
  )
  registerWorker('spare/1', ['other'], ['develop.implement'])
  logins['blocked/2'] = ['another login of the second']
  assert.deepEqual(await refs(), ['spare/1'], 'another login of another Account ends nothing')
  logins['blocked/1'] = ['the second login']
  behave.worker = succeed
  assert.deepEqual([await refs(), states()], [['blocked/2'], ['blind', 'blind']], 'the one used least recently')

  // A login that changes again without a success is tried after ten minutes.
  // Attempts that began on the blocked login: one that ends well ends no pause, and one that ends later says nothing of the next login.
  second()
  const end = await together('blocked/1', 2)
  second = account('blocked/2')
  minutes(1)
  await end(0, block)
  assert.deepEqual(await end(1, { status: 'succeeded', quota: reading(5) }), ['signed-out'])
  assert.deepEqual(await refs(), ['spare/1'])
  logins['blocked/1'] = ['the third login']
  minutes(11)
  second()
  const late = await together('blocked/1', 3)
  second = account('blocked/2')
  minutes(1)
  await late(0, block)
  logins['blocked/1'] = ['the fourth login']
  minutes(11)
  await late(1, block)
  behave.worker = succeed
  await refs()
  assert.deepEqual(states(), ['blind', 'blind'], 'a second block of the same login does not take in the next one')
  // Another failure between does not make that Attempt one of the next login.
  second()
  fails({ unavailable: 'overloaded' })
  assert.deepEqual(await refs(), ['blocked/1', 'spare/1'])
  second = account('blocked/2')
  await late(2, block)
  minutes(160)
  assert.deepEqual(states(), ['blind', 'blind'])

  // Out of the settings.
  minutes(1)
  second()
  fails(block)
  assert.deepEqual(await refs(), ['blocked/1', 'spare/1'])
  second = account('blocked/2')
  assert.deepEqual([await refs(), states()], [['spare/1'], ['signed-out', 'paused']])
  first()
  assert.deepEqual([await refs(), states()], [['blocked/2'], ['blind']])
  second()

  // The records give the block again: the blocked Account is tried once, and the other waits, whatever that try says, until one works.
  minutes(1)
  await restart('blocked/1', 'blocked/2')
  assert.deepEqual(states(), ['blind', 'paused'])
  asked.length = 0
  for (const unavailable of ['signed-out', 'overloaded', 'quota'] as const) {
    fails({ unavailable, ...(unavailable === 'quota' ? { quota: reading(100, 30) } : {}) })
    assert.deepEqual([await refs(), states(), asked], [['blocked/1', 'spare/1'], ['signed-out', 'paused'], []], unavailable)
    minutes(24 * 60)
    assert.deepEqual(await refs(), ['spare/1'], `it is tried once, also when that try ends ${unavailable}`)
    await restart('blocked/1', 'blocked/2')
    assert.deepEqual(states(), ['blind', 'paused'], unavailable)
  }
  behave.worker = succeed
  minutes(1)
  assert.deepEqual([await refs(), states()], [['blocked/1'], ['blind', 'blind']])
  minutes(1)
  await restart('blocked/1', 'blocked/2')
  assert.deepEqual(states(), ['blind', 'blind'], 'a stored success ends it for the next Host too')

  // A login stored after a restart ends it as well, though the records hold none to compare with.
  minutes(1)
  await restart('blocked/1')
  fails(block)
  assert.deepEqual(await refs(), ['blocked/1', 'spare/1'])
  await restart('blocked/2')
  add('blocked/1', { capabilities: ['other'], secrets: async () => logins['blocked/1']! })
  assert.deepEqual([await refs(), states()], [['spare/1'], ['blind', 'paused']])
  logins['blocked/1'] = ['the fifth login']
  minutes(11)
  assert.deepEqual([await refs(), states()], [['blocked/2'], ['blind', 'blind']])

  // No login can be read when the block is taken in: the one the Attempt began with is no other, and any other ends the pause.
  Object.assign(logins, { 'gone/1': ['the login that goes'], 'gone/2': ['the login of the second'] })
  await restart('gone/1', 'gone/2')
  const ends = (result: Partial<WorkerResult>, left: string[]) => {
    behave.worker = async (request, by) => {
      if (by !== 'gone/1') return succeed(request, by)
      logins['gone/1'] = left
      return { status: 'failed', reason: 'as told', ...result }
    }
  }
  ends(block, [])
  assert.deepEqual([await refs(), await refs()], [['gone/1', 'spare/1'], ['spare/1']])
  logins['gone/1'] = ['the login that goes']
  assert.deepEqual([await refs(), states('gone/')], [['spare/1'], ['signed-out', 'paused']])
  logins['gone/1'] = ['the next login']
  assert.deepEqual([await refs(), states('gone/')], [['gone/2'], ['blind', 'blind']])
  // After a restart the one try finds none; the next time another is stored while it runs, and the step goes on to the second Account.
  const again = async (before: string[], left: string[]) => {
    logins['gone/1'] = before
    minutes(1)
    await restart('gone/1', 'gone/2')
    assert.deepEqual(states('gone/'), ['blind', 'paused'])
    ends({ unavailable: 'signed-out' }, left)
    return refs()
  }
  assert.deepEqual([await again([], []), await refs(), states('gone/')], [['gone/1', 'spare/1'], ['spare/1'], ['signed-out', 'paused']])
  logins['gone/1'] = ['the login after the try']
  assert.deepEqual([await refs(), states('gone/')], [['gone/2'], ['blind', 'blind']])
  assert.deepEqual(
    [await again(['the login after the try'], ['a login stored during the try']), states('gone/')],
    [
      ['gone/1', 'gone/2'],
      ['blind', 'blind'],
    ],
  )

  // A block counts whatever login the lane saw while its Attempt ran, unless that Attempt began before a block that has ended.
  /** Start Attempts of the first Account of a provider, and register the second one beside them. */
  const begin = async (provider: string, count: number) => {
    logins[`${provider}/2`] = ['the login of the second']
    const end = await together(`${provider}/1`, count)
    account(`${provider}/2`)
    minutes(1)
    return end
  }
  /** A provider whose first Account was blocked before a restart, and then began `count` tries. */
  const tries = async (provider: string, count: number) => {
    logins[`${provider}/1`] = ['the login of the block']
    await restart(`${provider}/1`)
    await (await begin(provider, 1))(0, block)
    minutes(1)
    await restart(`${provider}/1`)
    return begin(provider, count)
  }
  const renewed = async (provider: string) => {
    logins[`${provider}/1`] = ['a login stored meanwhile']
    wakeLane()
    await until(() => isDeepStrictEqual(states(`${provider}/`), ['blind', 'blind']))
    minutes(1)
  }
  /** Where the step of the last of these Attempts went, and how the provider stands. */
  const outcome = (provider: string) => [work.show(ending.works.at(-1)!)!.steps[0]!.attempts.map(({ worker }) => worker), states(`${provider}/`)]
  const pausedAgain = (provider: string) => [
    [`${provider}/1`, 'spare/1'],
    ['signed-out', 'paused'],
  ]
  let ending = await tries('try', 1)
  await renewed('try')
  await ending(0, block)
  assert.deepEqual(outcome('try'), pausedAgain('try'), 'the one try after a restart')
  logins['pair/1'] = ['the login that is refused']
  await restart('pair/1')
  ending = await begin('pair', 2)
  await ending(0, { unavailable: 'signed-out' })
  await renewed('pair')
  await ending(1, block)
  assert.deepEqual(outcome('pair'), pausedAgain('pair'), 'beside an Attempt that ended signed out')
  // Of two tries after a restart the first ends signed out, which is no block: the other one's word counts, of the login it leaves.
  ending = await tries('both', 2)
  await ending(0, { unavailable: 'signed-out' })
  await renewed('both')
  await ending(1, block)
  assert.deepEqual(outcome('both'), pausedAgain('both'), 'beside a try that ended signed out')
  ending = await tries('own', 2)
  await ending(0, { unavailable: 'signed-out' })
  logins['own/1'] = ['the login, renewed by the CLI of the second try']
  await ending(1, block)
  behave.worker = succeed
  assert.deepEqual([await refs(), states('own/')], [['spare/1'], ['signed-out', 'paused']])
  ending = await tries('well', 2)
  await ending(0, { unavailable: 'signed-out' })
  await ending(1, { status: 'succeeded' })
  assert.deepEqual(states('well/'), ['blind', 'blind'], 'a success of a try ends the pause')
  // An Attempt older than a block that a success has ended does not bring the pause back, for the next Host neither.
  logins['won/1'] = ['the login of the block']
  await restart('won/1')
  ending = await together('won/1', 2)
  minutes(1)
  await ending(0, block)
  minutes(1)
  logins['won/1'] = ['the login that works']
  behave.worker = succeed
  assert.deepEqual(await refs(), ['won/1'])
  minutes(1)
  await ending(1, block)
  assert.deepEqual(states('won/'), ['blind'])
  minutes(1)
  await restart('won/1', 'won/2')
  assert.deepEqual(states('won/'), ['blind', 'blind'])
})

it('the newest reading of an Account routes, whichever Attempt ends last, and its age counts from when it was taken, the last question or the last quota failure', {
  timeout: 300_000,
}, async (t) => {
  const { minutes, reading, add, step, marked, together } = await accounts(t)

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
  const weekly = (percentUsed: number, resetsIn: number) => ({
    observedAt: reading(0).observedAt,
    windows: { seven_day: reading(percentUsed, resetsIn).windows.five_hour },
  })
  remove = add('newest/1', { concurrency: 3 })
  end = await together('newest/1', 2)
  const lower = weekly(30, 100)
  minutes(1)
  assert.deepEqual(await end(0, { status: 'succeeded', quota: weekly(95, 300) }), ['over', 300])
  assert.deepEqual(await end(1, { status: 'succeeded', quota: lower }), ['over', 300])
  minutes(300)
  assert.deepEqual(
    (await work.report({})).weeks!.filter(({ account }) => account === 'newest/1').map(({ percentUsed }) => percentUsed),
    [30, 95],
  )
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
  assert.deepEqual(
    (await work.report({})).weeks!.filter(({ account }) => account === 'early/1').map(({ resetEarlyBy }) => resetEarlyBy),
    [endedAt],
  )
  removeEarly()
  remove()

  // A reading that a refused login dropped still tells which ones are older: none of them becomes the known one, and a newer one does.
  remove = add('dropped/1', { concurrency: 4 })
  end = await together('dropped/1', 4)
  const older = reading(10, 300)
  minutes(1)
  const dropped = reading(100)
  minutes(1)
  const newer = reading(20, 300)
  minutes(1)
  await end(0, { status: 'succeeded', quota: dropped })
  assert.deepEqual(await end(1, { unavailable: 'signed-out' }), ['signed-out', 10])
  await end(2, { status: 'succeeded', quota: older })
  minutes(10)
  assert.deepEqual(marked('dropped/1'), ['blind'], 'older than the one dropped')
  assert.deepEqual(await end(3, { status: 'succeeded', quota: newer }), ['headroom'], 'newer than the one dropped')
  remove()

  remove()
  // A success that ends the rest of a refused login early is no reason to ask again within the ten minutes.
  asked = 0
  answer = { quota: reading(5, 300) }
  remove = add('ended/1', { concurrency: 2, quota: async () => (asked++, answer) })
  end = await together('ended/1', 2)
  minutes(1)
  await end(0, { unavailable: 'signed-out' })
  minutes(2)
  assert.deepEqual(await end(1, { status: 'succeeded' }), ['blind'])
  assert.deepEqual([await step('ended/1'), asked], [[true, 'blind'], 1])
  remove()
  // A success also takes away the refusal that a question found while that Attempt ran.
  const host = {
    home,
    root: home,
    readiness: { ready: true, rows: [] },
    sandbox: {},
    settings: { pendingRestart: [] },
    schedules: [],
    work,
    tasks: { lists: () => new Map(), knows: () => false },
  }
  const signedOut = async () => (await status(host, 24)).operator.signedOut.items.map(({ account, since }) => [account, since])
  answer = { quota: reading(5, 300) }
  remove = add('late/1', { login: 'late', concurrency: 2, quota: async () => answer })
  end = await together('late/1', 1)
  answer = { unavailable: 'signed-out' }
  minutes(11)
  const since = new Date().toISOString()
  assert.deepEqual((await step('late/1')).slice(0, 2), [false, 'signed-out'])
  assert.deepEqual(await signedOut(), [['late/1', since]])
  minutes(1)
  assert.deepEqual(await end(0, { status: 'succeeded' }), ['blind'])
  assert.deepEqual(await signedOut(), [])
  remove()
})

test('both ideas of a brainstorm can come from one provider: neither waits for another one nor fails when that one is spent', async (t) => {
  t.after(registerWorker('m/1', ['brainstorm.idea', 'brainstorm.synthesis']))
  t.after(registerWorker('n/1', ['brainstorm.idea']))
  behave.worker = async (request, ref) =>
    ref === 'n/1' ? { status: 'failed', reason: 'signed out', unavailable: 'signed-out' } : { status: 'succeeded', text: `Text of ${request.step}.` }
  const view = await finished((await work.submit({ task: { title: 'Idea', goal: 'One provider is left.' }, workflow: 'brainstorm' })).work)
  assert.equal(view.status, 'succeeded', view.reason)
  assert.deepEqual(
    view.steps.map((step) => step.attempts.at(-1)!.worker),
    ['m/1', 'm/1', 'm/1'],
  )
  assert.ok(
    view.steps.some((step) => step.attempts.some((attempt) => attempt.worker === 'n/1')),
    'the other provider was asked',
  )
})

it('a stand-by Worker takes a step only when no regular Worker is left for it', { timeout: 300_000 }, async (t) => {
  await ctx.fiber.dispose()
  await start(3)
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  unregister.worker()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T00:00:00.000Z') })
  const succeed = behave.worker
  const run = async () => finished((await submit()).work)
  const attempts = (view: WorkView) => view.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.unavailable])
  // The stand-by is registered first, so neither the last use nor the order of registration favours the regular one.
  const standby = registerWorker('second/1', ['brainstorm.idea', 'brainstorm.synthesis'], ['develop.implement'])

  const alone = await run()
  assert.deepEqual([alone.status, attempts(alone)], ['succeeded', [['second/1', undefined]]], 'a capability only a stand-by offers is admitted and carried')
  assert.deepEqual(
    work.workers().map((worker) => [worker.capabilities, worker.standby]),
    [[['brainstorm.idea', 'brainstorm.synthesis'], ['develop.implement']]],
  )

  const regular = registerWorker('first/1')
  for (const _ of [1, 2, 3]) assert.deepEqual(attempts(await run()), [['first/1', undefined]], 'the regular Worker takes every Work in a row')

  // A busy regular Worker is waited for, though a Slot and the stand-by are free.
  let release = () => {}
  const gate = new Promise<void>((open) => {
    release = open
  })
  behave.worker = async (request, ref) => {
    await gate
    return request.produces === 'text' ? { status: 'succeeded', text: 'An idea.' } : succeed(request, ref)
  }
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
  } finally {
    release()
  }

  for (const [unavailable, state] of [
    ['overloaded', 'resting'],
    ['quota', 'over'],
    ['signed-out', 'signed-out'],
  ] as const) {
    behave.worker = async (request, ref) => (ref === 'first/1' ? { status: 'failed', reason: unavailable, unavailable } : succeed(request, ref))
    const moved = await run()
    assert.deepEqual(
      [moved.status, attempts(moved)],
      [
        'succeeded',
        [
          ['first/1', unavailable],
          ['second/1', undefined],
        ],
      ],
      'the same Work goes on with the stand-by',
    )
    behave.worker = succeed
    assert.equal(work.workers().find((worker) => worker.ref === 'first/1')!.state, state)
    assert.deepEqual(attempts(await run()), [['second/1', undefined]], `while the regular Worker is ${state} the stand-by is asked at once`)
    t.mock.timers.tick(10 * 60_000)
    assert.deepEqual(attempts(await run()), [['first/1', undefined]], `no longer ${state}, the regular Worker is chosen again`)
  }

  // A text too long for one Account is too long for every Account of its provider: the step goes to another provider.
  behave.worker = async (request, ref) =>
    ref.startsWith('first/') ? { status: 'failed', reason: 'the text is too long', unavailable: 'too-long' } : succeed(request, ref)
  const sibling = registerWorker('first/2')
  const moved = await run()
  assert.deepEqual(
    attempts(moved),
    [
      ['first/2', 'too-long'],
      ['second/1', undefined],
    ],
    moved.reason,
  )
  standby()
  regular()
  sibling()
  behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}.` })
  // By default a pool asks for one report of each regular provider, and of stand-by ones only when those are fewer than its `min`.
  const rest = ['research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']
  const pool = [registerWorker('a/1', ['research.investigate', ...rest]), registerWorker('c/1', ['other'], ['research.investigate'])]
  const wrote = async (goal: string) => {
    const { work: id } = await work.submit({
      workflow: 'research',
      project: 'named',
      task: { title: 'Question', goal, decides: 'A course', evidence: 'Pages' },
    })
    return (await finished(id)).steps.flatMap((step) => (step.id.endsWith('.report') ? [step.writer] : [])).sort()
  }
  assert.deepEqual(await wrote('One regular provider.'), ['a/1', 'c/1'])
  pool.push(registerWorker('b/1', ['research.investigate']))
  assert.deepEqual(await wrote('Two regular providers.'), ['a/1', 'b/1'])
  pool.forEach((remove) => remove())

  await ctx.fiber.dispose()
  await start()
  assert.deepEqual(
    attempts(work.show(moved.id)!),
    [
      ['first/2', 'too-long'],
      ['second/1', undefined],
    ],
    'a restarted Host reads the record',
  )
})

test('brainstorm stores three texts, supplies ordered inputs and pinned Project Memory without a repository or Check', async (t) => {
  unregister.check()
  t.after(() => {
    unregister.check = registerCheck()
  })
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memoryFile, 'Pinned prose Memory.\n')
  t.after(() => rmSync(memoryFile, { force: true }))
  const caps = ['brainstorm.idea', 'brainstorm.synthesis']
  await assert.rejects(
    work.submit({ task: { title: 'Idea', goal: 'No idea Worker.' }, workflow: 'brainstorm' }),
    refused(/no Worker with brainstorm.idea is ready/),
  )
  const ideaOnly = registerWorker('idea-only', ['brainstorm.idea'])
  try {
    await assert.rejects(
      work.submit({ task: { title: 'Idea', goal: 'No synthesis Worker.' }, workflow: 'brainstorm' }),
      refused(/no Worker with brainstorm.synthesis is ready/),
    )
  } finally {
    ideaOnly()
  }
  const remove = registerWorker('prose/1', caps)
  t.after(remove)
  behave.worker = async (request) => {
    writeFileSync(memoryFile, 'Changed after admission.\n')
    // A change a Worker returns for a text step is never recorded: the Work has no candidate, as asserted below.
    return {
      status: 'succeeded',
      text: `Text of ${request.step}.`,
      change: { repository: repo, commit: 'f'.repeat(40), tree: 'e'.repeat(40) },
      log: 'a log',
      prompt: 'a prompt',
      usage: { outputTokens: 10 },
    }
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
  assert.deepEqual(
    seen.worker.map((r) => r.step),
    ['idea-a', 'idea-b', 'synthesis'],
  )
  for (const r of seen.worker) {
    assert.equal('base' in r, false)
    assert.equal('check' in r, false)
    assert.equal(r.produces, 'text')
    assert.equal(r.memory, 'Pinned prose Memory.\n')
    assert.ok(r.stepInstructions)
    assert.match(r.instructions, /title:\nIdea\n\ngoal:\nChoose a course\./)
  }
  assert.deepEqual(
    seen.worker.map((r) => r.inputs),
    [
      [],
      [],
      [
        { step: 'idea-a', text: 'Text of idea-a.' },
        { step: 'idea-b', text: 'Text of idea-b.' },
      ],
    ],
  )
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

/** What `research.list` says of the Works of this Host: each Work with its Project and its topic. */
const researchBy = async (filter: Partial<Input<'research.list'>>) => {
  const store = { fields: () => undefined, keep: async () => {}, handled: () => undefined, overdueMs: Infinity }
  const { results } = await listResearch(work.facts().works, ctx.artifacts, store, operations['research.list'].params.parse(filter))
  return results.map(({ work: id, project, topic }) => [id, project, topic])
}
const everyResearchStep = ['research.investigate', 'research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']

test('a research keeps the topic it was given, also after a restart; the topic is part of the request, and one without a topic is the request it was', async (t) => {
  t.after(registerWorker('pages/1', everyResearchStep))
  const task = { title: 'Mulch', goal: 'Which mulch keeps water?', decides: 'What is bought.', evidence: 'Measurements.' }
  const ask = (more: object) => work.submit({ workflow: 'research', project: 'named', task, reports: 1, ...more })
  const count = work.counts().total
  await assert.rejects(ask({ project: undefined, topic: 'soil' }), refused(/^topic: .*project/))
  assert.equal(work.counts().total, count)
  const { params } = operations['work.submit']
  for (const topic of ['Soil', 'soil water', '../soil', 'a'.repeat(101)])
    assert.equal(params.safeParse({ workflow: 'research', project: 'named', task, topic }).success, false, topic)

  const [plain, soil, water] = [await ask({}), await ask({ topic: 'soil' }), await ask({ topic: 'water' })]
  assert.equal(new Set([plain.work, soil.work, water.work]).size, 3, 'another topic is another request')
  const asked = { project: 'named', task, workflow: 'research', reports: 1 }
  assert.equal(plain.key, hashDomain('system.work.key/v1', asked))
  const admittedOf = (id: string) => work.facts().works.find(({ view }) => view.id === id)!.events[0] as unknown as Record<string, unknown>
  assert.equal(admittedOf(plain.work).request, hashDomain('system.work.request/v1', asked))
  assert.equal('topic' in admittedOf(plain.work), false)
  assert.deepEqual([(await ask({ topic: 'soil' })).work, (await ask({ topic: 'soil' })).duplicate], [soil.work, true])
  // A key in the form of a Schedule names another topic: the one given goes first.
  const keyed = await ask({ topic: 'soil', key: 'schedule/daily/1' })
  await assert.rejects(ask({ topic: 'water', key: 'schedule/daily/1' }), refused(/already admitted Work .* for a different request/))
  await assert.rejects(ask({ key: 'schedule/daily/1' }), refused(/already admitted Work .* for a different request/))
  for (const { work: id } of [plain, soil, water, keyed]) await finished(id)

  await ctx.fiber.dispose()
  await start()
  assert.deepEqual((await researchBy({ topic: 'soil' })).toSorted(), [keyed.work, soil.work].map((id) => [id, 'named', 'soil']).toSorted())
  assert.deepEqual(await researchBy({ topic: 'daily' }), [])
  assert.deepEqual(
    (await researchBy({ project: 'named' })).find(([id]) => id === plain.work),
    [plain.work, 'named', undefined],
  )
})

test('a prose Work is admitted for a Project that has only its directory in the Host home, made while the Host serves; what is no such directory is refused, with the Projects there are', async (t) => {
  t.after(registerWorker('prose/1', ['brainstorm.idea', 'brainstorm.synthesis']))
  behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}.` })
  const projects = join(home, 'projects')
  rmSync(projects, { recursive: true, force: true })
  t.after(() => rmSync(projects, { recursive: true, force: true }))
  const ask = (project: string) => work.submit({ workflow: 'brainstorm', project, task: { title: 'Beds', goal: 'Name one.' } })
  const count = work.counts().total
  await assert.rejects(ask('garden'), refused(/^the Project garden is not there: .*; there are: named, stranger, third-repo$/))
  mkdirSync(join(projects, 'garden'), { recursive: true })
  symlinkSync(join(projects, 'garden'), join(projects, 'link'))
  for (const name of ['../projects/garden', 'link']) await assert.rejects(ask(name), refused(/ is not there: .*; there are: garden, named, /), name)
  // What reads a repository takes a workspace alone.
  await assert.rejects(submit({ repository: join(projects, 'garden') }), refused(/is not a (git repository|workspace of this Host)/))
  assert.equal(work.counts().total, count)

  writeFileSync(join(projects, 'garden', 'memory.md'), 'The beds are raised.\n')
  const idea = await finished((await ask('garden')).work)
  assert.deepEqual([idea.status, idea.project, await read(idea.memory)], ['succeeded', 'garden', 'The beds are raised.\n'], idea.reason)
})

test('a prose step fails on missing, blank or oversized text', async (t) => {
  const remove = registerWorker('prose/1', ['brainstorm.idea', 'brainstorm.synthesis'])
  t.after(remove)
  for (const [text, reason] of [
    [undefined, /without writing anything/],
    [' \n\t', /without writing anything/],
    ['é'.repeat(128 * 1024 + 1), /256 KiB/],
  ] as const) {
    behave.worker = async () => ({ status: 'succeeded', text })
    const view = await finished((await work.submit({ task: { title: 'Text', goal: `Invalid text ${nextSerial()}` }, workflow: 'brainstorm' })).work)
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

test('a submission that does not fit is refused with the reason, and nothing is recorded for it', async (t) => {
  for (const ref of ['a/1', 'b/1']) t.after(registerWorker(ref, [...everyResearchStep, 'investigate.report', 'brainstorm.idea', 'brainstorm.synthesis']))
  const criterion = { id: 'add-file', requirement: 'Add the file.' }
  const develop = (fields: object) => ({ workflow: 'development', repository: repo, task: { ...taskObject('Refuse it.'), ...fields } })
  const question = { title: 'Question', goal: 'Read files', decides: 'A course', evidence: 'A passage' }
  const investigate = (over: object) => ({ workflow: 'investigate', repository: repo, task: question, ...over })
  const research = (over: object) => ({ workflow: 'research', project: 'named', task: question, ...over })
  const idea = { title: 'Idea', goal: 'One' }
  const misfit = /branch: .*<type>\/<description>.*feat.*release/
  const count = work.counts().total
  for (const [asked, reason] of [
    [
      { ...develop({}), task: { title: ' ', acceptance: [criterion, criterion, { ...criterion, id: 'Not slug' }] } },
      /^(?=.*goal: missing)(?=.*title: empty)(?=.*acceptance\[1\]\.id: repeated)(?=.*acceptance\[2\]\.id: not a slug).*Declared fields: title \(line, required\), .*acceptance \(criteria, required\)/s,
    ],
    [develop({ title: 'Two\nlines' }), /title: not one line/],
    [develop({ constraints: [] }), /constraints: empty/],
    [develop({ acceptance: [{ ...criterion, extra: true }] }), /acceptance\[0\]\.extra: not a field/],
    [develop({ branch: 'unknown/name' }), misfit],
    [develop({ branch: 'feat/two--parts' }), misfit],
    [develop({ branch: `feat/${'a'.repeat(51)}` }), misfit],
    [develop({ repairs: 'w-unknown', branch: 'fix/repair' }), /branch:.*repairs/],
    [develop({ review: 'three' }), /review: expected none, one or two/],
    [develop({ review: 2 }), /review: expected none, one or two/],
    [develop({ repairs: 'w-unknown', review: 'none' }), /review: cannot be given with repairs; .*opened the pull request/],
    [{ workflow: 'brainstorm', task: { ...idea, review: 'none' } }, /review: not a field/],
    [{ workflow: 'brainstorm', task: { ...idea, branch: 'docs/prose' } }, /branch: not a field/],
    [{ workflow: 'brainstorm', task: idea, reports: 3 }, /^reports: the Workflow brainstorm has no pool/],
    [research({ reports: 0 }), /^reports: expected a whole number from 1 to 100/],
    [research({ reports: 2.5 }), /^reports: expected a whole number from 1 to 100/],
    [research({ project: undefined, repository: repo }), /changes no repository/],
    [investigate({ repository: undefined }), /reads a repository.*repository.*required/],
    [investigate({ repository: unapproved }), /is not a workspace of this Host/],
    [investigate({ ref: 'no-such-ref' }), /ref no-such-ref names no commit/],
    [investigate({ project: 'named' }), /project cannot be given together with repository/],
    [
      investigate({ repository: undefined, project: 'absent' }),
      /the Project absent is not a workspace of this Host, and investigate reads .*workspaces in the work row.*; there are: named/,
    ],
    [{ ...develop({}), repository: undefined, project: 'named' }, /^repository is required for the Workflow development$/],
    [investigate({ task: idea }), /decides: missing; evidence: missing/],
  ] as [Parameters<typeof work.submit>[0], RegExp][])
    await assert.rejects(work.submit(asked), refused(reason), String(reason))
  // A branch with the name of a type leaves no room for one below it.
  await git(repo, ['branch', 'chore'])
  try {
    await assert.rejects(
      work.submit(develop({ branch: 'chore/some-words' }) as Parameters<typeof work.submit>[0]),
      refused(/branch:.*`?chore`?.*cannot hold chore\/\.\.\./),
    )
  } finally {
    await git(repo, ['branch', '-D', 'chore'])
  }
  assert.equal(work.counts().total, count)
  const longest = await finished((await submit({ task: { ...taskObject('Accept 50 characters.'), branch: `feat/v2.words-3${'a'.repeat(40)}` } })).work)
  assert.equal(longest.status, 'succeeded', longest.reason)
})

test('a publication that is pending at a start waits until every row is mounted, and asks a Worker registered last for its login values', {
  timeout: 300_000,
}, async (t) => {
  const remote = await gitHost(t)
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  const credential = 'made-up-late-login-value-1234567890'
  const next = async (allMounted: boolean) => {
    await ctx.fiber.dispose()
    await start(undefined, [], true, undefined, 'fake/1', undefined, allMounted)
  }
  const late = () =>
    work.registerWorker({
      ref: 'late/login',
      runtime: 'fake',
      capabilities: ['unused'],
      secrets: async () => [credential],
      run: async () => ({ status: 'failed' }),
    })
  const said: string[] = []
  const write = process.stderr.write.bind(process.stderr)
  t.mock.method(process.stderr, 'write', ((text: string, ...rest: []) => {
    said.push(String(text))
    return write(text, ...rest)
  }) as typeof process.stderr.write)
  behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`, credential) })
  await next(true)
  late()
  const { work: id } = await submit()
  await publication(id)
  // As if the Host was killed before it recorded the try: the next one finds the publication pending as it starts.
  const works = ctx.storageDomain.get('system_work')!.table('work')
  const record = works.get(id) as WorkRecord
  await works.put(id, { ...record, events: record.events.filter((event) => event.type !== 'published') } as never)
  await next(false)
  await assert.rejects(work.publish(id), refused(/once every row .* is mounted/))
  await new Promise((done) => setTimeout(done, 100))
  assert.equal(work.show(id)!.publication?.attempts.length ?? 0, 0)
  late()
  work.rowsMounted()
  const { attempts } = (await publication(id)).publication!
  assert.match(attempts[0]!.reason!, /changes.*late\/login.*replace/)
  assert.equal(attempts[0]!.reason!.includes(credential), false)
  assert.equal(await resolve(remote, `refs/heads/system/${id}`), undefined)
  assert.deepEqual(
    said.filter((line) => line.includes('publishing')),
    [],
    'waiting is no failure to report',
  )
})

test('repositoryPaths maps a path of the machine wherever it stands and leaves a path in the repository, a tag and a URL', () => {
  const out = '[path outside repository]'
  const machine = [homedir(), tmpdir()]
  for (const root of machine) {
    for (const [before, after] of [
      ['**', '**'],
      ['a,', ''],
      ['ran;', ''],
      ['|', '|'],
      ['file://', ''],
      ['at ', ''],
    ]) {
      assert.equal(repositoryPaths(`${before}${root}/x/y${after}`, []), `${before}${out}${after}`, `${before}${root}`)
    }
  }
  assert.equal(
    repositoryPaths(
      `${join(scratch, 'repo')}/a.ts and ${join(scratch, 'w')}/b.ts`,
      ['Your working directory is ' + join(scratch, 'w') + '.\n'],
      join(scratch, 'repo'),
    ),
    'a.ts and b.ts',
  )
  // The path of the repository or of an Attempt's directory ends where its last name does: a directory beside it is outside, whatever stands before it.
  for (const root of [join(scratch, 'repo'), join(homedir(), 'repo'), '/srv/repo'])
    for (const [text, shown] of [
      [`${root}-feat/a.ts`, out],
      [`${root}.git/a`, out],
      [`${root}_2`, out],
      [`(${root}~old)`, `(${out})`],
      [`in ${root}.`, 'in ..'],
      [`**${root}**, ${root}:`, '**.**, .:'],
      [`_${root}_`, '_._'],
      [`${root}/a.ts`, 'a.ts'],
      ...['-I', '-', '~', '2>', '<a>', ')', 'file://', 'https://example.org'].map((before) => [`${before}${root}-feat/x.h, b`, `${before}${out}, b`]),
      [`**${root}-feat/x**.`, `**${out}**.`],
    ])
      for (const [prompts, repository] of [
        [[], root],
        [[`Your working directory is ${root}.\n`], undefined],
      ] as const)
        assert.equal(repositoryPaths(text!, [...prompts], repository), shown, text)
  assert.equal(
    repositoryPaths('-I/srv/repo/w-2/a.h', ['Your working directory is /srv/repo/w.\n'], '/srv/repo'),
    '-Iw-2/a.h',
    'beside the directory of an Attempt, and in the repository',
  )
  assert.equal(repositoryPaths('https://example.org/a/b', []), 'https://example.org/a/b')
  assert.equal(repositoryPaths(`https://example.org${tmpdir()}/b`, []), `https://example.org${tmpdir()}/b`)
  // A path that is under neither directory of the machine.
  for (const [text, shown] of [
    ['**/srv/data/x**', `**${out}**`],
    ['**/srv/data/x** and **b**', `**${out}** and **b**`],
    ['**/srv/data/x is gone**.', `**${out} is gone**.`],
    ['**/srv/data/**', `**${out}**`],
    ['*/srv/data/x*', `*${out}*`],
    ['__/srv/data/x__', `__${out}__`],
    ['_/srv/my_data/x_', `_${out}_`],
    ['~~/srv/data/x~~', `~~${out}~~`],
    ['**_/srv/data/x_**', `**_${out}_**`],
    // What follows the word of the path decides nothing: a longer closing run, one in two steps, a glob in a code span.
    ['**/srv/a and *b***', `**${out} and *b***`],
    ['*/srv/a and **b***', `*${out} and **b***`],
    ['***/srv/a** b*', `***${out}** b*`],
    ['**/srv/data (old)/**', `**${out} (old)/**`],
    ['**/srv/a and /srv/b/**', `**${out} and ${out}`],
    ['**/srv/a holds the `**/*.ts` files**', `**${out} holds the \`**/*.ts\` files**`],
    ['**/srv/a: `src/**/x` is read**', `**${out}: \`src/**/x\` is read**`],
    ['*/srv/a and `*.ts`*', `*${out} and \`*.ts\`*`],
    ['***/srv/***', `***${out}***`],
    ['_/srv/*.ts_', `_${out}_`],
    ['**/srv/a*/b_/x**.', `**${out}**.`],
    // A glob that neither the word itself nor an opening backtick right before it shows.
    ['**/tests/a.ts', `**${out}`],
    ['**/a.ts,**/b.ts', `**${out},**${out}`],
    ['`src/a **/tests/b.ts`', `\`src/a **${out}\``],
    ['`_/a`', `\`_${out}\``],
    ['`***/a`', `\`***${out}\``],
    ['`*-*-* */2:00`', `\`*-*-* *${out}\``],
    ['``a ` **/b.ts``', `\`\`a \` **${out}\`\``],
    ['```\n**/a.ts\n```', `\`\`\`\n**${out}\n\`\`\``],
    // The text around the word decides nothing: a stray or closing backtick, or a block of code on either side.
    ...[
      'a `\n\n',
      'a `\r\n\r\n',
      '- a `\n  - ',
      '1. a `\n2. ',
      '# a `\n# ',
      '| a ` |\n|',
      '| a ` | ',
      '> a `\n> ',
      '> a `\n\n',
      'a `\n---\n',
      '```\nx\n```\na `\n',
      'a \\` ',
      'a \\`',
      'a `` ',
      '`a` ',
      '`a`',
      '(`a`',
      ...['# x', 'x\n\ny', '- x'].map((inside) => `\`\`\`\n${inside}\n\`\`\`\n`),
    ].flatMap((before) =>
      ['**', '*', '_', '~~'].map((mark) => [
        `${before}${mark}/srv/a${mark} \`b\`\n\`\`\`\nx\n\`\`\``,
        `${before}${mark}${out}${mark} \`b\`\n\`\`\`\nx\n\`\`\``,
      ]),
    ),
    ['|/srv/data/x|/srv/y|', `|${out}|${out}|`],
    ['|**/srv/data/x**|', `|**${out}**|`],
    ['<td>/srv/data/x</td>', `<td>${out}</td>`],
    ['<a href="/srv/data/x">/srv/y</a>', `<a href="${out}">${out}</a>`],
    ['a,/srv/data/x', `a,${out}`],
    ['https://example.org|/srv/data/x', `https://example.org|${out}`],
    ['ran;/srv/data/x', `ran;${out}`],
    ['{/srv/data/x}', `{${out}}`],
    ['{/srv/data/x,/srv/y}', `{${out},${out}}`],
    ...[...' "\'`(=:[{,;|&“‘«„–—'].map((mark) => [`a${mark}/srv/data/x`, `a${mark}${out}`]),
    ['a&&/srv/data/x', `a&&${out}`],
    ['`**/tests/a=/srv/data/x`', `\`**/tests/a=${out}\``],
    ['https://example.org/a,/b?q=/srv/data/x', `https://example.org/a,/b?q=${out}`],
  ])
    assert.equal(repositoryPaths(text!, []), shown, text)
  for (const text of [
    '<details>a</details>',
    '<b>a</b>/c',
    'a <br/> b',
    'https://example.org/a,/b;/c',
    'https://example.org/*/b',
    'https://example.org/a{/b}',
    '//example.org/a,/b',
    'src/a.ts',
    './src/a.ts',
    '../a.ts',
    '~/a and **~/b**',
    'packages/*/src',
    'packages/<name>/src',
    'packages/{work,host}/src',
    'packages/work{,/tests}/a',
    'app/[id]/page.ts',
    '@/a',
    '"**/dist/**"',
    '*/src/*.ts',
    '**/*.ts',
    '**/dir/**',
    '**/tests/**/a.ts',
    'src/**/x/**',
    '*/src/**',
    '{/* a */}',
    '~/notes~ b',
    'a 2>/dev/null </dev/null',
    '`**/tests/a.ts` and `src/**`',
    '`**/src/dir/**`',
    'a `*/a.ts` (`*/a.ts`), [``**/a.ts``]',
  ])
    assert.equal(repositoryPaths(text, []), text)
  // Neither many openers nor one long line may hold the Host's one thread: work that is not linear in these takes minutes.
  const began = performance.now()
  for (const part of [
    '**/a ',
    '*/a ',
    '_/a',
    '|/a',
    '{,/a',
    '<a>/b',
    '//',
    '*',
    '**/a\n',
    ',/a',
    '*/',
    '/*',
    '(**/a',
    '[**/a',
    '=**/a',
    '*/a(',
    '`**/a',
    '`(**/a',
    '\n',
  ])
    repositoryPaths(part.repeat(300_000), [])
  assert.ok(performance.now() - began < 30_000, 'the time grows with the text and no faster')
})

test('a replay is never published, whatever the workspace names, and a review or a repair cannot be one', { timeout: 300_000 }, async (t) => {
  const remote = await gitHost(t)
  behave.worker = async (request) => ({
    status: 'succeeded',
    change: await change(request.base!, `${request.work}.txt`),
    report: { ...report, criteria: [{ id: 'add-file', status: 'met', evidence: 'x.txt:1' }] },
  })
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
  assert.deepEqual(
    github()
      .calls.slice(calls)
      .filter((call: any) => JSON.stringify(call.args).includes(done.id)),
    [],
    'the git host is not asked about it',
  )
  assert.equal(github().prs.length, opened + 1, `only the control ${control.id} has a pull request`)
  assert.equal(done.publication?.attempts.length, 0)
  assert.equal(done.publication?.reason, 'no pull request is opened because the Work is a replay')
  await assert.rejects(work.publish(done.id), refused(/replay is never published/))
  t.after(registerWorker('prose/1', ['brainstorm.idea', 'brainstorm.synthesis']))
  behave.worker = async () => ({ status: 'succeeded', text: 'An idea.' })
  const prose = await finished((await work.submit({ workflow: 'brainstorm', task: { title: 'Idea', goal: 'One' }, replay: 'x' })).work)
  await assert.rejects(work.publish(prose.id), refused(/^a replay is never published$/))
  assert.equal(github().prs.length, opened + 1)

  await assert.rejects(
    work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair.'), repairs: control.id }, replay: 'x' }),
    refused(/replay:.*repair/),
  )
  await assert.rejects(work.submit({ workflow: 'review', task: { title: 'Review.', reviews: control.id }, replay: 'x' }), refused(/replay:.*review/))
})

it('the report asks the git host once for a repository and stores nothing', {
  timeout: 300_000,
}, async (t) => {
  await gitHost(t)
  behave.worker = async (request) => ({
    status: 'succeeded',
    change: await change(request.base!, `${request.work}.txt`),
    report: { ...report, criteria: [{ id: 'add-file', status: 'met', evidence: 'x.txt:1' }] },
    usage: { inputTokens: 7, outputTokens: 3 },
  })
  const first = await publication((await submit()).work)
  const since = first.admittedAt
  const second = await publication((await submit()).work)
  const repair = await publication(
    (
      await work.submit({
        workflow: 'development',
        repository: repo,
        task: { ...taskObject('Repair the first.'), title: 'Repair the first.', repairs: first.id },
      })
    ).work,
  )
  assert.equal(repair.repairs, first.id)
  // Earlier tests moved the clock: the period ends with the repair.
  const period = { since, until: new Date(Date.parse(repair.admittedAt) + 1).toISOString() }
  setGithub((s) => {
    s.prs.find((p: any) => p.number === second.publication!.number).state = 'MERGED'
    s.prs.find((p: any) => p.number === second.publication!.number).mergedAt = '2026-12-05T00:00:00Z'
  })
  const puts: unknown[] = []
  const put = ctx.artifacts.putText
  ctx.artifacts.putText = (input) => {
    puts.push(input)
    return put(input)
  }
  const reads: unknown[] = []
  const read = ctx.artifacts.readText
  ctx.artifacts.readText = (...input: Parameters<typeof read>) => {
    reads.push(input)
    return read(...input)
  }
  t.after(() => {
    ctx.artifacts.putText = put
    ctx.artifacts.readText = read
  })
  const listed = (await every()).map((one) => one.id)
  reads.length = 0
  const events = () => listed.map((id) => [id, work.show(id)!.events])
  const before = events()
  const calls = () => github().calls.length
  const viewed = calls()
  const result = await work.report(period)
  assert.deepEqual(
    [calls() - viewed, puts.length, reads.length, events()],
    [1, 0, 0, before],
    'one call of the git host for two pull requests, no Task read, and no event or Artifact written',
  )
  assert.equal(result.works.total, 3)
  assert.deepEqual(result.pullRequests, {
    recorded: 2,
    open: 1,
    merged: 1,
    closed: 0,
    mergedWithoutRepair: 1,
    mergedRepairedInside: 0,
    repairWorks: 1,
    repairsPerPullRequest: 0.5,
    unknown: [],
  })
  assert.deepEqual([result.acceptedOutcomes.count, result.acceptedOutcomes.inputTokens], [1, 7])
  // Bounds: a Work is in the period by its admission time.
  const unasked = calls()
  assert.deepEqual((await work.report({ ...period, since: repair.admittedAt })).works.byWorkflow, { development: 1 })
  assert.equal(calls() - unasked, 0, 'the git host is read only for the pull requests of the period, and this one holds none')
  assert.equal((await work.report({ ...period, until: repair.admittedAt })).works.total, result.works.total - 1, 'the end of the period is excluded')
  assert.equal((await work.report({ until: '2000-01-01T00:00:00Z' })).works.total, 0)

  // A group keeps its repairs whatever the period: the repair is admitted after the end, and the merged pull request still holds it.
  setGithub((s) => {
    const pr = s.prs.find((p: any) => p.number === first.publication!.number)
    pr.state = 'MERGED'
    pr.mergedAt = '2026-12-04T00:00:00Z'
  })
  const cut = await work.report({ since, until: repair.admittedAt })
  assert.equal(cut.works.total, 2, 'the repair is not a Work of the period')
  assert.deepEqual(cut.pullRequests, {
    recorded: 2,
    open: 0,
    merged: 2,
    closed: 0,
    mergedWithoutRepair: 1,
    mergedRepairedInside: 0,
    repairWorks: 1,
    repairsPerPullRequest: 0.5,
    unknown: [],
  })
  assert.deepEqual([cut.acceptedOutcomes.count, cut.acceptedOutcomes.inputTokens], [2, 21], 'the repair costs into the accepted outcome of the first Work')
  // A repair in the period whose first Work is before it is in the Works and in no group.
  const late = await work.report({ since: second.admittedAt, until: period.until })
  assert.equal(late.works.total, 2)
  assert.deepEqual([late.pullRequests.recorded, late.pullRequests.repairWorks, late.pullRequests.unknown], [1, 0, []])
})

test('each lane of a pool goes to an able Account no other lane has, of an unused provider first, and the pool needs `min` reports, of any provider', {
  timeout: 300_000,
}, async (t) => {
  await ctx.fiber.dispose()
  await start(6)
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  t.after(registerWorker('steps/1', ['research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']))
  const task = (title: string) => ({ title, goal: 'Outside sources', decides: 'A course', evidence: 'Opened pages' })
  type Account = string | (Partial<Worker> & { ref: string; answer?: WorkerResult })
  const out = (unavailable: 'quota' | 'signed-out' | 'overloaded'): WorkerResult => ({ status: 'failed', reason: unavailable, unavailable })
  let number = 0
  /** One research over these Accounts: which wrote a report, in name order, what the synthesis read, and which were asked. */
  const research = async (accounts: Account[], reports?: number, before = async () => {}) => {
    const asked: string[] = []
    const removes: (() => void)[] = []
    const register = (one: Account): void => {
      const { answer, ...worker } = typeof one === 'string' ? ({ ref: one } as Exclude<Account, string>) : one
      removes.push(
        work.registerWorker({
          runtime: 'fake',
          capabilities: ['research.investigate'],
          ...worker,
          run: async (request) => (asked.push(worker.ref), answer ?? { status: 'succeeded', text: `Report ${request.step}` }),
        }),
      )
    }
    accounts.forEach(register)
    behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}` })
    seen.worker = []
    try {
      await before()
      const receipt = await work.submit({
        key: `schedule/lanes/${++number}`,
        workflow: 'research',
        project: 'named',
        task: task(`Lanes ${number}`),
        ...(reports === undefined ? {} : { reports }),
      })
      const view = await finished(receipt.work)
      const lanes = view.steps.filter((step) => step.id.endsWith('.report'))
      return {
        view,
        lanes,
        asked: asked.sort(),
        wrote: lanes.flatMap((step) => step.attempts.filter((one) => one.status === 'succeeded').map((one) => one.worker!)).sort(),
        read: seen.worker
          .find((request) => request.work === view.id && request.step === 'synthesis')
          ?.inputs?.map((one) => one.step)
          .sort(),
      }
    } finally {
      removes.forEach((remove) => remove())
    }
  }
  const succeeded = (run: Awaited<ReturnType<typeof research>>, wrote: string[], reason?: RegExp) => {
    assert.equal(run.view.status, 'succeeded', run.view.reason)
    assert.deepEqual(run.wrote, wrote)
    assert.deepEqual(
      run.read,
      wrote.map((ref) => `${ref}.citations`),
      'the synthesis reads each checked report under the name of who wrote it',
    )
    if (reason === undefined) assert.equal(run.view.reason, undefined)
    else assert.match(run.view.reason!, reason)
  }

  await t.test('two reports of one provider beside two others', async () => {
    const four = await research(['a/1', 'b/1', 'c/1', 'c/2'], 4)
    succeeded(four, ['a/1', 'b/1', 'c/1', 'c/2'])
    for (const step of four.view.steps.filter((step) => step.id.endsWith('.citations'))) {
      const report = four.lanes.find((lane) => lane.id === step.id.replace('citations', 'report'))!
      assert.equal(step.writer, report.attempts[0]!.worker, 'a later step of the lane says who wrote its report')
      assert.deepEqual(
        seen.worker.find((request) => request.step === step.id)!.inputs?.map((one) => one.step),
        [`${step.writer}.report`],
        'the citation check labels passages by who wrote them',
      )
    }
  })
  for (const unavailable of ['quota', 'signed-out', 'overloaded'] as const)
    await t.test(`an Account that ends ${unavailable} is replaced, also by one of a provider that has a report`, async () => {
      const run = await research(['a/1', { ref: `b-${unavailable}/1`, answer: out(unavailable) }, 'c/1', 'c/2'])
      succeeded(run, ['a/1', 'c/1', 'c/2'])
      assert.deepEqual(run.lanes.map((step) => step.attempts.length).sort(), [1, 1, 2], 'the lane goes on in the same Work')
    })
  await t.test('one report is enough where one is asked for or left, and only then', async () => {
    succeeded(await research(['a/1'], 1), ['a/1'])
    succeeded(await research(['a/1', 'b/1'], 1), ['a/1'])
    succeeded(
      await research(['a/1', { ref: 'b/1', answer: { status: 'failed', reason: 'no page opened' } }], 2),
      ['a/1'],
      /^the pool reports went on with 1 of 2 reports, 1 missing: reports-2$/,
    )
    await assert.rejects(
      research(['a/1']),
      refused(/^the pool reports needs 2 Accounts with research\.investigate; this Host has 1: a\/1; for one report, ask with reports: 1$/),
    )
    await assert.rejects(research([]), refused(/^the pool reports needs 2 Accounts with research\.investigate; this Host has 0$/))
  })
  await t.test('two refs of one login are one Account, at admission and for the lanes', async () => {
    const [one, two] = [
      { ref: 'c/1', login: 'one', concurrency: 2 },
      { ref: 'c/2', login: 'one', concurrency: 2 },
    ]
    await assert.rejects(research([one, two]), refused(/the pool reports needs 2 Accounts with research\.investigate; this Host has 1: one/))
    succeeded(await research(['a/1', one, two], 3), ['a/1', 'c/1'], /1 missing/)
  })
  await t.test('a stand-by takes a lane only when no regular Account is left', async () => {
    const standby = { ref: 'z/1', capabilities: ['other'], standby: ['research.investigate'] }
    succeeded(await research([standby, 'a/1', 'b/1', 'b/2'], 3), ['a/1', 'b/1', 'b/2'])
    succeeded(await research([standby, 'a/1', 'b/1'], 3), ['a/1', 'b/1', 'z/1'])
  })
  await t.test('two reports of one provider: the reason names it', async () =>
    succeeded(await research(['a/1', 'a/2']), ['a/1', 'a/2'], /^all reports are by one provider: a$/),
  )
  await t.test('with one provider writing, a lane waits for the busy regular Account of a second provider, and with two it waits for no third', async () => {
    let release = () => {}
    let gate = new Promise<void>((open) => {
      release = open
    })
    const holder = work.registerWorker({
      ref: 'b/holder',
      login: 'b',
      runtime: 'fake',
      capabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
      run: async () => {
        await gate
        return { status: 'succeeded', text: 'An idea.' }
      },
    })
    t.after(() => {
      release()
      holder()
    })
    let held = ''
    const run = research(['a/1', 'a/2', { ref: 'b/1', login: 'b' }], undefined, async () => {
      held = (await work.submit({ workflow: 'brainstorm', task: { title: 'Hold b', goal: 'Hold it.' } })).work
      await until(() => work.show(held)!.steps[0]!.state === 'running')
      void until(async () =>
        (await every()).some((one) => one.status === 'running' && one.id !== held && /b runs 1 of 1/.test(work.show(one.id)!.waiting ?? '')),
      ).finally(release)
    })
    succeeded(await run, ['a/1', 'b/1'])
    await finished(held)

    const third = Promise.withResolvers<void>()
    t.after(() => third.resolve())
    const runs = async () => {
      const id = (await work.submit({ workflow: 'brainstorm', task: { title: 'Hold b again', goal: 'Hold it.' } })).work
      await until(() => work.show(id)!.steps[0]!.state === 'running')
      held = id
    }
    gate = third.promise
    succeeded(await research(['a/1', 'a/2', 'c/1', { ref: 'b/1', login: 'b' }], 3, runs), ['a/1', 'a/2', 'c/1'])
    assert.equal(work.show(held)!.steps[0]!.state, 'running', 'the third provider never became free')
    third.resolve()
    await finished(held)
  })
})

test('a new research without a Project is refused before anything is recorded, with what to call; a replay and a Work that is there under its key are answered as before', async (t) => {
  for (const ref of ['a/1', 'b/1'])
    t.after(registerWorker(ref, ['research.investigate', 'research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']))
  const task = { title: 'Question', goal: 'Whose is it?', decides: 'A course', evidence: 'Pages' }
  const files = () => readdirSync(home, { recursive: true }).length
  const before = [work.counts().total, files()]
  for (const asked of [{}, { key: 'mine/1' }])
    await assert.rejects(work.submit({ workflow: 'research', task, ...asked }), refused(/^project: .*project\.list.*project\.add/))
  assert.deepEqual([work.counts().total, files()], before)

  const replay = await work.submit({ workflow: 'research', task, replay: 'again' })
  const { status, project } = await finished(replay.work)
  assert.equal(project, undefined)
  // The record of a Work that was admitted without a Project, under a key given and under the one its request makes.
  const table = ctx.storageDomain.get('system_work')!.table('work')
  const { events } = table.get(replay.work) as import('../src/record.ts').WorkRecord
  const { replay: _replay, ...admitted } = events[0] as Extract<(typeof events)[number], { type: 'admitted' }>
  const request = hashDomain('system.work.request/v1', { task, workflow: 'research' })
  for (const key of ['mine/1', hashDomain('system.work.key/v1', { task, workflow: 'research' })]) {
    const id = workIdOf(key)
    await table.put(id, { id, events: [{ ...admitted, key, request }, ...events.slice(1)] })
    const again = await work.submit({ workflow: 'research', task, ...(key === 'mine/1' ? { key } : {}) })
    assert.deepEqual(again, { work: id, status, key, duplicate: true })
  }
  await assert.rejects(
    work.submit({ workflow: 'research', task: { ...task, goal: 'Other' }, key: 'mine/1' }),
    refused(/already admitted Work .* for a different request/),
  )
})

test('research asks by default one report for each provider at once, each from another provider, before synthesizing checked texts', async (t) => {
  await ctx.fiber.dispose()
  await start(3)
  const capabilities = ['research.investigate', 'research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']
  const dispatched: [string, string[]][] = []
  const removers = capabilities.flatMap((capability) =>
    (capability === 'research.investigate' ? ['pages-c/1', 'pages-a/1', 'pages-a/2', 'pages-b/1'] : [`${capability}/1`]).map((ref) =>
      work.registerWorker({
        ref,
        runtime: 'fake',
        capabilities: [capability],
        run: (request) => {
          dispatched.push([request.step, [capability]])
          seen.worker.push(request)
          return behave.worker(request, ref)
        },
      }),
    ),
  )
  t.after(() => removers.forEach((remove) => remove()))
  let running = 0
  let most = 0
  const { promise: together, resolve: allRun } = Promise.withResolvers<void>()
  behave.worker = async (request) => {
    if (!request.step.endsWith('.report')) return { status: 'succeeded', text: `Text of ${request.step}` }
    most = Math.max(most, ++running)
    // No report ends before the third runs, so reports that do not run at once leave the Work unfinished.
    if (running === 3) allRun()
    await together
    running--
    return { status: 'succeeded', text: `Text of ${request.step}` }
  }
  const question = { title: 'Question', goal: 'Outside sources', decides: 'Choose a course', evidence: 'Opened pages' }
  const receipt = await work.submit({ workflow: 'research', project: 'named', task: question })
  const done = await finished(receipt.work)
  assert.equal(done.status, 'succeeded', done.reason)
  assert.equal(done.workflow.version, 14)
  assert.equal(most, 3, 'the three reports run at once')
  const lanes = ['reports-1', 'reports-2', 'reports-3']
  assert.deepEqual(new Set(dispatched.slice(0, 3).map(([step]) => step)), new Set(lanes.map((lane) => `${lane}.report`)))
  assert.deepEqual(dispatched.slice(-3), [
    ['synthesis', ['research.synthesis']],
    ['quotations', ['citations.quote']],
    ['citations', ['citations.note']],
  ])
  const writers = lanes.map((lane) => done.steps.find((step) => step.id === `${lane}.report`)!.attempts[0]!.worker!)
  assert.deepEqual(writers.map((ref) => ref.split('/')[0]).sort(), ['pages-a', 'pages-b', 'pages-c'])
  assert.deepEqual(
    seen.worker.find((request) => request.step === 'synthesis')!.inputs?.map(({ step, text }) => ({ step, text })),
    lanes.map((lane, index) => ({ step: `${writers[index]}.citations`, text: `Text of ${lane}.citations` })),
  )
  assert.deepEqual(
    seen.worker.find((request) => request.step === 'quotations')!.inputs?.map(({ step }) => step),
    ['synthesis', ...writers.map((ref) => `${ref}.citations`)],
  )
  assert.deepEqual(
    seen.worker.find((request) => request.step === 'citations')!.inputs?.map(({ step, text }) => ({ step, text })),
    [
      { step: 'quotations', text: 'Text of quotations' },
      ...lanes.map((lane, index) => ({ step: `${writers[index]}.citations`, text: `Text of ${lane}.citations` })),
    ],
  )

  // A lane that fails, or has no Worker left, drops out of the pool: the pool goes on while one report can still come.
  behave.worker = async (request, ref) => {
    if (ref === 'pages-b/1') return { status: 'failed', reason: 'no page opened' }
    if (ref === 'pages-c/1' || ref === 'pages-a/2') return { status: 'failed', reason: 'out of quota', unavailable: 'quota' }
    await new Promise((resolve) => setTimeout(resolve, request.step.endsWith('.report') ? 200 : 0))
    return { status: 'succeeded', text: `Text of ${request.step}` }
  }
  seen.worker.length = 0
  const one = await finished((await work.submit({ workflow: 'research', project: 'named', task: { ...question, title: 'Another question' } })).work)
  assert.equal(one.status, 'succeeded', one.reason)
  assert.match(one.reason!, /^the pool reports went on with 1 of 3 reports, 2 missing: reports-\d, reports-\d$/)
  assert.deepEqual(
    one.steps
      .filter((step) => step.id.endsWith('.report'))
      .map((step) => step.state)
      .sort(),
    ['failed', 'failed', 'succeeded'],
  )
  const left = one.steps.find((step) => step.id.endsWith('.report') && step.reason)!
  assert.match(
    left.reason!,
    /no Worker is left for research\.investigate: pages-c\/1 \((?:out of quota|over the 80% ceiling(?: until [^)]+)?)\), pages-a\/1 \(asked by reports-\d\.report\), pages-a\/2 \([^)]+\), pages-b\/1 \(asked by reports-\d\.report\)/,
  )
  assert.deepEqual(
    seen.worker.filter((request) => request.step === 'synthesis').map((request) => request.inputs?.map(({ step }) => step)),
    [['pages-a/1.citations']],
  )
})

test('a research keeps its report when a page no longer holds a passage at the last look, where a stored Work that pinned the gate fails', async (t) => {
  await ctx.fiber.dispose()
  await start(3)
  let page = 'Prices fell in May. Sales rose in June.'
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/plain')
    response.end(page)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = `http://page.test:${(server.address() as AddressInfo).port}/`
  const quote = (words: string) => `> ${words}\n\nSource: ${address}`
  const register = () => {
    for (const worker of citationWorkers(async () => '127.0.0.1')) work.registerWorker(worker)
    for (const ref of ['a/1', 'b/1']) registerWorker(ref, ['research.investigate', 'research.synthesis'])
  }
  register()
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  behave.worker = async (request) => {
    if (request.step !== 'synthesis') return { status: 'succeeded', text: `${quote('Prices fell in May.')}\n\n${quote('Sales rose in June.')}` }
    page = 'Prices fell in May. Another offer.'
    const lane = request.inputs![0]!.step.replace('citations', 'report')
    return {
      status: 'succeeded',
      text: `Prices fell.\n> [${lane}:1]\n\nSales rose.\n> [${lane}:2]\n\nCosts doubled.\n${quote('Costs doubled in July.')}\n\nThe end.`,
    }
  }
  const done = await finished(
    (await work.submit({ workflow: 'research', project: 'named', task: { title: 'Prices', goal: 'Prices', decides: 'A course', evidence: 'Pages' } })).work,
  )
  assert.equal(done.status, 'succeeded', done.reason)
  const text = (await ctx.get('artifacts')!.readText(done.result!))!.text
  const report = `Prices fell.\n\n${quote('Prices fell in May.')}\n\nSales rose.\n\n${quote('Sales rose in June.')}\n\nLeft out: a statement, as it rests on a quotation no citation check found.\n\nThe end.`
  assert.equal(text.slice(0, text.indexOf('\n\n---\n')), report)
  assert.ok(
    text.includes(
      `- not found: [quotations:2] "Sales rose in June." at ${address}\nThe passages not found or not opened here were found by an earlier citation check of this Work.\n`,
    ),
    text,
  )

  // Admitted by a release that had `attest`, and not begun when that Host stopped: it goes on by the definition it pinned.
  const given = 'Sales rose.\n\nIts claim rests on https://example.org/page.'
  const task = await ctx.artifacts.putText({ kind: 'task', text: canonicalJson({ title: 'Prices', report: given }) })
  const workflow = {
    id: 'attest',
    version: 2,
    task: { title: { kind: 'line', required: true }, report: { kind: 'text', required: true } },
    steps: [
      { id: 'attest', kind: 'worker', capability: 'research.investigate', produces: 'text' },
      { id: 'citations', kind: 'worker', capability: 'citations.gate', produces: 'text', reads: ['attest'] },
    ],
  }
  const admitted = { type: 'admitted', at: '2026-01-01T00:00:00.000Z', key: 'attest', request: 'attest', task: task.id, workflow }
  await ctx.storageDomain
    .get('system_work')!
    .table('work')
    .put('w-attest', { id: 'w-attest', events: [admitted] } as never)
  await ctx.fiber.dispose()
  await start(3)
  register()
  const attested = await finished('w-attest')
  assert.equal(attested.status, 'failed')
  assert.ok(seen.worker.at(-1)!.instructions.includes(`report:\n${given}\n`), 'a text of several paragraphs reaches the Worker as it was given')
  assert.match(attested.reason!, /First not found: \[attest:2\] "Sales rose in June\."/)
})

test('an investigation of the default ref pins HEAD, and has no candidate and no publication', async (t) => {
  t.after(registerWorker('checkout/1', ['investigate.report']))
  behave.worker = async () => ({ status: 'succeeded', text: 'Repository findings' })
  const task = { title: 'Question', goal: 'Read files', decides: 'Choose a course', evidence: 'A passage' }
  const done = await finished((await work.submit({ workflow: 'investigate', repository: repo, task })).work)
  assert.equal(done.status, 'succeeded', done.reason)
  assert.deepEqual([done.source!.commit, done.publication, done.base, seen.worker.at(-1)!.base!.commit], [await head(), undefined, undefined, await head()])
})

test('an investigation by its Project reads that workspace at its present HEAD, and one of a folder the files that match as they are at each admission', async (t) => {
  t.after(registerWorker('checkout/1', ['investigate.report']))
  const folder = join(scratch, 'Notes')
  const beside = join(scratch, 'beside')
  mkdirSync(join(folder, 'deep'), { recursive: true })
  await repository(beside)
  const within = join(repo, 'within')
  mkdirSync(within)
  t.after(() => rmSync(within, { recursive: true }))
  writeFileSync(join(within, 'plan.md'), 'not committed')
  writeFileSync(join(folder, 'a.md'), 'first')
  writeFileSync(join(folder, 'deep', 'b.md'), 'gone soon')
  writeFileSync(join(folder, 'c.txt'), 'text')
  await ctx.fiber.dispose()
  await start(undefined, [
    { path: folder, files: ['*.md'] },
    { path: beside, files: ['*'], name: 'uncommitted' },
    { path: within, files: ['*'] },
    // No repository of its own: read by its Project it would give all of the one it lies in.
    { path: within, name: 'below', check: CHECK },
    // Behind the folder of the same path: a request by the path is for the repository.
    { path: beside, name: 'committed', check: CHECK },
    // The same repository under another name: a Work keeps the one it was asked for.
    { path: repo, name: 'other', check: CHECK },
  ])
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  registerWorker('checkout/1', ['investigate.report'])
  behave.worker = async ({ base }) => {
    const path = join(realpathSync(mkdtempSync(join(scratch, 'attempt-'))), 'work')
    await addWorktree(base!.repository, path, base!.commit)
    const found = (readdirSync(path, { recursive: true }) as string[]).filter((name) => name !== '.git' && statSync(join(path, name)).isFile()).sort()
    const text = JSON.stringify(found.map((name) => [name, readFileSync(join(path, name), 'utf8')]))
    await removeWorktree(base!.repository, path)
    return { status: 'succeeded', text }
  }
  const task = { title: 'Question', goal: 'Read files', decides: 'Choose a course', evidence: 'A passage' }
  const ask = async (over: Partial<Input<'work.submit'>>) => {
    const receipt = await work.submit({ workflow: 'investigate', task, ...over })
    const view = await finished(receipt.work)
    assert.equal(view.status, 'succeeded', view.reason)
    return { ...receipt, project: view.project, source: view.source!, files: JSON.parse((await read(view.result))!) }
  }

  for (const project of ['named', 'other']) {
    const by = await ask({ project })
    assert.deepEqual([by.project, by.source.commit, by.source.repository], [project, await head(), repo])
    assert.equal((await ask({ project })).work, by.work, 'the same request finds its Work')
  }

  const one = await ask({ project: 'Notes' })
  assert.deepEqual(
    [one.project, one.files],
    [
      'Notes',
      [
        ['a.md', 'first'],
        ['deep/b.md', 'gone soon'],
      ],
    ],
  )
  assert.equal(dirname(one.source.repository), join(home, 'folders'))
  assert.equal((await ask({ project: 'Notes' })).duplicate, true, 'the same request of the same files finds its Work')
  writeFileSync(join(folder, 'a.md'), 'second')
  rmSync(join(folder, 'deep', 'b.md'))
  const two = await ask({ project: 'Notes' })
  assert.deepEqual([two.duplicate, two.files], [false, [['a.md', 'second']]])
  // A path names the folder too.
  assert.deepEqual((await ask({ repository: folder })).files, [['a.md', 'second']])
  // Also one that lies in a repository of the Host.
  const inner = await ask({ repository: within })
  assert.deepEqual([inner.project, inner.files], ['within', [['plan.md', 'not committed']]])
  writeFileSync(join(beside, 'new.txt'), 'untracked')
  const byPath = await ask({ repository: beside })
  assert.deepEqual([byPath.project, byPath.files], ['committed', [['tracked.txt', 'one\n']]])
  const both = await ask({ project: 'uncommitted' })
  assert.deepEqual(
    [both.project, both.files],
    [
      'uncommitted',
      [
        ['new.txt', 'untracked'],
        ['tracked.txt', 'one\n'],
      ],
    ],
  )

  // Two Works of each change nothing in the folder, nor in the git directory of one that has an edit staged and another not.
  writeFileSync(join(beside, 'tracked.txt'), 'staged')
  await git(beside, ['add', 'tracked.txt'])
  writeFileSync(join(beside, 'tracked.txt'), 'edited')
  const stateOf = (top: string) =>
    ['', ...(readdirSync(top, { recursive: true }) as string[]).sort()].map((name) => {
      const found = statSync(join(top, name), { bigint: true })
      return [name, found.mode, found.mtimeNs, found.ctimeNs, found.isFile() ? readFileSync(join(top, name), 'latin1') : '']
    })
  for (const [project, top] of [
    ['Notes', folder],
    ['uncommitted', beside],
  ] as const) {
    const before = stateOf(top)
    for (const title of ['Before', 'After']) assert.equal((await ask({ project, task: { ...task, title } })).duplicate, false)
    assert.deepEqual(stateOf(top), before, project)
  }
  assert.equal(await git(beside, ['status', '--porcelain']), 'MM tracked.txt\n?? new.txt\n')

  // Every step of `operations` finds a Worker, so only the folder can refuse it.
  registerWorker('programs/1', ['operations.measure', 'operations.faults', 'operations.report', 'operations.verdict'])
  const judge = { title: 'Judge', case: 'small', since: '2026-01-01T00:00:00Z', until: '2026-01-02T00:00:00Z' }
  const count = work.counts().total
  const why = /the workspace Notes is a folder that is only read \(files\), so development cannot change it/
  for (const [asked, reason] of [
    [{ workflow: 'development', repository: folder, task: taskObject('Change it.') }, why],
    [{ workflow: 'development', project: 'Notes', task: taskObject('Change it.') }, why],
    [{ workflow: 'development', repository: within, task: taskObject('Change it.') }, /the workspace within is a folder that is only read/],
    [
      { workflow: 'operations', project: 'Notes', task: judge },
      /the workspace Notes is a folder that is only read \(files\), and operations runs commands of what it reads/,
    ],
    [{ workflow: 'operations', repository: folder, task: judge }, /and operations runs commands of what it reads/],
    [{ workflow: 'investigate', project: 'Notes', ref: 'HEAD', task }, /ref: the workspace Notes is a folder/],
    [{ workflow: 'investigate', project: 'below', task }, new RegExp(`^the workspace below, ${within}, is not the top of its repository, which is ${repo}; `)],
  ] as [Parameters<typeof work.submit>[0], RegExp][])
    await assert.rejects(work.submit(asked), refused(reason), String(reason))
  renameSync(folder, `${folder}-moved`)
  for (const by of [{ project: 'Notes' }, { repository: folder }])
    await assert.rejects(work.submit({ workflow: 'investigate', ...by, task }), refused(/the folder .*Notes could not be read: ENOENT/))
  await assert.rejects(work.submit({ workflow: 'investigate', repository: join(scratch, 'nowhere'), task }), refused(/nowhere is not a git repository/))
  assert.equal(work.counts().total, count)
})

test('a Work of a folder reaches the snapshot of its own admission alone, keeps it while it is unfinished, and no other snapshot stays', async (t) => {
  const folder = join(scratch, 'Diary')
  const copies = join(home, 'folders')
  const set = (held: Record<string, string>) => {
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(folder)
    for (const [name, text] of Object.entries(held)) writeFileSync(join(folder, name), text)
  }
  let hosts = 0
  const host = async (files: string[]) => {
    await ctx.fiber.dispose()
    // Another Account at each start: a step does not go again to one that was stopped with the Host.
    await start(1, [{ path: folder, files }], false, undefined, `reader/${++hosts}`, ['investigate.report'])
  }
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  /** The text of every file that git gives in a checkout, whether a commit has it or not. */
  const reads = async ({ base }: WorkerRequest): Promise<WorkerResult> => {
    const path = join(realpathSync(mkdtempSync(join(scratch, 'attempt-'))), 'work')
    await addWorktree(base!.repository, path, base!.commit)
    const said = await git(path, ['cat-file', '--batch-all-objects', '--batch'])
    const files = readdirSync(path).filter((name) => name !== '.git')
    const text = files.map((name) => `${name}: ${readFileSync(join(path, name), 'utf8')}`).join(', ')
    await removeWorktree(base!.repository, path)
    return { status: 'succeeded', text: `${text}; ${(said.match(/text-\w+/g) ?? []).sort().join(' ')}` }
  }
  /** Holds each Attempt until the Host stops or the test lets it go on. */
  let go = () => {}
  const hold = () => {
    const gone = new Promise<void>((done) => {
      go = done
    })
    behave.worker = async (request) => {
      await Promise.race([gone, new Promise((done) => request.signal.addEventListener('abort', done, { once: true }))])
      return request.signal.aborted ? { status: 'cancelled' } : reads(request)
    }
  }
  const task = { title: 'Question', goal: 'Read files', decides: 'Choose a course', evidence: 'A passage' }
  const ask = async (title: string, over: object = {}) =>
    (await work.submit({ workflow: 'investigate', project: 'Diary', task: { ...task, title }, ...over })).work
  const answer = async (id: string) => {
    const view = await finished(id)
    assert.equal(view.status, 'succeeded', view.reason)
    return read(view.result)
  }
  const copyOf = (id: string) => basename(work.show(id)!.source!.repository)
  const left = (...ids: string[]) => assert.deepEqual(readdirSync(copies).sort(), [...ids.map(copyOf), 'mine'].sort())

  // What a killed Host left halfway, and a directory that is none of the Host's.
  const halfway = join(copies, 'Diary-00000000-0000-4000-8000-000000000000.git')
  const plant = () => mkdirSync(join(halfway, 'objects'), { recursive: true })
  plant()
  mkdirSync(join(copies, 'mine'))
  t.after(() => rmSync(join(copies, 'mine'), { recursive: true }))
  set({ 'a.md': 'text-old', 'gone.md': 'text-gone', 'b.txt': 'text-unlisted' })
  await host(['*'])
  assert.ok(await soon(() => readdirSync(copies).join() === 'mine', 20), readdirSync(copies).join())

  hold()
  const running = await ask('Running')
  const waiting = await ask('Waiting')
  assert.ok(await soon(() => seen.worker.length === 1, 20), work.show(running)!.reason)
  set({ 'a.md': 'text-new', 'b.txt': 'text-unlisted' })
  await ctx.fiber.dispose()
  // From here on another path leads to the snapshots, and the recorded one still works.
  const moved = join(home, 'folders-moved')
  renameSync(copies, moved)
  symlinkSync(moved, copies)
  t.after(() => {
    rmSync(copies)
    renameSync(moved, copies)
  })
  await host(['*.md'])
  plant()
  const [later, beside] = await Promise.all([ask('Later'), ask('Beside')])
  left(running, waiting, later, beside)

  // Refused once the folder was read, and a request that finds its Work.
  await assert.rejects(ask('Refused', { tier: 'economy' }), refused(/no Worker with/))
  assert.equal(await ask('Later'), later)
  left(running, waiting, later, beside)
  go()
  const old = 'a.md: text-old, b.txt: text-unlisted, gone.md: text-gone; text-gone text-old text-unlisted'
  assert.deepEqual([await answer(later), await answer(beside)], ['a.md: text-new; text-new', 'a.md: text-new; text-new'])
  assert.deepEqual([await answer(running), await answer(waiting)], [old, old])

  // Admissions at once, of the same files and of others, while the snapshots of the ended Works are removed.
  const rounds = await Promise.all(
    ['1', '2', '3', '4', '5', '6'].map(async (n) => {
      if (n === '4') writeFileSync(join(folder, 'a.md'), 'text-newer')
      return ask(`Round ${n}`)
    }),
  )
  for (const id of rounds) assert.match((await answer(id))!, /^a\.md: (text-new|text-newer); \1$/)
  const last = await ask('Last')
  assert.equal(await answer(last), 'a.md: text-newer; text-newer')
  left(last)
  await host(['*.md'])
  assert.ok(await soon(() => readdirSync(copies).join() === 'mine', 20), readdirSync(copies).join())
})

test('work.list gives the newest 50 Works and what to pass for the next ones, and following it gives each Work once though one is admitted in between', async () => {
  await ctx.fiber.dispose()
  await start()
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  const task = await ctx.artifacts.putText({ kind: 'task', text: canonicalJson({ title: 'Listed', goal: 'List it.' }) })
  const workflow = {
    id: 'brainstorm',
    version: 1,
    task: { title: { kind: 'line', required: true }, goal: { kind: 'text', required: true } },
    steps: [{ id: 'idea', kind: 'worker', capability: 'brainstorm.idea', produces: 'text' }],
  }
  const long = await ctx.artifacts.putText({ kind: 'task', text: canonicalJson({ title: 't'.repeat(100_000), goal: 'List it.' }) })
  const damaged = await ctx.artifacts.putText({ kind: 'task', text: '{' })
  // Sixty Works, many admitted at one time; the Task of the first is not in the store, and that of another cannot be parsed.
  const tasks: Record<number, string> = { 0: `sha256:${'0'.repeat(64)}`, 2: long.id, 3: damaged.id }
  for (let n = 0; n < 60; n++) {
    const at = `2001-01-01T00:00:0${n % 3}.000Z`
    const id = `listed-${n}`
    await ledger.put(id, {
      id,
      events: [
        { type: 'admitted', at, key: id, request: id, task: tasks[n] ?? task.id, workflow },
        { type: 'terminal', at, status: 'failed', reason: n === 2 ? 'r'.repeat(100_000) : 'Stopped.' },
      ],
    })
  }
  const held = work.counts().total
  const first = await listPage()
  assert.equal(first.works.length, 50)
  const between = (await submit()).work
  const rows = [...first.works]
  for (let after = first.next; after !== undefined; ) {
    const page = await listPage({ after, limit: 7 })
    assert.ok(page.works.length <= 7)
    rows.push(...page.works)
    after = page.next
  }
  const ids = rows.map((row) => row.id)
  assert.deepEqual([ids.length, new Set(ids).size, ids.includes(between)], [held, held, false])
  assert.deepEqual(
    rows.map((row) => row.admittedAt),
    rows
      .map((row) => row.admittedAt)
      .toSorted()
      .reverse(),
    'newest first',
  )
  assert.equal(rows.find((row) => row.id === 'listed-1')?.title, 'Listed')
  assert.equal(rows.find((row) => row.id === 'listed-0')?.title, undefined, 'a Task that cannot be read leaves its row without a title')
  assert.equal(rows.find((row) => row.id === 'listed-3')?.title, undefined, 'a Task that cannot be parsed leaves its row without a title')
  assert.equal(rows.find((row) => row.id === 'listed-2')?.title, 't'.repeat(200), 'a long title is cut')
  assert.deepEqual(
    [rows.find((row) => row.id === 'listed-1')?.reason, rows.find((row) => row.id === 'listed-2')?.reason, work.show('listed-2')?.reason],
    ['Stopped.', 'r'.repeat(1_000), 'r'.repeat(100_000)],
    'a long reason is cut in its row alone',
  )
  // The two edges of the last page: one Work is left after a page, and a page ends on the last Work.
  assert.equal((await listPage({ after: ids.at(-3)!, limit: 1 })).next, ids.at(-2))
  assert.deepEqual(await listPage({ after: ids.at(-2)!, limit: 1 }), { works: rows.slice(-1) })
  await assert.rejects(listPage({ after: 'w-none' }), (error: unknown) => error instanceof ApiError && error.code === 'not_found')
  await finished(between)
})
