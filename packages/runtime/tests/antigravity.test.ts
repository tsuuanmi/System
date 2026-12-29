/** The Antigravity Worker against a fake CLI (fixtures/fake-agy.mjs) on real git and the real `ctx.subprocess`. */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { snapshot } from '@system/git'
import type { WorkerRequest } from '@system/work'
import { antigravityWorkers, type AntigravityConfig, type Deps } from '../src/antigravity.ts'
import { codexWorkers } from '../src/codex.ts'
import {
  abandoned,
  agyHome,
  agyModeOf,
  agyUsage,
  bootTree,
  fakeAgy,
  git,
  makeRepo,
  makeRequest,
  marked,
  operatorLogins,
  quietHostHomes,
  scratch,
  TEXT_SCHEMA,
  until,
  WORK,
} from './support/index.ts'

const LINUX = { timeout: 300_000, skip: process.platform !== 'linux' && 'the row needs Linux' }
const account = { ref: 'antigravity/1', model: 'gemini-4-neon-high' }

async function setup(t: TestContext, config: AntigravityConfig = {}) {
  const repo = makeRepo(t)
  const root = scratch(t, undefined, '/var/tmp')
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const homes = quietHostHomes(t)
  const { login, usage } = agyHome(t)
  const [worker] = antigravityWorkers({ command: fakeAgy, root, accounts: [account], ...config }, { subprocess, modeOf: agyModeOf })
  const out = join(scratch(t), 'seen.json')
  const request = (plan: object = {}, over: Partial<WorkerRequest> = {}) =>
    makeRequest(repo, { produces: 'text', step: 'review', instructions: `Review it.\nFAKE ${JSON.stringify({ out, ...plan })}`, ...over })
  const run = async (plan?: object, over?: Partial<WorkerRequest>) => worker!.run(await request(plan, over))
  return { repo, root, homes, login, usage, subprocess, worker: worker!, out, request, run, seen: () => JSON.parse(readFileSync(out, 'utf8')) }
}

