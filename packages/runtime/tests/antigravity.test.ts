/** The Antigravity Worker against a fake CLI (fixtures/fake-agy.mjs) on the real `ctx.subprocess`. */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { antigravityWorkers, type AntigravityConfig } from '../src/antigravity.ts'
import { abandoned, agyHome, agyModeOf, agyUsage, bootTree, fakeAgy, git, makeRepo, makeRequest, marked, scratch, until, WORK } from './support/index.ts'

const LINUX = { timeout: 300_000, skip: process.platform !== 'linux' && 'the row needs Linux' }
const account = { ref: 'antigravity/1', model: 'gemini-4-neon-high' }

async function setup(t: TestContext, config: AntigravityConfig = {}) {
  const repo = makeRepo(t)
  const root = scratch(t, undefined, '/var/tmp')
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const { login, usage } = agyHome(t)
  const [worker] = antigravityWorkers({ command: fakeAgy, root, accounts: [account], ...config }, { subprocess, modeOf: agyModeOf })
  const out = join(scratch(t), 'seen.json')
  const request = async (plan: object = {}, over: Partial<WorkerRequest> = {}): Promise<WorkerRequest> => {
    const { base: _, check: _check, ...bare } = await makeRequest(repo, { produces: 'text', step: 'synthesis' })
    return { ...bare, instructions: `Merge them.\nFAKE ${JSON.stringify({ out, ...plan })}`, ...over }
  }
  const run = async (plan?: object, over?: Partial<WorkerRequest>) => worker!.run(await request(plan, over))
  return { repo, root, login, usage, subprocess, worker: worker!, out, request, run, seen: () => JSON.parse(readFileSync(out, 'utf8')) }
}

test(
  'a synthesis is asked on stdin in an empty directory, without the Memory and with its tools refused, and gives the text, the model and the usage that the CLI printed; a step with a change or a base starts nothing',
  LINUX,
  async (t) => {
    const { repo, root, out, run, seen } = await setup(t)
    const saved = process.env.SYSTEM_TEST_CANARY
    t.after(() => (saved === undefined ? delete process.env.SYSTEM_TEST_CANARY : (process.env.SYSTEM_TEST_CANARY = saved)))
    process.env.SYSTEM_TEST_CANARY = 'canary'
    const text = '# Report\n\nBoth say “yes”.\n'
    const inputs = [{ step: 'a.report', text: 'The first report.' }]
    const result = await run({ text }, { memory: 'The operator likes tea.', stepInstructions: 'Write one report.', inputs })
    assert.deepEqual([result.status, result.text, result.model], ['succeeded', text, 'gemini-4-neon-high-announced'], result.reason)
    const { durationMs, ...used } = result.usage!
    assert.deepEqual([used, durationMs! > 0], [{ inputTokens: 17610, cacheReadTokens: 12040, outputTokens: 928 }, true])
    assert.match(result.log!, /^\{"event":"init"[^]*"event":"result"/)

    const { argv, cwd, entries, stdin, settings, env } = seen()
    const dir = join(root, `${WORK}_a-1`)
    assert.deepEqual([dirname(cwd), entries, readdirSync(root)], [dir, [], []])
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
      '--disable-slash-commands',
      '--no-server',
    ])
    assert.deepEqual(settings, {
      agentMode: '',
      enableTerminalSandbox: true,
      toolPermission: 'proceed-in-sandbox',
      useG1Credits: false,
      permissions: {
        allow: [],
        ask: [],
        deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'execute_url(*)', 'download_url(*)', 'read_url(*)', 'mcp(*)'],
      },
    })
    assert.deepEqual(
      [env.HOME, env.AGY_CLI_DISABLE_AUTO_UPDATE, env.SYSTEM_ATTEMPT, env.SYSTEM_TEST_CANARY],
      [process.env.HOME, 'true', `${WORK}/a-1`, undefined],
    )
    assert.match(stdin, /^[^\n]+\n$/, 'one line')
    assert.deepEqual(JSON.parse(stdin), { event: 'user', message: { content: result.prompt } })
    assert.match(
      result.prompt!,
      /Write one report\.[^]*Merge them\.[^]*The first report\.[^]*Everything you need is above\. You have no tools in this run[^]*the text alone/,
    )
    assert.doesNotMatch(result.prompt!, /likes tea|Memory/)

    rmSync(out)
    const { base } = await makeRequest(repo)
    for (const over of [{ produces: 'change' }, { base }] as const) {
      const { status, reason } = await run({ text }, over)
      assert.deepEqual([status, reason, existsSync(out)], ['failed', 'the antigravity Worker takes only text steps that read no repository', false])
    }
  },
)

