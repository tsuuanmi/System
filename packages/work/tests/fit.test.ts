/**
 * What a port returns and does not fit the ledger, on real DSH storage and a real git repository. Each test has a home of
 * its own and starts the row again on it: a stored record that does not fit stops the row from starting.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { operations, usage, type WorkView } from '@system/api'
import { addWorktree, captureTree, git, removeWorktree, type GitTree } from '@system/git'
import { z } from 'zod'
import { mustFit } from '../src/fit.ts'
import type { CheckRequest, CheckResult, Worker, WorkerRequest, WorkerResult, WorkService } from '../src/index.ts'

const profile = resolvePath(import.meta.dirname, 'cordis.yml')
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'system-fit-')))
const repo = join(scratch, 'repo')

before(async () => {
  mkdirSync(repo)
  await git(repo, ['init', '--quiet', '--initial-branch=main'])
  await git(repo, ['commit', '--quiet', '--allow-empty', '-m', 'first'])
})
after(() => rmSync(scratch, { recursive: true, force: true }))

/** One commit for each base: every Work that asks for a change of it gets the same one. */
const changes = new Map<string, Promise<GitTree>>()
function change(base: GitTree): Promise<GitTree> {
  let made = changes.get(base.commit)
  if (!made) changes.set(base.commit, (made = commitOn(base)))
  return made
}

async function commitOn(base: GitTree): Promise<GitTree> {
  const tree = join(realpathSync(mkdtempSync(join(scratch, 'attempt-'))), 'work')
  await addWorktree(base.repository, tree, base.commit)
  try {
    writeFileSync(join(tree, 'added.txt'), 'new\n')
    return await captureTree(base.repository, tree, base.commit, 'a change')
  } finally {
    await removeWorktree(base.repository, tree)
  }
}

const succeeded = async (request: WorkerRequest): Promise<WorkerResult> => ({
  status: 'succeeded',
  change: await change(request.base!),
  report: { status: 'done', reason: 'done', criteria: [{ id: 'add-file', status: 'met', evidence: 'added.txt:1' }] },
  log: 'worker output\n',
})
const passing = ({ check, subject }: CheckRequest): CheckResult => ({
  name: check.name,
  run: check.run,
  commit: subject.commit,
  exitCode: 0,
  signal: null,
  timedOut: false,
  durationMs: 5,
  stdout: '',
  stderr: '',
})

/** Counted over all the homes: they share one repository, and equal Tasks are one Work with one branch. */
let serial = 0

/** A Host on a home of its own. What `run` takes replaces parts of what a port returns: no type holds it back. */
async function host(t: TestContext) {
  const home = mkdtempSync(join(scratch, 'home-'))
  let ctx: Context
  let work: WorkService
  const start = async () => {
    process.env.DSH_HOME = home
    ctx = await boot('fit-test', profile, [{ id: 'work', config: { workspaces: [{ path: repo, check: { name: 'check', run: 'true', timeoutSeconds: 90 } }] } }])
    const mounted = ctx.get('work')
    assert.ok(mounted, 'the work row starts on this home')
    work = mounted
    work.rowsMounted()
  }
  await start()
  /** A stop waits for every Attempt without end, so a Host whose Attempt stayed running is left to the end of the process. */
  let stuck = false
  /** What `worker.list` said of the Worker of the last `run`, before it was taken out. */
  let state: string | undefined
  t.after(() => (stuck ? undefined : ctx.fiber.dispose()))
  const submit = (over: object = {}) =>
    work.submit({
      repository: repo,
      task: { title: 'Test Task', goal: `Task ${++serial}`, acceptance: [{ id: 'add-file', requirement: 'Add the file.' }] },
      workflow: 'development',
      ref: 'HEAD',
      ...over,
    })
  return {
    submit,
    total: () => work.counts().total,
    list: () => operations['worker.list'].result.parse({ workers: work.workers() }).workers,
    /** One Work with these ports, to its end. */
    async run({
      worker = {},
      check = {},
      port = {},
      over,
    }: {
      worker?: object | null
      check?: object | null
      port?: object
      over?: object
    } = {}): Promise<WorkView> {
      const takeOut = [
        work.registerWorker({
          ref: 'fake/1',
          runtime: 'fake',
          capabilities: ['develop.implement'],
          run: async (request) => (worker && { ...(await succeeded(request)), ...worker }) as WorkerResult,
          ...port,
        } as Worker),
        // A getter of `check` stays a getter: a spread would read it here.
        work.registerCheck({
          run: async (request) => (check && Object.defineProperties(passing(request), Object.getOwnPropertyDescriptors(check))) as CheckResult,
        }),
      ]
      try {
        const { work: id } = await submit(over)
        for (let waited = 0; waited < 10_000; waited += 10) {
          const view = work.show(id)!
          if (view.status !== 'running') {
            state = this.list().find(({ ref }) => ref === 'fake/1')!.state
            return view
          }
          await new Promise((done) => setTimeout(done, 10))
        }
        stuck = true
        assert.fail(`the Work did not end: ${JSON.stringify(work.show(id))}`)
      } finally {
        for (const out of takeOut) out()
      }
    },
    state: () => state,
    register: (worker: Worker) => work.registerWorker(worker),
    /** Stop the row and start it again: every Work reads as it did. */
    async reopens(views: WorkView[]) {
      await ctx.fiber.dispose()
      await start()
      assert.deepEqual(
        views.map(({ id }) => work.show(id)),
        views,
      )
    },
  }
}