test(
  'a review is asked on stdin in an empty directory beside a clone of the base commit that does not know the repository, and gives the text, the model and the usage that the CLI printed; a change step starts nothing',
  LINUX,
  async (t) => {
    const { repo, root, out, request, run, seen, worker } = await setup(t)
    // What the CLI runs outside its sandbox when it starts in a directory or a repository that holds it.
    mkdirSync(join(repo, '.agents'))
    for (const file of ['hooks.json', 'mcp_config.json']) writeFileSync(join(repo, '.agents', file), '{}')
    git(repo, 'add', '.agents')
    for (const text of ['second\n', 'third\n']) {
      writeFileSync(join(repo, 'README.md'), text)
      git(repo, 'commit', '-qam', text.trim())
    }
    const base = await snapshot(repo, 'HEAD~1')
    const script =
      'git rev-parse --git-dir 2>/dev/null || echo in no repository; cd ../work; ls .agents; git rev-parse HEAD; git log --format=%s; cat README.md; echo "remotes: $(git remote)"; echo "status: $(git status --porcelain)"; echo "names it: $(grep -rlaF "$1" .)"'
    const { base: _, ...rest } = await request({ text: '# Findings\n\nNone “here”.', reason: 'read it all', run: ['sh', '-c', script, 'sh', repo] })
    const result = await worker.run({ ...rest, base })
    assert.deepEqual(
      [result.status, result.text, result.summary, result.model],
      ['succeeded', '# Findings\n\nNone “here”.', 'read it all', 'gemini-4-neon-high-announced'],
      result.reason,
    )
    const { durationMs, ...used } = result.usage!
    assert.deepEqual([used, durationMs! > 0], [{ inputTokens: 17610, cacheReadTokens: 12040, outputTokens: 928 }, true])
    const { argv, cwd, entries, stdin, ran, schema } = seen()
    const dir = join(root, `${WORK}_a-1`)
    assert.deepEqual([cwd, entries], [join(dir, 'away'), []])
    assert.equal(ran, `in no repository\nhooks.json\nmcp_config.json\n${base.commit}\nsecond\ninit\nsecond\nremotes: \nstatus: \nnames it: \n`)
    assert.deepEqual(argv, [
      '--model',
      'gemini-4-neon-high',
      '--settings',
      join(dir, 'settings.json'),
      '--sandbox',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--json-schema',
      join(dir, 'result-schema.json'),
      '--disable-slash-commands',
      '--no-server',
    ])
    assert.deepEqual(schema, TEXT_SCHEMA)
    assert.match(stdin, /^[^\n]+\n$/, 'one line')
    assert.deepEqual(JSON.parse(stdin), { event: 'user', message: { content: result.prompt } })
    for (const part of [
      'Review it.',
      `Your working directory is ${join(dir, 'work')}.`,
      `a git checkout of commit ${base.commit}`,
      'started in an empty directory',
      `Read and run commands in ${join(dir, 'work')}, `,
      `with \`cd ${join(dir, 'work')}\``,
      'read `AGENTS.md` in its root',
    ])
      assert.ok(result.prompt!.includes(part), part)
    const limits = result.prompt!.slice(result.prompt!.indexOf('The settings of this run'))
    for (const part of [
      'ends your turn',
      'the text is lost',
      `Write only in ${join(dir, 'tmp')} `,
      'change nothing in the checkout',
      'Open no URL',
      'has no remote',
      'Read nothing in the home, in /tmp',
    ])
      assert.ok(limits.includes(part), part)
    assert.match(result.log!, /^\{"event":"init"[^]*"event":"result"/)
    assert.deepEqual([readdirSync(root), git(repo, 'worktree', 'list').trim().split('\n').length], [[], 1])

    const shallow = join(scratch(t), 'shallow')
    git(repo, 'clone', '-q', '--depth', '2', `file://${repo}`, shallow)
    const cut = await worker.run({ ...rest, base: await snapshot(shallow) })
    assert.deepEqual([cut.status, seen().ran.split('\n').slice(4, 7)], ['succeeded', ['third', 'second', 'third']], cut.reason)

    const { base: _none, ...bare } = await request({ text: 'x', run: ['ls', '-A', '../work'] })
    assert.deepEqual([(await worker.run(bare)).status, seen().ran], ['succeeded', ''], 'a step without a repository has an empty directory')

    rmSync(out)
    const change = await run({}, { produces: 'change' })
    assert.deepEqual([change.status, change.reason, existsSync(out)], ['failed', 'the antigravity Worker takes text steps only and makes no change', false])
  },
)

test('the config: one Account or no Worker, for reviews alone, and nothing else is a setting', LINUX, async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const workers = (config?: unknown, platform: NodeJS.Platform = 'linux') => antigravityWorkers(config, { subprocess, platform })
  assert.deepEqual([workers(), workers({}), workers({ accounts: [] })], [[], [], []])
  const root = '/var/lib/system-antigravity'
  assert.throws(
    () => workers({ accounts: [account] }),
    /antigravity row[^]*set root to a directory that only you can write, outside the home, \/tmp, \/srv, any git repository and every path that another row lists in allowWrite/,
  )
  const [regular, ...more] = workers({ root, accounts: [account] })
  assert.deepEqual(
    [regular!.ref, regular!.runtime, regular!.capabilities, regular!.standby, regular!.quotaCeilingPercent, more],
    ['antigravity/1', 'antigravity', ['review.finding'], undefined, undefined, []],
  )
  const [stand] = workers({ root, accounts: [{ ...account, standby: true, quotaCeilingPercent: 60 }] })
  assert.deepEqual([stand!.capabilities, stand!.standby, stand!.quotaCeilingPercent], [[], ['review.finding'], 60])
  for (const [config, named] of [
    [
      { accounts: [account, { ...account, ref: 'antigravity/2' }] },
      /antigravity row[^]*at most one Account, because the vendor forbids the pooling of several[^]*accounts/,
    ],
    [{ accounts: [{ ...account, capabilities: ['develop.implement'] }] }, /capabilities/],
    [{ accounts: [account], sandbox: false }, /sandbox/],
    [{ accounts: [account], useG1Credits: true }, /useG1Credits/],
    [{ accounts: [{ ref: 'antigravity/1' }] }, /accounts\[0\]\.model/],
    [{ accounts: [{ ...account, ref: 'codex/1' }] }, /antigravity\/<number>/],
    [{ accounts: [{ ...account, quotaCeilingPercent: 0.9 }] }, /quotaCeilingPercent/],
    [{ accounts: [{ ...account, quotaCeilingPercent: 100.1 }] }, /quotaCeilingPercent/],
  ] as const)
    assert.throws(() => workers({ root, ...config }), named)
  assert.throws(() => workers({ root, accounts: [account] }, 'darwin'), /antigravity row needs Linux/)
  assert.deepEqual(workers({}, 'darwin'), [])
})

