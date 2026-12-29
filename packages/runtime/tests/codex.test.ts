/** The Codex Worker against a fake CLI (fixtures/fake-codex.mjs) on real git: through the real `ctx.subprocess` where a process shows the rule, else in the test's own process (`inTest`). */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  promises,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { usage as attemptUsage } from '@system/api'
import { inNamespace } from '@system/work/processes'
import { apply, codexWorkers, type CodexConfig } from '../src/codex.ts'
import { claudeCodeWorkers } from '../src/claude-code.ts'
import { loginNames } from '../src/index.ts'
import { vendorFailure } from '../src/vendor-text.ts'
import {
  abandoned,
  bootTree,
  changeSchema,
  LEFT_TO_CHECK,
  fakeCodex,
  git,
  inTest,
  interpose,
  listening,
  mac,
  makeRepo,
  makeRequest,
  onPath,
  operatorLogins,
  quietHostHomes,
  scratch,
  TEXT_SCHEMA,
  WORK,
} from './support/index.ts'

const BOUND = { timeout: 300_000 }
/** What these tests look for in the arguments of the sandbox is Linux's; "on macOS" below asks for the other. */
const sandbox = process.platform !== 'darwin'
const SANDBOXED = { ...BOUND, skip: !sandbox && "the CLI's sandbox needs Linux here" }

/** What a request for a text without a repository has in place of one for a change. */
const TEXT = { produces: 'text', base: undefined, check: undefined } as const

/** A signed-in Account with a repository. `run` and the Worker `told` ask the stand-in in the test's own process, `runReal` and `worker` start it as the program it is. */
async function setup(t: TestContext, config: CodexConfig = {}) {
  const repo = makeRepo(t)
  const root = scratch(t)
  const home = join(scratch(t), 'login')
  mkdirSync(home)
  writeFileSync(join(home, 'auth.json'), '{"stand-in":true}')
  // A home without personal skills: the CLI is told of those of whoever runs the tests.
  const HOME = process.env.HOME
  t.after(() => void (process.env.HOME = HOME))
  process.env.HOME = scratch(t)
  const { subprocess: real } = await bootTree(t, 'subprocess.yml')
  const subprocess = inTest(t, real)
  const accounts = [{ ref: 'codex/1', home, models: { economy: 'small', standard: 'mid' } }]
  const out = join(scratch(t), 'seen.json')
  const runOn = (service: typeof real) => {
    const [worker] = codexWorkers({ command: fakeCodex, root, accounts, ...config }, { subprocess: service })
    return {
      worker: worker!,
      run: async (plan: Record<string, unknown>, over = {}) =>
        worker!.run(await makeRequest(repo, { instructions: `Change the README.\nFAKE ${JSON.stringify({ out, ...plan })}`, ...over })),
    }
  }
  const { worker, run: runReal } = runOn(real)
  const seen = () => JSON.parse(readFileSync(out, 'utf8'))
  const { worker: told, run } = runOn(subprocess)
  return { repo, root, home, real, subprocess, worker, told, run, runReal, seen }
}

/** Has the time limit of 0.03 minutes come when the function it returns is called, and not by the clock. */
function limitOnCall(t: TestContext): { reach(): void; restore(): void } {
  const set = globalThis.setTimeout
  let act = () => {}
  const { mock } = t.mock.method(globalThis, 'setTimeout', ((then: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms === 1_800) act = then
    return set(ms === 1_800 ? () => {} : then, ms, ...rest)
  }) as typeof setTimeout)
  return { reach: () => act(), restore: () => mock.restore() }
}

/** Puts a variable in the Host's environment that no CLI may be given. */
function canary(t: TestContext): void {
  const saved = process.env.SYSTEM_TEST_CANARY
  t.after(() => (saved === undefined ? delete process.env.SYSTEM_TEST_CANARY : (process.env.SYSTEM_TEST_CANARY = saved)))
  process.env.SYSTEM_TEST_CANARY = 'canary'
}

/** The `-c` overrides of a command line. */
const overrides = (argv: string[]) => argv.flatMap((arg, at) => (arg === '-c' ? [argv[at + 1]!] : []))

/** The paths a permission profile names, with the access of each. */
const access = (argv: string[]): Record<string, string> =>
  Object.fromEntries(
    [
      ...overrides(argv)
        .find((value) => value.startsWith('permissions.system='))!
        .matchAll(/"([^"]+)"="(deny|write)"/g),
    ].map(([, path, is]) => [path!, is!]),
  )

test('a successful Attempt is one commit by System with the edits, the usage, the log and the prompt, and the CLI is run as the Account', BOUND, async (t) => {
  canary(t)
  const {
    repo,
    root,
    home,
    worker,
    runReal: run,
    seen,
  } = await setup(t, { allowLocalSockets: true, denyRead: ['/store'], allowWrite: ['/store'], commandHome: '/srv/worker', timeoutMinutes: 45 })
  assert.deepEqual([worker.ref, worker.runtime, worker.capabilities], ['codex/1', 'codex', ['develop.implement', 'tier.economy', 'tier.standard']])
  const criteria = [{ id: 'readme-edited', status: 'met', evidence: 'README.md:1' }]
  // A directory left without write permission is removed like the rest.
  const result = await run(
    { mode: 'edit', criteria, run: ['sh', '-c', 'mkdir ro && touch ro/f && chmod 500 ro'] },
    {
      criteria: ['readme-edited'],
      tier: 'economy',
      continues: { attempt: 'w-0/a-1', commit: 'c0ffee' },
      record: { works: 'Report of an earlier Work.', reviews: 'Line 3 is wrong.' },
    },
  )
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.summary, 'edited README')
  assert.equal(result.model, 'small', 'the model passed to the CLI is reported')
  assert.deepEqual(seen().schema, changeSchema({ enum: ['readme-edited'] }), 'only the keyword this CLI is known to take')
  assert.deepEqual(result.report?.criteria, criteria)
  const change = result.change!
  assert.equal(git(repo, 'show', `${change.commit}:README.md`), 'edited by the worker\n')
  assert.equal(git(repo, 'show', `${change.commit}:ro/f`), '')
  assert.equal(git(repo, 'rev-parse', `${change.commit}^`).trim(), change.parent)
  assert.equal(git(repo, 'log', '-1', '--format=%an|%ae', change.commit).trim(), 'System|system@localhost')
  assert.deepEqual({ ...result.usage, durationMs: 0 }, { inputTokens: 13463, cacheReadTokens: 9000, outputTokens: 19, durationMs: 0 })
  const until = join(scratch(t), 'go')
  const timed = join(scratch(t), 'timed.json')
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const running = run({ mode: 'noop', out: timed, run: ['sh', '-c', `for i in $(seq 2000); do [ -e '${until}' ] && exit; sleep 0.05; done`] })
  while (!existsSync(timed)) await delay(20, undefined, { signal: t.signal })
  t.mock.timers.setTime(Date.now() - 3_600_000)
  writeFileSync(until, '')
  const { durationMs, ...used } = attemptUsage.parse((await running).usage)
  t.mock.timers.reset()
  assert.ok(durationMs! > 0)
  assert.deepEqual(used, { inputTokens: 13463, cacheReadTokens: 9000, outputTokens: 19 }, 'a clock set back while the CLI runs costs nothing of it')
  assert.match(result.log!, /"type":"turn.completed"/)
  assert.deepEqual(readdirSync(root), [], 'nothing is left behind')

  const { argv, cwd, env, prompt, auth } = seen()
  for (const part of ['Report of an earlier Work.', 'Line 3 is wrong.'])
    assert.ok(prompt.includes(part), 'a Worker without the earlier session is given the whole record')
  const flag = (name: string) => argv[argv.indexOf(name) + 1]
  assert.equal(result.prompt, prompt, 'the prompt is what the CLI read on stdin')
  assert.ok(prompt.includes('Change the README.') && prompt.includes(cwd))
  assert.match(
    prompt,
    /^This Attempt is stopped at \d{4}-\d\d-\d\d \d\d:\d\d UTC, 45 minutes after it started, /m,
    'the Worker is told when the time limit of the row stops it',
  )
  assert.match(prompt, LEFT_TO_CHECK)
  assert.ok(!prompt.includes('c0ffee'), 'this Account keeps no such session, so the Worker is told of none')
  assert.deepEqual([flag('-m'), flag('-s'), flag('-C'), argv.at(-1)], ['small', 'danger-full-access', cwd, '-'])
  assert.deepEqual([overrides(argv), env.TMPDIR], [[], undefined], 'the options of the sandbox do nothing while it is off')
  assert.ok(!argv.includes('--ephemeral'), 'the CLI keeps the session')
  for (const name of ['--json', '--skip-git-repo-check', '--ignore-user-config']) assert.ok(argv.includes(name), name)
  // No app connector and no plugin of the login.
  assert.deepEqual(
    argv.flatMap((arg: string, at: number) => (arg === '--disable' ? [argv[at + 1]] : [])),
    ['apps', 'plugins'],
  )
  for (const file of [flag('--output-schema'), flag('-o')]) assert.ok(!file.startsWith(`${cwd}/`), `${file} is outside the worktree`)
  assert.deepEqual([env.CODEX_HOME, auth, env.SYSTEM_TEST_CANARY], [home, true, undefined])
  assert.equal(typeof worker.secrets, 'function', 'the Account supplies its current login values')
  const authFile = join(home, 'auth.json')
  const tokens = {
    id_token: `made-up-header.${'i'.repeat(1050)}.made-up-signature`,
    access_token: `made-up-header.${'a'.repeat(1050)}.made-up-signature`,
    refresh_token: 'made-up-refresh-'.padEnd(200, 'r'),
    login_owner_id: 'made-up-owner-'.padEnd(43, 'o'),
    account_id: 'made-up-account-'.padEnd(36, 'a'),
  }
  const login = {
    auth_mode: 'fake',
    OPENAI_API_KEY: null as string | null,
    tokens: { ...tokens, oauth_provenance: { issuer: 'https://id.example.test', client_id: 'made-up-public-client-id-1234' } },
    last_refresh: '2040-01-02T03:04:05.123456789Z',
  }
  writeFileSync(authFile, JSON.stringify(login))
  assert.deepEqual(
    (await worker.secrets!()).toSorted(),
    Object.values(tokens).sort(),
    'tokens and login identifiers are credentials; public provenance and refresh time are not',
  )
  login.OPENAI_API_KEY = 'made-up-api-key-1234567890'
  writeFileSync(authFile, JSON.stringify(login))
  assert.deepEqual((await worker.secrets!()).toSorted(), [...Object.values(tokens), login.OPENAI_API_KEY].sort(), 'an API key is counted too')
  const strings = ['made-up-codex-login-value-1234567890', 's'.repeat(20), 'made-up-refreshed-login-value-1234567890']
  writeFileSync(
    authFile,
    JSON.stringify({
      unknown: strings[0],
      changingLayout: [
        {
          other: strings[1],
          short: 's'.repeat(19),
          n: 42,
          nothing: null,
          oauth_provenance: { nested: 'made-up-public-provenance-1234567890' },
          last_refresh: login.last_refresh,
        },
      ],
    }),
  )
  assert.ok(
    JSON.stringify(await worker.secrets!()) === JSON.stringify(strings.slice(0, 2)),
    'all long string values at every depth, including the length boundary',
  )
  writeFileSync(authFile, JSON.stringify(strings[2]))
  assert.ok(JSON.stringify(await worker.secrets!()) === JSON.stringify(strings.slice(2)), 'a refreshed file is read at the next call')
  writeFileSync(authFile, '{bad json')
  assert.deepEqual(await worker.secrets!(), [], 'an unreadable document never throws')
  rmSync(authFile)
  assert.deepEqual(await worker.secrets!(), [], 'a missing file gives none')
  mkdirSync(authFile)
  assert.deepEqual(await worker.secrets!(), [], 'a file that cannot be read gives none')
  assert.equal(worker.login, home)
  assert.equal(env.SYSTEM_ATTEMPT, `${WORK}/a-1`)
  assert.equal(env.GIT_AUTHOR_NAME, 'System')
})

