/**
 * The slice through the real Host: `host serve` in a temporary home, callers through the real MCP server, the command
 * line and the socket, the real Worker adapter with a stand-in for the `claude` CLI, and the real Check runner, on a
 * real git repository.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError, type Result } from '@system/api'
import { call, socketPath } from '@system/api/socket'
import { connect } from '../../mcp/tests/support/client.ts'

const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
const commandLine = resolve(import.meta.dirname, '..', '..', 'cli', 'bin', 'system.ts')
const fakeClaude = resolve(import.meta.dirname, '..', '..', 'runtime', 'tests', 'fixtures', 'fake-claude.mjs')

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...args], { cwd, encoding: 'utf8' })
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}
const branchOf = (repo: string, work: string) => spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/system/${work}`], { cwd: repo, encoding: 'utf8' }).stdout.trim()

/** A Host home and a repository it may work in, whose Check is its tests. The Worker's CLI is the stand-in, on the `accounts` given. */
function site(t: TestContext, accounts: object[] = [], slots = 1, publish = false): { dir: string; home: string; repo: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-e2e-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'home')
  const repo = join(dir, 'repo')
  mkdirSync(home)
  mkdirSync(repo)
  git(repo, 'init', '--quiet', '--initial-branch=main')
  writeFileSync(join(repo, 'README.md'), 'A repository for the tests.\n')
  git(repo, 'add', '--all')
  git(repo, 'commit', '--quiet', '-m', 'first')
  if (publish) {
    const remote = join(dir, 'remote.git')
    git(repo, 'init', '--bare', remote)
    git(repo, 'remote', 'add', 'origin', 'https://github.com/test/project.git')
    git(repo, 'config', `url.${remote}.insteadOf`, 'https://github.com/test/project.git')
    git(repo, 'push', 'origin', 'main:dev')
    mkdirSync(join(home, 'bin'))
    symlinkSync(resolve(import.meta.dirname, '../../work/tests/fixtures/gh.mjs'), join(home, 'bin', 'gh'))
    writeFileSync(join(home, 'github.json'), JSON.stringify({ remote, prs: [], calls: [] }))
  }
  // The operator's settings: YAML, of which JSON is a part.
  const settings = [
    { id: 'work', config: { slots, workspaces: [{ path: repo, ...(publish ? { pullRequest: { remote: 'origin', base: 'dev' } } : {}), check: { name: 'tests', run: 'node --test', timeoutSeconds: 120 } }] } },
    { id: 'claude-code', config: { command: fakeClaude, root: join(dir, 'attempts'), accounts } },
  ]
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
  return { dir, home, repo }
}