/** The lines `work` writes on stderr while `during` runs. */
async function warnings(during: () => Promise<unknown>): Promise<string[]> {
  const written: string[] = []
  const write = process.stderr.write
  process.stderr.write = ((chunk: string | Uint8Array) => (written.push(String(chunk)), true)) as typeof process.stderr.write
  try {
    await during()
  } finally {
    process.stderr.write = write
  }
  return written
    .join('')
    .split('\n')
    .filter((line) => line.startsWith('work: '))
}

const reading = (percentUsed: number) => ({ observedAt: '2026-12-01T00:00:00.000Z', windows: { five_hour: { percentUsed } } })

test('a usage that does not fit is left out with one line on stderr, the Work keeps its outcome, and the ledger opens again', async (t) => {
  const on = await host(t)
  const views: WorkView[] = []
  const lines = await warnings(async () => {
    views.push(await on.run({ worker: { usage: { durationMs: 1.5 } } }))
    views.push(await on.run({ worker: { usage: { inputTokens: 7, 'cached\nTokens': 1 } } }))
    views.push(await on.run({ worker: { status: 'failed', reason: 'the CLI exited', usage: { durationMs: 1.5 } } }))
    views.push(await on.run({ worker: { usage: { inputTokens: 7 } } }))
    // Every field of `usage` is optional and a Date has no keys of its own, but it is stored as a string.
    views.push(await on.run({ worker: { usage: new Date(0) } }))
  })
  await on.reopens(views)
  assert.deepEqual(
    views.map(({ status, reason }) => [status, reason]),
    [
      ['succeeded', undefined],
      ['succeeded', undefined],
      ['failed', 'step implement failed: the CLI exited'],
      ['succeeded', undefined],
      ['succeeded', undefined],
    ],
  )
  assert.deepEqual(
    views.map(({ steps }) => steps[0]!.attempts[0]!.usage),
    [undefined, undefined, undefined, { inputTokens: 7 }, undefined],
  )
  assert.equal(lines.length, 4)
  lines.forEach((line, index) => assert.ok(line.includes(`Attempt ${views[[0, 1, 2, 4][index]!]!.id}.implement.1`) && line.includes('usage'), line))
})

test('the version of a CLI is in the record and the view of its Attempt, and an empty one is none', async (t) => {
  const on = await host(t)
  const views = [await on.run({ worker: { cliVersion: '2.1.354' } }), await on.run({ worker: { cliVersion: '' } }), await on.run()]
  await on.reopens(views)
  assert.deepEqual(
    views.map(({ status, steps }) => [status, 'cliVersion' in steps[0]!.attempts[0]!, steps[0]!.attempts[0]!.cliVersion]),
    [
      ['succeeded', true, '2.1.354'],
      ['succeeded', false, undefined],
      ['succeeded', false, undefined],
    ],
  )
})