test('an Attempt turns off each personal skill of the operator, and one whose name the repository also uses by its own files alone', BOUND, async (t) => {
  const { repo, run, seen } = await setup(t)
  const person = (process.env.HOME = realpathSync(process.env.HOME!))
  const off = () => overrides(seen().argv)
  assert.equal((await run({ mode: 'noop' })).status, 'succeeded')
  assert.deepEqual(off(), [], 'a home without personal skills')

  const personal = join(person, '.agents', 'skills')
  const skill = (directory: string, text: string) => {
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'SKILL.md'), text)
    return join(directory, 'SKILL.md')
  }
  const named = (name: string) => `---\nname: ${name}\ndescription: For a test.\n---\nDo it.\n`
  skill(join(personal, 'notes'), named('notes'))
  skill(join(personal, 'folder'), named('"Other name"'))
  // What gives no name for certain is turned off by its file.
  const unsure = [
    skill(join(personal, 'odd "one"'), 'no head\n'),
    skill(join(personal, 'comment'), named('noted # a comment')),
    skill(join(personal, 'block'), named('>\n  folded')),
    skill(join(personal, 'lines'), named('two\n  lines')),
    skill(join(personal, 'apart'), named('two\n\n  lines')),
    skill(join(personal, 'mark'), `\uFEFF${named('marked')}\nname: body\n---\n`),
    skill(join(personal, 'headless'), 'A text.\n\n---\nname: body\n---\n'),
    skill(join(personal, 'long'), `---\ndescription: ${'x'.repeat(5000)}\nname: long-head\n---\n`),
  ]
  // One in a group, and a group behind a link, one of whose links leads back to it.
  skill(join(personal, 'group', 'inner'), named('inner'))
  skill(join(person, 'set', 'grouped'), named('grouped'))
  symlinkSync(join(person, 'set'), join(personal, 'set'))
  symlinkSync(join(person, 'set'), join(person, 'set', 'again'))
  const linked = skill(join(person, 'elsewhere'), named('linked'))
  symlinkSync(dirname(linked), join(personal, 'linked'))
  const both = skill(join(person, 'kept', 'test'), named('test'))
  symlinkSync(dirname(both), join(personal, 'test'))
  // None of these is a skill, and none may stop the Attempt.
  symlinkSync(join(person, 'nowhere'), join(personal, 'broken'))
  mkdirSync(join(personal, 'empty', 'SKILL.md'), { recursive: true })
  mkdirSync(join(personal, 'pipe'))
  execFileSync('mkfifo', [join(personal, 'pipe', 'SKILL.md')])
  writeFileSync(join(personal, 'file'), '')
  const deep = skill(join(personal, 'deep'), named('deep'))
  const own = skill(join(personal, 'own'), named('own'))
  skill(join(repo, '.agents', 'skills', 'tests'), named('test'))
  skill(join(repo, '.agents', 'skills', 'group', 'deep'), named('deep'))
  skill(join(repo, '.codex', 'skills', 'own'), named('own'))
  git(repo, 'add', '--all')
  git(repo, 'commit', '--quiet', '-m', 'a skill')

  const entriesOf = async () => {
    assert.equal((await run({ mode: 'noop' })).status, 'succeeded')
    const [value, ...more] = off()
    assert.deepEqual(more, [], 'one override: a second would take the place of the first')
    const entries = [...(value ?? '').matchAll(/\{(name|path)=("(?:[^"\\]|\\.)*"),enabled=false\}/g)]
    assert.equal(value, `skills.config=[${entries.map(([entry]) => entry).join(',')}]`)
    return entries.map(([, key, text]) => `${key} ${JSON.parse(text!)}`).sort()
  }
  assert.deepEqual(
    await entriesOf(),
    [
      'name Other name',
      'name grouped',
      'name inner',
      'name linked',
      'name notes',
      ...[...unsure, deep, own, join(personal, 'test', 'SKILL.md'), both].map((path) => `path ${path}`),
    ].sort(),
  )

  // The look ends six directories down and after 2000 directories and links, the nearest first.
  skill(join(personal, '1', '2', '3', '4', '5', '6', '7'), named('seven'))
  skill(join(personal, '1', '2', '3', '4', '5', '6'), named('six'))
  assert.deepEqual(
    (await entriesOf()).filter((entry) => /six|seven/.test(entry)),
    ['name six'],
  )
  for (let at = 0; at < 1000; at++) {
    mkdirSync(join(personal, 'many', `${at}`), { recursive: true })
    symlinkSync(join(person, 'nowhere'), join(personal, 'many', `link-${at}`))
  }
  const bounded = await entriesOf()
  assert.deepEqual([bounded.includes('name notes'), bounded.includes('name six')], [true, false])

  // The name of a skill of the repository that cannot be read could be any.
  skill(join(repo, '.agents', 'skills', 'unsure'), named('notes # a comment'))
  git(repo, 'add', '--all')
  git(repo, 'commit', '--quiet', '-m', 'another skill')
  const paths = await entriesOf()
  assert.ok(paths.includes(`path ${join(personal, 'notes', 'SKILL.md')}`) && paths.every((entry) => entry.startsWith('path ')), paths.join('\n'))
})

test('a stop and the time limit end an Attempt whose search for skills waits for a read, and the search ends with it', BOUND, async (t) => {
  const { opendir, realpath } = promises
  for (const how of ['stop', 'limit'] as const) {
    const { run, seen } = await setup(t, how === 'limit' ? { timeoutMinutes: 0.03 } : {})
    const personal = join(process.env.HOME!, '.agents', 'skills')
    mkdirSync(join(personal, 'first'), { recursive: true })
    const [first] = readdirSync(personal, { withFileTypes: true })
    const stop = new AbortController()
    const limit = limitOnCall(t)
    let release = () => {}
    let after = 0
    let ended = false
    const entries = async function* () {
      yield first
      await new Promise<void>((resolve) => {
        release = resolve
        if (how === 'stop') stop.abort()
        else limit.reach()
      })
      for (let at = 0; at < 5; at++, after++) yield first
    }
    t.mock.method(promises, 'opendir', (async (path: string) => (path === personal ? entries() : opendir(path))) as never)
    t.mock.method(promises, 'realpath', (async (path: string) => {
      if (ended && path.startsWith(personal)) after++
      return realpath(path)
    }) as never)
    syncBuiltinESMExports()
    try {
      const result = await Promise.race([run({ mode: 'noop' }, { signal: stop.signal }), delay(30_000, undefined, { ref: false })])
      assert.ok(result, `${how}: the Attempt goes on`)
      assert.deepEqual(
        [result.status, result.timedOut, result.prompt?.includes('Change the README.')],
        how === 'stop' ? ['cancelled', undefined, true] : ['failed', true, true],
        result.reason,
      )
      assert.throws(seen, /ENOENT/, 'the CLI is not started')
      ended = true
      release()
      await delay(200)
      assert.equal(after, 0, `${how}: the search goes on after the Attempt`)
    } finally {
      release()
      t.mock.restoreAll()
      syncBuiltinESMExports()
    }
  }
})