const environment = (home: string) => {
  const { SYSTEM_HOME: _system, DSH_HOME: _dsh, ...rest } = process.env
  return { ...rest, SYSTEM_HOME: home, PATH: existsSync(join(home, 'empty-path')) ? '' : `${join(home, 'bin')}:${rest.PATH}`, FAKE_GH_STATE: join(home, 'github.json') }
}
const host = (home: string, command: string) => spawnSync(process.execPath, [launcher, command], { env: environment(home), encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' })
const system = (home: string, ...args: string[]) => spawnSync(process.execPath, [commandLine, ...args], { env: environment(home), encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' })
const exited = (child: ChildProcess) => new Promise<number | null>((done) => (child.exitCode !== null || child.signalCode !== null ? done(child.exitCode) : child.once('exit', (code) => done(code))))

/** Start `host serve` and wait until it listens. */
async function serve(t: TestContext, home: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, [launcher, 'serve'], { env: environment(home), stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk) => (stderr += chunk))
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    try { await exited(child) } finally { clearTimeout(timer) }
  })
  await new Promise<void>((ready, fail) => {
    const timer = setTimeout(() => fail(new Error(`the Host did not start: ${stderr}`)), 60_000)
    child.stdout.once('data', () => (clearTimeout(timer), ready()))
    child.once('exit', (code) => (clearTimeout(timer), fail(new Error(`the Host exited with ${code}: ${stderr}`))))
  })
  return child
}

async function finished(home: string, work: string): Promise<Result<'work.show'>> {
  for (let waited = 0; waited < 120_000; waited += 50) {
    const view = await call(socketPath(home), 'work.show', { work })
    if (view.status !== 'running') return view
    await new Promise((wake) => setTimeout(wake, 50))
  }
  throw new Error(`Work ${work} did not finish`)
}

/** A Task for the stand-in CLI: the line it acts on rides in the instructions. */
const criteria = [{ id: 'sum-adds', status: 'met', evidence: 'sum.test.mjs:4' }]
const task = (words: string, plan: object) => ({ title: words, goal: `${words}\nFAKE ${JSON.stringify({ criteria, ...plan })}`, context: 'Repository test context.', constraints: ['Use the test.'], acceptance: [{ id: 'sum-adds', requirement: 'Sum adds two numbers.' }] })
const TEST = "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { sum } from './sum.mjs'\ntest('sum adds', () => assert.equal(sum(1, 2), 3))\n"
const adds = { mode: 'write', files: { 'sum.mjs': 'export const sum = (a, b) => a + b\n', 'sum.test.mjs': TEST } }
const subtracts = { mode: 'write', files: { 'sum.mjs': 'export const sum = (a, b) => a - b\n', 'sum.test.mjs': TEST } }

test('a caller submits a Task through MCP: a Worker changes a worktree, the Check passes on the exact candidate, and a new caller reopens the Work by its ID', { timeout: 240_000 }, async (t) => {
  const { home, repo } = site(t)
  mkdirSync(join(home, 'projects', 'repo'), { recursive: true })
  writeFileSync(join(home, 'projects', 'repo', 'memory.md'), 'The Check needs Node 24.\n')
  const hostProcess = await serve(t, home)
  const base = git(repo, 'rev-parse', 'HEAD')
  const instructions = task('Add sum with a test.', adds)

  const caller = await connect(t, home)
  const submitted = await caller.call('work_submit', { repository: repo, task: instructions })
  assert.equal(submitted.isError, undefined, JSON.stringify(submitted.content))
  const receipt = submitted.structuredContent
  assert.deepEqual({ status: receipt.status, base: receipt.base.commit, duplicate: receipt.duplicate }, { status: 'running', base, duplicate: false })
  // The caller goes away; the Work does not.
  caller.close()

  const view = await finished(home, receipt.work)
  assert.equal(view.status, 'succeeded', view.reason)
  assert.ok(view.candidate)
  assert.equal(view.candidate.parent, base, 'the candidate is one commit on the pinned base')
  assert.deepEqual({ ...view.check, durationMs: 0, stdout: '', stderr: '' }, { verdict: 'pass', subject: view.candidate.commit, name: 'tests', run: 'node --test', exitCode: 0, timedOut: false, durationMs: 0, stdout: '', stderr: '' })
  assert.deepEqual(view.integration, { state: 'done', branch: `system/${view.id}` })
  assert.equal(branchOf(repo, view.id), view.candidate.commit)
  assert.equal(git(repo, 'show', `system/${view.id}:sum.mjs`), 'export const sum = (a, b) => a + b')
  assert.deepEqual([git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain'), git(repo, 'worktree', 'list').split('\n').length], [base, '', 1], "the operator's checkout is as it was")
  assert.match(view.publication?.reason ?? '', /workspace names no destination/)
  assert.equal(view.acceptance, 'unverified', 'a passing Check is not a verified outcome')
  assert.equal(JSON.parse(system(home, 'artifact.read', '--artifact', view.memory!).stdout).text, 'The Check needs Node 24.\n', 'the Memory is pinned as an Artifact')
  const told = (await call(socketPath(home), 'artifact.read', { artifact: view.steps[0]!.attempts[0]!.prompt! })).text
  assert.ok(told.indexOf('The Check needs Node 24.') > 0 && told.indexOf('The Check needs Node 24.') < told.indexOf('Add sum with a test.'), 'the prompt carries the Memory before the Task')
  assert.deepEqual(view.steps.map((step) => [step.id, step.state, step.attempts.map((attempt) => [attempt.status, attempt.worker])]), [
    ['implement', 'succeeded', [['succeeded', 'claude-code/1']]],
    ['check', 'succeeded', [['succeeded', undefined]]],
  ])

  // A new caller that knows only the Work ID.
  const later = await connect(t, home)
  assert.deepEqual((await later.call('work_show', { work: receipt.work })).structuredContent, view)
  assert.deepEqual((await later.call('work_submit', { repository: repo, task: instructions })).structuredContent, { ...receipt, status: 'succeeded', duplicate: true }, 'the same request finds its Work')
  // The command line offers the same operations on the same Host.
  assert.deepEqual(JSON.parse(system(home, 'work', 'show', '--work', receipt.work).stdout), view)
  assert.deepEqual(JSON.parse(JSON.parse(system(home, 'artifact.read', '--artifact', view.task).stdout).text), instructions)
  assert.deepEqual(view.steps[0]!.attempts[0]!.report?.criteria, criteria)
  let previous = -1
  for (const field of ['title:', 'goal:', 'context:', 'constraints:', 'acceptance:']) {
    const index = told.indexOf(`\n${field}\n`)
    assert.ok(index > previous, field)
    previous = index
  }
  for (const text of ['Repository test context.', '- Use the test.', '- sum-adds: Sum adds two numbers.', 'Evidence for met names something a reader can open']) assert.ok(told.includes(text), text)
  assert.match((await call(socketPath(home), 'artifact.read', { artifact: view.check!.stdout! })).text, /pass 1/)
  const status = await call(socketPath(home), 'host.status', {})
  assert.equal(status.pid, hostProcess.pid, 'the Host reports its process id')
  assert.deepEqual([status.ready, status.works], [true, { total: 1, running: 0 }])
  assert.equal(status.root, realpathSync(resolve(import.meta.dirname, '..', '..', '..')), 'the Host reports the checkout it runs from')
})

test('a Work whose Account is out of quota goes on with the next Account, each signed in with its own token, and the next Work starts where there is quota', { timeout: 240_000 }, async (t) => {
  const { dir, home, repo } = site(t, [
    { ref: 'claude-code/1', tokenRef: 'TOKEN_ONE' },
    { ref: 'claude-code/2', tokenRef: 'TOKEN_TWO', models: { economy: 'haiku' } },
  ])
  // The operator's credentials file, as the credentials row reads it.
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_ONE: token-one\n  TOKEN_TWO: token-two\n', { mode: 0o600 })
  await serve(t, home)
  const out = join(dir, 'seen.json')
  // What each stand-in CLI reports as used: the first Account has more headroom. A run with no plan in its prompt, the
  // question about quota, reads the plan from the Account's config directory.
  const share = (utilization: number) => ({ status: 'allowed', resetsAt: 4_102_444_800, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization, resetsAt: 4_102_444_800, status: 'allowed' } } })
  const rates = { 'token-one': share(0.2), 'token-two': share(0.6) }
  for (const n of [1, 2]) writeFileSync(join(home, 'accounts', 'claude-code', String(n), 'fake-plan.json'), JSON.stringify({ mode: 'noop', rates }))
  const run = async (words: string, failing: string[] = []) => finished(home, (await call(socketPath(home), 'work.submit', { repository: repo, task: task(words, { ...adds, out, rates, quotaTokens: failing }) })).work)
  const attempts = (view: Result<'work.show'>) => view.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.status, attempt.unavailable])

  const percent = (worker: Result<'worker.list'>['workers'][number]) => worker.quota?.windows.five_hour?.percentUsed
  const before = JSON.parse(system(home, 'worker', 'list').stdout).workers
  assert.deepEqual(before.map((worker: Result<'worker.list'>['workers'][number]) => worker.state), ['blind', 'blind'], 'nothing has been asked yet')
  const roomy = await run('Add sum first.')
  assert.deepEqual(attempts(roomy), [['claude-code/1', 'succeeded', undefined]], 'the Account with more headroom takes the step')
  const readings = JSON.parse(system(home, 'worker', 'list').stdout).workers
  assert.deepEqual(readings.map((worker: Result<'worker.list'>['workers'][number]) => [worker.state, percent(worker)]), [['headroom', 20], ['headroom', 60]], 'both were asked, and the list shows both readings')

  const first = await run('Add sum with a test.', ['token-one'])
  assert.equal(first.status, 'succeeded', first.reason)
  assert.deepEqual(attempts(first), [
    ['claude-code/1', 'failed', 'quota'],
    ['claude-code/2', 'succeeded', undefined],
  ])
  assert.match(first.steps[0]!.attempts[0]!.reason ?? '', /out of quota or rate limited/)
  assert.equal(first.integration.branch, `system/${first.id}`, 'the Work a second Account finished is checked and integrated like any other')
  const { env } = JSON.parse(readFileSync(out, 'utf8'))
  assert.deepEqual([env.CLAUDE_CODE_OAUTH_TOKEN, env.CLAUDE_CONFIG_DIR], ['token-two', join(home, 'accounts', 'claude-code', '2')])

  const listed = JSON.parse(system(home, 'worker', 'list').stdout).workers
  assert.deepEqual(
    listed.map((worker: Result<'worker.list'>['workers'][number]) => [worker.ref, worker.capabilities, worker.state]),
    [
      ['claude-code/1', ['develop.implement'], 'over'],
      ['claude-code/2', ['develop.implement', 'tier.economy'], 'headroom'],
    ],
  )
  assert.deepEqual(attempts(await run('Add sum once more.', ['token-one'])), [['claude-code/2', 'succeeded', undefined]], 'no Attempt is spent on the Account known to be out of quota')
})

