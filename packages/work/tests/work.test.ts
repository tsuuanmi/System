/**
 * The Work Controller, on the Host of [work-host.ts](support/work-host.ts). Publishing, review and repair have files of
 * their own beside this one.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { Session } from 'node:inspector/promises'
import type { AddressInfo } from 'node:net'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve as resolvePath } from 'node:path'
import { test, type TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { ApiError, operations, workView, type Input, type WorkView } from '@system/api'
import { canonicalJson, hashDomain } from '@system/artifacts'
import { addWorktree, captureTree, git, removeWorktree, resolve, type GitTree } from '@system/git'
import { citationWorkers } from '../../verification/src/index.ts'
import { inertMentions, publicationBody, repositoryPaths, roundComment } from '../src/publish.ts'
import { fold, type WorkRecord } from '../src/record.ts'
import { workIdOf } from '../src/index.ts'
import { expandPools, workflows } from '../src/workflows.ts'
import { status } from '../../host/src/status.ts'
import { listResearch } from '../../research/src/results.ts'
import type { WorkerRequest, WorkerResult, Worker } from '../src/index.ts'
import {
  profile,
  scratch,
  home,
  repo,
  stranger,
  unapproved,
  thirdRepo,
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
  adopt,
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
  outline,
  folded,
  faultyGit,
} from './support/work-host.ts'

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
  assert.deepEqual(view.workflow, { id: 'development', version: 13 })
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
    /^Before you change anything, read the skills of the repository whose description fits your Task.*, and follow them\. Where a skill says otherwise, everything else you were told wins\b.*\nWrite the test first.*\nIn the `evidence` of each criterion, give its rows of the finished table of cases, one line a row: the rule or step, the case, the test that holds it[^.]*turned that test red[^.]*why no test holds it[^.]*a row of no criterion goes to the nearest one\. What a skill asks the report to hold goes there too\. In `reason`, say in a few sentences what changed and what the reader should know\./,
    'what the Workflow says of the step reaches the Worker with the Task: its skills, its test, then the table in the evidence and a short reason',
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

test('what the commit an Attempt starts from has of its own is not given by the Host, wherever the repository keeps it', async () => {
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
  assert.deepEqual(await told({ '.agents/shared/AGENTS.md': own }), [test, verify])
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
  const twins = await refusedRow([
    { path: repo, check: CHECK },
    { path: other, check: CHECK },
  ])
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

test('Works whose repository is away for a moment at a start wait for it, say why and hold no Slot', { timeout: 300_000 }, async (t) => {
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

test('a Work whose branch cannot be written waits for up to 60 minutes and then makes it, and a branch in the way of its name ends it at once', {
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

/** Submits a Work in `stranger` and waits until it says which move is to be made again, or has ended. */
async function stalls(move: 'worker' | 'integrate', over: Partial<Input<'work.submit'>> = {}): Promise<string> {
  const { work: id } = await submit({ repository: stranger, ...over })
  await until(() => work.show(id)!.status !== 'running' || (work.show(id)!.waiting ?? '').startsWith(`the ${move} move`))
  assert.match(work.show(id)!.waiting ?? work.show(id)!.reason!, new RegExp(`^the ${move} move to be made again: `))
  return id
}

test('a move whose fault is gone when the repository is asked is made again, and one that waits is made by the timer of its next try', {
  timeout: 300_000,
}, async (t) => {
  const faulty = faultyGit(t, stranger)
  behave.check = async (request) => (faulty.failOnce(), passing(request))
  const cleared = await finished((await submit({ repository: stranger })).work)
  assert.equal(cleared.status, 'succeeded', cleared.reason)

  behave.check = async (request) => (faulty.fail(), passing(request))
  const id = await stalls('integrate')
  faulty.mend()
  // No other Work and no `wakeLane()` from here on: only the lane's own timer looks again.
  const made = await finished(id)
  assert.equal(made.status, 'succeeded', made.reason)
})

test('however many Works wait for a repository, the lane tries one of them in a pause and calls no git for the others', { timeout: 300_000 }, async (t) => {
  const faulty = faultyGit(t, stranger)
  let clock = performance.now()
  t.mock.method(performance, 'now', () => clock)
  faulty.fail()
  const ids = [await stalls('worker'), await stalls('worker'), await stalls('worker')]
  // The one try: the move, and the question whether the repository can be used.
  assert.equal(faulty.calls(), 2)
  await finished((await submit()).work)
  assert.equal(faulty.calls(), 2, 'the passes for another Work call no git here')
  clock += 30_000
  wakeLane()
  await until(() => faulty.calls() > 2)
  await finished((await submit()).work)
  assert.equal(faulty.calls(), 4, 'one try more for the three')
  faulty.mend()
  clock += 30_000
  wakeLane()
  for (const id of ids) assert.equal((await finished(id)).status, 'succeeded')
})

test('the 60 minutes of a move begin anew when it could not be tried for another reason, and for the next move of its Work', {
  timeout: 300_000,
}, async (t) => {
  const faulty = faultyGit(t, stranger)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  faulty.fail()
  const id = await stalls('worker')
  let release!: () => void
  const held = new Promise<void>((done) => {
    release = done
  })
  t.after(() => release())
  const original = behave.worker
  behave.worker = async (request, ref) => (await held, original(request, ref))
  const other = await submit()
  await until(() => (work.show(id)!.waiting ?? '').startsWith('a slot'))
  t.mock.timers.tick(61 * 60_000)
  const before = faulty.calls()
  release()
  await finished(other.work)
  await until(() => faulty.calls() > before)
  // Answered only once the pass that made the try is over.
  await finished((await submit()).work)
  assert.equal(work.show(id)!.status, 'running', work.show(id)!.reason)
  // The next move of the Work fails more than 60 minutes after that failure.
  const checked = new Promise<void>((done) => {
    behave.check = async (request) => {
      if (request.work === id) {
        t.mock.timers.tick(61 * 60_000)
        faulty.fail()
        done()
      }
      return passing(request)
    }
  })
  faulty.mend()
  await checked
  await finished((await submit()).work)
  assert.match(work.show(id)!.waiting ?? '', /^the integrate move to be made again/, work.show(id)!.reason)
  assert.equal(work.show(id)!.status, 'running', work.show(id)!.reason)
  faulty.mend()
  const view = await finished(id)
  assert.equal(view.status, 'succeeded', view.reason)
})

test('the pause of a repository is forgotten when no Work waits for it', { timeout: 300_000 }, async (t) => {
  const faulty = faultyGit(t, stranger)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  let clock = performance.now()
  t.mock.method(performance, 'now', () => clock)
  /** Lets `milliseconds` of the pause pass and says how many calls the lane made then. */
  const after = async (milliseconds: number) => {
    const before = faulty.calls()
    clock += milliseconds
    wakeLane()
    // Answered only once a pass of the lane is over.
    await finished((await submit()).work)
    return faulty.calls() - before
  }
  faulty.fail()
  const first = await stalls('worker')
  for (const pause of [1_000, 2_000]) assert.ok((await after(pause)) > 0)
  t.mock.timers.tick(61 * 60_000)
  await after(4_000)
  assert.equal((await finished(first)).status, 'failed')
  const next = await stalls('worker')
  assert.ok((await after(1_000)) > 0, 'the first pause is one second again')
  faulty.mend()
  await after(30_000)
  assert.equal((await finished(next)).status, 'succeeded')
})

test('a Work with a lasting error ends at once while others of its repository wait for a passing one', { timeout: 300_000 }, async (t) => {
  await ctx.fiber.dispose()
  await start(4, [], false, 4)
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  const faulty = faultyGit(t, stranger)
  let clock = performance.now()
  t.mock.method(performance, 'now', () => clock)
  const releases = new Map<string, () => void>()
  behave.check = async (request) => {
    if (request.subject.repository === stranger) await new Promise<void>((done) => releases.set(request.work, done))
    return passing(request)
  }
  const waiters: string[] = []
  for (let count = 0; count < 3; count++) waiters.push((await submit({ repository: stranger })).work)
  const { work: id } = await submit({ repository: stranger, task: { ...taskObject('A branch is in its way.'), branch: 'docs/way' } })
  await until(() => releases.size === 4)
  const integrating = async (one: string) => {
    releases.get(one)!()
    await until(() => work.show(one)!.status !== 'running' || (work.show(one)!.waiting ?? '').startsWith('the integrate move'))
  }
  faulty.fail()
  for (const one of waiters) await integrating(one)
  t.after(() => git(stranger, ['update-ref', '-d', 'refs/heads/docs']))
  await git(stranger, ['branch', 'docs', (await resolve(stranger, 'HEAD'))!])
  await integrating(id)
  // The two that were passed over have their turns before it.
  for (let turn = 0; turn < 2; turn++) {
    const before = faulty.calls()
    clock += 30_000
    wakeLane()
    await until(() => faulty.calls() > before)
    await finished((await submit()).work)
  }
  assert.equal(work.show(id)!.status, 'running')
  const before = faulty.calls()
  clock += 30_000
  wakeLane()
  await until(() => work.show(id)!.status !== 'running' || faulty.calls() > before)
  // Answered only once the pass that made the try is over.
  await finished((await submit()).work)
  assert.equal(work.show(id)!.status, 'failed', work.show(id)!.waiting)
  assert.match(work.show(id)!.reason!, /^the Host could not carry out the integrate move: git update-ref .*exists; cannot create/s)
  // The clock of the pause stands still, so a try that waited for it would never come. A try of another Work is 3 calls.
  assert.ok(faulty.calls() - before <= 3, 'at most one other Work was tried meanwhile')
  faulty.mend()
  clock += 30_000
  wakeLane()
  for (const one of waiters) assert.equal((await finished(one)).status, 'succeeded')
})

test('a Work that can make its move is not held up for good by one of the same repository that cannot', { timeout: 300_000 }, async (t) => {
  const refs = join(stranger, '.git/refs/heads/fix')
  mkdirSync(refs, { recursive: true })
  chmodSync(refs, 0o500)
  t.after(() => chmodSync(refs, 0o755))
  const id = await stalls('integrate', { task: { ...taskObject('Its branch cannot be written.'), branch: 'fix/held' } })
  const other = await finished((await submit({ repository: stranger })).work)
  assert.equal(other.status, 'succeeded', other.reason)
  assert.equal(work.show(id)!.status, 'running')
  chmodSync(refs, 0o755)
  assert.equal((await finished(id)).status, 'succeeded')
})