test('how the CLI ends decides the Attempt', BOUND, async (t) => {
  const { repo, home, run, runReal, seen } = await setup(t)
  const base = (await makeRequest(repo)).base.commit
  const failed = (message: string) => run({ mode: 'failed', message })
  const criteria = [{ id: 'finish-edit', status: 'unmet', evidence: 'README.md:1' }]
  const blocked = await run({ mode: 'blocked', criteria })
  assert.deepEqual(seen().schema, changeSchema(), 'a request that names no criteria')
  assert.deepEqual(blocked.report, { status: 'blocked', reason: 'the schema is missing', criteria })
  assert.deepEqual([blocked.model, seen().argv[seen().argv.indexOf('-m') + 1]], ['mid', 'mid'], 'without a tier, the standard model of the Account')
  assert.deepEqual([blocked.status, blocked.reason, blocked.unavailable], ['failed', 'the Worker is blocked: the schema is missing', undefined])

  for (const [result, file, content] of [
    [blocked, 'half.txt', 'half done\n'],
    [await run({ mode: 'edit', criteria }), 'README.md', 'edited by the worker\n'],
  ] as const) {
    assert.equal(result.status, 'failed')
    assert.equal(result.reason, result === blocked ? 'the Worker is blocked: the schema is missing' : 'the Worker finished without meeting every criterion')
    assert.ok(result.change, 'a final result keeps the change')
    assert.equal(git(repo, 'show', `${result.change.commit}:${file}`), content)
  }
  const left = [{ id: 'finish-edit', status: 'check', evidence: 'ran the test alone' }]
  const toCheck = await run({ mode: 'edit', criteria: left })
  assert.deepEqual([toCheck.status, toCheck.report?.criteria], ['succeeded', left], 'what is left to the Check does not end the step')
  // A CLI that did not end normally was interrupted, whatever it printed: nothing is kept.
  const badExit = await run({ mode: 'blocked', criteria, exit: 2 })
  assert.deepEqual([badExit.status, badExit.change], ['failed', undefined])
  assert.match(badExit.reason!, /the Worker is blocked: the schema is missing/)
  const died = await run({ mode: 'edit', exit: 2 })
  assert.deepEqual([died.status, died.report?.status, died.change], ['failed', 'done', undefined], 'a finished report does not make a success of it')
  assert.match(died.reason!, /exited with status 2$/)
  const blockedNoChange = await run({ mode: 'noop', status: 'blocked' })
  assert.deepEqual([blockedNoChange.status, blockedNoChange.change?.commit], ['failed', base])
  const quota = await failed("You've hit your usage limit. Try again later.")
  assert.deepEqual([quota.status, quota.unavailable], ['failed', 'quota'])
  assert.equal(git(repo, 'show', `${quota.change!.commit}:half.txt`), 'interrupted edit\n', 'what a cut-off Worker wrote is kept')
  assert.match(quota.reason!, /Codex is out of quota.*usage limit/)

  const out = await failed('Your refresh token was already used. Please log out and sign in again.')
  assert.deepEqual([out.status, out.unavailable], ['failed', 'signed-out'])
  assert.ok(out.reason!.includes(`(run CODEX_HOME=${home} codex login --device-auth)`), out.reason)

  const other = await failed('the model exploded')
  assert.deepEqual([other.reason, other.unavailable, other.change], ['the model exploded', undefined, undefined])

  // The service's failures leave the Task and the Account alone; the last status of the retries says whose a refusal is.
  for (const [message, unavailable] of [
    ['Selected model is at capacity. Please try a different model.', 'overloaded'],
    ['We’re currently experiencing high demand, which may cause temporary errors.', 'overloaded'],
    ["We're currently experiencing high demand.", 'overloaded'],
    ['stream disconnected before completion: Incomplete response returned, reason: max_output_tokens', undefined],
    ['unexpected status 400 Bad Request: Connection failed: Error while reading the server response: x', undefined],
    ['unexpected status 503 Service Unavailable: upstream connect error', 'overloaded'],
    ['Connection failed: error sending request', 'overloaded'],
    ['request timed out', 'overloaded'],
    ['Error while reading the server response: connection reset', 'overloaded'],
    ['unexpected status 400 Bad Request: request timed out of range', undefined],
    ['stream disconnected before completion: stream closed before response.completed', 'overloaded'],
    ['exceeded retry limit, last status: 503 Service Unavailable', 'overloaded'],
    ['exceeded retry limit, last status: 429 Too Many Requests', 'quota'],
    ['exceeded retry limit, last status: 401 Unauthorized', 'signed-out'],
    ['stream disconnected before completion: Incomplete response returned, reason: content_filter', undefined],
  ] as const)
    assert.equal(vendorFailure(message, 'codex'), unavailable, message)
  const down = 'Connection failed: error sending request'
  const overloaded = await failed(down)
  assert.deepEqual([overloaded.status, overloaded.unavailable, overloaded.reason], ['failed', 'overloaded', `Codex is overloaded or down: ${down}`])

  const recovered = await run({ mode: 'errorthendone' })
  assert.deepEqual([recovered.status, recovered.summary], ['succeeded', 'recovered'])
  const failedTurn = await run({ mode: 'errorthendone', message: 'the model exploded' })
  assert.deepEqual([failedTurn.status, failedTurn.reason], ['failed', 'the model exploded'], 'a completed turn after it does not make up for a failed one')

  const barred = await failed('unexpected status 401 Unauthorized: Your OpenAI account has been deactivated')
  assert.deepEqual([barred.unavailable, barred.blocked], ['signed-out', true])
  assert.match(barred.reason!, /^the provider of Codex has blocked the Account: /)

  const crash = await runReal({ mode: 'exit3' })
  assert.deepEqual([crash.status, crash.unavailable], ['failed', undefined])
  assert.match(crash.reason!, /exited with status 3: boom: the fake CLI crashed/)

  const spent = await run({ mode: 'erroronly', message: "You've hit your usage limit." })
  assert.deepEqual([spent.status, spent.unavailable], ['failed', 'quota'], 'an error line with no completed turn after it says why')

  for (const [cached, figure] of [
    [[9000, 400], { cacheReadTokens: 9400 }],
    [[9000, null], {}],
  ] as const) {
    const { usage } = await run({ mode: 'noop', cached })
    assert.deepEqual(
      { ...usage, durationMs: 0 },
      { inputTokens: 2 * 13463, ...figure, outputTokens: 2 * 19, durationMs: 0 },
      'the turns add up, and one that does not say what it read from the cache leaves that figure out',
    )
  }

  rmSync(join(home, 'auth.json'))
  const signedOut = await run({ mode: 'noop' })
  assert.deepEqual(
    [signedOut.status, signedOut.unavailable, signedOut.log],
    ['failed', 'signed-out', undefined],
    'a home without auth.json is signed out, and the CLI is not started',
  )
  assert.ok(signedOut.reason!.includes(`CODEX_HOME=${home} codex login --device-auth`), signedOut.reason)
})

/** The session files under `sessions` of a login, without the notes of the Attempts. */
const rollouts = (home: string) =>
  (readdirSync(join(home, 'sessions'), { recursive: true }) as string[]).filter((path) => path.endsWith('.jsonl')).map((path) => join(home, 'sessions', path))

test(
  'a repair goes on in a fork of the session of the earlier Attempt, also after a restart, and starts from the Task where that cannot be',
  BOUND,
  async (t) => {
    const first = 'w-0/a-1'
    // With the sandbox on where it can be: a turn that is started again meets what the refused one made.
    const { repo, root, home, real, subprocess, run, seen } = await setup(t, { sandbox, allowLocalSockets: sandbox })
    const out = join(scratch(t), 'seen.json')
    // A new Worker for each Attempt, as after a restart of the Host.
    const go = async (service: typeof real, over: Parameters<typeof makeRequest>[1]) => {
      const [worker] = codexWorkers(
        { command: fakeCodex, root, sandbox, allowLocalSockets: sandbox, accounts: [{ ref: 'codex/1', home }] },
        { subprocess: service },
      )
      return worker!.run(await makeRequest(repo, { record: { works: 'Report of an earlier Work.', reviews: 'Line 3 is wrong.' }, ...over }))
    }
    const repair = async (from: string, plan: Record<string, unknown> = {}, attempt = `${WORK}/a-9`, service = subprocess) => {
      const result = await go(service, {
        attempt,
        continues: { attempt: from, commit: 'c0ffee' },
        instructions: `Repair the README.\nFAKE ${JSON.stringify({ out, mode: 'edit', ...plan })}`,
      })
      const { argv, prompt, cwd } = JSON.parse(readFileSync(out, 'utf8')) as { argv: string[]; prompt: string; cwd: string }
      assert.ok(prompt.includes('Line 3 is wrong.') && prompt.includes(`Your working directory is ${cwd}.`))
      const forked = argv.includes('fork') ? argv.slice(argv.indexOf('fork')) : undefined
      assert.deepEqual(
        [prompt.includes('git diff c0ffee HEAD'), prompt.includes('Report of an earlier Work.')],
        [!!forked, !forked],
        'the short prompt in the session, else the whole record',
      )
      assert.equal(argv[argv.indexOf('-C') + 1], cwd)
      if (sandbox) assert.equal(access(argv)[':slash_tmp'], 'deny', 'the profile is that of any Attempt')
      const { durationMs, ...used } = result.usage!
      const told = /^\[the session of (\S+) could not be gone on in: (.*)\]$/m.exec(result.log!)
      return { result, forked, used, told: told && [told[1], told[2]] }
    }
    const session = (log: string) => /"thread_id":"([^"]+)"/.exec(log)![1]!
    const alone = { inputTokens: 13463, cacheReadTokens: 9000, outputTokens: 19 }

    const written = session((await run({ mode: 'edit' }, { attempt: first })).log!)
    assert.ok(!seen().argv.includes('fork'))
    const [file] = rollouts(home)
    const bytes = readFileSync(file!, 'utf8')
    const one = await repair(first)
    assert.deepEqual([one.result.status, one.forked, one.told], ['succeeded', ['fork', written, '-'], null], one.result.reason)
    assert.deepEqual(one.used, alone, 'the CLI counts from the start of the earlier session')
    const two = await repair(`${WORK}/a-9`, {}, `${WORK}/a-10`)
    assert.deepEqual([two.forked, two.used], [['fork', session(one.result.log!), '-'], alone], 'a second repair goes on from the session of the first')
    assert.equal(readFileSync(file!, 'utf8'), bytes, 'the earlier session is as it was')
    // A repair inside its Work goes the same way: the session has the Task, so it is told one line and the reviews.
    const say = `Close the findings.\nFAKE ${JSON.stringify({ out, mode: 'noop' })}`
    await go(subprocess, { attempt: `${WORK}/a-11`, continues: { attempt: first, commit: 'c0ffee', say }, instructions: 'The whole Task.' })
    const told = JSON.parse(readFileSync(out, 'utf8')) as { argv: string[]; prompt: string }
    assert.deepEqual(told.argv.slice(told.argv.indexOf('fork')), ['fork', written, '-'])
    assert.deepEqual(
      [
        told.prompt.startsWith(`${say}\n`),
        told.prompt.includes('Line 3 is wrong.'),
        told.prompt.includes('The whole Task.'),
        told.prompt.includes('Report of an earlier Work.'),
      ],
      [true, true, false, false],
    )
    assert.deepEqual((await repair(first, { cached: [null] })).used, { inputTokens: 13463, outputTokens: 19 })
    assert.deepEqual((await repair(first, { cached: [9000, 400] })).used, {}, 'each of two turns may count the earlier session')

    // The last one prints more than the 64 MiB that are kept of a process, so its first event is lost.
    for (const [message, flood] of [['the model exploded'], ['thread/fork failed'], ['thread/fork failed', 0], ['thread/fork failed', 65]] as const) {
      // With a number the CLI crashes and says it on stderr; without one the model's turn failed with these words.
      const failed = await repair(first, { mode: flood === undefined ? 'failed' : 'exit3', message, flood }, undefined, flood ? real : subprocess)
      assert.equal(failed.result.log!.includes('"type":"thread.started"'), !flood)
      assert.equal(failed.result.log!.includes('\n[... truncated at 64 MiB capture limit ...]\n'), !!flood, 'a log says that it was cut, and only then')
      assert.deepEqual(
        [failed.result.status, failed.result.reason!.endsWith(message), failed.forked?.[1]],
        ['failed', true, written],
        'a turn that failed in the session is not done twice',
      )
    }

    const unstarted = await repair(first, { unstarted: true })
    assert.deepEqual([unstarted.result.status, unstarted.forked?.[1]], ['failed', written], 'nor is one that failed for another reason before it began')

    // An earlier session that does not say what it used is gone on in, and the figures are left out.
    await run({ mode: 'edit', uncounted: true }, { attempt: 'w-0/a-2' })
    const untold = await repair('w-0/a-2')
    assert.deepEqual([untold.forked?.length, untold.used], [3, {}])

    const anew = async (from: string, why: RegExp, service = subprocess) => {
      const { result, forked, used, told } = await repair(from, {}, undefined, service)
      assert.deepEqual([result.status, forked, used, told?.[0]], ['succeeded', undefined, alone, from], result.reason)
      assert.match(told![1]!, why)
    }
    writeFileSync(file!, '')
    await anew(first, /^thread\/fork failed: failed to read thread: .*rollout at .* is empty \(code -32603\)$/, real)
    rmSync(file!)
    await anew(first, /no rollout found for thread id/)
    await anew('w-0/never', /no session of it is known/)
    // The ID is given again, as after a restore, and that Attempt ends before it has a session.
    await run({ mode: 'edit', unstarted: true }, { attempt: 'w-0/a-2' })
    await anew('w-0/a-2', /no session of it is known/)
    // A login in which no Attempt can be noted costs only the way back to the session.
    rmSync(join(home, 'sessions/system'), { recursive: true })
    writeFileSync(join(home, 'sessions/system'), '')
    await anew(`${WORK}/a-9`, /no session of it is known/)
  },
)