test('a candidate that fails the Check is not integrated: the Work fails and no branch is made', { timeout: 240_000 }, async (t) => {
  const { home, repo } = site(t)
  await serve(t, home)
  const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum with a test.', subtracts) })
  const view = await finished(home, receipt.work)
  assert.equal(view.status, 'failed')
  assert.ok(view.candidate)
  assert.deepEqual([view.check?.verdict, view.check?.subject, view.check?.exitCode], ['fail', view.candidate.commit, 1])
  assert.deepEqual(view.integration, { state: 'blocked' })
  assert.equal(branchOf(repo, view.id), '', 'no branch for a candidate that failed its Check')
  assert.match(view.reason ?? '', /the Check "tests" failed on [0-9a-f]{12} \(exit status 1\); integration is blocked/)
  assert.match((await call(socketPath(home), 'artifact.read', { artifact: view.check!.stdout! })).text, /fail 1/)
})

test('a Host killed under a running Attempt comes back with the same Work, its Attempt marked lost, and carries on with the next Work', { timeout: 240_000 }, async (t) => {
  const { dir, home, repo } = site(t, [], 2)
  const pids = join(dir, 'pids')
  const first = await serve(t, home)
  assert.equal((await call(socketPath(home), 'host.status', {})).slots, 2)
  const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Never finishes.', { mode: 'hang', pids }) })
  for (let waited = 0; !existsSync(pids) && waited < 60_000; waited += 50) await new Promise((wake) => setTimeout(wake, 50))
  assert.equal((await call(socketPath(home), 'work.show', { work: receipt.work })).waiting, 'the Worker claude-code/1 on step implement')

  first.kill('SIGKILL')
  await exited(first)
  await assert.rejects(call(socketPath(home), 'work.show', { work: receipt.work }), (error: unknown) => error instanceof ApiError && error.code === 'not_connected')

  for (const pid of JSON.parse(readFileSync(pids, 'utf8')) as number[]) {
    process.kill(pid, 0)
    assert.ok(!readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.startsWith('Z'), 'the Attempt outlived the killed Host')
  }
  await serve(t, home)
  const view = await finished(home, receipt.work)
  assert.equal(view.id, receipt.work)
  assert.equal(view.status, 'failed')
  assert.equal(view.steps[0]!.attempts[0]!.status, 'lost')
  assert.equal(view.reason, 'the Host stopped while the Attempt was running')
  for (const pid of JSON.parse(readFileSync(pids, 'utf8')) as number[]) {
    let running = false
    try { running = !readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.startsWith('Z') } catch {}
    assert.equal(running, false, `the new Host ended process ${pid}`)
  }
  const next = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum with a test.', adds) })
  assert.equal((await finished(home, next.work)).status, 'succeeded')
})

