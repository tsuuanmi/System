/** Runs on a real `host serve` in a temporary home, with stand-ins for the `claude` CLI and `gh` and a bare repository as the remote. */
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { ApiError, everyWork, type Result } from '@system/api'
import { call, socketPath } from '@system/api/socket'
import { workIdOf } from '@system/work'
import { readState, updateState, writeState } from '../../work/tests/fixtures/ghstate.ts'

const packages = resolve(import.meta.dirname, '..', '..')
const fakeClaude = join(packages, 'runtime/tests/fixtures/fake-claude.mjs')
type Runs = Result<'evolution.list'>
type RunView = Runs['runs'][number]

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...args], { cwd, encoding: 'utf8' })
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

const TEST = "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\ntest('kept', () => assert.ok(true))\n"
/** Accounts 1 and 2 write; account 3 checks and reviews. A review and a repair do what the files `review` and `repair` say, one line for each in turn. */
function site(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-evolution-')))
  // A Host that still serves would write its home again.
  t.after(async () => {
    for (const host of hosts) await stop(host)
    rmSync(dir, { recursive: true, force: true })
  })
  const [home, repo, remote] = ['home', 'repo', 'remote.git'].map((name) => join(dir, name)) as [string, string, string]
  mkdirSync(join(home, 'bin'), { recursive: true })
  mkdirSync(repo)
  git(repo, 'init', '--quiet', '--initial-branch=main')
  writeFileSync(join(repo, 'kept.test.ts'), TEST)
  git(repo, 'add', '--all')
  git(repo, 'commit', '--quiet', '-m', 'first')
  git(repo, 'init', '--quiet', '--bare', remote)
  git(repo, 'remote', 'add', 'origin', 'https://github.com/test/project.git')
  git(repo, 'config', `url.${remote}.insteadOf`, 'https://github.com/test/project.git')
  // The checkout lags dev, as a workspace does.
  git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'newest')
  git(repo, 'push', '--quiet', 'origin', 'main:dev')
  git(repo, 'reset', '--quiet', '--hard', 'HEAD~1')
  symlinkSync(join(packages, 'work/tests/fixtures/gh.mjs'), join(home, 'bin', 'gh'))
  writeState(join(home, 'github.json'), { remote, prs: [], calls: [] })
  const command = join(dir, 'claude')
  writeFileSync(command, `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
let prompt = ''
for await (const chunk of process.stdin) prompt += chunk
const kind = /^Step: review$/m.test(prompt) ? 'review' : /^Repair: /m.test(prompt) ? 'repair' : undefined
if (kind) {
  const log = ${JSON.stringify(dir)} + '/' + kind + '.log'
  const plans = readFileSync(${JSON.stringify(dir)} + '/' + kind, 'utf8').split('\\n')
  prompt = plans[existsSync(log) ? readFileSync(log, 'utf8').length : 0] + '\\n' + prompt
  appendFileSync(log, '.')
}
const child = spawn(process.execPath, [${JSON.stringify(fakeClaude)}, ...process.argv.slice(2)], { stdio: ['pipe', 'inherit', 'inherit'] })
child.stdin.end(prompt)
child.on('exit', (code) => process.exit(code ?? 1))
`, { mode: 0o755 })
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  ONE: token-one\n  TWO: token-two\n  THREE: token-three\n', { mode: 0o600 })
  const site = { dir, home, repo, on(value?: boolean) {
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([
      { id: 'work', config: { slots: 3, workspaces: [{ path: repo, pullRequest: { remote: 'origin', base: 'dev' }, check: { name: 'tests', run: 'true' } }] } },
      { id: 'claude-code', config: { command, root: join(dir, 'attempts'), accounts: [
        ...['ONE', 'TWO'].map((tokenRef, index) => ({ ref: `claude-code/${index + 1}`, tokenRef, capabilities: ['develop.implement'], models: { frontier: 'strong' } })),
        { ref: 'claude-code/3', tokenRef: 'THREE', capabilities: ['investigate.report', 'review.finding'] },
      ] } },
      ...(value === undefined ? [] : [{ id: 'evolution', config: { on: value } }]),
    ]))
  }, plans(kind: 'review' | 'repair', ...plans: object[]) { writeFileSync(join(dir, kind), plans.map((plan) => `FAKE ${JSON.stringify(plan)}`).join('\n')) } }
  site.on(true)
  return site
}
type Site = ReturnType<typeof site>