test('an Attempt removes the session files of its Account that are older than 30 days, and nothing else', BOUND, async (t) => {
  const { home, run } = await setup(t)
  const outside = scratch(t)
  const at = (...parts: string[]) => join(home, ...parts)
  const day = 86_400_000
  /** Writes a file last changed so many days ago. */
  const aged = (path: string, days: number) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '')
    const then = new Date(Date.now() - days * day)
    utimesSync(path, then, then)
    return path
  }
  await run({ mode: 'noop' }, { attempt: 'w-0/a-1' })
  const mine = readdirSync(at('sessions'), { recursive: true })
    .map(String)
    .filter((path) => /[0-9a-f]{64}$|jsonl$/.test(path))
    .map((path) => at('sessions', path))
  assert.equal(mine.length, 2, 'the session and what names it')
  for (const path of mine) aged(path, 31)
  const old = ['x', 'z'].map((name) => aged(at(`sessions/2026/01/02/rollout-${name}.jsonl`), 31))
  const stay = [
    aged(at('sessions/2026/01/02/rollout-y.jsonl'), 29),
    aged(at('history.jsonl'), 99),
    aged(at('archived/rollout-z.jsonl'), 99),
    aged(join(outside, 'rollout-o.jsonl'), 99),
  ]
  symlinkSync(outside, at('sessions/2026/linked'))
  symlinkSync(stay[3]!, at('sessions/2026/link.jsonl'))
  symlinkSync(at('nowhere'), at('sessions/2026/nothing'))
  for (const name of ['link.jsonl', 'nothing']) lutimesSync(at('sessions/2026', name), 1, 1)
  const held = aged(at('sessions/2026/closed/rollout-h.jsonl'), 31)
  chmodSync(dirname(held), 0)
  /** Runs `act` while the call `name` of `node:fs/promises` is `make` of the real one. */
  const instead = async <N extends 'opendir' | 'unlink'>(name: N, make: (real: (typeof promises)[N]) => unknown, act: () => ReturnType<typeof run>) => {
    const mocked = t.mock.method(promises, name, make(promises[name]) as never)
    syncBuiltinESMExports()
    const { status } = await act()
    mocked.mock.restore()
    syncBuiltinESMExports()
    return status
  }
  let refused = false
  const once = (real: typeof promises.unlink) => async (path: string) => {
    if (refused || !old.includes(path)) return real(path)
    refused = true
    throw new Error('EPERM')
  }
  const status = await instead('unlink', once, () => run({ mode: 'noop' }))
  chmodSync(dirname(held), 0o700)
  assert.equal(status, 'succeeded', 'a directory that cannot be read and a file that cannot be removed cost nothing')
  assert.deepEqual(
    [mine.filter((path) => existsSync(path)), old.filter((path) => existsSync(path)).length],
    [[], 1],
    'the file beside the one that stays is removed',
  )
  assert.deepEqual(
    [...stay, held].filter((path) => !existsSync(path)),
    [],
  )
  assert.deepEqual(
    readdirSync(at('sessions/2026')).filter((name) => /^(link|nothing)/.test(name)),
    ['link.jsonl', 'linked', 'nothing'],
  )

  // A stop ends the walk, however much there is.
  const stop = new AbortController()
  aged(old[0]!, 31)
  const stopping = (real: typeof promises.opendir) => (path: string) => (stop.abort(), real(path))
  assert.deepEqual([await instead('opendir', stopping, () => run({ mode: 'noop' }, { signal: stop.signal })), existsSync(old[0]!)], ['cancelled', true])

  const linked = await setup(t)
  symlinkSync(outside, join(linked.home, 'sessions'))
  await linked.run({ mode: 'noop' })
  assert.ok(existsSync(stay[3]!), 'nor through a link in the place of `sessions`')
})

test('the config: no Account no Worker, a wrong field is refused by name, and so is a sandbox without what it needs', BOUND, async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  assert.deepEqual(codexWorkers({}, { subprocess }), [])
  assert.throws(() => codexWorkers({ timeoutMinutes: 'soon' }, { subprocess }), /timeoutMinutes/)
  assert.throws(() => codexWorkers({ bogus: 1 }, { subprocess }), /bogus/)
  assert.throws(() => codexWorkers({ allowLocalSockets: 'yes' }, { subprocess }), /boolean[^]*allowLocalSockets/)
  assert.throws(() => codexWorkers({ allowWrite: ['store'] }, { subprocess }), /absolute path[^]*allowWrite/)
  assert.throws(() => codexWorkers({ denyRead: ['private'] }, { subprocess }), /absolute path[^]*denyRead/)
  assert.throws(() => codexWorkers({ commandHome: 'relative' }, { subprocess }), /absolute path[^]*commandHome/)
  const home = scratch(t)
  const alias = join(scratch(t), 'alias')
  symlinkSync(home, alias)
  const logins = codexWorkers(
    {
      accounts: [
        { ref: 'codex/1', home },
        { ref: 'codex/2', home: alias },
      ],
    },
    { subprocess },
  )
  assert.deepEqual(
    logins.map((worker) => worker.login),
    [realpathSync(home), realpathSync(home)],
  )
  assert.deepEqual(
    logins.map((worker) => worker.concurrency),
    [1, 1],
  )
  const configured = codexWorkers(
    {
      maxConcurrentAttempts: 3,
      accounts: [
        { ref: 'codex/1', home, maxConcurrentAttempts: 2 },
        { ref: 'codex/2', home },
      ],
    },
    { subprocess },
  )
  assert.deepEqual(
    configured.map((worker) => worker.concurrency),
    [2, 3],
  )
  for (const maxConcurrentAttempts of [0, 1.5]) {
    assert.throws(() => codexWorkers({ maxConcurrentAttempts }, { subprocess }), /maxConcurrentAttempts/)
    assert.throws(() => codexWorkers({ accounts: [{ ref: 'codex/1', home, maxConcurrentAttempts }] }, { subprocess }), /maxConcurrentAttempts/)
  }
  const account = { ref: 'codex/1', home }
  assert.throws(() => codexWorkers({ accounts: [account, account] }, { subprocess }), /codex\/1.*twice/)
  const standing = { ...account, capabilities: ['review.finding'], standby: ['develop.implement'] }
  const [stand, plain] = codexWorkers({ accounts: [standing, { ref: 'codex/2', home }] }, { subprocess })
  assert.deepEqual([stand!.capabilities, stand!.standby], [['review.finding'], ['develop.implement']])
  assert.equal(Object.hasOwn(plain!, 'standby'), false)
  assert.throws(
    () => codexWorkers({ accounts: [{ ...standing, capabilities: ['develop.implement'] }] }, { subprocess }),
    /codex\/1 names develop\.implement in both/,
  )
  assert.throws(() => codexWorkers({ accounts: [{ ...account, standby: ['develop.implement'] }] }, { subprocess }), /codex\/1 names develop\.implement in both/)
  assert.throws(() => codexWorkers({ accounts: [{ ...standing, standby: [] }] }, { subprocess }), /standby/)
  const capped = codexWorkers(
    {
      accounts: [
        { ...account, quotaCeilingPercent: 50 },
        { ref: 'codex/2', home },
      ],
    },
    { subprocess },
  )
  assert.deepEqual(
    capped.map((worker) => worker.quotaCeilingPercent),
    [50, undefined],
  )
  for (const quotaCeilingPercent of [0.9, 100.1])
    assert.throws(
      () =>
        codexWorkers(
          {
            accounts: [
              { ref: 'codex/2', home },
              { ...account, quotaCeilingPercent },
            ],
          },
          { subprocess },
        ),
      /codex row: the Account codex\/1 .*quotaCeilingPercent/,
    )
  for (const quotaCeilingPercent of [1, 100])
    assert.equal(codexWorkers({ accounts: [{ ...account, quotaCeilingPercent }] }, { subprocess })[0]!.quotaCeilingPercent, quotaCeilingPercent)
  assert.throws(() => codexWorkers({ sandbox: true, allowLocalSockets: true }, { subprocess, platform: 'darwin' }), /macOS[^]*allowLocalSockets/)
  assert.throws(() => codexWorkers({ sandbox: true }, { subprocess, platform: 'linux' }), /set allowLocalSockets: true[^]*at allowLocalSockets/)
})