test('a home has one Host: a second one does not start, and SIGTERM stops the first so that the next can', { timeout: 120_000 }, async (t) => {
  const { home } = site(t)
  const first = await serve(t, home)
  for (const command of ['serve', 'check']) {
    const second = host(home, command)
    assert.equal(second.status, 3, `host ${command}: ${second.stderr}`)
    assert.match(second.stderr, /a Host is already running on /)
  }
  first.kill('SIGTERM')
  assert.equal(await exited(first), 0)
  await assert.rejects(call(socketPath(home), 'host.status', {}), (error: unknown) => error instanceof ApiError && error.code === 'not_connected')
  assert.equal(host(home, 'check').status, 0)
})

test('a brainstorm Work without a repository stores its synthesis and gives it both idea texts', { timeout: 240_000 }, async (t) => {
  const { home } = site(t, [{ ref: 'claude-code/1', tokenRef: 'TOKEN', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'] }])
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
  await serve(t, home)
  const caller = await connect(t, home)
  const texts = { 'idea-a': 'First proposal.', 'idea-b': 'Second proposal.', synthesis: '# Choose the first\nStart small.' }
  const submitted = await caller.call('work_submit', { workflow: 'brainstorm', task: { title: 'Choose a course.', goal: `Choose a course.\nFAKE ${JSON.stringify({ mode: 'text', texts })}`, context: 'Evaluate costs.', constraints: ['Choose one.'] } })
  assert.equal(submitted.isError, undefined, JSON.stringify(submitted.content))
  const view = await finished(home, submitted.structuredContent.work)
  assert.equal(view.status, 'succeeded', view.reason)
  await assert.rejects(call(socketPath(home), 'work.publish', { work: view.id }), /candidate.*passed/)
  assert.deepEqual([view.candidate, view.check, view.integration], [undefined, undefined, { state: 'none' }])
  assert.ok(view.result)
  assert.equal((await caller.call('artifact_read', { artifact: view.result })).structuredContent.text, texts.synthesis)
  const prompt = (await call(socketPath(home), 'artifact.read', { artifact: view.steps[0]!.attempts[0]!.prompt! })).text
  assert.ok(prompt.includes('title:\nChoose a course.') && prompt.includes('goal:\nChoose a course.'))
  assert.ok(prompt.includes('context:\nEvaluate costs.') && prompt.includes('constraints:\n- Choose one.'))
  for (const absent of ['acceptance:', 'Include criteria:']) assert.ok(!prompt.includes(absent), absent)
  const synthesis = view.steps.find((step) => step.id === 'synthesis')!
  const told = (await call(socketPath(home), 'artifact.read', { artifact: synthesis.attempts[0]!.prompt! })).text
  assert.match(told, /Text of step idea-a:\nFirst proposal\./)
  assert.match(told, /Text of step idea-b:\nSecond proposal\./)
})

test('invalid criterion reports fail and unmet criteria prevent a candidate through the Host', { timeout: 120_000 }, async (t) => {
  const { home, repo } = site(t)
  await serve(t, home)
  for (const [report, expected, mode = 'write'] of [
    [[{ id: 'unknown', status: 'met', evidence: 'test.ts:1' }], /invalid structured final result.*unknown.*sum-adds/],
    [[], /invalid structured final result.*sum-adds/],
    [[...criteria, ...criteria], /invalid structured final result.*sum-adds.*repeated/],
    [[{ ...criteria[0], evidence: ' ' }], /invalid structured final result.*criteria.0.evidence/],
    [[{ ...criteria[0], status: 'unmet' }], /blocked.*sum-adds/],
    [[{ ...criteria[0], status: 'blocked' }], /blocked.*sum-adds/],
    [[{ ...criteria[0], status: 'unmet' }], /blocked: the schema is missing.*sum-adds/, 'blocked'],
  ] as const) {
    const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum.', { ...adds, mode, criteria: report }) })
    const view = await finished(home, receipt.work)
    assert.equal(view.status, 'failed')
    assert.match(view.reason!, expected)
    assert.equal(view.candidate, undefined)
    assert.equal(view.check, undefined)
    assert.equal(view.steps[1]!.attempts.length, 0)
    assert.equal(branchOf(repo, view.id), '')
    if (report[0]?.status === 'unmet' || report[0]?.status === 'blocked') assert.deepEqual(view.steps[0]!.attempts[0]!.report?.criteria, report)
  }
})


const github = (home: string): any => JSON.parse(readFileSync(join(home, 'github.json'), 'utf8'))
const setGithub = (home: string, update: (state: any) => void) => {
  const state = github(home)
  update(state)
  writeFileSync(join(home, 'github.json'), JSON.stringify(state))
}
async function publication(home: string, work: string) {
  for (let count = 0; count < 400; count++) {
    const view = await call(socketPath(home), 'work.show', { work })
    if (view.publication?.attempts.length) return view
    await new Promise(done => setTimeout(done, 25))
  }
  throw new Error(`Work ${work} did not record its publishing outcome`)
}

test('the Host publishes a passed candidate as a draft from the Task and evidence, then reads live state and repairs the same pull request', { timeout: 240_000 }, async t => {
  const { dir, home, repo } = site(t, [], 1, true)
  const other = join(dir, 'other')
  mkdirSync(other)
  git(other, 'init', '-q', '-b', 'main')
  writeFileSync(join(other, 'README.md'), 'Other repository')
  git(other, 'add', '.')
  git(other, 'commit', '-qm', 'first')
  const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
  settings[0].config.workspaces.push({ path: other, check: { name: 'tests', run: 'node --test' } })
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
  mkdirSync(join(home, 'projects', 'repo'), { recursive: true })
  writeFileSync(join(home, 'projects', 'repo', 'memory.md'), 'PRIVATE MEMORY NEVER PUBLISHED')
  await serve(t, home)
  const instructions = task('Publish sum.', { ...adds, absoluteEvidence: true })
  const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: instructions })
  const view = await publication(home, receipt.work)
  assert.equal(view.status, 'succeeded', view.reason)
  assert.equal(view.publication?.attempts[0]?.outcome, 'opened')
  assert.equal(view.publication?.attempts[0]?.commit, view.candidate?.commit)
  assert.deepEqual(view.publication?.destination, { remote: 'origin', base: 'dev' })
  const state = github(home), pr = state.prs[0]
  assert.equal(state.prs.length, 1)
  assert.deepEqual([pr.title, pr.isDraft, pr.baseRefName, pr.headRefName], [instructions.title, true, 'dev', `system/${view.id}`])
  assert.equal(git(repo, 'ls-remote', 'origin', `refs/heads/system/${view.id}`).split(/\s/)[0], view.candidate?.commit)
  assert.ok(state.calls[0].statuses.some(([id, status]: string[]) => id === view.id && status === 'succeeded'), 'the Work ended before the first remote act')
  for (const field of Object.keys(instructions)) assert.ok(pr.body.includes(field), field)
  for (const evidence of [view.id, view.candidate!.commit, view.base!.commit, 'development', String(view.workflow.version), 'standard', 'claude-code/1', 'inputTokens', 'costUsd', 'sum-adds', 'sum.test.mjs:4', 'node --test', 'durationMs', 'pass']) assert.ok(pr.body.includes(evidence), evidence)
  assert.ok(!pr.body.includes('PRIVATE MEMORY') && !pr.body.includes(home) && !pr.body.includes('/attempts/'), pr.body)
  const body = JSON.parse(pr.body.match(/```json\n([\s\S]+)\n```/)[1])
  assert.deepEqual(body.task, instructions, 'the complete Task is published')
  assert.deepEqual(body.check, view.check, 'the exact Check Verdict is published')
  assert.deepEqual(body.workers[0].attempts[0].report, { ...view.steps[0]!.attempts[0]!.report, criteria }, 'each criterion report is published with repository paths')
  assert.deepEqual(body.workers[0].attempts[0].usage, view.steps[0]!.attempts[0]!.usage)
  assert.match(view.steps[0]!.attempts[0]!.report!.criteria[0]!.evidence, /\/attempts\//, 'the raw report actually held an absolute Attempt path')
  assert.equal(view.publication?.state, 'draft')
  const cli = system(home, 'work', 'publish', '--work', view.id)
  assert.equal(cli.status, 0, cli.stderr)
  const client = await connect(t, home)
  assert.equal((await client.call('work_publish', { work: view.id })).isError, undefined)
  assert.equal(github(home).prs.length, 1)
  for (const [state, expected] of [['OPEN', 'open'], ['CLOSED', 'closed'], ['MERGED', 'merged']] as const) {
    setGithub(home, s => { s.prs[0].state = state; s.prs[0].isDraft = false })
    assert.equal((await call(socketPath(home), 'work.show', { work: view.id })).publication?.state, expected)
    if (state !== 'OPEN') {
      const retried = await call(socketPath(home), 'work.publish', { work: view.id })
      assert.match(retried.publication?.attempts.at(-1)?.reason ?? '', /closed|merged/i)
      assert.equal(github(home).prs.length, 1)
    }
  }
  setGithub(home, s => { s.mode = 'unreachable' })
  const unknown = await call(socketPath(home), 'work.show', { work: view.id })
  assert.equal(unknown.publication?.state, 'unknown')
  assert.match(unknown.publication?.reason ?? '', /could not reach github.com/)
  assert.equal(unknown.publication?.number, 1)
  setGithub(home, s => { delete s.mode; s.prs[0].state = 'OPEN' })
  // A human adds a commit. Admission must fetch and pin it, rather than reuse the Host's candidate.
  git(repo, 'checkout', '-q', '-b', 'human', view.candidate!.commit)
  writeFileSync(join(repo, 'human.txt'), 'human contribution')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'human contribution')
  git(repo, 'push', 'origin', `HEAD:system/${view.id}`)
  const human = git(repo, 'rev-parse', 'HEAD')
  git(repo, 'checkout', '-q', 'main')
  const repair = await call(socketPath(home), 'work.submit', { repository: repo, task: { ...task('Repair sum.', { mode: 'write', files: { 'repair.txt': 'fixed' } }), repairs: view.id } })
  assert.equal(repair.base?.commit, human)
  const repaired = await publication(home, repair.work)
  assert.equal(repaired.status, 'succeeded', repaired.reason)
  assert.equal(repaired.publication?.attempts[0]?.outcome, 'found', 'a repair uses the existing pull request')
  assert.equal(git(repo, 'ls-remote', 'origin', `refs/heads/system/${view.id}`).split(/\s/)[0], repaired.candidate?.commit)
  assert.equal(repaired.candidate?.parent, human)
  assert.equal(github(home).prs.length, 1)
  assert.equal(github(home).prs[0].comments.length, 1)
  assert.ok(github(home).prs[0].comments[0].body.startsWith(`System Host: Work ${repair.work}\n`))
  await call(socketPath(home), 'work.publish', { work: repair.work })
  assert.equal(github(home).prs[0].comments.length, 1)
  setGithub(home, s => { s.mode = 'lost-comment' })
  const lost = await call(socketPath(home), 'work.submit', { repository: repo, task: { ...task('Repair with a lost comment answer.', { mode: 'write', files: { 'lost.txt': 'fix' } }), repairs: view.id } })
  const commented = await publication(home, lost.work)
  assert.equal(commented.status, 'succeeded')
  assert.equal(commented.publication?.attempts[0]?.outcome, 'failed')
  assert.match(commented.publication?.attempts[0]?.reason ?? '', /answer was lost/)
  assert.equal(github(home).prs[0].comments.length, 2)
  setGithub(home, s => { delete s.mode })
  await call(socketPath(home), 'work.publish', { work: lost.work })
  assert.equal(github(home).prs[0].comments.length, 2, 'a lost comment answer does not cause a second comment')
  assert.equal(github(home).prs.length, 1)
  for (const [repairs, ref, reason] of [['unknown', undefined, /unknown/], [repair.work, undefined, new RegExp(view.id)], [view.id, 'HEAD', /ref/]] as const) {
    await assert.rejects(call(socketPath(home), 'work.submit', { repository: repo, ...(ref ? { ref } : {}), task: { ...instructions, repairs } }), (error: any) => /repairs/.test(error.message) && reason.test(error.message))
  }
  await assert.rejects(call(socketPath(home), 'work.submit', { repository: other, task: { ...instructions, repairs: view.id } }), /repairs:.*another repository/)
  setGithub(home, s => { s.prs[0].state = 'CLOSED' })
  await assert.rejects(call(socketPath(home), 'work.submit', { repository: repo, task: { ...instructions, repairs: view.id } }), /repairs:.*open pull request/)
})

test('publishing failures keep the terminal result and retry without a second pull request, including a lost create answer and a Host restart', { timeout: 240_000 }, async t => {
  const { home, repo } = site(t, [], 1, true)
  let child = await serve(t, home)
  for (const mode of ['fail-create', 'lost-create', 'signed-out']) {
    setGithub(home, s => { s.mode = mode })
    const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: task(`Try ${mode}.`, adds) })
    const view = await publication(home, receipt.work)
    assert.equal(view.status, 'succeeded')
    assert.equal(view.integration.state, 'done')
    assert.equal(view.publication?.attempts[0]?.outcome, 'failed')
    assert.match(view.publication?.attempts[0]?.reason ?? '', /opening failed|answer was lost|gh auth login/)
    assert.equal(view.publication?.attempts[0]?.commit, mode === 'signed-out' ? undefined : view.candidate?.commit)
    child.kill('SIGTERM')
    await exited(child)
    setGithub(home, s => { delete s.mode })
    if (mode === 'signed-out') {
      writeFileSync(join(home, 'empty-path'), '')
      child = await serve(t, home)
      const missing = await call(socketPath(home), 'work.publish', { work: view.id })
      assert.equal(missing.status, 'succeeded', 'a Host with no gh still starts and keeps the Work result')
      assert.match(missing.publication?.attempts.at(-1)?.reason ?? '', /gh is not installed/)
      child.kill('SIGTERM')
      await exited(child)
      rmSync(join(home, 'empty-path'))
    }
    child = await serve(t, home)
    const priorAttempts = (await call(socketPath(home), 'work.show', { work: view.id })).publication!.attempts.length
    const before = github(home).prs.length
    const results = await Promise.all([call(socketPath(home), 'work.publish', { work: view.id }), call(socketPath(home), 'work.publish', { work: view.id })])
    assert.ok(results.every(result => result.publication?.number))
    assert.ok(results.every(result => result.publication!.attempts.length === priorAttempts + 1), 'concurrent calls share exactly one try')
    assert.equal(github(home).prs.length, before + (mode === 'lost-create' ? 0 : 1))
    assert.equal(github(home).prs.filter((pr: any) => pr.headRefName === `system/${view.id}`).length, 1)
    setGithub(home, s => { s.prs.find((pr: any) => pr.headRefName === `system/${view.id}`).baseRefName = 'other' })
    assert.match((await call(socketPath(home), 'work.publish', { work: view.id })).publication?.attempts.at(-1)?.reason ?? '', /base/)
    setGithub(home, s => { const pr = s.prs.find((pr: any) => pr.headRefName === `system/${view.id}`); pr.baseRefName = 'dev'; s.prs.push({ ...pr, number: 100 }) })
    assert.match((await call(socketPath(home), 'work.publish', { work: view.id })).publication?.attempts.at(-1)?.reason ?? '', /more than one/)
  }
  setGithub(home, s => { s.mode = 'crash-create' })
  const interrupted = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Restart between push and opening.', adds) })
  await exited(child)
  assert.ok(git(repo, 'ls-remote', 'origin', `refs/heads/system/${interrupted.work}`), 'the candidate was pushed before the Host stopped')
  assert.equal(github(home).prs.filter((pr: any) => pr.headRefName === `system/${interrupted.work}`).length, 0)
  setGithub(home, s => { delete s.mode })
  // Change the Profile too: this Work must still use the destination pinned at admission.
  const profile = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
  profile[0].config.workspaces[0].pullRequest.base = 'another-base'
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(profile))
  child = await serve(t, home)
  const resumed = await publication(home, interrupted.work)
  assert.equal(resumed.status, 'succeeded')
  assert.equal(github(home).prs.find((pr: any) => pr.headRefName === `system/${interrupted.work}`).baseRefName, 'dev')
  const before = github(home).calls.length
  for (const plan of [subtracts, { mode: 'blocked' }]) {
    const failed = await finished(home, (await call(socketPath(home), 'work.submit', { repository: repo, task: task(`Fail ${JSON.stringify(plan)}.`, plan) })).work)
    await assert.rejects(call(socketPath(home), 'work.publish', { work: failed.id }), /candidate.*passed/)
    assert.equal(failed.status, 'failed')
    assert.equal(git(repo, 'ls-remote', 'origin', `refs/heads/system/${failed.id}`), '')
  }
  assert.equal(github(home).calls.length, before, 'failed and prose Works never call the git host')
})