const exited = (child: ChildProcess) => new Promise<void>((done) => (child.exitCode !== null || child.signalCode !== null ? done() : child.once('exit', () => done())))
const hosts: ChildProcess[] = []
async function serve(home: string): Promise<ChildProcess> {
  const { DSH_HOME: _, ...env } = process.env
  const child = spawn(process.execPath, [join(packages, 'host/bin/host.ts'), 'serve'], { env: { ...env, SYSTEM_HOME: home, PATH: `${join(home, 'bin')}:${env.PATH}`, FAKE_GH_STATE: join(home, 'github.json') }, stdio: ['ignore', 'pipe', 'pipe'] })
  hosts.push(child)
  let said = ''
  child.stderr.on('data', (chunk) => (said += chunk))
  await new Promise<void>((ready, fail) => {
    child.stdout.once('data', () => ready())
    child.once('exit', (code) => fail(new Error(`the Host exited with ${code}: ${said}`)))
  })
  return child
}
async function stop(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) child.kill(signal)
  await exited(child)
}

const list = (home: string) => call(socketPath(home), 'evolution.list', {})
async function until(home: string, run: string, holds: (view: RunView) => boolean): Promise<RunView> {
  let view: RunView | undefined
  for (const end = Date.now() + 120_000; Date.now() < end; await new Promise((wake) => setTimeout(wake, 100))) {
    view = (await call(socketPath(home), 'evolution.list', { run })).runs[0]!
    if (holds(view)) return view
  }
  throw new Error(`the run stayed ${JSON.stringify(view)}`)
}
const ended = (view: RunView) => view.ended !== undefined
const refused = (why: RegExp) => (error: unknown) => error instanceof ApiError && error.code === 'refused' && why.test(error.message)

const reproduced = [{ id: 'reproduced', status: 'met', evidence: 'kept.test.ts:3' }]
const writes = (files: Record<string, string>, more: object = {}) => ({ mode: 'write', criteria: reproduced, files, ...more })
const says = (evidence: string) => ({ mode: 'text', text: `What was found.\n\nMerge evidence: ${evidence}` })
/** The ID of a run follows from its Task, and two Hosts of one machine must not run Works of one ID. */
const asker = randomUUID()
/** The Task of a check whose Worker answers "go" for these files and this change. */
function asks(files: string[], change: object, answer: object = {}) {
  const task = { title: 'Mend it', goal: `Mend it.\nFAKE ${JSON.stringify(change)}`, context: '', constraints: [], acceptance: [{ id: 'reproduced', requirement: 'x' }] }
  const text = `Findings\n\n\`\`\`json\n${JSON.stringify({ verdict: 'go', reason: 'two Works failed', passage: 'kept.test.ts:3', files, added: 5, task, ...answer })}\n\`\`\``
  return { title: 'Check it', goal: `Does it hold?\nFAKE ${JSON.stringify({ mode: 'text', text })}`, decides: `Whether it is mended, asked by ${asker}.`, evidence: 'The line.' }
}
const start = async ({ home }: Site, finding: string, task: Record<string, unknown>, more: object = {}) => (await call(socketPath(home), 'evolution.start', { project: 'repo', finding, task, ...more })).run
/** The Works of a Host are those of its runs, each named once. */
async function onlyStepsOf({ home }: Site, ...runs: RunView[]) {
  const steps = runs.flatMap((run) => run.steps.map(({ step, work }) => { assert.equal(work, workIdOf(`evolution/${run.run}/${step}`)); return work }))
  assert.deepEqual((await everyWork((params) => call(socketPath(home), 'work.list', params))).map(({ id }) => id).sort(), steps.sort())
}