test(
  "with the sandbox on, allowLocalSockets runs commands under a permission profile that hides the Host homes, every login and the machine's sockets",
  SANDBOXED,
  async (t) => {
    const program = await listening(t)
    const opened = await listening(t)
    const gone = await listening(t)
    const store = join(scratch(t), 'store')
    symlinkSync(opened, store)
    const house = scratch(t)
    const commandHome = join(scratch(t), 'house')
    symlinkSync(house, commandHome)
    const home = scratch(t, undefined, '/var/tmp')
    writeFileSync(join(home, 'auth.json'), '{"stand-in":true}')
    const {
      runReal: run,
      seen,
      subprocess,
    } = await setup(t, { sandbox: true, allowLocalSockets: true, allowWrite: [store, '/absent'], commandHome, accounts: [{ ref: 'codex/1', home }] })
    const homes = quietHostHomes(t)
    const configDir = scratch(t, undefined, '/var/tmp')
    claudeCodeWorkers({ accounts: [{ ref: 'claude-code/1', tokenRef: 'TOKEN', configDir }] }, { subprocess, credentials: { resolve: async () => undefined } })
    // Links in the home, as dotfiles kept elsewhere are: one to a directory, and one that leads to nothing.
    const kept = scratch(t, undefined, '/var/tmp')
    const links = new Map([
      [join(process.env.HOME!, '.ssh'), join(kept, 'ssh')],
      [join(process.env.HOME!, '.config', 'gh'), join(kept, 'later', 'gh')],
    ])
    mkdirSync(join(kept, 'ssh'))
    mkdirSync(join(process.env.HOME!, '.config'))
    for (const [link, target] of links) symlinkSync(target, link)
    const logins = operatorLogins().map((path) => links.get(path) ?? path)
    // Its program removes this one as soon as the row has found it.
    interpose(t, 'realpathSync', (real) => (path, ...rest) => {
      const found = real(path, ...rest)
      if (path.startsWith(`${gone}/`)) rmSync(gone, { recursive: true })
      return found
    })
    await run({ mode: 'noop' })
    assert.equal(existsSync(gone), false, 'the row found the directory before it went')
    const { argv, cwd, env } = seen()
    assert.equal(argv.includes('-s'), false, 'a sandbox mode would win over the profile')
    const tmp = cwd.replace(/work$/, 'tmp')
    assert.equal(env.TMPDIR, tmp, 'a temporary directory of the Attempt, because /tmp is hidden')
    const [selected, proxy, profile, ...rest] = overrides(argv)
    assert.deepEqual(
      [selected, proxy, rest],
      ['default_permissions="system"', 'features.network_proxy=true', [`shell_environment_policy.set={HOME="${house}"}`]],
      'the home by its real path, here named through a symlink',
    )
    for (const part of [
      'extends=":workspace"',
      '"/run"="deny"',
      '":slash_tmp"="deny"',
      ...[...homes, ...logins, home, configDir].map((path) => `"${path}"="deny"`),
      `"${program}"="deny"`,
      `"${opened}"="write"`,
      `"${house}"="write"`,
      '"/absent"="write"',
      'network={enabled=true,dangerously_allow_all_unix_sockets=true}',
    ])
      assert.ok(profile!.includes(part), part)
    assert.deepEqual(
      [...links.keys()].filter((link) => profile!.includes(`"${link}"`)),
      [],
      'a login is named by the place its link leads to, there or not: no command starts with a denied link',
    )
    assert.equal(
      profile!.includes(`"${opened}"="deny"`),
      false,
      'a socket in a directory that commands may write, here named through a symlink, does not hide it from them',
    )
    assert.equal(profile!.includes(gone), false, 'a directory that is gone before the CLI starts is not named')

    // A socket directly in the home, here a symlink, could only be hidden with the home. `program` above shows that the advice works.
    process.env.HOME = join(scratch(t), 'home')
    symlinkSync(program, process.env.HOME)
    const exposed = await run({ mode: 'noop' })
    assert.deepEqual(
      [exposed.status, exposed.reason!.split(' cannot be hidden from a sandboxed command ')[1]],
      ['failed', 'without hiding the home: stop the program that holds it, or have that program keep its sockets in a directory of their own'],
      exposed.reason,
    )
  },
)

test(
  'the permission profile names a denied path inside another only where a writable path between them opens it again, and a denyRead it cannot hide fails the Attempt before the CLI starts',
  SANDBOXED,
  async (t) => {
    const repo = makeRepo(t)
    const hostHome = scratch(t, undefined, '/var/tmp')
    const subprocess = inTest(t, (await bootTree(t, 'subprocess.yml', hostHome)).subprocess)
    quietHostHomes(t)
    // The same home by another name: the CLI cannot start a command with a denied symlink.
    const alias = (process.env.SYSTEM_HOME = join(scratch(t, undefined, '/var/tmp'), 'alias'))
    symlinkSync(hostHome, alias)
    const accounts = join(hostHome, 'accounts')
    const login = join(accounts, 'codex/2')
    const inTmp = scratch(t, undefined, '/tmp')
    const program = await listening(t)
    const out = join(scratch(t), 'seen.json')
    const attempt = async (config: CodexConfig) => {
      rmSync(out, { force: true })
      const [worker] = codexWorkers(
        { command: fakeCodex, root: scratch(t), sandbox: true, allowLocalSockets: true, accounts: [{ ref: 'codex/2' }], ...config },
        { subprocess },
      )
      writeFileSync(join(worker!.login!, 'auth.json'), '{"stand-in":true}')
      return worker!.run(await makeRequest(repo, { instructions: `FAKE ${JSON.stringify({ out, mode: 'noop' })}` }))
    }
    /** What the profile says of the paths in `under`, for an Account with its login in `home`. */
    const named = async (under: string, allowWrite: string[], home?: string, denyRead: string[] = []) => {
      const result = await attempt({ allowWrite, denyRead, accounts: [{ ref: 'codex/2', home }] })
      assert.equal(result.status, 'succeeded', result.reason)
      const paths = access(JSON.parse(readFileSync(out, 'utf8')).argv)
      return Object.fromEntries(Object.entries(paths).filter(([path]) => path === ':slash_tmp' || path === alias || path.startsWith(under)))
    }
    // One entry inside another, a symlink to a third, and one that leads to nothing yet.
    const own = scratch(t, undefined, '/var/tmp')
    for (const directory of ['private/inner', 'linked']) mkdirSync(join(own, directory), { recursive: true })
    symlinkSync('linked', join(own, 'link'))
    symlinkSync('later', join(own, 'dangling'))
    const tmp = { ':slash_tmp': 'deny' }
    for (const [layout, found, expected] of [
      ['the standard layout', await named(hostHome, []), { ...tmp, [hostHome]: 'deny' }],
      ['in the directory of a socket', await named(program, [], join(program, 'login')), { ...tmp, [program]: 'deny' }],
      ['in /tmp', await named('/tmp', [], join(inTmp, 'login')), tmp],
      ['opened again between the two', await named(hostHome, [accounts]), { ...tmp, [hostHome]: 'deny', [accounts]: 'write', [login]: 'deny' }],
      ['the outer one in a writable directory', await named(hostHome, [dirname(hostHome)]), { ...tmp, [hostHome]: 'deny' }],
      ['opened again in /tmp', await named('/tmp', [inTmp], join(inTmp, 'login')), { ...tmp, [inTmp]: 'write', [join(inTmp, 'login')]: 'deny' }],
      ['the outer one also named writable, by its other name', await named(hostHome, [alias]), { ...tmp, [hostHome]: 'deny' }],
      ['the inner one also named writable', await named(hostHome, [login]), { ...tmp, [hostHome]: 'deny' }],
      [
        'paths of the operator',
        await named(
          own,
          [],
          undefined,
          ['private', 'private/inner', 'link', 'dangling'].map((path) => join(own, path)),
        ),
        { ...tmp, [join(own, 'private')]: 'deny', [join(own, 'linked')]: 'deny', [join(own, 'later')]: 'deny' },
      ],
    ] as const)
      assert.deepEqual(found, expected, layout)

    // What it cannot hide: the reason names the entry and what to change.
    const place = scratch(t, undefined, '/var/tmp')
    const at = (name: string) => join(place, name)
    for (const directory of ['root', 'store', 'house']) mkdirSync(at(directory), { mode: 0o700 })
    symlinkSync(at('store'), at('alias'))
    symlinkSync(at('other'), join(at('store'), 'link'))
    const open = { root: at('root') }
    const refused: [string, CodexConfig, RegExp][] = [
      [at('root'), open, /holds the worktree.*set root elsewhere/],
      [join(at('alias'), 'entry'), { ...open, allowWrite: [at('store')] }, /may write (?:as|in) \S+\/store: take one of the two out/],
      [at('store'), { ...open, allowWrite: [at('alias')] }, /may write (?:as|in) \S+\/store: take one of the two out/],
      [join(at('store'), 'link'), { ...open, allowWrite: [at('store')] }, /may write in \S+\/store: take one of the two out/],
      [join(at('alias'), 'later'), { ...open, allowWrite: [at('store')] }, /may write in \S+\/store: take one of the two out/],
      [at('notes[1]'), open, /as a pattern.*rename it/],
      [at('house'), { ...open, commandHome: at('house') }, /may write as \S+\/house: take one of the two out/],
    ]
    mkdirSync(join(at('store'), 'entry'))
    for (const [entry, config, change] of refused) {
      const result = await attempt({ ...config, denyRead: [entry] })
      assert.deepEqual([result.status, existsSync(out)], ['failed', false], `${entry} is refused, and the CLI is not started`)
      assert.ok(result.reason!.includes(`denyRead names ${entry}`), result.reason)
      assert.match(result.reason!, change)
    }
  },
)