test('a repair whose remote branch moved is refused by a plain push and keeps its passed result; a failed push is retryable', { timeout: 240_000 }, async t => {
  const { home, repo } = site(t, [], 1, true)
  const remote = github(home).remote
  const hook = join(remote, 'hooks', 'pre-receive')
  writeFileSync(hook, '#!/bin/sh\necho push-refused >&2\nexit 1\n', { mode: 0o755 })
  await serve(t, home)
  const initial = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Push failure.', adds) })
  const failed = await publication(home, initial.work)
  assert.equal(failed.status, 'succeeded')
  assert.equal(failed.integration.state, 'done')
  assert.match(failed.publication?.attempts[0]?.reason ?? '', /push-refused/)
  assert.equal(github(home).prs.length, 0)
  rmSync(hook)
  const original = await call(socketPath(home), 'work.publish', { work: initial.work })
  assert.equal(original.publication?.number, 1)
  const repair = await call(socketPath(home), 'work.submit', { repository: repo, task: { ...task('Repair while branch moves.', { mode: 'write', files: { 'repair.txt': 'fix' }, delayMs: 2000 }), repairs: original.id } })
  git(repo, 'checkout', '-q', '-b', 'human', original.candidate!.commit)
  writeFileSync(join(repo, 'human.txt'), 'remote moved')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'remote moved')
  git(repo, 'push', 'origin', `HEAD:system/${original.id}`)
  const moved = git(repo, 'rev-parse', 'HEAD')
  git(repo, 'checkout', '-q', 'main')
  const view = await publication(home, repair.work)
  assert.equal(view.status, 'succeeded')
  assert.equal(view.check?.verdict, 'pass')
  assert.match(view.publication?.attempts.at(-1)?.reason ?? '', /branch moved.*new repair is needed/)
  assert.equal(git(repo, 'ls-remote', 'origin', `refs/heads/system/${original.id}`).split(/\s/)[0], moved)
  assert.equal(github(home).prs.length, 1)
  assert.equal(github(home).prs[0].comments.length, 0)
})