test('a run goes through check, change, review, repair and review to ready with no client asking, waits for the operator without polling, stands still while the row is off, and ends when its pull request is merged', { timeout: 300_000 }, async (t) => {
  const here = site(t)
  here.plans('review', says('important=1; tests-weakened=0; always-asked=none'), says('important=0; tests-weakened=0; always-asked=none'))
  here.plans('repair', writes({ 'b.ts': 'export const b = 1\n' }, { criteria: [...reproduced, { id: 'findings-closed', status: 'met', evidence: 'b.ts:1' }] }))
  let host = await serve(here.home)
  const task = asks(['a.ts'], writes({ 'a.ts': 'export const a = 1\n' }))
  const run = await start(here, 'loops/F1', task)
  assert.deepEqual(await call(socketPath(here.home), 'evolution.start', { project: 'repo', finding: 'loops/F1', task }), { run, duplicate: true })
  const ready = await until(here.home, run, (view) => view.state === 'ready' || ended(view))
  assert.equal(ready.state, 'ready', ready.reason)
  assert.deepEqual(ready.steps.map(({ step, status }) => [step, status]), ['check-1', 'change-1', 'review-1', 'repair-1', 'review-2'].map((step) => [step, 'succeeded']))
  assert.equal(ready.pullRequest, 'https://github.com/test/project/pull/1')
  await onlyStepsOf(here, ready)
  const change = await call(socketPath(here.home), 'work.show', { work: ready.steps[1]!.work })
  assert.deepEqual([change.tier, change.base?.commit], ['frontier', git(here.repo, 'ls-remote', 'origin', 'refs/heads/dev').split(/\s/)[0]])

  const calls = () => readState(join(here.home, 'github.json')).calls.length
  let quiet = 0
  for (const end = Date.now() + 30_000; quiet < 3 && Date.now() < end;) {
    const before = calls()
    await new Promise((wake) => setTimeout(wake, 1_500))
    quiet = calls() === before ? quiet + 1 : 0
  }
  assert.equal(quiet, 3, 'the git host is left alone while the run is ready')

  const github = join(here.home, 'github.json')
  await stop(host)
  updateState(github, (state) => { state.mode = 'unreachable' })
  host = await serve(here.home)
  assert.match((await until(here.home, run, (view) => view.reason !== undefined)).reason ?? '', /does not say whether the pull request .* is open: could not reach github\.com/)

  await stop(host)
  updateState(github, (state) => { delete state.mode; state.prs[0].state = 'MERGED' })
  here.on()
  host = await serve(here.home)
  await assert.rejects(start(here, 'loops/F2', task), refused(/the row evolution is off[^]*on: true/))
  await new Promise((wake) => setTimeout(wake, 2_000))
  const still = await list(here.home)
  assert.deepEqual([still.on, still.runs], [false, [{ ...ready, reason: still.runs[0]!.reason }]])
  assert.match(still.runs[0]!.reason ?? '', /the row evolution is off/)
  await stop(host)
  here.on(true)
  await serve(here.home)
  assert.equal((await until(here.home, run, ended)).state, 'merged')
})

test('while the git host does not say what the open pull requests change, a run waits after its check and says why, and asks no more often for a call that hangs', { timeout: 300_000 }, async (t) => {
  const here = site(t)
  const github = join(here.home, 'github.json')
  const pull = (number: number, files: number) => ({ number, url: `https://github.com/test/project/pull/${number}`, state: 'OPEN', isDraft: false, baseRefName: 'dev', headRefName: `feat/${number}`, headRefOid: '0'.repeat(40), comments: [], files: Array.from({ length: files }, (_, index) => ({ path: `other/${index}` })) })
  let run: string | undefined
  for (const [change, why] of [
    [(state) => { state.mode = 'unreachable' }, /could not reach github\.com/],
    [(state) => { delete state.mode; state.prs = [pull(1, 101)] }, /names 100 of the 101 files of the open pull request 1/],
    [(state) => { state.prs = Array.from({ length: 101 }, (_, index) => pull(index + 1, 0)) }, /more than 100 pull requests are open/],
  ] as [(state: any) => void, RegExp][]) {
    updateState(github, change)
    const host = await serve(here.home)
    run ??= await start(here, 'loops/F1', asks(['a.ts'], writes({ 'a.ts': 'export {}\n' })))
    const waiting = await until(here.home, run, (view) => view.state === 'waiting')
    assert.match(waiting.reason ?? '', why)
    assert.deepEqual(waiting.steps.map(({ step, status }) => [step, status]), [['check-1', 'succeeded']])
    await stop(host)
  }
  updateState(github, (state) => { state.mode = 'hang' })
  const host = await serve(here.home)
  // Only the stand-in of this home has this path on its command line, and it outlives the Host.
  const hanging = () => spawnSync('pgrep', ['-f', '--', join(here.home, 'bin', 'gh')], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number)
  t.after(() => { for (const pid of hanging()) process.kill(pid, 'SIGKILL') })
  for (const end = Date.now() + 30_000; !hanging().length; await new Promise((wake) => setTimeout(wake, 100))) assert.ok(Date.now() < end, 'the git host was asked')
  await new Promise((wake) => setTimeout(wake, 3_000))
  assert.equal(hanging().length, 1)
  const before = Date.now()
  await stop(host)
  assert.ok(Date.now() - before < 8_000, 'the call does not hold the stop')
})