test(
  'with the sandbox on, git reads the git directory of a repository in a hidden path, and nothing else is opened: every other repository has the mounts of the git directory alone',
  SANDBOXED,
  async (t) => {
    const hostHome = scratch(t, undefined, '/var/tmp')
    const { subprocess } = await bootTree(t, 'subprocess.yml', hostHome)
    quietHostHomes(t)
    // Without what the machine configures for git: it can name the filter of Git LFS for every repository, which adds a mount.
    onPath(t, 'git', (real) => `GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null exec '${real}' "$@"`)
    const place = scratch(t, undefined, '/var/tmp')
    const clone = (directory: string) => (git(place, 'clone', '-q', makeRepo(t), directory), directory)
    const hidden = clone(join(hostHome, 'the project'))
    // Another Attempt on it has the worktree that git names `work`, so git names those here `work1`.
    git(hidden, 'worktree', 'add', '-q', '--detach', join(scratch(t), 'work'))
    const outside = clone(join(place, 'outside'))
    const out = join(scratch(t), 'seen.json')
    const ran = join(scratch(t), 'ran')
    /** Runs `script` as a command of the stand-in, in the namespace of the row, without the file that the mount option at `lost` names. `usual` are the mounts that every repository has, `more` those after them. */
    const attempt = async (repo: string, common: string, config: CodexConfig = {}, script = '', lost?: number) => {
      let mounts: string[] = []
      const [worker] = codexWorkers(
        { command: fakeCodex, root: scratch(t), sandbox: true, allowLocalSockets: true, accounts: [{ ref: 'codex/2' }], ...config },
        {
          subprocess,
          namespace: (argv, ...options) => {
            mounts = options.filter((option) => typeof option === 'string')
            if (lost !== undefined) rmSync(mounts.at(lost)!)
            return inNamespace(argv, ...options)
          },
        },
      )
      writeFileSync(join(worker!.login!, 'auth.json'), '{"stand-in":true}')
      const plan = { out, mode: 'edit', run: ['sh', '-c', script, ran] }
      const result = await worker!.run(await makeRequest(repo, { instructions: `FAKE ${JSON.stringify(plan)}` }))
      assert.equal(result.status, lost === undefined ? 'succeeded' : 'failed', result.reason)
      const own = join(common, 'worktrees', repo === hidden ? 'work1' : 'work')
      const usual = [
        ['--ro-bind', common],
        ['--bind', join(common, 'objects')],
        ['--bind', own],
        ['--ro-bind', join(own, 'commondir')],
        ['--ro-bind', join(own, 'gitdir')],
      ].flatMap(([kind, path]) => [kind!, path!, path!])
      if (config.sandbox !== false) assert.deepEqual(mounts.slice(0, usual.length), usual)
      return { more: config.sandbox === false ? mounts : mounts.slice(usual.length), result, seen: JSON.parse(readFileSync(out, 'utf8')) }
    }

    const script = [
      'exec > "$0" 2>/dev/null; git rev-parse --path-format=absolute --git-common-dir --git-dir --show-toplevel; git log --format=%s; git status --short',
      'for part in config new objects/new worktrees/work1/index; do (: >> "$TMPDIR/system-git/$part") && echo "wrote $part"; done; (: >> .git) && echo "wrote .git"; echo new > new.txt',
    ].join('\n')
    const { more, result, seen } = await attempt(hidden, join(hidden, '.git'), {}, script)
    const second = join(seen.env.TMPDIR, 'system-git')
    assert.equal(
      readFileSync(ran, 'utf8'),
      `${second}\n${second}/worktrees/work1\n${seen.cwd}\ninit\n`,
      'git reads it by its second place, as its own worktree, and nothing is written there',
    )
    assert.deepEqual([more[1]!, more[2]!, more[5]!, more.length], [join(hidden, '.git'), second, join(seen.cwd, '.git'), 6], 'two mounts')
    const { commit, parent } = result.change!
    assert.deepEqual(
      [git(hidden, 'diff', '--name-only', parent!, commit), git(hidden, 'show', `${commit}:new.txt`)],
      ['README.md\nnew.txt\n', 'new\n'],
      'the Host captures the change',
    )
    assert.equal(access(seen.argv)[hostHome], 'deny')

    rmSync(out)
    await assert.rejects(attempt(hidden, join(hidden, '.git'), {}, '', -2), { code: 'ENOENT', path: out }, 'without one of the mounts the CLI does not start')

    // By a path from its own place the git directory would lead, at the second one, to where commands may write.
    const dotGit = (name: string) => join(clone(join(hostHome, name)), '.git')
    const leading: [string, (common: string) => void][] = [
      ['include.path', (common) => git(common, 'config', 'include.path', '../.gitconfig')],
      ['includeIf', (common) => git(common, 'config', 'includeIf.gitdir:/**.path', '../.gitconfig')],
      ['an include in config.worktree', (common) => git(common, 'config', '--file', 'config.worktree', 'include.path', '../.gitconfig')],
      ['a configuration that git cannot read', (common) => writeFileSync(join(common, 'config.worktree'), '[broken')],
      ['alternates', (common) => writeFileSync(join(common, 'objects/info/alternates'), `# comment\n${outside}/.git/objects\n../../src\n`)],
      ...['shared', 'hooks/pre-push', 'objects/ab', 'objects/info/packs', 'objects/pack/a.pack'].map((link): [string, (common: string) => void] => [
        `the link ${link}`,
        (common) => symlinkSync(`${'../'.repeat(link.split('/').length)}README.md`, join(common, link)),
      ]),
    ]
    for (const [at, [which, lead]] of leading.entries()) {
      const common = dotGit(`leading ${at}`)
      lead(common)
      assert.deepEqual((await attempt(dirname(common), common)).more, [], which)
    }
    const staying = dotGit('staying')
    git(staying, 'config', 'include.path', join(place, 'absent'))
    git(staying, 'config', 'includeIf.gitdir:/**.path', '~/absent')
    writeFileSync(join(staying, 'objects/info/alternates'), `# comment\n${outside}/.git/objects\n`)
    symlinkSync('../description', join(staying, 'hooks/inside'))
    symlinkSync(`/../../..${place}/absent`, join(staying, 'hooks/absolute'))
    assert.equal((await attempt(dirname(staying), staying)).more.length, 6, 'whose paths are absolute or stay in it')

    const socket = join(hidden, '.git', 'a daemon')
    const server = createServer()
    t.after(() => server.close())
    const cases: [string, string, string, CodexConfig?][] = [
      ['outside every hidden path', outside, join(outside, '.git')],
      ['with the sandbox off', hidden, join(hidden, '.git'), { sandbox: false }],
      ['opened again by a writable path', hidden, join(hidden, '.git'), { allowWrite: [hidden] }],
      ['that denyRead names itself', outside, join(outside, '.git'), { denyRead: [join(outside, '.git')] }],
      ['that holds a denied path', hidden, join(hidden, '.git'), { denyRead: [join(hidden, '.git', 'info')] }],
    ]
    for (const [which, repo, common, config] of cases) assert.deepEqual((await attempt(repo, common, config)).more, [], which)
    assert.equal((await attempt(outside, join(outside, '.git'), { denyRead: [place] })).more.length, 6, 'in a path of denyRead')
    await new Promise<void>((resolve) => server.listen(socket, resolve))
    assert.deepEqual((await attempt(hidden, join(hidden, '.git'))).more, [], 'that holds a socket, to which a command could connect')
  },
)