test('a ledger write that fails for a moment costs a retry: no outcome is lost, no Work ends for it, and stderr says it once', {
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

test('a stop while the ledger or the text of a Worker cannot be written leaves the event loop free, and records every outcome once it can', async () => {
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

test('Works take their turn one at a time, and each says what it is waiting for', { timeout: 300_000 }, async (t) => {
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
  assert.deepEqual(
    views.map((view) => view.status),
    ['succeeded', 'succeeded', 'succeeded'],
  )
  assert.deepEqual(
    seen.worker.map((request) => request.work),
    [first.work, second.work, third.work],
    'in the order they were admitted',
  )
  assert.equal(work.counts().running, 0)

  // An admitted Work can lose its capable Worker. It then holds no repository.
  let releaseActive!: () => void
  let releaseNewer!: () => void
  behave.worker = async (request, ref) => {
    if (request.instructions.includes('Active barrier'))
      await new Promise<void>((done) => {
        releaseActive = done
      })
    if (request.instructions.includes('Newer barrier'))
      await new Promise<void>((done) => {
        releaseNewer = done
      })
    return original(request, ref)
  }
  t.after(() => {
    behave.worker = original
    releaseActive?.()
    releaseNewer?.()
  })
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
  assert.deepEqual(
    seen.worker.slice(-4).map((request) => request.work),
    [active.work, newer.work, blocked.work, newest.work],
  )
  registered()
})

test('direct Works take the next Slot before Schedules, keeping age order and running Attempts', { timeout: 300_000 }, async () => {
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
    const functions = result.filter((script) => script.url.startsWith(`${sources}/`)).flatMap((script) => script.functions)
    const sum = (list: typeof functions) => list.reduce((count, one) => count + one.ranges[0]!.count, 0)
    return { total: sum(functions), of: (name) => sum(functions.filter((one) => one.functionName === name)) }
  } finally {
    session.disconnect()
  }
}

test('a pass of the lane over waiting Works reads no unchanged record again, and costs the same however many ended Works are stored', {
  timeout: 300_000,
}, async (t) => {
  await ctx.fiber.dispose()
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  const passes: number[] = []
  const works = behave.worker
  const [few, many] = [1, 600]
  for (const ended of [few, many]) {
    behave.worker = works
    process.env.DSH_HOME = join(scratch, `backlog-${ended}`)
    mkdirSync(process.env.DSH_HOME)
    const open = async () => {
      adopt(await boot('work-test', profile, [{ id: 'work', config: { slots: 40, workspaces: [{ path: repo, check: CHECK }] } }]))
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
    behave.worker = ({ signal }) => new Promise((stopped) => signal.addEventListener('abort', () => stopped({ status: 'cancelled' }), { once: true }))
    for (let n = 1; n <= 20; n++) registerWorker(`fake/${n}`)
    work.rowsMounted()
    await until(() => seen.worker.length === 20)
    const idle = async () => {
      for (let n = 0; n < 5; n++) await new Promise<void>((turn) => setImmediate(turn))
    }
    await idle()
    const pass = await calls(async () => {
      registerWorker('other/1', ['other'])
      await idle()
    })
    assert.equal(pass.of('nextMoves'), 50, 'one pass looked at every unfinished Work')
    const refold = await calls(async () => {
      fold({ id: done.id, events })
    })
    assert.ok(refold.of(fold.name) >= 1, 'a fold is counted by this name')
    assert.equal(pass.of(fold.name), 0, 'no record changed, so none is folded')
    const listed = pass.of('running')
    assert.ok(listed >= 1 && listed <= 3, `the unfinished Works are listed ${listed} times in one pass: at least once, and not for each Worker and move`)
    passes.push(pass.total)
    const status = await calls(async () => {
      assert.deepEqual([work.counts(), work.capacity().unconfirmed], [{ total: ended + 50, running: 50 }, []])
    })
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

    // The last Worker leaves while it is asked for its quota: the step waits for a Worker instead of failing.
    await work.replaceWorkers(async () => {
      for (const one of remove) one()
      remove = [port('asked/1', 'asked')]
    })
    let answer!: () => void
    const asked = new Promise<void>((entered) =>
      quotas.set('asked', () => {
        entered()
        return new Promise((done) => {
          answer = () => done({})
        })
      }),
    )
    const waiting = (await submit()).work
    await asked
    await work.replaceWorkers(async () => {
      remove[0]!()
    })
    answer()
    // The lane takes the oldest first: once a later Work has ended it has decided about this one with the late answer.
    const later = registerWorker('later/1', ['brainstorm.idea', 'brainstorm.synthesis'])
    await finished((await work.submit({ workflow: 'brainstorm', task: { title: 'Later', goal: 'Pass the lane.' } })).work)
    later()
    assert.equal(work.show(waiting)?.waiting, 'a Worker with develop.implement: none is registered')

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
      remove = [port('able/1', 'able')]
    })
    await begun
    await work.replaceWorkers(async () => {
      remove[0]!()
      remove = [port('able/1', 'another')]
    })
    end()
    await finished(waiting)
    assert.deepEqual(states(), { 'able/1': 'blind' })
  } finally {
    hear()
    for (const one of remove) one()
    unregister.worker = registerWorker()
  }
})

test('stopping the Host records cancellation without finishing, also when what it runs is killed by the same stop, and the same Work goes on', {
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

  // The retry bound is decided by the next Host, even when this stop ends Attempt 2.
  behave.worker = cancelOnStop
  const twice = await submit()
  await until(() => seen.worker.some((request) => request.work === twice.work))
  await ctx.fiber.dispose()
  await start(1, [], false, undefined, 'fake/2')
  await until(() => seen.worker.some((request) => request.attempt === `${twice.work}.implement.2`))
  // A waiting caller is answered in the turn that aborts its wait, before the event loop reaches any timer.
  const turn = () => new Promise<void>((done) => setImmediate(done))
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
  assert.equal(
    stoppedTwice.events.some((event) => event.type === 'terminal'),
    false,
  )
  await ctx.fiber.dispose()
  await start()
  const exhausted = await finished(twice.work)
  assert.equal(exhausted.status, 'failed')
  assert.equal(exhausted.reason, 'step implement failed: the Host is stopping; the Host was stopping')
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

  const bin = join(scratch, 'killed-git')
  const pid = join(bin, 'pid')
  const path = process.env.PATH
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  mkdirSync(bin)
  t.after(() => {
    process.env.PATH = path
  })
  // The stop comes while a slow `git` looks up the branch of a Work, just before its Attempt.
  writeFileSync(
    join(bin, 'git'),
    `#!/bin/sh\ncase "$*" in *'rev-parse --verify --quiet refs/heads/system/'*) touch '${pid}'; while [ -e '${pid}' ]; do sleep 0.05; done;; esac\nexec '${realGit}' "$@"\n`,
    { mode: 0o755 },
  )
  process.env.PATH = `${bin}:${path}`
  const { work: lookedUp } = await submit()
  await until(() => existsSync(pid))
  work.holdMoves()
  rmSync(pid)
  await work.stop()
  process.env.PATH = path
  assert.deepEqual([work.show(lookedUp)!.status, work.show(lookedUp)!.steps[0]!.attempts], ['running', []], 'a stop during the lookup starts no Attempt')
  await ctx.fiber.dispose()
  await start()
  assert.equal((await finished(lookedUp)).status, 'succeeded')

  // A service stop signals the git child of a move too. This `git` does what it is asked, then waits to be killed.
  for (const call of ['rev-parse --verify --quiet', 'update-ref']) {
    writeFileSync(
      join(bin, 'git'),
      `#!/bin/sh\ncase "$*" in *'${call} refs/heads/system/'*) '${realGit}' "$@"; echo $$ > '${pid}.new'; mv '${pid}.new' '${pid}'; while [ -d '${bin}' ]; do sleep 0.05; done;; esac\nexec '${realGit}' "$@"\n`,
      { mode: 0o755 },
    )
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
    assert.deepEqual(
      [carried.status, carried.integration, carried.steps.map((step) => step.attempts.length)],
      ['succeeded', { state: 'done', branch: `system/${cut}` }, [1, 1]],
      carried.reason,
    )
  }

  // It signals the children of an Attempt and of a Check as well, before the Host has cancelled either.
  writeFileSync(
    join(bin, 'git'),
    `#!/bin/sh\ncase "$*" in *'commit-tree '*) echo $$ > '${pid}.new'; mv '${pid}.new' '${pid}'; while [ -d '${bin}' ]; do sleep 0.05; done;; esac\nexec '${realGit}' "$@"\n`,
    { mode: 0o755 },
  )
  const terminate = () => {
    process.kill(Number(readFileSync(pid, 'utf8')), 'SIGTERM')
    rmSync(pid)
  }
  const succeeds = behave.worker
  const passes = behave.check
  const later = <T>(result: T) => {
    const { promise, resolve } = Promise.withResolvers<T>()
    return { run: () => promise, end: () => resolve(result) }
  }
  const quota = later<WorkerResult>({ status: 'failed', reason: 'out of quota', unavailable: 'quota' })
  const verdict = later(undefined)
  const cases: { name: string; step: number; begin(): void; end(): void; left: [status: string, unavailable: string | undefined]; attempts: number[] }[] = [
    {
      name: 'the git that captures a finished change is killed',
      step: 0,
      begin: () => {
        process.env.PATH = `${bin}:${path}`
      },
      end: terminate,
      left: ['cancelled', undefined],
      attempts: [2, 1],
    },
    {
      name: 'the command of the Check is killed',
      step: 1,
      begin: () => {
        behave.check = (request) =>
          new Promise((done) => {
            const command = spawn('sleep', ['600'])
            command.once('exit', (exitCode, signal) =>
              done(passing(request, { exitCode, signal, stderr: 'cut\n', returnedStdout: 'there\n', returnedStderr: 'cut there\n' })),
            )
            writeFileSync(pid, String(command.pid))
          })
      },
      end: terminate,
      left: ['cancelled', undefined],
      attempts: [1, 2],
    },
    // Under a name of its own: the tests after this one set the clock back, and fake/1 would still be out of quota there.
    {
      name: 'an Account runs out of quota',
      step: 0,
      begin: () => {
        unregister.worker()
        unregister.worker = registerWorker('spent/1')
        behave.worker = quota.run
      },
      end: quota.end,
      left: ['failed', 'quota'],
      attempts: [2, 1],
    },
    {
      name: 'a Check passes',
      step: 1,
      begin: () => {
        behave.check = (request) => verdict.run().then(() => passing(request))
      },
      end: verdict.end,
      left: ['succeeded', undefined],
      attempts: [1, 1],
    },
  ]
  for (const { name, step, begin, end, left, attempts } of cases) {
    begin()
    const { work: id } = await submit()
    await until(() => work.show(id)!.steps[step]!.state === 'running' && (end !== terminate || existsSync(pid)))
    work.holdMoves()
    end()
    const attempt = () => work.show(id)!.steps[step]!.attempts[0]!
    await until(() => attempt().status !== 'running')
    assert.deepEqual(
      [work.show(id)!.status, work.show(id)!.check?.verdict, attempt().status, attempt().unavailable],
      ['running', left[0] === 'succeeded' ? 'pass' : undefined, ...left],
      `${name}: ${attempt().reason}`,
    )
    if (step === 1 && end === terminate) {
      const [, ...ids] =
        /^the Check ended with SIGTERM while the Host was stopping; its output: (\S+) \(stdout\), (\S+) \(stderr\), (\S+) \(stdout on the other machine\), (\S+) \(stderr on the other machine\)$/.exec(
          attempt().reason!,
        ) ?? []
      assert.deepEqual(await Promise.all(ids.map(read)), ['ok\n', 'cut\n', 'there\n', 'cut there\n'], attempt().reason)
    }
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

test('an earlier Host keeps its Attempt and resources until its port confirms stopped', { timeout: 300_000 }, async (t) => {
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
        : /; nothing was kept: the Worker answered with what does not fit: change\./,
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

  // A text Attempt: its port is told so, and a change it answered with all the same is not recorded.
  registerWorker('independent', ['brainstorm.idea', 'brainstorm.synthesis'])
  const prose = await work.submit({ workflow: 'brainstorm', task: { title: 'An orphan text', goal: 'Prose' } })
  const {
    events: [asText],
  } = ctx.storageDomain.get('system_work')!.table('work').get(prose.work)! as import('../src/record.ts').WorkRecord
  const textAttempt = 'orphan-text.idea-a.1'
  await ctx.storageDomain
    .get('system_work')!
    .table('work')
    .put('orphan-text', {
      id: 'orphan-text',
      events: [
        { ...asText, at: '2020-01-01T00:00:00.000Z', key: 'orphan-text', request: 'orphan-text' },
        { type: 'dispatched', at: '2020-01-01T00:00:01.000Z', step: 'idea-a', attempt: textAttempt, worker: 'prose' },
        { type: 'dispatched', at: '2020-01-01T00:00:01.000Z', step: 'idea-b', attempt: 'orphan-text.idea-b.1', worker: 'gone' },
      ],
    })
  await ctx.fiber.dispose()
  await start(2, [], false, undefined, 'fake/1', undefined, false)
  let told: unknown
  const answer = { change: baseline.candidate! }
  const prosePort = (settled: Promise<typeof answer>) =>
    work.registerWorker({
      ref: 'prose',
      runtime: 'fake',
      capabilities: [],
      run: async () => {
        throw new Error('never redispatch')
      },
      settle: async (_, ended) => {
        told = ended
        return settled
      },
    })
  const late = Promise.withResolvers<typeof answer>()
  prosePort(late.promise)
  // Past a tick of the timer that asks ports again each second.
  await new Promise((done) => setTimeout(done, 1_100))
  assert.equal(told, undefined, 'before every row is mounted no port is asked')
  const held = (step: string) => `Attempt orphan-text.${step}.1 of an earlier Host is not confirmed stopped`
  assert.equal(work.show(prose.work)!.waiting, `a slot: 2 of 2 taken; ${held('idea-a')}; ${held('idea-b')}`, 'before that no Account is known to be missing')
  work.rowsMounted()
  assert.equal(work.show(prose.work)!.waiting, `a slot: 2 of 2 taken; ${held('idea-a')}; ${held('idea-b')}: its Account gone is not in the settings`)
  await until(() => told !== undefined)
  // An answer that comes while the Host stops is not recorded, and the next Host asks again.
  const stopped = work.stop()
  late.resolve(answer)
  await stopped
  assert.ok(!eventsOf('orphan-text').includes('attempt-lost'), 'nothing is recorded of an answer during the stop')
  await ctx.fiber.dispose()
  told = undefined
  await start(2, [], false, undefined, 'fake/1', undefined, false)
  prosePort(Promise.resolve(answer))
  work.registerWorker({
    ref: 'gone',
    runtime: 'fake',
    capabilities: [],
    run: async () => {
      throw new Error('never redispatch')
    },
    settle: async () => true,
  })
  work.rowsMounted()
  await until(() => work.show('orphan-text')?.steps[0]?.attempts[0]?.status === 'lost')
  assert.deepEqual([told, work.show('orphan-text')!.steps[0]!.attempts[0]!.change], [{ work: 'orphan-text', step: 'idea-a', produces: 'text' }, undefined])
  await ctx.fiber.dispose()
  await start()
  // Both text Works end here: left open, they would take the brainstorm Workers of the tests after this one.
  t.after(registerWorker('independent', ['brainstorm.idea', 'brainstorm.synthesis']))
  await Promise.all([finished('orphan-text'), finished(prose.work)])
})

test('an Attempt of a program under its former name keeps the place of the program of now until that one confirms its end, also of a Worker made from a class that offers the former names', {
  timeout: 120_000,
}, async (t) => {
  const settled = Promise.withResolvers<boolean>()
  let began = 0
  class Program {
    readonly ref = 'operations/measure'
    readonly runtime = 'operations'
    readonly capabilities = ['measure', 'faults', 'report', 'verdict'].map((step) => `engineering.${step}`)
    readonly #text = 'Measured.'
    async run() {
      began++
      return { status: 'succeeded' as const, text: this.#text }
    }
    settle() {
      return this.#text ? settled.promise : Promise.resolve(false)
    }
  }
  const program = () => work.registerWorker(new Program())
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  const remove = program()
  const task = { title: 'Judge', case: 'small', since: '2026-01-01T00:00:00Z', until: '2026-01-02T00:00:00Z' }
  const judge = () => work.submit({ workflow: 'operations', repository: repo, task, key: `judge/${nextSerial()}` })
  const { work: made } = await judge()
  const { status, reason } = await finished(made)
  assert.deepEqual([status, reason], ['succeeded', undefined])
  const [admission] = (ctx.storageDomain.get('system_work')!.table('work').get(made) as WorkRecord).events
  const at = '2020-01-01T00:00:00.000Z'
  await ctx.storageDomain
    .get('system_work')!
    .table('work')
    .put('former', {
      id: 'former',
      events: [
        { ...JSON.parse(JSON.stringify(admission).replaceAll('"operations', '"engineering')), at, key: 'former', request: 'former' },
        { type: 'dispatched', at, step: 'measure', attempt: 'former.measure.1', worker: 'engineering/measure', login: 'engineering/measure' },
      ],
    })
  remove()
  await ctx.fiber.dispose()
  await start(2)
  program()
  began = 0
  const { work: beside } = await judge()
  const unstopped = 'Attempt former.measure.1 of an earlier Host is not confirmed stopped'
  await soon(() => work.show(beside)!.waiting)
  assert.deepEqual([work.show(beside)!.waiting, began], [`an Account: operations/measure runs 1 of 1 Attempts; ${unstopped}`, 0])
  settled.resolve(true)
  const ended = await Promise.all([finished('former'), finished(beside)])
  assert.deepEqual(
    ended.map(({ status }) => status),
    ['succeeded', 'succeeded'],
  )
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

test('a step goes to the Account with the most headroom, then the Worker used least recently, passes over one that is out of quota, and fails when none is left', {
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
  let hold: Promise<void> | undefined
  /** What a question waits for before it is answered. */
  let slow: Promise<void> | undefined
  let answer: Awaited<ReturnType<NonNullable<Worker['quota']>>> = { quota: reading(5) }
  /** The reading that an Attempt of it brings. */
  let carried: Pick<WorkerResult, 'quota'> = {}
  // Under a name of its own: earlier tests recorded Attempts of the others later than this clock.
  const askable = () =>
    work.registerWorker({
      ref: 'probed/1',
      runtime: 'fake',
      login: 'three',
      concurrency: 2,
      capabilities: ['develop.implement', 'tier.standard'],
      run: async (request) => {
        await hold
        return { ...(await succeed(request, 'probed/1')), report, ...carried }
      },
      quota: async () => {
        asked++
        await slow
        return answer
      },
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
  const hostOf = () => ({ home, root: home, readiness: { ready: true, rows: [] }, sandbox: {}, settings: { pendingRestart: [] }, schedules: [], work })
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
  assert.deepEqual(await signedOut(), ['over', []], 'a probe that gives a reading shows a login that works, without an Attempt')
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
  behave.worker = async () => ({ status: 'failed', reason: 'the website returned HTTP 502', unavailable: 'overloaded' })
  // With every Worker resting the Work waits for the first one back, holding neither the one Slot nor the Account.
  minutes(1)
  const { work: waits } = await submit()
  const back = `the Worker fake/2 for step implement, until ${resting.until}`
  await until(() => work.show(waits)!.status !== 'running' || work.show(waits)!.waiting === back)
  assert.equal(work.show(waits)!.waiting, back, work.show(waits)!.reason)
  const meanwhile = new Set<string | undefined>()
  const beside = work.registerWorker({
    ref: 'beside/1',
    login: 'fake/2',
    runtime: 'fake',
    capabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
    run: async () => (meanwhile.add(work.show(waits)!.waiting), { status: 'succeeded', text: 'An idea.' }),
  })
  assert.equal(
    (await finished((await work.submit({ task: { title: 'Idea', goal: 'Beside a waiting Work.' }, workflow: 'brainstorm' })).work)).status,
    'succeeded',
  )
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
  assert.deepEqual(
    attempts(twice),
    ['fake/1', 'fake/2', 'fake/1', 'fake/2'].map((ref) => [ref, 'failed', 'overloaded']),
  )
  assert.match(twice.reason ?? '', /no Worker is left for develop.implement: fake\/1 \(overloaded\), fake\/2 \(overloaded\)$/)
  minutes(40)
  assert.deepEqual(
    work.workers().map((worker) => worker.state),
    ['headroom', 'headroom'],
    'after their rest the Workers are ranked by their readings again',
  )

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
  assert.equal(states[1]!.until, new Date(Date.now() + 80 * 60_000).toISOString())
  assert.deepEqual(attempts(await run()), [['fake/1', 'succeeded', undefined]], 'a Worker out of quota takes no step although its reading said headroom')

  // Every capable Worker over past the hour, or signed out: the Work fails and the reason names each.
  behave.worker = async (_request, ref) =>
    ref === 'fake/1'
      ? { status: 'failed', reason: 'out of quota', unavailable: 'quota', quota: reading(100, new Date(Date.now() + 2 * 60 * 60_000).toISOString()) }
      : { status: 'failed', reason: 'signed out', unavailable: 'signed-out' }
  const none = await run()
  assert.equal(none.status, 'failed')
  assert.match(
    none.reason ?? '',
    /^step implement failed: no Worker is left for develop.implement: fake\/1 \(out of quota\), fake\/2 \(over the 80% ceiling until 2026-12-21T[0-9:.]+Z\)$/,
  )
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

  // An Attempt that ends well after the probe shows a login that works; the next probe that says signed out counts from its own time.
  answer = { quota: reading(5) }
  behave.worker = succeed
  const others = [askable(), registerWorker('fake/2')]
  let letGo = () => {}
  hold = new Promise((done) => {
    letGo = done
  })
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
  await run({ tier: 'standard' })
  assert.deepEqual(await unread(), ['blind', unreadSince])
  carried = inMinutes(5)
  await run({ tier: 'standard' })
  carried = {}
  minutes(6)
  await run({ tier: 'standard' })
  assert.deepEqual(await unread(), ['blind', undefined], 'an Attempt is no question')
  // An Attempt brings a reading while a question is out that then gets no answer: that question was asked before the last reading.
  hold = new Promise((done) => {
    letGo = done
  })
  const reads = (await submit({ tier: 'standard' })).work
  await until(() => work.show(reads)!.steps[0]!.attempts.length === 1)
  minutes(11)
  let giveUp = () => {}
  slow = new Promise((done) => {
    giveUp = done
  })
  const before = asked
  const asks = (await submit({ tier: 'standard' })).work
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

test('a step waits for the first Worker back within 60 minutes of the time it became ready, over a restart too, and fails at once when none is', {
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
  /** What a Worker answers instead of its reading while it is set, and how often each was asked. */
  const outs: Record<string, Awaited<ReturnType<NonNullable<Worker['quota']>>> | undefined> = {}
  const asks: Record<string, number> = {}
  const port = (ref: string, quota: ReturnType<typeof reading>, concurrency = 1, capabilities = ['develop.implement']) => {
    quotas[ref] = quota
    return work.registerWorker({
      ref,
      runtime: 'fake',
      concurrency,
      capabilities,
      quota: async () => {
        asks[ref] = (asks[ref] ?? 0) + 1
        return outs[ref] ?? { quota: quotas[ref]! }
      },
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
  /** A pass begun 1 ms before `time`, in which the clock moves on to it at reading number `reads`: wherever that is, no decision may fall between two times. */
  const passAcross = async (time: string, reads: number) => {
    t.mock.timers.setTime(Date.parse(time) - 1)
    const read = Date.now
    let left = reads
    Date.now = () => {
      if (--left === 0) t.mock.timers.tick(1)
      return read()
    }
    try {
      wakeLane()
      await new Promise((done) => setTimeout(done, 20))
    } finally {
      Date.now = read
    }
    t.mock.timers.setTime(Date.parse(time))
  }
  const waitsFor = (id: string, ref: string, time: string) => says(id, `the Worker ${ref} for step implement, until ${time}`)
  /** What is known of a Worker turns stale after so many minutes: it is asked again then, by a timer of the controller's own, and no sooner. */
  const askedAfter = async (ref: string, count: number) => {
    const before = asks[ref]!
    t.mock.timers.tick(count * 60_000 - 300)
    wakeLane()
    await new Promise((done) => setTimeout(done, 100))
    assert.equal(asks[ref], before, `${ref} is not asked before ${count} minutes`)
    t.mock.timers.tick(300)
    for (let waited = 0; asks[ref] === before && waited < 5000; waited += 10) await new Promise((done) => setTimeout(done, 10))
    assert.equal(asks[ref], before + 1, `${ref} is asked again after ${count} minutes`)
  }

  // Over the ceiling: the first reset counts, and a timer of the controller's own starts the step then, also while the
  // Account that is back later runs an Attempt.
  const reset = inMs(300)
  let remove = [port('later/1', reading(90, inMs(30 * 60_000))), port('first/1', reading(90, reset))]
  const over = (await submit()).work
  await waitsFor(over, 'first/1', reset)
  let looks = 0
  const holder = work.registerWorker({
    ref: 'holder/1',
    login: 'later/1',
    runtime: 'fake',
    get concurrency() {
      looks += 1
      return 1
    },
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
  // An idle Account over its ceiling is asked again every 30 minutes, though its window resets later, or once its rest
  // ends when that is later: 40 minutes at the third failure in a row. It gets the step as soon as it has room.
  const stale = port('stale/1', reading(90))
  outs['stale/1'] = { unavailable: 'overloaded', quota: reading(90, inMs(5 * 60 * 60_000)) }
  const sooner = await heldUp()
  // While every Slot is taken no answer could help the step, so nobody is asked until one is free.
  const { promise: slotGate, resolve: freeSlot } = Promise.withResolvers<void>()
  t.after(() => freeSlot())
  const filler = work.registerWorker({
    ref: 'filler/1',
    runtime: 'fake',
    capabilities: ['brainstorm.idea'],
    run: async () => {
      await slotGate
      return { status: 'succeeded', text: 'An idea.' }
    },
  })
  await says(sooner, 'a slot: 2 of 2 taken')
  minutes(30)
  wakeLane()
  await new Promise((done) => setTimeout(done, 100))
  assert.equal(asks['stale/1'], 1)
  const looked = looks
  await new Promise((done) => setTimeout(done, 100))
  assert.equal(looks, looked, 'the time to ask it has passed, and starts no pass')
  freeSlot()
  for (let waited = 0; asks['stale/1'] === 1 && waited < 5000; waited += 10) await new Promise((done) => setTimeout(done, 10))
  assert.equal(asks['stale/1'], 2, 'asked once a Slot is free')
  filler()
  for (const after of [30, 40]) {
    if (after === 40) {
      outs['stale/1'] = undefined
      quotas['stale/1'] = reading(5)
    }
    await askedAfter('stale/1', after)
  }
  assert.deepEqual(attempts(await finished(sooner)), [['stale/1', undefined]])
  stale()
  // Until a return further off than one timer can be set the controller rests: it looks at no Account again.
  remove.push(registerWorker('month/1'))
  behave.worker = async (request, ref) =>
    ref === 'month/1'
      ? { status: 'failed', reason: 'out of quota', unavailable: 'quota', quota: reading(100, inMs(30 * 24 * 60 * 60_000)) }
      : succeed(request, ref)
  const rests = await heldUp()
  await new Promise((done) => setTimeout(done, 100))
  const before = looks
  await new Promise((done) => setTimeout(done, 100))
  assert.equal(looks, before, 'no pass is started while the step waits')
  release()
  assert.deepEqual(attempts(await finished(rests)), [
    ['month/1', 'quota'],
    ['later/1', undefined],
  ])
  behave.worker = succeed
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

  // A Worker never asked for the step comes before one that is back, whatever the headroom and the Attempts each runs.
  const { promise: busyGate, resolve: free } = Promise.withResolvers<void>()
  remove = [
    port('back/1', reading(5)),
    work.registerWorker({
      ref: 'beside/1',
      login: 'never/1',
      runtime: 'fake',
      concurrency: 2,
      capabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
      run: async (request) => {
        if (request.step === 'idea-a') await busyGate
        return { status: 'succeeded', text: 'An idea.' }
      },
    }),
  ]
  behave.worker = async (request, ref) => (ref === 'back/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : succeed(request, ref))
  try {
    const { work: beside } = await work.submit({ task: { title: 'Idea', goal: 'One Attempt on never/1.' }, workflow: 'brainstorm' })
    await until(() => work.show(beside)!.steps[1]!.state === 'succeeded')
    const back = inMs(10 * 60_000)
    const { work: open } = await submit()
    await waitsFor(open, 'back/1', back)
    minutes(10)
    remove.push(port('never/1', reading(60), 2))
    assert.deepEqual(attempts(await finished(open)), [
      ['back/1', 'overloaded'],
      ['never/1', undefined],
    ])
    assert.equal(work.show(beside)!.steps[0]!.state, 'running', 'never/1 ran an Attempt all the while')
    free()
    await finished(beside)
  } finally {
    free()
  }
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

  // Out of quota without a return, asked before the known one: that one stands. At that time the service still names it:
  // the Account rests, its second failure in a row, past the hour.
  for (const lags of [false, true]) {
    const known = inMs(50 * 60_000)
    remove = [port('kept/1', reading(90, known))]
    asks['kept/1'] = 0
    const { work: id } = await submit()
    await waitsFor(id, 'kept/1', known)
    outs['kept/1'] = { unavailable: 'quota' }
    await askedAfter('kept/1', 30)
    await waitsFor(id, 'kept/1', known)
    outs['kept/1'] = lags ? { unavailable: 'quota', quota: reading(100, known) } : undefined
    quotas['kept/1'] = reading(5)
    minutes(20)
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
    for (const id of pair)
      assert.deepEqual(attempts(await finished(id)), [
        ['shared/1', 'quota'],
        ['shared/1', undefined],
      ])
  } finally {
    ends.forEach(({ resolve }) => resolve({ status: 'failed', reason: 'the test is over' }))
  }
  remove.forEach((one) => one())

  // Asked for its quota, an overloaded service rests as well, and is not asked again before the rest ends. The second
  // answer is a reading, so a controller that asks at once does not ask without end here.
  let questions = 0
  remove = [
    work.registerWorker({
      ref: 'mute/1',
      runtime: 'fake',
      capabilities: ['develop.implement'],
      quota: async () => (++questions === 1 ? { unavailable: 'overloaded' } : { quota: reading(5) }),
      run: async (request) => ({ ...(await succeed(request, 'mute/1')), report }),
    }),
  ]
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
    work.registerWorker({
      ref: 'soon/1',
      runtime: 'fake',
      capabilities: investigates,
      quota: async () => ({ quota: answers.shift()! }),
      run: async () => ({ status: 'succeeded', text: 'A report.' }),
    }),
    work.registerWorker({
      ref: 'slow/1',
      runtime: 'fake',
      capabilities: investigates,
      quota: async () => {
        t.mock.timers.setTime(Date.parse(meanwhile))
        return { quota: reading(90) }
      },
      run: (request) => behave.worker(request, 'slow/1'),
    }),
  ]
  const pooled = await finished(
    (await work.submit({ workflow: 'research', project: 'named', task: { title: 'Question', goal: 'A slow answer.', decides: 'A course', evidence: 'Pages' } }))
      .work,
  )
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
  assert.deepEqual(attempts(await finished(twofold)), [
    ['both/1', 'overloaded'],
    ['both/1', undefined],
  ])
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

  // An Attempt that reached the time limit used the hour up: the step has a new one from its end, which a restart keeps.
  const due = inMs(65 * 60_000)
  remove = [port('limit/1', reading(5))]
  behave.worker = async (request) => {
    minutes(60)
    quotas['limit/1'] = reading(90, due)
    return {
      status: 'failed',
      reason: 'attempt timed out after 60 minutes',
      timedOut: true,
      change: await change(request.base!, 'half.txt'),
      quota: reading(90, due),
    }
  }
  const limited = (await submit()).work
  await waitsFor(limited, 'limit/1', due)
  await ctx.fiber.dispose()
  behave.worker = succeed
  await start(undefined, [], false, undefined, 'none/1', ['other'], false)
  remove = [port('limit/1', reading(90, due))]
  work.rowsMounted()
  await waitsFor(limited, 'limit/1', due)
  quotas['limit/1'] = reading(5)
  minutes(5)
  wakeLane()
  const second = await finished(limited)
  assert.deepEqual(
    [second.status, attempts(second)],
    [
      'succeeded',
      [
        ['limit/1', undefined],
        ['limit/1', undefined],
      ],
    ],
    second.reason,
  )
  remove.forEach((one) => one())
  unregister.worker()

  // So does one that waits for a Worker over its ceiling: a restarted Host asks it its quota again, once every row is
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
  const passed = () => new Promise((done) => setTimeout(done, 100))
  await passed()
  const awaited = port('asked/1', reading(90, full))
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
    const ideas = () =>
      work
        .show(id)!
        .steps.slice(0, 2)
        .map((step) => step.attempts.map((attempt) => attempt.worker))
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

test('the hour for a return counts no time a step queued for a busy Account or a full Slot, and all other time', { timeout: 300_000 }, async (t) => {
  /** Ends what a case that failed left running, or the Host would wait for it. */
  let release = () => {}
  t.after(async () => {
    release()
    await ctx.fiber.dispose()
    await start()
  })
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T00:00:00.000Z') })
  const succeed = behave.worker
  const minutes = (count: number) => t.mock.timers.tick(count * 60_000)
  const inMs = (ms: number) => new Date(Date.now() + ms).toISOString()
  const reading = (percentUsed: number, resetsAt = inMs(60_000)) => ({ observedAt: inMs(0), windows: { five_hour: { percentUsed, resetsAt } } })
  let quota = reading(5)
  let looks = 0
  const one = () =>
    work.registerWorker({
      ref: 'one/1',
      runtime: 'fake',
      capabilities: ['develop.implement'],
      quota: async () => ({ quota }),
      run: (request) => behave.worker(request, 'one/1').then((result) => ({ ...result, report })),
    })
  /** A Host with one Account that can take the step, `one/1`, asked its quota again whenever what is known of it is old; the function given back takes it out. */
  const host = async (slots: number) => {
    release()
    await ctx.fiber.dispose()
    await start(slots, [], false, undefined, 'idle/1', ['other'], false)
    work.registerWorker({
      ref: 'seen/1',
      runtime: 'fake',
      get capabilities() {
        looks += 1
        return ['other']
      },
      run: async () => ({ status: 'cancelled' }),
    })
    const gone = one()
    work.rowsMounted()
    return gone
  }
  const says = async (id: string, said: string) => {
    await soon(() => work.show(id)!.status !== 'running' || work.show(id)!.waiting === said, 5)
    const { status, waiting, reason } = work.show(id)!
    assert.deepEqual({ status, waiting, reason }, { status: 'running', waiting: said, reason: undefined })
  }
  /** A pass of the controller that looked for a Worker for the step, begun by `begin`. Nothing else looks at the Workers meanwhile. */
  const pass = async (begin: () => void) => {
    const before = looks
    begin()
    assert.ok(await soon(() => looks > before, 5), 'the controller looked for a Worker')
  }
  /** The clock moves only once the controller has seen the step queue. */
  const queues = async (id: string, said: string) => {
    await says(id, said)
    await pass(wakeLane)
  }
  /** The Work once it ended, or as it is after a few seconds: a rule that is gone fails an assertion soon. */
  const ended = async (id: string) => {
    await soon(() => work.show(id)!.status !== 'running', 10)
    return work.show(id)!
  }
  const waitsFor = (id: string, time: string) => says(id, `the Worker one/1 for step implement, until ${time}`)
  const failsUntil = async (id: string, time: string) =>
    assert.equal(
      (await ended(id)).reason,
      `step implement failed: no Worker is left for develop.implement: one/1 (${work.show(id)!.steps[0]!.attempts.at(-1)?.unavailable === undefined ? `over the 80% ceiling until ${time}` : 'out of quota'})`,
    )
  /** The Work waits until then, and its step succeeds at the return. */
  const succeedsAt = async (id: string, time: string) => {
    await waitsFor(id, time)
    behave.worker = succeed
    quota = reading(5)
    t.mock.timers.setTime(Date.parse(time))
    wakeLane()
    const view = await ended(id)
    assert.deepEqual([view.status, view.steps[0]!.attempts.at(-1)!.worker], ['succeeded', 'one/1'], view.reason)
  }
  /** Another Work takes the place of a login until the function given back ends it. */
  const occupy = async (login: string) => {
    const { promise: gate, resolve: open } = Promise.withResolvers<void>()
    release = open
    const gone = work.registerWorker({
      ref: 'holder/1',
      login,
      runtime: 'fake',
      capabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
      run: async () => {
        await gate
        return { status: 'succeeded', text: 'An idea.' }
      },
    })
    const { work: id } = await work.submit({ task: { title: 'Idea', goal: `Hold a place, ${nextSerial()}.` }, workflow: 'brainstorm' })
    await soon(() => work.show(id)!.steps[0]!.state === 'running')
    return async () => {
      open()
      await ended(id)
      gone()
    }
  }
  const holds = [
    ['a busy Account', 2, 'one/1', 'an Account: one/1 runs 1 of 1 Attempts'],
    ['a full Slot', 1, 'holder/1', 'a slot: 1 of 1 taken'],
  ] as const

  for (const [hold, slots, login, said] of holds)
    await t.test(`queued for ${hold}`, async () => {
      // The first return counts from the end of the queue, to the millisecond.
      for (const [back, waits] of [
        [5 * 60_000, true],
        [60 * 60_000, true],
        [60 * 60_000 + 1, false],
      ] as const) {
        quota = reading(5)
        await host(slots)
        const free = await occupy(login)
        const { work: id } = await submit()
        await queues(id, said)
        // A pass in the middle of the queue changes nothing.
        minutes(30)
        await pass(wakeLane)
        minutes(31)
        const reset = inMs(back)
        quota = reading(85, reset)
        await free()
        await (waits ? succeedsAt : failsUntil)(id, reset)
      }
    })

  await t.test('queued for a busy Account that is over its ceiling for longer than the hour', async () => {
    // The queue lasts until the Account is idle: a longer queue alone does not turn it into a wait for the return known before.
    const known = inMs(70 * 60_000)
    quota = reading(85, known)
    await host(2)
    await failsUntil((await submit()).work, known)
    const free = await occupy('one/1')
    const { work: id } = await submit()
    await queues(id, holds[0][3])
    minutes(30)
    await pass(wakeLane)
    await says(id, holds[0][3])
    minutes(31)
    const reset = inMs(60 * 60_000)
    quota = reading(85, reset)
    await free()
    await succeedsAt(id, reset)
  })

  for (const [hold, slots, login, said] of [...holds, ['a full Slot that the Account itself takes', 1, 'one/1', 'a slot: 1 of 1 taken']] as const)
    await t.test(`queued, a wait for a return, then queued for ${hold}`, async () => {
      // 50 minutes of the hour went to the return, so 10 are left after the second queue, however long both were.
      for (const [left, waits] of [
        [10, true],
        [11, false],
      ] as const) {
        quota = reading(5)
        await host(slots)
        let free = await occupy(login)
        const { work: id } = await submit()
        await queues(id, said)
        minutes(40)
        let reset = inMs(50 * 60_000)
        quota = reading(85, reset)
        await free()
        await waitsFor(id, reset)
        free = await occupy(login)
        await waitsFor(id, reset)
        // The return passes while the place is taken: the queue starts there, by the controller's own timer.
        t.mock.timers.tick(50 * 60_000 - 300)
        await pass(wakeLane)
        await pass(() => t.mock.timers.tick(300))
        await says(id, said)
        minutes(70)
        reset = inMs(left * 60_000)
        quota = reading(85, reset)
        await free()
        await (waits ? succeedsAt : failsUntil)(id, reset)
      }
    })

  await t.test('an Attempt after the queue', async () => {
    // The time it ran counts. One that reached the time limit with a change starts the hour anew, without the queue before it,
    // also when the step waits 10 minutes for a return and queues again: 50 are left then.
    for (const [ran, timedOut, left, waits, again] of [
      [30, false, 30, true],
      [30, false, 31, false],
      [60, true, 60, true],
      [60, true, 61, false],
      [60, true, 50, true, true],
      [60, true, 51, false, true],
    ] as const) {
      quota = reading(5)
      await host(2)
      const free = await occupy('one/1')
      const { work: id } = await submit()
      await queues(id, holds[0][3])
      minutes(61)
      let reset = ''
      behave.worker = async (request) => {
        minutes(ran)
        reset = inMs((again ? 10 : left) * 60_000)
        quota = reading(100, reset)
        return timedOut
          ? { status: 'failed', reason: 'attempt timed out after 60 minutes', timedOut, change: await change(request.base!, 'half.txt'), quota }
          : { status: 'failed', reason: 'out of quota', unavailable: 'quota', quota }
      }
      quota = reading(5)
      await free()
      await soon(() => reset !== '')
      if (again) {
        await waitsFor(id, reset)
        const freeAgain = await occupy('one/1')
        t.mock.timers.setTime(Date.parse(reset))
        await queues(id, holds[0][3])
        minutes(70)
        reset = inMs(left * 60_000)
        quota = reading(85, reset)
        await freeAgain()
      }
      await (waits ? succeedsAt : failsUntil)(id, reset)
      behave.worker = succeed
    }
  })

  await t.test('no Worker registered for the step', async () => {
    // With every Slot taken `waiting` names the Slot, and the step queues; with a free one it names the missing Worker, and it does not.
    for (const full of [true, false]) {
      let reset = inMs(30 * 60_000)
      quota = full ? reading(5) : reading(85, reset)
      const gone = await host(1)
      const free = full ? await occupy('holder/1') : undefined
      const { work: id } = await submit()
      await (full ? queues(id, holds[1][3]) : waitsFor(id, reset))
      gone()
      await queues(id, full ? holds[1][3] : 'a Worker with develop.implement: none is registered')
      minutes(61)
      reset = inMs(5 * 60_000)
      quota = reading(85, reset)
      one()
      await free?.()
      await (full ? succeedsAt : failsUntil)(id, reset)
    }
  })

  await t.test('a restart forgets the queue before it', async () => {
    quota = reading(5)
    await host(1)
    const free = await occupy('holder/1')
    const { work: id } = await submit()
    await queues(id, holds[1][3])
    minutes(61)
    const reset = inMs(5 * 60_000)
    quota = reading(85, reset)
    await free()
    await waitsFor(id, reset)
    await host(1)
    await failsUntil(id, reset)
  })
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

test('failures in a row rest an Account 10 minutes, twice as long each time up to 160, whatever the reason, and an end the service named, a reading with room or a new login ends that sooner', {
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
  assert.deepEqual(
    await end(1, { unavailable: 'quota', quota: reading(5) }),
    ['over', 30],
    'a reading without a full window does not end the return that is known',
  )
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

  // The ceiling the row sets holds for an Account without one of its own, in routing and in the list.
  await ctx.fiber.dispose()
  await start(4, [], false, undefined, 'idle/1', ['other'], true, { quotaCeilingPercent: 60 })
  registerWorker('spare/1', ['other'], ['develop.implement'])
  add('row/1', { quota: async () => ({ quota: reading(70, 30) }) })
  assert.deepEqual(await step('row/1'), [false, 'over', 30])
  assert.equal(work.workers().find((worker) => worker.ref === 'row/1')!.quotaCeilingPercent, 60)
})

test('a block of one Account pauses its provider, over time and a restart, until that Account holds another login, works or is out of the settings; no other failure does', {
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

  // A block that is said while the lane reads the repository for another Account of the provider comes before that dispatch.
  await restart()
  add('midway/1')
  const said = await together('midway/1', 1)
  let armed = true
  let ended: Promise<unknown> | undefined
  // The lane asks for the places of an Account as it chooses, and then waits for git.
  work.registerWorker({
    ref: 'midway/2',
    runtime: 'fake',
    capabilities: ['develop.implement'],
    run: (request) => behave.worker(request, 'midway/2').then((result) => ({ ...result, report })),
    get concurrency() {
      if (armed) {
        armed = false
        setImmediate(() => {
          ended = said(0, block)
        })
      }
      return 1
    },
  })
  assert.deepEqual(await refs(), ['spare/1'])
  await ended
})

test('the newest reading of an Account routes, whichever Attempt ends last, and its age counts from when it was taken, the last question or the last quota failure', {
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
  // A newer one that names none is set aside for the return that is known, and is not what the next is compared with.
  end = await together('newest/1', 3)
  const first = reading(100, 200)
  minutes(1)
  const second = reading(100, 300)
  minutes(1)
  assert.deepEqual(await end(0, { unavailable: 'quota', quota: first }), ['over', 198])
  assert.deepEqual(await end(1, { unavailable: 'quota', quota: reading(5) }), ['over', 198])
  assert.deepEqual(await end(2, { unavailable: 'quota', quota: second }), ['over', 299])
  minutes(299)
  // Nor does a reading taken after that date and before the failure end the return the service named.
  end = await together('newest/1', 2)
  const dated = reading(100, 200)
  minutes(1)
  const between = reading(5, 300)
  minutes(1)
  assert.deepEqual(await end(0, { unavailable: 'quota', quota: dated }), ['over', 198])
  assert.deepEqual(await end(1, { status: 'succeeded', quota: between }), ['over', 198])
  remove()

  // A reading that a failure dropped still tells which ones are older: none of them becomes the known one, and a newer one does.
  for (const [unavailable, failed] of [
    ['quota', 'over'],
    ['signed-out', 'signed-out'],
  ] as const) {
    remove = add('dropped/1', { concurrency: 4 })
    end = await together('dropped/1', 4)
    const older = reading(10, 300)
    minutes(1)
    // Full without a return: a quota failure drops it as it comes, a refused login what was known.
    const dropped = reading(100)
    minutes(1)
    const newer = reading(20, 300)
    minutes(1)
    if (unavailable === 'signed-out') await end(0, { status: 'succeeded', quota: dropped })
    assert.deepEqual(await end(1, { unavailable, ...(unavailable === 'quota' ? { quota: dropped } : {}) }), [failed, 10])
    await end(2, { status: 'succeeded', quota: older })
    minutes(10)
    assert.deepEqual(marked('dropped/1'), ['blind'], `older than the one dropped: ${unavailable}`)
    assert.deepEqual(await end(3, { status: 'succeeded', quota: newer }), ['headroom'], `newer than the one dropped: ${unavailable}`)
    if (unavailable === 'quota') await end(0, { status: 'succeeded' })
    remove()
  }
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
  for (const [observedAt, wait] of [
    ['', 0],
    [hours(9), 10],
  ] as const) {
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
  // Nor is it a reading itself: where none is known, one taken before the question is.
  const unasked = reading(90, 300)
  minutes(1)
  remove = add('unread/1', { quota: async () => ({}) })
  assert.deepEqual(await (await together('unread/1', 1))(0, { status: 'succeeded', quota: unasked }), ['over', 299])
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
  for (const [unavailable, state] of [
    ['quota', 'headroom'],
    ['signed-out', 'blind'],
  ] as const) {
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

test('steps of one Work that ask for the same capability are answered by Workers of different providers, with no fallback to the provider that answered the other', {
  timeout: 300_000,
}, async (t) => {
  await ctx.fiber.dispose()
  await start(2)
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  const both = ['brainstorm.idea', 'brainstorm.synthesis']
  const fleet = (refs: string[], capabilities = both) => {
    const removes = refs.map((ref) => registerWorker(ref, capabilities))
    return () => removes.forEach((remove) => remove())
  }
  const asked: [string, string][] = []
  let used: Record<string, number> = {}
  const reading = (ref: string) => ({
    observedAt: new Date().toISOString(),
    windows: { five_hour: { percentUsed: used[ref] ?? 0, resetsAt: new Date(Date.now() + 3_600_000).toISOString() } },
  })
  const text = async (request: WorkerRequest, ref: string): Promise<WorkerResult> => (
    asked.push([request.step, ref]), { status: 'succeeded', text: `Text of ${request.step}.`, quota: reading(ref) }
  )
  behave.worker = text
  const brainstorm = (goal: string) => work.submit({ task: { title: 'Idea', goal }, workflow: 'brainstorm' }).then((receipt) => finished(receipt.work))
  const answered = (view: WorkView) => view.steps.map((step) => step.attempts.map((attempt) => [attempt.worker, attempt.status, attempt.unavailable]))
  const provider = (view: WorkView, step: number) => view.steps[step]!.attempts.at(-1)!.worker!.split('/')[0]

  // Three Workers of one provider and two of another: whatever the headroom and the last use, the ideas differ.
  const first = fleet(['a/1', 'a/2', 'a/3', 'b/1', 'b/2'])
  for (const [a, b] of [
    [10, 50],
    [50, 10],
    [30, 30],
  ] as const) {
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
  assert.deepEqual(
    asked.map(([step, ref]) => [step, ref]).filter(([step]) => step !== 'idea-b'),
    [
      ['idea-a', 'x/1'],
      ['synthesis', 'x/1'],
    ],
  )
  three.forEach((remove) => remove())

  // A provider whose Workers lack the Work's tier is not another provider: both ideas are answered by the one that has it.
  const tiers = [registerWorker('k/1', [...both, 'tier.economy']), registerWorker('k/2', [...both, 'tier.economy']), registerWorker('l/1', both)]
  const tiered = await work
    .submit({ task: { title: 'Idea', goal: 'Tier.' }, workflow: 'brainstorm', tier: 'economy' })
    .then((receipt) => finished(receipt.work))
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
  behave.worker = async (request, ref) =>
    ref === 'n/1'
      ? {
          status: 'failed',
          reason: 'out of quota',
          unavailable: 'quota',
          quota: {
            observedAt: new Date().toISOString(),
            windows: { five_hour: { percentUsed: 100, resetsAt: new Date(Date.now() + 2 * 3_600_000).toISOString() } },
          },
        }
      : ref === 'n/2'
        ? { status: 'failed', reason: 'signed out', unavailable: 'signed-out' }
        : text(request, ref)
  asked.length = 0
  const failed = await brainstorm('No fallback.')
  assert.equal(failed.status, 'failed')
  assert.equal(
    failed.reason,
    'step idea-b failed: no Worker is left for brainstorm.idea: m/1 (the provider that answered idea-a), m/2 (the provider that answered idea-a), n/1 (out of quota), n/2 (signed out)',
  )
  assert.deepEqual(
    asked.filter(([step, ref]) => step === 'idea-b' && ref.startsWith('m/')),
    [],
  )
  dead()

  // A step routed again after its Worker ended unavailable still goes to another provider than the other idea's.
  const again = fleet(['s/1', 's/2', 't/1', 't/2'])
  behave.worker = async (request, ref) => (ref === 't/1' ? { status: 'failed', reason: 'out of quota', unavailable: 'quota' } : text(request, ref))
  const moved = await brainstorm('Routed again.')
  assert.equal(moved.status, 'succeeded', moved.reason)
  assert.deepEqual(
    answered(moved)
      .slice(0, 2)
      .map((list) => list.map((one) => one[0])),
    [['s/1'], ['t/1', 't/2']],
  )
  again()

  // The only free Worker of the other provider is busy: the step waits for it, and says which.
  const pair = fleet(['u/1', 'v/1'])
  let held = ''
  let release = () => {}
  const gate = new Promise<void>((open) => {
    release = open
  })
  behave.worker = async (request, ref) =>
    request.step === 'idea-b' && request.work === held ? (asked.push([request.step, ref]), gate.then(() => text(request, ref))) : text(request, ref)
  const heldWork = await work.submit({ task: { title: 'Idea', goal: 'Holding v/1.' }, workflow: 'brainstorm' })
  held = heldWork.work
  await until(() => seen.worker.some((request) => request.work === held && request.step === 'idea-b'))
  const waiting = await work.submit({ task: { title: 'Idea', goal: 'Waiting for v/1.' }, workflow: 'brainstorm' })
  await until(() => seen.worker.some((request) => request.work === waiting.work && request.step === 'idea-a'))
  await until(() => /v\/1/.test(work.show(waiting.work)?.waiting ?? ''))
  assert.equal(
    seen.worker.some((request) => request.work === waiting.work && request.step === 'idea-b'),
    false,
    'idea-b is not given to the provider that answered idea-a',
  )
  release()
  const [one, two] = await Promise.all([finished(held), finished(waiting.work)])
  assert.deepEqual([one.status, two.status], ['succeeded', 'succeeded'])
  assert.equal(provider(two, 1), 'v')
  pair()
})

test('a stand-by Worker takes a step only when no regular Worker is left for it', { timeout: 300_000 }, async (t) => {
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
  const long = 'the text is too long for Muse: 68626 bytes, at most 64511'
  const refuse = async (): Promise<WorkerResult> => ({ status: 'failed', reason: long, unavailable: 'too-long' })
  behave.worker = async (request, ref) => (ref.startsWith('first/') ? refuse() : succeed(request, ref))
  const sibling = registerWorker('first/2')
  // The sibling was never used, so it is asked first; first/1 has headroom left in every sense and is not asked at all.
  const moved = await run()
  assert.deepEqual(
    [moved.status, attempts(moved)],
    [
      'succeeded',
      [
        ['first/2', 'too-long'],
        ['second/1', undefined],
      ],
    ],
    moved.reason,
  )
  assert.deepEqual(
    work
      .workers()
      .filter((worker) => worker.ref.startsWith('first/'))
      .map((worker) => worker.state),
    ['blind', 'blind'],
  )
  behave.worker = succeed
  assert.deepEqual(
    [attempts(await run()), attempts(await run())],
    [[['first/1', undefined]], [['first/2', undefined]]],
    'both Accounts take the next text that fits',
  )
  standby()
  behave.worker = refuse
  assert.equal(
    (await run()).reason,
    `step implement failed: no Worker is left for develop.implement: first/1 (${long}), first/2 (the text is too long for first, as first/1 said)`,
  )
  regular()
  sibling()

  // Asked once, back and busy, the regular Worker no longer holds back an idle stand-by.
  const again = [registerWorker('first/1')]
  behave.worker = async () => ({ status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' })
  const { work: open } = await submit()
  await until(() => work.show(open)!.waiting?.startsWith('the Worker first/1 for step implement, until ') === true)
  const { promise: held, resolve: free } = Promise.withResolvers<void>()
  again.push(
    work.registerWorker({
      ref: 'holder/1',
      login: 'first/1',
      runtime: 'fake',
      capabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
      run: async () => {
        await held
        return { status: 'succeeded', text: 'An idea.' }
      },
    }),
  )
  try {
    const { work: holding } = await work.submit({ task: { title: 'Idea', goal: 'Hold first/1.' }, workflow: 'brainstorm' })
    await until(() => work.show(holding)!.steps[0]!.state === 'running')
    behave.worker = succeed
    t.mock.timers.tick(10 * 60_000 + 1)
    wakeLane()
    await until(() => work.show(open)!.waiting === waited)
    again.push(registerWorker('second/1', ['other'], ['develop.implement']))
    for (let waits = 0; work.show(open)!.status === 'running' && waits < 500; waits++) await new Promise((done) => setTimeout(done, 10))
    assert.deepEqual(attempts(work.show(open)!), [
      ['first/1', 'overloaded'],
      ['second/1', undefined],
    ])
    assert.equal(work.show(holding)!.steps[0]!.state, 'running', 'first/1 is busy all the while')
    free()
    await finished(holding)
  } finally {
    free()
  }
  again.forEach((remove) => remove())

  // Two steps with one capability still go to two providers, so the stand-by answers the second.
  behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}.` })
  const ideas = [
    registerWorker('first/1', ['brainstorm.idea', 'brainstorm.synthesis']),
    registerWorker('second/1', ['other'], ['brainstorm.idea', 'brainstorm.synthesis']),
  ]
  const brainstorm = await finished((await work.submit({ task: { title: 'Idea', goal: 'Stand by.' }, workflow: 'brainstorm' })).work)
  assert.deepEqual(
    brainstorm.steps.map((step) => step.attempts.map((attempt) => attempt.worker)),
    [['first/1'], ['second/1'], ['first/1']],
    brainstorm.reason,
  )
  ideas.forEach((remove) => remove())
  // A provider that refused the text is no unused provider: the second idea goes to one that has an idea.
  behave.worker = async (request, ref) => (ref === 'second/1' ? refuse() : { status: 'succeeded', text: `Text of ${request.step}.` })
  const refused = ['first/1', 'first/2', 'second/1'].map((ref) => registerWorker(ref, ['brainstorm.idea', 'brainstorm.synthesis']))
  const both = await finished((await work.submit({ task: { title: 'Idea', goal: 'Too long for one.' }, workflow: 'brainstorm' })).work)
  assert.equal(both.status, 'succeeded', both.reason)
  assert.ok(
    both.steps.some((step) => step.attempts.some((attempt) => attempt.unavailable === 'too-long')),
    'the refusing provider was asked',
  )
  refused.forEach((remove) => remove())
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
  // sort asks for its own capability: a Worker that only brainstorms cannot take it.
  await assert.rejects(
    work.submit({ task: { title: 'Sort', goal: 'One finding a line.', known: 'None.', results: 'Export CSV.' }, workflow: 'sort' }),
    refused(/no Worker with findings.sort is ready/),
  )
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
  await assert.rejects(
    work.submit({ workflow: 'brainstorm', project: 'named', task: { title: 'Idea', goal: 'One.' }, topic: 'soil' }),
    refused(/^topic: the Workflow brainstorm .*research/),
  )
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
  t.after(registerWorker('pages/1', everyResearchStep))
  t.after(registerWorker('prose/1', ['brainstorm.idea', 'brainstorm.synthesis']))
  behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}.` })
  const projects = join(home, 'projects')
  rmSync(projects, { recursive: true, force: true })
  t.after(() => rmSync(projects, { recursive: true, force: true }))
  const task = { title: 'Mulch', goal: `Which mulch keeps water? ${nextSerial()}`, decides: 'What is bought.', evidence: 'Measurements.' }
  const ask = (project: string, more: object = {}) => work.submit({ workflow: 'research', project, task, reports: 1, ...more })
  const count = work.counts().total
  await assert.rejects(ask('garden'), refused(/^the Project garden is not there: .*; there are: named, stranger, third-repo$/))

  mkdirSync(join(projects, 'garden'), { recursive: true })
  mkdirSync(join(projects, 'Orchard'))
  mkdirSync(join(projects, 'named'))
  mkdirSync(join(projects, '.hidden'))
  mkdirSync(join(projects, 'two words'))
  writeFileSync(join(projects, 'file'), '')
  symlinkSync(join(projects, 'garden'), join(projects, 'link'))
  symlinkSync(join(projects, 'gone'), join(projects, 'dangling'))
  for (const name of ['../projects/garden', 'garden/', './garden', '..', '.hidden', 'two words', 'file', 'link', 'dangling', 'absent', 'x'.repeat(300)])
    await assert.rejects(ask(name), refused(/ is not there: .*; there are: garden, named, Orchard, stranger, third-repo$/), name)
  await assert.rejects(ask('garden', { task: { ...task, round: '7' } }), refused(/^round: the Project garden names no pull request destination$/))
  // What reads a repository takes a workspace alone, and is told of no other.
  await assert.rejects(work.submit({ workflow: 'investigate', project: 'garden', task }), refused(/reads a repository; repository is required/))
  await assert.rejects(
    work.submit({ workflow: 'development', project: 'garden', task: taskObject('No repository.') }),
    refused(/repository is required for the Workflow development/),
  )
  await assert.rejects(submit({ repository: join(projects, 'garden') }), refused(/is not a (git repository|workspace of this Host)/))
  assert.equal(work.counts().total, count)

  const bare = await finished((await ask('garden', { topic: 'soil' })).work)
  assert.deepEqual([bare.status, bare.project, bare.memory], ['succeeded', 'garden', undefined], bare.reason)
  assert.ok((await researchBy({ project: 'garden', topic: 'soil' })).some(([id]) => id === bare.id))
  assert.equal((await every()).find(({ id }) => id === bare.id)!.project, 'garden')
  writeFileSync(join(projects, 'garden', 'memory.md'), 'The beds are raised.\n')
  seen.worker = []
  const idea = await finished((await work.submit({ workflow: 'brainstorm', project: 'garden', task: { title: 'Beds', goal: 'Name one.' } })).work)
  assert.equal(await read(idea.memory), 'The beds are raised.\n')
  assert.ok(seen.worker.length === 3 && seen.worker.every(({ memory }) => memory === 'The beds are raised.\n'))

  // 53 there are, with the three workspaces and no name twice: 50 are named.
  rmSync(projects, { recursive: true })
  for (let i = 10; i < 60; i++) mkdirSync(join(projects, `bed-${i}`), { recursive: true })
  mkdirSync(join(projects, 'named'))
  const first = Array.from({ length: 50 }, (_, i) => `bed-${i + 10}`).join(', ')
  await assert.rejects(ask('absent'), (error: Error) => error.message.endsWith(`; there are: ${first} and 3 more`))
  rmSync(join(projects, 'bed-59'), { recursive: true })
  rmSync(join(projects, 'bed-58'), { recursive: true })
  rmSync(join(projects, 'bed-57'), { recursive: true })
  await assert.rejects(ask('absent'), (error: Error) => error.message.endsWith('bed-56, named, stranger, third-repo'))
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

test('Task refusal lists all wrong paths and declared fields without admitting a Work', async (t) => {
  const count = work.counts().total
  await assert.rejects(
    work.submit({
      repository: repo,
      workflow: 'development',
      task: {
        title: ' ',
        repairs: 'x',
        acceptance: [
          { id: 'repeat', requirement: 'one' },
          { id: 'repeat', requirement: 'two' },
          { id: 'Not slug', requirement: 'three' },
        ],
      },
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      for (const [path, why] of [
        ['goal', 'missing'],
        ['title', 'empty'],
        ['acceptance[1].id', 'repeated'],
        ['acceptance[2].id', 'not a slug'],
      ])
        assert.ok(error.message.includes(`${path}: ${why}`), error.message)
      assert.match(
        error.message,
        /Declared fields: title \(line, required\), goal \(text, required\), context \(text\), constraints \(list\), repairs \(line\), branch \(line\), acceptance \(criteria, required\)/,
      )
      return true
    },
  )
  for (const [fields, reason] of [
    [{ title: 'Two\nlines' }, /title: not one line/],
    [{ constraints: [] }, /constraints: empty/],
    [{ acceptance: [{ id: 'add-file', requirement: 'Add the file.', extra: true }] }, /acceptance\[0\].extra: not a field/],
  ] as const)
    await assert.rejects(
      work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('Refuse invalid fields.'), ...fields } }),
      refused(reason),
    )
  for (const branch of [
    'unknown/name',
    'feat-name',
    'feat/Upper',
    'feat/-start',
    'feat/.start',
    'feat/end-',
    'feat/end.',
    'feat/two--parts',
    'feat/two..parts',
    'feat/two-.parts',
    'feat/two.-parts',
    `feat/${'a'.repeat(51)}`,
  ]) {
    await assert.rejects(
      work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('Refuse a misfit branch.'), branch } }),
      (error: unknown) => {
        assert.ok(error instanceof ApiError && error.code === 'refused')
        for (const part of ['branch:', '<type>/<description>', 'feat', 'fix', 'docs', 'research', 'chore', 'release'])
          assert.ok(error.message.includes(part), error.message)
        return true
      },
    )
  }
  await assert.rejects(
    work.submit({
      repository: repo,
      workflow: 'development',
      task: { ...taskObject('A repair inherits its branch.'), repairs: 'w-unknown', branch: 'fix/repair' },
    }),
    refused(/branch:.*repairs/),
  )
  for (const workflow of ['brainstorm', 'investigate', 'research', 'review', 'attest', 'sort'] as const) {
    await assert.rejects(work.submit({ workflow, task: { title: 'No branch', goal: 'Read only.', branch: 'docs/prose' } }), refused(/branch: not a field/))
  }
  await assert.rejects(work.submit({ workflow: 'sort', task: { title: 'Sort', goal: 'One finding a line.' } }), refused(/known: missing; results: missing/))
  assert.equal(work.counts().total, count)
  const remove = registerWorker('branch-admission/1')
  t.after(remove)
  await git(repo, ['branch', 'chore'])
  try {
    await assert.rejects(
      work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('A type that is a branch.'), branch: 'chore/some-words' } }),
      refused(/branch:.*`?chore`?.*cannot hold chore\/\.\.\./),
    )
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

test('the stand-in gh keeps every update of calls that run at once, reads whole, and is not stopped by a dead lock', { timeout: 300_000 }, async (t) => {
  await gitHost(t)
  const state = join(home, 'github.json')
  const gh = fileURLToPath(new URL('./fixtures/gh.mjs', import.meta.url))
  const run = (...args: string[]) =>
    new Promise<number | null>((done) => {
      const child = spawn(process.execPath, [gh, ...args], { env: process.env, stdio: 'ignore' })
      child.on('close', done)
    })
  const kept = github()
  t.after(() =>
    setGithub((s) => {
      s.prs = kept.prs
      s.calls = kept.calls
    }),
  )
  setGithub((s) => {
    s.prs = [
      {
        number: 1,
        url: 'https://github.com/test/project/pull/1',
        title: 't',
        body: '',
        state: 'OPEN',
        isDraft: false,
        baseRefName: 'dev',
        headRefName: 'x',
        headRefOid: '',
        comments: [],
      },
    ]
    s.calls = []
  })
  const bodies = Array.from({ length: 24 }, (_, i) => {
    const file = join(home, `comment-${i}.txt`)
    writeFileSync(file, `comment ${i}`)
    return file
  })
  let running = true
  let reads = 0
  const reader = (async () => {
    while (running) {
      github()
      reads++
      await new Promise((done) => setTimeout(done, 1))
    }
  })()
  const codes = await Promise.all(bodies.map((file) => run('pr', 'comment', '1', '--repo', 'test/project', '--body-file', file)))
  running = false
  await reader
  assert.deepEqual(
    codes,
    bodies.map(() => 0),
  )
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

test("a research round is asked for with a Project that names a destination, and each succeeded Work posts its stored result once on the round's pull request", {
  timeout: 300_000,
}, async (t) => {
  await gitHost(t)
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memoryFile, 'Never quote the private line of the Memory.\n')
  t.after(() => rmSync(memoryFile, { force: true }))
  const round = 77
  setGithub((s) => {
    s.prs.push({
      number: round,
      url: `https://github.com/test/project/pull/${round}`,
      title: 'Round',
      body: '',
      state: 'OPEN',
      isDraft: false,
      baseRefName: 'dev',
      headRefName: 'research/round',
      headRefOid: 'a'.repeat(40),
      comments: [],
    })
  })
  const credential = 'made-up-research-login-value-1234567890'
  const task = (goal: string, over: Record<string, unknown> = {}) =>
    Object.fromEntries(
      Object.entries({ title: 'Which interface', goal, decides: 'Which interface.', evidence: 'The endpoints.', round: String(round), ...over }).filter(
        ([, value]) => value !== undefined,
      ),
    )
  const ask = (goal: string, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    work.submit({ workflow: 'research', project: 'named', task: task(goal, over), ...extra } as any)

  // Admission.
  for (const bad of ['0', '012', '7 7', '#77', 'one', '', 0, -1, 1.5, 1e21])
    await assert.rejects(ask('Bad round.', { round: bad }), refused(/round: expected the number of the round's pull request, such as 61/))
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
  behave.worker = async () => ({ status: 'succeeded', text, model: 'model-x' })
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
  const posted = async (id: string) => {
    await until(() => !!work.show(id)!.publication?.attempts.length)
    return work.show(id)!
  }
  const view = await posted(done.id)
  assert.equal(mine(done.id).length, 1)
  const body: string = mine(done.id)[0].body
  assert.equal(body.split('\n')[0], `System Host: research Work ${done.id} (research version ${done.workflow.version})`)
  assert.ok(body.includes('**Which interface**'))
  assert.ok(body.includes(`- Task: \`${done.task}\``))
  for (const step of done.steps) {
    const attempt = step.attempts.findLast((a) => a.output)
    if (attempt)
      assert.ok(
        body.includes(
          `- ${step.id} (${attempt.worker}, model-x): \`${attempt.output}\`${step.writer === undefined || step.writer === attempt.worker ? '' : `, for the report by ${step.writer}`}\n`,
        ),
        step.id,
      )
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
  assert.ok(
    mine(second.id)[0].body.includes('\n\n**Note:** all reports are by one provider: research.\n\n'),
    'the comment says that one provider wrote every report',
  )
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
  assert.ok(
    mixedBody.includes('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n```\n'),
    'a short reference surviving the address code span makes the result shown as written',
  )
  assert.ok(mixedBody.includes(`\n${mixedText}\n`), 'the mixed references stay as written inside the fence')
  assert.ok(!mixedBody.includes(`\`${address}\``), 'the as-written result has no address code span made by the Host')

  behave.worker = async () => ({ status: 'succeeded', text: `See ${address} for it.` })
  const numeric = await finished((await ask('Numeric round.', { round })).work)
  await posted(numeric.id)
  assert.equal(mine(numeric.id).length, 1)
  const coded: string = mine(numeric.id)[0].body
  assert.ok(coded.includes(`\`${address}\``) && !coded.includes('shown as written'))
  const asked = github()
    .calls.filter((c: any) => c.args[1] === 'markdown')
    .map((c: any) => c.input.text as string)
  assert.ok(
    asked.length >= 2 && asked.at(-1)!.includes(`\`${address}\``) && coded.includes(asked.at(-1)!.trim()),
    'the host rendered the code form again, and posted it',
  )
  behave.worker = async () => ({ status: 'succeeded', text: 'See other/project#12 for it.' })
  const short = await finished((await ask('Short reference.')).work)
  await posted(short.id)
  assert.equal(mine(short.id).length, 1)
  assert.ok(
    mine(short.id)[0].body.includes('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n```\n'),
  )

  setGithub((s) => {
    s.users = ['someone']
  })
  const mentionText = 'Ask &#64;someone for it.'
  behave.worker = async () => ({ status: 'succeeded', text: mentionText })
  const mention = await finished((await ask('Surviving mention.')).work)
  await posted(mention.id)
  assert.equal(mine(mention.id).length, 1)
  const mentionBody: string = mine(mention.id)[0].body
  assert.ok(
    mentionBody.includes('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n```\n'),
    'a mention surviving the usual form makes the result shown as written',
  )
  assert.ok(mentionBody.includes(`\n${mentionText}\n`), 'the surviving mention stays as written inside the fence')
  setGithub((s) => {
    delete s.users
  })

  // A result too long for a comment is cut at a line end, with its note before it.
  const lines = Array.from({ length: 7000 }, (_, i) => `line ${i} of the result`).join('\n')
  const cut = roundComment({ admitted, view: done } as any, 'T', { id: 'artifact-r', text: `\`\`\`\n${lines}` })
  assert.ok(cut.line.length + 2 + cut.text.length <= 60_000)
  const note = 'The result is longer than a comment holds: what follows is its beginning, and the whole is in the result Artifact artifact-r.'
  assert.ok(cut.text.indexOf(note) !== -1 && cut.text.indexOf(note) < cut.text.indexOf('```'))
  const tail = cut.text.slice(cut.text.indexOf('```'))
  assert.ok(tail.split('\n').at(-1)!.startsWith('line ') && /^line \d+ of the result$/.test(tail.split('\n').at(-1)!))

  // A line of the Memory is taken out before the paths in it are replaced.
  const remembered = `Read ${homedir()}/notes before the start.`
  assert.ok(
    roundComment({ admitted, view: done } as any, 'T', { id: 'artifact-r', text: `It says: ${remembered}` }, `- ${remembered}\n`).text.endsWith(
      'It says: [line of the Memory]',
    ),
  )

  // A credential is not posted; a closed pull request is `failed` until it is open again; a failed Work posts nothing.
  // The usual form splits the second value with a code span at its mention: only the form shown as written holds it whole.
  const split = 'made-up-cookie-@alice-value-1234567890'
  const removeLogin = work.registerWorker({
    ref: 'research/login',
    runtime: 'fake',
    capabilities: ['unused'],
    secrets: async () => [credential, split],
    run: async () => ({ status: 'failed' }),
  })
  for (const value of [credential, split]) {
    behave.worker = async () => ({ status: 'succeeded', text: `Holds ${value}` })
    const leaked = await finished((await ask(`Leak ${value === split ? 'the second' : 'it'}.`)).work)
    const refusedView = await posted(leaked.id)
    assert.match(refusedView.publication!.reason!, /research\/login.*replace/)
    assert.equal(refusedView.publication!.attempts.at(-1)!.outcome, 'failed')
    assert.equal(mine(leaked.id).length, 0)
    assert.equal(JSON.stringify(work.show(leaked.id)).includes(value), false)
  }
  removeLogin()
  behave.worker = async () => {
    setGithub((s) => {
      s.prs.find((p: any) => p.number === round).state = 'CLOSED'
    })
    return { status: 'succeeded', text: 'Closed.' }
  }
  const closed = await finished((await ask('Closed round.')).work)
  assert.match((await posted(closed.id)).publication!.reason!, /round's pull request is not open/)
  assert.equal(mine(closed.id).length, 0)
  setGithub((s) => {
    s.prs.find((p: any) => p.number === round).state = 'OPEN'
  })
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
  await assert.rejects(
    work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair unpublished.'), repairs: failed.id } }),
    /repairs:.*Host never published/,
  )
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
  assert.equal(github().prs.length, opened + 1)

  await assert.rejects(
    work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair.'), repairs: control.id }, replay: 'x' }),
    refused(/replay:.*repair/),
  )
  await assert.rejects(work.submit({ workflow: 'review', task: { title: 'Review.', reviews: control.id }, replay: 'x' }), refused(/replay:.*review/))
})

test('a publication leaves an empty part out, names the step of each of several statements, and keeps what would break out of its place inside', async (t) => {
  const at = '2026-12-20T00:00:00.000Z'
  const observed = (step: string, extra: object) => [
    { type: 'dispatched', at, step, attempt: `${step}-1`, worker: 'fake/1' },
    { type: 'observed', at, step, attempt: `${step}-1`, status: 'succeeded', ...extra },
  ]
  const state = (workflow: string, ...events: object[]) =>
    fold({
      id: 'w-summary',
      events: [{ type: 'admitted', at, key: 'key', request: 'request', workflow: expandPools(workflows[workflow]!, () => []), task: 'task' }, ...events] as any,
    })
  const record = folded('The record of the Work: Workflow, base commit, Attempts, Check').map((line) =>
    line.replace(', base commit, Attempts, Check', ', Attempts'),
  )

  await t.test('without criteria and Check, with two steps', () => {
    const body = publicationBody(
      state('brainstorm', ...observed('idea-a', { summary: '@someone fixes #12 <b>summary</b>' }), ...observed('idea-b', { summary: 'Another.' })),
      { title: 'A summary', goal: 'Choose a course.' },
      [],
    )
    assert.deepEqual(outline(body), ['## What changes', '### Goal', "### Worker's summary", "### Worker's summary", '## Details', ...record])
    assert.ok(
      body.includes('(idea-a, idea-a-1)\n\n```\n@someone fixes #12 <b>summary</b>\n```\n') && body.includes('(idea-b, idea-b-1)\n\n```\nAnother.\n```\n'),
      body,
    )
    assert.ok(!body.includes('undefined'), body)
  })
  await t.test('a long line of a statement is broken at spaces, and nothing else in it changes', () => {
    const word = 'w'.repeat(120)
    const summary = `${'a'.repeat(49)} ${'b'.repeat(50)} c  d\n\n- ${word} \`\`\` e\n${'f'.repeat(50)} ${'g'.repeat(50)}`
    const body = publicationBody(state('brainstorm', ...observed('idea-a', { summary })), { title: 'T', goal: 'G' }, [])
    assert.ok(
      body.includes(`\n\n\`\`\`\`\n${'a'.repeat(49)} ${'b'.repeat(50)}\nc  d\n\n-\n${word}\n\`\`\` e\n${'f'.repeat(50)}\n${'g'.repeat(50)}\n\`\`\`\`\n`),
      body,
    )
  })
  await t.test('without a goal and a statement', () => {
    assert.deepEqual(outline(publicationBody(state('brainstorm', ...observed('idea-a', {})), { title: 'Nothing said' }, [])), ['## Details', ...record])
  })
  await t.test('the command of a Check has its paths replaced', () => {
    const checked = state('development')
    checked.admitted.repository = '/srv/repo'
    checked.view.check = {
      name: 'check',
      verdict: 'pass',
      subject: 'c',
      run: 'sh /srv/repo/check.sh /srv/other/x',
      durationMs: 5,
      exitCode: 0,
      timedOut: false,
    } as any
    assert.ok(publicationBody(checked, { title: 'T', goal: 'G' }, []).includes('\nCommand: `sh check.sh [path outside repository]`\n'))
  })
  await t.test('a criterion no report names, and a requirement that would leave its cell', () => {
    const body = publicationBody(
      state('development'),
      {
        title: 'T',
        goal: 'G',
        acceptance: [
          { id: 'plain', requirement: '# Keep `a|b`\nand **c**.' },
          { id: 'raw', requirement: 'Close </details> |\n```\nnow' },
        ],
      },
      [],
    )
    assert.ok(
      body.includes('\n| `plain` | not reported | # Keep `a\\|b` and **c**. |\n| `raw` | not reported | ```` Close </details> \\| ``` now ```` |\n\n'),
      body,
    )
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
  ] as const)
    await t.test(`a Task field with ${name} is ${inside ? 'rendered' : 'fenced'}`, () => {
      const body = publicationBody(state('development'), { title: 'T', goal: 'G', context: text, constraints: ['*Last.*'] }, [])
      const fence = text.includes('```') ? '````' : '```'
      assert.ok(body.includes(`\n\n### Context\n\n${inside ? text : `${fence}\n${text}\n${fence}`}\n\n### Constraints\n\n- *Last.*\n\n</details>\n`), body)
    })
})

test('the report asks the git host once for a repository, stores nothing, and gives a pull request it cannot read as unknown', {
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
  assert.deepEqual([result.acceptedOutcomes.count, result.acceptedOutcomes.inputTokens, result.timeToMerge.count], [1, 7, 1])
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  // From the ledger: each Work dispatched its Worker step first and its Check later.
  const waits = [first, second, repair]
    .map(
      (one) =>
        Date.parse((ledger.get(one.id) as import('../src/record.ts').WorkRecord).events.filter((event) => event.type === 'dispatched')[0]!.at) -
        Date.parse(one.admittedAt),
    )
    .sort((a, b) => a - b)
  assert.deepEqual(
    result.projects?.map((one) => [one.direct.works, one.direct.toFirstDispatch, one.providers.map((spent) => spent.inputTokens)]),
    [[3, { count: 3, medianMs: waits[1], p95Ms: waits[2], longestMs: waits[2] }, [21]]],
    'the Host gives the report the time of each first dispatch',
  )
  assert.deepEqual(result.criteria, { declared: 2, met: 2, worksWithoutReport: 0 }, 'the two first Works; the repair is no first Work')
  assert.equal(result.timeToMerge.longestMs, Date.parse('2026-12-05T00:00:00Z') - Date.parse(second.admittedAt))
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
  // A pull request the git host gives as closed is closed, and no accepted outcome.
  setGithub((s) => {
    s.prs.find((p: any) => p.number === second.publication!.number).state = 'CLOSED'
  })
  const closed = await work.report(period)
  assert.deepEqual([closed.pullRequests.open, closed.pullRequests.closed, closed.pullRequests.merged, closed.acceptedOutcomes.count], [0, 1, 1, 1])

  // A date alone is the start of that day in UTC, whatever the zone of the machine.
  const zone = process.env.TZ
  t.after(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  const day = first.admittedAt.slice(0, 10)
  const nextDay = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    process.env.TZ = tz
    const inDay = await work.report({ since: day, until: nextDay })
    assert.deepEqual(
      inDay.works,
      (await work.report({ since: `${day}T00:00:00Z`, until: `${nextDay}T00:00:00Z` })).works,
      `a date alone is read in UTC in ${tz}`,
    )
  }
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
  // A merge time that is no time leaves the pull request unknown, and the rest of the report is given.
  setGithub((s) => {
    const pr = s.prs.find((p: any) => p.number === first.publication!.number)
    pr.state = 'MERGED'
    pr.mergedAt = 'not a time'
  })
  const odd = await work.report(period)
  operations['work.report'].result.parse(odd)
  assert.deepEqual([odd.pullRequests.merged, odd.pullRequests.closed, odd.pullRequests.unknown.map((one) => one.work)], [0, 1, [first.id]])
  assert.match(odd.pullRequests.unknown[0]!.reason, /no time/)
  assert.equal(odd.acceptedOutcomes.count, 0)
  assert.equal(odd.timeToMerge.count, 0)

  // A pull request the git host does not name is unknown, and the others are read.
  const kept = github().prs
  setGithub((s) => {
    s.prs = s.prs.filter((p: any) => p.number !== first.publication!.number)
  })
  const unnamed = await work.report(period)
  assert.deepEqual([unnamed.pullRequests.merged, unnamed.pullRequests.closed, unnamed.pullRequests.unknown.map((one) => one.work)], [0, 1, [first.id]])
  assert.match(unnamed.pullRequests.unknown[0]!.reason, /did not name/)
  setGithub((s) => {
    s.prs = kept
  })

  setGithub((s) => {
    s.mode = 'unreachable'
  })
  const unreached = await work.report(period)
  assert.deepEqual(
    [unreached.works.total, unreached.pullRequests.unknown.map((one) => one.reason)],
    [3, ['could not reach github.com', 'could not reach github.com']],
  )

  setGithub((s) => {
    s.mode = 'signed-out'
  })
  const unread = await work.report(period)
  assert.deepEqual(
    [unread.pullRequests.recorded, unread.pullRequests.merged, unread.acceptedOutcomes.count, unread.pullRequests.unknown.map((one) => one.work).sort()],
    [2, 0, 0, [first.id, second.id].sort()],
  )
  assert.match(unread.pullRequests.unknown[0]!.reason, /gh auth login/)
  const record = ledger.get(first.id)! as import('../src/record.ts').WorkRecord
  const terminal = record.events.findLast((event) => event.type === 'terminal')!
  await ledger.put(first.id, {
    ...record,
    events: [
      { ...record.events[0], key: 'schedule/report-watch/0' },
      ...record.events.slice(1),
      { type: 'published', at: new Date(Date.parse(terminal.at) + 60_000).toISOString(), outcome: 'failed', reason: 'publication later than termination' },
    ],
  })
  try {
    const timed = await work.report({ since: first.admittedAt, until: second.admittedAt })
    assert.equal(
      timed.scheduleDuration.p95Ms,
      Date.parse(terminal.at) - Date.parse(first.admittedAt),
      'duration ends at the last terminal event, not later publication',
    )
  } finally {
    await ledger.put(first.id, record)
  }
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
  type Account = string | (Partial<Worker> & { ref: string; answer?: WorkerResult; joining?: Account[] })
  const quotaAt =
    (percentUsed: number, resetsIn = 3_600_000): Worker['quota'] =>
    async () => ({
      quota: { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed, resetsAt: new Date(Date.now() + resetsIn).toISOString() } } },
    })
  const out = (unavailable: 'quota' | 'signed-out' | 'overloaded' | 'too-long'): WorkerResult => ({ status: 'failed', reason: unavailable, unavailable })
  let number = 0
  /** One research over these Accounts: which wrote a report, in name order, what the synthesis read, and which were asked. */
  const research = async (accounts: Account[], reports?: number, before = async () => {}) => {
    const asked: string[] = []
    const removes: (() => void)[] = []
    // `joining` are Accounts that register while this one works, so that no earlier lane has read them.
    const register = (one: Account): void => {
      const { answer, joining = [], ...worker } = typeof one === 'string' ? ({ ref: one } as Exclude<Account, string>) : one
      removes.push(
        work.registerWorker({
          runtime: 'fake',
          capabilities: ['research.investigate'],
          ...worker,
          run: async (request) => (asked.push(worker.ref), joining.forEach(register), answer ?? { status: 'succeeded', text: `Report ${request.step}` }),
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
  await t.test('a provider that refused the text as too long is no unused provider: the lane goes to one that has a report', async () => {
    const long = out('too-long')
    const run = await research([{ ref: 'b/1', answer: long }, { ref: 'b/2', answer: long }, 'c/1', 'c/2'], 2)
    succeeded(run, ['c/1', 'c/2'], /^all reports are by one provider: c$/)
  })
  await t.test('an unused provider whose only Account is over the ceiling is not free, and an Account of a used one is read before it is chosen', async () => {
    const run = await research([
      'a/1',
      {
        ref: 'b/1',
        answer: out('quota'),
        joining: [
          { ref: 'd/1', quota: quotaAt(100) },
          { ref: 'c/2', quota: quotaAt(100) },
          { ref: 'c/3', quota: quotaAt(5) },
        ],
      },
      'c/1',
    ])
    succeeded(run, ['a/1', 'c/1', 'c/3'])
    assert.deepEqual(run.asked, ['a/1', 'b/1', 'c/1', 'c/3'])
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
  await t.test('two reports of one provider: the reason names it', async () => {
    succeeded(await research(['a/1', 'a/2', { ref: 'b/1', answer: out('quota') }]), ['a/1', 'a/2'], /^all reports are by one provider: a$/)
    succeeded(await research(['a/1', 'a/2']), ['a/1', 'a/2'], /^all reports are by one provider: a$/)
    const dropped = await research(['a/1', 'a/2', 'b/1'], 3, async () => {
      behave.worker = async (request) =>
        request.inputs?.[0]?.step === 'b/1.report' ? { status: 'failed', reason: 'no block' } : { status: 'succeeded', text: `Text of ${request.step}` }
    })
    assert.deepEqual(dropped.read, ['a/1.citations', 'a/2.citations'])
    assert.match(
      dropped.view.reason!,
      /^the pool reports went on with 2 of 3 reports, 1 missing: reports-\d; all reports are by one provider: a$/,
      'a report that dropped out is not counted',
    )
    await assert.rejects(
      research([
        { ref: 'a/1', login: 'one' },
        { ref: 'b/1', login: 'one' },
      ]),
      refused(/the pool reports needs 2 Accounts with research\.investigate; this Host has 1: one/),
    )
  })
  await t.test('more lanes than able Accounts, and one Account asked once, whatever its answer or its refs', async () => {
    succeeded(await research(['a/1', 'b/1'], 5), ['a/1', 'b/1'], /the pool reports went on with 2 of 5 reports, 3 missing: reports-3, reports-4, reports-5/)
    succeeded(
      await research(['a/1', { ref: 'c/1', login: 'one', concurrency: 2 }, { ref: 'c/2', login: 'one', concurrency: 2 }], 3),
      ['a/1', 'c/1'],
      /1 missing/,
    )
    const failing = await research(['a/1', 'b/1', { ref: 'c/1', answer: { status: 'failed', reason: 'no page opened' } }], 4)
    succeeded(failing, ['a/1', 'b/1'], /2 missing/)
    assert.deepEqual(failing.asked, ['a/1', 'b/1', 'c/1'])
    // A lane waits for no Account to be back: the other reports go on.
    succeeded(await research(['a/1', 'b/1', { ref: 'soon/1', quota: quotaAt(100, 1_800_000) }], 3), ['a/1', 'b/1'], /1 missing/)
  })
  await t.test('a Work that went on without a lane and failed later is reported under the step that ended it', async () => {
    const { view } = await research(['a/1', 'b/1', { ref: 'c/1', answer: { status: 'failed', reason: 'no page opened' } }], 3, async () => {
      behave.worker = async (request) =>
        request.step === 'synthesis' ? { status: 'failed', reason: 'no text' } : { status: 'succeeded', text: `Text of ${request.step}` }
    })
    assert.equal(view.reason, 'step synthesis failed: no text')
    assert.equal(view.result, undefined, 'the text of an earlier step is no result of the Work')
    assert.deepEqual(
      view.steps.filter((step) => step.state === 'failed').map((step) => step.id.replace(/\d/, 'n')),
      ['reports-n.report', 'synthesis'],
    )
    assert.deepEqual((await work.report({ since: view.admittedAt })).schedules[0]!.otherSteps, { synthesis: 1 })
  })
  await t.test('a stand-by takes a lane only when no regular Account is left', async () => {
    const standby = { ref: 'z/1', capabilities: ['other'], standby: ['research.investigate'] }
    succeeded(await research([standby, 'a/1', 'b/1', 'b/2'], 3), ['a/1', 'b/1', 'b/2'])
    succeeded(await research([standby, 'a/1', 'b/1'], 3), ['a/1', 'b/1', 'z/1'])
    succeeded(await research([standby, 'a/1']), ['a/1', 'z/1'])
    succeeded(await research([standby, 'a/1', 'a/2', 'a/3'], 3), ['a/1', 'a/2', 'a/3'], /^all reports are by one provider: a$/)
  })
  for (const waits of [true, false])
    await t.test(
      `a lane ${waits ? 'that waits for a busy Account goes to another one' : 'with no busy Account goes to one that is back while another lane runs,'} at its return`,
      async (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
        /** Bounded by its looks: the clock stands still. */
        const soon = async (what: string, seen: () => boolean) => {
          for (let looks = 0; !seen() && looks < 1000; looks++) await new Promise((done) => setTimeout(done, 10))
          assert.ok(seen(), what)
        }
        let release = () => {}
        const gate = new Promise<void>((open) => {
          release = open
        })
        t.after(() => release())
        t.after(
          work.registerWorker({
            ref: 'b/1',
            runtime: 'fake',
            capabilities: ['brainstorm.idea', 'brainstorm.synthesis', ...(waits ? ['research.investigate'] : [])],
            run: async () => {
              await gate
              return { status: 'succeeded', text: 'An idea.' }
            },
          }),
        )
        const held = (await work.submit({ workflow: 'brainstorm', task: { title: 'Hold b until d is back', goal: `Hold it, ${waits}.` } })).work
        await soon('b/1 is busy', () => work.show(held)!.steps[0]!.state === 'running')
        const resetsAt = new Date(Date.now() + 300).toISOString()
        let percentUsed = 100
        t.after(registerWorker('a/1', ['research.investigate']))
        t.after(
          work.registerWorker({
            ref: 'd/1',
            runtime: 'fake',
            capabilities: ['research.investigate'],
            quota: async () => ({ quota: { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed, resetsAt } } } }),
            run: (request) => behave.worker(request, 'd/1'),
          }),
        )
        // The other lane's report stays open, so that no end of an Attempt has the controller look again.
        behave.worker = async (request, ref) => {
          if (ref === 'a/1') await gate
          return { status: 'succeeded', text: `Text of ${request.step}` }
        }
        const { work: id } = await work.submit({ workflow: 'research', project: 'named', task: task(`Take the one that is back, ${waits}`), reports: 2 })
        try {
          if (waits) await soon('the lane waits for b/1', () => work.show(id)!.waiting === 'an Account: b/1 runs 1 of 1 Attempts')
          else await soon('a/1 runs the other lane', () => work.show(id)!.steps.some((step) => step.state === 'running'))
          // The pass that found d/1 over its ceiling has ended.
          await new Promise((done) => setTimeout(done, 100))
          percentUsed = 5
          t.mock.timers.tick(300)
          await soon('d/1 is back and takes the lane', () => work.show(id)!.steps.some((step) => step.attempts[0]?.worker === 'd/1'))
          assert.equal(work.show(held)!.steps[0]!.state, 'running', 'b/1 never became free')
        } finally {
          release()
          await Promise.all([id, held].map(finished))
        }
      },
    )
  await t.test('with one provider writing, a lane waits for the busy regular Account of a second provider', async () => {
    let release = () => {}
    const gate = new Promise<void>((open) => {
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
  })
  await t.test('with two providers writing, a lane uses an idle Account of a used provider without waiting for a busy third provider', async (t) => {
    let release = () => {}
    const reports = new Promise<void>((open) => {
      release = open
    })
    t.after(async () => {
      release()
      await ctx.fiber.dispose()
      await start(6)
    })
    t.after(
      work.registerWorker({
        ref: 'c/1',
        runtime: 'fake',
        capabilities: ['brainstorm.idea', 'brainstorm.synthesis', 'research.investigate'],
        run: (request) => new Promise((resolve) => request.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true })),
      }),
    )
    const held = (await work.submit({ workflow: 'brainstorm', task: { title: 'Hold c', goal: 'Never finish.' } })).work
    await until(() => work.show(held)!.steps[0]!.state === 'running')
    for (const ref of ['a/1', 'b/1', 'a/2']) t.after(registerWorker(ref, ['research.investigate']))
    behave.worker = async (request, ref) => {
      if (request.step.endsWith('.report') && ref !== 'a/2') await reports
      return { status: 'succeeded', text: `Text of ${request.step}` }
    }
    const receipt = await work.submit({ workflow: 'research', project: 'named', task: task('Do not wait for c'), reports: 3 })
    const lanes = () => work.show(receipt.work)!.steps.filter((step) => step.id.endsWith('.report'))
    await until(
      () =>
        lanes()
          .slice(0, 2)
          .every((step) => step.state === 'running') &&
        (lanes()[2]!.attempts.length > 0 || /c\/1 runs 1 of 1/.test(work.show(receipt.work)!.waiting ?? '')),
    )
    assert.deepEqual(
      lanes()
        .slice(0, 2)
        .map((step) => [step.state, step.attempts[0]?.worker]),
      [
        ['running', 'a/1'],
        ['running', 'b/1'],
      ],
    )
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
    behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}` })
    work.registerWorker({
      ref: 'b/holder',
      login: 'b',
      runtime: 'fake',
      capabilities: ['develop.implement'],
      run: (request) => new Promise((resolve) => request.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true })),
    })
    const held = (await submit()).work
    await until(() => work.show(held)!.steps[0]!.state === 'running')
    registerWorker('a/2', investigates)
    const second = () =>
      work.registerWorker({ ref: 'b/1', login: 'b', runtime: 'fake', capabilities: investigates, run: (request) => behave.worker(request, 'b/1') })
    second()
    steps()
    const { work: id } = await work.submit({ workflow: 'research', project: 'named', task: task('Restarted'), reports: 2 })
    const wrote = () =>
      work
        .show(id)!
        .steps.filter((step) => step.id.endsWith('.report'))
        .flatMap((step) => step.attempts.map((one) => one.worker!.split('/')[0]))
    await until(() => work.show(id)!.steps.some((step) => step.id.endsWith('.report') && step.state === 'succeeded'))
    assert.deepEqual(wrote(), ['a'], 'the other lane waits for the busy Account of b')
    await ctx.fiber.dispose()
    await start(6, [], false, undefined, 'a/1', investigates, false)
    registerWorker('a/2', investigates)
    await new Promise((done) => setTimeout(done, 100))
    second()
    steps()
    work.rowsMounted()
    assert.equal((await finished(id)).status, 'succeeded')
    assert.deepEqual(wrote(), ['a', 'b'])
    behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!) })
    registerWorker('b/holder')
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

test("the number of reports is refused below the pool's minimum, when it is not a whole number, and for a Workflow without a pool", async (t) => {
  for (const ref of ['a/1', 'b/1'])
    t.after(registerWorker(ref, ['research.investigate', 'research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']))
  const count = work.counts().total
  const task = { title: 'Question', goal: 'Sources', decides: 'A course', evidence: 'Pages' }
  for (const reports of [0, -2, 2.5, '3', 101] as number[])
    await assert.rejects(work.submit({ workflow: 'research', project: 'named', task, reports }), refused(/^reports: expected a whole number from 1 to 100/))
  await assert.rejects(
    work.submit({ workflow: 'brainstorm', task: { title: 'Idea', goal: 'One' }, reports: 3 }),
    refused(/^reports: the Workflow brainstorm has no pool/),
  )
  assert.equal(work.counts().total, count)
  const [three, two] = [
    await work.submit({ workflow: 'research', project: 'named', task, reports: 3 }),
    await work.submit({ workflow: 'research', project: 'named', task, reports: 2 }),
  ]
  assert.notEqual(three.work, two.work, 'another number is another request')
  await Promise.all([finished(three.work), finished(two.work)])
})

test('a stored research version 7 is read, and one stopped halfway is resumed by the providers in its step names', { timeout: 300_000 }, async (t) => {
  const workflow = JSON.parse(readFileSync(new URL('./fixtures/research-v7.json', import.meta.url), 'utf8'))
  const artifacts = ctx.get('artifacts')!
  const put = async (kind: string, text: string) => (await artifacts.putText({ kind, text, work: 'w-v7' })).id
  const task = await put('task', JSON.stringify({ title: 'Question', goal: 'Sources', decides: 'A course', evidence: 'Pages' }))
  const at = '2026-01-01T00:00:00.000Z'
  const done = async (step: string, worker: string) => [
    { type: 'dispatched', at, step, attempt: `w-v7.${step}.1`, worker },
    { type: 'observed', at, step, attempt: `w-v7.${step}.1`, status: 'succeeded', output: await put('worker-output', `Text of ${step}`) },
  ]
  const half = [
    { type: 'admitted', at, key: 'v7', request: 'v7', task, workflow },
    ...(await done('pages-a.report', 'pages-a/1')),
    ...(await done('pages-a.citations', 'steps/1')),
  ]
  const whole = [...half]
  for (const [step, worker] of [
    ['pages-b.report', 'pages-b/1'],
    ['pages-b.citations', 'steps/1'],
    ['pages-c.report', 'pages-c/1'],
    ['pages-c.citations', 'steps/1'],
    ['synthesis', 'steps/1'],
    ['quotations', 'steps/1'],
    ['citations', 'steps/1'],
  ] as const)
    whole.push(...(await done(step, worker)))
  const table = ctx.storageDomain.get('system_work')!.table('work')
  await table.put('w-v7-whole', { id: 'w-v7-whole', events: [...whole, { type: 'terminal', at, status: 'succeeded' }] } as never)
  await table.put('w-v7', { id: 'w-v7', events: half } as never)
  await ctx.fiber.dispose()
  await start(3)
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  behave.worker = async (request, ref) =>
    ref === 'pages-c/1' ? { status: 'failed', reason: 'out of quota', unavailable: 'quota' } : { status: 'succeeded', text: `Text of ${request.step}` }
  for (const ref of ['pages-d/1', 'pages-a/2', 'pages-b/1', 'pages-c/1']) registerWorker(ref, ['research.investigate'])
  registerWorker('steps/1', ['research.synthesis', 'citations.note', 'citations.quote'])
  registerWorker('gate/1', ['citations.gate'])
  const read = work.show('w-v7-whole')!
  assert.deepEqual([read.status, read.workflow.version, (await ctx.get('artifacts')!.readText(read.result!))?.text], ['succeeded', 7, 'Text of citations'])
  const resumed = await finished('w-v7')
  assert.equal(resumed.status, 'succeeded', resumed.reason)
  assert.match(resumed.reason!, /the pool reports went on without pages-c/)
  assert.deepEqual(
    resumed.steps.filter((step) => step.id.endsWith('.report')).map((step) => step.attempts.map((one) => one.worker)),
    [['pages-a/1'], ['pages-b/1'], ['pages-c/1']],
  )
  assert.deepEqual(
    seen.worker.find((request) => request.step === 'synthesis')!.inputs?.map((one) => one.step),
    ['pages-a.citations', 'pages-b.citations'],
  )
  assert.deepEqual(
    resumed.steps.at(-1)!.attempts.map((one) => one.worker),
    ['gate/1'],
    'its last step is the gate it pinned',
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
  assert.equal(done.workflow.version, 13)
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

  // attest checks a report written elsewhere: one Worker that opens pages ties its claims to passages, and the gate checks them.
  await assert.rejects(work.submit({ workflow: 'attest', task: { title: 'No report' } }), refused(/report: missing/))
  dispatched.length = 0
  seen.worker.length = 0
  behave.worker = async (request) => ({ status: 'succeeded', text: `Text of ${request.step}` })
  const given = 'A report from elsewhere.\n\nIts claim rests on https://example.org/page.'
  const attested = await finished((await work.submit({ workflow: 'attest', task: { title: 'Check a given report', report: given } })).work)
  assert.equal(attested.status, 'succeeded', attested.reason)
  assert.deepEqual(dispatched, [
    ['attest', ['research.investigate']],
    ['citations', ['citations.gate']],
  ])
  assert.ok(seen.worker[0]!.instructions.includes(`report:\n${given}\n`), 'the Worker reads the given report')
  assert.deepEqual(
    seen.worker[1]!.inputs?.map(({ step, text }) => ({ step, text })),
    [{ step: 'attest', text: 'Text of attest' }],
  )
})

test('a research keeps its report when a page no longer holds a passage at the last look, where an attest fails', async (t) => {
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
  const removers = citationWorkers(async () => '127.0.0.1').map((worker) => work.registerWorker(worker))
  for (const ref of ['a/1', 'b/1']) removers.push(registerWorker(ref, ['research.investigate', 'research.synthesis']))
  t.after(() => removers.forEach((remove) => remove()))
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

  const attested = await finished((await work.submit({ workflow: 'attest', task: { title: 'Prices', report: 'Sales rose.' } })).work)
  assert.equal(attested.status, 'failed')
  assert.match(attested.reason!, /First not found: \[attest:2\] "Sales rose in June\."/)
})

test('a quotations step that fails for its own reason during a stop runs again, and its failure then gives the synthesis its second try', async (t) => {
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  const open = async () => {
    await ctx.fiber.dispose()
    await start(3)
    for (const ref of ['a/1', 'b/1']) registerWorker(ref, ['research.investigate', 'research.synthesis'])
    for (const mode of ['note', 'quote']) registerWorker(`citations/${mode}`, [`citations.${mode}`])
  }
  await open()
  const failure: WorkerResult = { status: 'failed', reason: 'every statement was left out' }
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  behave.worker = async (request) => {
    if (request.step === 'quotations' && !request.attempt.endsWith('.3')) {
      await held
      return failure
    }
    return { status: 'succeeded', text: `Text of ${request.step}` }
  }
  const { work: id } = await work.submit({
    workflow: 'research',
    project: 'named',
    task: { title: 'Prices at a stop', goal: 'Prices', decides: 'A course', evidence: 'Pages' },
  })
  const step = (name: string) => work.show(id)!.steps.find((one) => one.id === name)!
  await until(() => step('quotations').state === 'running')
  work.holdMoves()
  release()
  await until(() => step('quotations').state !== 'running')
  assert.equal(step('quotations').attempts[0]!.reason, `${failure.reason}; the Host was stopping`)
  await open()
  const done = await finished(id)
  assert.deepEqual(
    [done.status, ...['synthesis', 'quotations'].map((name) => step(name).attempts.map((attempt) => attempt.status))],
    ['succeeded', ['succeeded', 'succeeded'], ['cancelled', 'failed', 'succeeded']],
    done.reason,
  )
})

test('investigate requires an approved repository and decision evidence, while other text Workflows refuse repository inputs', async (t) => {
  const remove = registerWorker('checkout/1', ['investigate.report'])
  t.after(remove)
  const task = { title: 'Question', goal: 'Read files', decides: 'Choose a course', evidence: 'A passage' }
  const ask = (extra: Record<string, unknown> = {}, fields: Record<string, unknown> = {}) =>
    work.submit({
      workflow: 'investigate',
      task: Object.fromEntries(Object.entries({ ...task, ...fields }).filter(([, value]) => value !== undefined)),
      ...extra,
    } as any)
  await t.test('a repository is required', () => assert.rejects(ask(), refused(/reads a repository.*repository.*required/)))
  await t.test('a ref must name a commit', () => assert.rejects(ask({ repository: repo, ref: 'no-such-ref' }), refused(/ref no-such-ref names no commit/)))
  await t.test('the repository must be approved', () => assert.rejects(ask({ repository: unapproved }), refused(/is not a workspace of this Host/)))
  for (const field of ['decides', 'evidence'])
    await t.test(`${field} is required`, () => assert.rejects(ask({ repository: repo }, { [field]: undefined }), refused(new RegExp(`${field}: missing`))))
  for (const workflow of ['research', 'brainstorm', 'review', 'sort'] as const)
    for (const extra of [{ repository: repo }, { ref: 'HEAD' }]) {
      await t.test(`${workflow} refuses ${Object.keys(extra)[0]}`, () =>
        assert.rejects(
          work.submit({
            workflow,
            task:
              workflow === 'review'
                ? { title: 'Review', reviews: 'w-none' }
                : workflow === 'research'
                  ? task
                  : workflow === 'sort'
                    ? { title: task.title, goal: task.goal, known: 'None.', results: 'Export CSV.' }
                    : { title: task.title, goal: task.goal },
            ...extra,
          }),
          refused(workflow === 'review' ? /reviews: .*repository and ref cannot be given/ : /changes no repository/),
        ),
      )
    }
  await t.test('a repository already identifies the Project', () =>
    assert.rejects(ask({ repository: repo, project: 'named' }), refused(/project cannot be given together with repository/)),
  )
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
