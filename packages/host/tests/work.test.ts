/**
 * The slice through the real Host: `host serve` in a temporary home, clients through the real MCP server, the command
 * line and the socket, the real Worker adapter with a stand-in for the `claude` CLI, and the real Check runner, on a
 * real git repository.
 */
import assert from 'node:assert/strict'
import { createHash, randomInt } from 'node:crypto'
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
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, test, type TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { ApiError, everyWork, type Input, type Result } from '@system/api'
import { readState, updateState, writeState } from '../../work/tests/fixtures/ghstate.ts'
import { call as ask, request, socketPath } from '@system/api/socket'
import { workflows } from '@system/work/workflows'
import { acquireLock, defaultPlatform } from '../src/lock.ts'
import { limitWorks, prepareScratch } from '../src/scratch.ts'
import { connect, post } from '../../mcp/tests/support/client.ts'
import { serveHost, type Serving } from './support/process.ts'
import { until } from './support/wait.ts'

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
/** A call to a Host. A submission that says nothing of what it is for, and neither repairs nor reviews, is for the item `tests`. */
const call: typeof ask = (path, name, params, options) => {
  const { task, item, topic } = params as Partial<Input<'work.submit'>>
  const silent = name === 'work.submit' && item === undefined && topic === undefined && task?.repairs === undefined && task?.reviews === undefined
  return ask(path, name, silent ? { ...params, item: 'tests' } : params, options)
}
const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