test(
  'on macOS with the sandbox on, the CLI runs in its job without sandbox-exec, and its commands under a profile that hides every login, the Host homes, denyRead and /tmp',
  BOUND,
  async (t) => {
    const repo = makeRepo(t)
    const { subprocess } = await bootTree(t, 'subprocess.yml')
    const homes = quietHostHomes(t)
    const { machine, confined } = mac(t)
    const place = () => scratch(t, undefined, '/var/tmp')
    const [home, other, configDir, secret, commandHome, root] = [place(), place(), place(), place(), place(), place()]
    const linked = join(scratch(t), 'linked')
    symlinkSync(secret, linked)
    claudeCodeWorkers({ accounts: [{ ref: 'claude-code/1', tokenRef: 'TOKEN', configDir }] }, { subprocess, credentials: { resolve: async () => undefined } })
    writeFileSync(join(home, 'auth.json'), '{"tokens":{"access_token":"made-up-access-token-1234"}}')
    const out = join(scratch(t), 'seen.json')
    const run = async (config: CodexConfig) => {
      const [worker] = codexWorkers(
        {
          command: fakeCodex,
          root,
          commandHome,
          accounts: [
            { ref: 'codex/1', home },
            { ref: 'codex/2', home: other },
          ],
          ...config,
        },
        { subprocess, ...machine },
      )
      const result = await worker!.run(await makeRequest(repo, { instructions: `FAKE ${JSON.stringify({ out, mode: 'noop' })}` }))
      assert.equal(result.status, 'succeeded', result.reason)
      return JSON.parse(readFileSync(out, 'utf8'))
    }
    // The mounts of Linux would make a directory for the files of Git LFS.
    git(repo, 'config', 'filter.lfs.clean', 'cat')
    const { argv, cwd, env } = await run({ sandbox: true, denyRead: [linked] })
    assert.deepEqual([confined(), existsSync(join(repo, '.git', 'lfs'))], [0, false], 'no mount is asked for')
    assert.equal(argv.includes('-s'), false, 'a sandbox mode would win over the profile')
    const [selected, profile, ...rest] = overrides(argv)
    assert.deepEqual([selected, rest], ['default_permissions="system"', [`shell_environment_policy.set={HOME="${commandHome}"}`]])
    assert.match(profile!, /^permissions\.system=\{extends=":workspace",.*,network=\{enabled=false\}\}$/)
    const paths = access(argv)
    for (const path of [':slash_tmp', ...homes, ...operatorLogins(), home, other, configDir, secret]) assert.equal(paths[path], 'deny', path)
    assert.deepEqual([paths[commandHome], paths['/run']], ['write', undefined])
    assert.deepEqual([env.CODEX_HOME, env.TMPDIR], [home, join(dirname(cwd), 'tmp')])
    assert.doesNotMatch(JSON.stringify(env), /made-up/)

    const [refusing] = codexWorkers(
      { command: fakeCodex, root, commandHome, sandbox: true, denyRead: [join(commandHome, 'notes')], accounts: [{ ref: 'codex/1', home }] },
      { subprocess, ...machine },
    )
    assert.match(
      (await refusing!.run(await makeRequest(repo))).reason!,
      /denyRead names .*which commands may write in/,
      'what the sandbox cannot hide is refused there too',
    )

    const off = await run({})
    assert.deepEqual([confined(), off.argv[off.argv.indexOf('-s') + 1], overrides(off.argv)], [1, 'danger-full-access', []])
  },
)

test('a program that lies in a path the sandbox hides is refused when the row starts, and the reason names both', SANDBOXED, async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const [hostHome] = quietHostHomes(t)
  const path = process.env.PATH
  t.after(() => (process.env.PATH = path))
  const place = () => scratch(t, undefined, '/var/tmp')
  const [bin, home, configDir, entry, decoy] = [place(), place(), place(), place(), place()]
  // A directory of the program's name comes first on the PATH: it is not what starts.
  mkdirSync(join(decoy, 'codex'))
  process.env.PATH = `${decoy}:${bin}:${path}`
  claudeCodeWorkers({ accounts: [{ ref: 'claude-code/1', tokenRef: 'TOKEN', configDir }] }, { subprocess, credentials: { resolve: async () => undefined } })
  const start = (config: CodexConfig = {}) =>
    codexWorkers({ sandbox: true, allowLocalSockets: true, denyRead: [entry], accounts: [{ ref: 'codex/1', home }], ...config }, { subprocess })
  for (const hidden of [entry, home, configDir, hostHome!, '/tmp']) {
    // As an installer leaves it: a link on the PATH to the program, which is in a directory that the hidden one holds.
    const program = join(realpathSync(mkdtempSync(join(hidden, 'packages-'))), 'codex')
    t.after(() => rmSync(dirname(program), { recursive: true, force: true }))
    copyFileSync(fakeCodex, program)
    rmSync(join(bin, 'codex'), { force: true })
    symlinkSync(program, join(bin, 'codex'))
    assert.throws(
      start,
      (error: Error) => error.message.includes(`${program}, which lies in ${realpathSync(hidden)}, `) && /install it elsewhere/.test(error.message),
      hidden,
    )
    assert.equal(start({ sandbox: false }).length, 1, 'with the sandbox off nothing is hidden')
  }
})

test(
  'a refused config of either row makes no directory and hides nothing more, and the one accepted before is accepted again; a login of the claude-code row is refused where it would hide the program of a codex row that serves',
  SANDBOXED,
  async (t) => {
    const repo = makeRepo(t)
    const subprocess = inTest(t, (await bootTree(t, 'subprocess.yml')).subprocess)
    quietHostHomes(t)
    const own = scratch(t, undefined, '/var/tmp')
    const at = (name: string) => join(own, name)
    for (const directory of ['login', 'packages']) mkdirSync(at(directory))
    writeFileSync(join(at('login'), 'auth.json'), '{"stand-in":true}')
    writeFileSync(at('file'), '')
    const command = join(at('packages'), 'codex')
    copyFileSync(fakeCodex, command)
    const out = join(scratch(t), 'seen.json')
    const start = (...homes: string[]) =>
      codexWorkers(
        {
          command,
          root: scratch(t),
          sandbox: true,
          allowLocalSockets: true,
          accounts: [at('login'), ...homes].map((home, index) => ({ ref: `codex/${index + 1}`, home })),
        },
        { subprocess },
      )
    const startClaude = (...dirs: string[]) =>
      claudeCodeWorkers(
        { accounts: dirs.map((configDir, index) => ({ ref: `claude-code/${index + 1}`, tokenRef: 'TOKEN', configDir })) },
        { subprocess, credentials: { resolve: async () => undefined } },
      )
    const [worker] = start()
    /** What the profile of the Worker that serves says of the paths of this test; other programs come and go. */
    const profile = async () => {
      const result = await worker!.run(await makeRequest(repo, { instructions: `FAKE ${JSON.stringify({ out, mode: 'noop' })}` }))
      assert.equal(result.status, 'succeeded', result.reason)
      return Object.entries(access(JSON.parse(readFileSync(out, 'utf8')).argv)).filter(([path]) => path.startsWith(own))
    }
    const [logins, entries] = [loginNames(), readdirSync(own)]
    assert.deepEqual(await profile(), [[at('login'), 'deny']])
    /** Mounts the row as the Host does, and gives what takes it down. */
    const serve = (sandbox: boolean) => {
      const ends: (() => void)[] = []
      apply({ subprocess, work: { registerWorker: () => () => {} }, effect: (run: () => () => void) => ends.push(run()) } as never, {
        command,
        sandbox,
        allowLocalSockets: true,
        accounts: [{ ref: 'codex/1', home: at('login') }],
      })
      return () => ends.forEach((end) => end())
    }
    const end = serve(true)
    const inFile = join(at('file'), 'login')
    for (const [name, refused, why] of [
      ['codex, its program hidden', () => start(at('new/login'), at('packages')), /lies in .*packages, a path that its sandbox hides/],
      ['codex, a login that cannot be made', () => start(at('new/login'), inFile), /ENOTDIR/],
      ['claude-code, a login of which only the parents can be made', () => startClaude(at(`new/parent/${'x'.repeat(300)}`)), /ENAMETOOLONG/],
      ['claude-code, a login that cannot be made', () => startClaude(at('new/login'), inFile), /ENOTDIR/],
      [
        'claude-code, a login that holds the program of the codex row',
        () => startClaude(at('new/login'), at('packages')),
        new RegExp(`${at('packages')} .*${command}, the command of the codex row`),
      ],
    ] as const) {
      assert.throws(refused, why, name)
      assert.deepEqual([loginNames(), readdirSync(own)], [logins, entries], name)
      assert.deepEqual(await profile(), [[at('login'), 'deny']], name)
      assert.equal(start().length, 1, name)
    }
    assert.equal(
      codexWorkers({ command: fakeCodex, sandbox: true, allowLocalSockets: true, accounts: [{ ref: 'codex/1', home: at('packages') }] }, { subprocess }).length,
      1,
      'the row itself may move its program and keep a login there',
    )
    end()
    const endOpen = serve(false)
    assert.equal(startClaude(at('packages')).length, 1, 'a row that is gone, or whose sandbox is off, has nothing to lose')
    endOpen()
  },
)