test('a Host killed while a step runs, and one stopped after a step ended, go on with each step submitted once, also when dev has moved; a change that did not reach its pull request is published before its review', { timeout: 300_000 }, async (t) => {
  const here = site(t)
  const github = join(here.home, 'github.json')
  here.plans('review', says('important=0; tests-weakened=0; always-asked=none'))
  let host = await serve(here.home)
  const pids = join(here.dir, 'pids')
  const run = await start(here, 'loops/F1', asks(['a.ts'], writes({ 'a.ts': 'export const a = 1\n' }, { hangTokens: ['token-one'], pids })))
  for (const end = Date.now() + 60_000; !existsSync(pids); await new Promise((wake) => setTimeout(wake, 50))) assert.ok(Date.now() < end, 'the change began')
  await stop(host, 'SIGKILL')
  git(here.repo, 'fetch', '--quiet', 'origin', 'dev')
  git(here.repo, 'push', '--quiet', 'origin', `${git(here.repo, 'commit-tree', '-p', 'FETCH_HEAD', '-m', 'dev moves', 'FETCH_HEAD^{tree}')}:refs/heads/dev`)

  updateState(github, (state) => { state.mode = 'fail-create' })
  host = await serve(here.home)
  const waiting = await until(here.home, run, (view) => view.reason?.includes('opening failed') === true)
  assert.deepEqual([waiting.state, waiting.steps.map(({ step, status }) => [step, status])], ['waiting', [['check-1', 'succeeded'], ['change-1', 'succeeded']]])
  await stop(host)
  updateState(github, (state) => { state.mode = 'unreachable' })
  host = await serve(here.home)
  await until(here.home, run, (view) => view.reason?.includes('could not reach github.com') === true)
  const { publication } = await call(socketPath(here.home), 'work.show', { work: waiting.steps[1]!.work })
  assert.equal(publication?.attempts.length, 2, 'a git host that does not answer costs no try')
  await stop(host)
  updateState(github, (state) => { delete state.mode })
  await serve(here.home)
  const ready = await until(here.home, run, (view) => view.state === 'ready' || ended(view))
  assert.equal(ready.state, 'ready', ready.reason)
  assert.deepEqual(ready.steps.map(({ step }) => step), ['check-1', 'change-1', 'review-1'])
  await onlyStepsOf(here, ready)
})

