/**
 * The slice through the real Host: `host serve` in a temporary home, clients through the real MCP server, the command
 * line and the socket, the real Worker adapter with a stand-in for the `claude` CLI, and the real Check runner, on a
 * real git repository.
 */
import assert from 'node:assert/strict'
import { createHash, randomInt } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { connect as socketConnect, type AddressInfo } from 'node:net'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, test, type TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { ApiError, everyWork, type Result } from '@system/api'
import { readState, updateState, writeState } from '../../work/tests/fixtures/ghstate.ts'
import { call, request, socketPath } from '@system/api/socket'
import { workflows } from '@system/work/workflows'
import { acquireLock, defaultPlatform } from '../src/lock.ts'
import { limitWorks, prepareScratch } from '../src/scratch.ts'
import { connect } from '../../mcp/tests/support/client.ts'

const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
const commandLine = resolve(import.meta.dirname, '..', '..', 'cli', 'bin', 'system.ts')
const fakeClaude = resolve(import.meta.dirname, '..', '..', 'runtime', 'tests', 'fixtures', 'fake-claude.mjs')
const fakeCodex = resolve(import.meta.dirname, '..', '..', 'runtime', 'tests', 'fixtures', 'fake-codex.mjs')

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...args], { cwd, encoding: 'utf8' })
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}
const branchOf = (repo: string, work: string) =>
  spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/system/${work}`], { cwd: repo, encoding: 'utf8' }).stdout.trim()

/**
 * The directories go after all tests. A test's clean-ups run in the order they were asked for: one that removed the directory
 * of a Host that still writes there would fail, the Host would not be ended, and this file would never end.
 */
const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

/** A Host home and a repository it may work in, whose Check is its tests. The Worker's CLI is the stand-in, on the `accounts` given. */
function site(_t: TestContext, accounts: object[] = [], slots = 1, publish = false): { dir: string; home: string; repo: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-e2e-')))
  dirs.push(dir)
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
    writeState(join(home, 'github.json'), { remote, prs: [], calls: [] })
  }
  // What a Host opens a pull request for is read by another Account.
  if (publish && accounts.length === 0) {
    accounts = [
      { ref: 'claude-code/1', tokenRef: 'WRITER' },
      { ref: 'claude-code/2', tokenRef: 'READER', capabilities: ['review.finding'] },
    ]
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  WRITER: stand-in\n  READER: stand-in-too\n', { mode: 0o600 })
  }
  // The operator's settings: YAML, of which JSON is a part.
  const settings = [
    {
      id: 'work',
      config: {
        slots,
        workspaces: [
          {
            path: repo,
            ...(publish ? { pullRequest: { remote: 'origin', base: 'dev' } } : {}),
            check: { name: 'tests', run: 'node --test', timeoutSeconds: 120 },
          },
        ],
      },
    },
    { id: 'claude-code', config: { command: fakeClaude, root: join(dir, 'attempts'), accounts } },
  ]
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
  return { dir, home, repo }
}

const environment = (home: string) => {
  const { SYSTEM_HOME: _system, DSH_HOME: _dsh, ...rest } = process.env
  return { ...rest, SYSTEM_HOME: home, PATH: `${join(home, 'bin')}:${rest.PATH}`, FAKE_GH_HOST: home, FAKE_GH_STATE: join(home, 'github.json') }
}
/**
 * Run a command to its end. Never with `spawnSync`: it stops this process, where all tests run at once, and a call to a Host
 * that waits meanwhile is then found late before its answer is read.
 */
const execute = (file: string, args: string[], env: NodeJS.ProcessEnv = process.env, timeout = 60_000) =>
  new Promise<{ status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }>((done) => {
    const child = spawn(file, args, { env, stdio: ['ignore', 'pipe', 'pipe'], timeout, killSignal: 'SIGKILL' })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
    child.once('error', (error) => (stderr += error.message))
    child.once('close', (status, signal) => done({ status, signal, stdout, stderr }))
  })
const host = (home: string, command: string) => execute(process.execPath, [launcher, command], environment(home))
const system = (home: string, ...args: string[]) => execute(process.execPath, [commandLine, ...args], environment(home))
const exited = (child: ChildProcess) =>
  new Promise<number | null>((done) => (child.exitCode !== null || child.signalCode !== null ? done(child.exitCode) : child.once('exit', (code) => done(code))))

/** Start `host serve`, or the serving command given, and wait until it listens. `said` is what it wrote to stderr so far. */
async function serve(
  t: TestContext,
  home: string,
  command = ['serve'],
  heard: (line: string) => void = () => {},
  node: string[] = [],
): Promise<ChildProcess & { said(): string }> {
  const child = spawn(process.execPath, [...node, launcher, ...command], { env: environment(home), stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk) => (stderr += chunk))
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
    try {
      await exited(child)
    } finally {
      clearTimeout(timer)
    }
  })
  await new Promise<void>((ready, fail) => {
    const timer = setTimeout(() => fail(new Error(`the Host did not start: ${stderr}`)), 120_000)
    child.stdout.once('data', (chunk) => (clearTimeout(timer), heard(String(chunk)), ready()))
    child.once('exit', (code) => (clearTimeout(timer), fail(new Error(`the Host exited with ${code}: ${stderr}`))))
  })
  return Object.assign(child, { said: () => stderr })
}

/** The processes whose command line matches, as the machine sees them: a process of an Attempt knows itself by another ID. */
const matching = (pattern: string) => spawnSync('pgrep', ['-f', '--', pattern], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean)

/** Wait until `holds`; `what` says what did not happen in that time. */
async function until(holds: () => unknown, what: string | (() => unknown), limit = 120_000): Promise<void> {
  for (const end = Date.now() + limit; !(await holds()); await new Promise((wake) => setTimeout(wake, 50)))
    if (Date.now() > end) assert.fail(`not within ${limit} ms: ${typeof what === 'string' ? what : await what()}`)
}
const appears = (file: string, limit = 60_000) => until(() => existsSync(file), `${file} appears`, limit)

async function finished(home: string, work: string): Promise<Result<'work.show'>> {
  for (let waited = 0; waited < 120_000; waited += 50) {
    const view = await call(socketPath(home), 'work.show', { work })
    if (view.status !== 'running') return view
    await new Promise((wake) => setTimeout(wake, 50))
  }
  throw new Error(`Work ${work} did not finish`)
}

/** What System gives the Workers of a repository without it: its common instructions, and the skills that a step names. */
const ofSystem = (path: string) => readFileSync(resolve(import.meta.dirname, '../../../.agents', path), 'utf8').trim()
const [COMMON, ...SKILLS] = ['shared/AGENTS.md', 'skills/test/SKILL.md', 'skills/verify/SKILL.md'].map(ofSystem) as [string, string, string]
const times = (text: string, part: string) => text.split(part).length - 1

const RUN = randomInt(1e7, 1e8)
/** The key with its number made one of this run alone: the ID of a Work follows from its key, and two Hosts of one machine, as in two runs of these tests, must not run Works of one ID. The tests of this file run at once, each with a Host of its own, so no two of them use one key. */
const numbered = (key: string) => key.replace(/\/(?=\d)/, `/${RUN}`)

/** A Task for the stand-in CLI: the line it acts on rides in the instructions. */
const criteria = [{ id: 'sum-adds', status: 'met', evidence: 'sum.test.mjs:4' }]
const task = (words: string, plan: object) => ({
  title: words,
  goal: `${words}\nFAKE ${JSON.stringify({ criteria, ...plan })}`,
  context: 'Repository test context.',
  constraints: ['Use the test.'],
  acceptance: [{ id: 'sum-adds', requirement: 'Sum adds two numbers.' }],
})
const TEST =
  "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { sum } from './sum.mjs'\ntest('sum adds', () => assert.equal(sum(1, 2), 3))\n"
const adds = { mode: 'write', files: { 'sum.mjs': 'export const sum = (a, b) => a + b\n', 'sum.test.mjs': TEST } }
const subtracts = { mode: 'write', files: { 'sum.mjs': 'export const sum = (a, b) => a - b\n', 'sum.test.mjs': TEST } }

// Each test has a home, a repository and Hosts of its own and mostly waits for them.
// Not indented, so that the texts of several lines in it stay as they are.
describe('Works on a real Host', { concurrency: 4 }, () => {
  test('a client submits a Task through MCP: a Worker changes a worktree, the Check passes on the exact candidate, and a new client reopens the Work by its ID', {
    timeout: 300_000,
  }, async (t) => {
    const { home, repo } = site(t)
    mkdirSync(join(home, 'projects', 'repo'), { recursive: true })
    writeFileSync(join(home, 'projects', 'repo', 'memory.md'), 'The Check needs Node 24.\n')
    const hostProcess = await serve(t, home)
    const base = git(repo, 'rev-parse', 'HEAD')
    const instructions = task('Add sum with a test.', adds)

    const client = await connect(t, home)
    const submitted = await client.call('work_submit', { repository: repo, task: instructions })
    assert.equal(submitted.isError, undefined, JSON.stringify(submitted.content))
    const receipt = submitted.structuredContent
    assert.deepEqual({ status: receipt.status, base: receipt.base.commit, duplicate: receipt.duplicate }, { status: 'running', base, duplicate: false })
    // The client goes away; the Work does not.
    client.close()

    const view = await finished(home, receipt.work)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.ok(view.candidate)
    assert.equal(view.candidate.parent, base, 'the candidate is one commit on the pinned base')
    assert.deepEqual(
      { ...view.check, durationMs: 0, stdout: '', stderr: '' },
      {
        verdict: 'pass',
        subject: view.candidate.commit,
        name: 'tests',
        run: 'node --test',
        exitCode: 0,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
      },
    )
    assert.deepEqual(view.integration, { state: 'done', branch: `system/${view.id}` })
    assert.equal(branchOf(repo, view.id), view.candidate.commit)
    assert.equal(git(repo, 'show', `system/${view.id}:sum.mjs`), 'export const sum = (a, b) => a + b')
    assert.deepEqual(
      [git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain'), git(repo, 'worktree', 'list').split('\n').length],
      [base, '', 1],
      "the operator's checkout is as it was",
    )
    assert.match(view.publication?.reason ?? '', /workspace names no destination/)
    assert.equal(view.acceptance, 'unverified', 'a passing Check is not a verified outcome')
    assert.equal(
      JSON.parse((await system(home, 'artifact.read', '--artifact', view.memory!)).stdout).text,
      'The Check needs Node 24.\n',
      'the Memory is pinned as an Artifact',
    )
    const told = (await call(socketPath(home), 'artifact.read', { artifact: view.steps[0]!.attempts[0]!.prompt! })).text
    assert.ok(
      told.indexOf('The Check needs Node 24.') > 0 && told.indexOf('The Check needs Node 24.') < told.indexOf('Add sum with a test.'),
      'the prompt carries the Memory before the Task',
    )
    const given = ['Write the test first: ', COMMON, ...SKILLS, 'The Check needs Node 24.']
    assert.deepEqual(
      given.map((part) => times(told, part)),
      given.map(() => 1),
      'the repository has neither the common instructions nor the two skills, so the Host gives each once',
    )
    assert.deepEqual(
      given.map((part) => told.indexOf(part)).toSorted((a, b) => a - b),
      given.map((part) => told.indexOf(part)),
      'behind what the step says and before the Memory',
    )
    assert.deepEqual(
      view.steps.map((step) => [step.id, step.state, step.attempts.map((attempt) => [attempt.status, attempt.worker])]),
      [
        ['implement', 'succeeded', [['succeeded', 'claude-code/1']]],
        ['check', 'succeeded', [['succeeded', undefined]]],
      ],
    )

    // A new client that knows only the Work ID.
    const later = await connect(t, home)
    assert.deepEqual((await later.call('work_show', { work: receipt.work })).structuredContent, view)
    assert.deepEqual(
      (await later.call('work_submit', { repository: repo, task: instructions })).structuredContent,
      { ...receipt, status: 'succeeded', duplicate: true },
      'the same request finds its Work',
    )
    // The command line offers the same operations on the same Host.
    assert.deepEqual(JSON.parse((await system(home, 'work', 'show', '--work', receipt.work)).stdout), view)
    const listed = {
      works: [
        {
          id: view.id,
          status: 'succeeded',
          title: instructions.title,
          workflow: 'development',
          project: 'repo',
          repository: repo,
          admittedAt: view.admittedAt,
        },
      ],
    }
    assert.deepEqual(JSON.parse((await system(home, 'work', 'list')).stdout), listed)
    assert.deepEqual((await later.call('work_list', {})).structuredContent, listed)
    assert.deepEqual(JSON.parse(JSON.parse((await system(home, 'artifact.read', '--artifact', view.task)).stdout).text), instructions)
    assert.deepEqual(view.steps[0]!.attempts[0]!.report?.criteria, criteria)
    let previous = -1
    for (const field of ['title:', 'goal:', 'context:', 'constraints:', 'acceptance:']) {
      const index = told.indexOf(`\n${field}\n`)
      assert.ok(index > previous, field)
      previous = index
    }
    for (const text of [
      'Repository test context.',
      '- Use the test.',
      '- sum-adds: Sum adds two numbers.',
      'Evidence for met names something a reader can open',
    ])
      assert.ok(told.includes(text), text)
    assert.match((await call(socketPath(home), 'artifact.read', { artifact: view.check!.stdout! })).text, /pass 1/)
    const status = await call(socketPath(home), 'host.status', {})
    assert.equal(status.pid, hostProcess.pid, 'the Host reports its process id')
    assert.deepEqual([status.ready, status.works], [true, { total: 1, running: 0 }])
    assert.equal(status.root, realpathSync(resolve(import.meta.dirname, '..', '..', '..')), 'the Host reports the checkout it runs from')
  })

  test('a Work whose Account is out of quota goes on with the next Account, each signed in with its own token, and the next Work starts where there is quota', {
    timeout: 300_000,
  }, async (t) => {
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
    const share = (utilization: number) => ({
      status: 'allowed',
      resetsAt: 4_102_444_800,
      rateLimitType: 'five_hour',
      unifiedWindows: { five_hour: { utilization, resetsAt: 4_102_444_800, status: 'allowed' } },
    })
    const rates = { 'token-one': share(0.2), 'token-two': share(0.6) }
    for (const n of [1, 2]) writeFileSync(join(home, 'accounts', 'claude-code', String(n), 'fake-plan.json'), JSON.stringify({ mode: 'noop', rates }))
    const run = async (words: string, failing: string[] = []) =>
      finished(
        home,
        (
          await call(socketPath(home), 'work.submit', {
            repository: repo,
            task: task(words, { ...adds, out, rates: { ...rates, ...Object.fromEntries(failing.map((token) => [token, share(1)])) }, quotaTokens: failing }),
          })
        ).work,
      )
    const attempts = (view: Result<'work.show'>) => view.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.status, attempt.unavailable])

    const percent = (worker: Result<'worker.list'>['workers'][number]) => worker.quota?.windows.five_hour?.percentUsed
    const workers = async () =>
      (JSON.parse((await system(home, 'worker', 'list')).stdout) as Result<'worker.list'>).workers.sort((a, b) => a.ref.localeCompare(b.ref))
    const before = await workers()
    assert.deepEqual(
      before.map((worker: Result<'worker.list'>['workers'][number]) => worker.state),
      Array(8).fill('blind'),
      'nothing has been asked yet',
    )
    const roomy = await run('Add sum first.')
    assert.deepEqual(attempts(roomy), [['claude-code/1', 'succeeded', undefined]], 'the Account with more headroom takes the step')
    const readings = await workers()
    assert.deepEqual(
      readings.map((worker: Result<'worker.list'>['workers'][number]) => [worker.state, percent(worker)]),
      [
        ['blind', undefined],
        ['blind', undefined],
        ['blind', undefined],
        ['headroom', 20],
        ['headroom', 60],
        ['blind', undefined],
        ['blind', undefined],
        ['blind', undefined],
      ],
      'both Accounts were asked; programs report no quota',
    )

    const first = await run('Add sum with a test.', ['token-one'])
    assert.equal(first.status, 'succeeded', first.reason)
    assert.deepEqual(attempts(first), [
      ['claude-code/1', 'failed', 'quota'],
      ['claude-code/2', 'succeeded', undefined],
    ])
    assert.match(first.steps[0]!.attempts[0]!.reason ?? '', /out of quota or rate limited/)
    assert.equal(first.steps[0]!.attempts[1]!.startedFrom, first.steps[0]!.attempts[0]!.change!.commit)
    assert.equal(git(repo, 'rev-list', '--parents', '-1', first.candidate!.commit), `${first.candidate!.commit} ${first.base!.commit}`)
    assert.deepEqual(
      git(repo, 'diff', '--name-only', first.base!.commit, first.candidate!.commit)
        .split('\n')
        .filter((path) => /^(half\.txt|sum\.mjs)$/.test(path)),
      ['half.txt', 'sum.mjs'],
      'the candidate holds the part of both Workers',
    )
    assert.equal(first.integration.branch, `system/${first.id}`, 'the Work a second Account finished is checked and integrated like any other')
    const { env } = JSON.parse(readFileSync(out, 'utf8'))
    assert.deepEqual([env.CLAUDE_CODE_OAUTH_TOKEN, env.CLAUDE_CONFIG_DIR], ['token-two', join(home, 'accounts', 'claude-code', '2')])

    const listed = await workers()
    assert.deepEqual(
      listed.map((worker: Result<'worker.list'>['workers'][number]) => [worker.ref, worker.capabilities, worker.state]),
      [
        ['citations/gate', ['citations.gate', 'tier.economy', 'tier.standard', 'tier.frontier'], 'blind'],
        ['citations/note', ['citations.note', 'tier.economy', 'tier.standard', 'tier.frontier'], 'blind'],
        ['citations/quote', ['citations.quote', 'tier.economy', 'tier.standard', 'tier.frontier'], 'blind'],
        ['claude-code/1', ['develop.implement'], 'over'],
        ['claude-code/2', ['develop.implement', 'tier.economy'], 'headroom'],
        ['operations/faults', ['operations.faults', 'tier.economy', 'tier.standard', 'tier.frontier'], 'blind'],
        ['operations/measure', ['operations.measure', 'tier.economy', 'tier.standard', 'tier.frontier'], 'blind'],
        ['operations/verdict', ['operations.verdict', 'tier.economy', 'tier.standard', 'tier.frontier'], 'blind'],
      ],
    )
    assert.deepEqual(
      attempts(await run('Add sum once more.', ['token-one'])),
      [['claude-code/2', 'succeeded', undefined]],
      'no Attempt is spent on the Account known to be out of quota',
    )

    const none = await run('Add sum with no quota left.', ['token-one', 'token-two'])
    assert.deepEqual([none.status, attempts(none)], ['failed', [['claude-code/2', 'failed', 'quota']]])
    assert.match(
      none.reason ?? '',
      /^step implement failed: no Worker is left for develop\.implement: claude-code\/1 \(over .*\), claude-code\/2 \(out of quota\)$/,
    )
  })

  /** A Host whose first Account has its Attempts on another machine, `builder`, a home of its own on this one. The second runs here; after `share` a Host that starts has both on one place there. */
  function builder(t: TestContext) {
    const { dir, home, repo } = site(t, [], 3)
    const [there, out, root] = ['there', 'out', 'there-root'].map((name) => join(dir, name)) as [string, string, string]
    for (const made of [there, out, join(home, 'bin')]) mkdirSync(made)
    symlinkSync(resolve(import.meta.dirname, '../../work/tests/fixtures/ssh.mjs'), join(home, 'bin', 'ssh'))
    const tokens = [1, 2].map(() => `token-${randomInt(1e9, 1e10)}-${randomInt(1e9, 1e10)}`)
    writeFileSync(join(home, '.credentials.yaml'), `version: 1\nrefs:\n  TOKEN_ONE: ${tokens[0]}\n  TOKEN_TWO: ${tokens[1]}\n`, { mode: 0o600 })
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    Object.assign(settings[1].config, {
      accounts: [
        { ref: 'claude-code/1', tokenRef: 'TOKEN_ONE', machine: 'builder', models: { economy: 'haiku' } },
        { ref: 'claude-code/2', tokenRef: 'TOKEN_TWO' },
      ],
      machines: [
        {
          name: 'builder',
          ssh: 'checks@builder',
          checkout: resolve(import.meta.dirname, '..', '..', '..'),
          node: process.execPath,
          repositories: [repo],
          command: fakeClaude,
          root,
        },
      ],
    })
    const write = () => writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
    write()
    const share = () => {
      settings[1].config.accounts[1].machine = ['builder']
      settings[1].config.machines[0].attempts = 1
      write()
    }
    const reach = (faults: object = {}) => writeFileSync(join(home, 'bin', 'builder.json'), JSON.stringify({ home: there, faults }))
    const asked = (name: string) => readFileSync(join(home, 'bin', 'builder.log'), 'utf8').split(`"request":"${name}"`).length - 1
    const pids = join(out, 'pids')
    t.after(() => {
      for (const pid of matching(pids))
        try {
          process.kill(Number(pid), 'SIGKILL')
        } catch {
          /* It has ended. */
        }
    })
    reach()
    return { home, repo, there, root, pids, tokens, reach, asked, share }
  }

  test('an Attempt on another machine outlives a killed Host: no second one begins until that machine says it ended, its place there stays taken, its files are kept, and a later Work is carried there; a cancelled Work ends only once a machine that did not answer says that nothing is left; after a stop of the Host or the end of the runner another Worker goes on from the files', {
    timeout: 300_000,
    skip: process.platform !== 'linux' && 'Attempts on another machine need Linux',
  }, async (t) => {
    const { home, repo, there, root, pids, tokens, reach, asked, share } = builder(t)
    /** A Work whose first Attempt hangs on the other machine. */
    const submit = async (words: string) => {
      rmSync(pids, { force: true })
      const { work } = await call(socketPath(home), 'work.submit', { repository: repo, task: task(words, { ...adds, hangTokens: [tokens[0]], pids }) })
      await until(() => existsSync(pids), `the start of the CLI: ${words}`)
      return work
    }
    /** The first Attempt was cut off, and the second went on from its files. */
    const handedOver = async (work: string) => {
      const view = await finished(home, work)
      assert.equal(view.status, 'succeeded', view.reason)
      const { attempts } = view.steps[0]!
      assert.deepEqual(
        attempts.map(({ worker }) => worker),
        ['claude-code/1', 'claude-code/2'],
        'the other Account goes on',
      )
      const [cut, last] = attempts
      assert.equal(git(repo, 'show', `${cut!.change?.commit}:half.txt`), 'interrupted edit', cut!.reason)
      assert.equal(last!.startedFrom, cut!.change!.commit)
      assert.deepEqual([matching(pids), readdirSync(join(home, 'elsewhere'))], [[], []], 'nothing of the cut Attempt is left')
      return cut!
    }
    const ranWhere = async (view: { steps: { attempts: { log?: string }[] }[] }) =>
      (await call(socketPath(home), 'artifact.read', { artifact: view.steps[0]!.attempts[0]!.log! })).text.split('\n')[0]
    const first = await serve(t, home)
    const stopped = await submit('Go on after a stop.')
    first.kill('SIGTERM')
    await exited(first)
    const second = await serve(t, home)
    // A loaded machine can answer after the Host has gone: then the next one took the files.
    assert.match((await handedOver(stopped)).status, /^(cancelled|lost)$/, 'a stop is no failure of the Attempt')

    const work = await submit('Outlive the Host.')
    const before = asked('stop')
    second.kill('SIGKILL')
    await exited(second)
    share()
    reach(Object.fromEntries(['hello', 'start', 'status', 'stop', 'fetch', 'remove'].map((name) => [name, 'down'])))
    await serve(t, home)
    await until(() => asked('stop') >= before + 3, 'the questions of the next Host')
    assert.deepEqual(
      (await call(socketPath(home), 'host.status', {})).unconfirmed,
      [`${work}.implement.1`],
      'the Attempt is unconfirmed until its machine answers',
    )
    assert.equal((await call(socketPath(home), 'work.show', { work })).steps[0]!.attempts.length, 1, 'a second Attempt began')
    assert.notDeepEqual(matching(pids), [], 'the Attempt still runs there')
    const beside = await finished(home, (await call(socketPath(home), 'work.submit', { repository: repo, task: task('Run beside it.', adds) })).work)
    assert.equal(await ranWhere(beside), "[this Attempt ran on the Host's machine, because the machine builder did not take it: all its places (1) are taken]")
    reach()
    const settled = await finished(home, work)
    assert.equal(settled.status, 'succeeded', settled.reason)
    const attempts = settled.steps[0]!.attempts
    assert.deepEqual(
      attempts.map(({ worker, status }) => [worker, status]),
      [
        ['claude-code/1', 'lost'],
        ['claude-code/2', 'succeeded'],
      ],
      'the first is lost, the second goes on',
    )
    assert.match(attempts[0]!.reason!, /it ran on the machine builder/, 'the reason names the machine')
    assert.equal(git(repo, 'show', `${attempts[0]!.change!.commit}:half.txt`), 'interrupted edit')
    assert.equal(attempts[1]!.startedFrom, attempts[0]!.change!.commit, 'the second goes on from the files of the first')
    assert.deepEqual(matching(pids), [], 'the lost Attempt was ended there')

    // The other Account worked last, so this begins with the first, and the other is free to take it over.
    const unwanted = await submit('No longer wanted.')
    reach({ stop: 'down', status: 'down' })
    await call(socketPath(home), 'work.cancel', { work: unwanted })
    // The row gives an answer after 25 s without its machine.
    await until(
      async () => {
        const { status, waiting } = await call(socketPath(home), 'work.show', { work: unwanted })
        return status !== 'running' || /of a cancelled Work is not confirmed stopped/.test(waiting ?? '')
      },
      'the machine that does not answer is told',
      60_000,
    )
    const asleep = await call(socketPath(home), 'work.show', { work: unwanted })
    assert.notDeepEqual(matching(pids), [], 'the Attempt still runs there')
    assert.deepEqual([asleep.status, asleep.steps[0]!.attempts[0]!.status], ['running', 'running'], 'a cancelled Work waits for the machine')
    reach()
    const cancelled = await finished(home, unwanted)
    const [dropped, ...more] = cancelled.steps[0]!.attempts
    assert.deepEqual(
      [cancelled.status, dropped!.worker, dropped!.status, more.length],
      ['cancelled', 'claude-code/1', 'cancelled', 0],
      'once the machine answers, and no other Account goes on',
    )
    assert.equal(git(repo, 'show', `${dropped!.change?.commit}:half.txt`), 'interrupted edit', dropped!.reason)
    assert.deepEqual([matching(pids), readdirSync(join(home, 'elsewhere'))], [[], []], 'nothing of a cancelled Attempt is left')

    // Only the first Account has the tier. Without it the Account that waited longest is next.
    const later = (await call(socketPath(home), 'work.submit', { repository: repo, task: task('Be carried there.', adds), tier: 'economy' })).work
    const view = await finished(home, later)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.equal(await ranWhere(view), '[this Attempt ran on the machine builder]')
    assert.deepEqual(
      [view.steps[0]!.attempts.length, view.check?.verdict, view.check?.subject, view.candidate!.parent],
      [1, 'pass', view.candidate!.commit, view.base!.commit],
      'a later Work is carried there and passes its Check here',
    )
    assert.deepEqual(
      [view.integration, branchOf(repo, later)],
      [{ state: 'done', branch: `system/${later}` }, view.candidate!.commit],
      'and is integrated here',
    )
    const kept = join(there, '.system-workers')
    assert.deepEqual(
      ['attempts', 'tmp'].flatMap((name) => readdirSync(join(kept, name))).concat(readdirSync(root), readdirSync(join(home, 'elsewhere'))),
      [],
      'nothing of an ended Attempt is left there or here',
    )
    const [stored] = readdirSync(join(kept, 'repositories'))
    const begunFrom = [view.base!, attempts[0]!.change!].map(({ commit }) => `refs/workers/${commit}`)
    assert.deepEqual(
      git(join(kept, 'repositories', stored!), 'for-each-ref', '--format=%(refname)').split('\n'),
      begunFrom.sort(),
      'the store there has the commit that each Attempt began from',
    )

    // The Account that worked last is asked last, so the other one works before this. A runner that ended lets its Account rest.
    assert.equal(
      (await finished(home, (await call(socketPath(home), 'work.submit', { repository: repo, task: task('Let the other Account work.', adds) })).work))
        .steps[0]!.attempts[0]!.worker,
      'claude-code/2',
    )
    const ended = await submit('Go on after the end of the runner.')
    process.kill(Number(readFileSync(join(there, '.system-workers', 'attempts', `${ended}.implement.1`, 'runner'), 'utf8')), 'SIGKILL')
    const { status, reason } = await handedOver(ended)
    assert.equal(status, 'failed')
    assert.match(reason!, /^its runner on the machine builder ended/, 'the reason says that the runner ended')

    // The Task of the first Work names one, for the stand-in, so the store is not looked through.
    for (const token of tokens)
      assert.equal(spawnSync('grep', ['-rlaF', '-e', token, there, root, repo, join(home, 'bin')], { encoding: 'utf8' }).stdout, '', 'a token is in a file')
  })

  test('a Host killed under a running Attempt settles it, replaces its Account in the same Work and publishes once', { timeout: 300_000 }, async (t) => {
    const { dir, home, repo } = site(
      t,
      [
        { ref: 'claude-code/1', tokenRef: 'TOKEN_ONE' },
        { ref: 'claude-code/2', tokenRef: 'TOKEN_TWO' },
        { ref: 'claude-code/3', tokenRef: 'READER', capabilities: ['review.finding'] },
      ],
      3,
      true,
    )
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_ONE: token-one\n  TOKEN_TWO: token-two\n  READER: token-three\n', {
      mode: 0o600,
    })
    const out = join(dir, 'seen.json')
    const pids = join(dir, 'pids')
    const first = await serve(t, home)
    assert.equal((await call(socketPath(home), 'host.status', {})).slots, 3)
    const receipt = await call(socketPath(home), 'work.submit', {
      repository: repo,
      task: task('Replace the interrupted Worker.', { ...adds, hangTokens: ['token-one'], pids, out }),
    })
    await appears(pids, 120_000)
    assert.equal((await call(socketPath(home), 'work.show', { work: receipt.work })).waiting, 'the Worker claude-code/1 on step implement')

    const interruptedDirectory = JSON.parse(readFileSync(out, 'utf8')).cwd
    first.kill('SIGKILL')
    await exited(first)
    await assert.rejects(
      call(socketPath(home), 'work.show', { work: receipt.work }),
      (error: unknown) => error instanceof ApiError && error.code === 'not_connected',
    )

    // The settings file is on the command line of the CLI, the file `pids` on that of the process it started.
    const attempt = [join(dir, 'attempts'), pids]
    for (const pattern of attempt) assert.notDeepEqual(matching(pattern), [], 'the Attempt outlived the killed Host')
    await serve(t, home)
    const ended = await finished(home, receipt.work)
    assert.equal(ended.status, 'succeeded', ended.reason)
    const view = await publication(home, receipt.work)
    assert.equal(view.id, receipt.work)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.deepEqual(
      view.steps[0]!.attempts.map((attempt) => [attempt.id, attempt.worker, attempt.status]),
      [
        [`${receipt.work}.implement.1`, 'claude-code/1', 'lost'],
        [`${receipt.work}.implement.2`, 'claude-code/2', 'succeeded'],
      ],
    )
    assert.equal(view.steps[0]!.attempts[0]!.reason, 'the Host stopped while the Attempt was running')
    const kept = view.steps[0]!.attempts[0]!.change!
    assert.equal(git(repo, 'show', `${kept.commit}:half.txt`), 'interrupted edit', 'the lost Attempt keeps what its Worker had written')
    assert.equal(kept.parent, receipt.base!.commit)
    assert.deepEqual(
      [existsSync(resolve(interruptedDirectory, '..')), git(repo, 'worktree', 'list').split('\n').length],
      [false, 1],
      'the directory of the lost Attempt and its registration are gone',
    )
    assert.notEqual(JSON.parse(readFileSync(out, 'utf8')).cwd, interruptedDirectory)
    assert.equal(view.candidate!.parent, receipt.base!.commit)
    assert.equal(view.steps[0]!.attempts[1]!.startedFrom, kept.commit)
    assert.deepEqual(
      git(repo, 'diff', '--name-only', view.base!.commit, view.candidate!.commit)
        .split('\n')
        .filter((path) => /^(half\.txt|sum\.mjs)$/.test(path)),
      ['half.txt', 'sum.mjs'],
      'the replacement goes on from the interrupted edit',
    )
    assert.equal(view.check!.subject, view.candidate!.commit)
    assert.deepEqual(
      view.publication!.attempts.map(({ step }) => step),
      ['implement', 'review'],
    )
    assert.equal(view.publication!.attempts[0]!.outcome, 'opened')
    assert.equal(view.publication!.attempts[0]!.commit, view.candidate!.commit)
    assert.equal(github(home).prs.length, 1)
    assert.equal(github(home).prs[0].headRefName, `system/${view.id}`)
    assert.equal(branchOf(repo, view.id), view.candidate!.commit)
    assert.equal(git(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads/system/'), `refs/heads/system/${view.id}`)
    assert.equal(git(repo, 'ls-remote', 'origin', 'refs/heads/system/*'), `${view.candidate!.commit}\trefs/heads/system/${view.id}`)
    for (const pattern of attempt) assert.deepEqual(matching(pattern), [], 'the new Host ended every process of the lost Attempt')
    const next = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum with a test.', adds) })
    assert.equal((await finished(home, next.work)).status, 'succeeded')
  })

  test('a Host killed just before or just after the record of a finished step ends the Work once with one pull request, and only a step without its outcome runs again', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home, repo } = site(
      t,
      [
        { ref: 'claude-code/1', tokenRef: 'WRITER' },
        { ref: 'claude-code/2', tokenRef: 'WRITER_TOO' },
        { ref: 'claude-code/3', tokenRef: 'READER', capabilities: ['review.finding'] },
      ],
      1,
      true,
    )
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  WRITER: stand-in\n  WRITER_TOO: another\n  READER: a-third\n', { mode: 0o600 })
    const ran = join(dir, 'ran')
    // The Host ends itself in the very write that adds the outcome of the finished step to the record of the Work.
    const killedAt = (point: 'before' | 'after') =>
      serve(t, home, ['serve'], undefined, [
        '--import',
        `data:text/javascript,${encodeURIComponent(`import { StatementSync } from 'node:sqlite'
const { run } = StatementSync.prototype
StatementSync.prototype.run = function (...values) {
  const last = String(values[1]).startsWith('{') && JSON.parse(values[1]).events?.at(-1)
  const outcome = last && last.type === 'observed' && last.step === 'implement' && last.status === 'succeeded'
  if (outcome && '${point}' === 'before') process.kill(process.pid, 'SIGKILL')
  const written = run.apply(this, values)
  if (outcome) process.kill(process.pid, 'SIGKILL')
  return written
}`)}`,
      ])
    const first = await killedAt('before')
    const { work } = await call(socketPath(home), 'work.submit', {
      repository: repo,
      task: task('Add sum with a test.', { ...adds, run: ['sh', '-c', `echo ran >> '${ran}'`], ran: join(dir, 'status') }),
    })
    const types = () => storedRecord(home, work).events.map(({ type, step }) => [type, step].filter(Boolean).join(' '))
    await exited(first)
    assert.equal(first.signalCode, 'SIGKILL', first.said())
    const recorded = ['admitted', 'dispatched implement']
    assert.deepEqual(types(), recorded, 'killed before the record')
    // The step has no outcome, so the next Host runs it again, and is killed just after that outcome is recorded.
    const second = await killedAt('after')
    await exited(second)
    assert.equal(second.signalCode, 'SIGKILL', second.said())
    recorded.push('attempt-lost implement', 'dispatched implement', 'observed implement')
    assert.deepEqual(types(), recorded, 'killed after the record')

    await serve(t, home)
    const view = await finished(home, work)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.deepEqual(
      types(),
      [
        ...recorded,
        'dispatched check',
        'verified check',
        'integrated',
        'published implement',
        'dispatched review',
        'observed review',
        'published review',
        'terminal',
      ],
      'a step with its outcome does not run again',
    )
    assert.equal(readFileSync(ran, 'utf8'), 'ran\n'.repeat(2), 'the Worker ran once for each Attempt of the record')
    const [lost, last, ...more] = view.steps[0]!.attempts
    assert.ok(lost!.change && more.length === 0, 'the change of the Worker that had finished is kept')
    assert.equal(git(repo, 'diff', '--name-only', view.base!.commit, lost!.change.commit), 'sum.mjs\nsum.test.mjs')
    assert.equal(last!.startedFrom, lost!.change.commit, 'the second Attempt starts from it')
    assert.deepEqual(
      github(home).prs.map((pr: any) => pr.headRefName),
      [`system/${work}`],
      'one pull request',
    )
    assert.equal(git(repo, 'ls-remote', 'origin', 'refs/heads/system/*'), `${view.candidate!.commit}\trefs/heads/system/${work}`)
  })

  test('a command of an Attempt and of a Check that kills by name reaches no process of another Attempt, of a running Check or of the Host, and the next Host ends what a killed one left of them and removes the scratch directory of the Check', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home, repo } = site(
      t,
      [1, 2].map((n) => ({ ref: `claude-code/${n}`, tokenRef: `TOKEN_${n}` })),
      3,
    )
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_1: stand-in\n  TOKEN_2: another\n', { mode: 0o600 })
    // No other process of the machine has it: the title of the Host, and an argument of the two processes started below.
    const name = `system-named-${process.pid}-${Date.now()}`
    const kill = ['pkill', '-KILL', '-f', name]
    const [checking, attempting, killed, release] = ['checking', 'attempting', 'killed', 'release'].map((file) => join(dir, file)) as [
      string,
      string,
      string,
      string,
    ]
    // Scripts, so that no shell has the name on its own command line.
    // They outlive this test, so what is gone was ended.
    const start = `"${process.execPath}" -e 'setTimeout(() => {}, 600_000)' ${name} > /dev/null 2>&1 &`
    const script = (file: string, text: string) => (writeFileSync(join(dir, file), text), join(dir, file))
    const check = script('check.sh', `${kill.join(' ')}\necho $? > ${checking}\n${start}\nuntil [ -e ${release} ]; do sleep 0.1; done\n`)
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    settings[0].config.workspaces[0].check.run = `sh ${check}`
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
    const hostProcess = await serve(t, home, ['serve'], undefined, [`--title=${name}`])
    t.after(() => {
      for (const pid of matching(name))
        try {
          process.kill(Number(pid), 'SIGKILL')
        } catch {
          /* It has ended. */
        }
    })
    const submit = async (words: string, plan: object) =>
      (await call(socketPath(home), 'work.submit', { repository: repo, task: task(words, { ...adds, ...plan }) })).work
    const written = async (file: string) => {
      const text = () => (existsSync(file) ? readFileSync(file, 'utf8').trim() : '')
      await until(text, `${file} is written`)
      return text()
    }

    const works = [await submit('Be checked.', {})]
    assert.equal(await written(checking), '1', 'the Check finds no process of the name')
    works.push(await submit('Stay at work.', { run: ['sh', script('attempt.sh', start)], ran: attempting, until: release }))
    await written(attempting)
    const before = matching(name)
    assert.ok(before.includes(String(hostProcess.pid)) && before.length === 3, `the Host, the Check and the Attempt each have a process of the name: ${before}`)
    works.push(await submit('Kill by name.', { run: kill, ran: killed, until: release }))
    assert.equal(await written(killed), '1', 'the Attempt finds no process of the name')
    assert.deepEqual(matching(name), before, 'every process of the name still runs')

    // The commands are not released yet, so only a Host can end them.
    hostProcess.kill('SIGKILL')
    await exited(hostProcess)
    const left = matching(name)
    assert.equal(left.length, 2, 'the Check and the Attempt outlived the killed Host')
    const checkouts = () =>
      git(repo, 'worktree', 'list', '--porcelain')
        .split('\n')
        .filter((line) => line.startsWith('worktree ') && line.includes('/system-check-'))
        .map((line) => line.slice('worktree '.length))
    const [checkout] = checkouts()
    assert.ok(checkout && existsSync(checkout), 'the killed Host left the checkout of the Check')
    await serve(t, home)
    await until(() => !matching(name).some((pid) => left.includes(pid)), 'the new Host ended them')
    writeFileSync(release, '')
    for (const work of works) {
      const view = await finished(home, work)
      assert.deepEqual([view.status, view.check?.verdict], ['succeeded', 'pass'], view.reason)
    }
    assert.deepEqual(matching(name), [], 'what a command left running ended with it')
    assert.deepEqual(
      [existsSync(resolve(checkout, '..')), checkouts()],
      [false, []],
      'no scratch directory of the lost Check is left, and no registration of its checkout',
    )
  })

  /** Names another machine on the `checks` row of `home`: another home of this one, reached through a stand-in for `ssh`. */
  function elsewhere(dir: string, home: string, checks: number, faults: object = {}): { home: string; calls: () => { request: string }[] } {
    const other = join(dir, 'elsewhere')
    mkdirSync(other)
    mkdirSync(join(home, 'bin'), { recursive: true })
    symlinkSync(resolve(import.meta.dirname, '../../work/tests/fixtures/ssh.mjs'), join(home, 'bin', 'ssh'))
    writeFileSync(join(home, 'bin', 'host.json'), JSON.stringify({ home: other, faults }))
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    settings.push({
      id: 'checks',
      config: { machines: [{ name: 'other', ssh: 'checks@host', checkout: resolve(import.meta.dirname, '..', '..', '..'), node: process.execPath, checks }] },
    })
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
    const log = join(home, 'bin', 'host.log')
    return {
      home: other,
      calls: () =>
        existsSync(log)
          ? readFileSync(log, 'utf8')
              .split('\n')
              .slice(0, -1)
              .map((line) => JSON.parse(line))
          : [],
    }
  }
  /** Makes `run` the Check of the workspace. */
  function checkWith(home: string, run: string, timeoutSeconds = 120): void {
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    settings[0].config.workspaces[0].check = { name: 'tests', run, timeoutSeconds }
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
  }

  test('a pass on another machine is the Verdict of a Work; a Check that fails or times out there gets its Verdict from a run on the machine of the Host, and the record says why and leads to the end of what the command printed there', {
    timeout: 300_000,
    skip: process.platform !== 'linux' && 'Checks on other machines need Linux',
  }, async (t) => {
    const there = (run: string) => `case $SYSTEM_ATTEMPT in *.*) ;; *) ${run};; esac; echo fine`
    const scripts = {
      passing: 'cat README.md; echo warned >&2',
      failing: 'echo wrong; exit 3',
      late: 'echo begun; sleep 600',
      'failing there': there('seq 9999; echo broken; echo because >&2; exit 128'),
      'late there': there('echo begun; sleep 600'),
    }
    const { dir, home, repo } = site(t)
    checkWith(home, 'sh check.sh', 15)
    const other = elsewhere(dir, home, 5)
    await serve(t, home)
    const ran = (name: string) => join(dir, `ran ${name}`)
    const works = await Promise.all(
      Object.entries(scripts).map(
        async ([name, script]) =>
          [
            name,
            (
              await call(socketPath(home), 'work.submit', {
                repository: repo,
                task: task(`Be ${name}.`, { mode: 'write', files: { 'check.sh': `echo ran >> '${ran(name)}'; ${script}` } }),
              })
            ).work,
          ] as const,
      ),
    )
    const seen = await Promise.all(
      works.map(async ([name, work]) => {
        const view = await finished(home, work)
        assert.ok(view.check, view.reason)
        assert.equal(view.check.subject, view.candidate!.commit)
        const { verdict, exitCode, timedOut, stdout, stderr, machine, returned, returnedStdout, returnedStderr } = view.check
        const text = async (artifact?: string) => (artifact === undefined ? '' : (await call(socketPath(home), 'artifact.read', { artifact })).text)
        const printed = await Promise.all(
          [returnedStdout, returnedStderr].map(async (artifact) => {
            const kept = artifact && (await text(artifact))
            assert.ok((kept ?? '').length <= 16 * 1024, 'the output from there is bounded')
            return kept?.trimEnd().split('\n').at(-1)
          }),
        )
        return {
          verdict: [name, view.status, verdict, exitCode, timedOut, await text(stdout), await text(stderr)],
          place: [name, machine, returned, readFileSync(ran(name), 'utf8').trim().split('\n').length, ...printed],
        }
      }),
    )
    // A failure there is not waited for to be removed.
    const left = () => readdirSync(join(other.home, '.system-checks', 'attempts'))
    await until(
      () => left().length === 0,
      () => `nothing of the Attempts is left there: ${left()}`,
      60_000,
    )
    assert.deepEqual(
      seen.map((one) => one.verdict),
      [
        ['passing', 'succeeded', 'pass', 0, false, 'A repository for the tests.\n', 'warned\n'],
        ['failing', 'failed', 'fail', 3, false, 'wrong\n', ''],
        ['late', 'failed', 'fail', 124, true, 'begun\n', ''],
        ['failing there', 'succeeded', 'pass', 0, false, 'fine\n', ''],
        ['late there', 'succeeded', 'pass', 0, false, 'fine\n', ''],
      ],
    )
    const late = 'other: the command did not pass there: it timed out after 15 s, exit status 124'
    assert.deepEqual(
      seen.map((one) => one.place),
      [
        ['passing', 'other', undefined, 1, undefined, undefined],
        ['failing', undefined, 'other: the command did not pass there: exit status 3', 2, 'wrong', ''],
        ['late', undefined, late, 2, 'begun', ''],
        ['failing there', undefined, 'other: the command did not pass there: exit status 128', 2, 'broken', 'because'],
        ['late there', undefined, late, 2, 'begun', ''],
      ],
    )
  })

  test('Checks that all come back from a lost machine at once run on the machine of the Host within its own limit, and no Work fails', {
    timeout: 300_000,
    skip: process.platform !== 'linux' && 'Checks on other machines need Linux',
  }, async (t) => {
    const { dir, home, repo } = site(t)
    // No answer until three Checks have asked: one place here and three there.
    const other = elsewhere(dir, home, 3, { hello: { gather: 3 } })
    const [running, overlapped] = [join(dir, 'running'), join(dir, 'overlapped')]
    checkWith(home, `mkdir ${running} || touch ${overlapped}; sleep 2; rmdir ${running}`)
    await serve(t, home)
    const works = await Promise.all(
      [1, 2, 3].map(async (n) => (await call(socketPath(home), 'work.submit', { repository: repo, task: task(`Come back ${n}.`, adds) })).work),
    )
    for (const work of works) {
      const view = await finished(home, work)
      assert.deepEqual(
        [view.status, view.check?.verdict, view.check?.machine, view.check?.returned],
        ['succeeded', 'pass', undefined, 'other: it could not be reached'],
        view.reason,
      )
      assert.equal(view.steps[1]!.attempts.length, 1)
    }
    assert.equal(other.calls().filter((call) => call.request === 'gathered').length, 3, 'the three Checks were with the other machine at once')
    assert.ok(!existsSync(overlapped), 'two Checks ran here at once')
  })

  /** Boot this home in every way that does not serve: `check`, and two starts with a row that waits for a service no row provides. */
  async function bootsWithoutServing(home: string): Promise<void> {
    const checked = await host(home, 'check')
    assert.equal(checked.status, 0, checked.stderr)
    const settings = join(home, 'cordis.patch.yml')
    const good = readFileSync(settings, 'utf8')
    writeFileSync(
      settings,
      JSON.stringify([...JSON.parse(good), { insert: [{ id: 'waiting', name: '@deepseek-ai/dsh-attachment-local', inject: ['serviceNobodyProvides'] }] }]),
    )
    for (let start = 1; start <= 2; start++) {
      const { status, stderr } = await host(home, 'serve')
      assert.equal(status, 1, stderr)
      assert.match(stderr, /not ready, so it does not serve: .*"waiting"/)
    }
    writeFileSync(settings, good)
  }

  test('a home has one Host: a second one does not start, and SIGTERM stops the first so that the next can, and carries on a Work whose git the same stop killed; a stop answers a waiting caller and cuts a Check, which runs again at the next start that serves, while a boot that does not serve leaves its record as it is; a stop that cannot finish ends at its limit', {
    timeout: 300_000,
  }, async (t) => {
    // Two Accounts and two Slots, so that one Work's Worker runs while another Work waits for git.
    const { dir, home, repo } = site(
      t,
      [1, 2].map((n) => ({ ref: `claude-code/${n}`, tokenRef: `TOKEN_${n}` })),
      2,
    )
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_1: stand-in\n  TOKEN_2: another\n', { mode: 0o600 })
    // A signal sent in the very write of the line that says it listens stops it in order too.
    for (const signal of ['SIGTERM', 'SIGINT']) {
      const atOnce = `data:text/javascript,const write = process.stdout.write.bind(process.stdout); process.stdout.write = (chunk, ...rest) => { const done = write(chunk, ...rest); if (String(chunk).startsWith('{"listening"')) process.kill(process.pid, '${signal}'); return done }`
      const run = await execute(process.execPath, ['--import', atOnce, launcher, 'serve'], environment(home))
      assert.deepEqual([run.status, run.signal], [0, null], `${signal}: ${run.stderr}`)
    }
    // A server whose close never ends, and the limit of 10 s cut short, both from the signal on.
    const hangs = `process.once('SIGTERM', () => {
  process.getBuiltinModule('node:net').Server.prototype.close = function () { return this }
  const later = globalThis.setTimeout
  globalThis.setTimeout = (run, ms, ...rest) => later(run, ms === 10_000 ? 200 : ms, ...rest)
})`
    const stuck = await serve(t, home, ['serve'], undefined, ['--import', `data:text/javascript,${encodeURIComponent(hangs)}`])
    stuck.kill('SIGTERM')
    assert.equal(
      await Promise.race([exited(stuck), new Promise((done) => setTimeout(done, 120_000, 'the Host did not exit').unref())]),
      1,
      'a stop that cannot finish ends at its limit',
    )

    const [hold, began] = [join(dir, 'hold'), join(dir, 'began')]
    checkWith(home, `if [ -e '${hold}' ]; then : > '${began}'; while [ -e '${hold}' ]; do sleep 0.1; done; fi; node --test`)
    // Once a Worker runs, this `git` waits to be killed at the lookup of a Work's branch. A submission after that is answered one second after the kill.
    const pid = join(dir, 'pid')
    const asked = join(dir, 'asked')
    const [atWork, release] = [join(dir, 'at-work'), join(dir, 'release')]
    const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    mkdirSync(join(home, 'bin'))
    writeFileSync(
      join(home, 'bin', 'git'),
      `#!/bin/sh