test(
  'the sandbox is on without credits, hides the home, the Host homes, every login and what is not of the system in /, and may write only the temporary directory; a root in a hidden place or a git repository is refused',
  LINUX,
  async (t) => {
    const { homes, repo, run, seen, out, subprocess } = await setup(t)
    const saved = process.env.SYSTEM_TEST_CANARY
    t.after(() => (saved === undefined ? delete process.env.SYSTEM_TEST_CANARY : (process.env.SYSTEM_TEST_CANARY = saved)))
    process.env.SYSTEM_TEST_CANARY = 'canary'
    // A Host home by another name, and the login of another row's Account.
    const real = scratch(t, undefined, '/var/tmp')
    const link = (process.env.SYSTEM_HOME = join(scratch(t, undefined, '/var/tmp'), 'link'))
    symlinkSync(real, link)
    const other = scratch(t, undefined, '/var/tmp')
    codexWorkers({ accounts: [{ ref: 'codex/1', home: other }] }, { subprocess })
    const result = await run({ text: 'x' })
    assert.equal(result.status, 'succeeded', result.reason)
    const {
      settings: { permissions, ...settings },
      env,
      cwd,
    } = seen()
    assert.deepEqual(settings, { agentMode: '', enableTerminalSandbox: true, toolPermission: 'proceed-in-sandbox', useG1Credits: false })
    const tmp = join(dirname(cwd), 'tmp')
    assert.deepEqual([permissions.allow, permissions.ask, env.TMPDIR], [[`read_file(${join(dirname(cwd), 'work')})`, `write_file(${tmp})`], [], tmp])
    const system = [
      'bin',
      'boot',
      'dev',
      'etc',
      'lib',
      'lib32',
      'lib64',
      'libx32',
      'proc',
      'run',
      'sbin',
      'sys',
      'usr',
      'var',
      'lost+found',
      'swap.img',
      'cdrom',
    ]
    const top = readdirSync('/')
    assert.ok(top.includes('home') && top.includes('tmp'))
    const closed = [
      ...top.filter((name) => !system.includes(name)).map((name) => `/${name}`),
      process.env.HOME!,
      homes[0]!,
      link,
      real,
      other,
      ...operatorLogins(),
    ]
    for (const rule of ['execute_url(*)', 'download_url(*)', 'read_url(*)', 'mcp(*)', ...closed.map((path) => `read_file(${path})`)])
      assert.ok(permissions.deny.includes(rule), rule)
    for (const name of system) assert.ok(!permissions.deny.includes(`read_file(/${name})`), name)
    assert.deepEqual(
      [env.HOME, env.AGY_CLI_DISABLE_AUTO_UPDATE, env.SYSTEM_ATTEMPT, env.SYSTEM_TEST_CANARY],
      [process.env.HOME, 'true', `${WORK}/a-1`, undefined],
    )

    rmSync(out)
    const inside = join(scratch(t, undefined, '/var/tmp'), 'root')
    symlinkSync(real, inside)
    const home = process.env.HOME!
    const fits =
      'set root to a directory that only you can write, outside the home, /tmp, /srv, any git repository and every path that another row lists in allowWrite'
    const refusal = async (root: string, more: Partial<Deps> = { modeOf: agyModeOf }) => {
      const [worker] = antigravityWorkers({ command: fakeAgy, root, accounts: [account] }, { subprocess, ...more })
      const { status, reason } = await worker!.run(await makeRequest(repo, { produces: 'text' }))
      assert.ok(status === 'failed' && reason!.endsWith(`: ${fits}`), reason)
      return reason!
    }
    for (const [root, lies, hidden] of [
      [join(home, 'attempts'), join(home, 'attempts'), home],
      [join(inside, 'attempts'), join(real, 'attempts'), real],
      [`/tmp/${WORK}`, `/tmp/${WORK}`, '/tmp'],
    ] as const) {
      const reason = await refusal(root)
      assert.ok(reason.includes(`${lies}, lies in ${hidden},`), reason)
      assert.equal(existsSync(lies), false)
    }
    // The CLI loads the customizations of the repository that it starts in.
    const around = scratch(t, undefined, '/var/tmp')
    git(around, 'init', '-q')
    const reason = await refusal(join(around, 'deep/attempts'))
    assert.ok(reason.includes(`${join(around, 'deep/attempts')}, lies in the git repository ${around},`), reason)
    assert.deepEqual(readdirSync(around), ['.git'])
  },
)