test('any other part of a result that does not fit fails the Attempt with a bounded reason and is not used, and the Host goes on', async (t) => {
  const on = await host(t)
  const report = { status: 'done', reason: 'done', criteria: [{ id: 'add-file', status: 'met', evidence: 'added.txt:1' }] }
  const keys = Object.fromEntries(Array.from({ length: 2000 }, (_, index) => [`key${index}`, 1]))
  const refused = 'the outcome of the Attempt could not be recorded: the ledger refuses what does not fit its schema: '
  const unusable = 'the Worker could not be run: what it returned does not fit: '
  const views: WorkView[] = []
  for (const [worker, reason] of [
    [{ status: 'done' }, `${refused}status: `],
    [{ report: { ...report, ...keys } }, `${refused}report: .*key0`],
    [{ report: { ...report, ['w'.repeat(5000)]: 1 } }, `${refused}report: .*ww`],
    [{ change: { repository: repo, commit: 'HEAD', tree: 'HEAD' } }, 'the Worker returned a change that is not usable: '],
    // No git repository is asked about the change of an Attempt that failed.
    [{ status: 'failed', reason: 'it broke', change: { repository: repo, commit: 'HEAD', tree: 'HEAD' } }, `${refused}change\\.commit: .*change\\.tree: `],
    // The Worker claimed success, so what it says of its availability opens the step for no other.
    [{ model: 5, unavailable: 'quota' }, `${refused}model: `],
    [{ status: 'failed', reason: 'it broke', unavailable: 'asleep' }, `${unusable}unavailable: `],
    [{ status: 'failed', reason: 'it broke', unavailable: 'signed-out', blocked: 'no' }, `${unusable}blocked: `],
    [{ timedOut: 'no' }, `${unusable}timedOut: `],
    [{ text: 5 }, `${unusable}text: `],
    [{ summary: 5 }, `${refused}summary: `],
    [{ log: 5 }, `${unusable}log: `],
    [{ prompt: 5 }, `${unusable}prompt: `],
    [null, `${unusable}the value: `],
  ] as const) {
    const view = await on.run({ worker })
    const [attempt] = view.steps[0]!.attempts
    assert.deepEqual(
      [view.status, attempt!.status, attempt!.change, attempt!.report?.status, attempt!.unavailable],
      ['failed', 'failed', undefined, reason.startsWith('the Worker returned') ? 'done' : undefined, undefined],
      reason,
    )
    assert.match(attempt!.reason!, new RegExp(`^${reason}`))
    assert.ok(attempt!.reason!.length < 1000, `${attempt!.reason!.length} characters`)
    assert.equal(on.state(), 'blind', `the Account rests for nothing that was refused: ${reason}`)
    views.push(view)
  }
  const prose = await on.run({
    port: { capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: async () => ({ status: 'succeeded', text: 5 }) },
    over: { workflow: 'brainstorm', repository: undefined, ref: undefined, task: { title: 'T', goal: 'G' } },
  })
  assert.equal(prose.status, 'failed')
  assert.match(prose.steps[0]!.attempts[0]!.reason!, new RegExp(`^${unusable}text: `))
  const good = await on.run()
  assert.equal(good.status, 'succeeded', good.reason)
  await on.reopens([...views, prose, good])
})

test('a Quota reading that does not fit, of an Attempt or of the Worker, is left out, and worker.list fits its contract', async (t) => {
  const on = await host(t)
  const views: WorkView[] = []
  const listed = async (result: object, port: object = {}) => {
    let quota: unknown
    // The list is read while the Worker is registered: the Check runs after the Attempt was learned from.
    const lines = await warnings(async () => {
      const out = on.register({
        ref: 'fake/2',
        runtime: 'fake',
        capabilities: ['develop.implement'],
        run: async (request) => ({ ...(await succeeded(request)), ...result }),
        ...port,
      })
      try {
        views.push(await on.run({ port: { capabilities: ['unused'] } }))
        quota = on.list().find(({ ref }) => ref === 'fake/2')!.quota
      } finally {
        out()
      }
    })
    return { quota, lines }
  }
  const attempt = await listed({ quota: reading(101) })
  assert.equal(attempt.quota, undefined)
  assert.equal(attempt.lines.length, 1)
  assert.ok(
    attempt.lines[0]!.includes(`Attempt ${views[0]!.id}.implement.1`) && attempt.lines[0]!.includes('quota.windows.five_hour.percentUsed'),
    attempt.lines[0],
  )

  const asked = await listed({}, { quota: async () => ({ quota: reading(101) }) })
  assert.equal(asked.quota, undefined)
  assert.equal(asked.lines.length, 1)
  assert.match(asked.lines[0]!, /Worker fake\/2.*quota\.windows\.five_hour\.percentUsed/)

  assert.deepEqual((await listed({ quota: reading(10) })).quota, reading(10))
  assert.deepEqual((await listed({}, { quota: async () => ({ quota: reading(20) }) })).quota, reading(20))
  assert.equal((await listed({}, { quota: async () => ({ unavailable: 'asleep' }) })).quota, undefined, 'and the list can still be read')
  assert.deepEqual(
    views.map(({ status }) => status),
    ['succeeded', 'succeeded', 'succeeded', 'succeeded', 'succeeded'],
  )
})