case "$*" in
  *' refs/heads/system/'*) if [ -e '${atWork}' ] && [ ! -e '${pid}' ]; then echo $$ > '${pid}.new'; mv '${pid}.new' '${pid}'; while [ -d '${dir}' ]; do sleep 0.05; done; fi;;
  *' --show-toplevel') if [ -e '${pid}' ] && [ ! -e '${asked}' ]; then : > '${asked}'; while kill -0 "$(cat '${pid}')" 2>/dev/null; do sleep 0.05; done; sleep 1; fi;;
esac
exec '${realGit}' "$@"
`,
      { mode: 0o755 },
    )
    const first = await serve(t, home)
    for (const command of ['serve', 'check']) {
      const second = await host(home, command)
      assert.equal(second.status, 3, `host ${command}: ${second.stderr}`)
      assert.match(second.stderr, /a Host is already running on /, 'the second start says why')
    }
    const { work: ended } = await call(socketPath(home), 'work.submit', {
      repository: repo,
      task: task('Add sum at length.', { ...adds, out: atWork, until: release }),
    })
    await appears(atWork)
    const { work } = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum with a test.', adds) })
    await appears(pid)
    // The Host answers this call before it stops its Works, long after the git child of the lane is gone.
    const answered = call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum again.', adds) })
    await appears(asked)
    const worker = matching(`${ended}.implement.1`)
    assert.notDeepEqual(worker, [], 'the Worker runs')
    first.kill('SIGTERM')
    for (const one of worker)
      try {
        process.kill(Number(one), 'SIGTERM')
      } catch {
        /* It ended with another. */
      }
    // The Host still waits for git, so it sees this end before it stops its Works.
    await until(() => matching(`${ended}.implement.1`).length === 0, 'the Worker has ended')
    process.kill(Number(readFileSync(pid, 'utf8')), 'SIGTERM')
    const { work: late } = await answered
    assert.equal(await exited(first), 0, 'a stop while a Work waits for git is in order')
    await assert.rejects(call(socketPath(home), 'host.status', {}), (error: unknown) => error instanceof ApiError && error.code === 'not_connected')
    writeFileSync(release, '')
    const next = await serve(t, home)
    for (const id of [ended, work, late]) {
      const view = await finished(home, id)
      assert.equal(view.status, 'succeeded', view.reason)
    }

    // The next stop meets a waiting caller and a running Check.
    writeFileSync(hold, '')
    const { work: third } = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum once more.', adds) })
    await appears(began)
    const socket = socketConnect(socketPath(home))
    t.after(() => socket.destroy())
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()))
    const answers: { id: number; result: unknown }[] = []
    const lines = createInterface({ input: socket })
    const status = new Promise<void>((resolve) =>
      lines.on('line', (line) => {
        answers.push(JSON.parse(line))
        if (answers.at(-1)!.id === 2) resolve()
      }),
    )
    socket.write(JSON.stringify({ id: 1, method: 'work.wait', params: { work: third } }) + '\n')
    socket.write(JSON.stringify({ id: 2, method: 'host.status', params: {} }) + '\n')
    await status
    assert.deepEqual(
      answers.map((answer) => answer.id),
      [2],
      'the caller waits',
    )
    next.kill('SIGTERM')
    assert.equal(await exited(next), 0, 'a waiting caller and a running Check do not hold the stop')
    await closed
    // The stop answers the waiting caller. One it does not answer holds the stop until its grace for requests in flight is over, and then its connection is closed.
    // That an answered one does not hold it either is proven where the grace is: packages/api/tests/api.test.ts.
    assert.deepEqual(
      answers.slice(1).map(({ id, result }) => ({ id, result })),
      [{ id: 1, result: { id: third, status: 'running' } }],
      'the stop answers the waiting caller',
    )
    const stopped = storedRecord(home, third)
    await bootsWithoutServing(home)
    assert.deepEqual(storedRecord(home, third), stopped, 'a boot that does not serve leaves the record')
    rmSync(hold)
    await serve(t, home)
    const cut = await finished(home, third)
    assert.deepEqual(
      [cut.status, cut.steps.map((step) => step.attempts.map((attempt) => attempt.status))],
      ['succeeded', [['succeeded'], ['cancelled', 'succeeded']]],
      cut.reason,
    )
  })

  test('host scratch serves only the Accounts named, on a home and a repository of its own, admits the Works allowed, leaves nothing behind and names what it cannot remove', {
    timeout: 300_000,
  }, async (t) => {
    const account = (n: number) => ({ ref: `claude-code/${n}`, tokenRef: `TOKEN_${n}` })
    const { dir, home, repo } = site(t, [account(2), account(3)])
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_2: stand-in\n', { mode: 0o600 })
    mkdirSync(join(home, 'accounts', 'claude-code', '2'), { recursive: true })
    writeFileSync(join(home, 'accounts', 'claude-code', '2', 'login'), 'kept')
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    const schedules = [{ name: 'watch', project: 'repo', workflow: 'research', at: '*-*-* *:*:00' }]
    // A row refuses it on macOS. The rest of the test does not need it.
    const sandbox = process.platform !== 'darwin'
    writeFileSync(
      join(home, 'cordis.patch.yml'),
      JSON.stringify(
        [...settings, { id: 'codex', config: { command: fakeCodex, accounts: [{ ref: 'codex/1' }] } }, { id: 'schedule', config: { schedules } }].map((row) =>
          row.id === 'claude-code' ? { ...row, config: { ...row.config, sandbox } } : row,
        ),
      ),
    )
    // A user ID of six digits, the longest the root allows for, that nobody has here: the sandbox names a directory for it.
    let uid: number
    do uid = randomInt(100_000, 1_000_000)
    while (existsSync(`/tmp/claude-${uid}`))
    dirs.push(`/tmp/claude-${uid}`)
    // Not the test's own temporary directory, which can be too long for the sandbox.
    const elsewhere = ['--import', `data:text/javascript,process.env.TMPDIR = '/var/tmp'`]
    const asUser = sandbox ? [...elsewhere, '--import', `data:text/javascript,process.getuid = () => ${uid}`] : elsewhere

    const unknown = await execute(process.execPath, [launcher, 'scratch', '--accounts', 'claude-code/9'], environment(home))
    assert.deepEqual(
      [unknown.status, unknown.stderr],
      [1, 'host scratch: the settings list no Account claude-code/9; they list claude-code/2, claude-code/3, codex/1\n'],
    )

    let line = ''
    const child = await serve(t, home, ['scratch', '--accounts', 'claude-code/2', '--works', '1'], (heard) => (line = heard), asUser)
    const scratch = JSON.parse(line) as { home: string; repository: string; attempts: string }
    const socket = socketPath(scratch.home)
    const { workers } = await call(socket, 'worker.list', {})
    assert.deepEqual(
      workers.map((worker) => worker.ref).filter((ref) => /^(claude-code|codex)/.test(ref)),
      ['claude-code/2'],
    )
    assert.deepEqual((await call(socket, 'host.status', {})).schedules, [])

    const seen = join(dir, 'seen.json')
    const mode = join(dir, 'mode')
    const looks = {
      out: seen,
      run: [process.execPath, '-e', `fs.writeFileSync(${JSON.stringify(mode)}, (fs.statSync('../..').mode & 0o7777).toString(8))`],
      ran: `${mode}.ran`,
    }
    await assert.rejects(
      call(socket, 'work.submit', { repository: repo, task: task('Add sum elsewhere.', adds) }),
      /is not a workspace of this Host/,
      'a refused Work takes no place',
    )
    // Two at once: the second is asked while the first is being admitted.
    const asked = await Promise.allSettled(
      ['Add sum with a test.', 'Add sum in another way.'].map((words) =>
        call(socket, 'work.submit', { repository: scratch.repository, task: task(words, { ...adds, ...looks }) }),
      ),
    )
    const admitted = asked.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []))
    const turnedAway = asked.flatMap((answer) => (answer.status === 'rejected' ? [String(answer.reason)] : []))
    assert.deepEqual([admitted.length, turnedAway.length], [1, 1], `one of two takes the one place: ${JSON.stringify(asked)}`)
    assert.match(turnedAway[0]!, /this scratch Host admits 1 Work/)
    const { work } = admitted[0]!
    const view = await finished(scratch.home, work)
    assert.deepEqual([view.status, view.steps[0]!.attempts[0]!.worker, view.check?.verdict], ['succeeded', 'claude-code/2', 'pass'], view.reason)
    const { cwd, env, settings: given } = JSON.parse(readFileSync(seen, 'utf8'))
    // An Attempt works in <root>/<Attempt>/work.
    const root = dirname(dirname(cwd))
    assert.equal(scratch.attempts, root, 'the line that names the home names the root of the Attempts')
    assert.equal(readFileSync(mode, 'utf8'), '700', 'the root of the Attempts is for this user alone')
    assert.deepEqual(
      [given.sandbox.enabled, env.CLAUDE_CODE_TMPDIR && dirname(env.CLAUDE_CODE_TMPDIR)],
      sandbox ? [true, root] : [false, undefined],
      'the sandbox is as set, its temporary directory in that root',
    )
    await assert.rejects(call(socket, 'work.submit', { repository: scratch.repository, task: task('Add another.', adds) }), /this scratch Host admits 1 Work/)

    child.kill('SIGTERM')
    assert.equal(await exited(child), 0)
    assert.deepEqual([existsSync(dirname(scratch.home)), existsSync(root)], [false, false])

    const second = await serve(t, home, ['scratch', '--accounts', 'codex/1'], (heard) => (line = heard), elsewhere)
    const left = JSON.parse(line) as typeof scratch
    const other = await call(socketPath(left.home), 'worker.list', {})
    assert.deepEqual(
      other.workers.map((worker) => worker.ref).filter((ref) => /^(claude-code|codex)/.test(ref)),
      ['codex/1'],
      "a Runtime with no Account named is off: Claude Code would run on the operator's own login",
    )

    // Each of its two directories holds one that its owner may not write.
    const kept = [dirname(left.home), left.attempts]
    const shut = kept.map((directory) => join(directory, 'shut'))
    for (const directory of shut) {
      mkdirSync(directory)
      writeFileSync(join(directory, 'file'), '')
      chmodSync(directory, 0o500)
    }
    t.after(() => {
      for (const directory of shut) if (existsSync(directory)) chmodSync(directory, 0o700)
      for (const directory of kept) rmSync(directory, { recursive: true, force: true })
    })
    let stderr = ''
    second.stderr!.on('data', (chunk) => (stderr += chunk))
    const closed = once(second, 'close')
    second.kill('SIGTERM')
    assert.deepEqual([(await closed)[0], kept.map(existsSync)], [0, [true, true]], stderr)
    const named = stderr.split('\n').filter((each) => each.startsWith('host scratch: removing '))
    assert.deepEqual(
      named.map((each) => each.slice('host scratch: removing '.length).split(': ')[0]),
      kept,
      `each that stays is named: ${stderr}`,
    )
    // On macOS Node says what stands in the way of the directory, not why that stays.
    const why = process.platform === 'darwin' ? /ENOTEMPTY/ : /EACCES|permission denied/i
    assert.ok(
      named.every((each) => why.test(each)),
      stderr,
    )

    assert.equal(readFileSync(join(home, 'accounts', 'claude-code', '2', 'login'), 'utf8'), 'kept', 'the logins are used in place')
    assert.deepEqual(
      [existsSync(join(home, 'state.sqlite')), git(repo, 'branch', '--list', 'system/*')],
      [false, ''],
      'the installed home and its workspace are untouched',
    )
  })

  test('a scratch Host adds the installed home to what its Workers may not read, for Codex with its sandbox on, and a request sent again takes no place of the Works it admits', async (t) => {
    const known = new Set<string>()
    const answer = async ({ key }: { key: string }) => ({ work: key, duplicate: known.size === known.add(key).size })
    const limited = limitWorks({ 'work.submit': answer } as never, 2)
    const submit = async (key: string) => limited['work.submit']({ key } as never)
    for (const key of ['a', 'a', 'b']) assert.equal((await submit(key)).work, key)
    await assert.rejects(submit('c'), /this scratch Host admits 2 Works/)
    const { home } = site(t)
    const denyRead = ['/srv/private']
    const given = async (codex: object) => {
      const rows = [
        { id: 'claude-code', config: { denyRead, accounts: [{ ref: 'claude-code/2', tokenRef: 'TOKEN_2' }] } },
        { id: 'codex', config: { denyRead, ...codex, accounts: [{ ref: 'codex/1' }] } },
      ]
      writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(rows))
      const { patches, remove } = await prepareScratch(home, resolve(import.meta.dirname, '..', 'cordis.yml'), ['claude-code/2', 'codex/1'])
      remove()
      return rows.map(({ id }) => (patches.findLast((patch) => patch.id === id)!.config as { denyRead: string[] }).denyRead)
    }
    const hidden = [...denyRead, home]
    assert.deepEqual(await given({ sandbox: true, allowLocalSockets: true }), [hidden, hidden], 'both rows sandboxed')
    assert.deepEqual(await given({ sandbox: true }), [hidden, hidden], 'the sandboxed row that macOS takes')
    assert.deepEqual(await given({ allowLocalSockets: true }), [hidden, denyRead], 'the sandbox is off')
    // The page of the installed Host has its port.
    const scratched = await prepareScratch(home, resolve(import.meta.dirname, '..', 'cordis.yml'), ['claude-code/2'])
    scratched.remove()
    assert.deepEqual(
      ['ui', 'mcp'].map((id) => scratched.patches.findLast((patch) => patch.id === id)?.disabled),
      [true, true],
      'what the installed Host runs beside it, a scratch Host does not',
    )
  })

  /** That a prompt holds each sentence that sets the form of the opening, which both kinds of research ask for. */
  function asksForm(prompt: string) {
    const words = prompt.replace(/\s+/g, ' ')
    for (const sentence of [
      "The report's first line, with an empty line after it, is `Decision: change needed`, `Decision: no change needed` or `Decision: cannot tell`: whether what `decides` names has to change, or that what was found does not tell.",
      'All three are equally good answers.',
      'support for that decision, in at most three sentences.',
      'Then one line of its own, however long, with an empty line after it, counts the points that `evidence` asks for: `Evidence: <n> of <m> found`.',
      'Where some were not found, the same line goes on with `; missing: ` and names each of them, with `;` between two.',
      'Write both lines without emphasis, backticks or a full stop at the end.',
    ])
      assert.ok(words.includes(sentence), sentence)
  }

  test('brainstorm and research Works store their final texts and supply the earlier texts', { timeout: 300_000 }, async (t) => {
    const { home, dir } = site(t, [
      {
        ref: 'claude-code/1',
        tokenRef: 'TOKEN',
        capabilities: ['brainstorm.idea', 'brainstorm.synthesis', 'research.investigate', 'research.synthesis'],
      },
    ])
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
    // A second Account, so the research pool has the two it needs without a number.
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    writeFileSync(
      join(home, 'cordis.patch.yml'),
      JSON.stringify([
        ...settings,
        { id: 'codex', config: { command: fakeCodex, root: join(dir, 'attempts'), accounts: [{ ref: 'codex/1', capabilities: ['research.investigate'] }] } },
        // A capability is a free text: one that no Workflow asks for keeps neither the Account nor the Host from starting.
        { id: 'muse-website', config: { accounts: [{ ref: 'muse-website/1', cookiesRef: 'MUSE', capabilities: ['investigate.report', 'findings.sort'] }] } },
        { id: 'research', config: { delete: true, keepDays: { logs: 0 } } },
      ]),
    )
    mkdirSync(join(home, 'accounts', 'codex', '1'), { recursive: true })
    writeFileSync(join(home, 'accounts', 'codex', '1', 'auth.json'), '{}')
    await serve(t, home)
    const { workers } = await call(socketPath(home), 'worker.list', {})
    assert.deepEqual(workers.find(({ ref }) => ref === 'muse-website/1')?.capabilities, ['investigate.report', 'findings.sort', 'tier.standard'])
    const client = await connect(t, home)
    const texts = { 'idea-a': 'First proposal.', 'idea-b': 'Second proposal.', synthesis: '# Choose the first\nStart small.' }
    const saw = join(dir, 'step-saw.json')
    const measure = async (since = '2000-01-01T00:00:00Z', until = '2100-01-01T00:00:00Z') => {
      const run = await execute(
        process.execPath,
        [resolve('packages/schedule/bin/measure.ts')],
        { ...environment(home), SYSTEM_SINCE: since, SYSTEM_UNTIL: until },
        120_000,
      )
      assert.equal(run.status, 0, run.stderr)
      return JSON.parse(run.stdout.trim().split('\n').at(-1)!)
    }
    const empty = await measure()
    for (const id of ['unanswered', 'first-failure', 'duration-p95']) assert.ok(empty[id]?.unknown, id)
    const submitted = await client.call('work_submit', {
      key: numbered('schedule/case/0'),
      workflow: 'brainstorm',
      task: {
        title: 'Choose a course.',
        goal: `Choose a course.\nFAKE ${JSON.stringify({ mode: 'text', texts, out: saw })}`,
        context: 'Evaluate costs.',
        constraints: ['Choose one.'],
      },
    })
    assert.equal(submitted.isError, undefined, JSON.stringify(submitted.content))
    const view = await finished(home, submitted.structuredContent.work)
    assert.equal(view.status, 'succeeded', view.reason)
    for (const [key, mode] of [
      ['schedule/case/1', 'exit3'],
      ['schedule/case/1/retry', 'text'],
      ['schedule/case/2', 'exit3'],
      ['schedule/case/2/retry', 'exit3'],
      ['schedule/case/3', 'exit3'], // no retry is recorded: the Question stays pending
    ]) {
      const receipt = await call(socketPath(home), 'work.submit', {
        key: numbered(key!),
        workflow: 'brainstorm',
        task: { title: key, goal: `FAKE ${JSON.stringify({ mode, texts })}` },
      })
      const ended = await finished(home, receipt.work)
      assert.equal(ended.status, mode === 'text' ? 'succeeded' : 'failed', ended.reason)
    }
    const otherSchedule = await call(socketPath(home), 'work.submit', {
      key: numbered('schedule/daily-watch/0'),
      workflow: 'brainstorm',
      task: { title: 'Another Schedule', goal: `FAKE ${JSON.stringify({ mode: 'text', texts })}` },
    })
    await finished(home, otherSchedule.work)
    const measured = await measure()
    for (const id of ['unanswered', 'first-failure']) {
      assert.equal(measured[id].value, id === 'unanswered' ? 25 : 50, 'percentages use ended Questions summed across Schedules')
      assert.match(measured[id].source, /work.report/)
      assert.match(measured[id].source, /4 Questions ended and 1 still pending in the window; 1 failed first Works still pending/)
      assert.match(measured[id].source, /by Schedule: case [12] of 3 ended; failed Works of the Schedules by class: other 4; other at idea-a 4$/)
    }
    const cohort = await call(socketPath(home), 'work.report', {})
    assert.equal(measured['duration-p95'].value, cohort.scheduleDuration.p95Ms! / 60_000, 'duration is measured in minutes')
    assert.match(measured['duration-p95'].source, /7 ended Works; 0 Schedule Works still running/)
    assert.match(measured['duration-p95'].source, /work.report/)
    assert.match(measured.unreported.unknown, /case.*no state file/)
    if (lstatSync(join(home, 'state.sqlite')).birthtimeMs === 0) assert.match(measured.growth.unknown, /records no time of creation/, 'as on a tmpfs')
    else assert.ok(measured.growth.value > 0 && measured.growth.source)
    rmSync(join(home, 'schedules'), { recursive: true, force: true })
    writeFileSync(join(home, 'schedules'), '')
    const { dueTimes, ...figures } = await call(socketPath(home), 'work.report', {})
    const { dueTimes: _, ...before } = cohort
    assert.deepEqual(figures, before, 'state files that cannot be listed leave the other figures')
    assert.match(dueTimes![0]!.unknown!, /ENOTDIR.*schedules/)
    const unreadable = await measure()
    for (const id of ['unanswered', 'first-failure', 'duration-p95']) assert.deepEqual(unreadable[id], measured[id])
    assert.match(unreadable.unreported.unknown, /ENOTDIR.*schedules/)
    rmSync(join(home, 'schedules'))
    const outside = await measure('1900-01-01T00:00:00Z', '1901-01-01T00:00:00Z')
    assert.ok(outside.unanswered.unknown && outside['duration-p95'].unknown)
    await assert.rejects(call(socketPath(home), 'work.publish', { work: view.id }), /candidate.*passed/)
    assert.deepEqual([view.candidate, view.check, view.integration], [undefined, undefined, { state: 'none' }])
    assert.ok(view.result)
    assert.equal((await client.call('artifact_read', { artifact: view.result })).structuredContent.text, texts.synthesis)
    const prompt = (await call(socketPath(home), 'artifact.read', { artifact: view.steps[0]!.attempts[0]!.prompt! })).text
    assert.ok(prompt.includes('title:\nChoose a course.') && prompt.includes('goal:\nChoose a course.'))
    assert.ok(prompt.includes('context:\nEvaluate costs.') && prompt.includes('constraints:\n- Choose one.'))
    for (const absent of ['acceptance:', 'Include criteria:', ...SKILLS]) assert.ok(!prompt.includes(absent), absent)
    assert.equal(
      times(prompt.slice(0, prompt.indexOf('title:\nChoose a course.')), COMMON),
      1,
      'a step without a repository has the common instructions before its Task',
    )
    const synthesis = view.steps.find((step) => step.id === 'synthesis')!
    const told = (await call(socketPath(home), 'artifact.read', { artifact: synthesis.attempts[0]!.prompt! })).text
    assert.match(told, /Text of step idea-a:\nFirst proposal\./)
    assert.match(told, /Text of step idea-b:\nSecond proposal\./)
    const inside = JSON.parse(readFileSync(saw, 'utf8'))
    assert.deepEqual([inside.entries, inside.git], [[], false], 'a step that reads no repository works in an empty directory')
    let fetched = 0
    const page = createServer((_req, res) => {
      fetched++
      res.setHeader('content-type', 'text/plain')
      res.end('Local supporting words.')
    })
    await new Promise<void>((done) => page.listen(0, '127.0.0.1', done))
    t.after(() => {
      page.closeAllConnections()
      page.close()
    })
    const address = `http://127.0.0.1:${(page.address() as AddressInfo).port}/page`
    const quotation = `> Local supporting words.\nSource: ${address}`
    const reports = {
      'reports-1.report': `First report with sources.\n${quotation}`,
      'reports-2.report': `Second report with sources.\n${quotation}`,
      synthesis: `Combined report.\n${quotation}`,
    }
    const question = { title: 'Answer a question.', goal: `What is known?\nFAKE ${JSON.stringify({ mode: 'text', texts: reports })}` }
    // A name that is no Workflow is refused with the list of those that are, by the server of the client and by the Host.
    const names = Object.keys(workflows)
    for (const unknown of [
      { workflow: 'diff-review', task: { title: 'Read the diff', reviews: view.id } },
      { workflow: 'attest', task: { title: 'Check a report', report: 'Prices fell.' } },
      { workflow: 'engineering', task: { title: 'Judge', case: 'small', since: '2026-01-01T00:00:00Z', until: '2026-01-02T00:00:00Z' } },
      { workflow: 'sort', task: { title: 'Sort', goal: 'One finding a line.', known: 'None.', results: 'Export CSV.' } },
    ]) {
      const said = await client.call('work_submit', unknown)
      assert.equal(said.isError, true, unknown.workflow)
      const byHost = await call(socketPath(home), 'work.submit', unknown as never).then(
        () => 'admitted',
        (error: Error) => error.message,
      )
      for (const text of [JSON.stringify(said.content), byHost]) {
        const listed = /expected one of ([a-z"|\\-]+)/.exec(text)?.[1]?.match(/[a-z-]+/g) ?? []
        assert.deepEqual(listed.sort(), names.sort(), text)
        assert.equal(
          listed.some((name) => name === unknown.workflow),
          false,
          text,
        )
      }
    }
    const refused = await client.call('work_submit', { workflow: 'research', project: 'repo', task: question })
    assert.equal(refused.isError, true)
    assert.match(JSON.stringify(refused.content), /decides: missing; evidence: missing/)
    assert.match(
      JSON.stringify(refused.content),
      /decides: missing; evidence: missing\. Declared fields:[^]*decides \(text, required\), evidence \(text, required\)/,
    )
    const asked = { ...question, decides: 'Whether to adopt the first course.', evidence: 'A quoted page that states the cost.' }
    // A Project that has only its directory, added while this Host serves.
    const added = await client.call('project_add', { project: 'garden', description: 'Plants' })
    assert.equal(added.isError, undefined, JSON.stringify(added.content))
    const research = await client.call('work_submit', { workflow: 'research', project: 'garden', topic: 'soil', task: asked })
    assert.equal(research.isError, undefined, JSON.stringify(research.content))
    const steps = ['reports-1.report', 'reports-1.citations', 'reports-2.report', 'reports-2.citations', 'synthesis', 'quotations', 'citations']
    {
      const done = await finished(home, research.structuredContent.work)
      assert.equal(done.status, 'succeeded', done.reason)
      assert.deepEqual(
        done.steps.map((step) => step.id),
        steps,
      )
      assert.deepEqual(
        done.steps.map((step) => step.attempts.map((attempt) => attempt.status)),
        steps.map(() => ['succeeded']),
      )
      assert.deepEqual(
        [done.repository, done.project, done.memory, done.candidate, done.check, done.integration],
        [undefined, 'garden', undefined, undefined, undefined, { state: 'none' }],
      )
      const finalText = (await client.call('artifact_read', { artifact: done.result! })).structuredContent.text
      assert.ok(finalText.startsWith('Left out: a statement, as it rests on a quotation no citation check found.\n\n---\n'), finalText)
      assert.match(finalText, /Citation check \(citations, version 6\).*: no verdict\n0 quotations: 0 found, 0 not found, 0 not opened, 0 without a source\./)
      assert.match(finalText, /words are on the page, not that the report's claim follows from them\.$/)
      assert.equal(done.steps.at(-1)!.attempts[0]!.worker, 'citations/note')
      const prompt = (await call(socketPath(home), 'artifact.read', { artifact: done.steps.find((step) => step.id === 'synthesis')!.attempts[0]!.prompt! }))
        .text
      const [first, second] = ['reports-1.report', 'reports-2.report'].map((id) => done.steps.find((step) => step.id === id)!.attempts[0]!.worker!)
      assert.deepEqual([first, second].sort(), ['claude-code/1', 'codex/1'])
      assert.ok(
        prompt.includes(`Text of step ${first}.citations:\nFirst report with sources.`) &&
          prompt.includes(`Text of step ${second}.citations:\nSecond report with sources.`),
        prompt,
      )
      assert.ok(prompt.includes(`Citation check (citations, version 6) of step ${first}.report,`), 'the labels of a report name who wrote it')
      assert.equal(prompt.match(/Citation check \(citations, version 6\)/g)?.length, 2)
      assert.equal(prompt.split(`- not opened: ${address} (not public)`).length, 3, 'each report was checked')
      const lane = (
        await call(socketPath(home), 'artifact.read', { artifact: done.steps.find((step) => step.id === 'reports-2.report')!.attempts[0]!.prompt! })
      ).text
      for (const text of [prompt, lane]) {
        assert.ok(text.includes('decides:\nWhether to adopt the first course.') && text.includes('evidence:\nA quoted page that states the cost.'))
      }
      asksForm(prompt)
      assert.match(prompt, /a last section headed `Findings`/)
      const shown = JSON.parse((await system(home, 'research', 'show', '--work', done.id)).stdout)
      assert.deepEqual([shown.title, shown.question.decides, shown.answeredBy, shown.result], [asked.title, asked.decides, [first, second], done.result])
      const { results } = JSON.parse((await system(home, 'research', 'list', '--topic', 'soil', '--text', 'left out')).stdout)
      assert.deepEqual(
        results.map(({ work, project, topic }: Record<string, string>) => [work, project, topic]),
        [[done.id, 'garden', 'soil']],
      )
      const [garden] = (await client.call('project_list', { project: 'garden' })).structuredContent.projects
      assert.deepEqual(
        garden.topics.items.map(({ topic, results }: { topic: string; results: number }) => [topic, results]),
        [['soil', 1]],
      )
      assert.deepEqual((await client.call('research_list', { text: 'left out' })).structuredContent, { results })
      // Its mark is written by one client and read by another.
      assert.deepEqual((await client.call('research_change', { works: [done.id], handled: 'findings' })).structuredContent, { changed: [done.id] })
      assert.equal(JSON.parse((await system(home, 'research', 'show', '--work', done.id)).stdout).handled.to, 'findings')
      // Marked and cleaned: only the raw logs go, for good, and a backup taken afterwards is whole.
      assert.deepEqual(JSON.parse((await system(home, 'research', 'change', '--works', done.id, '--handled', 'repository')).stdout), { changed: [done.id] })
      assert.equal(JSON.parse((await system(home, 'research', 'list', '--handled', 'yes')).stdout).results[0].handled.to, 'repository')
      const logs = done.steps.flatMap(({ attempts }) => attempts).flatMap(({ log }) => log ?? [])
      const cleanable = (await client.call('research_cleanable', {})).structuredContent
      assert.deepEqual([cleanable.removed, cleanable.rules.length], [false, 1])
      assert.deepEqual((await client.call('research_clean', {})).structuredContent, cleanable, 'without delete it only says')
      assert.ok((await call(socketPath(home), 'artifact.read', { artifact: logs[0]! })).text)
      const lock = await acquireLock(home, 'Host backup')
      assert.match((await system(home, 'research', 'clean', '--delete', 'true')).stderr, /a backup or another cleaning of this Host is running/)
      await lock.release()
      assert.deepEqual(JSON.parse((await system(home, 'research', 'clean', '--delete', 'true')).stdout), { ...cleanable, removed: true })
      for (const artifact of logs)
        await assert.rejects(call(socketPath(home), 'artifact.read', { artifact }), /was removed at .*: log of any other Attempt, kept 0 days/)
      assert.equal((await call(socketPath(home), 'artifact.read', { artifact: done.result! })).text, finalText)
      assert.equal(JSON.parse((await system(home, 'research', 'show', '--work', done.id)).stdout).conclusion, shown.conclusion)
      const copy = await host(home, 'backup')
      assert.equal(copy.status, 0, copy.stderr)
    }
    // One report, asked for by the tool and by the command line: the same request, so the same Work.
    const single = { ...asked, title: 'Answer from one report.' }
    const alone = await client.call('work_submit', { workflow: 'research', project: 'repo', task: single, reports: 1 })
    assert.equal(alone.isError, undefined, JSON.stringify(alone.content))
    const file = join(dir, 'question.json')
    writeFileSync(file, JSON.stringify(single))
    const typed = (reports: string) => system(home, 'work', 'submit', '--workflow', 'research', '--project', 'repo', '--task', file, '--reports', reports)
    const again = await typed('1')
    assert.equal(again.status, 0, again.stderr)
    assert.equal(JSON.parse(again.stdout).work, alone.structuredContent.work)
    const answered = await finished(home, alone.structuredContent.work)
    assert.deepEqual([answered.status, answered.reason], ['succeeded', undefined])
    assert.deepEqual(
      answered.steps.map((step) => [step.id, step.state]),
      ['reports-1.report', 'reports-1.citations', 'synthesis', 'quotations', 'citations'].map((id) => [id, 'succeeded']),
    )
    const brief = (await call(socketPath(home), 'artifact.read', { artifact: answered.steps[2]!.attempts[0]!.prompt! })).text.replace(/\s+/g, ' ')
    assert.ok(
      brief.includes('With two reports or more, say where they differ and what only one of them found; with one, do not say that reports agree or differ.'),
      brief,
    )
    const none = await client.call('work_submit', { workflow: 'research', project: 'repo', task: single, reports: 0 })
    assert.equal(none.isError, true)
    for (const said of [JSON.stringify(none.content), (await typed('0')).stderr]) assert.match(said, />=1 → at reports/)
    assert.equal(fetched, 0, 'a real Host never connects to the local page')
  })

  test('an operations command that a kill or a stop of the Host cut off runs again, `faults` only where its case says so, and the checkouts of a killed Host are removed; operations judges by the limits of a case at the pinned commit, whatever its report claims; investigate reads the pinned repository and Project Memory, returns text and keeps no change', {
    timeout: 300_000,
  }, async (t) => {
    // As around an update to or from the release that calls this Workflow `engineering`: the Account names the step of both.
    const capabilities = ['engineering.report', 'operations.report', 'investigate.report']
    const { dir, home, repo } = site(t, [{ ref: 'claude-code/1', tokenRef: 'TOKEN', capabilities }], 2, true)
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
    mkdirSync(join(repo, 'cases'))
    const steps = ['faults', 'measure'] as const
    const judge = (id: string) => ({
      title: 'Judge the Host',
      case: id,
      since: '2026-01-01T00:00:00Z',
      until: '2026-01-02T00:00:00Z',
      context: `FAKE ${JSON.stringify({ mode: 'text', text: 'Explained.' })}`,
    })
    const file = (step: string) => join(dir, `${step}.cwd`)
    // Each hangs in its command the first time only.
    for (const [id, step] of [...steps.map((step) => [step, step]), ['stopped', 'measure'], ['stopped-faults', 'faults']] as const)
      writeFileSync(
        join(repo, 'cases', `${id}.yml`),
        JSON.stringify({
          id,
          system: 'The Host of this test',
          limits: [{ id: 'start', statement: 'it starts', unit: 's', max: 10 }],
          measure: 'echo {}',
          faults: 'echo {}',
          [step!]: `echo run >> ${file(id!)}.runs; if [ ! -e ${file(id!)} ]; then pwd > ${file(id!)}.part; mv ${file(id!)}.part ${file(id!)}; sleep 100; fi; echo {}`,
        }),
      )
    const limit = (id: string) => ({ id, statement: `the ${id} time is short`, unit: 's', max: 10 })
    writeFileSync(
      join(repo, 'cases', 'small.yml'),
      JSON.stringify({
        id: 'small',
        system: 'The Host of this test',
        limits: ['start', 'stop', 'recover'].map(limit),
        measure: 'node measure.mjs',
        faults: 'node faults.mjs',
      }),
    )
    // Each command says in its results what it saw of the serving Host and of the window.
    writeFileSync(
      join(repo, 'measure.mjs'),
      "const { SYSTEM_HOME, SYSTEM_SINCE, SYSTEM_UNTIL } = process.env\nconsole.log('reading')\nconsole.log(JSON.stringify({ start: { value: 3, source: `${SYSTEM_HOME} ${SYSTEM_SINCE} ${SYSTEM_UNTIL}` } }))\n",
    )
    writeFileSync(
      join(repo, 'faults.mjs'),
      "import { homedir } from 'node:os'\nconsole.error(JSON.stringify(process.env))\nconsole.log(JSON.stringify({ stop: { value: 11, source: homedir() }, recover: { unknown: 'the fault did not occur' } }))\n",
    )
    writeFileSync(join(repo, 'answer.txt'), 'Evidence only at the pinned commit.\n')
    git(repo, 'add', '--all')
    git(repo, 'commit', '--quiet', '-m', 'five cases and evidence')
    const pinned = git(repo, 'rev-parse', 'HEAD')
    git(repo, 'rm', '--quiet', '-r', 'cases', 'answer.txt')
    git(repo, 'commit', '--quiet', '-m', 'remove them')
    mkdirSync(join(home, 'projects', 'repo'), { recursive: true })
    writeFileSync(join(home, 'projects', 'repo', 'memory.md'), 'The Project Memory for this question.')
    const first = await serve(t, home)
    const works: string[] = []
    // Each step has one Worker, so the Work that hangs in `faults` passes `measure` first.
    const hanging = async (id: string) => {
      const { work } = await call(socketPath(home), 'work.submit', { workflow: 'operations', repository: repo, ref: pinned, task: judge(id) })
      await appears(file(id))
      return work
    }
    for (const step of steps) works.push(await hanging(step))
    const scratches = steps.map((step) => resolve(readFileSync(file(step), 'utf8').trim(), '..'))
    dirs.push(...scratches)
    first.kill('SIGKILL')
    await exited(first)
    assert.deepEqual(scratches.map(existsSync), [true, true], 'the killed Host left them')
    const second = await serve(t, home)
    const ended = async (work: string) => {
      const { status, reason, steps } = await finished(home, work)
      return { status, reason, attempts: steps.map((step) => step.attempts.map((attempt) => attempt.status)) }
    }
    const whole = [['succeeded'], ['succeeded'], ['succeeded']]
    const faulted = await ended(works[0]!)
    assert.deepEqual([faulted.status, faulted.attempts], ['failed', [['succeeded'], ['lost', 'failed'], [], []]], 'a kill in `faults`: not run again')
    assert.match(
      faulted.reason!,
      /^step faults failed: cases\/faults\.yml: faults is not run again: a stop of the Host cut this step off/,
      'the reason names the case',
    )
    assert.deepEqual(
      await ended(works[1]!),
      { status: 'succeeded', reason: undefined, attempts: [['lost', 'succeeded'], ...whole] },
      'a kill in `measure`: run again',
    )
    assert.deepEqual(scratches.map(existsSync), [false, false], 'no scratch directory is left')
    const registered = git(repo, 'worktree', 'list')
    assert.equal(registered.split('\n').length, 1, `no worktree is left:\n${registered}\nthe second Host wrote to stderr:\n${second.said()}`)

    // While that Host serves: a case with what its commands saw, and a question about the repository.
    const claim = 'Every limit is met and the case holds.'
    const judging = await call(socketPath(home), 'work.submit', {
      workflow: 'operations',
      repository: repo,
      ref: pinned,
      task: {
        ...judge('small'),
        context: `FAKE ${JSON.stringify({ mode: 'text', text: claim })}`,
      },
    })
    const judged = await finished(home, judging.work)
    assert.equal(judged.status, 'succeeded', judged.reason)
    assert.deepEqual(
      judged.steps.map((step) => [step.id, step.attempts.map((attempt) => attempt.worker)]),
      [
        ['measure', ['operations/measure']],
        ['faults', ['operations/faults']],
        ['report', ['claude-code/1']],
        ['verdict', ['operations/verdict']],
      ],
      'the steps and their Workers',
    )
    const read = async (artifact: string) => (await call(socketPath(home), 'artifact.read', { artifact })).text
    const [measured, injected] = await Promise.all(judged.steps.slice(0, 2).map((step) => read(step.attempts[0]!.output!)))
    const prompt = await read(judged.steps[2]!.attempts[0]!.prompt!)
    assert.ok(prompt.includes(`Text of step measure:\n${measured}`) && prompt.includes(`Text of step faults:\n${injected}`), 'the report reads both outputs')

    // The command that measures knows the home of the serving Host; the one that injects faults has no path to it.
    const environment = JSON.parse(JSON.parse(injected!).stderr)
    assert.deepEqual(
      Object.entries(environment).filter(([key, value]) => ['SYSTEM_HOME', 'DSH_HOME'].includes(key) || String(value).includes(home)),
      [],
      'the faults command has no path to the serving Host',
    )
    assert.deepEqual([environment.SYSTEM_SINCE, environment.SYSTEM_UNTIL], ['2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'], 'the window')
    assert.notEqual(environment.HOME, process.env.HOME, 'a Host started without a home named would use the one under HOME')

    assert.equal(
      await read(judged.result!),
      `Verdict of case small at commit ${pinned}, from 2026-01-01T00:00:00Z to 2026-01-02T00:00:00Z.
System: The Host of this test

The case does not hold: 1 met, 1 broken, 1 not measured.

| Limit | Value | Source | Result |
| --- | --- | --- | --- |
| start: the start time is short (max 10 s) | 3 s | measure: ${home} 2026-01-01T00:00:00Z 2026-01-02T00:00:00Z | met |
| stop: the stop time is short (max 10 s) | 11 s | faults: ${environment.HOME} | broken |
| recover: the recover time is short (max 10 s) | measure: gave nothing for it; faults: the fault did not occur | — | not measured |

A program made this table from the outputs of the steps measure and faults; the report below does not change it.

---
A Worker wrote the report below.

${claim}`,
    )

    const out = join(dir, 'seen.json')
    const receipt = await call(socketPath(home), 'work.submit', {
      workflow: 'investigate',
      repository: repo,
      ref: pinned,
      task: {
        title: 'Read the repository',
        goal: `Find evidence.\nFAKE ${JSON.stringify({ mode: 'text', read: 'answer.txt', out })}`,
        decides: 'Choose a course',
        evidence: 'The pinned file',
      },
    })
    const done = await finished(home, receipt.work)
    assert.equal(done.status, 'succeeded', done.reason)
    assert.deepEqual(
      done.steps.map((step) => [step.id, step.attempts[0]!.worker]),
      [['report', 'claude-code/1']],
      'one step, one Worker',
    )
    assert.equal((await call(socketPath(home), 'artifact.read', { artifact: done.result! })).text, 'Evidence only at the pinned commit.\n')
    const seen = JSON.parse(readFileSync(out, 'utf8'))
    assert.equal(seen.git, true, 'it works in a checkout')
    assert.match(seen.prompt, /The Project Memory for this question/, 'the prompt has the Memory')
    asksForm(seen.prompt)
    assert.ok(seen.prompt.includes(`git checkout of commit ${pinned}`), 'the prompt names the pinned commit')
    assert.deepEqual(
      [times(seen.prompt.slice(0, seen.prompt.indexOf('Find evidence.')), COMMON), ...SKILLS.map((skill) => times(seen.prompt, skill))],
      [1, 0, 0],
      'the common instructions before the Task, and no skill',
    )
    assert.deepEqual([receipt.base, done.project], [undefined, 'repo'], 'the receipt names no base, the Work its Project')
    for (const field of ['repository', 'base', 'check', 'candidate', 'publication']) assert.equal(field in done, false, field)
    assert.deepEqual(done.integration, { state: 'none' }, 'nothing to integrate')
    assert.equal(branchOf(repo, done.id), '', 'no branch')
    assert.equal(existsSync(join(repo, 'discard.txt')), false, 'what the Worker wrote is not in the repository')
    assert.equal(git(repo, 'status', '--porcelain'), '', 'the checkout is as it was')
    assert.deepEqual(readState(join(home, 'github.json')).calls, [], 'nothing was asked of the git host')

    const stoppedFaults = await hanging('stopped-faults')
    const stopped = await hanging('stopped')
    second.kill('SIGTERM')
    assert.equal(await exited(second), 0, 'the Host stops in order')
    await serve(t, home)
    const shown = await system(home, 'work', 'show', '--work', done.id)
    assert.equal(shown.status, 0, shown.stderr)
    assert.equal(JSON.parse(shown.stdout).source.commit, pinned, 'the next Host still says which commit was read')
    assert.deepEqual(
      await ended(stopped),
      { status: 'succeeded', reason: undefined, attempts: [['cancelled', 'succeeded'], ...whole] },
      'a stop in `measure`: run again',
    )
    const refused = await ended(stoppedFaults)
    assert.deepEqual([refused.status, refused.attempts], ['failed', [['succeeded'], ['cancelled', 'failed'], [], []]], 'a stop in `faults`: not run again')
    assert.match(
      refused.reason!,
      /^step faults failed: cases\/stopped-faults\.yml: faults is not run again: a stop of the Host cut this step off/,
      'the reason names the stopped case',
    )
    assert.equal(readFileSync(`${file('stopped-faults')}.runs`, 'utf8'), 'run\n', 'the command ran once')
  })

  test('a candidate that fails the Check is not integrated: the Work fails and no branch is made; an invalid criterion report or an unmet criterion fails it without a candidate, and files that could not be captured stay', {
    timeout: 300_000,
  }, async (t) => {
    const { home, repo } = site(t)
    await serve(t, home)
    const wrong = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum with a test.', subtracts) })
    const checked = await finished(home, wrong.work)
    assert.equal(checked.status, 'failed', 'a failed Check fails the Work')
    assert.ok(checked.candidate, 'the failed Check had a candidate')
    assert.deepEqual(
      [checked.check?.verdict, checked.check?.subject, checked.check?.exitCode],
      ['fail', checked.candidate.commit, 1],
      'the Verdict is of the candidate',
    )
    assert.deepEqual(checked.integration, { state: 'blocked' }, 'a failed Check blocks the integration')
    assert.equal(branchOf(repo, checked.id), '', 'no branch for a candidate that failed its Check')
    assert.match(
      checked.reason ?? '',
      /the Check "tests" failed on [0-9a-f]{12} \(exit status 1\); integration is blocked/,
      'the reason names the failed Check',
    )
    assert.match((await call(socketPath(home), 'artifact.read', { artifact: checked.check!.stdout! })).text, /fail 1/, 'the output of the failed Check is kept')
    for (const [report, expected, mode = 'write'] of [
      [[{ id: 'unknown', status: 'met', evidence: 'test.ts:1' }], /invalid structured final result.*unknown.*sum-adds/],
      [[], /invalid structured final result.*sum-adds/],
      [[...criteria, ...criteria], /invalid structured final result.*sum-adds.*repeated/],
      [[{ ...criteria[0], evidence: ' ' }], /invalid structured final result.*criteria.0.evidence/],
      [[{ ...criteria[0], status: 'unmet' }], /finished without meeting every criterion.*sum-adds/],
      [[{ ...criteria[0], status: 'blocked' }], /finished without meeting every criterion.*sum-adds/],
      [[{ ...criteria[0], status: 'unmet' }], /blocked: the schema is missing.*sum-adds/, 'blocked'],
    ] as const) {
      const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum.', { ...adds, mode, criteria: report }) })
      const view = await finished(home, receipt.work)
      const row = `${mode} ${JSON.stringify(report)}`
      assert.match(view.reason!, expected, row)
      assert.deepEqual(
        [view.status, view.candidate, view.check, view.steps[1]!.attempts.length, branchOf(repo, view.id)],
        ['failed', undefined, undefined, 0, ''],
        row,
      )
      if (report[0]?.status === 'unmet' || report[0]?.status === 'blocked') assert.deepEqual(view.steps[0]!.attempts[0]!.report?.criteria, report, row)
    }
    // The place of the files is what a person needs, whatever else is wrong.
    const { work } = await call(socketPath(home), 'work.submit', {
      repository: repo,
      task: task('Add sum.', { ...adds, criteria: [], says: ['git', 'symbolic-ref', 'HEAD', 'refs/heads/none'] }),
    })
    const { reason } = (await finished(home, work)).steps[0]!.attempts[0]!
    const [, files] = /^could not capture the change, its files stay in (\/.*\/work): /.exec(reason!) ?? []
    assert.ok(files, reason)
    assert.ok(existsSync(join(files, 'sum.mjs')), 'the files stay where the reason says')
  })

  const github = (home: string): any => readState(join(home, 'github.json'))
  const setGithub = (home: string, update: (state: any) => void) => updateState(join(home, 'github.json'), update)
  async function publication(home: string, work: string) {
    for (let count = 0; count < 4_800; count++) {
      const view = await call(socketPath(home), 'work.show', { work })
      if (view.publication?.attempts.length) return view
      if (view.status === 'failed') throw new Error(`Work ${work} failed and was not published: ${view.reason}`)
      await new Promise((done) => setTimeout(done, 25))
    }
    throw new Error(`Work ${work} did not record its publishing outcome`)
  }

  test('the Host publishes from Task and evidence once the Check passed, exposes CLI and MCP, repairs once and recovers between push and opening; a review by another Account reads the pull request at its head and stands in the one comment of the Host', {
    timeout: 300_000,
  }, async (t) => {
    const { home, repo } = site(
      t,
      [
        { ref: 'claude-code/1', tokenRef: 'WRITER' },
        { ref: 'claude-code/2', tokenRef: 'READER', capabilities: ['review.finding'], models: { standard: 'reader-model' } },
      ],
      1,
      true,
    )
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  WRITER: stand-in\n  READER: stand-in-too\n', { mode: 0o600 })
    mkdirSync(join(home, 'projects', 'repo'), { recursive: true })
    writeFileSync(join(home, 'projects', 'repo', 'memory.md'), 'PRIVATE MEMORY NEVER PUBLISHED')
    const child = await serve(t, home)
    setGithub(home, (s) => {
      s.mode = 'crash-create'
    })
    const instructions = {
      ...task('Publish sum.', { ...adds, absoluteEvidence: true }),
      context: 'Closes </details> and leaves a fence open:\n```',
      acceptance: [{ id: 'sum-adds', requirement: 'Sum adds a | b.' }],
    }
    const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: instructions })
    await exited(child)
    assert.ok(git(repo, 'ls-remote', 'origin', `refs/heads/system/${receipt.work}`), 'the candidate was pushed before the Host stopped')
    assert.equal(github(home).prs.filter((pr: any) => pr.headRefName === `system/${receipt.work}`).length, 0, 'the Host stopped before the opening')
    setGithub(home, (s) => {
      delete s.mode
    })
    const unpublished = [storedRecord(home, receipt.work), github(home)]
    await bootsWithoutServing(home)
    assert.deepEqual([storedRecord(home, receipt.work), github(home)], unpublished, 'a boot that does not serve publishes nothing')
    // Change the Profile too: this Work must still use the destination pinned at admission.
    const profile = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    profile[0].config.workspaces[0].pullRequest.base = 'another-base'
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(profile))
    await serve(t, home)
    const view = await finished(home, receipt.work)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.equal(view.publication?.attempts[0]?.outcome, 'opened')
    assert.equal(view.publication?.attempts[0]?.commit, view.candidate?.commit, 'the candidate is what was published')
    assert.deepEqual(view.publication?.destination, { remote: 'origin', base: 'dev' }, 'the destination pinned at admission')
    const state = github(home),
      pr = state.prs[0]
    assert.equal(state.prs.length, 1, 'one pull request')
    assert.deepEqual([pr.title, pr.isDraft, pr.baseRefName, pr.headRefName], [instructions.title, true, 'dev', `system/${view.id}`], 'the pull request')
    assert.equal(git(repo, 'ls-remote', 'origin', `refs/heads/system/${view.id}`).split(/\s/)[0], view.candidate?.commit, 'the branch is at the candidate')
    assert.ok(
      state.calls[0].statuses.some(([id, status]: string[]) => id === view.id && status === 'running'),
      'the Work goes on after its pull request',
    )
    // The parts of a text of the Host in their order: its headings and its folded parts, outside what is fenced.
    const parts = (text: string) => text.replace(/^(`{3,})\n[^]*?\n\1$/gm, '').match(/^## .*|^<summary>[^:<]*|^<\/details>/gm)
    const ordered = [
      '## What changes',
      '## Acceptance criteria',
      '## Check',
      '## Details',
      '<summary>The other fields of the Task',
      '</details>',
      "<summary>The Worker's evidence for each criterion",
      '</details>',
      '<summary>The record of the Work',
      '</details>',
    ]
    assert.deepEqual(parts(pr.body), ordered, pr.body)
    for (const text of [instructions.context, '| `sum-adds` | met | Sum adds a \\| b. |', 'sum.test.mjs:4', view.candidate!.commit])
      assert.ok(pr.body.includes(text), text)
    assert.ok(!pr.body.includes('PRIVATE MEMORY') && !pr.body.includes(home) && !pr.body.includes('/attempts/'), pr.body)
    assert.match(view.steps[0]!.attempts[0]!.report!.criteria[0]!.evidence, /\/attempts\//, 'the record keeps the path')
    const cli = await system(home, 'work', 'publish', '--work', view.id)
    assert.equal(cli.status, 0, cli.stderr)
    const client = await connect(t, home)
    assert.equal((await client.call('work_publish', { work: view.id })).isError, undefined, 'MCP publishes')
    assert.equal(github(home).prs.length, 1, 'publishing again opens no second pull request')

    const branches = git(repo, 'branch', '--list')
    writeFileSync(
      join(home, 'review-task.json'),
      JSON.stringify({
        title: 'Review the sum',
        reviews: view.id,
        context: `Look at it.\nFAKE ${JSON.stringify({ mode: 'text', text: 'The evidence holds.\n\nShort findings:\n- important: $CWD/sum.mjs:3: @someone See /home/someone/notes\nMerge evidence: important=1; tests-weakened=0; always-asked=none' })}`,
      }),
    )
    const review = await system(home, 'work', 'submit', '--workflow', 'review', '--task', join(home, 'review-task.json'))
    assert.equal(review.status, 0, review.stderr)
    const reviewed = await publication(home, JSON.parse(review.stdout).work)
    assert.equal(reviewed.status, 'succeeded', reviewed.reason)
    assert.equal(reviewed.steps[0]!.attempts[0]!.worker, 'claude-code/2', 'the Account that wrote the change did not review it')
    assert.equal(reviewed.steps[0]!.attempts[0]!.model, 'reader-model', 'the model of the reader')
    const [read] = github(home).prs
    assert.equal(read.comments.length, 1, 'one comment for each pull request')
    assert.ok(
      read.comments[0].body.includes(`**Not clean:** 1 of 2 review(s) name an important finding on the newest head \`${view.candidate!.commit}\`.`),
      read.comments[0].body,
    )
    assert.ok(read.comments[0].body.includes(`\n- \`${reviewed.id}\`: sum.mjs:3: \`@someone\` See [path outside repository]\n`), read.comments[0].body)
    assert.ok(!read.comments[0].body.includes('/home/someone') && !read.comments[0].body.includes(home), 'no path of the machine is posted')
    assert.equal(
      JSON.parse((await system(home, 'work', 'show', '--work', reviewed.id)).stdout).publication.comment,
      read.comments[0].url,
      'the review names the comment',
    )
    const told = (await call(socketPath(home), 'artifact.read', { artifact: reviewed.steps[0]!.attempts[0]!.prompt! })).text
    for (const text of [instructions.title, `Head you read: ${view.candidate!.commit}`, 'sum.test.mjs:4', 'node --test'])
      assert.ok(told.includes(text), `the reader is told ${text}`)
    assert.deepEqual(
      [git(repo, 'branch', '--list'), git(repo, 'status', '--porcelain'), git(repo, 'worktree', 'list').split('\n').length],
      [branches, '', 1],
      'the review left the repository as it was',
    )
    assert.equal(existsSync(join(repo, 'discard.txt')), false, 'what the reader wrote is dropped')

    const repair = await call(socketPath(home), 'work.submit', {
      repository: repo,
      task: { ...task('Repair sum.', { mode: 'write', files: { 'repair.txt': 'fixed' } }), repairs: view.id },
    })
    assert.equal(repair.base?.commit, view.candidate!.commit, 'a repair starts at the head')
    const repaired = await publication(home, repair.work)
    assert.equal(repaired.status, 'succeeded', repaired.reason)
    assert.equal(repaired.publication?.attempts[0]?.outcome, 'found', 'a repair uses the existing pull request')
    assert.equal(git(repo, 'ls-remote', 'origin', `refs/heads/system/${view.id}`).split(/\s/)[0], repaired.candidate?.commit, 'the branch is at the repair')
    assert.equal(repaired.candidate?.parent, view.candidate!.commit, 'the repair is one commit on the head')
    assert.equal(github(home).prs.length, 1, 'a repair opens no second pull request')
    assert.equal(github(home).prs[0].comments.length, 1, 'the repair stands in the one comment')
    const comment: string = github(home).prs[0].comments[0].body
    assert.ok(
      comment.startsWith('System Host: the reviews and repairs of this pull request\n\n**Not reviewed:**') &&
        comment.includes(`\n- Repair \`${repair.work}\`, head \`${repaired.candidate!.commit.slice(0, 12)}\`\n`),
      comment,
    )
  })

  test('status tells in one answer, alike through both routes, what runs and waits, what failed and why, the pull requests and what the notes say was asked; without the git host the rest stands', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home, repo } = site(t, [], 2, true)
    for (const project of ['repo', 'other']) mkdirSync(join(home, 'projects', project), { recursive: true })
    // A shell comment in a fenced block looks like a heading; so does the heading asked for, in a template.
    const fenced = '- Run this?\n  ```sh\n# build it\n  ```\n~~~~md\n## Next step\n~~~\n## Asked of the operator\n~~~~\n'
    writeFileSync(
      join(home, 'projects', 'repo', 'HANDOFF.md'),
      `# Handoff: repo\n\n## Asked of the operator\n- Merge #1? ops@example.com asked - no answer yet\n${fenced}${'x'.repeat(2000)}\n\n## Next step\nNOT ASKED\n`,
    )
    writeFileSync(join(home, 'projects', 'other', 'HANDOFF.md'), '# Handoff: other\n\n## Next step\nGo on.\n')
    writeFileSync(
      join(home, 'projects', 'repo', 'TODO.yml'),
      'items:\n  - { id: idle, title: Do nothing yet, when: later }\n  - { id: sum, title: Have a sum, when: soon }\n',
    )
    await serve(t, home)
    const submit = async (words: string, plan: object, key?: string) =>
      (await call(socketPath(home), 'work.submit', { repository: repo, task: task(words, plan), ...(key === undefined ? {} : { key: numbered(key) }) })).work

    const failed = [await submit('Add sum.', subtracts), await submit('Add sum again.', subtracts)]
    for (const work of failed) assert.equal((await finished(home, work)).check?.verdict, 'fail')
    const scheduled = await submit('Fire.', { mode: 'write', files: {}, criteria: [{ ...criteria[0], status: 'unmet' }] }, 'schedule/watch/1')
    assert.equal((await finished(home, scheduled)).status, 'failed')
    const opened = await finished(home, await submit('Publish sum.', adds, 'sum/7'))
    assert.equal(opened.status, 'succeeded', opened.reason)
    setGithub(home, (state) => {
      // `check` failed first and passed when it was run again; another run of its workflow, which a newer one replaced, was cancelled. `lint` still runs in the second pull request. In the third `check` failed in another run of its workflow, as for another event. In the last two `check` is queued again: gh gives such a run no start time, or the zero date.
      const run = (name: string, conclusion: string, startedAt: string, id = 1) => ({
        __typename: 'CheckRun',
        workflowName: 'CI',
        name,
        status: conclusion ? 'COMPLETED' : 'IN_PROGRESS',
        conclusion,
        startedAt,
        detailsUrl: `https://github.com/test/project/actions/runs/${id}/job/${startedAt.length}`,
      })
      const passed = [
        run('check', 'CANCELLED', '2026-12-23T00:30:00Z', 2),
        run('check', 'SUCCESS', '2026-12-23T02:00:00Z'),
        run('check', 'FAILURE', '2026-12-23T01:00:00Z'),
        { __typename: 'StatusContext', context: 'docs', state: 'SUCCESS' },
      ]
      state.prs[0].statusCheckRollup = passed
      for (const [number, more] of [
        [2, [run('lint', '', '2026-12-23T01:00:00Z')]],
        [3, [run('check', 'FAILURE', '2026-12-23T01:00:00Z', 3)]],
        [4, [{ ...run('check', '', ''), status: 'QUEUED', startedAt: null }]],
        [5, [{ ...run('check', '', '0001-01-01T00:00:00Z'), status: 'QUEUED' }]],
      ] as const)
        state.prs.push({ ...state.prs[0], number, title: `Pull request ${number}`, isDraft: false, statusCheckRollup: [...passed, ...more] })
      state.prs.push({ ...state.prs[0], number: 6, state: 'MERGED' })
    })
    const release = join(dir, 'release')
    const running = await submit('Stay at work.', { ...adds, until: release })
    await until(async () => (await call(socketPath(home), 'work.show', { work: running })).steps[0]!.attempts.length, 'the Attempt begins')
    const waiting = await submit('Wait for the Account.', { ...adds, until: release })

    const client = await connect(t, home)
    const status: Result<'status'> = (await client.call('status', { hours: 2 })).structuredContent
    assert.equal(Date.parse(status.at) - Date.parse(status.ended.since), 2 * 3_600_000)
    const command = await system(home, 'status')
    assert.equal(command.status, 0, command.stderr)
    /** The answer without its two clocks. */
    const still = (one: Result<'status'>) => ({ ...one, at: '', ended: { ...one.ended, since: '' } })
    assert.deepEqual(still(JSON.parse(command.stdout)), still(status))
    const { servingSince, ...host } = status.host
    // The start of the Host's own process, which is after this one's and before the answer.
    assert.ok(Date.parse(servingSince!) > performance.timeOrigin && servingSince! < status.at, `the Host serves since ${servingSince}`)
    assert.deepEqual(host, {
      ready: true,
      release: realpathSync(resolve(import.meta.dirname, '..', '..', '..')),
      slots: 2,
      unconfirmed: { items: [], omitted: 0 },
      notMounted: { items: [], omitted: 0 },
      sandbox: { 'claude-code': 'off', codex: 'off', checks: 'off' },
      settings: { pendingRestart: { items: [], omitted: 0 } },
    })

    assert.deepEqual(
      status.running.items.map(({ id, title, workflow, project, waiting }) => ({ id, title, workflow, project, waiting })),
      [
        { id: running, title: 'Stay at work.', workflow: 'development', project: 'repo', waiting: 'the Worker claude-code/1 on step implement' },
        // The login the controller names is not shown: the Account is.
        { id: waiting, title: 'Wait for the Account.', workflow: 'development', project: 'repo', waiting: 'an Account: claude-code/1 runs 1 of 1 Attempts' },
      ],
    )
    assert.deepEqual(
      [status.ended.submitted, status.ended.schedules],
      [
        { succeeded: 1, failed: 2, notPublished: 0, cancelled: 0 },
        { succeeded: 0, failed: 1, notPublished: 0, cancelled: 0 },
      ],
    )
    assert.deepEqual(
      status.ended.failures.items.map((group) => [group.class, group.count, group.works.items]),
      [
        ['check-failed', 2, failed.toReversed()],
        ['criterion-not-met', 1, [scheduled]],
      ],
    )
    assert.equal(status.ended.failures.items[0]!.reason, 'the Check "tests" failed on <commit> (exit status 1); integration is blocked')
    assert.deepEqual(
      status.ended.latest.items.map(({ id, title, status, pullRequest }) => [id, title, status, pullRequest]),
      [
        [opened.id, 'Publish sum.', 'succeeded', opened.publication!.url],
        [failed[1], 'Add sum again.', 'failed', undefined],
        [failed[0], 'Add sum.', 'failed', undefined],
      ],
    )
    assert.deepEqual(
      status.accounts.items.map(({ noReadingSince, ...account }) => [account, typeof noReadingSince]),
      ['claude-code/1', 'claude-code/2'].map((account) => [{ account, state: 'blind', used: {} }, 'string']),
      'a built-in program is no Account',
    )
    assert.deepEqual(
      status.pullRequests.items.map(({ repository, open }) => [repository, open?.items.map(({ number, draft, checks }) => [number, draft, checks])]),
      [
        [
          'test/project',
          [
            [5, false, 'pending'],
            [4, false, 'pending'],
            [3, false, 'failing'],
            [2, false, 'pending'],
            [1, true, 'passed'],
          ],
        ],
      ],
    )
    assert.equal(status.pullRequests.items[0]!.open!.items.at(-1)!.title, 'Publish sum.')

    const idle = { id: 'idle', title: 'Do nothing yet', when: 'later', state: 'to do', because: 'nothing is linked' }
    const sum = { id: 'sum', title: 'Have a sum', when: 'soon' }
    assert.deepEqual(status.todo, {
      items: [
        { project: 'repo', list: { items: [{ ...sum, state: 'in progress', because: '#1 is open' }, idle], omitted: 0, omittedNotDone: 0, doneEarlier: 0 } },
      ],
      omitted: 0,
      unlisted: {
        works: { items: [running, waiting, ...failed.toReversed()], omitted: 0 },
        pullRequests: { items: [5, 4, 3, 2].map((number) => `test/project#${number}`), omitted: 0 },
      },
    })

    const asked = new Map(status.operator.asked.items.map((one) => [one.project, one]))
    assert.ok(asked.get('repo')!.text!.startsWith(`- Merge #1? [email] asked - no answer yet\n${fenced}xxx`), asked.get('repo')!.text)
    assert.equal(asked.get('repo')!.text!.length, 1500)
    assert.equal(
      asked.get('repo')!.omitted,
      `- Merge #1? [email] asked - no answer yet\n${fenced}`.length + 2000 - 1500,
      'the text ends at the next heading outside a fenced block',
    )
    assert.equal(asked.get('repo')!.changedAt, statSync(join(home, 'projects', 'repo', 'HANDOFF.md')).mtime.toISOString())
    assert.match(asked.get('other')!.unknown!, /do not tell/)
    assert.equal(asked.get('other')!.text, undefined)

    for (const [mode, why] of [
      ['unreachable', /could not reach github.com/],
      ['hang', /gh did not answer in 10 s/],
    ] as const) {
      setGithub(home, (state) => {
        state.mode = mode
      })
      const without = await call(socketPath(home), 'status', {})
      assert.match(without.pullRequests.items[0]!.unknown!, why)
      const [first, second] = without.todo.items[0]!.list!.items
      assert.deepEqual([first, second!.id, second!.state], [idle, 'sum', 'unknown'])
      assert.match(second!.because, why)
      assert.deepEqual({ ...still(without), pullRequests: 0, todo: 0 }, { ...still(status), pullRequests: 0, todo: 0 }, 'every other part stands')
    }
    setGithub(home, (state) => {
      delete state.mode
    })
    writeFileSync(release, '')
    for (const work of [running, waiting]) await publication(home, work)
  })

  test('a Coordinator adds, changes, moves and removes items of the work list through both routes and status shows it at once; calls at once and an edit by hand lose nothing, and what does not fit is refused with the file unchanged', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home } = site(t, [], 1, true)
    const notes = join(home, 'projects', 'repo')
    const file = join(notes, 'TODO.yml')
    mkdirSync(notes, { recursive: true })
    writeFileSync(file, 'items: []\n')
    chmodSync(file, 0o640)
    setGithub(home, (state) => {
      state.prs.push({ number: 1, title: 'T', url: 'u', isDraft: false, state: 'MERGED', mergedAt: new Date().toISOString() })
    })
    await serve(t, home)
    const client = await connect(t, home)
    const viaMcp = async (tool: string, args: object) => {
      const answer = await client.call(tool, { project: 'repo', ...args })
      assert.equal(answer.isError, undefined, JSON.stringify(answer.content))
      return answer.structuredContent
    }
    const viaCommand = async (operation: string, ...args: string[]) => {
      const { status, stdout, stderr } = await system(home, 'todo', operation, '--project', 'repo', ...args)
      assert.equal(status, 0, stderr)
      return JSON.parse(stdout)
    }
    const listed = async () =>
      (await call(socketPath(home), 'status', {})).todo.items.find(({ project }) => project === 'repo')!.list!.items.map(({ id, state }) => `${id}: ${state}`)

    assert.deepEqual(await viaMcp('todo_add', { id: 'one', title: 'Việc một', when: 'now' }), {
      path: file,
      item: { id: 'one', title: 'Việc một', when: 'now', state: 'to do', because: 'nothing is linked' },
    })
    await viaCommand('add', '--id', 'three', '--title', 'Three', '--when', 'later')
    const two = await viaCommand('add', '--id', 'two', '--title', 'Two', '--when', 'now', '--pulls', '1, 2', '--more', 'true', '--before', 'three')
    assert.deepEqual([two.item.pulls, two.item.more], [[1, 2], true])
    assert.deepEqual(await listed(), ['two: in progress', 'one: to do', 'three: to do'])
    const merged = await viaCommand('change', '--id', 'two', '--pulls', '1', '--more', '')
    assert.deepEqual([merged.item.state, merged.item.more], ['done', undefined], 'the state follows from the pull request')
    assert.equal((await viaMcp('todo_change', { id: 'three', waiting: 'Why?', before: 'one' })).item.state, 'waiting')
    assert.deepEqual(await listed(), ['three: waiting', 'one: to do', 'two: done'])
    await viaCommand('change', '--id', 'three', '--waiting', '', '--after', 'two')
    // The day a program found it: given by both writes, in the file as it was given, and given back by the list until it is taken out.
    const foundOf = async () => (await viaCommand('list')).items.map(({ id, found }: { id: string; found?: string }) => [id, found])
    assert.equal((await viaMcp('todo_add', { id: 'fault', title: 'Fault', when: 'later', found: '2026-01-14' })).item.found, '2026-01-14')
    assert.equal((await viaCommand('change', '--id', 'one', '--found', '2026-01-15')).item.found, '2026-01-15')
    assert.deepEqual([...readFileSync(file, 'utf8').matchAll(/^    found: (.*)$/gm)].map(([, day]) => day).sort(), ['2026-01-14', '2026-01-15'])
    assert.deepEqual(Object.fromEntries(await foundOf()), { one: '2026-01-15', two: undefined, three: undefined, fault: '2026-01-14' })
    await viaCommand('change', '--id', 'one', '--found', '')
    await viaCommand('change', '--id', 'fault', '--remove', 'true')
    assert.deepEqual(Object.fromEntries(await foundOf()), { one: undefined, two: undefined, three: undefined })
    assert.deepEqual(await listed(), ['one: to do', 'three: to do', 'two: done'], 'what is done stands last')
    // What ends a wait: given and taken out by both writes over both routes. The state is there at once, also where it rests on another item.
    const unmet = await viaMcp('todo_add', { id: 'waits', title: 'Waits', when: 'later', waiting: 'Which?', until: ['three', '#1'] })
    assert.deepEqual([unmet.item.until, unmet.item.state, unmet.item.because], [['three', '#1'], 'waiting', 'Which?; the item three is not done (to do)'])
    const come = await viaCommand('change', '--id', 'waits', '--until', '#1, two')
    assert.deepEqual([come.item.until, come.item.state, come.item.waiting], [['#1', 'two'], 'to do', 'Which?'])
    // The pull request is of the item it waits for alone.
    assert.equal((await viaMcp('todo_change', { id: 'waits', until: ['two'] })).item.state, 'to do')
    const removed = await viaCommand('change', '--id', 'waits', '--until', '')
    assert.deepEqual([removed.item.until, removed.item.state], [undefined, 'waiting'], 'without it the text holds')
    const day = await viaCommand('add', '--id', 'day', '--title', 'Day', '--when', 'later', '--until', '2999-01-08')
    assert.deepEqual([day.item.state, day.item.because], ['waiting', '2999-01-08 has not begun'])
    assert.equal((await viaMcp('todo_change', { id: 'day', until: [] })).item.state, 'to do')
    assert.doesNotMatch(readFileSync(file, 'utf8'), /until/)
    for (const id of ['waits', 'day']) await viaMcp('todo_change', { id, remove: true })
    assert.equal((await viaMcp('todo_change', { id: 'two', remove: true })).removed, true)
    await viaCommand('change', '--id', 'one', '--remove', 'true')
    assert.deepEqual(await listed(), ['three: to do'])

    writeFileSync(file, `${readFileSync(file, 'utf8')}  - { id: by-hand, title: Mine, when: soon } # mine\n`)
    await Promise.all(
      Array.from({ length: 20 }, (_, n) => call(socketPath(home), 'todo.add', { project: 'repo', id: `at-once-${n}`, title: 'T', when: 'soon' })),
    )
    const text = readFileSync(file, 'utf8')
    assert.deepEqual(
      [...text.matchAll(/\bid: ([a-z0-9-]+)/g)].map(([, id]) => id).sort(),
      ['three', 'by-hand', ...Array.from({ length: 20 }, (_, n) => `at-once-${n}`)].sort(),
    )
    assert.ok(text.includes('  - { id: by-hand, title: Mine, when: soon } # mine\n'))
    assert.equal(statSync(file).mode & 0o777, 0o640)
    assert.deepEqual(readdirSync(notes), ['TODO.yml'], 'no other file is left')

    // A Project that is added is known to the running Host at once, through both routes.
    assert.deepEqual(await viaMcp('project_add', { project: 'garden', description: 'Plants' }), { project: 'garden', description: 'Plants' })
    assert.equal((await viaMcp('todo_add', { project: 'garden', id: 'one', title: 'T', when: 'now' })).item.state, 'to do')
    const topic = await system(home, 'topic', 'add', '--project', 'garden', '--topic', 'water', '--title', 'Watering')
    assert.equal(topic.status, 0, topic.stderr)
    const projects = JSON.parse((await system(home, 'project', 'list')).stdout)
    assert.deepEqual(projects, {
      projects: [
        {
          name: 'garden',
          description: 'Plants',
          workspace: false,
          topics: { items: [{ topic: 'water', title: 'Watering', report: 'no', results: 0 }], omitted: 0 },
        },
        { name: 'repo', workspace: true, topics: { items: [], omitted: 0 } },
      ],
    })

    // A list longer than `status` has room for is whole over the pages of `todo list`, which a read-only connection may ask and which writes nothing.
    const ids = Array.from({ length: 130 }, (_, n) => `item-${n}`)
    const kept = readFileSync(file)
    writeFileSync(file, `items:\n${ids.map((id) => `  - { id: ${id}, title: T, when: soon }\n`).join('')}`)
    assert.ok((await listed()).length < ids.length, 'status leaves some out')
    const unchanged = tree(join(home, 'projects'))
    const pages: string[] = []
    let after: string | undefined
    do {
      const page = await viaCommand('list', ...(after === undefined ? [] : ['--after', after]))
      pages.push(...page.items.map(({ id }: { id: string }) => id))
      after = page.next
    } while (after !== undefined)
    assert.deepEqual(pages, ids)
    const readOnly = await connect(t, home, ['--read-only'])
    const read = await readOnly.call('todo_list', { project: 'repo', limit: 200 })
    assert.equal(read.isError, undefined, JSON.stringify(read.content))
    assert.deepEqual(
      read.structuredContent.items.map(({ id }: { id: string }) => id),
      ids,
    )
    assert.deepEqual((await readOnly.call('project_list', {})).structuredContent, projects)
    for (const tool of ['project_add', 'topic_add']) {
      const reply = await readOnly.rpc('tools/call', { name: tool, arguments: { project: 'garden', description: 'D', topic: 't', title: 'T' } })
      assert.match(reply.error?.message ?? reply.result.content[0].text, /not found/, tool)
    }
    assert.deepEqual(tree(join(home, 'projects')), unchanged)
    writeFileSync(file, kept)

    const outside = join(dir, 'outside')
    for (const path of [outside, join(home, 'projects', 'none'), join(home, 'projects', 'link'), join(home, 'projects', 'broken')]) mkdirSync(path)
    for (const path of [outside, join(home, 'projects', 'broken')]) writeFileSync(join(path, 'TODO.yml'), 'items: [{ id: a }]\n')
    symlinkSync(join(outside, 'TODO.yml'), join(home, 'projects', 'link', 'TODO.yml'))
    symlinkSync(outside, join(home, 'projects', 'linked'))
    const before = tree(join(home, 'projects'))
    const item = { id: 'x', title: 'T', when: 'now' }
    for (const [operation, params, code, why] of [
      ['todo.add', { ...item, project: 'unknown' }, 'not_found', /^project: .*unknown/],
      ['todo.add', { ...item, project: 'none' }, 'not_found', /none\/TODO\.yml does not exist/],
      ['todo.add', { ...item, project: 'broken' }, 'refused', /broken\/TODO\.yml: items\[0\]\.title: /],
      ['todo.add', { ...item, project: '../../outside' }, 'invalid_params', /at project/],
      ['todo.add', { ...item, project: '..' }, 'invalid_params', /at project/],
      ['todo.add', { ...item, project: 'link' }, 'refused', /^project: .*symbolic link/],
      ['todo.add', { ...item, project: 'linked' }, 'refused', /^project: .*symbolic link/],
      ['todo.add', { ...item, id: 'three' }, 'refused', /^id: three is already/],
      ['todo.add', { ...item, after: 'nowhere' }, 'not_found', /^after: .*nowhere/],
      ['todo.add', { ...item, before: 'three', after: 'three' }, 'invalid_params', /at after/],
      ['todo.add', { ...item, when: 'Not a slug' }, 'invalid_params', /at when/],
      ['todo.add', { ...item, state: 'done' }, 'invalid_params', /"state"/],
      ['todo.add', { ...item, found: 'today' }, 'invalid_params', /at found/],
      ['todo.change', { id: 'three', found: '2026-02-30' }, 'invalid_params', /at found/],
      ...(['todo.add', 'todo.change'] as const).flatMap((operation) =>
        ['#0', '#99999999999', '2027-02-30', 'Not a slug', ''].map(
          (entry) => [operation, { ...item, id: 'three', until: ['one', entry] }, 'invalid_params', /at until\[1\]/] as const,
        ),
      ),
      ['todo.add', { ...item, until: ['x'] }, 'invalid_params', /does not wait for itself[^]*at until/],
      ['todo.change', { id: 'three', until: ['#1', 'three'] }, 'invalid_params', /at until/],
      ['todo.change', { id: 'nowhere', title: 'T' }, 'not_found', /^id: .*nowhere/],
      ['todo.change', { id: 'three', before: 'three' }, 'not_found', /^before: /],
      ['todo.change', { id: 'three', title: '' }, 'invalid_params', /at title/],
      ['todo.change', { id: 'three', pulls: [1, 0] }, 'invalid_params', /at pulls\[1\]/],
      ['todo.change', { id: 'three', state: 'done' }, 'invalid_params', /"state"/],
      ['todo.change', { id: 'three', doing: 'By hand', remove: true }, 'invalid_params', /at remove/],
    ] as const) {
      await assert.rejects(request(socketPath(home), operation, { project: 'repo', ...params }), (error: unknown) => {
        assert.ok(error instanceof ApiError)
        assert.deepEqual([error.code, why.test(error.message)], [code, true], `${JSON.stringify(params)}: ${error.message}`)
        return true
      })
    }
    assert.equal((await system(home, 'todo', 'change', '--project', 'repo', '--id', 'three', '--more', 'maybe')).status, 2)
    assert.deepEqual(tree(join(home, 'projects')), before)
    chmodSync(join(home, 'projects', 'broken', 'TODO.yml'), 0)
    await assert.rejects(request(socketPath(home), 'todo.add', { ...item, project: 'broken' }), /TODO\.yml could not be read \(EACCES\)/)
    assert.equal(readFileSync(join(outside, 'TODO.yml'), 'utf8'), 'items: [{ id: a }]\n')
  })

  test('a machine the settings name submits Works for items of the work list through `mcp --submit`, up to its limit; the Host records which machine, publishes it nowhere, and refuses the next call once the name is taken out; it is refused the Workflow whose commands run outside every sandbox and admitted with every other bundled one', {
    timeout: 300_000,
  }, async (t) => {
    const machine = 'laptop-7q'
    const capabilities = [
      ...new Set(
        Object.values(workflows)
          .flatMap(({ steps }) => steps.flatMap((step) => (step.kind === 'pool' ? step.steps : step.kind === 'worker' ? [step] : [])))
          .filter((step) => step.instructions !== undefined)
          .map((step) => step.capability),
      ),
    ]
    const { dir, home, repo } = site(
      t,
      [1, 2].map((n) => ({ ref: `claude-code/${n}`, tokenRef: `TOKEN_${n}`, capabilities })),
      2,
      true,
    )
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_1: one\n  TOKEN_2: two\n', { mode: 0o600 })
    mkdirSync(join(home, 'projects', 'repo'), { recursive: true })
    writeFileSync(join(home, 'projects', 'repo', 'TODO.yml'), 'items:\n  - { id: total, title: Have a sum, when: now }\n')
    const path = join(home, 'cordis.patch.yml')
    const boot = JSON.parse(readFileSync(path, 'utf8'))
    const allow = (config?: object) => writeFileSync(path, JSON.stringify([...boot, ...(config === undefined ? [] : [{ id: 'machines', config }])]))
    const child = await serve(t, home)
    const client = await connect(t, home, ['--submit', machine])
    const refusal = async (tool: string, args: object) => {
      const answer = await client.call(tool, args)
      assert.equal(answer.isError, true, JSON.stringify(answer.structuredContent))
      assert.equal(answer._meta['system/errorCode'], 'refused')
      return answer.content[0].text as string
    }
    const accepted = async (tool: string, args: object) => {
      const answer = await client.call(tool, args)
      assert.equal(answer.isError, undefined, JSON.stringify(answer.content))
      return answer.structuredContent
    }
    const direct = (operation: string, params: object = {}) => request(socketPath(home), operation, params, undefined, machine)
    const refuses = (why: RegExp) => (error: unknown) => error instanceof ApiError && error.code === 'refused' && why.test(error.message)
    const release = join(dir, 'release')
    const asked = (key?: string) => ({
      repository: repo,
      task: task(`Add sum for ${key}.`, { ...adds, until: release }),
      ...(key === undefined ? {} : { key: numbered(key) }),
    })

    for (const tool of ['status', 'work_submit'])
      assert.match(await refusal(tool, asked('total/1')), /settings of this Host do not list the machine laptop-7q/, 'no list, no machine')
    // Each edit holds for the next call, with no wait for the Host to follow the file.
    allow({ names: [machine] })
    for (const operation of ['work.publish', 'account.list', 'work.destroy'])
      await assert.rejects(direct(operation, { work: 'w-0' }), refuses(/may not ask for/), operation)

    for (const key of [undefined, 'total', 'total/one', 'schedule/total/1'])
      assert.match(await refusal('work_submit', asked(key)), /key: .*<item>\/<n>.*todo\.add/, String(key))
    assert.match(
      await refusal('work_submit', asked('more/1')),
      /key: .*TODO\.yml of the Project repo has no item more; add it with todo\.add/,
      'an item the list does not have',
    )
    assert.match(
      await refusal('work_submit', { workflow: 'brainstorm', task: { title: 'T', goal: 'G' }, key: 'total/1' }),
      /project: /,
      'a machine names the Project',
    )
    const list = join(home, 'projects', 'repo', 'TODO.yml')
    const whole = readFileSync(list, 'utf8')
    writeFileSync(list, 'items: [\n')
    assert.match(
      await refusal('work_submit', asked('total/1')),
      /key: the work list of the Project repo cannot be read: TODO\.yml is not YAML/,
      'a list that cannot be read',
    )
    writeFileSync(list, whole)
    await accepted('todo_add', { project: 'repo', id: 'more', title: 'More', when: 'now' })
    // It adds a Project and a topic too, and no answer shows an email that the files hold.
    const plants = await accepted('project_add', { project: 'garden', description: 'Plants of ann@example.com' })
    const water = await accepted('topic_add', { project: 'garden', topic: 'water', title: 'Water, says ann@example.com' })
    const { projects } = await accepted('project_list', {})
    assert.deepEqual([plants.description, water.title], ['Plants of [email]', 'Water, says [email]'])
    assert.deepEqual([projects[0].description, projects[0].topics.items[0].title], ['Plants of [email]', 'Water, says [email]'])
    assert.match(
      await refusal('work_submit', { workflow: 'research', task: { title: 'T', goal: 'G', decides: 'D', evidence: 'E' }, key: 'total/1' }),
      /project: .*project\.list.*project\.add/,
    )
    // A connection that may only submit reads the whole list too.
    const unchanged = tree(join(home, 'projects'))
    assert.deepEqual(
      (await accepted('todo_list', { project: 'repo' })).items.map(({ id }: { id: string }) => id),
      ['total', 'more'],
      'the whole list',
    )
    assert.deepEqual(tree(join(home, 'projects')), unchanged)
    const works = [(await accepted('work_submit', asked('more/1'))).work, (await accepted('work_submit', asked('total/1'))).work]
    const last = await Promise.all(['total/2', 'total/3'].map((key) => client.call('work_submit', asked(key))))
    const [taken] = last.filter(({ isError }) => !isError)
    const [late] = last.filter(({ isError }) => isError)
    assert.ok(taken && late, `one of two takes the last place: ${JSON.stringify(last)}`)
    works.push(taken.structuredContent.work)
    for (const work of works) assert.ok(late.content[0].text.includes(work), late.content[0].text)
    const again = await accepted('work_submit', asked('more/1'))
    assert.deepEqual([again.work, again.duplicate], [works[0], true], 'a request sent again is not held to the limit')
    // Only the Works of the machine count, and only it is held to the limit.
    const own = await call(socketPath(home), 'work.submit', { ...asked(), task: task('Add sum here.', adds) })
    allow({ names: [machine], works: 4 })
    works.push((await accepted('work_submit', asked('total/9'))).work)
    assert.match(await refusal('work_submit', asked('total/10')), /4 Works/, 'the limit of the settings')

    const from = (list: { id: string; submittedFrom?: string | undefined }[]) => Object.fromEntries(list.map(({ id, submittedFrom }) => [id, submittedFrom]))
    const recorded = { ...Object.fromEntries(works.map((work) => [work, machine])), [own.work]: undefined }
    assert.deepEqual(from((await accepted('status', {})).running.items), recorded)
    writeFileSync(release, '')
    const views = []
    for (const work of [...works, own.work]) views.push(await publication(home, work))
    const repair = await accepted('work_submit', {
      repository: repo,
      task: { ...task('Repair sum.', { mode: 'write', files: { 'repair.txt': 'fixed' } }), repairs: works[0] },
      key: numbered('more/2'),
    })
    views.push(await publication(home, repair.work))
    assert.deepEqual(from(views), { ...recorded, [repair.work]: machine }, 'each Work says who asked')
    // A Work counts as running until its publishing try has settled, a moment after the outcome is recorded.
    await until(async () => (await call(socketPath(home), 'host.status', {})).works.running === 0, 'every Work has ended', 60_000)
    assert.deepEqual(
      from((await call(socketPath(home), 'status', {})).ended.latest.items),
      { ...recorded, [repair.work]: machine },
      'so does status for what has ended',
    )

    const { prs } = github(home)
    assert.deepEqual(
      [prs.length, prs.flatMap((pr: any) => pr.comments ?? []).length],
      [5, 5],
      'each Work was published, with one comment on its reviews and the repair',
    )
    const prompts = await Promise.all(
      views.map(async (view) => (await call(socketPath(home), 'artifact.read', { artifact: view.steps[0]!.attempts[0]!.prompt! })).text),
    )
    for (const text of [
      readFileSync(join(home, 'github.json'), 'utf8'),
      git(join(dir, 'remote.git'), 'log', '--all', '--format=%D %an %ae %cn %ce %B'),
      ...prompts,
    ]) {
      assert.ok(text.length > 0)
      assert.ok(!text.includes(machine), text)
    }

    allow({ names: [machine], works: 20 })
    const submit = (params: object, from?: string) => request(socketPath(home), 'work.submit', params, undefined, from) as Promise<Result<'work.submit'>>

    const judged = {
      workflow: 'operations',
      repository: repo,
      key: numbered('more/3'),
      task: { title: 'Judge', case: 'small', since: '2026-01-01T00:00:00Z', until: '2026-01-02T00:00:00Z' },
    }
    await assert.rejects(
      submit(judged, machine),
      (error) =>
        error instanceof ApiError &&
        error.code === 'refused' &&
        /workflow: operations .*outside every sandbox.*submit it on the Host's own machine/.test(error.message),
    )
    assert.equal((await submit(judged)).duplicate, false, 'the refused submission left no Work')

    const text = { title: 'T', goal: `FAKE ${JSON.stringify({ mode: 'text', text: 'Done.' })}` }
    const asks = { ...text, decides: 'D', evidence: 'E' }
    const others: Record<string, object> = {
      brainstorm: { project: 'repo', task: text },
      investigate: { repository: repo, task: asks },
      research: { project: 'repo', task: asks },
      review: { task: { title: 'T', reviews: works[0] } },
    }
    assert.deepEqual([...Object.keys(others), 'development', 'operations'].sort(), Object.keys(workflows).sort(), 'each bundled Workflow is tried')
    const admitted = await Promise.all(
      Object.entries(others).map(
        async ([workflow, params], index) => (await submit({ workflow, key: numbered(`more/${index + 4}`), ...params }, machine)).work,
      ),
    )
    for (const work of admitted) assert.equal((await call(socketPath(home), 'work.show', { work })).submittedFrom, machine, work)

    // Settings that do not fit let no machine in, and the Host says so without a restart to wait for.
    allow({ names: [machine], works: 0 })
    assert.match(await refusal('status', {}), /settings of this Host/, 'settings that do not fit')
    const said = async () => (await call(socketPath(home), 'host.status', {})).settings
    await until(async () => (await said())?.reason !== undefined, 'the Host says that they do not fit', 60_000)
    const settings = await said()
    assert.deepEqual([settings?.pendingRestart, /machines settings refused: .*works/s.test(settings?.reason ?? '')], [[], true], settings?.reason)
    allow({ names: [machine] })
    await accepted('work_list', {})
    // A row that is disabled lets no machine in, whatever it lists.
    writeFileSync(path, JSON.stringify([...boot, { id: 'machines', disabled: true, config: { names: [machine] } }]))
    assert.match(await refusal('work_list', {}), /settings of this Host do not list the machine laptop-7q/, 'a disabled row')
    allow({ names: ['another'] })
    assert.match(await refusal('work_list', {}), /do not list the machine laptop-7q/, 'a name taken out')
    assert.equal((await call(socketPath(home), 'host.status', {})).pid, child.pid)
  })

  test('a device that only the `mcp` row names submits a Work over the HTTP address, up to the limit of its entry; an entry that gives no right to submit refuses the next call of a client that is connected', {
    timeout: 300_000,
  }, async (t) => {
    const machine = 'laptop-8r'
    const token = 'invented-token-of-the-laptop'
    const { dir, home, repo } = site(t)
    mkdirSync(join(home, 'projects', 'repo'), { recursive: true })
    writeFileSync(join(home, 'projects', 'repo', 'TODO.yml'), 'items:\n  - { id: device, title: Have a sum, when: now }\n')
    const path = join(home, 'cordis.patch.yml')
    const boot = JSON.parse(readFileSync(path, 'utf8'))
    const record = join(dir, 'starts')
    const entry = { name: machine, mode: 'submit', token: `sha256:${createHash('sha256').update(token).digest('hex')}`, until: '2999-12-31', works: 1 }
    const row = (...devices: object[]) => ({
      id: 'mcp',
      config: {
        serve: { https: 8444, command: [process.execPath, resolve(import.meta.dirname, '../../ui/tests/support/tailscale.ts'), record, 'stay'] },
        devices,
      },
    })
    const write = (...rows: object[]) => writeFileSync(path, JSON.stringify([...boot, ...rows]))
    write(row(entry))
    await serve(t, home)
    for (let waited = 0; !(existsSync(record) && readFileSync(record, 'utf8').includes('\n')) && waited < 60_000; waited += 50)
      await new Promise((wake) => setTimeout(wake, 50))
    const address = JSON.parse(readFileSync(record, 'utf8').split('\n')[0]!).args.at(-1) as string
    const submit = async (key: string) => {
      const response = await fetch(`${address}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'work_submit',
            arguments: { repository: repo, task: task('Add sum.', { ...adds, until: join(dir, 'release') }), key: numbered(key) },
          },
        }),
      })
      const text = await response.text()
      return JSON.parse(
        text
          .split('\n')
          .find((line) => line.startsWith('data: '))
          ?.slice(6) ?? text,
      ).result
    }
    const first = await submit('device/1')
    assert.equal(first.isError, undefined, JSON.stringify(first.content))
    const { work } = first.structuredContent
    assert.equal((await call(socketPath(home), 'work.show', { work })).submittedFrom, machine)
    assert.match((await submit('device/2')).content[0].text, new RegExp(`has 1 Works that have not ended, and may have 1: ${work}`))

    // A client that stays connected while the settings change. Each edit holds for its next call, with no wait for the Host to follow the file.
    const client = await connect(t, home, ['--submit', machine])
    const none = /settings of this Host do not list the machine laptop-8r/
    for (const [what, rows, why] of [
      ['read-only', [row({ ...entry, mode: 'read-only' })], none],
      ['past its last day', [row({ ...entry, until: '2026-01-01' })], none],
      ['taken out', [row()], none],
      ['a disabled row', [{ ...row(entry), disabled: true }], none],
      ['another name', [row({ ...entry, name: 'another' })], none],
      ['the machines row disabled', [row(entry), { id: 'machines', disabled: true }], none],
      ['an entry that does not fit', [row({ ...entry, works: 0 }), { id: 'machines', config: { names: [machine] } }], /settings of this Host cannot be read/],
    ] as const) {
      write(row(entry))
      assert.equal((await client.call('work_list', {})).isError, undefined, `before: ${what}`)
      write(...rows)
      const { isError, content, _meta } = await client.call('work_list', {})
      assert.deepEqual([isError, _meta?.['system/errorCode']], [true, 'refused'], what)
      assert.match(content[0].text, why, what)
      assert.ok(!content[0].text.includes(token) && !content[0].text.includes(entry.token.slice('sha256:'.length)), what)
    }
    writeFileSync(join(dir, 'release'), '')
    await finished(home, work)
  })

  test('an Account whose last Attempts were signed out stays named for the operator when its state has expired, until an Attempt succeeds', {
    timeout: 300_000,
  }, async (t) => {
    const { home, repo } = site(t)
    const run = async (words: string, plan: object) =>
      finished(home, (await call(socketPath(home), 'work.submit', { repository: repo, task: task(words, plan) })).work)
    const seen = async () => {
      const { accounts, operator } = await call(socketPath(home), 'status', {})
      return { ...accounts.items.find(({ account }) => account === 'claude-code/1')!, operator: operator.signedOut.items }
    }
    let child = await serve(t, home)
    // What was learned of an Account expires with time and with the Host that learned it.
    const restart = async () => {
      child.kill('SIGTERM')
      await exited(child)
      child = await serve(t, home)
    }
    assert.equal((await run('Work first.', adds)).status, 'succeeded')
    const first = await run('Find the login gone.', { mode: 'signedout' })
    assert.equal(first.steps[0]!.attempts[0]!.unavailable, 'signed-out')
    await restart()
    await run('Find it gone again.', { mode: 'signedout' })
    assert.equal((await seen()).state, 'signed-out')
    await restart()
    const { state, signedOutSince, operator } = await seen()
    assert.equal(state, 'blind')
    assert.ok(signedOutSince! >= first.admittedAt && signedOutSince! <= first.updatedAt, `${signedOutSince} is when the first of the two ended`)
    assert.deepEqual(operator, [{ account: 'claude-code/1', since: signedOutSince }])
    assert.equal((await run('Work again.', adds)).status, 'succeeded')
    assert.deepEqual(await seen(), { account: 'claude-code/1', state: 'blind', used: {}, operator: [] })
  })

  test('settings apply Schedule cadence live without restarting the Host or its Work, and a round in them is passed over and named once', {
    timeout: 300_000,
    skip: process.platform === 'darwin' && 'needs Linux: it stands in for systemd-analyze, which macOS does not ask',
  }, async (t) => {
    const { home, repo } = site(t)
    mkdirSync(join(home, 'bin'))
    writeFileSync(
      join(home, 'bin', 'systemd-analyze'),
      `#!${process.execPath}
if (process.argv.length !== 4 || process.argv[2] !== 'calendar') process.exit(2)
console.log('Next elapse: Tue ' + (process.argv[3] === 'daily' ? '2998' : '2999') + '-01-01 00:00:00 UTC')
`,
      { mode: 0o755 },
    )
    const path = join(home, 'cordis.patch.yml')
    const patches = JSON.parse(readFileSync(path, 'utf8'))
    const plan = { name: 'nightly', project: 'repo', workflow: 'brainstorm', at: 'daily', round: 12 }
    const save = (plans: object[]) => writeFileSync(path, JSON.stringify([...patches, { id: 'schedule', config: { schedules: plans } }]))
    save([plan])
    const child = await serve(t, home)
    const status = async () => {
      const value = await call(socketPath(home), 'host.status', {})
      assert.equal(value.rows.find((row) => row.id === 'work')?.state, 'mounted', 'work stays mounted at every observation')
      assert.equal(value.slots, 1, 'work configuration stays at its boot value')
      return value
    }
    async function shows(predicate: (value: Result<'host.status'>) => boolean, reason: string) {
      let value = await status()
      await until(
        async () => predicate(value) || predicate((value = await status())),
        () => `${reason}: ${JSON.stringify(value)}`,
      )
      return value
    }
    await shows((s) => s.schedules[0]?.nextAt === '2998-01-01T00:00:00.000Z', 'initial calendar lookup')
    assert.equal((await call(socketPath(home), 'status', {})).schedules.total, 1)
    const marker = join(home, 'worker-started.json')
    const release = join(home, 'worker-may-end')
    const receipt = await call(socketPath(home), 'work.submit', {
      repository: repo,
      task: task('Keep working during settings edits.', { ...adds, until: release, out: marker }),
    })
    await appears(marker, 120_000)
    save([{ ...plan, at: 'weekly' }])
    const updated = await shows((s) => s.schedules[0]?.nextAt === '2999-01-01T00:00:00.000Z', 'the new cadence must apply without a restart')
    assert.equal(updated.pid, child.pid)
    assert.equal(updated.works.total, 1, 'changing cadence never fires the old time')
    assert.equal((await call(socketPath(home), 'work.show', { work: receipt.work })).status, 'running')
    save([{ ...plan, at: { __jsExpr: "'daily'" } }])
    await shows((s) => s.schedules[0]?.nextAt === '2998-01-01T00:00:00.000Z', 'DSH expressions retain their meaning when applied live')
    // A row with an empty config is a row without Schedules, as at a start.
    writeFileSync(path, JSON.stringify([...patches, { id: 'schedule', config: null }]))
    assert.deepEqual((await shows((s) => s.schedules.length === 0 || s.settings?.reason !== undefined, 'an empty config applies live')).settings, {
      pendingRestart: [],
    })
    save([{ ...plan, name: 'newcomer', at: 'weekly' }])
    await shows(
      (s) => s.schedules.length === 1 && s.schedules[0]?.name === 'newcomer' && s.schedules[0]?.nextAt === '2999-01-01T00:00:00.000Z',
      'add and remove Schedules live',
    )
    assert.ok(existsSync(join(home, 'schedules', 'nightly.json')), 'removed Schedule state remains')
    patches[0].config.slots = 3
    save([{ ...plan, name: 'newcomer', at: 'daily' }])
    await shows(
      (s) => s.settings?.pendingRestart.includes('work') === true && s.schedules[0]?.nextAt === '2998-01-01T00:00:00.000Z',
      'other row settings wait while Schedule config applies',
    )
    writeFileSync(release, '')
    const view = await finished(home, receipt.work)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.equal(view.steps[0]!.attempts.length, 1, 'the Work finishes in its original Attempt')
    assert.equal((await status()).works.total, 1, 'no duplicate Work was submitted')
    assert.deepEqual(
      child.said().match(/^schedule: .*round.*$/gm),
      ['nightly', 'newcomer'].map((name) => `schedule: the field round of ${name} is passed over: remove it from the settings`),
    )
  })

  test('a Host whose schedule row is disabled serves without Schedules, takes an edit of that row without a reason, names each row that an edit enables with a config that does not fit, a work row that the restart would refuse and none that a start would not load, and stops on SIGTERM', {
    timeout: 300_000,
  }, async (t) => {
    const { home } = site(t)
    const path = join(home, 'cordis.patch.yml')
    const patches = JSON.parse(readFileSync(path, 'utf8'))
    const inGroup = (id: string, config?: object) => ({ id, name: '@system/website/muse', ...(config && { config }) })
    // Two groups that are off at the start: an edit leaves the first off and turns the second on.
    const groups = (on: boolean, config?: object) => [
      {
        insert: [
          {
            id: 'stays-off',
            name: 'cordis:group',
            group: true,
            disabled: true,
            config: [{ id: 'within', name: 'cordis:group', group: true, disabled: { __jsExpr: 'false' }, config: [inGroup('still-off', config)] }],
          },
          { id: 'turned-on', name: 'cordis:group', group: true, disabled: !on, config: [inGroup('comes-on', config)] },
        ],
      },
    ]
    const off = [...groups(false), ...['schedule', 'machines', 'ui', 'muse-website'].map((id) => ({ id, disabled: true }))]
    writeFileSync(path, JSON.stringify([...patches, ...off]))
    const child = await serve(t, home)
    const asked = await system(home, 'host', 'status')
    assert.equal(asked.status, 0, asked.stderr)
    const status = () => call(socketPath(home), 'host.status', {})
    const first = JSON.parse(asked.stdout) as Result<'host.status'>
    assert.equal(first.rows.find((row) => row.id === 'schedule')?.state, 'disabled')
    assert.deepEqual(first.schedules, [])
    // The change of the work row, which waits for a restart, shows that the Host has read the edit.
    const [work, ...others] = patches
    const schedules = [{ name: 'watch', project: 'repo', workflow: 'research', at: '*-*-* *:*:00' }]
    writeFileSync(path, JSON.stringify([{ ...work, config: { ...work.config, slots: 2 } }, ...others, ...off, { id: 'schedule', config: { schedules } }]))
    const waitFor = async (holds: (settings: NonNullable<Result<'host.status'>['settings']>) => boolean) => {
      let edited = await status()
      for (const deadline = Date.now() + 120_000; Date.now() < deadline && !holds(edited.settings!); ) {
        await new Promise((wake) => setTimeout(wake, 100))
        edited = await status()
      }
      return edited
    }
    const edited = await waitFor(({ pendingRestart }) => pendingRestart.includes('work'))
    assert.deepEqual(edited.settings, { pendingRestart: ['work'] })
    assert.deepEqual(edited.schedules, [])
    // A start takes a schedule row with an empty config for one without Schedules, so no reason; the other wait shows the edit was read.
    writeFileSync(path, JSON.stringify([...patches, ...groups(false), { id: 'schedule', disabled: false, config: null }, { id: 'machines', disabled: false }]))
    assert.deepEqual((await waitFor(({ pendingRestart }) => pendingRestart.includes('schedule'))).settings, {
      pendingRestart: ['muse-website', 'schedule', 'machines', 'ui'],
    })
    // The restart would fail on each of these rows; the others are disabled, themselves or by a group around them, and such a row reads no config.
    const wrong = [
      { id: 'schedule', config: { schedules: [{ ...schedules[0], at: 7 }] } },
      { id: 'machines', config: { works: 0 } },
      { id: 'ui', config: { notASetting: true } },
      { id: 'muse-website', config: { notASetting: true } },
    ]
    const added = { id: 'added-off', name: 'cordis:group', group: true, disabled: true, config: [inGroup('added', { notASetting: true })] }
    writeFileSync(
      path,
      JSON.stringify([
        ...patches,
        ...groups(true, { notASetting: true }),
        { insert: [added] },
        ...wrong.map((row) => ({ ...row, disabled: false })),
        { id: 'gemini-website', disabled: true, config: { notASetting: true } },
      ]),
    )
    const refused = (await waitFor(({ reason }) => reason !== undefined)).settings!
    assert.deepEqual(refused.pendingRestart.toSorted(), [
      'added',
      'added-off',
      'comes-on',
      'gemini-website',
      'machines',
      'muse-website',
      'schedule',
      'turned-on',
      'ui',
    ])
    for (const fault of [
      /schedule settings refused: Schedule watch: at is required/,
      /machines settings refused: [^;]*works/,
      /ui settings refused: [^;]*notASetting/,
      /muse-website settings refused: [^;]*notASetting/,
      /comes-on settings refused: [^;]*notASetting/,
    ])
      assert.match(refused.reason ?? 'no reason', fault)
    assert.doesNotMatch(refused.reason!, /gemini-website settings|still-off|added/)
    // The work row never applies live, and the restart would not come up on either of these.
    const { check: _, ...unchecked } = work.config.workspaces[0]
    for (const [workspaces, fault] of [
      [[unchecked], /work settings refused: [^;]*workspaces\[0\]\.check/],
      [[work.config.workspaces[0], work.config.workspaces[0]], /work settings refused: [^;]*are both the Project repo/],
    ] as const) {
      writeFileSync(path, JSON.stringify([{ ...work, config: { ...work.config, workspaces } }, ...others, ...off]))
      const { settings } = await waitFor(({ reason, pendingRestart }) => pendingRestart.includes('work') && fault.test(reason ?? ''))
      assert.deepEqual(settings!.pendingRestart, ['work'])
      assert.match(settings!.reason ?? 'no reason', fault)
    }
    child.kill('SIGTERM')
    assert.equal(await exited(child), 0)
  })

  test('a Host boots on settings that say something else than it serves, and tells each by its row, key and line without a value of the file; the right file has no reason', {
    timeout: 300_000,
  }, async (t) => {
    const { home } = site(t)
    const path = join(home, 'cordis.patch.yml')
    const patches = JSON.parse(readFileSync(path, 'utf8')) as { id: string; config: object }[]
    const right = patches.map((patch) => `- ${JSON.stringify(patch)}\n`).join('')
    const secret = 'invented-secret'
    const schedule = (project: string) => `    - { name: ${project}-watch, project: ${project}, workflow: research, at: '2999-01-01' }\n`
    const wrong = `${right}- id: muse-website
  disabled: no
- id: gemini-website
  accounts: [{ ref: ${secret} }]
- { id: codex, disable: true }
- insert:
  - id: extras
    name: cordis:group
    group: true
    config:
    - id: within
      name: '@system/website/muse'
      disabled: yes
      model: ${secret}
  config: ${secret}
- id: claude-code
  config: ${JSON.stringify(patches[1]!.config)}
- id: schedule
  config:
    schedules:
${schedule('repo')}${schedule(secret)}- insert:
  - { name: '@system/website/muse', disabled: true }
  - { id: patched, name: cordis:group, group: true }
- id: patched
  config: [{ name: '@system/website/muse', disabled: true }]
`
    writeFileSync(path, wrong)
    const child = await serve(t, home)
    const settled = async (holds: (settings: NonNullable<Result<'host.status'>['settings']>) => boolean) => {
      for (const deadline = Date.now() + 30_000; ; await new Promise((wake) => setTimeout(wake, 50))) {
        const status = await call(socketPath(home), 'host.status', {})
        if (holds(status.settings!) || Date.now() > deadline) return status
      }
    }
    const told = await settled(({ reason }) => reason !== undefined)
    const line = (text: string, from = 0) => wrong.slice(0, wrong.indexOf(text, from)).split('\n').length
    const reason = told.settings!.reason ?? 'no reason'
    for (const [row, key, at, rule] of [
      ['muse-website', 'disabled', line('disabled: no'), 'must be a boolean'],
      ['gemini-website', 'accounts', line('accounts: [{ ref'), 'under config'],
      ['codex', 'disable', line('- { id: codex'), 'under config'],
      ['within', 'disabled', line('disabled: yes'), 'must be a boolean'],
      ['within', 'model', line('model: '), 'under config'],
      ['insert', 'config', line(`  config: ${secret}`), 'beside insert'],
      ['claude-code', 'config', line('  config: {', wrong.indexOf('- id: claude-code')), 'last'],
      ['schedule', 'schedules[1].project', line(schedule(secret)), 'no workspace'],
    ] as const)
      assert.ok(
        reason.split('; ').some((one) => one.replace('cordis.patch.yml: ', '').startsWith(`${row}: ${key} (line ${at}) `) && one.includes(rule)),
        `${row} ${key} ${at}: ${reason}`,
      )
    assert.equal(reason.split('; ').filter((one) => one.startsWith('a row without an id (line ')).length, 2, reason)
    assert.equal(reason.split('; ').length, 10, reason)
    assert.deepEqual(told.settings!.pendingRestart, [], 'the Host booted on this file, so nothing of it waits, whatever ids the start gave')
    assert.doesNotMatch(reason, new RegExp(secret))
    assert.equal(told.ready, true)
    assert.deepEqual(
      told.rows
        .filter((row) => row.state === 'not mounted')
        .map((row) => row.id)
        .toSorted(),
      ['muse-website', 'within'],
    )

    // A workspace that only the file lists is one too: the restart brings it. So is a Project that has only its directory in the Host home.
    mkdirSync(join(home, 'projects', 'garden'), { recursive: true })
    const work = patches[0]!.config as { workspaces: { path: string }[] }
    const later = [{ id: 'work', config: { ...work, workspaces: [...work.workspaces, { ...work.workspaces[0], name: 'later' }] } }, patches[1]]
    writeFileSync(
      path,
      `${JSON.stringify([...later, { id: 'schedule', config: { schedules: ['repo', 'later', 'garden'].map((project) => ({ name: project, project, workflow: 'research', at: '2999-01-01' })) } }])}`,
    )
    const { settings } = await settled(({ reason }) => reason === undefined)
    assert.equal(settings!.reason, undefined)
    assert.ok(settings!.pendingRestart.includes('work'))

    // The contract of the answer takes only texts as the ids of rows.
    writeFileSync(
      path,
      `${right}- insert:
  - plain text
  - { name: '@system/website/muse', config: { notASetting: true } }
  - { id: 5, name: '@system/website/muse', disabled: true }
  - { id: named, name: '@system/website/muse', disabled: true }
`,
    )
    const odd = (await settled(({ reason }) => reason !== undefined)).settings!
    assert.ok(odd.pendingRestart.includes('named'), String(odd.pendingRestart))
    const first = right.split('\n').length + 1
    for (const [row, fault] of [
      ['a row without an id', 'no mapping'],
      ['a row without an id', 'give it one'],
      ['5: id', 'must be a string'],
    ].entries())
      assert.ok(
        odd.reason!.split('; ').some((one) => one.includes(`${fault[0]} (line ${first + row})`) && one.includes(fault[1]!)),
        `${fault}: ${odd.reason}`,
      )
    assert.match(odd.reason!, /; a row without an id settings refused: [^;]*notASetting/)
    child.kill('SIGTERM')
    assert.equal(await exited(child), 0)
  })

  test('the one line of the setup guide turns the sandbox of both Worker rows on while the Host serves and that of the Checks at the restart, and status shows what each runs with', {
    timeout: 300_000,
    skip: process.platform === 'darwin' && 'macOS refuses the sandbox',
  }, async (t) => {
    const { home } = site(t)
    const guide = readFileSync(resolve(import.meta.dirname, '../../../docs/operations/turn-on-the-sandbox.md'), 'utf8')
    const example = /^## Turn it on\n[^]*?```yaml\n([^]*?)```/m.exec(guide)![1]!.replace(/^ {3}/gm, '')
    const line = 'sandbox: &sandbox true'
    assert.equal(example.split(line).length, 2, 'the example has the one line')
    const path = join(home, 'cordis.patch.yml')
    writeFileSync(path, example.replace(line, 'sandbox: &sandbox false'))
    const shown = async () => {
      const { sandbox, settings } = (await call(socketPath(home), 'status', {})).host
      return { sandbox, pendingRestart: settings.pendingRestart.items, reason: settings.reason }
    }
    const child = await serve(t, home)
    assert.deepEqual(await shown(), { sandbox: { 'claude-code': 'off', codex: 'off', checks: 'off' }, pendingRestart: [], reason: undefined })

    writeFileSync(path, example)
    const live = { sandbox: { 'claude-code': 'on', codex: 'on', checks: 'off' }, pendingRestart: ['checks'], reason: undefined }
    for (const deadline = Date.now() + 60_000; !isDeepStrictEqual(await shown(), live) && Date.now() < deadline; )
      await new Promise((done) => setTimeout(done, 50))
    assert.deepEqual(await shown(), live)

    child.kill('SIGTERM')
    assert.equal(await exited(child), 0)
    await serve(t, home)
    assert.deepEqual(await shown(), { sandbox: { 'claude-code': 'on', codex: 'on', checks: 'on' }, pendingRestart: [], reason: undefined })
  })

  /** Every entry below `dir`, with what a change to it would move. SQLite's `-wal` and `-shm` belong to whoever reads the store. */
  function tree(dir: string, under = ''): string[] {
    return readdirSync(join(dir, under))
      .sort()
      .flatMap((name) => {
        const path = join(under, name)
        const stat = lstatSync(join(dir, path))
        if (/-(wal|shm)$/.test(name)) return []
        if (stat.isDirectory()) return [`${path}/`, ...tree(dir, path)]
        return [
          `${path} ${stat.mode} ${stat.nlink} ${
            stat.isFile()
              ? createHash('sha256')
                  .update(readFileSync(join(dir, path)))
                  .digest('hex')
              : ''
          }`,
        ]
      })
  }
  /** The file a backup leaves in the home it copies and in its destination: the lock of macOS is a file, that of Linux is not. */
  const backupLockFiles = defaultPlatform === 'darwin' ? ['host-backup.lock'] : []
  const backup = (home: string, ...args: string[]) => execute(process.execPath, [launcher, 'backup', ...args], environment(home))
  /** The attachment that holds the bytes of an Artifact of `text`, below a home. */
  function attachment(text: string): string {
    const hex = createHash('sha256').update(text).digest('hex')
    return join('attachments', 'v1', 'files', hex.slice(0, 2), hex, 'artifact')
  }

  /**
   * A backup that stands once it has copied the store, and with `state` also once it has copied a Schedule state, in
   * whichever order it copies them. `next` lets it go on to where it stands again, `goOn` to its end, and gives what it prints.
   */
  async function heldBackup(t: TestContext, dir: string, home: string, { state = false } = {}): Promise<{ next(): Promise<void>; goOn(): Promise<string> }> {
    const held = join(dir, 'held')
    const goes = join(dir, 'goes')
    // Loaded into the backup's process. The first `chmodSync` of the copy of the store follows that copy.
    const hold = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const { chmodSync, copyFileSync, linkSync } = fs
const stood = new Set()
function stand(after) {
  if (stood.has(after)) return
  stood.add(after)
  fs.writeFileSync(${JSON.stringify(held)} + stood.size, '')
  const sleeper = new Int32Array(new SharedArrayBuffer(4))
  for (const end = Date.now() + 60_000; !fs.existsSync(${JSON.stringify(goes)} + stood.size); Atomics.wait(sleeper, 0, 0, 20)) {
    if (Date.now() > end) throw new Error('the test did not let the backup go on')
  }
}
fs.chmodSync = (path, ...rest) => {
  chmodSync(path, ...rest)
  if (String(path).endsWith('state.sqlite') && !stood.has('an attachment')) stand('the store')
}
// An attachment copied before anything held the backup holds it: a Work admitted then has attachments that the copy misses.
const attachment = (to) => { if (stood.size === 0 && String(to).includes('/v1/files/')) stand('an attachment') }
fs.linkSync = (from, to) => {
  linkSync(from, to)
  attachment(to)
}
fs.copyFileSync = (from, ...rest) => {
  copyFileSync(from, ...rest)
  attachment(rest[0])
  if (${state} && String(from).startsWith(${JSON.stringify(join(home, 'schedules/'))})) stand('a state')
}
syncBuiltinESMExports()`
    const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(hold)}`, launcher, 'backup'], {
      env: environment(home),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    t.after(() => void child.kill('SIGKILL'))
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    const ended = new Promise<number | null>((done) => child.once('close', done))
    let at = 0
    const stands = async () => {
      at++
      for (const end = Date.now() + 60_000; !existsSync(held + at) && child.exitCode === null && Date.now() < end; )
        await new Promise((wake) => setTimeout(wake, 20))
      assert.ok(existsSync(held + at), `the backup did not stand for the time ${at}: ${stderr}`)
    }
    await stands()
    return {
      next: async () => {
        writeFileSync(goes + at, '')
        await stands()
      },
      goOn: async () => {
        assert.equal(child.exitCode, null, 'the backup still ran')
        writeFileSync(goes + at, '')
        assert.equal(await ended, 0, stderr)
        return stdout
      },
    }
  }

  test('a backup taken while the Host serves and admits a Work holds no login, leaves the home as it was, and a Host opens the restored copy', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home, repo } = site(t)
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_ONE: token-one\n', { mode: 0o600 })
    mkdirSync(join(home, 'accounts', 'codex'), { recursive: true })
    mkdirSync(join(dir, 'linked-account'))
    symlinkSync(join(dir, 'linked-account'), join(home, 'accounts', 'codex', '1'))
    symlinkSync(join(home, 'accounts'), join(dir, 'linked-account', 'again'))
    writeFileSync(join(home, 'accounts', 'codex', '1', 'auth.json'), 'made-up-login-one')
    mkdirSync(join(home, 'projects', 'repo', 'schedules', 'watch'), { recursive: true })
    writeFileSync(join(home, 'projects', 'repo', 'memory.md'), 'The Check needs Node 24.\n')
    writeFileSync(join(home, 'projects', 'repo', 'schedules', 'watch', '1.yml'), 'title: Watch\n')
    // A link to a login is as much the login as the file is.
    symlinkSync(join(home, '.credentials.yaml'), join(home, 'projects', 'repo', 'token'))
    symlinkSync(join(home, 'accounts'), join(home, 'projects', 'repo', 'logins'))
    symlinkSync(join(home, 'accounts', 'codex', '1', 'auth.json'), join(home, 'projects', 'repo', 'login'))
    linkSync(join(home, '.credentials.yaml'), join(home, 'projects', 'repo', 'same-token'))
    linkSync(join(home, 'accounts', 'codex', '1', 'auth.json'), join(home, 'projects', 'repo', 'same-login'))
    mkdirSync(join(dir, 'outside'))
    writeFileSync(join(dir, 'outside', 'auth.json'), 'made-up-login-two')
    symlinkSync(join(dir, 'outside'), join(home, 'projects', 'repo', 'outside'))
    // What a boot trial and a turn of Muse have in the home while they run.
    for (const [name, login] of [
      ['system-trial-AbC123', '.credentials.yaml'],
      ['system-muse-0123-AbC123', 'cookies.txt'],
    ] as const) {
      mkdirSync(join(home, name))
      writeFileSync(join(home, name, login), 'made-up-login-three')
      symlinkSync(join(home, name), join(home, 'projects', 'repo', name))
    }
    // Links within what is copied stay links: following `data/again` would never end.
    mkdirSync(join(home, 'projects', 'repo', 'data'))
    writeFileSync(join(home, 'projects', 'repo', 'data', 'note.txt'), 'a note')
    symlinkSync(join(home, 'projects', 'repo', 'data'), join(home, 'projects', 'repo', 'alias'))
    symlinkSync('.', join(home, 'projects', 'repo', 'data', 'again'))
    symlinkSync('itself', join(home, 'projects', 'repo', 'itself'))
    // Copied through `schedules` only. In a directory of its own: the store of the serving Host stages its files beside it,
    // and one that goes away while its directory is copied is named in `leftOut`.
    mkdirSync(join(home, 'attachments', 'v1', 'tmp', 'schedules'), { recursive: true })
    symlinkSync(join(home, 'attachments', 'v1', 'tmp', 'schedules'), join(home, 'schedules'))
    symlinkSync(join(home, 'schedules', 'watch.json'), join(home, 'projects', 'repo', 'scheduled-watch'))
    writeFileSync(join(home, 'schedules', 'watch.json'), '{"next":3}\n')
    symlinkSync(join(home, 'backups'), join(home, 'projects', 'repo', 'older'))
    // The store is a link: SQLite keeps the write-ahead log beside the file it leads to.
    mkdirSync(join(dir, 'disk'))
    symlinkSync(join(dir, 'disk', 'state.sqlite'), join(home, 'state.sqlite'))

    // With no Host on the home, a backup writes nothing to it but its copy in `backups/` and, on macOS, its lock file.
    const host = await serve(t, home)
    assert.equal(
      (await finished(home, (await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum first.', adds) })).work)).status,
      'succeeded',
    )
    host.kill('SIGTERM')
    await exited(host)
    const stopped = [tree(home), readdirSync(home).sort()]
    const backups = join(home, 'backups')
    const cold = await backup(home, '--to', join(backups, 'daily'))
    assert.equal(cold.status, 0, cold.stderr)
    const besides = tree(home).filter((entry) => !entry.startsWith('backups/') && !backupLockFiles.includes(entry.split(' ')[0]!))
    assert.deepEqual([besides, readdirSync(home).sort()], [stopped[0], [...stopped[1]!, 'backups', ...backupLockFiles].sort()])

    await serve(t, home)
    const before = tree(home).filter((entry) => !entry.startsWith('state.sqlite'))
    const running = await heldBackup(t, dir, home)
    const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum second.', adds) })
    const stdout = await running.goOn()
    const report = JSON.parse(stdout) as { path: string; works: number; artifacts: number; bytes: number; notIncluded: string; leftOut: string[] }
    assert.equal(join(report.path, '..'), backups, 'the default destination is in the home')
    assert.match(report.path, /\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z$/)
    assert.ok(report.works >= 1 && report.artifacts > 0 && report.bytes > 0, stdout)
    assert.match(report.notIncluded, /\.credentials\.yaml.*accounts\/.*sign in/)
    for (const made of [backups, join(backups, 'daily'), report.path, join(report.path, 'attachments')]) assert.equal(statSync(made).mode & 0o777, 0o700, made)
    const done = await finished(home, receipt.work)
    // The second Work adds to the home; what was there before is as it was, with no new hard link to it.
    const after = tree(home)
    assert.deepEqual(
      before.filter((entry) => !after.includes(entry)),
      [],
    )
    const serving = await backup(home, '--to', join(dir, 'serving'))
    assert.equal(serving.status, 0, serving.stderr)
    assert.equal(
      (JSON.parse(serving.stdout) as { works: number }).works,
      (await everyWork((params) => call(socketPath(home), 'work.list', params))).length,
      'the copy has the Works the Host lists',
    )

    const copied = tree(report.path)
    assert.deepEqual(
      copied.filter((entry) => /backup.*\/|daily|older|credentials|accounts|auth\.json|token|login|outside|itself|system-|cookies/.test(entry)),
      [],
    )
    const files = copied.map((entry) => join(report.path, entry.split(' ')[0]!)).filter((path) => lstatSync(path).isFile())
    assert.deepEqual(
      files.filter((path) => /token-one|made-up-login/.test(readFileSync(path, 'utf8'))),
      [],
    )
    const scheduled = join(report.path, 'projects', 'repo', 'scheduled-watch')
    assert.ok(existsSync(scheduled) && lstatSync(scheduled).isSymbolicLink(), 'a target copied through schedules keeps its link')
    assert.equal(realpathSync(scheduled), join(realpathSync(report.path), 'schedules', 'watch.json'))
    assert.deepEqual(
      report.leftOut,
      ['itself', 'login', 'logins', 'older', 'outside', 'same-login', 'same-token', 'system-muse-0123-AbC123', 'system-trial-AbC123', 'token'].map(
        (name) => `projects/repo/${name}`,
      ),
    )
    for (const link of ['alias', 'data/again']) {
      const made = join(report.path, 'projects', 'repo', link)
      assert.ok(lstatSync(made).isSymbolicLink() && !isAbsolute(readlinkSync(made)), link)
      assert.equal(realpathSync(made), join(realpathSync(report.path), 'projects', 'repo', 'data'), link)
    }
    assert.equal(copied.filter((entry) => entry.includes('note.txt')).length, 1, 'the file is there once')
    for (const file of ['cordis.patch.yml', 'projects/repo/memory.md', 'projects/repo/schedules/watch/1.yml', 'schedules/watch.json']) {
      assert.equal(readFileSync(join(report.path, file), 'utf8'), readFileSync(join(home, file), 'utf8'), file)
    }

    // Restored by the documented steps: the content of one backup, copied into an empty home.
    const restored = join(dir, 'restored')
    mkdirSync(restored, { mode: 0o700 })
    const second = JSON.parse(cold.stdout) as { path: string; works: number; artifacts: number }
    cpSync(second.path, restored, { recursive: true })
    await serve(t, restored)
    const listed = await everyWork((params) => call(socketPath(restored), 'work.list', params))
    assert.deepEqual([listed.length, second.works], [1, 1])
    const first = listed[0]!.id
    assert.notEqual(first, done.id)
    assert.deepEqual(
      listed,
      (await everyWork((params) => call(socketPath(home), 'work.list', params))).filter((work) => work.id === first),
    )
    const view = await call(socketPath(restored), 'work.show', { work: first })
    assert.deepEqual(JSON.parse((await call(socketPath(restored), 'artifact.read', { artifact: view.task })).text).title, 'Add sum first.')
  })

  test('a Firing between the copies of the Schedule state and of the store has its Work after a restore, also when its Question and its Schedule are edited before the backup ends', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home } = site(t, [{ ref: 'claude-code/1', tokenRef: 'TOKEN', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'] }])
    const signIn = (home: string) => writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
    signIn(home)
    const name = `watch-${RUN}`
    const at = '2199-01-01'
    const settings = join(home, 'cordis.patch.yml')
    const rows = JSON.parse(readFileSync(settings, 'utf8')) as object[]
    const declare = (more: object) =>
      writeFileSync(
        settings,
        JSON.stringify([...rows, { id: 'schedule', config: { schedules: [{ name, project: 'repo', workflow: 'brainstorm', at, ...more }] } }]),
      )
    declare({})
    mkdirSync(join(home, 'projects', 'repo', 'schedules', name), { recursive: true })
    const ask = (goal: string) => writeFileSync(join(home, 'projects', 'repo', 'schedules', name, '1.yml'), JSON.stringify({ title: 'What is new?', goal }))
    ask('Say what is new.')
    // Due already, so the Schedule fires as soon as a Host serves.
    mkdirSync(join(home, 'schedules'))
    writeFileSync(join(home, 'schedules', `${name}.json`), JSON.stringify({ next: 0, at, nextAt: '2026-01-01T00:00:00.000Z' }))
    new DatabaseSync(join(home, 'state.sqlite')).close()
    const fired = async (home: string) => {
      let schedule: Result<'host.status'>['schedules'][number] | undefined
      for (const end = Date.now() + 30_000; Date.now() < end && !schedule?.reason; await new Promise((wake) => setTimeout(wake, 50))) {
        schedule = (await call(socketPath(home), 'host.status', {})).schedules[0]
        if (schedule?.last) return schedule.last.work
      }
      throw new Error(`the Schedule did not fire: ${JSON.stringify(schedule)}`)
    }

    const running = await heldBackup(t, dir, home, { state: true })
    const host = await serve(t, home)
    const work = await fired(home)
    // One Host at a time runs the Work of that ID.
    host.kill('SIGTERM')
    await exited(host)
    await running.next()
    ask('Say what is new since then.')
    declare({ tier: 'economy' })
    const { path } = JSON.parse(await running.goOn()) as { path: string }

    const restored = join(dir, 'restored')
    cpSync(path, restored, { recursive: true })
    signIn(restored)
    await serve(t, restored)
    assert.equal(await fired(restored), work)
    assert.deepEqual(
      (await everyWork((params) => call(socketPath(restored), 'work.list', params))).map(({ id }) => id),
      [work],
      'the Work the state names is in the store, once',
    )
    assert.equal(JSON.parse(readFileSync(join(restored, 'schedules', `${name}.json`), 'utf8')).next, 1, 'the next Firing has a key of its own')
  })

  test('a backup keeps each file its own when others are saved by rename meanwhile, holds no login that is linked or moved, and the documented restore puts it back', async (t) => {
    const user = realpathSync(mkdtempSync(join(tmpdir(), 'system-saved-')))
    t.after(() => rmSync(user, { recursive: true, force: true }))
    const home = join(user, 'a home')
    const notes = join(home, 'projects', 'repo')
    for (const directory of [
      notes,
      join(home, 'projects', 'account'),
      join(home, 'projects', 'signed'),
      join(home, 'schedules'),
      join(home, 'attachments'),
      join(home, 'projects', 'taken'),
      join(home, 'accounts', 'codex', '1'),
    ])
      mkdirSync(directory, { recursive: true })
    new DatabaseSync(join(home, 'state.sqlite')).close()
    for (const name of ['a', 'm', 'y', 'z']) writeFileSync(join(notes, `${name}.txt`), `${name} old`)
    writeFileSync(join(notes, 'pair-1'), 'two names')
    linkSync(join(notes, 'pair-1'), join(notes, 'pair-2'))
    for (const name of ['b', 'x']) {
      writeFileSync(join(notes, `${name}-1`), `${name} old`)
      linkSync(join(notes, `${name}-1`), join(notes, `${name}-2`))
    }
    writeFileSync(join(home, 'reports.yml'), '[]\n')
    writeFileSync(join(home, '.credentials.yaml'), 'a login')
    writeFileSync(join(home, 'accounts', 'codex', '1', 'auth.json'), 'a login')
    // The one hard link of a login that is saved meanwhile, and a login with one name, in an Account directory among the projects.
    linkSync(join(home, '.credentials.yaml'), join(notes, 'token'))
    // One in the Schedule state, which is copied before the store.
    writeFileSync(join(home, 'accounts', 'codex', '1', 'state-key'), 'a login')
    linkSync(join(home, 'accounts', 'codex', '1', 'state-key'), join(home, 'schedules', 'linked'))
    writeFileSync(join(home, 'schedules', 'state.json'), '{}')
    writeFileSync(join(home, 'projects', 'account', 'auth.json'), 'a login')
    symlinkSync(join(home, 'projects', 'account'), join(home, 'accounts', 'codex', '2'))
    // A login that is one file among the notes.
    writeFileSync(join(notes, 'secret'), 'a login')
    symlinkSync(join(notes, 'secret'), join(home, 'accounts', 'codex', '1', 'secret'))
    // Where a login is first saved, and the login that gets its first hard link, both meanwhile.
    symlinkSync(join(home, 'projects', 'signed'), join(home, 'accounts', 'codex', '3'))
    writeFileSync(join(home, 'accounts', 'codex', '1', 'key'), 'a login')
    // Logins with one name that are moved into a copied entry meanwhile.
    for (const name of ['moved', 'early', 'later']) writeFileSync(join(home, 'accounts', 'codex', '1', name), 'a login')
    // As in a home in use, a path of the logins has changed after it was made, and a file made from now on is younger than the
    // login it replaces: the clock of a file system moves in steps, of no fixed length.
    // The memory file system in which a contained Check runs tells 0 for the time of birth: there the number of a login is enough.
    const { birthtimeNs: born, ctimeNs: made } = statSync(join(home, 'accounts', 'codex', '1', 'auth.json'), { bigint: true })
    const birthsKnown = born !== 0n
    for (const deadline = Date.now() + 60_000; ; ) {
      chmodSync(join(home, 'accounts'), 0o700)
      const { birthtimeNs, ctimeNs } = statSync(join(home, 'accounts'), { bigint: true })
      if (ctimeNs !== birthtimeNs && ctimeNs > made) break
      assert.ok(Date.now() < deadline, 'the file system tells no time of birth, or its clock stands still')
      await new Promise((done) => setTimeout(done, 5))
    }

    /** A backup during which `act` runs, once `m.txt` is copied; `first` runs before it. */
    const during = async (act: string, first = '') => {
      const saves = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const [home, notes] = ${JSON.stringify([home, notes])}
const copy = fs.copyFileSync
function save(path, text) {
  fs.writeFileSync(path + '.new', text)
  fs.renameSync(path + '.new', path)
}
function reuse(freed, freedText, path, text) {
  const { ino } = fs.lstatSync(freed)
  save(freed, freedText)
  const made = []
  do {
    made.push(freed + '.' + made.length)
    fs.writeFileSync(made.at(-1), text)
  } while (fs.lstatSync(made.at(-1)).ino !== ino && made.length < 1000)
  if (fs.lstatSync(made.at(-1)).ino !== ino) console.error('no inode number was used again for ' + path)
  fs.renameSync(made.pop(), path)
  for (const file of made) fs.rmSync(file)
}
fs.copyFileSync = (from, to, mode) => {
  copy(from, to, mode)
  if (from === notes + '/m.txt') act()
}
function act() {
  ${act}
}
${first}
syncBuiltinESMExports()`
      const run = await execute(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(saves)}`, launcher, 'backup'], environment(home))
      assert.equal(run.status, 0, run.stderr)
      // A file system that gives no number twice (APFS) shows nothing of this fault.
      if (run.stderr) t.diagnostic(run.stderr)
      return { ...(JSON.parse(run.stdout) as { path: string; leftOut: string[] }), stderr: run.stderr }
    }
    /** Has `act` run once the Schedule state is copied, before any other file is. */
    const afterState = (act: string) => `const copyNext = fs.copyFileSync
fs.copyFileSync = (from, ...rest) => {
  copyNext(from, ...rest)
  if (from !== home + '/schedules/state.json') return
  ${act}
}
`
    /** Has `act` run before the attachments are copied: the first `chmodSync` follows the copy of the store. */
    const afterStore = (act: string) => `const chmod = fs.chmodSync
fs.chmodSync = (...args) => {
  chmod(...args)
  fs.chmodSync = chmod
  syncBuiltinESMExports()
  ${act}
}
`
    // Files are saved by rename: `z.txt` gets the inode number `a.txt` had, `x-1` that of `b-1`, and `y.txt` that of a login.
    const report = await during(
      `save(home + '/.credentials.yaml', 'a login')
  reuse(notes + '/a.txt', 'a new', notes + '/z.txt', 'z new')
  fs.rmSync(notes + '/b-2')
  reuse(notes + '/b-1', 'b new', notes + '/x-1', 'x new')
  fs.rmSync(notes + '/x-2')
  fs.linkSync(notes + '/x-1', notes + '/x-2')
  reuse(home + '/accounts/codex/1/auth.json', 'a login', notes + '/y.txt', 'y new')
  fs.writeFileSync(home + '/projects/signed/auth.json', 'a login')
  fs.linkSync(home + '/accounts/codex/1/key', home + '/projects/taken/key')
  fs.renameSync(home + '/accounts/codex/1/moved', home + '/projects/taken/moved')
  fs.renameSync(notes + '/secret', home + '/projects/taken/secret.bak')
  save(notes + '/secret', 'a login')`,
      afterState(`fs.renameSync(home + '/accounts/codex/1/early', home + '/projects/taken/early')
  fs.writeFileSync(home + '/accounts/codex/1/fresh', 'a login')
  fs.linkSync(home + '/accounts/codex/1/fresh', home + '/projects/taken/fresh')`) +
        afterStore(`fs.writeFileSync(home + '/accounts/codex/1/last', 'a login')
  fs.linkSync(home + '/accounts/codex/1/last', home + '/attachments/last')`),
    )
    // Each of the three can miss its number alone, and only that of `y.txt` was a login's.
    const yKept = birthsKnown || report.stderr.includes(`used again for ${notes}/y.txt`)
    const copied = (name: string) => readFileSync(join(report.path, 'projects', 'repo', name), 'utf8')
    assert.deepEqual(
      report.leftOut,
      [
        'attachments/last',
        'projects/account/auth.json',
        'projects/repo/secret',
        'projects/repo/token',
        ...(yKept ? [] : ['projects/repo/y.txt']),
        'projects/signed/auth.json',
        'projects/taken/early',
        'projects/taken/fresh',
        'projects/taken/key',
        'projects/taken/moved',
        'projects/taken/secret.bak',
        'schedules/linked',
      ],
      'the logins, and no note',
    )
    assert.deepEqual(['a.txt', 'b-1', 'm.txt', 'x-1', 'z.txt'].map(copied), ['a old', 'b old', 'm old', 'x new', 'z new'])
    if (yKept) assert.equal(copied('y.txt'), 'y new')
    const pair = ['pair-1', 'pair-2'].map((name) => statSync(join(report.path, 'projects', 'repo', name)).ino)
    assert.equal(pair[0], pair[1], 'two names of one file stay one')

    // Where the time of birth is not known, Node gives the time of the last change for it, which a rename moves. And the
    // credentials are a link here, which is made to lead to another file of the home meanwhile.
    for (const name of ['one', 'two']) writeFileSync(join(notes, name), 'a login')
    rmSync(join(home, '.credentials.yaml'))
    symlinkSync(join(notes, 'one'), join(home, '.credentials.yaml'))
    const { leftOut } = await during(
      `fs.renameSync(home + '/accounts/codex/1/later', home + '/projects/taken/later')`,
      `${afterState(`fs.rmSync(home + '/.credentials.yaml')
  fs.symlinkSync(notes + '/two', home + '/.credentials.yaml')`)}for (const name of ['statSync', 'lstatSync']) {
    const look = fs[name]
    fs[name] = (...args) => {
      const stat = look(...args)
      if (stat) { stat.birthtimeMs = stat.ctimeMs; stat.birthtimeNs = stat.ctimeNs }
      return stat
    }
  }`,
    )
    assert.ok(leftOut.includes('projects/taken/later'), 'a file with the number of a login counts as the login')
    for (const name of ['one', 'two']) assert.ok(leftOut.includes(`projects/repo/${name}`), `the credentials led to ${name}`)

    // The block of the page on a restore: on this home, whose path is relative, has a space and ends in a slash, and then on
    // the default home, without the variable.
    const restorePage = readFileSync(resolve(import.meta.dirname, '../../../docs/operations/restore-a-backup.md'), 'utf8')
    const block = /```sh\n([^`]*nothing was moved[^`]*)```/.exec(restorePage)![1]!
    const usual = join(user, '.system')
    // One backup in each place, told apart by a file; one that is in both, and one that is whole in the earlier place alone.
    const time = report.path.slice(join(home, 'backups/').length)
    const places = [
      [`backups/before-update/${time}`, 'below'],
      ['-backups/earlier', 'earlier'],
      ['-backups/before-update/earlier', 'earlier, below'],
      [`-backups/${time}`, 'not this one'],
      ['-backups/half', 'whole'],
    ] as const
    for (const [place, text] of places) {
      const copy = place.startsWith('-') ? `${home}${place}` : join(home, place)
      cpSync(report.path, copy, { recursive: true, verbatimSymlinks: true })
      writeFileSync(join(copy, 'reports.yml'), text)
    }
    mkdirSync(join(home, 'backups', 'half'))
    cpSync(join(report.path, 'backup.json'), join(home, 'backups', 'half', 'backup.json'))
    for (const [at, variables] of [
      [home, { SYSTEM_HOME: 'a home/', CDPATH: '.' }],
      [usual, { SYSTEM_HOME: undefined }],
    ] as const) {
      if (at === usual) for (const end of ['', '-backups']) renameSync(`${home}${end}`, `${usual}${end}`)
      const restore = (time: string) =>
        execute('sh', ['-c', `cd "$HOME" &&\n${block.replaceAll('<time>', time)}`], { ...process.env, HOME: user, ...variables })
      writeFileSync(join(at, 'reports.yml'), 'later')
      const before = tree(at)
      const kept = () => [tree(join(at, 'backups')), tree(`${at}-backups`)]
      const copies = kept()
      const none = await restore('none')
      assert.equal(none.status, 1, none.stderr)
      assert.match(none.stderr, /nothing was moved/)
      assert.deepEqual([tree(at), existsSync(`${at}-replaced`)], [before, false], 'without the backup nothing is moved')
      for (const [name, text] of [
        [time, '[]\n'],
        [`before-update/${time}`, 'below'],
        ['earlier', 'earlier'],
        ['before-update/earlier', 'earlier, below'],
        ['half', 'whole'],
      ] as const) {
        writeFileSync(join(at, 'reports.yml'), 'later')
        const restored = await restore(name)
        assert.equal(restored.status, 0, restored.stderr)
        assert.equal(readFileSync(join(at, 'reports.yml'), 'utf8'), text, name)
        const [replaced] = readdirSync(`${at}-replaced`)
        assert.equal(readFileSync(join(`${at}-replaced`, replaced!, 'reports.yml'), 'utf8'), 'later', 'the file it replaces is set aside')
        assert.deepEqual(kept(), copies, 'both places are as they were')
        // The directory is named by the second.
        rmSync(`${at}-replaced`, { recursive: true })
      }
    }

    // The block that copies the store beside a serving Host, for a user whose files others may read.
    const copyPage = readFileSync(resolve(import.meta.dirname, '../../../docs/operations/open-a-copy-of-the-store.md'), 'utf8')
    const beside = /```sh\n([^`]*require\("node:sqlite"\)[^`]*)```/.exec(copyPage)![1]!
    const env = { ...process.env, HOME: user, TMPDIR: user, PATH: `${dirname(process.execPath)}:${process.env.PATH}` }
    const taken = await execute('sh', ['-c', `umask 022\n${beside}`], env)
    assert.equal(taken.status, 0, taken.stderr)
    assert.ok(existsSync(join(taken.stdout.trim(), 'state.sqlite')), taken.stdout)
    assert.equal(statSync(taken.stdout.trim()).mode & 0o777, 0o700, 'only the user can read the copy')
  })

  type StoredRecord = { events: ({ type: string; at: string } & Record<string, unknown>)[] }
  function inStore<T>(home: string, use: (store: DatabaseSync) => T): T {
    const store = new DatabaseSync(join(home, 'state.sqlite'))
    try {
      return use(store)
    } finally {
      store.close()
    }
  }
  const storedRecord = (home: string, work: string) =>
    inStore(home, (store) => JSON.parse(String(store.prepare('SELECT value FROM u_system_work_work WHERE key = ?').get(work)!.value)) as StoredRecord)
  const storeRecord = (home: string, work: string, record: StoredRecord) =>
    inStore(
      home,
      (store) => void assert.equal(store.prepare('UPDATE u_system_work_work SET value = ? WHERE key = ?').run(JSON.stringify(record), work).changes, 1),
    )
  /** Every object with one field more. The keys of `workflow.task` are the names of a Task's fields, so that map itself takes none. */
  function withLaterFields(value: unknown, names = false): unknown {
    if (Array.isArray(value)) return value.map((one) => withLaterFields(one))
    if (typeof value !== 'object' || value === null) return value
    const fields = Object.entries(value).map(([key, one]) => [key, withLaterFields(one, key === 'task' && typeof one === 'object')])
    return Object.fromEntries(names ? fields : [...fields, ['addedLater', 'kept']])
  }

  test('a Host opens the store and the settings of the previous release: its Works, Attempts, Verdicts and Artifacts read as that release answered, also of an Account whose row is gone, the patch of that row is named, and the Work it left running goes on', {
    timeout: 300_000,
  }, async (t) => {
    const { home } = site(t, [{ ref: 'claude-code/3', tokenRef: 'TOKEN', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'] }], 1, true)
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
    // Made by `make.ts` beside it, which also wrote down what the release answers on it.
    const store = resolve(import.meta.dirname, 'fixtures', 'previous-release')
    for (const name of ['state.sqlite', 'attachments']) cpSync(join(store, name), join(home, name), { recursive: true })
    type View = Result<'work.show'>
    const { ended, running, key, pullRequests, artifacts } = JSON.parse(readFileSync(join(store, 'expected.json'), 'utf8')) as {
      ended: View[]
      running: View
      key: string
      pullRequests: object[]
      artifacts: Record<string, { kind: string; text: string }>
    }
    // A release that kept findings has tables for them, and marks that it wrote with them.
    const research = ended.find(({ workflow }) => workflow.id === 'research')!
    const mark = { at: '2026-12-01T08:30:00.000Z', to: 'findings' }
    inStore(home, (store) => {
      for (const table of ['system_research_findings', 'system_research_insights', 'system_research_pending', 'system_evolution_runs'])
        store.exec(`CREATE TABLE IF NOT EXISTS "u_${table}" (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT`)
      store.exec("INSERT OR IGNORE INTO units (name, version) VALUES ('system_evolution', 1)")
      store.prepare('INSERT INTO u_system_research_handled (key, value) VALUES (?, ?)').run(research.id, JSON.stringify(mark))
    })
    // The stand-in `gh` holds the pull requests the release left, so that a view reads their state from it.
    updateState(join(home, 'github.json'), (state) => void (state.prs = pullRequests))
    // A row that the Profile no longer has: its patch is still in the settings, and an ended Work was carried by its Account.
    const gone = 'deepseek-website'
    const path = join(home, 'cordis.patch.yml')
    const patches = (JSON.parse(readFileSync(path, 'utf8')) as object[]).map((patch) => `- ${JSON.stringify(patch)}\n`).join('')
    writeFileSync(path, `${patches}- id: ${gone}\n  config:\n    accounts: []\n`)
    const carried = ended.find((work) => work.workflow.id === 'brainstorm')!
    const byGone = <T extends object>(one: T): T => ('worker' in one ? { ...one, worker: `${gone}/1` } : one)
    const before = storedRecord(home, carried.id)
    storeRecord(home, carried.id, { ...before, events: before.events.map(byGone) })
    carried.steps = carried.steps.map((step) => ({ ...step, attempts: step.attempts.map(byGone) }))
    // A newer release wrote fields that no schema here names, on each record, event and object of an ended and of the unfinished Work.
    const written = [ended[0]!.id, running.id].map((id) => ({ id, record: withLaterFields(storedRecord(home, id)) as StoredRecord }))
    for (const { id, record } of written) storeRecord(home, id, record)
    const host = await serve(t, home)
    let settings: Result<'host.status'>['settings']
    await until(
      async () => (settings = (await call(socketPath(home), 'host.status', {})).settings)?.reason,
      'a reason for the patch that reaches no row',
      30_000,
    )
    assert.deepEqual(settings, { pendingRestart: [], reason: `cordis.patch.yml: patch: entry "${gone}" not found` })

    const listed = await everyWork((params) => call(socketPath(home), 'work.list', params))
    assert.deepEqual(
      listed.map((work) => work.id),
      [running, ...ended.toReversed()].map((work) => work.id),
      'no Work is lost',
    )
    // A view may say more than the release did, never less or something else; `events` in it shows that nothing was added to the record.
    for (const old of ended) assert.partialDeepStrictEqual(await call(socketPath(home), 'work.show', { work: old.id }), old)
    const attempts = carried.steps.flatMap((step) => step.attempts)
    const { workers } = await call(socketPath(home), 'work.report', {})
    const { byStatus, ...figures } = workers.find(({ worker }) => worker === `${gone}/1`)!
    assert.deepEqual([figures.attempts, byStatus], [attempts.length, { succeeded: attempts.length }], 'its Account is in the report')
    for (const [artifact, old] of Object.entries(artifacts))
      assert.partialDeepStrictEqual(await call(socketPath(home), 'artifact.read', { artifact }), old, artifact)
    const again = await call(socketPath(home), 'work.submit', { workflow: 'brainstorm', project: 'repo', task: JSON.parse(artifacts[running.task]!.text), key })
    assert.deepEqual([again.work, again.duplicate], [running.id, true], 'a request sent again finds its Work')
    const result = await call(socketPath(home), 'research.show', { work: research.id })
    assert.deepEqual([result.status, result.reason, result.task, result.handled], [research.status, research.reason, research.task, mark])
    assert.deepEqual(
      (await call(socketPath(home), 'research.list', { handled: 'yes' })).results.map(({ work, handled }) => [work, handled]),
      [[research.id, mark]],
    )
    for (const name of ['evolution.list', 'research.findings', 'no.such'])
      await assert.rejects(request(socketPath(home), name, {}), { code: 'unknown_operation', message: new RegExp(`^unknown operation ${name};`) })

    const view = await finished(home, running.id)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.partialDeepStrictEqual(
      view.steps,
      running.steps.map((step) => ({ ...step, state: 'succeeded' })),
      'the stopped Attempt keeps what it recorded',
    )
    assert.deepEqual(
      view.steps.map((step) => step.attempts.map((attempt) => [attempt.id, attempt.status, attempt.worker])),
      [
        [[`${running.id}.idea-a.1`, 'succeeded', 'claude-code/1']],
        [[`${running.id}.idea-b.1`, 'succeeded', 'claude-code/1']],
        [
          [`${running.id}.synthesis.1`, 'cancelled', 'claude-code/2'],
          [`${running.id}.synthesis.2`, 'succeeded', 'claude-code/3'],
        ],
      ],
      'what was finished is not done again',
    )
    assert.equal(
      (await call(socketPath(home), 'artifact.read', { artifact: view.result! })).text,
      artifacts[ended[2]!.result!]!.text,
      'both choices were given the same text',
    )

    // What was read is written back with what the newer release added: the Work went on, and each old event is as it was.
    host.kill('SIGTERM')
    await exited(host)
    for (const { id, record } of written) {
      const after = storedRecord(home, id)
      assert.deepEqual({ ...after, events: after.events.slice(0, record.events.length) }, record, id)
    }
    assert.ok(storedRecord(home, running.id).events.length > written[1]!.record.events.length, 'the unfinished Work was written again')

    // An event of an unknown type is what an older release may not ignore.
    const unknown = storedRecord(home, running.id)
    storeRecord(home, running.id, { ...unknown, events: [...unknown.events, { type: 'later-event', at: unknown.events.at(-1)!.at }] })
    await assert.rejects(
      serve(t, home),
      new RegExp(`the Host exited with 1: [^]*domain 'system_work': stored record '${running.id}' in table 'work' does not match its schema`),
    )
  })

  test('a finished Work whose Workflow this release no longer has is listed, shown and reported, and its texts are read', { timeout: 300_000 }, async (t) => {
    const { home } = site(t)
    // The store of a Host that still had `attest`, after one such Work: one quotation, of an address that is not public.
    // The prompt of its Attempt is left out, for it names a directory of the machine that made it.
    cpSync(resolve(import.meta.dirname, 'fixtures', 'attest-store'), home, { recursive: true })
    const id = 'w-9da078caa5922102'
    const before = storedRecord(home, id)
    await serve(t, home)
    assert.equal('attest' in workflows, false)

    const [title, admittedAt] = ['Check a report on prices.', '2026-12-29T21:13:00.089Z']
    assert.deepEqual(await call(socketPath(home), 'work.list', {}), { works: [{ id, status: 'succeeded', title, workflow: 'attest', admittedAt }] })
    const view = await call(socketPath(home), 'work.show', { work: id })
    assert.deepEqual([view.status, view.workflow, view.integration, view.events], ['succeeded', { id: 'attest', version: 2 }, { state: 'none' }, 6])
    assert.deepEqual(
      view.steps.map((step) => [step.id, step.state, step.attempts.map((attempt) => attempt.worker)]),
      [
        ['attest', 'succeeded', ['claude-code/1']],
        ['citations', 'succeeded', ['citations/gate']],
      ],
    )
    const text = async (artifact: string) => (await call(socketPath(home), 'artifact.read', { artifact })).text
    const result = await text(view.result!)
    assert.ok(result.startsWith('1 claim is supported.\n\nPrices fell in May.\n\n> Prices fell in May.\n\nSource: http://127.0.0.1/prices\n\n---\n'), result)
    assert.match(result, /of step attest, sha256 [0-9a-f]{64}: no verdict\n1 quotations: 0 found, 0 not found, 1 not opened, 0 without a source\./)
    assert.equal(JSON.parse(await text(view.task)).title, title)

    const report = await call(socketPath(home), 'work.report', {})
    assert.deepEqual(report.works, { total: 1, byWorkflow: { attest: 1 }, byStatus: { succeeded: 1, failed: 0, cancelled: 0, running: 0 } })
    assert.deepEqual(
      report.workflows!.map(({ workflow, works, outputTokens }) => [workflow, works, outputTokens]),
      [['attest', 1, 50]],
    )
    assert.deepEqual(storedRecord(home, id), before, 'what is stored is not rewritten')
  })

  test('a backup refuses a damaged attachment, a damaged store, a second run of its home or into its destination and a destination that is not closed to others, keeps the newest n, and removes only what it made and can', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home, repo } = site(t)
    const host = await serve(t, home)
    const view = await finished(home, (await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum with a test.', adds) })).work)
    const { text } = await call(socketPath(home), 'artifact.read', { artifact: view.task })
    host.kill('SIGTERM')
    await exited(host)
    symlinkSync('missing-schedule-state', join(home, 'schedules'))
    mkdirSync(join(home, 'projects'), { recursive: true })
    writeFileSync(join(home, 'projects', 'note.txt'), 'a note')
    symlinkSync('note.txt', join(home, 'projects', 'alias'))
    const to = join(dir, "it's copies")
    // What looks like a backup and is none: by its manifest, by a store that is missing, and by a store that is a link.
    const manifest = { made: 'system backup', home, at: '2000-01-01T00:00:00.000Z', works: 1, artifacts: 1, bytes: 1 }
    const others = ['2000-01-01T00-00-00.000Z', '2000-01-01T00-00-00.001Z', '2000-01-01T00-00-00.002Z']
    for (const [index, name] of others.entries()) {
      mkdirSync(join(to, name), { recursive: true })
      writeFileSync(join(to, name, 'backup.json'), JSON.stringify(index === 0 ? { made: manifest.made, home } : manifest))
    }
    writeFileSync(join(to, others[0]!, 'state.sqlite'), '')
    symlinkSync('backup.json', join(to, others[2]!, 'state.sqlite'))
    const operatorDirectory = '.system-backup-partial-notes'
    mkdirSync(join(to, operatorDirectory))
    writeFileSync(join(to, operatorDirectory, 'note.txt'), 'keep this')
    // What a killed run leaves.
    mkdirSync(join(to, '.system-backup-partial-2000-01-02T00-00-00.000Z'))
    /** A backup into `to` for which `change` was made to `fs`, as an odd disk or another user would. */
    const altered = (change: string, keep: number) =>
      execute(
        process.execPath,
        [
          '--import',
          `data:text/javascript,${encodeURIComponent(`import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const real = { ...fs }
const fail = (code, syscall) => { throw Object.assign(new Error(code + ': ' + syscall), { code, syscall }) }
${change}
syncBuiltinESMExports()`)}`,
          launcher,
          'backup',
          '--to',
          to,
          '--keep',
          String(keep),
        ],
        environment(home),
      )
    const run = async (keep: number, change = '', said = '') => {
      const result = await altered(change, keep)
      assert.equal(result.status, 0, result.stderr)
      assert.ok(said === '' ? result.stderr === '' : result.stderr.includes(said) && result.stderr.trim().split('\n').length === 1, result.stderr)
      const report = JSON.parse(result.stdout) as { path: string; leftOut: string[] }
      assert.deepEqual(report.leftOut, ['schedules'], 'a broken entry is named; an absent entry is not')
      assert.equal(existsSync(join(report.path, 'schedules')), false)
      return report.path.slice(to.length + 1)
    }
    const untouched = tree(to)
    for (const mode of [0o720, 0o702]) {
      chmodSync(to, mode)
      const open = await backup(home, '--to', to)
      assert.deepEqual([open.status, open.stdout, tree(to)], [1, '', untouched], open.stderr)
      const close = /chmod go-w '.*'(?=[;\n])/.exec(open.stderr)
      assert.ok(close, open.stderr)
      assert.equal((await execute('sh', ['-c', close[0]])).status, 0)
      assert.equal(statSync(to).mode & 0o777, 0o700, 'the command it names closes the directory')
    }
    const foreign = await backup(home, '--to', '/usr')
    assert.equal(foreign.status, 1)
    assert.match(foreign.stderr, /^host backup: \/usr belongs to another user: .*mkdir -m 700.*\n$/)
    const first = await run(2)
    assert.ok(existsSync(join(to, operatorDirectory, 'note.txt')), 'the operator directory stays')
    assert.equal(readFileSync(join(to, operatorDirectory, 'note.txt'), 'utf8'), 'keep this')
    const index = join(to, first, 'backup.json')
    const { release, ...earlier } = JSON.parse(readFileSync(index, 'utf8')) as Record<string, unknown>
    assert.equal(release, git(import.meta.dirname, 'rev-parse', 'HEAD'), 'the commit of the code that made it')
    // One that an earlier release made does not name it, and counts all the same: it is shared with and pruned.
    writeFileSync(index, JSON.stringify(earlier))
    const second = await run(2)
    const inode = (name: string) => statSync(join(to, name, attachment(text))).ino
    assert.equal(inode(second), inode(first), 'an unchanged attachment is shared with the previous backup')
    assert.notEqual(inode(second), statSync(join(home, attachment(text))).ino, 'and never with the live home')
    // A copy that went bad is not shared: the next one takes the bytes of the live home.
    chmodSync(join(to, second, attachment(text)), 0o600)
    writeFileSync(join(to, second, attachment(text)), 'rot')
    const third = await run(2)
    // In the home a backup goes into `backups/` alone, whatever link leads elsewhere.
    mkdirSync(join(home, 'backups'), { mode: 0o700 })
    symlinkSync('../projects', join(home, 'backups', 'aside'))
    symlinkSync(join(home, 'projects'), join(dir, 'into'))
    symlinkSync(join(home, 'projects', 'gone'), join(dir, 'nowhere'))
    const lived = tree(home)
    for (const refused of [
      home,
      ...['projects/x', 'accounts/x', 'attachments/x', 'backups-2', 'backups/../x', 'backups/aside', 'backups/aside/x'].map((name) => `${home}/${name}`),
      ...['into/x', 'nowhere', 'nowhere/x'].map((name) => join(dir, name)),
    ]) {
      const inside = await backup(home, '--to', refused)
      assert.deepEqual([inside.status, inside.stdout, tree(home)], [1, '', lived], `${refused}: ${inside.stderr}`)
      assert.match(inside.stderr, /^host backup: .*\/backups\/.*\n$/, refused)
    }
    // Each destination there is pruned alone, and holds no backup of another: also not through an entry that leads to them.
    const made = async (...args: string[]) => {
      const run = await backup(home, ...args)
      assert.equal(run.status, 0, run.stderr)
      return JSON.parse(run.stdout) as { path: string; leftOut: string[] }
    }
    const daily = ['--to', join(home, 'backups', 'daily'), '--keep', '1']
    const { path: day } = await made(...daily)
    await made('--keep', '1')
    const { path: newestHere } = await made('--keep', '1')
    const directories = () => readdirSync(join(home, 'backups')).filter((name) => !backupLockFiles.includes(name))
    assert.deepEqual([directories().sort(), existsSync(day)], [[newestHere.slice(join(home, 'backups/').length), 'aside', 'daily'], true])
    rmSync(join(home, 'schedules'))
    symlinkSync('backups', join(home, 'schedules'))
    const { path: led, leftOut } = await made(...daily)
    assert.deepEqual([leftOut, existsSync(join(led, 'schedules')), existsSync(day), existsSync(newestHere)], [['schedules'], false, false, true])
    rmSync(join(home, 'schedules'))
    symlinkSync('missing-schedule-state', join(home, 'schedules'))
    rmSync(join(home, 'backups'), { recursive: true })
    assert.deepEqual(
      readdirSync(to).sort(),
      [operatorDirectory, ...others, second, third, ...backupLockFiles],
      'the oldest one only is removed, and a directory the command did not make stays',
    )
    const beside = readdirSync(dir).sort()
    const around = await backup(home, '--to', dir)
    assert.deepEqual([around.status, readdirSync(dir).sort()], [1, beside], around.stderr)
    assert.match(around.stderr, /contains the Host home/)

    // Another home into the same destination: neither shares with nor prunes the backups of this one.
    const other = join(dir, 'other')
    cpSync(home, other, { recursive: true })
    const theirs = (JSON.parse((await backup(other, '--to', to)).stdout) as { path: string }).path.slice(to.length + 1)
    assert.notEqual(inode(theirs), inode(third))
    const last = await run(1)
    assert.deepEqual(readdirSync(to).sort(), [operatorDirectory, ...others, theirs, last, ...backupLockFiles])

    // An older backup that cannot be deleted costs neither this run nor the next one its copy.
    const partial = '.system-backup-partial-'
    const stuck = join('attachments', 'v1', 'files')
    chmodSync(join(to, last, stuck), 0o500)
    let newest: string
    try {
      for (const _ of ['this run', 'the next one']) newest = await run(1, '', `host backup: could not remove ${join(to, partial + last)}: `)
      assert.deepEqual(readdirSync(to).sort(), [partial + last, operatorDirectory, ...others, theirs, newest!, ...backupLockFiles])
    } finally {
      chmodSync(join(to, existsSync(join(to, last)) ? last : partial + last, stuck), 0o700)
    }
    // One that cannot even be renamed, such as a mount point, keeps its name; it goes once it can.
    const held = newest!
    await run(
      1,
      `fs.renameSync = (from, to) => from.endsWith(${JSON.stringify(held)}) ? fail('EBUSY', 'rename') : real.renameSync(from, to)`,
      `host backup: could not remove ${join(to, held)}: EBUSY`,
    )
    assert.ok(existsSync(join(to, held, 'backup.json')))
    // One that another user owns is no backup of this one.
    const strange = await run(1)
    assert.equal(existsSync(join(to, held)), false)
    const own = await run(
      1,
      `fs.lstatSync = (path, ...rest) => {
  const stat = real.lstatSync(path, ...rest)
  if (String(path).endsWith(${JSON.stringify(strange)})) stat.uid += 1
  return stat
}`,
    )
    assert.deepEqual(readdirSync(to).sort(), [operatorDirectory, ...others, theirs, strange, own, ...backupLockFiles])

    const lock = await acquireLock(home, 'Host backup')
    const refused = await backup(home, '--to', join(dir, 'elsewhere'))
    await lock.release()
    assert.equal(refused.status, 3, refused.stderr)
    assert.match(refused.stderr, /a Host backup is already running on /)
    assert.equal(existsSync(join(dir, 'elsewhere')), false)

    // Another home's backup into this destination, with its partial copy.
    const theirPartial = join(to, '.system-backup-partial-2000-01-03T00-00-00.000Z')
    mkdirSync(theirPartial)
    const lying = tree(to)
    const destinationLock = await acquireLock(to, 'Host backup')
    const rival = await backup(home, '--to', to, '--keep', '1')
    await destinationLock.release()
    assert.equal(rival.status, 3, rival.stderr)
    assert.ok(rival.stderr.includes(`a Host backup is already running on ${to}`), rival.stderr)
    assert.deepEqual(tree(to), lying, 'what lies in the destination stays, the partial copy of the other run too')
    rmSync(theirPartial, { recursive: true })

    const kept = tree(to)
    // Disks that do not keep what a backup needs: the modes, given up in silence or refused, and both kinds of link.
    for (const change of [
      `fs.mkdirSync = (path, ...rest) => { real.mkdirSync(path, ...rest); if (path.includes('partial')) real.chmodSync(path, 0o755) }`,
      ...['chmod', 'link', 'symlink'].map((call) => `fs.${call}Sync = () => fail('EPERM', '${call}')`),
    ]) {
      const failed = await altered(change, 1)
      assert.deepEqual([failed.status, failed.stdout, tree(to)], [1, '', kept], failed.stderr)
      assert.match(failed.stderr, /^host backup: the disk of .* does not keep .*: name a directory on another disk with --to.*\n$/, change)
    }
    const store = (sql: string) => inStore(home, (database) => database.exec(sql))
    const file = join(home, attachment(text))
    const damage: { harm(): void; says: string; mend?(): void }[] = [
      // Every record can still be read: only SQLite's own check finds the row that breaks its table's rule.
      {
        harm: () => store('PRAGMA ignore_check_constraints = ON; CREATE TABLE harmed (n CHECK (n > 0)); INSERT INTO harmed VALUES (0)'),
        says: "fails SQLite's integrity check",
        mend: () => store('DROP TABLE harmed'),
      },
      { harm: () => (chmodSync(file, 0o600), writeFileSync(file, text.replace('Add', 'add'))), says: view.task },
      { harm: () => rmSync(file), says: view.task },
    ]
    for (const { harm, says, mend } of damage) {
      harm()
      const failed = await backup(home, '--to', to, '--keep', '1')
      assert.equal(failed.status, 1, failed.stderr)
      assert.ok(failed.stderr.includes(says), failed.stderr)
      assert.equal(failed.stdout, '')
      assert.deepEqual(tree(to), kept, 'nothing is added, and every older backup stays')
      mend?.()
    }
    const left = await altered(`fs.rmSync = () => fail('EBUSY', 'rm')`, 1)
    assert.equal(left.status, 1)
    assert.ok(
      left.stderr.includes(view.task) && left.stderr.includes(`could not remove ${join(to, partial)}`),
      'why there is no copy is said beside what stayed',
    )
  })

  test('an edit of a Worker row adds, changes and removes Accounts while the Host serves, keeps the running Attempt, and a refused row keeps its Workers', {
    timeout: 300_000,
  }, async (t) => {
    const one = { ref: 'claude-code/1', tokenRef: 'TOKEN_ONE' }
    const two = { ref: 'claude-code/2', tokenRef: 'TOKEN_TWO' }
    const { dir, home, repo } = site(t, [one], 3)
    const path = join(home, 'cordis.patch.yml')
    const boot = JSON.parse(readFileSync(path, 'utf8'))
    const save = (accounts: object[], ...others: object[]) =>
      writeFileSync(path, JSON.stringify([boot[0], { id: 'claude-code', config: { ...boot[1].config, accounts } }, ...others]))
    const tokens = (...names: string[]) =>
      writeFileSync(join(home, '.credentials.yaml'), `version: 1\nrefs:\n${names.map((name) => `  ${name}: value-of-${name}\n`).join('')}`, { mode: 0o600 })
    tokens('TOKEN_ONE')
    const child = await serve(t, home)
    const refs = async () =>
      (await call(socketPath(home), 'worker.list', {})).workers
        .map((worker) => worker.ref)
        .filter((ref) => !/^(citations|operations|program)\//.test(ref))
        .sort()
    const settings = async () => {
      const status = await call(socketPath(home), 'host.status', {})
      assert.equal(status.pid, child.pid)
      assert.equal(status.ready, true)
      return status.settings!
    }
    const comes = (holds: () => Promise<boolean>, what: string) => until(holds, async () => `${what}: ${JSON.stringify([await refs(), await settings()])}`)
    const lists =
      (...wanted: string[]) =>
      async () =>
        JSON.stringify((await refs()).filter((ref) => /^(claude-code|codex)\//.test(ref))) === JSON.stringify(wanted)
    const submit = async (words: string, plan: object) =>
      (await call(socketPath(home), 'work.submit', { repository: repo, task: task(words, { ...adds, ...plan }) })).work
    const show = (work: string) => call(socketPath(home), 'work.show', { work })
    const started = (file: string) => comes(async () => existsSync(join(dir, file)), `${file} was not written`)

    const first = await submit('Outlive the Account.', { until: join(dir, 'release'), out: join(dir, 'first.json') })
    await started('first.json')

    // An Account whose credential is as new as the Account takes the next step.
    tokens('TOKEN_ONE', 'TOKEN_TWO')
    // Asked for its quota, the second Account reports 60 percent used.
    mkdirSync(join(home, 'accounts', 'claude-code', '2'), { recursive: true })
    writeFileSync(
      join(home, 'accounts', 'claude-code', '2', 'fake-plan.json'),
      JSON.stringify({
        mode: 'noop',
        rate: {
          status: 'allowed',
          resetsAt: 4_102_444_800,
          rateLimitType: 'five_hour',
          unifiedWindows: { five_hour: { utilization: 0.6, resetsAt: 4_102_444_800, status: 'allowed' } },
        },
      }),
    )
    const unset = { ref: 'claude-code/3', tokenRef: 'TOKEN_NONE' }
    save([one, two, unset])
    await comes(lists('claude-code/1', 'claude-code/2', 'claude-code/3'), 'the new Accounts are not listed')
    assert.deepEqual(await settings(), { pendingRestart: [] })
    const second = await submit('Use the new Account.', { out: join(dir, 'second.json') })
    assert.equal((await finished(home, second)).steps[0]!.attempts[0]!.worker, 'claude-code/2')
    assert.equal(JSON.parse(readFileSync(join(dir, 'second.json'), 'utf8')).env.CLAUDE_CODE_OAUTH_TOKEN, 'value-of-TOKEN_TWO')

    // Asked for that step, the Account with no stored credential is signed out; an edit of another Account keeps that.
    const account = async (ref: string) => (await call(socketPath(home), 'worker.list', {})).workers.find((worker) => worker.ref === ref)!
    assert.equal((await account(unset.ref)).state, 'signed-out')
    save([one, { ...two, models: { economy: 'haiku' } }, unset])
    await comes(async () => (await account(two.ref)).capabilities.includes('tier.economy'), 'the changed Account is not listed')
    assert.equal((await account(unset.ref)).state, 'signed-out')

    // A ceiling the edit gives an Account holds for the reading the Host has of it, and one taken away no more.
    const capped = async () => {
      const { state, quotaCeilingPercent } = await account(two.ref)
      return `${state} at ${quotaCeilingPercent}`
    }
    assert.equal(await capped(), 'headroom at 80')
    for (const [quotaCeilingPercent, shown] of [
      [50, 'over at 50'],
      [undefined, 'headroom at 80'],
    ] as const) {
      save([one, { ...two, quotaCeilingPercent }, unset])
      await comes(async () => (await capped()) === shown, `the Account is not ${shown}`)
    }

    // The Account of the running Attempt leaves, and comes back as full as it was.
    save([two])
    await comes(lists('claude-code/2'), 'the removed Account is still listed')
    assert.equal((await show(first)).status, 'running')
    save([one])
    await comes(lists('claude-code/1'), 'the Account is not listed again')
    const third = await submit('Wait for the full Account.', {})
    assert.equal((await show(third)).waiting, 'an Account: claude-code/credential/TOKEN_ONE runs 1 of 1 Attempts')

    // A refused row changes nothing of its own; the good row beside it applies, and the work row waits for a restart.
    boot[0].config.slots = 4
    save(
      [one, one],
      { id: 'no-such-row', config: {} },
      { id: 'codex', config: { command: fakeCodex, accounts: [{ ref: 'codex/1' }] } },
      { id: 'gemini-website', config: { accounts: [{ ref: 'gemini-website/1', cookiesRef: 'COOKIES' }] } },
    )
    await comes(async () => /claude-code.*lists the Account claude-code\/1 twice/.test((await settings()).reason ?? ''), 'the refusal is not reported')
    assert.deepEqual([await refs(), (await settings()).pendingRestart], [['claude-code/1', 'codex/1', 'gemini-website/1'], ['work']])
    assert.match((await settings()).reason!, /patch: entry "no-such-row" not found/, 'a patch that reaches no row is named')
    save([{ ref: 'claude-code/1' }])
    await comes(async () => /claude-code[^]*tokenRef/.test((await settings()).reason ?? ''), 'the missing credential name is not reported')
    assert.deepEqual(await refs(), ['claude-code/1'])

    // Every client reads the reason, so it says where the fault is and never shows the email on that line.
    const rows = `- ${JSON.stringify({ id: 'claude-code', config: { ...boot[1].config, accounts: [one] } })}\n- id: gemini-website\n  config:\n    accounts:\n      - ref: gemini-website/1\n        cookiesRef: COOKIES\n`
    const email = 'ann.person@example.com'
    const unparsed = (fault: string) => `cordis.patch.yml: settings refused: host: failed to parse patches: ${fault}`
    for (const [lines, reason] of [
      [`        email: "${email}" x\n`, unparsed('UNEXPECTED_TOKEN at line 7, column 41')],
      [`        email: ${email}\n        email: ${email}\n`, unparsed('DUPLICATE_KEY at line 8, column 9')],
      [
        `        ? email:${email}\n`,
        'cordis.patch.yml: gemini-website settings refused: the config of the gemini-website row is not valid: ✖ Unrecognized key: "email:<email>"\n  → at accounts[0]',
      ],
    ] as const) {
      writeFileSync(path, rows + lines)
      await comes(async () => (await settings()).reason?.includes(reason.split(': ').at(-1)!) === true, `not reported: ${reason}`)
      assert.equal((await settings()).reason, reason)
    }
    save([one])
    await comes(async () => (await settings()).reason === undefined, 'the fixed file still has a reason')
    renameSync(path, `${path}.kept`)
    mkdirSync(path)
    await comes(async () => /EISDIR/.test((await settings()).reason ?? ''), 'a settings file that cannot be read is not reported')
    rmdirSync(path)
    renameSync(`${path}.kept`, path)
    await comes(async () => (await settings()).reason === undefined, 'the unchanged file can be read again and still has a reason')
    assert.equal((await show(third)).steps[0]!.attempts.length, 0, 'the limit of the Account holds through every edit')

    writeFileSync(join(dir, 'release'), '')
    for (const work of [first, third]) {
      const view = await finished(home, work)
      assert.equal(view.status, 'succeeded', view.reason)
      assert.deepEqual(
        view.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.status]),
        [['claude-code/1', 'succeeded']],
      )
    }

    // An Attempt on a removed Account is still cancelled with the Host, and keeps its change.
    const last = await submit('Stop with the Host.', { mode: 'hang', pids: join(dir, 'last.pids') })
    await started('last.pids')
    save([two])
    await comes(lists('claude-code/2'), 'the removed Account is still listed')
    child.kill('SIGTERM')
    assert.equal(await exited(child), 0, 'the Host stops within its limit, past which it exits 1')
    await serve(t, home)
    const stopped = (await show(last)).steps[0]!.attempts[0]!
    assert.equal(stopped.status, 'cancelled')
    assert.equal(git(repo, 'show', `${stopped.change!.commit}:half.txt`), 'interrupted edit', 'the cancelled Attempt keeps what its Worker had written')
  })

  test('a cancelled Work leaves no process of a CLI that ignores the first signal, keeps its changed files and is told apart from a failure; work wait follows a running Work through repeated calls, returns only its outcome, and keeps exit statuses', {
    timeout: 300_000,
  }, async (t) => {
    // Two Accounts and two places, so that one Work is cancelled while the other one is waited for.
    const { dir, home, repo } = site(
      t,
      [1, 2].map((n) => ({ ref: `claude-code/${n}`, tokenRef: `TOKEN_${n}` })),
      2,
    )
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_1: one\n  TOKEN_2: two\n', { mode: 0o600 })
    await serve(t, home)
    const until = join(dir, 'finish')
    const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Wait for sum.', { ...adds, until }) })
    const client = await connect(t, home)
    const { tools } = (await client.rpc('tools/list')).result
    assert.match(tools.find((tool: any) => tool.name === 'work_wait')?.description ?? '', /call.*again/i, 'the tool says to call again')
    const child = spawn(process.execPath, [commandLine, 'work', 'wait', '--work', receipt.work, '--limit', '150'], {
      env: environment(home),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    t.after(() => {
      if (child.exitCode === null) child.kill('SIGKILL')
    })
    // A wait that nothing wakes answers after its twenty seconds, never sooner: a sooner answer is the transition's.
    const wait = async () => {
      const asked = performance.now()
      const answer = (await request(socketPath(home), 'work.wait', { work: receipt.work })) as { status: string }
      return { answer, whole: performance.now() - asked >= 19_900 }
    }
    const follow = async () => {
      let last = await wait()
      while (last.answer.status === 'running') last = await wait()
      return last
    }
    // Two callers wait five seconds apart, so the transition cannot meet both at the end of their twenty seconds.
    const later = client.call('work_wait', { work: receipt.work, limit: 5 }).then(wait)
    const callers = [follow(), later.then((first) => (first.answer.status === 'running' ? follow() : first))]
    const started = performance.now()
    const whole = client.call('work_wait', { work: receipt.work }).then((answer) => ({ answer, waited: performance.now() - started }))

    const pids = join(dir, 'pids')
    const { work } = await call(socketPath(home), 'work.submit', {
      repository: repo,
      task: task('No longer wanted.', { mode: 'hang', pids, ignoresTerm: true, out: join(dir, 'seen.json') }),
    })
    await appears(pids, 120_000)
    const { cwd } = JSON.parse(readFileSync(join(dir, 'seen.json'), 'utf8'))
    const processes = () => [dirname(cwd), pids].flatMap(matching)
    assert.ok(existsSync(cwd) && processes().length > 1, 'the CLI and its child run')

    const began = performance.now()
    const cancelled = await system(home, 'work', 'cancel', '--work', work)
    assert.deepEqual([cancelled.status, JSON.parse(cancelled.stdout).status], [0, 'running'], cancelled.stderr)
    const outlasted = await system(home, 'work', 'wait', '--work', work)
    assert.deepEqual(
      [outlasted.status, JSON.parse(outlasted.stdout)],
      [6, { id: work, status: 'cancelled', reason: 'a client cancelled the Work' }],
      outlasted.stderr,
    )
    assert.deepEqual(processes(), [], 'no process is left')
    assert.ok(performance.now() - began < 30_000, `it took ${performance.now() - began} ms`)

    const gone = await call(socketPath(home), 'work.show', { work })
    const [attempt, ...more] = gone.steps[0]!.attempts
    assert.deepEqual([attempt!.status, more.length, gone.steps[1]!.attempts.length], ['cancelled', 0, 0], 'one cancelled Attempt and no Check')
    assert.equal(git(repo, 'show', `${attempt!.change!.commit}:half.txt`), 'interrupted edit', 'the changed files are kept')
    const worktrees = git(repo, 'worktree', 'list', '--porcelain')
      .split('\n')
      .filter((line) => line.startsWith('worktree ') && !line.includes(`/${receipt.work}.`))
    assert.deepEqual(
      [existsSync(cwd), worktrees, branchOf(repo, work)],
      [false, [`worktree ${repo}`], ''],
      'no worktree but that of the running Work is left, and no branch is made',
    )

    const refused = await system(home, 'work', 'cancel', '--work', work)
    assert.deepEqual([refused.status, refused.stderr], [1, `refused: Work ${work} has already ended: cancelled\n`], 'a second cancel is refused')
    const { ended } = await call(socketPath(home), 'status', {})
    assert.deepEqual([ended.submitted, ended.failures.items], [{ succeeded: 0, failed: 0, notPublished: 0, cancelled: 1 }, []], 'no failure')
    assert.equal((await call(socketPath(home), 'work.list', {})).works[0]!.status, 'cancelled', 'the list says so')

    const { answer: running, waited } = await whole
    assert.equal(running.isError, undefined, JSON.stringify(running))
    assert.deepEqual(running.structuredContent, { id: receipt.work, status: 'running' }, 'only the outcome, so far running')
    // Past the deadline of the socket the answer would have been an error, not `running`.
    assert.ok(waited >= 19_000, `one MCP call waits twenty seconds: ${waited} ms`)
    // A limit no wait can use is refused by both routes, naming the limit and its bound.
    const bound = /limit 1e\+306 s .*31536000 s/
    const huge = await system(home, 'work', 'wait', '--work', receipt.work, '--limit', '1e306')
    assert.equal(huge.status, 1, huge.stderr)
    assert.match(huge.stderr, bound)
    const hugeCall = await client.call('work_wait', { work: receipt.work, limit: 1e306 })
    assert.equal(hugeCall.isError, true, 'MCP refuses the limit')
    assert.match(JSON.stringify(hugeCall), bound)
    const endless = await system(home, 'work', 'wait', '--work', receipt.work, '--limit', '1e400')
    assert.equal(endless.status, 2, endless.stderr)
    assert.match(endless.stderr, /--limit .*31536000.*1e400/, 'a number no wait can hold')
    const limited = await system(home, 'work', 'wait', '--work', receipt.work, '--limit', '0.1')
    assert.equal(limited.status, 5, limited.stderr)
    assert.deepEqual(JSON.parse(limited.stdout), { id: receipt.work, status: 'running' }, 'the limit of the command line')
    const failed = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Fail sum.', subtracts) })
    const failure = await system(home, 'work', 'wait', '--work', failed.work)
    assert.equal(failure.status, 4, failure.stderr)
    const view = await call(socketPath(home), 'work.show', { work: failed.work })
    assert.deepEqual(JSON.parse(failure.stdout), { id: failed.work, status: 'failed', reason: view.reason }, 'a failed Work gives its reason')
    // One Host call is over after twenty seconds. This one began five seconds after that of the command line, or more.
    assert.deepEqual(await later, { answer: { id: receipt.work, status: 'running' }, whole: true }, 'a call that nothing wakes takes its twenty seconds')
    assert.equal(child.exitCode, null, 'the command line calls again when a call is over')
    assert.equal(stdout, '', 'intermediate responses stay off stdout')
    writeFileSync(until, '')
    const woken = await Promise.all(callers)
    const outcome = { id: receipt.work, status: 'succeeded' }
    assert.deepEqual(
      woken.map(({ answer }) => answer),
      [outcome, outcome],
      'both callers get the outcome',
    )
    assert.ok(
      woken.some(({ whole }) => !whole),
      'the terminal transition wakes a waiting call',
    )
    assert.equal(await exited(child), 0, stderr)
    assert.deepEqual(JSON.parse(stdout), outcome, 'the command line prints the outcome alone')
    assert.deepEqual(
      [matching(join(dir, 'attempts')), git(repo, 'worktree', 'list').split('\n').length],
      [[], 1],
      'no process and no worktree of any of the Works is left',
    )
    assert.deepEqual(await wait(), { answer: outcome, whole: false }, 'an ended Work answers at once')
    assert.equal((await system(home, 'work', 'wait', '--work', 'unknown')).status, 1, 'a Work this Host does not hold')
    assert.equal((await system(join(dir, 'absent'), 'work', 'wait', '--work', receipt.work)).status, 3, 'no Host answers in that home')
  })
})