test('the config: one Account or no Worker, for the synthesis of a research alone, and nothing else is a setting', LINUX, async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const workers = (config?: unknown, platform: NodeJS.Platform = 'linux') => antigravityWorkers(config, { subprocess, platform })
  assert.deepEqual([workers(), workers({}), workers({ accounts: [] })], [[], [], []])
  const root = '/var/lib/system-antigravity'
  assert.throws(
    () => workers({ accounts: [account] }),
    /antigravity row[^]*set root to a directory that only you can write, outside \/tmp, any git repository and every path that another row lists in allowWrite/,
  )
  const [regular, ...more] = workers({ root, accounts: [account] })
  assert.deepEqual(
    [regular!.ref, regular!.runtime, regular!.capabilities, regular!.standby, regular!.quotaCeilingPercent, more],
    ['antigravity/1', 'antigravity', ['research.synthesis'], undefined, undefined, []],
  )
  const [stand] = workers({ root, accounts: [{ ...account, standby: true, quotaCeilingPercent: 60 }] })
  assert.deepEqual([stand!.capabilities, stand!.standby, stand!.quotaCeilingPercent], [[], ['research.synthesis'], 60])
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

test('a root that every user can write, or that lies below such a directory or in a git repository, is refused before anything is made', LINUX, async (t) => {
  const { subprocess, request } = await setup(t)
  const own = scratch(t, undefined, '/var/tmp')
  // With the sticky bit and without it.
  const [sticky, plain, link, around] = [join(own, 'sticky'), join(own, 'plain'), join(own, 'link'), join(own, 'around')]
  for (const [directory, mode] of [
    [sticky, 0o1777],
    [plain, 0o707],
  ] as const) {
    mkdirSync(directory)
    chmodSync(directory, mode)
  }
  symlinkSync(plain, link)
  mkdirSync(around)
  git(around, 'init', '-q')
  const writable = (at: string) => `is or lies below ${at}, which every user can write`
  for (const [root, lies, why, modeOf] of [
    [join(sticky, 'absent/root'), join(sticky, 'absent/root'), writable(sticky)],
    [sticky, sticky, writable(sticky)],
    [join(plain, 'deep/root'), join(plain, 'deep/root'), writable(plain)],
    [join(link, 'root'), join(plain, 'root'), writable(plain)],
    [join(around, 'deep/root'), join(around, 'deep/root'), `lies in the git repository ${around}, whose hooks and MCP servers the CLI could run`, agyModeOf],
  ] as const) {
    const [worker] = antigravityWorkers({ command: fakeAgy, root, accounts: [account] }, { subprocess, ...(modeOf ? { modeOf } : {}) })
    const { status, reason } = await worker!.run(await request())
    assert.equal(status, 'failed', reason)
    assert.ok(reason!.includes(`${lies}, ${why}: set root to a directory that only you can write,`), reason)
  }
  assert.deepEqual(
    [sticky, plain, around].map((at) => readdirSync(at)),
    [[], [], ['.git']],
  )
})

test('an Attempt without an answer fails and says what happened', LINUX, async (t) => {
  const { run, login, out } = await setup(t)
  for (const [plan, reason] of [
    [{ mode: 'denied' }, /refused .*write_file \(Edit\)/],
    [{ mode: 'error', message: 'the model\nexploded' }, /^the model exploded$/],
    [{ mode: 'error' }, /ended its turn with the status ERROR$/],
    [{ mode: 'cut' }, /fake-agy\.mjs exited with status 0 without a result$/],
    [{ mode: 'exit3' }, /exited with status 3 without a result: boom: the fake CLI crashed$/],
    [{ text: ' \n' }, /^the CLI ended its turn without a text$/],
    [{}, /^the CLI ended its turn without a text$/],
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
  const padding = (length: number) => ({ stepInstructions: `${'é'.repeat(100)}${'m'.repeat(length - 200)}` })
  const without = bytes((await run({ text: 'x' }, padding(1000))).prompt!) - 1000
  const last = await run({ text: 'x' }, padding(190_000 - without))
  assert.equal(last.status, 'succeeded', last.reason)
  assert.equal(bytes(JSON.parse(seen().stdin).message.content), 190_000)
  rmSync(out)
  const first = await run({ text: 'x' }, padding(190_001 - without))
  assert.deepEqual([first.status, first.unavailable, existsSync(out)], ['failed', 'too-long', false])
  assert.match(first.reason!, /190001 bytes.* 190000/)
})

test('quota gives the two windows of the group of the model, and an Attempt that failed while one is empty is out of quota', LINUX, async (t) => {
  const { worker, run, request, login, usage, subprocess, root } = await setup(t)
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
  const spent = await claude!.run(await request(failing))
  assert.deepEqual([spent.status, spent.unavailable, spent.reason], ['failed', 'quota', 'Antigravity is out of quota: words nobody has seen'])
  const whole = await claude!.run(await request({ text: 'The last one.' }))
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
  'a cancel, the time limit and settle leave no process and no directory of the Attempt, and a text that was whole at the limit is kept',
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
    assert.deepEqual(await stopped('limit', (stays) => ({ text: 'A report.', stays })), ['succeeded', 'A report.', undefined])

    const lost = await request()
    await abandoned(root, lost, { 'notes.txt': 'not kept' })
    mkdirSync(join(root, 'another'))
    assert.deepEqual([await worker.settle!(lost.attempt, lost), readdirSync(root)], [{}, ['another']])
  },
)