/** What `quota` reads: the stand-in answers `app-server` from `app-server.json` in the Account's home. */
const plan = (home: string, body: Record<string, unknown>) => writeFileSync(join(home, 'app-server.json'), JSON.stringify(body))
const quotaSeen = (home: string) => JSON.parse(readFileSync(join(home, 'app-server-seen.json'), 'utf8'))
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('quota reads the two windows of the Account, named by their length, and its free resets that can still be used, and ends the CLI', BOUND, async (t) => {
  canary(t)
  const { worker, told, home } = await setup(t)
  const limits = {
    primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1797697780 },
    secondary: { usedPercent: 3, windowDurationMins: 10080, resetsAt: 1797916823 },
    credits: { balance: '9' },
  }
  plan(home, { notify: true, result: { rateLimits: limits, accountId: 'acct-secret' } })
  const reading = await worker.quota!(new AbortController().signal)
  assert.deepEqual(Object.keys(reading), ['quota'])
  assert.deepEqual(reading.quota!.windows, {
    five_hour: { percentUsed: 0, resetsAt: new Date(1797697780_000).toISOString() },
    seven_day: { percentUsed: 3, resetsAt: new Date(1797916823_000).toISOString() },
  })
  assert.ok(!Number.isNaN(Date.parse(reading.quota!.observedAt)))
  assert.ok(!JSON.stringify(reading).includes('acct-secret'))
  const seen = quotaSeen(home)
  assert.equal(seen.attempt, undefined)
  assert.deepEqual([seen.argv, seen.codexHome, seen.canary], [['app-server'], home, undefined])
  assert.equal(alive(seen.pid), false, 'the process is gone')

  const ask = (from = told) => from.quota!(new AbortController().signal)
  plan(home, {
    result: { rateLimits: { primary: { usedPercent: 101, windowDurationMins: 300 }, secondary: { usedPercent: 40, windowDurationMins: 60, resetsAt: -1 } } },
  })
  assert.deepEqual((await ask()).quota!.windows, { '60_minutes': { percentUsed: 40 } })
  plan(home, { result: { rateLimits: {}, rateLimitResetCredits: { availableCount: 1, credits: null } } })
  assert.deepEqual(await ask(), {}, 'resets without a window')

  const now = Math.floor(Date.now() / 1000)
  const read = async (rateLimitResetCredits?: unknown, from = told) => {
    plan(home, { result: { rateLimits: limits, rateLimitResetCredits } })
    const { quota } = await ask(from)
    assert.deepEqual(quota!.windows, reading.quota!.windows, 'no answer about the resets costs the two windows')
    return quota!.resets
  }
  const credit = (over: Record<string, unknown>) => ({
    id: 'secret-id',
    grantedAt: now - 60,
    status: 'available',
    resetType: 'codexRateLimits',
    title: 'Full reset',
    description: 'not kept',
    ...over,
  })
  const iso = (seconds: number) => new Date(seconds * 1000).toISOString()

  // The soonest to expire is first and one that does not expire last; one spent or expired is not a reset to use, and the
  // count of the vendor loses the expired one that it still says is available.
  const credits = [
    credit({ title: null, expiresAt: null }),
    credit({ title: ' Weekly\n\u001b reset ', expiresAt: now + 7200 }),
    credit({ status: 'redeemed', expiresAt: now + 3600 }),
    credit({ expiresAt: now - 1 }),
    credit({ expiresAt: now + 3600 }),
  ]
  assert.deepEqual(await read({ availableCount: 4, credits }), {
    available: 3,
    known: [{ name: 'Full reset', until: iso(now + 3600) }, { name: 'Weekly reset', until: iso(now + 7200) }, { name: 'codexRateLimits' }],
  })
  // Only the count is known.
  assert.deepEqual(await read({ availableCount: 2, credits: null }), { available: 2, known: [] })
  assert.deepEqual(await read({ availableCount: 0, credits: [] }), { available: 0, known: [] })
  // No field, and fields that are not what the schema says.
  for (const none of [undefined, null, 'nonsense', {}, { availableCount: -1, credits: [] }, { availableCount: '1' }, { availableCount: 1.5 }])
    assert.equal(await read(none), undefined, JSON.stringify(none))
  for (const credits of ['nonsense', {}, 7]) assert.deepEqual(await read({ availableCount: 1, credits }), { available: 1, known: [] })
  // A credit whose end cannot be read is not named, and the count does not lose it as an expired one.
  assert.deepEqual(
    await read({
      availableCount: 3,
      credits: [null, 7, {}, credit({ expiresAt: 'soon' }), credit({ expiresAt: 1e300 }), credit({ title: 5, resetType: '  ', expiresAt: undefined })],
    }),
    { available: 3, known: [{ name: 'reset' }] },
  )
  // A long title, which the pipe of the real process gives in pieces, is cut to one short line, between characters; of very many credits the 20 that expire first are named.
  const long = await read({ availableCount: 1, credits: [credit({ title: '🎁'.repeat(100_000) })] }, worker)
  assert.equal(long!.known[0]!.name, `${'🎁'.repeat(79)}…`)
  const many = await read({ availableCount: 30, credits: Array.from({ length: 30 }, (_, at) => credit({ expiresAt: now + 3600 * (30 - at) })) })
  assert.deepEqual([many!.available, many!.known.length, many!.known[0]!.until, many!.known[19]!.until], [30, 20, iso(now + 3600), iso(now + 20 * 3600)])
  // A list longer than the count of the vendor still counts what it names.
  assert.equal((await read({ availableCount: 0, credits: [credit({})] }))!.available, 1)
})

test('quota: signed out, an error answer, and what cannot be read', BOUND, async (t) => {
  const { worker, told, home, real } = await setup(t)
  const ask = (signal = new AbortController().signal) => worker.quota!(signal)
  // An error that names the limits as what was asked is judged by its other words. Each wording is an assumed one of the CLI.
  const prefix = 'failed to fetch codex rate limits: '
  for (const [error, unavailable] of [
    ['Your refresh token was already used. Please log out and sign in again.', 'signed-out'],
    ["You've hit your usage limit. Try again later.", 'quota'],
    ['something else', undefined],
    [`${prefix}connection reset`, undefined],
    [`${prefix}500 Internal Server Error`, undefined],
    [`${prefix}401 Unauthorized: authentication_error`, 'signed-out'],
    ['authentication required to read rate limits', 'signed-out'],
    ['could not read the usage limits: connection reset', undefined],
    ['account/rateLimits/read: deadline exceeded while reading rate limits', undefined],
    [`${prefix}cannot decode {"rate_limit":{"limit_reached":false},"rate_limit_reached_type":null}`, undefined],
    [`${prefix}429 Too Many Requests`, 'quota'],
    ['Rate limit reached for this model', 'quota'],
    [`${prefix}the usage limit has been reached`, 'quota'],
    [`${prefix}you exceeded your current rate limit`, 'quota'],
    [`${prefix}you are being rate limited`, 'quota'],
    [`${prefix}{"type":"rate_limit_error"}`, 'quota'],
    [`${prefix}{"code":"rate_limit_exceeded"}`, 'quota'],
  ] as const) {
    plan(home, { error })
    assert.deepEqual(await told.quota!(new AbortController().signal), unavailable === undefined ? {} : { unavailable }, error)
  }
  plan(home, { mode: 'garbage' })
  assert.deepEqual(await told.quota!(new AbortController().signal), {}, 'an answer that is none')
  plan(home, { mode: 'exit' })
  assert.deepEqual(await ask(), {})
  plan(home, { mode: 'deaf' })
  assert.deepEqual(await ask(), {}, 'a question that cannot be written fails the reading and nothing else')
  plan(home, { mode: 'hang' })
  const stop = new AbortController()
  rmSync(join(home, 'app-server-seen.json'))
  // The time limit of the reading never comes, so only the abort ends it.
  const limit = t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal)
  const reading = ask(stop.signal)
  while (!existsSync(join(home, 'app-server-seen.json'))) await delay(20, undefined, { signal: t.signal })
  stop.abort()
  assert.deepEqual(await reading, {})
  limit.mock.restore()
  assert.equal(alive(quotaSeen(home).pid), false, 'an aborted reading ends the process')

  rmSync(join(home, 'app-server-seen.json'))
  const [missing] = codexWorkers({ command: '/nonexistent/codex', accounts: [{ ref: 'codex/1', home }] }, { subprocess: real })
  assert.deepEqual(await missing!.quota!(new AbortController().signal), {}, 'a CLI that is not there')
  rmSync(join(home, 'auth.json'))
  assert.deepEqual(await ask(), { unavailable: 'signed-out' })
  assert.throws(() => quotaSeen(home), /ENOENT/, 'the CLI was not started')
})

test('a text step runs in an empty directory and returns the text from the final output file, and a lost one leaves nothing', BOUND, async (t) => {
  const { repo, root, worker, run, runReal, seen } = await setup(t, { sandbox, allowLocalSockets: sandbox })
  const result = await runReal(
    { mode: 'text', text: '# Recommendation', reason: 'a course' },
    {
      ...TEXT,
      step: 'synthesis',
      memory: 'Prefer small experiments.',
      stepInstructions: 'Combine the proposals.',
      inputs: [
        { step: 'idea-a', text: 'First proposal.' },
        { step: 'idea-b', text: 'Second proposal.' },
      ],
    },
  )
  assert.deepEqual([result.status, result.text, result.summary, result.change], ['succeeded', '# Recommendation', 'a course', undefined], result.reason)
  const observed = seen()
  assert.deepEqual([observed.entries, observed.git], [[], false])
  const flag = (name: string) => observed.argv[observed.argv.indexOf(name) + 1]
  assert.equal(flag('-C'), observed.cwd)
  assert.equal(observed.cwd, join(root, `${WORK}_a-1`, 'work'))
  let previous = -1
  for (const part of [
    'Step: synthesis',
    'Combine the proposals.',
    'Prefer small experiments.',
    'Change the README.',
    'Text of step idea-a:\nFirst proposal.',
    'Text of step idea-b:\nSecond proposal.',
  ]) {
    const at = observed.prompt.indexOf(part)
    assert.ok(at > previous, part)
    previous = at
  }
  assert.doesNotMatch(observed.prompt, /Check|worktree|commit/i)
  assert.match(observed.prompt, /Markdown/)
  assert.equal(result.prompt, observed.prompt)
  assert.deepEqual(observed.schema, TEXT_SCHEMA)
  assert.deepEqual(readdirSync(root), [])

  const blocked = await run({ mode: 'text', status: 'blocked', reason: 'needs a decision', text: 'An open question.' }, { ...TEXT, step: 'synthesis' })
  assert.deepEqual([blocked.status, blocked.reason, blocked.text], ['failed', 'the Worker is blocked: needs a decision', undefined])

  // The time limit comes once the CLI has printed everything and stays alive.
  const short = await setup(t, { timeoutMinutes: 0.03 })
  const limit = limitOnCall(t)
  const stopped = async (after: unknown[]) => {
    const stays = join(scratch(t), 'stays')
    const running = short.runReal({ mode: 'text', text: 'A review.', stays, after }, { produces: 'text' })
    while (!existsSync(stays)) await delay(20, undefined, { signal: t.signal })
    limit.reach()
    const { status, text, reason } = await running
    return [status, text, reason]
  }
  assert.deepEqual(await stopped([]), ['succeeded', 'A review.', undefined], 'a finished text is an answer')
  assert.deepEqual(await stopped([{ type: 'turn.started' }]), ['failed', undefined, 'attempt timed out after 1.8 s'], 'that of an earlier turn is none')
  limit.restore()

  const lost = await makeRequest(repo, { produces: 'text', attempt: `${WORK}.idea.1` })
  delete (lost as { base?: unknown }).base
  await abandoned(root, lost, { 'notes.txt': 'not kept' })
  assert.deepEqual([await worker.settle!(lost.attempt, lost), readdirSync(root)], [{}, []], 'a lost text Attempt keeps nothing and leaves no directory')
})