test('a root that is or lies below a directory that every user can write is refused before anything is made', LINUX, async (t) => {
  const repo = makeRepo(t)
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  quietHostHomes(t)
  agyHome(t)
  const own = scratch(t, undefined, '/var/tmp')
  // With the sticky bit and without it.
  const [sticky, plain, link] = [join(own, 'sticky'), join(own, 'plain'), join(own, 'link')]
  for (const [directory, mode] of [
    [sticky, 0o1777],
    [plain, 0o707],
  ] as const) {
    mkdirSync(directory)
    chmodSync(directory, mode)
  }
  symlinkSync(plain, link)
  for (const [root, lies, open] of [
    [join(sticky, 'absent/root'), join(sticky, 'absent/root'), sticky],
    [sticky, sticky, sticky],
    [join(plain, 'deep/root'), join(plain, 'deep/root'), plain],
    [join(link, 'root'), join(plain, 'root'), plain],
  ] as const) {
    const [worker] = antigravityWorkers({ command: fakeAgy, root, accounts: [account] }, { subprocess })
    const { status, reason } = await worker!.run(await makeRequest(repo, { produces: 'text' }))
    assert.equal(status, 'failed', reason)
    assert.ok(reason!.includes(`${lies}, is or lies below ${open}, which every user can write: set root to a directory that only you can write,`), reason)
  }
  assert.deepEqual([readdirSync(sticky), readdirSync(plain)], [[], []])
})

test('an Attempt without an answer fails and says what happened', LINUX, async (t) => {
  const { run, login, out } = await setup(t)
  for (const [plan, reason] of [
    [{ mode: 'denied' }, /refused .*write_file \(Edit\)/],
    [{ mode: 'error', message: 'the model\nexploded' }, /^the model exploded$/],
    [{ mode: 'error' }, /ended its turn with the status ERROR$/],
    [{ mode: 'cut' }, /fake-agy\.mjs exited with status 0 without a result$/],
    [{ mode: 'exit3' }, /exited with status 3 without a result: boom: the fake CLI crashed$/],
    [{ mode: 'bare' }, /^missing structured final result$/],
    [{ mode: 'other' }, /^invalid structured final result/],
    [{ status: 'blocked', reason: 'no diff', text: 'Half.' }, /^the Worker is blocked: no diff$/],
    [{ text: 'Whole.', exit: 2 }, /exited with status 2$/],
  ] as const) {
    const result = await run(plan)
    assert.deepEqual([result.status, result.text, result.unavailable], ['failed', undefined, undefined], JSON.stringify(plan))
    assert.match(result.reason!, reason)
  }
  rmSync(login)
  rmSync(out)
  const gone = await run()
  assert.deepEqual([gone.status, gone.unavailable, existsSync(out)], ['failed', 'signed-out', false])
  assert.match(gone.reason!, /antigravity\/1 is signed out: run agy login --no-browser/)
})