/** A Host home and a repository it may work in, whose Check is its tests. The Worker's CLI is the stand-in, on the `accounts` given, else on one or, where it publishes, two with a stand-in login. */
function site(_t: TestContext, accounts?: object[], slots = 1, publish = false): { dir: string; home: string; repo: string } {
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
  if (accounts === undefined) {
    accounts = [
      { ref: 'claude-code/1', tokenRef: 'WRITER' },
      ...(publish ? [{ ref: 'claude-code/2', tokenRef: 'READER', capabilities: ['review.finding'] }] : []),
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
  const ended = ({ child }: Serving) =>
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
  const { child, output } = await serveHost(environment(home), ended, { args: command, node })
  heard(output.stdout)
  return Object.assign(child, { said: () => output.stderr })
}

/** The processes whose command line matches, as the machine sees them: a process of an Attempt knows itself by another ID. */
const matching = (pattern: string) => spawnSync('pgrep', ['-f', '--', pattern], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean)

const appears = (file: string, limit = 60_000) => until(() => existsSync(file), `${file} appears`, limit)

async function finished(home: string, work: string): Promise<Result<'work.show'>> {
  for (let waited = 0; waited < 120_000; waited += 50) {
    const view = await call(socketPath(home), 'work.show', { work })
    if (view.status !== 'running') return view
    await new Promise((wake) => setTimeout(wake, 50))
  }
  throw new Error(`Work ${work} did not finish`)
}

/** What System gives a Worker: its common instructions, and the skills that a step names and the repository lacks. */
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
    const submitted = await client.call('work_submit', { repository: repo, task: instructions, item: 'tests' })
    assert.equal(submitted.isError, undefined, JSON.stringify(submitted.content))
    const { itemAdded, ...receipt } = submitted.structuredContent
    assert.equal(itemAdded, true, 'the Project had no list')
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
      'the Host gives the common instructions, and the two skills that the repository lacks, each once',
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
      (await later.call('work_submit', { repository: repo, task: instructions, item: 'tests' })).structuredContent,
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

  test('an Attempt on another machine outlives a killed Host: no second one begins until that machine says it ended, then another Worker goes on from its files, and nothing of it, nor a token, is left there', {
    timeout: 300_000,
    skip: process.platform !== 'linux' && 'Attempts on another machine need Linux',
  }, async (t) => {
    const { dir, home, repo } = site(t, [], 3)
    const [there, out, root] = ['there', 'out', 'there-root'].map((name) => join(dir, name)) as [string, string, string]
    for (const made of [there, out, join(home, 'bin')]) mkdirSync(made)
    symlinkSync(resolve(import.meta.dirname, '../../work/tests/fixtures/ssh.mjs'), join(home, 'bin', 'ssh'))
    const tokens = [1, 2].map(() => `token-${randomInt(1e9, 1e10)}-${randomInt(1e9, 1e10)}`)
    writeFileSync(join(home, '.credentials.yaml'), `version: 1\nrefs:\n  TOKEN_ONE: ${tokens[0]}\n  TOKEN_TWO: ${tokens[1]}\n`, { mode: 0o600 })
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    const checkout = resolve(import.meta.dirname, '..', '..', '..')
    Object.assign(settings[1].config, {
      accounts: [
        { ref: 'claude-code/1', tokenRef: 'TOKEN_ONE', machine: 'builder' },
        { ref: 'claude-code/2', tokenRef: 'TOKEN_TWO' },
      ],
      machines: [{ name: 'builder', ssh: 'checks@builder', checkout, node: process.execPath, repositories: [repo], command: fakeClaude, root }],
    })
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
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
    const first = await serve(t, home)
    const plan = { ...adds, hangTokens: [tokens[0]], pids }
    const { work } = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Outlive the Host.', plan) })
    await appears(pids, 120_000)
    const before = asked('stop')
    first.kill('SIGKILL')
    await exited(first)
    reach(Object.fromEntries(['hello', 'start', 'status', 'stop', 'fetch', 'remove'].map((name) => [name, 'down'])))
    await serve(t, home)
    await until(() => asked('stop') >= before + 3, 'the questions of the next Host')
    assert.deepEqual((await call(socketPath(home), 'host.status', {})).unconfirmed, [`${work}.implement.1`], 'unconfirmed until its machine answers')
    assert.equal((await call(socketPath(home), 'work.show', { work })).steps[0]!.attempts.length, 1, 'a second Attempt began')
    assert.notDeepEqual(matching(pids), [], 'the Attempt still runs there')
    reach()
    const settled = await finished(home, work)
    assert.equal(settled.status, 'succeeded', settled.reason)
    const [lost, next] = settled.steps[0]!.attempts
    assert.deepEqual([lost!.worker, lost!.status, next!.worker, next!.status], ['claude-code/1', 'lost', 'claude-code/2', 'succeeded'])
    assert.match(lost!.reason!, /it ran on the machine builder/, 'the reason names the machine')
    assert.equal(git(repo, 'show', `${lost!.change!.commit}:half.txt`), 'interrupted edit')
    assert.equal(next!.startedFrom, lost!.change!.commit, 'the second goes on from the files of the first')
    assert.deepEqual([matching(pids), readdirSync(join(home, 'elsewhere')), readdirSync(root)], [[], [], []], 'the lost Attempt was ended there')
    // The Task names one, for the stand-in, so the store is not looked through.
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

  test('a Host killed just before or just after the record of a finished step or of the outcome of the Check ends the Work once with one pull request, and only a step without its outcome runs again', {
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
    // The Host ends itself in the very write that adds this outcome to the record of the Work.
    const killedAt = (point: 'before' | 'after', event: 'observed implement' | 'verified check') =>
      serve(t, home, ['serve'], undefined, [
        '--import',
        `data:text/javascript,${encodeURIComponent(`import { StatementSync } from 'node:sqlite'
const { run } = StatementSync.prototype
StatementSync.prototype.run = function (...values) {
  const last = String(values[1]).startsWith('{') && JSON.parse(values[1]).events?.at(-1)
  const outcome = last && last.type + ' ' + last.step === '${event}'
  if (outcome && '${point}' === 'before') process.kill(process.pid, 'SIGKILL')
  const written = run.apply(this, values)
  if (outcome) process.kill(process.pid, 'SIGKILL')
  return written
}`)}`,
      ])
    const first = await killedAt('before', 'observed implement')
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
    const second = await killedAt('after', 'observed implement')
    await exited(second)
    assert.equal(second.signalCode, 'SIGKILL', second.said())
    recorded.push('attempt-lost implement', 'dispatched implement', 'observed implement')
    assert.deepEqual(types(), recorded, 'killed after the record')
    // The same around the outcome of the Check.
    const third = await killedAt('before', 'verified check')
    await exited(third)
    assert.equal(third.signalCode, 'SIGKILL', third.said())
    recorded.push('dispatched check')
    assert.deepEqual(types(), recorded, 'killed before the record of the Check')
    const fourth = await killedAt('after', 'verified check')
    await exited(fourth)
    assert.equal(fourth.signalCode, 'SIGKILL', fourth.said())
    recorded.push('attempt-lost check', 'dispatched check', 'verified check')
    assert.deepEqual(types(), recorded, 'killed after the record of the Check')

    await serve(t, home)
    const view = await finished(home, work)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.deepEqual(
      types(),
      [...recorded, 'integrated', 'published implement', 'dispatched review', 'observed review', 'published review', 'terminal'],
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
      if (work !== works[0]) continue
      const stopped = 'the Host stopped while the Attempt was running'
      assert.deepEqual(
        view.steps.map((step) => [step.id, ...step.attempts.map((attempt) => [attempt.status, attempt.reason])]),
        [
          ['implement', ['succeeded', undefined]],
          ['check', ['lost', stopped], ['succeeded', undefined]],
        ],
        'the cut Check is beside the one that passed, and the Worker did not run again',
      )
    }
    assert.deepEqual(matching(name), [], 'what a command left running ended with it')
    assert.deepEqual(
      [existsSync(resolve(checkout, '..')), checkouts()],
      [false, []],
      'no scratch directory of the lost Check is left, and no registration of its checkout',
    )
  })

  /** Names another machine on the `checks` row of `home`: another home of this one, which is returned, reached through a stand-in for `ssh`. */
  function elsewhere(dir: string, home: string): string {
    const other = join(dir, 'elsewhere')
    mkdirSync(other)
    mkdirSync(join(home, 'bin'), { recursive: true })
    symlinkSync(resolve(import.meta.dirname, '../../work/tests/fixtures/ssh.mjs'), join(home, 'bin', 'ssh'))
    writeFileSync(join(home, 'bin', 'host.json'), JSON.stringify({ home: other }))
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    settings.push({
      id: 'checks',
      config: {
        machines: [{ name: 'other', ssh: 'checks@host', checkout: resolve(import.meta.dirname, '..', '..', '..'), node: process.execPath, checks: 5 }],
      },
    })
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
    return other
  }
  /** Makes `run` the Check of the workspace. */
  function checkWith(home: string, run: string): void {
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    settings[0].config.workspaces[0].check.run = run
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(settings))
  }

  test('a Work whose Check fails once and then passes succeeds and is integrated, and its record leads to what the first run printed', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home, repo } = site(t)
    checkWith(home, `[ -e '${dir}/ran' ] || { : > '${dir}/ran'; echo broken; echo why >&2; exit 3; }; echo fine`)
    await serve(t, home)
    const { work } = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum with a test.', adds) })
    const view = await finished(home, work)
    assert.deepEqual([view.status, view.check?.verdict, view.integration.state], ['succeeded', 'pass', 'done'], view.reason)
    assert.equal(git(repo, 'rev-parse', view.integration.branch!).trim(), view.candidate!.commit)
    const text = async (artifact?: string) => artifact && (await call(socketPath(home), 'artifact.read', { artifact })).text
    const { returned, stdout, returnedStdout, returnedStderr } = view.check!
    assert.deepEqual(
      [returned, await text(stdout), await text(returnedStdout), await text(returnedStderr)],
      ['this machine: the command did not pass: exit status 3', 'fine\n', 'broken\n', 'why\n'],
    )
  })

  test('a pass on another machine is the Verdict of a Work; a Check that fails there gets its Verdict from a run on the machine of the Host, and the record says why and leads to what the command printed there', {
    timeout: 300_000,
    skip: process.platform !== 'linux' && 'Checks on other machines need Linux',
  }, async (t) => {
    const { dir, home, repo } = site(t)
    checkWith(home, 'sh check.sh')
    const other = elsewhere(dir, home)
    await serve(t, home)
    const back = 'other: the command did not pass there: exit status 3'
    for (const [script, status, verdict, printed, place] of [
      ['cat README.md', 'succeeded', 'pass', 'A repository for the tests.\n', ['other', undefined, undefined, undefined]],
      ['echo wrong; echo why >&2; exit 3', 'failed', 'fail', 'wrong\n', [undefined, back, 'wrong\n', 'why\n']],
      ['case $SYSTEM_ATTEMPT in *.*) ;; *) echo broken; exit 3;; esac; echo fine', 'succeeded', 'pass', 'fine\n', [undefined, back, 'broken\n', '']],
    ] as const) {
      const plan = { mode: 'write', files: { 'check.sh': script } }
      const { work } = await call(socketPath(home), 'work.submit', { repository: repo, task: task(`Run ${script}`, plan) })
      const view = await finished(home, work)
      assert.ok(view.check, view.reason)
      const text = async (artifact?: string) => artifact && (await call(socketPath(home), 'artifact.read', { artifact })).text
      const { subject, stdout, machine, returned, returnedStdout, returnedStderr } = view.check
      assert.deepEqual([view.status, view.check.verdict, subject, await text(stdout)], [status, verdict, view.candidate!.commit, printed], script)
      assert.deepEqual([machine, returned, await text(returnedStdout), await text(returnedStderr)], place, script)
    }
    // A failure there is not waited for to be removed.
    const left = () => readdirSync(join(other, '.system-checks', 'attempts'))
    await until(
      () => left().length === 0,
      () => `nothing of the Attempts is left there: ${left()}`,
      60_000,
    )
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

  test('a stop cuts a running Check, which runs again at the next start, and a wait through MCP, as a task that was cancelled or in one call, gets the end of the Work; over HTTP the stop breaks a call off, and the server of the next Host answers for the task; a stop that cannot finish ends at its limit', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home, repo } = site(t)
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
    writeFileSync(hold, '')
    const [token, starts] = ['invented-token-of-the-phone', join(dir, 'starts')]
    const device = { name: 'phone', mode: 'read-only', token: `sha256:${createHash('sha256').update(token).digest('hex')}`, until: '2999-12-31' }
    const command = [process.execPath, resolve(import.meta.dirname, '../../beside/tests/support/tailscale.ts'), starts, 'stay']
    const patch = join(home, 'cordis.patch.yml')
    const row = { id: 'mcp', config: { serve: { https: 8444, command }, devices: [device] } }
    writeFileSync(patch, JSON.stringify([...JSON.parse(readFileSync(patch, 'utf8')), row]))
    /** The address of the server that the Host `n` started. */
    const address = async (n: number) => {
      const line = await until(
        () => (existsSync(starts) ? readFileSync(starts, 'utf8').split('\n').slice(0, -1)[n] : undefined),
        `the address of start ${n} is served`,
      )
      return `${JSON.parse(line).args.at(-1)}/mcp`
    }
    const first = await serve(t, home)
    const { work } = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum with a test.', adds) })
    await appears(began)
    const [tasks, plain] = [await connect(t, home, [], [], undefined, 'tasks'), await connect(t, home)]
    const { taskId } = await tasks.call('work_wait', { work })
    const state = async () => (await tasks.rpc('tasks/get', { taskId })).result
    assert.match((await state()).statusMessage, /^Work w-\w+ runs, waiting for the Check "tests" on /)
    assert.equal((await tasks.rpc('tasks/cancel', { taskId })).error, undefined)
    assert.equal((await call(socketPath(home), 'work.show', { work })).status, 'running', 'the end of a wait does not end the Work')
    const waiting = plain.rpc('tools/call', { name: 'work_wait', arguments: { work, limit: 3600 }, _meta: { progressToken: 1 } }, 240_000)
    await until(() => plain.lines.some((line) => line.includes('notifications/progress')), 'the wait has begun')
    const url = await address(0)
    const remote = (await post(url, token, 'tools/call', { name: 'work_wait', arguments: { work } }, undefined, 'tasks')).message!.result.taskId
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'work_wait', arguments: { work, limit: 3600 }, _meta: { progressToken: 1 } },
      }),
    })
    let heard = ''
    const broken = (async () => {
      for await (const part of response.body!.pipeThrough(new TextDecoderStream())) heard += part
    })().then(
      () => 'it ended whole',
      () => 'it broke off',
    )
    await until(() => heard.includes('notifications/progress'), 'the wait over HTTP has begun')
    first.kill('SIGTERM')
    assert.equal(await exited(first), 0, 'a running Check does not hold the stop')
    assert.equal((await state()).status, 'working', 'no Host answers')
    await until(() => plain.lines.some((line) => line.includes('No Host answers now')), 'the wait on stdio has asked without a Host', 20_000)
    rmSync(hold)
    await serve(t, home)
    const cut = await finished(home, work)
    const ended = { id: work, status: 'succeeded' }
    assert.deepEqual((await waiting).result.structuredContent, ended, JSON.stringify(await waiting))
    assert.deepEqual([(await state()).status, (await state()).result.structuredContent], ['completed', ended])
    assert.equal(await broken, 'it broke off', `the server over HTTP ends with its Host: ${heard}`)
    assert.doesNotMatch(heard, /"result"|"error"/, 'the call got no answer')
    const later = (await post(await address(1), token, 'tasks/get', { taskId: remote }, undefined, 'tasks')).message!.result
    assert.deepEqual([later.status, later.result.structuredContent], ['completed', ended], 'another server answers for the task')
    assert.deepEqual(
      [cut.status, cut.steps.map((step) => step.attempts.map((attempt) => attempt.status))],
      ['succeeded', [['succeeded'], ['cancelled', 'succeeded']]],
      cut.reason,
    )
  })

  test('host scratch serves only the Accounts named, on a home and a repository of its own, admits the Works allowed and leaves nothing behind, also at SIGHUP, as when its terminal is closed', {
    timeout: 300_000,
  }, async (t) => {
    const account = (n: number) => ({ ref: `claude-code/${n}`, tokenRef: `TOKEN_${n}` })
    const { dir, home, repo } = site(t, [account(2), account(3)])
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_2: stand-in\n', { mode: 0o600 })
    mkdirSync(join(home, 'accounts', 'claude-code', '2'), { recursive: true })
    writeFileSync(join(home, 'accounts', 'claude-code', '2', 'login'), 'kept')
    const [work, claude] = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    // A row refuses it on macOS. The rest of the test does not need it.
    const sandbox = process.platform !== 'darwin'
    claude.config.sandbox = sandbox
    const schedules = [{ name: 'watch', project: 'repo', workflow: 'research', at: '*-*-* *:*:00' }]
    const codex = { id: 'codex', config: { command: fakeCodex, accounts: [{ ref: 'codex/1' }] } }
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([work, claude, codex, { id: 'schedule', config: { schedules } }]))

    let line = ''
    // Not the test's own temporary directory, which can be too long for the sandbox.
    const elsewhere = ['--import', `data:text/javascript,process.env.TMPDIR = '/var/tmp'`]
    const child = await serve(t, home, ['scratch', '--accounts', 'claude-code/2', '--works', '1'], (heard) => (line = heard), elsewhere)
    const scratch = JSON.parse(line) as { home: string; repository: string; attempts: string }
    const socket = socketPath(scratch.home)
    const { workers } = await call(socket, 'worker.list', {})
    assert.deepEqual(
      workers.map((worker) => worker.ref).filter((ref) => /^(claude-code|codex)/.test(ref)),
      ['claude-code/2'],
    )
    assert.deepEqual((await call(socket, 'host.status', {})).schedules, [])

    const seen = join(dir, 'seen.json')
    await assert.rejects(call(socket, 'work.submit', { repository: repo, task: task('Add sum elsewhere.', adds) }), /is not a workspace of this Host/)
    const submitted = await call(socket, 'work.submit', { repository: scratch.repository, task: task('Add sum with a test.', { ...adds, out: seen }) })
    const view = await finished(scratch.home, submitted.work)
    assert.deepEqual([view.status, view.steps[0]!.attempts[0]!.worker, view.check?.verdict], ['succeeded', 'claude-code/2', 'pass'], view.reason)
    const { cwd, env, settings: given } = JSON.parse(readFileSync(seen, 'utf8'))
    // An Attempt works in <root>/<Attempt>/work.
    const root = dirname(dirname(cwd))
    assert.equal(scratch.attempts, root, 'the line that names the home names the root of the Attempts')
    assert.equal(statSync(root).mode & 0o777, 0o700, 'the root of the Attempts is for this user alone')
    assert.deepEqual(
      [given.sandbox.enabled, env.CLAUDE_CODE_TMPDIR && dirname(env.CLAUDE_CODE_TMPDIR)],
      sandbox ? [true, root] : [false, undefined],
      'the sandbox is as set, its temporary directory in that root',
    )
    await assert.rejects(call(socket, 'work.submit', { repository: scratch.repository, task: task('Add another.', adds) }), /this scratch Host admits 1 Work/)

    mkdirSync(join(root, 'attempt', 'work'), { recursive: true })
    child.kill('SIGHUP')
    assert.equal(await exited(child), 0)
    assert.deepEqual([existsSync(dirname(scratch.home)), existsSync(root)], [false, false])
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
    const hidden = [...denyRead, home]
    for (const [sandbox, codex] of [
      [true, hidden],
      [false, denyRead],
    ] as const) {
      const rows = [
        { id: 'claude-code', config: { denyRead, accounts: [{ ref: 'claude-code/2', tokenRef: 'TOKEN_2' }] } },
        { id: 'codex', config: { denyRead, sandbox, accounts: [{ ref: 'codex/1' }] } },
      ]
      writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(rows))
      const { patches, remove } = await prepareScratch(home, resolve(import.meta.dirname, '..', 'cordis.yml'), ['claude-code/2', 'codex/1'])
      remove()
      const given = (id: string) => patches.findLast((patch) => patch.id === id)! as { disabled?: boolean; config: { denyRead: string[] } }
      assert.deepEqual([given('claude-code').config.denyRead, given('codex').config.denyRead], [hidden, codex], `sandbox ${sandbox}`)
      // The page of the installed Host has its port.
      assert.deepEqual([given('ui').disabled, given('mcp').disabled], [true, true], 'what the installed Host runs beside it, a scratch Host does not')
    }
  })

  test('cleaning removes the raw logs of a research Work of a real Host, and a backup taken afterwards is whole', { timeout: 300_000 }, async (t) => {
    const { home } = site(t, [{ ref: 'claude-code/1', tokenRef: 'TOKEN', capabilities: ['research.investigate', 'research.synthesis'] }])
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
    const settings = JSON.parse(readFileSync(join(home, 'cordis.patch.yml'), 'utf8'))
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([...settings, { id: 'research', config: { delete: true, keepDays: { logs: 0 } } }]))
    mkdirSync(join(home, 'projects', 'garden'), { recursive: true })
    await serve(t, home)
    const texts = { 'reports-1.report': 'A report.', synthesis: 'An answer.' }
    const goal = `What is known?\nFAKE ${JSON.stringify({ mode: 'text', texts })}`
    const { work } = await call(socketPath(home), 'work.submit', {
      workflow: 'research',
      project: 'garden',
      reports: 1,
      task: { title: 'Answer a question.', goal, decides: 'A course.', evidence: 'A quoted page.' },
    })
    const done = await finished(home, work)
    assert.equal(done.status, 'succeeded', done.reason)
    const logs = done.steps.flatMap(({ attempts }) => attempts).flatMap(({ log }) => log ?? [])
    assert.ok((await call(socketPath(home), 'artifact.read', { artifact: logs[0]! })).text)
    const lock = await acquireLock(home, 'Host backup')
    assert.match((await system(home, 'research', 'clean', '--delete', 'true')).stderr, /a backup or another cleaning of this Host is running/)
    await lock.release()
    const cleaned = await system(home, 'research', 'clean', '--delete', 'true')
    assert.equal(cleaned.status, 0, cleaned.stderr)
    for (const artifact of logs)
      await assert.rejects(call(socketPath(home), 'artifact.read', { artifact }), /was removed at .*: log of any other Attempt, kept 0 days/)
    assert.ok((await call(socketPath(home), 'artifact.read', { artifact: done.result! })).text.startsWith('An answer.'))
    const copy = await host(home, 'backup')
    assert.equal(copy.status, 0, copy.stderr)
  })

  test('a kill of the Host in `faults` of an operations command does not run it again, and the reason names the case', { timeout: 300_000 }, async (t) => {
    const { dir, home, repo } = site(t, [{ ref: 'claude-code/1', tokenRef: 'TOKEN', capabilities: ['operations.report'] }])
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
    mkdirSync(join(repo, 'cases'))
    const file = join(dir, 'faults.cwd')
    writeFileSync(
      join(repo, 'cases', 'faults.yml'),
      JSON.stringify({
        id: 'faults',
        system: 'The Host of this test',
        limits: [{ id: 'start', statement: 'it starts', unit: 's', max: 10 }],
        measure: 'echo {}',
        faults: `pwd > ${file}.part; mv ${file}.part ${file}; sleep 100`,
      }),
    )
    git(repo, 'add', '--all')
    git(repo, 'commit', '--quiet', '-m', 'a case')
    const first = await serve(t, home)
    const { work } = await call(socketPath(home), 'work.submit', {
      workflow: 'operations',
      repository: repo,
      task: { title: 'Judge the Host', case: 'faults', since: '2026-01-01T00:00:00Z', until: '2026-01-02T00:00:00Z' },
    })
    await appears(file)
    dirs.push(resolve(readFileSync(file, 'utf8').trim(), '..'))
    first.kill('SIGKILL')
    await exited(first)
    await serve(t, home)
    const { status, reason, steps } = await finished(home, work)
    assert.deepEqual([status, steps.map((step) => step.attempts.map((attempt) => attempt.status))], ['failed', [['succeeded'], ['lost', 'failed'], [], []]])
    assert.match(reason!, /^step faults failed: cases\/faults\.yml: faults is not run again: a stop of the Host cut this step off/)
  })

  test('files that could not be captured stay where the reason says', { timeout: 300_000 }, async (t) => {
    const { home, repo } = site(t)
    await serve(t, home)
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

  test('the Host publishes once the Check passed, repairs once and recovers between push and opening; a review by another Account reads the pull request at its head and stands in the one comment of the Host', {
    timeout: 300_000,
  }, async (t) => {
    const { home, repo } = site(t, undefined, 1, true)
    mkdirSync(join(home, 'projects', 'repo'), { recursive: true })
    writeFileSync(join(home, 'projects', 'repo', 'memory.md'), 'PRIVATE MEMORY NEVER PUBLISHED')
    const child = await serve(t, home)
    setGithub(home, (s) => {
      s.mode = 'crash-create'
    })
    const instructions = task('Publish sum.', { ...adds, absoluteEvidence: true })
    const receipt = await call(socketPath(home), 'work.submit', { repository: repo, task: instructions })
    const pushed = () => git(repo, 'ls-remote', 'origin', `refs/heads/system/${receipt.work}`).split(/\s/)[0]
    await exited(child)
    assert.ok(pushed(), 'the candidate was pushed before the Host stopped')
    assert.equal(github(home).prs.length, 0, 'the Host stopped before the opening')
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
    const second = await serve(t, home)
    const view = await finished(home, receipt.work)
    assert.equal(view.status, 'succeeded', view.reason)
    const { commit } = view.candidate!
    assert.deepEqual([view.publication?.attempts[0]?.outcome, view.publication?.attempts[0]?.commit, pushed()], ['opened', commit, commit])
    const { prs } = github(home)
    assert.deepEqual(
      prs.map((pr: any) => [pr.title, pr.isDraft, pr.baseRefName, pr.headRefName]),
      [[instructions.title, true, 'dev', `system/${view.id}`]],
      'one pull request, to the destination pinned at admission',
    )
    const { body } = prs[0]
    assert.ok(body.includes('sum.test.mjs:4') && body.includes(commit), body)
    assert.ok(!body.includes('PRIVATE MEMORY') && !body.includes(home) && !body.includes('/attempts/'), body)
    const cli = await system(home, 'work', 'publish', '--work', view.id)
    assert.equal(cli.status, 0, cli.stderr)
    assert.equal(github(home).prs.length, 1, 'publishing again opens no second pull request')

    // The Host gives both the item of the Work they name, so neither says one.
    for (const [field, value] of [
      ['item', 'tests'],
      ['topic', 'soil'],
    ] as const)
      for (const answer of [
        await call(socketPath(home), 'work.submit', { workflow: 'review', task: { title: 'Review the sum', reviews: view.id }, [field]: value }).then(
          () => assert.fail(`a review with ${field}`),
          ({ message }: Error) => ({ stderr: message }),
        ),
        await call(socketPath(home), 'work.submit', { repository: repo, task: { ...task('Repair.', adds), repairs: view.id }, [field]: value }).then(
          () => assert.fail(`a repair with ${field}`),
          ({ message }: Error) => ({ stderr: message }),
        ),
      ])
        assert.match(answer.stderr, new RegExp(`^(refused: )?${field}: .*gives? .*the item of the Work .*leave ${field} out`))
    const text =
      'It holds.\n\nShort findings:\n- important: $CWD/sum.mjs:3: See /home/someone/notes\nMerge evidence: important=1; tests-weakened=0; always-asked=none'
    const review = await call(socketPath(home), 'work.submit', {
      workflow: 'review',
      task: { title: 'Review the sum', reviews: view.id, context: `Look at it.\nFAKE ${JSON.stringify({ mode: 'text', text })}` },
    })
    const reviewed = await publication(home, review.work)
    assert.equal(reviewed.status, 'succeeded', reviewed.reason)
    const [reader] = reviewed.steps[0]!.attempts
    assert.equal(reader!.worker, 'claude-code/2', 'the Account that wrote the change did not review it')
    const told = (await call(socketPath(home), 'artifact.read', { artifact: reader!.prompt! })).text
    assert.ok(told.includes(`Head you read: ${commit}`), told)
    const [comment] = github(home).prs[0].comments
    assert.ok(comment.body.includes(`\n- \`${review.work}\`: \`sum.mjs:3: See [path outside repository]\`\n`), comment.body)

    const repair = await call(socketPath(home), 'work.submit', {
      repository: repo,
      task: { ...task('Repair sum.', { mode: 'write', files: { 'repair.txt': 'fixed' } }), repairs: view.id },
    })
    const repaired = await publication(home, repair.work)
    assert.equal(repaired.status, 'succeeded', repaired.reason)
    assert.equal(repaired.publication?.attempts[0]?.outcome, 'found', 'a repair uses the existing pull request')
    assert.deepEqual([repaired.candidate?.parent, pushed()], [commit, repaired.candidate?.commit], 'the repair is one commit on the head')
    const after = github(home).prs
    assert.deepEqual([after.length, after[0].comments.length], [1, 1], 'one pull request, and one comment for the review and the repair')
    assert.ok(after[0].comments[0].body.includes(`\n- Repair \`${repair.work}\``), after[0].comments[0].body)
    assert.deepEqual([view.item, reviewed.item, repaired.item], ['tests', 'tests', 'tests'])

    const itemOf = async (params: object) => {
      const { work } = (await request(socketPath(home), 'work.submit', params)) as Result<'work.submit'>
      return (await call(socketPath(home), 'work.show', { work })).item
    }
    // Taken out of the list, the item is given to no further Work.
    await call(socketPath(home), 'todo.change', { project: 'repo', id: 'tests', remove: true })
    assert.equal(await itemOf({ workflow: 'review', task: { title: 'Again', reviews: view.id } }), undefined)
    // Added again, it has its Works again.
    await call(socketPath(home), 'todo.add', { project: 'repo', id: 'tests', title: 'T', when: 'now' })
    /** Which of the three Works that were admitted for it the item has. */
    const has = async () => {
      const [item] = (await call(socketPath(home), 'todo.list', { project: 'repo' })).items
      const ids = item!.works.map(({ id }) => id)
      return [view.id, review.work, repair.work].map((id) => ids.includes(id))
    }
    assert.deepEqual(await has(), [true, true, true])
    // As a release left the record that knew no item: no key links it, and `works` does.
    second.kill('SIGTERM')
    await exited(second)
    const old = storedRecord(home, view.id)
    assert.equal(old.events[0]!.item, 'tests')
    delete old.events[0]!.item
    storeRecord(home, view.id, old)
    await serve(t, home)
    assert.deepEqual(await has(), [false, true, true])
    await call(socketPath(home), 'todo.change', { project: 'repo', id: 'tests', works: [view.id] })
    assert.deepEqual(await has(), [true, true, true])
    assert.equal(await itemOf({ workflow: 'review', task: { title: 'Once more', reviews: view.id } }), undefined)
    assert.equal(await itemOf({ repository: repo, task: { ...task('Repair again.', adds), repairs: view.id } }), undefined)
  })

  test('work.show gives the verdicts of each reading on the criteria with the commit that was read: before and after the repair inside a Work, and of a review Work', {
    timeout: 300_000,
  }, async (t) => {
    const { home, repo } = site(t, undefined, 1, true)
    await serve(t, home)
    const read = (verdict: string, finding = 'none', important = 0) => ({
      mode: 'text',
      text: `Read.\n\nCriteria:\n- $LABEL: ${verdict}\n- sum-adds: met: no label\n\nShort findings:\n- ${finding}\nMerge evidence: important=${important}; tests-weakened=0; always-asked=none`,
    })
    const plan = {
      ...adds,
      steps: {
        review: read('not-met: sum.mjs:1', 'important: sum.mjs:1: it is wrong', 1),
        'repair-1': { mode: 'write', files: { 'repair.txt': 'fixed\n' }, criteria },
        'review-1': read('met: sum.test.mjs:4'),
      },
    }
    const { work } = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum for its readers.', plan) })
    const view = await finished(home, work)
    assert.equal(view.status, 'succeeded', view.reason)
    const label = `${work.slice(2, 10)}/sum-adds`
    const { commit, parent } = view.candidate!
    const readings = (shown: typeof view) => shown.steps.flatMap(({ id, attempts }) => attempts.map((one) => [id, one.reading]))
    assert.deepEqual(readings(view), [
      ['implement', undefined],
      ['check', undefined],
      ['review', { commit: parent, important: 1, verdicts: [{ label, word: 'not-met', evidence: 'sum.mjs:1' }] }],
      ['repair-1', undefined],
      ['check-1', undefined],
      ['review-1', { commit, important: 0, verdicts: [{ label, word: 'met', evidence: 'sum.test.mjs:4' }] }],
    ])
    assert.equal(view.acceptance, 'unverified')
    assert.ok(!JSON.stringify(storedRecord(home, work)).includes('"reading"'), 'nothing of it is stored')

    const review = await call(socketPath(home), 'work.submit', {
      workflow: 'review',
      task: { title: 'Read it', reviews: work, context: `Look.\nFAKE ${JSON.stringify(read('unknown: not opened'))}` },
    })
    const reviewed = await finished(home, review.work)
    assert.equal(reviewed.status, 'succeeded', reviewed.reason)
    assert.deepEqual(readings(reviewed), [['review', { commit, important: 0, verdicts: [{ label, word: 'unknown', evidence: 'not opened' }] }]])
    assert.match(reviewed.steps[0]!.attempts[0]!.worker!, /^claude-code\/2$/, 'the Attempt says who read')
  })

  test('a machine the settings name submits Works for items of the work list through `mcp --submit`, up to its limit; the Host records which machine, publishes it nowhere, and refuses it other operations, the Workflow whose commands run outside every sandbox and the keys that programs of the Host make', {
    timeout: 300_000,
  }, async (t) => {
    const machine = 'laptop-7q'
    const { dir, home, repo } = site(t, undefined, 1, true)
    const path = join(home, 'cordis.patch.yml')
    writeFileSync(path, JSON.stringify([...JSON.parse(readFileSync(path, 'utf8')), { id: 'machines', config: { names: [machine], works: 1 } }]))
    await serve(t, home)
    const client = await connect(t, home, ['--submit', machine])
    const asked = (key: string) => ({
      repository: repo,
      task: task(`Add sum for ${key}.`, { ...adds, until: join(dir, 'release') }),
      item: 'total',
      key: numbered(key),
    })
    const judged = { title: 'Judge', case: 'small', since: '2026-01-01T00:00:00Z', until: '2026-01-02T00:00:00Z' }
    const program = { repository: repo, task: task('Add sum here.', adds), item: 'total', key: `reports/repo/soil--lime.yml/${RUN}` }
    const kept = /\bkey: .*begins with schedule\/, reports\/ or flow\/.*stored Works have those with reports\/.*give another key/
    for (const [operation, params, why] of [
      ...['work.publish', 'account.list', 'work.destroy'].map((operation) => [operation, { work: 'w-0' }, /may not ask for/] as const),
      [
        'work.submit',
        { workflow: 'brainstorm', task: { title: 'T', goal: 'G' }, topic: 'soil' },
        /project: .*from another machine names the Project it is for/,
      ],
      ['work.submit', { workflow: 'operations', repository: repo, key: numbered('total/3'), task: judged }, /workflow: operations .*outside every sandbox/],
      ['work.submit', { ...program, key: numbered('schedule/watch/1') }, kept],
      ['work.submit', { ...program, key: numbered('flow/repo/soil/1') }, kept],
      ['work.submit', program, kept],
    ] as const)
      await assert.rejects(
        request(socketPath(home), operation, params, undefined, machine),
        (error) => error instanceof ApiError && error.code === 'refused' && why.test(error.message),
        `${operation} ${JSON.stringify(params)}`,
      )

    const keys = ['total/1', 'total/2']
    const both = await Promise.all(keys.map((key) => client.call('work_submit', asked(key))))
    const n = both.findIndex(({ isError }) => !isError)
    assert.ok(n !== -1 && /1 Works/.test(both[1 - n]!.content[0].text), `one of two at once takes the last place: ${JSON.stringify(both)}`)
    const { work } = both[n]!.structuredContent
    const again = (await client.call('work_submit', asked(keys[n]!))).structuredContent
    assert.deepEqual([again.work, again.duplicate], [work, true], 'a request sent again is not held to the limit')
    // Only the machine is held to the limit, and to keys that no program of the Host makes: `reports` asks as a client of this machine.
    const own = await call(socketPath(home), 'work.submit', program)
    assert.deepEqual([own.key, own.duplicate], [program.key, false])
    await assert.rejects(request(socketPath(home), 'work.submit', program, undefined, machine), kept, 'also once the key has its Work')
    writeFileSync(join(dir, 'release'), '')
    const views = [await publication(home, work), await publication(home, own.work)]
    assert.deepEqual(
      views.map(({ submittedFrom }) => submittedFrom),
      [machine, undefined],
      'each Work says who asked',
    )
    assert.equal(github(home).prs.length, 2, 'each Work was published')
    for (const text of [
      readFileSync(join(home, 'github.json'), 'utf8'),
      git(join(dir, 'remote.git'), 'log', '--all', '--format=%D %an %ae %cn %ce %B'),
      (await call(socketPath(home), 'artifact.read', { artifact: views[0]!.steps[0]!.attempts[0]!.prompt! })).text,
    ])
      assert.ok(text.length > 0 && !text.includes(machine), text)
  })

  test('a client says for each Work which item of the work list or which topic it is for: a new id adds the item, the list has nothing of a refused submission, and a refusal is one line that is the same on both routes and for another machine', {
    timeout: 300_000,
  }, async (t) => {
    const machine = 'laptop-9s'
    const { dir, home, repo } = site(
      t,
      [1, 2].map((n) => ({
        ref: `claude-code/${n}`,
        tokenRef: `TOKEN_${n}`,
        capabilities: Object.values(workflows)
          .flatMap(({ steps }) => steps.flatMap((step) => (step.kind === 'pool' ? step.steps : [step])))
          .flatMap((step) => (step.kind === 'worker' && !step.capability.startsWith('citations.') ? [step.capability] : [])),
      })),
    )
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN_1: one\n  TOKEN_2: two\n', { mode: 0o600 })
    const settings = join(home, 'cordis.patch.yml')
    writeFileSync(settings, JSON.stringify([...JSON.parse(readFileSync(settings, 'utf8')), { id: 'machines', config: { names: [machine], works: 50 } }]))
    // One more open item than a refusal names.
    const open = Array.from({ length: 21 }, (_, n) => `open-${n + 1}`)
    for (const project of ['garden', 'bare']) mkdirSync(join(home, 'projects', project), { recursive: true })
    writeFileSync(join(home, 'projects', 'garden', 'memory.md'), 'PRIVATE MEMORY')

    // The store refuses the record of a Work, and notes that the item was written before; or it refuses that of an item.
    const marker = join(dir, 'ledger-refuses')
    await serve(t, home, ['serve'], undefined, [
      '--import',
      `data:text/javascript,${encodeURIComponent(`import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { StatementSync } from 'node:sqlite'
const { run } = StatementSync.prototype
let last = ''
StatementSync.prototype.run = function (...values) {
  const record = String(values[1]).startsWith('{') ? JSON.parse(values[1]) : {}
  const refuses = existsSync('${marker}') && readFileSync('${marker}', 'utf8')
  if (record.changes && refuses === 'items') throw new Error('the disk is full')
  if (record.changes) last = values[1]
  if (record.events?.length === 1 && record.events[0].type === 'admitted' && refuses === 'works') {
    writeFileSync('${marker}', last)
    throw new Error('the disk is full')
  }
  return run.apply(this, values)
}`)}`,
    ])
    const todo = (operation: 'add' | 'change', params: object, project = 'repo') => request(socketPath(home), `todo.${operation}`, { project, ...params })
    /** The items of a list and the changes of one of them. */
    const read = async (project = 'repo') => (await call(socketPath(home), 'todo.list', { project, earlier: true })).items.map(({ id }) => id)
    const history = async (id: string) => (await call(socketPath(home), 'todo.history', { project: 'repo', id })).changes
    await todo('add', { id: 'over', title: 'Over', when: 'now' })
    await todo('change', { id: 'over', done: '2026-12-01' })
    for (const id of open) await todo('add', { id, title: 'T', when: 'now' })
    const list = await read()
    const submit = (params: object, from?: string) => request(socketPath(home), 'work.submit', params, undefined, from) as Promise<Result<'work.submit'>>
    const refusal = async (params: object, from?: string) => {
      const error = await submit(params, from).then(
        (receipt) => assert.fail(`admitted: ${JSON.stringify([params, receipt])}`),
        (error: unknown) => error,
      )
      assert.ok(error instanceof ApiError && error.code === 'refused', String(error))
      assert.doesNotMatch(error.message, /\n/)
      return error.message
    }
    const admitted = async () => (await call(socketPath(home), 'host.status', {})).works.total
    const prose = { title: 'T', goal: `G\nFAKE ${JSON.stringify({ mode: 'text', text: 'An answer.' })}` }
    const question = { ...prose, decides: 'D', evidence: 'E' }
    const change = (title: string) => ({ repository: repo, task: { ...task('Add sum.', adds), title } })

    // Which Workflow takes a topic, of this machine and of another one, which may not ask for `operations` nor for a Work without a Project.
    const topical = [
      ['development', change('T'), false, 'repo'],
      ['operations', { repository: repo, task: { title: 'T', case: 'c', since: '2026-01-01T00:00:00Z', until: '2026-01-02T00:00:00Z' } }, false, 'repo'],
      ['investigate', { repository: repo, task: question }, true, 'repo'],
      ['research', { project: 'garden', task: question }, true, 'garden'],
      ['brainstorm', { project: 'garden', task: prose }, true, 'garden'],
      ['brainstorm', { task: prose }, true, undefined],
    ] as const
    for (const [workflow, params, takes, project] of topical)
      for (const from of workflow === 'operations' || project === undefined ? [undefined] : [undefined, machine]) {
        const what = `${workflow} for ${project} from ${from}`
        const ask = { workflow, ...params, key: `${workflow}-${project}-${from}-${RUN}` }
        const before = await admitted()
        const neither = await refusal(ask, from)
        assert.match(neither, /give .*\bitem\b.*\btopic\b|give .*\btopic\b.*\bitem\b/, what)
        if (project === 'repo') assert.ok(neither.includes(`open-1, ${open.slice(1, 20).join(', ')} and 1 more`) && !neither.includes('over'), neither)
        await refusal({ ...ask, item: 'open-1', topic: 'soil' }, from)
        if (project === undefined) assert.match(await refusal({ ...ask, item: 'open-1' }, from), /^item: .*give topic.*or project.*item/, what)
        if (!takes) assert.match(await refusal({ ...ask, topic: 'soil' }, from), new RegExp(`^topic: the Workflow ${workflow} takes none; give item`), what)
        assert.equal(await admitted(), before, `${what}: no Work of a refused one`)
        if (!takes) continue
        const { work } = await submit({ ...ask, topic: 'soil' }, from)
        const event = storedRecord(home, work).events[0]!
        assert.deepEqual([event.topic, event.item, event.project], ['soil', undefined, project], what)
        // As one that a release admitted which recorded no topic, or from before the rule.
        const again = await submit({ ...ask, ...(workflow === 'research' ? { topic: 'soil' } : {}) }, from)
        assert.deepEqual([again.work, again.duplicate], [work, true], what)
        assert.equal((await call(socketPath(home), 'work.show', { work })).memory === undefined, project !== 'garden', `${what}: the Memory`)
      }
    assert.match(await refusal({ workflow: 'research', task: question, topic: 'soil' }), /^topic: .*name it with project/)
    assert.equal((await call(socketPath(home), 'status', {})).todo.unlisted.works.items.length, 0, 'a Work with a topic is of no item')
    assert.deepEqual([await read(), await read('garden')], [list, []])
    assert.equal((await submit({ workflow: 'brainstorm', task: prose, replay: 'again' })).duplicate, false, 'a replay needs neither')

    // An item of the list, whatever the key says.
    const yml = join(dir, 'task.yml')
    writeFileSync(yml, JSON.stringify(change('By hand').task))
    const cli = (...more: string[]) => system(home, 'work', 'submit', '--repository', repo, '--task', yml, ...more)
    const named = await cli('--item', 'open-2', '--key', numbered('open-3/1'))
    assert.equal(named.status, 0, named.stderr)
    const { work, itemAdded } = JSON.parse(named.stdout)
    assert.equal(itemAdded, undefined)
    assert.equal(JSON.parse((await system(home, 'work', 'show', '--work', work)).stdout).item, 'open-2')
    const worksOf = async (project = 'repo') =>
      Object.fromEntries((await call(socketPath(home), 'todo.list', { project })).items.map(({ id, works }) => [id, works.map((one) => one.id)]))
    const linked = await worksOf()
    assert.deepEqual([linked['open-2'], linked['open-3']], [[work], []])
    assert.deepEqual(await read(), list)

    // What is refused leaves the list as it was, at whatever point.
    const fresh = { ...change('  A new: thing #1 '), item: 'fresh' }
    assert.match(await refusal({ ...fresh, tier: 'economy' }), /no Worker with .*tier\.economy/)
    assert.match(await refusal({ ...fresh, key: numbered('open-3/1') }), /already admitted Work/)
    assert.deepEqual(await read(), list)
    writeFileSync(marker, 'works')
    await assert.rejects(submit(fresh, machine))
    const { id, changes } = JSON.parse(readFileSync(marker, 'utf8'))
    assert.deepEqual([id, changes[0].set.title], ['fresh', 'A new: thing #1'], 'the item is in the list before the Work is recorded')
    rmSync(marker)
    assert.deepEqual(await read(), list, 'and goes when the Work could not be')
    assert.deepEqual(
      (await history('fresh')).map((one) => [one.machine, one.removed]),
      [
        [machine, undefined],
        [machine, true],
      ],
      'both are kept',
    )
    // What cannot be written says what to mend and what to give.
    writeFileSync(marker, 'items')
    const full = await refusal(fresh)
    assert.match(
      full,
      /^item: fresh could not be added to the work list of the Project repo: .*disk is full; mend .*send this request again.*or give item with the id/,
    )
    rmSync(marker)
    assert.deepEqual(await read(), list)

    const first = await submit(fresh)
    assert.equal(first.itemAdded, true)
    const written = await read()
    const again = await submit(fresh)
    assert.deepEqual([again.work, again.duplicate, again.itemAdded, await read()], [first.work, true, undefined, written])
    // The item is no part of the request, so one sent as to a release without the field finds its Work.
    for (const item of [undefined, 'open-1']) assert.equal((await submit({ ...fresh, item })).work, first.work)
    const items = (await call(socketPath(home), 'todo.list', { project: 'repo' })).items
    assert.deepEqual(
      items.filter(({ id }) => id === 'fresh').map(({ title, when }) => [title, when]),
      [['A new: thing #1', 'now']],
    )
    const both = await Promise.all(['One', 'Two'].map((title) => submit({ ...change(title), item: 'pair' })))
    assert.deepEqual(both.map((one) => one.itemAdded).toSorted(), [true, undefined])
    assert.deepEqual((await worksOf()).pair!.toSorted(), both.map((one) => one.work).toSorted())

    // The first item of a list, also from another machine.
    const { work: begun } = await submit({ workflow: 'brainstorm', project: 'bare', task: prose, item: 'first' }, machine)
    assert.deepEqual(await worksOf('bare'), { first: [begun] })
    assert.deepEqual(readdirSync(join(home, 'projects', 'bare')), [], 'a list makes no file')
    assert.match(await refusal({ workflow: 'brainstorm', project: 'garden', task: prose }), /has no item that is not done.*topic with the slug/)
    // A refusal that names items stays short, however long their ids are.
    await call(socketPath(home), 'todo.add', { project: 'garden', id: 'l'.repeat(60_000), title: 'Long', when: 'now' })
    const short = await refusal({ workflow: 'brainstorm', project: 'garden', task: prose })
    assert.ok(short.length < 2_000 && /not done are lll.*topic with the slug/.test(short), `${short.length} characters`)

    const client = await connect(t, home)
    for (const [more, why] of [
      [{}, /^refused: item: /],
      [{ item: 'open-1', topic: 'soil' }, /^refused: topic: /],
    ] as const) {
      const mcp = await client.call('work_submit', { ...change('Alike'), task: JSON.parse(readFileSync(yml, 'utf8')), ...more })
      const shell = await cli(...Object.entries(more).flatMap(([name, value]) => [`--${name}`, value]))
      assert.match(mcp.content[0].text, why)
      assert.equal(shell.stderr.trim(), mcp.content[0].text)
    }
  })

  test('a machine the settings let submit marks a research result, whose note no answer gives with an email; a Work that runs, is no research or is unknown refuses the whole mark in the words of the own machine, and cleaning and a machine without that right are refused', {
    timeout: 300_000,
  }, async (t) => {
    const machine = 'laptop-5m'
    const capabilities = ['research.investigate', 'research.synthesis', 'develop.implement']
    const { home, repo } = site(t, [{ ref: 'claude-code/1', tokenRef: 'TOKEN', capabilities }])
    writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
    const path = join(home, 'cordis.patch.yml')
    // The settings of this Host allow a removal, so that only the sender is why one is refused.
    const boot = [...JSON.parse(readFileSync(path, 'utf8')), { id: 'research', config: { delete: true } }]
    const names = (...listed: string[]) => ({ id: 'machines', config: { names: listed } })
    writeFileSync(path, JSON.stringify([...boot, names(machine)]))
    mkdirSync(join(home, 'projects', 'garden'), { recursive: true })
    await serve(t, home)
    const research = async (key: string, plan: object) => {
      const asked = { title: 'Answer a question.', goal: `What is known?\nFAKE ${JSON.stringify(plan)}`, decides: 'A course.', evidence: 'A quoted page.' }
      return (await call(socketPath(home), 'work.submit', { workflow: 'research', project: 'garden', reports: 1, task: asked, key: numbered(key) })).work
    }
    const work = await research('mark/1', { mode: 'text', texts: { 'reports-1.report': 'A report.', synthesis: 'An answer.' } })
    const done = await finished(home, work)
    assert.equal(done.status, 'succeeded', done.reason)
    const runs = await research('mark/2', { mode: 'hang' })
    const { work: code } = await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum.', { mode: 'hang' }), key: numbered('mark/3') })

    const from = (sender: string | undefined, operation: string, params: object) => request(socketPath(home), operation, params, undefined, sender)
    const refusal = async (sender: string | undefined, operation: string, params: object) => {
      const error = await from(sender, operation, params).then(
        () => assert.fail(`${operation} of ${sender} was carried out`),
        (error: unknown) => error,
      )
      assert.ok(error instanceof ApiError, String(error))
      return `${error.code}: ${error.message}`
    }
    const markOf = async () => (await call(socketPath(home), 'research.show', { work })).handled
    for (const [other, why] of [
      [runs, /^refused: .*still running/],
      [code, /^refused: .*of the Workflow development, not research/],
      ['w-0000000000000000', /^not_found: .*holds no Work w-0000000000000000/],
    ] as const) {
      const asked = { works: [work, other], handled: 'dropped' }
      const said = await refusal(machine, 'research.change', asked)
      assert.match(said, why)
      assert.equal(said, await refusal(undefined, 'research.change', asked), 'the same words as on the machine of the Host')
      assert.equal(await markOf(), undefined, 'the good one named with it has no mark')
    }

    const note = 'Told ann@example.com, then https://example.org/page'
    assert.deepEqual(await from(machine, 'research.change', { works: [work], handled: 'findings', note }), { changed: [work] })
    const { at, ...mark } = (await markOf())!
    assert.ok(Date.parse(at) <= Date.now())
    assert.deepEqual(mark, { to: 'findings', note: 'Told [email], then https://example.org/page' })
    assert.deepEqual(
      (await call(socketPath(home), 'research.list', { handled: 'yes' })).results.map(({ handled }) => handled),
      [{ at, ...mark }],
    )

    for (const remove of [true, false])
      assert.match(await refusal(machine, 'research.clean', { delete: remove }), /^refused: .*may not ask for research\.clean;/)
    const entry = { name: machine, mode: 'read-only', token: `sha256:${'a'.repeat(64)}`, until: '2999-12-31' }
    for (const [what, rows] of [
      ['not listed', [names('another')]],
      ['listed only to read', [{ id: 'mcp', config: { serve: { https: 8444, command: ['false'] }, devices: [entry] } }]],
    ] as const) {
      writeFileSync(path, JSON.stringify([...boot, ...rows]))
      assert.match(await refusal(machine, 'research.change', { works: [work], handled: 'no' }), /do not list the machine laptop-5m/, what)
    }
    assert.deepEqual(await markOf(), { at, ...mark }, 'a refused one leaves the mark')
  })

  test('a device that only the `mcp` row names submits a Work over the HTTP address, up to the limit of its entry; an entry or a row that gives no right to submit refuses the next call of a client that is connected', {
    timeout: 300_000,
  }, async (t) => {
    const machine = 'laptop-8r'
    const token = 'invented-token-of-the-laptop'
    const { dir, home, repo } = site(t)
    const path = join(home, 'cordis.patch.yml')
    const boot = JSON.parse(readFileSync(path, 'utf8'))
    const record = join(dir, 'starts')
    const entry = { name: machine, mode: 'submit', token: `sha256:${createHash('sha256').update(token).digest('hex')}`, until: '2999-12-31', works: 1 }
    const command = [process.execPath, resolve(import.meta.dirname, '../../beside/tests/support/tailscale.ts'), record, 'stay']
    const row = (...devices: object[]) => ({ id: 'mcp', config: { serve: { https: 8444, command }, devices } })
    const names = (config: object, more: object = {}) => ({ id: 'machines', config, ...more })
    const write = (...rows: object[]) => writeFileSync(path, JSON.stringify([...boot, ...rows]))
    write(row(entry))
    const child = await serve(t, home)
    await until(() => existsSync(record) && readFileSync(record, 'utf8').includes('\n'), 'the command of the address runs')
    const address = JSON.parse(readFileSync(record, 'utf8').split('\n')[0]!).args.at(-1) as string
    const submit = async (key: string) => {
      const submission = { repository: repo, item: 'device', task: task('Add sum.', { ...adds, until: join(dir, 'release') }), key: numbered(key) }
      const response = await fetch(`${address}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'work_submit', arguments: submission } }),
      })
      return JSON.parse((await response.text()).replace(/^[^{]*/, '')).result
    }
    const first = await submit('device/1')
    assert.equal(first.isError, undefined, JSON.stringify(first.content))
    const { work } = first.structuredContent
    assert.equal((await call(socketPath(home), 'work.show', { work })).submittedFrom, machine)
    assert.match((await submit('device/2')).content[0].text, new RegExp(`has 1 Works that have not ended, and may have 1: ${work}`))

    // A client that stays connected while the settings change. Each edit holds for its next call, with no wait for the Host to follow the file.
    const client = await connect(t, home, ['--submit', machine])
    const none = /settings of this Host do not list the machine laptop-8r/
    const unread = /settings of this Host cannot be read/
    for (const [what, rows, why] of [
      ['a name on the machines row', [names({ names: [machine] })], undefined],
      ['neither row', [], none],
      ['read-only', [row({ ...entry, mode: 'read-only' })], none],
      ['past its last day', [row({ ...entry, until: '2026-01-01' })], none],
      ['a disabled row', [{ ...row(entry), disabled: true }], none],
      ['another name', [row({ ...entry, name: 'another' }), names({ names: ['another'] })], none],
      ['the machines row disabled', [row(entry), names({ names: [machine] }, { disabled: true })], none],
      ['an entry that does not fit', [row({ ...entry, works: 0 }), names({ names: [machine] })], unread],
      ['a machines row that does not fit', [names({ names: [machine], works: 0 })], unread],
    ] as [string, object[], RegExp?][]) {
      write(row(entry))
      assert.equal((await client.call('work_list', {})).isError, undefined, `before: ${what}`)
      write(...rows)
      const { isError, content, _meta } = await client.call('work_list', {})
      assert.deepEqual([isError, _meta?.['system/errorCode']], why ? [true, 'refused'] : [undefined, undefined], what)
      if (why) assert.match(content[0].text, why, what)
      assert.ok(!content[0].text.includes(token) && !content[0].text.includes(entry.token.slice('sha256:'.length)), what)
    }
    assert.equal((await call(socketPath(home), 'host.status', {})).pid, child.pid)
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
    const { noReadingSince, ...account } = await seen()
    assert.ok(noReadingSince, 'the stand-in gives a probe no reading')
    assert.deepEqual(account, { account: 'claude-code/1', state: 'blind', used: {}, operator: [] })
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
    const { dir, home, repo } = site(t, [{ ref: 'claude-code/1', tokenRef: 'TOKEN_ONE' }])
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
    // Its Work succeeds: the Schedule asks the Question of a failed one again at its next turn, in a Work of its own.
    const answered = `FAKE ${JSON.stringify({ mode: 'text', text: 'Nothing.' })}`
    ask(`Say what is new.\n${answered}`)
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
    ask(`Say what is new since then.\n${answered}`)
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

  test('a backup holds no login that is linked or moved, also while it runs, keeps two names of one file one, and the documented restore puts it back', async (t) => {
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
    writeFileSync(join(notes, 'm.txt'), 'a note')
    writeFileSync(join(notes, 'pair-1'), 'two names')
    linkSync(join(notes, 'pair-1'), join(notes, 'pair-2'))
    writeFileSync(join(home, 'cordis.patch.yml'), '[]\n')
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
    for (const name of ['moved', 'early']) writeFileSync(join(home, 'accounts', 'codex', '1', name), 'a login')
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
      return JSON.parse(run.stdout) as { path: string; leftOut: string[] }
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
    const report = await during(
      `save(home + '/.credentials.yaml', 'a login')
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
    assert.deepEqual(
      report.leftOut,
      [
        'attachments/last',
        'projects/account/auth.json',
        'projects/repo/secret',
        'projects/repo/token',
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
    const pair = ['pair-1', 'pair-2'].map((name) => statSync(join(report.path, 'projects', 'repo', name)).ino)
    assert.equal(pair[0], pair[1], 'two names of one file stay one')

    // The credentials are a link here, which is made to lead to another file of the home meanwhile.
    for (const name of ['one', 'two']) writeFileSync(join(notes, name), 'a login')
    rmSync(join(home, '.credentials.yaml'))
    symlinkSync(join(notes, 'one'), join(home, '.credentials.yaml'))
    const { leftOut } = await during(
      '',
      afterState(`fs.rmSync(home + '/.credentials.yaml')
  fs.symlinkSync(notes + '/two', home + '/.credentials.yaml')`),
    )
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
      writeFileSync(join(copy, 'cordis.patch.yml'), text)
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
      writeFileSync(join(at, 'cordis.patch.yml'), 'later')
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
        writeFileSync(join(at, 'cordis.patch.yml'), 'later')
        const restored = await restore(name)
        assert.equal(restored.status, 0, restored.stderr)
        assert.equal(readFileSync(join(at, 'cordis.patch.yml'), 'utf8'), text, name)
        const [replaced] = readdirSync(`${at}-replaced`)
        assert.equal(readFileSync(join(`${at}-replaced`, replaced!, 'cordis.patch.yml'), 'utf8'), 'later', 'the file it replaces is set aside')
        assert.deepEqual(kept(), copies, 'both places are as they were')
        // The directory is named by the second.
        rmSync(`${at}-replaced`, { recursive: true })
      }
    }

    // The block that copies the store beside a serving Host, for a user whose files others may read.
    const copyPage = readFileSync(resolve(import.meta.dirname, '../../../docs/operations/rehearse-a-release.md'), 'utf8')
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
    for (const old of ended) {
      const shown = await call(socketPath(home), 'work.show', { work: old.id })
      assert.partialDeepStrictEqual(shown, old)
    }
    const attempts = carried.steps.flatMap((step) => step.attempts)
    // The period of this Work alone: the unfinished one is of the same Workflow, and goes on.
    const end = new Date(Date.parse(carried.admittedAt) + 1).toISOString()
    const { workflows } = await call(socketPath(home), 'work.report', { since: carried.admittedAt, until: end })
    assert.deepEqual(
      workflows!.map(({ workflow, attempts }) => [workflow, attempts]),
      [['brainstorm', attempts.length]],
      'its Attempts are in the report',
    )
    assert.ok(
      Object.values(artifacts).some(({ kind, text }) => kind === 'worker-prompt' && text),
      'a Worker prompt of the stored release is read',
    )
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

  test('a backup refuses a damaged attachment, a damaged store, a second run of its home or into its destination, a disk without modes or links and a destination that is not closed to others or in the home, keeps the newest n, and removes only what it made', {
    timeout: 300_000,
  }, async (t) => {
    const { dir, home, repo } = site(t)
    const host = await serve(t, home)
    const view = await finished(home, (await call(socketPath(home), 'work.submit', { repository: repo, task: task('Add sum with a test.', adds) })).work)
    const { text } = await call(socketPath(home), 'artifact.read', { artifact: view.task })
    host.kill('SIGTERM')
    await exited(host)
    symlinkSync('missing-schedule-state', join(home, 'schedules'))
    const to = join(dir, "it's copies")
    // What looks like a backup and is none, a directory of the operator, and what a killed run leaves.
    const others = ['.system-backup-partial-notes', ...[0, 1, 2].map((n) => `2000-01-01T00-00-00.00${n}Z`)]
    for (const name of [...others, '.system-backup-partial-2000-01-02T00-00-00.000Z']) mkdirSync(join(to, name), { recursive: true })
    // Each lacks one thing: the whole manifest, the store, and a store that is no link.
    const manifest = { made: 'system backup', home, at: '2000-01-01T00:00:00.000Z', works: 1, artifacts: 1, bytes: 1 }
    for (const [n, name] of others.slice(1).entries())
      writeFileSync(join(to, name, 'backup.json'), JSON.stringify(n === 0 ? { ...manifest, at: undefined } : manifest))
    writeFileSync(join(to, others[1]!, 'state.sqlite'), '')
    symlinkSync('backup.json', join(to, others[3]!, 'state.sqlite'))
    /** A backup that fails with `status` and `says` why, and leaves `at` as it was. */
    const refuses = async (says: RegExp | string, args: string[], { status = 1, at = to } = {}) => {
      const before = tree(at)
      const run = await backup(home, ...args)
      assert.deepEqual([run.status, run.stdout, tree(at)], [status, '', before], run.stderr)
      assert.ok(typeof says === 'string' ? run.stderr.includes(says) : says.test(run.stderr), run.stderr)
      return run.stderr
    }
    const run = async (keep: number, from = home) => {
      const result = await backup(from, '--to', to, '--keep', String(keep))
      assert.equal(result.status, 0, result.stderr)
      const report = JSON.parse(result.stdout) as { path: string; leftOut: string[] }
      assert.deepEqual(report.leftOut, ['schedules'], 'a broken entry is named; an absent entry is not')
      return report.path.slice(to.length + 1)
    }
    for (const mode of [0o720, 0o702]) {
      chmodSync(to, mode)
      const close = /chmod go-w '.*'(?=[;\n])/.exec(await refuses('may be written by other users', ['--to', to]))
      assert.equal((await execute('sh', ['-c', close![0]])).status, 0)
      assert.equal(statSync(to).mode & 0o777, 0o700, 'the command it names closes the directory')
    }
    await refuses(/^host backup: \/usr belongs to another user: .*mkdir -m 700/, ['--to', '/usr'])

    const first = await run(2)
    const { release, ...earlier } = JSON.parse(readFileSync(join(to, first, 'backup.json'), 'utf8')) as Record<string, unknown>
    assert.equal(release, git(import.meta.dirname, 'rev-parse', 'HEAD'), 'the commit of the code that made it')
    // One without it, as an earlier release made, counts all the same: it is shared with and removed.
    writeFileSync(join(to, first, 'backup.json'), JSON.stringify(earlier))
    const second = await run(2)
    const inode = (name: string) => statSync(join(to, name, attachment(text))).ino
    assert.equal(inode(second), inode(first), 'an unchanged attachment is shared with the previous backup')
    assert.notEqual(inode(second), statSync(join(home, attachment(text))).ino, 'and never with the live home')
    // A copy that went bad is not shared: the next one takes the bytes of the live home.
    chmodSync(join(to, second, attachment(text)), 0o600)
    writeFileSync(join(to, second, attachment(text)), 'rot')
    const third = await run(2)
    assert.deepEqual(readdirSync(to).sort(), [...others, second, third, ...backupLockFiles], 'only the oldest one and the leftover are removed')

    // In the home a backup goes into `backups/` alone, whatever link leads elsewhere.
    mkdirSync(join(home, 'projects'), { recursive: true })
    symlinkSync(join(home, 'projects'), join(dir, 'into'))
    for (const inside of [home, join(home, 'projects', 'x'), join(home, 'backups-2'), join(dir, 'into', 'x')])
      await refuses(/^host backup: .*\/backups\/.*\n$/, ['--to', inside], { at: home })
    await refuses(/contains the Host home/, ['--to', dir])

    // Another home into the same destination: neither shares with nor prunes the backups of this one.
    const other = join(dir, 'other')
    cpSync(home, other, { recursive: true, verbatimSymlinks: true })
    const theirs = await run(1, other)
    assert.notEqual(inode(theirs), inode(third))
    // An older backup that cannot be deleted costs this run no copy.
    const stuck = join('attachments', 'v1', 'files')
    chmodSync(join(to, third, stuck), 0o500)
    const last = await backup(home, '--to', to, '--keep', '1')
    const doomed = `.system-backup-partial-${third}`
    assert.equal(last.status, 0, last.stderr)
    assert.ok(last.stderr.includes(`host backup: could not remove ${join(to, doomed)}: `), last.stderr)
    chmodSync(join(to, doomed, stuck), 0o700)
    rmSync(join(to, doomed), { recursive: true })

    for (const [locked, at] of [
      [home, join(dir, 'elsewhere')],
      [to, to],
    ] as const) {
      const lock = await acquireLock(locked, 'Host backup')
      await refuses(`a Host backup is already running on ${locked}`, ['--to', at], { status: 3 })
      await lock.release()
    }
    /** A backup into `to` for which `change` was made to `fs`, as an odd disk or another user would. */
    const altered = (change: string) => {
      const odd = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const { lstatSync, mkdirSync } = fs
${change}
syncBuiltinESMExports()`
      return execute(
        process.execPath,
        ['--import', `data:text/javascript,${encodeURIComponent(odd)}`, launcher, 'backup', '--to', to, '--keep', '1'],
        environment(home),
      )
    }
    const { path: strange } = JSON.parse(last.stdout) as { path: string }
    const own = await altered(`fs.lstatSync = (path, ...rest) => {
  const stat = lstatSync(path, ...rest)
  if (path === ${JSON.stringify(strange)}) stat.uid += 1
  return stat
}`)
    assert.equal(own.status, 0, own.stderr)
    assert.ok(existsSync(strange), 'one that another user owns is no backup of this one, and stays')
    const before = tree(to)
    // A disk that keeps no modes, on which others could read the copy, and one without links.
    for (const change of [
      `fs.mkdirSync = (path, ...rest) => { mkdirSync(path, ...rest); if (path.includes('partial')) fs.chmodSync(path, 0o755) }`,
      `fs.linkSync = () => { throw Object.assign(new Error('EPERM: link'), { code: 'EPERM', syscall: 'link' }) }`,
    ]) {
      const unfit = await altered(change)
      assert.deepEqual([unfit.status, unfit.stdout, tree(to)], [1, '', before], unfit.stderr)
      assert.match(unfit.stderr, /^host backup: the disk of .* does not keep .*: name a directory on another disk with --to.*\n$/)
    }

    const store = (sql: string) => inStore(home, (database) => database.exec(sql))
    const file = join(home, attachment(text))
    const args = ['--to', to, '--keep', '1']
    // Every record can still be read: only SQLite's own check finds the row that breaks its table's rule.
    store('PRAGMA ignore_check_constraints = ON; CREATE TABLE harmed (n CHECK (n > 0)); INSERT INTO harmed VALUES (0)')
    await refuses("fails SQLite's integrity check", args)
    store('DROP TABLE harmed')
    chmodSync(file, 0o600)
    writeFileSync(file, text.replace('Add', 'add'))
    await refuses(view.task, args)
    rmSync(file)
    await refuses(view.task, args)
  })

  test('an edit of a Worker row adds, changes and removes Accounts while the Host serves, keeps the running Attempt, and a refused row keeps its Workers; while it lists none the Host is ready and has no Worker of it', {
    timeout: 300_000,
  }, async (t) => {
    const one = { ref: 'claude-code/1', tokenRef: 'TOKEN_ONE' }
    const two = { ref: 'claude-code/2', tokenRef: 'TOKEN_TWO' }
    const unset = { ref: 'claude-code/3', tokenRef: 'TOKEN_NONE' }
    const { dir, home, repo } = site(t, [], 3)
    const path = join(home, 'cordis.patch.yml')
    const boot = JSON.parse(readFileSync(path, 'utf8'))
    const save = (accounts: object[] | undefined, ...others: object[]) =>
      writeFileSync(path, JSON.stringify([boot[0], { id: 'claude-code', config: { ...boot[1].config, accounts } }, ...others]))
    const tokens = (...names: string[]) =>
      writeFileSync(join(home, '.credentials.yaml'), `version: 1\nrefs:\n${names.map((name) => `  ${name}: value-of-${name}\n`).join('')}`, { mode: 0o600 })
    tokens('TOKEN_ONE')
    const child = await serve(t, home)
    const accounts = async () =>
      (await call(socketPath(home), 'worker.list', {})).workers
        .filter(({ ref }) => /^(claude-code|codex)\//.test(ref))
        .sort((a, b) => a.ref.localeCompare(b.ref))
    const refs = async () => (await accounts()).map(({ ref }) => ref).join(' ')
    const account = async (ref: string) => (await accounts()).find((worker) => worker.ref === ref)!
    const settings = async () => {
      const status = await call(socketPath(home), 'host.status', {})
      assert.deepEqual([status.pid, status.ready], [child.pid, true])
      return status.settings!
    }
    const comes = (holds: () => Promise<boolean>, what: string) => until(holds, async () => `${what}: ${JSON.stringify([await refs(), await settings()])}`)
    const submit = async (words: string, plan: object) =>
      (await call(socketPath(home), 'work.submit', { repository: repo, task: task(words, { ...adds, ...plan }) })).work

    assert.deepEqual([await refs(), await settings()], ['', { pendingRestart: [] }], 'a Host that starts with no Account')
    save([one])
    await comes(async () => (await refs()) === 'claude-code/1', 'the first Account is not listed')

    const first = await submit('Outlive the Account.', { until: join(dir, 'release'), out: join(dir, 'first.json') })
    await appears(join(dir, 'first.json'))
    // An Account whose credential is as new as the Account takes the next step; one with no stored credential is signed out, and an edit of another keeps that.
    tokens('TOKEN_ONE', 'TOKEN_TWO')
    save([one, two, unset])
    await comes(async () => (await refs()) === 'claude-code/1 claude-code/2 claude-code/3', 'the new Accounts are not listed')
    assert.deepEqual(await settings(), { pendingRestart: [] })
    const second = await submit('Use the new Account.', { out: join(dir, 'second.json') })
    assert.equal((await finished(home, second)).steps[0]!.attempts.at(-1)!.worker, 'claude-code/2')
    assert.equal(JSON.parse(readFileSync(join(dir, 'second.json'), 'utf8')).env.CLAUDE_CODE_OAUTH_TOKEN, 'value-of-TOKEN_TWO')
    assert.equal((await account(unset.ref)).state, 'signed-out')
    save([one, { ...two, models: { economy: 'haiku' } }, unset])
    await comes(async () => (await account(two.ref)).capabilities.includes('tier.economy'), 'the changed Account is not listed')
    assert.equal((await account(unset.ref)).state, 'signed-out')

    // The Account of the running Attempt leaves, and comes back as full as it was.
    save([two])
    await comes(async () => (await refs()) === 'claude-code/2', 'the removed Account is still listed')
    assert.equal((await call(socketPath(home), 'work.show', { work: first })).status, 'running')
    save([one])
    await comes(async () => (await refs()) === 'claude-code/1', 'the Account is not listed again')
    const third = await submit('Wait for the full Account.', {})
    assert.equal((await call(socketPath(home), 'work.show', { work: third })).waiting, 'an Account: claude-code/credential/TOKEN_ONE runs 1 of 1 Attempts')
    writeFileSync(join(dir, 'release'), '')
    for (const work of [first, third]) {
      const { status, reason, steps } = await finished(home, work)
      assert.deepEqual([status, steps[0]!.attempts.map((attempt) => attempt.worker)], ['succeeded', ['claude-code/1']], reason)
    }

    // The last Account leaves, and with it the last Worker, also where the row has no list.
    for (const none of [[], undefined]) {
      save(none)
      await comes(async () => (await refs()) === '', `a Worker is left with ${none ? 'an empty list' : 'no list'}`)
      assert.deepEqual(await settings(), { pendingRestart: [] })
      save([one])
      await comes(async () => (await refs()) === 'claude-code/1', 'the Account is not listed again')
    }

    // A refused row changes nothing of its own; the good row beside it applies, and the work row waits for a restart.
    boot[0].config.slots = 4
    const email = 'ann.person@example.com'
    save([one, one], { id: 'no-such-row', config: {} }, { id: 'codex', config: { command: fakeCodex, accounts: [{ ref: 'codex/1' }] } })
    await comes(async () => /claude-code.*lists the Account claude-code\/1 twice/.test((await settings()).reason ?? ''), 'the refusal is not reported')
    assert.deepEqual([await refs(), (await settings()).pendingRestart], ['claude-code/1 codex/1', ['work']])
    assert.match((await settings()).reason!, /patch: entry "no-such-row" not found/, 'a patch that reaches no row is named')
    // Every client reads the reason, so it says where the fault is and never shows an email.
    for (const [text, told] of [
      [`- id: codex\n  config: "${email}" x\n`, 'cordis.patch.yml: settings refused: host: failed to parse patches: UNEXPECTED_TOKEN at line 2, column 36'],
      // With the row of the fake CLI: the one of the Profile would run the real CLI.
      [JSON.stringify([...boot, { id: 'gemini-website', config: { [`email:${email}`]: 1 } }]), 'Unrecognized key: "email:<email>"'],
    ] as const) {
      writeFileSync(path, text)
      await comes(async () => (await settings()).reason?.includes(told) === true, `not reported: ${told}`)
      assert.ok(!(await settings()).reason!.includes(email))
    }

    // An Attempt on a removed Account is still cancelled with the Host, and keeps its change.
    save([one])
    await comes(async () => (await refs()) === 'claude-code/1' && (await settings()).reason === undefined, 'the fixed file still has a reason')
    const last = await submit('Stop with the Host.', { mode: 'hang', pids: join(dir, 'last.pids') })
    await appears(join(dir, 'last.pids'))
    save([two])
    await comes(async () => (await refs()) === 'claude-code/2', 'the removed Account is still listed')
    child.kill('SIGTERM')
    assert.equal(await exited(child), 0, 'the Host stops within its limit, past which it exits 1')
    await serve(t, home)
    const stopped = (await call(socketPath(home), 'work.show', { work: last })).steps[0]!.attempts[0]!
    assert.equal(stopped.status, 'cancelled')
    assert.ok(stopped.change, stopped.reason)
    assert.equal(git(repo, 'show', `${stopped.change.commit}:half.txt`), 'interrupted edit', 'the cancelled Attempt keeps what its Worker had written')
  })

  test('a cancelled Work leaves no process of a CLI that ignores the first signal, and work wait tells how it ended', { timeout: 300_000 }, async (t) => {
    const { dir, home, repo } = site(t)
    await serve(t, home)
    const pids = join(dir, 'pids')
    const { work } = await call(socketPath(home), 'work.submit', {
      repository: repo,
      task: task('No longer wanted.', { mode: 'hang', pids, ignoresTerm: true, out: join(dir, 'seen.json') }),
    })
    await appears(pids, 120_000)
    const { cwd } = JSON.parse(readFileSync(join(dir, 'seen.json'), 'utf8'))
    const processes = () => [dirname(cwd), pids].flatMap(matching)
    assert.ok(existsSync(cwd) && processes().length > 1, 'the CLI and its child run')
    const cancelled = await system(home, 'work', 'cancel', '--work', work)
    assert.equal(cancelled.status, 0, cancelled.stderr)
    const { status, stdout, stderr } = await system(home, 'work', 'wait', '--work', work)
    assert.deepEqual([status, JSON.parse(stdout)], [6, { id: work, status: 'cancelled', reason: 'a client cancelled the Work' }], stderr)
    assert.deepEqual(processes(), [], 'no process is left')
  })
})