test('each broken limit ends its run before the next Work, and starting is held to two runs in a day that got past their check', { timeout: 300_000 }, async (t) => {
  const here = site(t)
  updateState(join(here.home, 'github.json'), (state) => { state.prs.push({ number: 1, url: 'https://github.com/test/project/pull/1', state: 'OPEN', isDraft: false, baseRefName: 'dev', headRefName: 'feat/other', headRefOid: '0'.repeat(40), comments: [], files: [{ path: 'taken.ts' }] }, { number: 2, url: 'https://github.com/test/project/pull/2', state: 'OPEN', isDraft: false, baseRefName: 'main', headRefName: 'dev', headRefOid: '0'.repeat(40), comments: [], files: [{ path: 'a.ts' }, { path: 'b.ts' }] }) })
  const host = await serve(here.home)
  const end = async (run: string, steps: string[], why: RegExp) => {
    const view = await until(here.home, run, ended)
    assert.deepEqual([view.state, view.steps.map(({ step }) => step)], ['stopped', steps], view.reason)
    assert.match(view.reason ?? '', why)
    return view
  }
  const fine = writes({ 'a.ts': 'export const a = 1\n' })
  const checkOnly = ['check-1']
  const seen = [
    await end(await start(here, 'loops/F1', asks(['taken.ts'], fine)), checkOnly, /the open pull request 1 changes taken\.ts too/),
    await end(await start(here, 'loops/F2', asks(['.github/workflows/check.yml'], fine)), checkOnly, /the change touches CI, the Check/),
    await end(await start(here, 'loops/F3', asks(['a.ts'], fine, { verdict: 'propose', reason: 'it changes a login' })), checkOnly, /says propose: it changes a login/),
  ]
  // The Account that checks is of the provider that proposed this one.
  seen.push(await end(await start(here, 'loops/F4', asks(['a.ts'], fine), { proposedBy: seen[0]!.steps[0]!.work }), ['check-1', 'check-2', 'check-3', 'check-4'], /by another provider than claude-code/))
  await assert.rejects(start(here, 'loops/F5', { title: 'No goal' }), refused(/goal: missing/))
  await assert.rejects(start(here, 'loops/F5', asks(['a.ts'], fine), { proposedBy: 'w-0000000000000000' }), refused(/proposedBy/))

  await assert.rejects(call(socketPath(here.home), 'evolution.start', { project: 'other', finding: 'loops/F5', task: asks(['a.ts'], fine) }), refused(/project: other/))
  await assert.rejects(call(socketPath(here.home), 'evolution.list', { run: 'e-none' }), (error: unknown) => error instanceof ApiError && error.code === 'not_found')

  // The changes themselves, whatever the checks expected.
  const release = join(here.dir, 'release')
  const three = [
    await start(here, 'loops/F6', asks(['a.ts'], writes({ 'a.ts': 'export {}\n'.repeat(151) }, { until: release }))),
    await start(here, 'loops/F7', asks(['b.ts'], writes({ 'b.ts': 'export {}\n', 'kept.test.ts': '// nothing\n' }, { until: release }))),
  ]
  for (const run of three) await until(here.home, run, (view) => view.steps.length === 2)
  await assert.rejects(start(here, 'loops/F9', asks(['c.ts'], fine)), refused(/2 runs got past their check/))
  writeFileSync(release, '')
  seen.push(await end(three[0]!, ['check-1', 'change-1'], /adds 151 lines/), await end(three[1]!, ['check-1', 'change-1'], /fewer tests are in kept\.test\.ts/))
  await onlyStepsOf(here, ...seen)
  assert.deepEqual((await list(here.home)).runs.map(({ finding }) => finding), ['loops/F7', 'loops/F6', 'loops/F4', 'loops/F3', 'loops/F2', 'loops/F1'], 'newest first')
  const page = await call(socketPath(here.home), 'evolution.list', { limit: 2, after: three[1]! })
  assert.deepEqual([page.runs.map(({ finding }) => finding), page.next], [['loops/F6', 'loops/F4'], seen[3]!.run])

  // One of the two got past its check more than a day ago.
  await stop(host)
  const store = new DatabaseSync(join(here.home, 'state.sqlite'))
  const { key, value } = store.prepare(`SELECT key, value FROM u_system_work_work WHERE key = ?`).get(seen[4]!.steps[1]!.work) as { key: string; value: string }
  const record = JSON.parse(value)
  record.events[0].at = new Date(Date.now() - 25 * 60 * 60_000).toISOString()
  store.prepare(`UPDATE u_system_work_work SET value = ? WHERE key = ?`).run(JSON.stringify(record), key)
  store.close()
  await serve(here.home)
  await start(here, 'loops/F9', asks(['c.ts'], fine, { verdict: 'wait' }))
})

test('a fourth open run is refused, and of three that go on at once the third waits for a place in the day; a pull request that is closed meanwhile ends its run', { timeout: 300_000 }, async (t) => {
  const here = site(t)
  const github = join(here.home, 'github.json')
  updateState(github, (state) => { state.mode = 'unreachable' })
  const host = await serve(here.home)
  const release = join(here.dir, 'release')
  const runs: string[] = []
  for (const name of ['a', 'b', 'c']) runs.push(await start(here, `loops/F${runs.length + 1}`, asks([`${name}.ts`], writes({ [`${name}.ts`]: 'export {}\n' }, { until: release }))))
  await assert.rejects(start(here, 'loops/F4', asks(['d.ts'], writes({}))), refused(/3 runs are open/))
  // All three have their check when the next Host starts, so they ask for a place at once.
  for (const run of runs) await until(here.home, run, (view) => view.state === 'waiting')
  await stop(host)
  updateState(github, (state) => { delete state.mode; state.closeNew = true })
  here.plans('review', ...Array(2).fill(says('important=0; tests-weakened=0; always-asked=none')))
  await serve(here.home)
  const held = async () => (await list(here.home)).runs.filter((view) => view.state === 'waiting')
  for (const end = Date.now() + 60_000; !(await held()).length; await new Promise((wake) => setTimeout(wake, 100))) assert.ok(Date.now() < end, 'one run waits')
  const [third] = await held()
  assert.match(third!.reason ?? '', /2 runs got past their check in the last 24 hours/)
  assert.deepEqual(third!.steps.map(({ step }) => step), ['check-1'])
  writeFileSync(release, '')
  for (const run of runs.filter((run) => run !== third!.run)) {
    const view = await until(here.home, run, ended)
    assert.deepEqual([view.state, view.steps.map(({ step }) => step)], ['closed', ['check-1', 'change-1']], view.reason)
  }
})