test('a prompt that the CLI would cut is refused before a process starts', LINUX, async (t) => {
  const { run, seen, out } = await setup(t)
  const bytes = (text: string) => Buffer.byteLength(text)
  // Characters of two bytes among them: the limit counts bytes.
  const memory = (length: number) => ({ memory: `${'é'.repeat(100)}${'m'.repeat(length - 200)}` })
  const without = bytes((await run({ text: 'x' }, memory(1000))).prompt!) - 1000
  const last = await run({ text: 'x' }, memory(190_000 - without))
  assert.equal(last.status, 'succeeded', last.reason)
  assert.equal(bytes(JSON.parse(seen().stdin).message.content), 190_000)
  rmSync(out)
  const first = await run({ text: 'x' }, memory(190_001 - without))
  assert.deepEqual([first.status, first.unavailable, existsSync(out)], ['failed', 'too-long', false])
  assert.match(first.reason!, /190001 bytes.* 190000/)
})

test('quota gives the two windows of the group of the model, and an Attempt that failed while one is empty is out of quota', LINUX, async (t) => {
  const { worker, run, login, usage, subprocess, repo, root } = await setup(t)
  const say = (value: unknown) => writeFileSync(usage, typeof value === 'string' ? value : JSON.stringify(value))
  const ask = (of = worker, signal = new AbortController().signal) => of.quota!(signal)
  const [claude] = antigravityWorkers(
    { command: fakeAgy, root, accounts: [{ ...account, model: 'claude-sonnet-5-5-medium' }] },
    { subprocess, modeOf: agyModeOf },
  )
  say(agyUsage({ gemini: [1, 0.25], others: [0.5, 0] }))
  const windows = (short: number, week: number) => ({
    five_hour: { percentUsed: short, resetsAt: '2026-12-27T06:56:32.000Z' },
    seven_day: { percentUsed: week, resetsAt: '2026-12-29T02:27:19.000Z' },
  })
  const reading = await ask()
  assert.deepEqual([reading.unavailable, reading.quota?.windows], [undefined, windows(0, 75)])
  assert.ok(Math.abs(Date.parse(reading.quota!.observedAt) - Date.now()) < 60_000)
  assert.deepEqual((await ask(claude)).quota!.windows, windows(50, 100))
  const seen = join(dirname(usage), 'usage-seen.json')
  const { env } = JSON.parse(readFileSync(seen, 'utf8'))
  assert.deepEqual([env.AGY_CLI_DISABLE_AUTO_UPDATE, env.SYSTEM_ATTEMPT], ['true', undefined])

  const failing = { mode: 'error', message: 'words nobody has seen' }
  const other = await run(failing)
  assert.deepEqual(
    [other.unavailable, other.reason, other.quota?.windows],
    [undefined, 'words nobody has seen', windows(0, 75)],
    'the empty window is of the other group',
  )
  const spent = await claude!.run(await makeRequest(repo, { produces: 'text', instructions: `FAKE ${JSON.stringify(failing)}` }))
  assert.deepEqual([spent.status, spent.unavailable, spent.reason], ['failed', 'quota', 'Antigravity is out of quota: words nobody has seen'])
  const whole = await claude!.run(await makeRequest(repo, { produces: 'text', instructions: 'FAKE {"text":"The last one."}' }))
  assert.deepEqual([whole.status, whole.unavailable], ['succeeded', undefined])

  const group = (...buckets: unknown[]) => ({ status: 'SUCCESS', command: { data: { groups: [{ buckets }] } } })
  for (const unread of [
    '',
    'no JSON',
    'null',
    {},
    { ...agyUsage(), status: 'ERROR' },
    { status: 'SUCCESS', command: { data: { groups: 'none' } } },
    group(),
    group(null, 7, { id: 'gemini-5h' }, { id: 'gemini-weekly', remaining_fraction: 1.1 }),
  ]) {
    say(unread)
    assert.deepEqual(await ask(), {}, JSON.stringify(unread))
  }
  say(group({ id: 'gemini-5h', remaining_fraction: 0.5, reset_time: 'soon' }))
  assert.deepEqual((await ask()).quota?.windows, { five_hour: { percentUsed: 50 } }, 'a time that cannot be read is left out')
  say('hang')
  rmSync(seen)
  const stop = new AbortController()
  const hanging = ask(worker, stop.signal)
  await until(() => existsSync(seen), 'the question')
  stop.abort()
  assert.deepEqual(await hanging, {})
  const [missing] = antigravityWorkers({ command: '/nonexistent/agy', root, accounts: [account] }, { subprocess, modeOf: agyModeOf })
  assert.deepEqual(await ask(missing), {})
  rmSync(login)
  assert.deepEqual(await ask(), { unavailable: 'signed-out' })
})