test('a Check result that does not fit is no Verdict: the reason names the field, and the ledger opens again', async (t) => {
  const on = await host(t)
  const views: WorkView[] = []
  const refused = 'the outcome of the Attempt could not be recorded: the ledger refuses what does not fit its schema: '
  const unusable = 'the Check could not be run: what it returned does not fit: '
  for (const [check, reason] of [
    [{ exitCode: 0.5 }, `${refused}exitCode: `],
    // JSON writes it as `null`, which an exit code may be.
    [{ exitCode: Number.NaN }, `${refused}exitCode: `],
    [{ signal: undefined }, `${refused}signal: `],
    [{ timedOut: 'no' }, `${refused}timedOut: `],
    [{ durationMs: Number.NaN }, `${unusable}durationMs: `],
    [{ durationMs: null }, `${unusable}durationMs: `],
    [{ durationMs: '5' }, `${unusable}durationMs: `],
    [{ durationMs: 1e300 }, `${refused}durationMs: `],
    [{ stdout: 5 }, `${unusable}stdout: `],
    [{ stdout: undefined }, `${unusable}stdout: `],
    [{ stderr: undefined }, `${unusable}stderr: `],
    [{ returnedStdout: 5 }, `${unusable}returnedStdout: `],
    [{ returnedStderr: 5 }, `${unusable}returnedStderr: `],
    [null, `${unusable}the value: `],
  ] as const) {
    const view = await on.run({ check })
    assert.deepEqual([view.status, view.check, view.steps[1]!.state, view.integration.state], ['failed', undefined, 'failed', 'pending'], reason)
    assert.match(view.reason!, new RegExp(`^the Check gave no Verdict: ${reason}`))
    views.push(view)
  }
  const rounded = await on.run({ check: { durationMs: 1.5 } })
  assert.deepEqual([rounded.status, rounded.check?.durationMs], ['succeeded', 2])
  let reads = 0
  const changing = await on.run({
    check: {
      get exitCode() {
        return ++reads === 2 ? 0 : 1
      },
    },
  })
  assert.deepEqual([changing.status, changing.check?.verdict, changing.check?.exitCode, changing.integration.state], ['failed', 'fail', 1, 'blocked'])
  await on.reopens([...views, rounded, changing])
})

test('the ledger refuses an event or an admission that does not fit, whatever made it', async (t) => {
  const on = await host(t)
  // What the store writes is the JSON form: here a string, where the object in memory fits.
  assert.throws(() => mustFit(z.object({ usage }), { usage: new Date(0) }), /usage: /)
  const view = await on.run({ port: { login: 5 } })
  assert.equal(view.status, 'failed')
  assert.match(view.reason!, /login: /)

  const out = on.register({
    ref: 'fake/1',
    runtime: 'fake',
    capabilities: ['brainstorm.idea', 'brainstorm.synthesis', 'tier.giant'],
    run: async () => ({ status: 'failed', reason: 'not asked' }),
  })
  const total = on.total()
  await assert.rejects(on.submit({ workflow: 'brainstorm', repository: undefined, ref: undefined, tier: 'giant', task: { title: 'T', goal: 'G' } }), /tier: /)
  assert.equal(on.total(), total)
  out()
  await on.reopens([view])
})