test('secrets gives the values of the login file but its time and the ID of its writer', LINUX, async (t) => {
  const { worker, login } = await setup(t)
  const token = { access_token: 'made-up-access-token-1234567890', refresh_token: 'made-up-refresh-token-1234567890' }
  const email = 'somebody-made-up@example.com'
  writeFileSync(
    login,
    JSON.stringify({
      token: { ...token, expiry: '2040-01-02T03:04:05.123456789Z' },
      auth_method: 'consumer',
      id_token_email: email,
      writer_id: 'made-up-writer-id-1234567890',
    }),
  )
  assert.deepEqual((await worker.secrets!()).toSorted(), [...Object.values(token), email].sort())
  rmSync(login)
  assert.deepEqual(await worker.secrets!(), [])
})

test(
  'a cancel, the time limit and settle leave no process and no directory of the Attempt, and a review that was whole at the limit is kept',
  LINUX,
  async (t) => {
    const { root, run, request, worker } = await setup(t, { timeoutMinutes: 7 })
    const set = globalThis.setTimeout
    let limit = () => {}
    t.mock.method(globalThis, 'setTimeout', ((act: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === 7 * 60_000) limit = act
      return set(act, ms, ...rest)
    }) as typeof setTimeout)
    const stopped = async (how: 'cancel' | 'limit', plan: (file: string) => object) => {
      const file = join(scratch(t), 'there')
      const stop = new AbortController()
      const running = run(plan(file), { signal: stop.signal })
      await until(() => existsSync(file), 'the turn')
      if (how === 'cancel') stop.abort()
      else limit()
      const { status, text, timedOut } = await running
      assert.deepEqual([marked(`${WORK}/a-1`), readdirSync(root)], [[], []], how)
      return [status, text, timedOut]
    }
    const hang = (pids: string) => ({ mode: 'hang', pids })
    assert.deepEqual(await stopped('cancel', hang), ['cancelled', undefined, undefined])
    assert.deepEqual(await stopped('limit', hang), ['failed', undefined, true])
    assert.deepEqual(await stopped('limit', (stays) => ({ text: 'A review.', stays })), ['succeeded', 'A review.', undefined])

    const { base, ...lost } = await request()
    await abandoned(root, lost, { 'notes.txt': 'not kept' })
    mkdirSync(join(root, 'another'))
    assert.deepEqual([await worker.settle!(lost.attempt, { ...lost, base }), readdirSync(root)], [{}, ['another']])
  },
)
