/** The Claude Code Worker against a fake CLI (fixtures/fake-claude.mjs) on real git and the real `ctx.subprocess`. */
import assert from 'node:assert/strict'
import { spawn as startProcess, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { addWorktree } from '@system/git'
import type { Worker } from '@system/work'
import { runAttempt, spawn } from '../src/index.ts'
import { claudeCodeWorkers, type ClaudeCodeConfig } from '../src/claude-code.ts'
import { vendorFailure } from '../src/vendor-text.ts'
import { abandoned, bootTree, datagram, fakeClaude, git, listening, makeRepo, makeRequest, scratch } from './support/index.ts'

const BOUND = { timeout: 300_000 }

interface Seen {
  argv: string[]
  env: Record<string, string>
  prompt: string
  cwd: string
  settings: any
  entries: string[]
  git: boolean
  envFile?: string
}

async function setup(t: TestContext, config: ClaudeCodeConfig = {}) {
  const repo = makeRepo(t)
  const root = scratch(t)
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const [worker] = claudeCodeWorkers({ command: fakeClaude, root, ...config }, { subprocess })
  const out = join(scratch(t), 'seen.json')
  /** Instructions that make the fake CLI do `plan`, and write what it saw to `out`. */
  const instructions = (plan: Record<string, unknown> = {}, text = 'Change the README.') => `${text}\nFAKE ${JSON.stringify({ out, ...plan })}`
  const seen = (): Seen => JSON.parse(readFileSync(out, 'utf8'))
  return { repo, root, worker: worker!, instructions, seen, out }
}

/** Whether a command line of the machine holds `text`; a process of an Attempt knows itself by another ID. */
const runs = (text: string) => spawnSync('pgrep', ['-f', '--', text]).status === 0
const worktrees = (repo: string) => git(repo, 'worktree', 'list', '--porcelain').split('worktree ').length - 1

test("a successful Attempt returns one commit by System on the base with the CLI's edits, what it used, and leaves nothing behind", BOUND, async (t) => {
  const { repo, root, worker, instructions } = await setup(t)
  assert.deepEqual([worker.ref, worker.runtime, worker.capabilities], ['claude-code/1', 'claude-code', ['develop.implement']])
  assert.equal(worker.login, 'claude-code/operator')
  const request = await makeRequest(repo, { instructions: instructions({ mode: 'edit' }) })
  const result = await worker.run(request)
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.summary, 'edited README and added new.txt')
  const change = result.change!
  assert.equal(change.parent, request.base.commit)
  assert.equal(git(repo, 'rev-parse', `${change.commit}^`).trim(), request.base.commit)
  assert.deepEqual(['README.md', 'new.txt', 'src/a.txt'].map((path) => git(repo, 'show', `${change.commit}:${path}`)), ['edited by the worker\n', 'a new file\n', 'a\n'])
  assert.equal(git(repo, 'log', '-1', '--format=%an|%ae', change.commit).trim(), 'System|system@localhost')
  assert.match(git(repo, 'log', '-1', '--format=%B', change.commit), /Work: w-1\nAttempt: w-1\/a-1/)
  // Input counts fresh tokens plus cache reads and writes.
  assert.deepEqual({ ...result.usage, durationMs: 0 }, { inputTokens: 10 + 100 + 1000, outputTokens: 50, costUsd: 0.0123, durationMs: 0 })
  assert.match(result.log!, /"type":"result"/)
  assert.deepEqual(readdirSync(root), [], 'the Attempt directory is gone')
  assert.deepEqual([worktrees(repo), readFileSync(join(repo, 'README.md'), 'utf8'), git(repo, 'status', '--short')], [1, 'original\n', ''], "the repository's own checkout is untouched")
})

test('the CLI is given the Task on stdin, none of the Host environment, and settings that confine it to the worktree', BOUND, async (t) => {
  const home = scratch(t, 'host-home-')
  const saved = { DSH_HOME: process.env.DSH_HOME, SYSTEM_TEST_CANARY: process.env.SYSTEM_TEST_CANARY, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const store = join(scratch(t), 'pnpm-store')
  const secret = join(scratch(t), 'secrets')
  const { repo, worker, instructions, seen } = await setup(t, { sandbox: true, denyRead: [secret], allowWrite: [store], allowedDomains: ['registry.npmjs.org'], model: 'haiku' })
  // The Host home is the one this process booted with, read when the Attempt runs.
  process.env.DSH_HOME = home
  process.env.SYSTEM_TEST_CANARY = 'canary'
  process.env.ANTHROPIC_API_KEY = 'sk-should-not-leak'
  const request = await makeRequest(repo, { instructions: instructions({ mode: 'noop' }), stepInstructions: 'Follow the rules of this step.', memory: 'The Check needs Node 24.' })
  const result = await worker.run(request)
  const { argv, cwd, env, prompt, settings } = seen()
  const flag = (name: string) => argv[argv.indexOf(name) + 1]

  assert.equal(env.SYSTEM_ATTEMPT, request.attempt)
  assert.equal(env.CLAUDE_CODE_TMPDIR, join(cwd, '..', 'tmp'), 'the CLI gives commands temporary files belonging to this Attempt')
  assert.equal(result.prompt, prompt, 'the prompt is what the CLI read on stdin')
  for (const part of ['Change the README.', cwd, request.base.commit, '`pnpm check`', 'Follow the rules of this step.']) assert.ok(prompt.includes(part), part)
  assert.ok(!prompt.includes('Write the test first'), 'how a step is done is said by its Workflow, not by the adapter')
  const at = (part: string) => prompt.indexOf(part)
  assert.ok(at('Follow the rules of this step.') < at('The Check needs Node 24.') && at('The Check needs Node 24.') < at('Change the README.'), 'the Memory follows the step and comes before the Task')

  const allowed = ['SYSTEM_ATTEMPT', 'PWD', 'PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'GIT_SSH_COMMAND', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_BACKGROUND_TASKS', 'CLAUDE_CODE_TMPDIR']
  assert.deepEqual(Object.keys(env).filter((key) => !allowed.includes(key)), [], 'nothing of the Host environment but the names a Worker keeps')
  assert.deepEqual([env.PATH, env.GIT_AUTHOR_NAME], [process.env.PATH, 'System'])
  assert.match(env.GIT_SSH_COMMAND!, /no push access/)

  assert.deepEqual({ ...settings.sandbox, filesystem: undefined, network: undefined }, { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, filesystem: undefined, network: undefined })
  assert.deepEqual(settings.sandbox.network.allowedDomains, ['registry.npmjs.org'])
  for (const path of [home, join(homedir(), '.dsh'), join(homedir(), '.system'), secret, join(homedir(), '.claude', '.credentials.json')]) {
    assert.ok(settings.sandbox.filesystem.denyRead.includes(path), `sandboxed commands are denied ${path}`)
    assert.ok(settings.permissions.deny.includes(`Read(/${path}/**)`), `the Read tool is denied ${path}`)
  }
  // No socket of the machine: the CLI refuses every Unix socket whatever the repository's own settings say, and the directories
  // of the Docker socket and of the operator's session are hidden as well. The Host's socket is in the Host home.
  assert.equal(settings.sandbox.network.allowAllUnixSockets, false)
  for (const path of ['/run', join(homedir(), '.docker', 'run'), join(homedir(), '.docker', 'desktop')]) assert.ok(settings.sandbox.filesystem.denyRead.includes(path), `sandboxed commands are denied ${path}`)
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, [cwd, store])
  // The CLI lets a Worker write the repository's git directory so that a worktree can commit; refs, HEAD, config and hooks are taken back.
  assert.deepEqual(settings.sandbox.filesystem.denyWrite, ['refs', 'HEAD', 'config', 'hooks', 'info'].map((part) => join(repo, '.git', part)))
  for (const rule of ['Bash(git push *)', 'Bash(git stash *)', 'Bash(gh *)']) assert.ok(settings.permissions.deny.includes(rule), rule)
  assert.ok(flag('--settings')!.startsWith(cwd.replace(/\/work$/, '/')) && !flag('--settings')!.startsWith(`${cwd}/`), 'the settings file is in the Attempt directory, not in the worktree that is captured')
  // No user settings, hooks, plugins, MCP servers or skills of the operator, and no question asked.
  assert.deepEqual(['--setting-sources', '--mcp-config', '--permission-mode', '--model', '--output-format'].map(flag), ['project', '{"mcpServers":{}}', 'acceptEdits', 'haiku', 'stream-json'])
  for (const name of ['-p', '--verbose', '--strict-mcp-config']) assert.ok(argv.includes(name), name)
  // The repository's skills reach the Worker: slash commands are not disabled.
  assert.equal(argv.includes('--disable-slash-commands'), false)
  // Tools that act outside the machine or outlive the Attempt are not offered.
  const denied = argv.slice(argv.indexOf('--disallowedTools') + 1)
  for (const name of ['AskUserQuestion', 'WebFetch', 'WebSearch', 'Monitor', 'CronCreate', 'CronDelete', 'CronList', 'RemoteTrigger', 'PublishPlugin', 'SavePlugin', 'ShareOnboardingGuide', 'PushNotification']) assert.ok(denied.includes(name), name)
  assert.equal(Object.hasOwn(JSON.parse(flag('--json-schema')!), '$schema'), false)
  assert.ok(!prompt.includes('Leave the full Check to System'))
  assert.match(prompt, /Run this Check in your working directory before you report/)
  assert.match(prompt, /Do not read or change anything outside the working directory\.\nA command you run may write to the system's temporary directory: leave `TMPDIR` as it is\./)
  assert.match(prompt, /unmet.*blocked/)
  assert.match(prompt, /Name a file by its path in the repository\./)
  assert.deepEqual(JSON.parse(flag('--json-schema')!).required, ['status', 'reason', 'criteria'])
})

test("with the sandbox on, the row's options open a command's own sockets, namespaces and home, and hide the sockets of /tmp and those that programs hold elsewhere", BOUND, async (t) => {
  const program = await listening(t)
  const opened = await listening(t)
  const store = join(scratch(t), 'store')
  symlinkSync(opened, store)
  const messages = await datagram(t)
  const closed = await listening(t)
  chmodSync(join(closed, 'a program.sock'), 0)
  const house = join(scratch(t), "a worker's")
  mkdirSync(house)
  const commandHome = join(scratch(t), 'house')
  symlinkSync(house, commandHome)
  const { repo, worker, instructions, seen } = await setup(t, { sandbox: true, allowLocalSockets: true, allowNestedNamespaces: true, allowWrite: [store], commandHome })
  await worker.run(await makeRequest(repo, { instructions: instructions({ mode: 'noop' }) }))
  const { cwd, env, envFile, settings } = seen()
  assert.equal(env.CLAUDE_CODE_TMPDIR, join(cwd, '..', 'tmp'), 'the CLI must not reopen the shared /tmp/claude-<uid> inside hidden /tmp')
  assert.deepEqual([settings.sandbox.network.allowAllUnixSockets, settings.sandbox.allowNestedUserNamespaces], [true, true])
  // Unix sockets are open or closed as a whole, so what may not be reached is hidden: those of an editor, tmux or ssh are in /tmp.
  for (const path of ['/run', '/tmp', join(homedir(), '.system'), program, messages]) assert.ok(settings.sandbox.filesystem.denyRead.includes(path), `sandboxed commands are denied ${path}`)
  assert.equal(settings.sandbox.filesystem.denyRead.includes(opened), false, 'a socket in a directory that commands may write, here named through a symlink, does not hide it from them')
  assert.equal(settings.sandbox.filesystem.denyRead.includes(closed), false, 'a socket this user may not open hides nothing')
  // The sandbox reaches its own network proxy through a socket in /tmp, and the worktree stays open to it and to the Read tool.
  assert.deepEqual(settings.sandbox.filesystem.allowRead, ['/tmp/claude-http-*.sock', '/tmp/claude-socks-*.sock'])
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, [cwd, opened, house], 'resolved, because the CLI skips a writable path that is a symlink')
  assert.deepEqual([env.HOME, envFile], [process.env.HOME, `export HOME='${house.replace("'", "'\\''")}'\n`], 'the home is that of the commands, not of the CLI')
  assert.equal(settings.permissions.deny.includes('Read(//tmp/**)'), false)

  // A socket directly in the home, here a symlink, could only be hidden with the home, so the Worker does not start.
  const saved = process.env.HOME
  t.after(() => (process.env.HOME = saved))
  const home = join(scratch(t), 'home')
  symlinkSync(program, home)
  process.env.HOME = home
  const exposed = await worker.run(await makeRequest(repo, { instructions: instructions({ mode: 'noop' }) }))
  process.env.HOME = saved
  assert.equal(exposed.status, 'failed')
  assert.match(exposed.reason!, /a program\.sock cannot be hidden/)

  rmSync(house, { recursive: true })
  const homeless = await worker.run(await makeRequest(repo, { instructions: instructions({ mode: 'noop' }) }))
  assert.equal(homeless.status, 'failed')
  assert.ok(homeless.reason!.includes(`commandHome ${commandHome} is not a directory`), homeless.reason)
})

test("an Account signs the CLI in with its own token and config directory, keeps both from the Worker's commands, and runs the model of the tier", BOUND, async (t) => {
  const home = scratch(t, 'host-home-')
  const saved = process.env.DSH_HOME
  t.after(() => {
    if (saved === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = saved
  })
  const repo = makeRepo(t)
  const out = join(scratch(t), 'seen.json')
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  // The Host home is where the Accounts keep their directories; the row reads it when it makes its Workers.
  process.env.DSH_HOME = home
  const tokens: Record<string, string> = { TOKEN_ONE: 'token-one' }
  const credentials = { resolve: async (ref: string) => (tokens[ref] === undefined ? undefined : { value: tokens[ref] }) }
  const accounts = [
    { ref: 'claude-code/1', tokenRef: 'TOKEN_ONE', models: { economy: 'haiku', standard: 'sonnet' } },
    { ref: 'claude-code/2', tokenRef: 'TOKEN_TWO', capabilities: ['research.answer'] },
  ]
  const [one, two] = claudeCodeWorkers({ command: fakeClaude, root: scratch(t), model: 'fallback', accounts, allowLocalSockets: true, allowNestedNamespaces: true, commandHome: '/srv/worker' }, { subprocess, credentials })
  assert.equal(typeof one!.secrets, 'function', 'an Account supplies its login values')
  assert.ok(JSON.stringify(await one!.secrets!()) === JSON.stringify(['token-one']), 'the credential is resolved now')
  assert.deepEqual(await two!.secrets!(), [], 'a missing credential is omitted')
  const [operator] = claudeCodeWorkers({ root: scratch(t) }, { subprocess })
  assert.deepEqual(await operator!.secrets!(), [], 'no Account means no Host credential')
  const [unreadable] = claudeCodeWorkers({ accounts }, { subprocess, credentials: { resolve: async () => { throw new Error('cannot read credential') } } })
  assert.deepEqual(await unreadable!.secrets!(), [], 'a failed read never throws')
  assert.deepEqual([one!.login, two!.login], ['claude-code/credential/TOKEN_ONE', 'claude-code/credential/TOKEN_TWO'])
  assert.deepEqual(
    [one, two].map((worker) => [worker!.ref, worker!.capabilities]),
    [
      ['claude-code/1', ['develop.implement', 'tier.economy', 'tier.standard']],
      ['claude-code/2', ['research.answer']],
    ],
  )
  const run = async (worker: Worker, plan: Record<string, unknown> = {}, tier?: 'economy') =>
    worker.run(await makeRequest(repo, { instructions: `Change the README.\nFAKE ${JSON.stringify({ out, mode: 'noop', ...plan })}`, ...(tier ? { tier } : {}) }))
  const seen = (): Seen => JSON.parse(readFileSync(out, 'utf8'))
  const model = () => seen().argv[seen().argv.indexOf('--model') + 1]

  const economy = await run(one!, {}, 'economy')
  assert.deepEqual([economy.status, economy.model], ['succeeded', 'haiku'], 'the model passed to the CLI is reported')
  const { env, envFile, settings } = seen()
  const dir = join(home, 'accounts', 'claude-code', '1')
  assert.deepEqual([env.CLAUDE_CONFIG_DIR, env.CLAUDE_CODE_OAUTH_TOKEN, env.HOME, model()], [dir, 'token-one', process.env.HOME, 'haiku'])
  assert.equal(env.CLAUDE_CODE_TMPDIR, undefined, 'sandbox off keeps the CLI temporary-directory default')
  assert.equal(envFile, 'unset CLAUDE_CODE_OAUTH_TOKEN\n', 'the CLI takes the token out of the environment of each command it runs')
  for (const path of [home, dir]) assert.ok(settings.permissions.deny.includes(`Read(/${path}/**)`), `the Read tool is denied ${path}`)
  assert.deepEqual(settings.sandbox, { enabled: false }, "the CLI's sandbox is off unless the row turns it on, whatever it would open")
  await run(one!)
  assert.equal(model(), 'sonnet', 'without a tier, the standard model of the Account')

  const limited = await run(one!, { quotaTokens: ['token-one'] })
  assert.deepEqual([limited.status, limited.unavailable], ['failed', 'quota'])
  const unset = await run(two!)
  assert.deepEqual([unset.status, unset.unavailable, unset.reason], ['failed', 'signed-out', 'the credential TOKEN_TWO of the Account claude-code/2 is not set'])
  // The token is read for each Attempt: one the operator sets is used by the next, without a restart.
  tokens.TOKEN_TWO = 'token-two'
  assert.ok(JSON.stringify(await two!.secrets!()) === JSON.stringify(['token-two']), 'a changed credential is read without a restart')
  assert.equal((await run(two!)).status, 'succeeded')
  assert.deepEqual([seen().env.CLAUDE_CODE_OAUTH_TOKEN, model()], ['token-two', 'fallback'])

  // The reading the CLI prints travels on a succeeded and on a quota-failed result.
  const rate = { status: 'allowed', resetsAt: 1797692400, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 0.15, resetsAt: 1797692400, status: 'allowed' }, seven_day: { utilization: 0.98, resetsAt: 1797706800, status: 'allowed_warning' } } }
  const windows = { five_hour: { percentUsed: 15, resetsAt: new Date(1797692400_000).toISOString() }, seven_day: { percentUsed: 98, resetsAt: new Date(1797706800_000).toISOString() } }
  assert.deepEqual((await run(one!, { rate })).quota?.windows, windows)
  const full = await run(one!, { rate: { status: 'rejected', resetsAt: 1797692400, rateLimitType: 'five_hour' }, quotaTokens: ['token-one'] })
  assert.deepEqual([full.unavailable, full.quota?.windows], ['quota', { five_hour: { percentUsed: 100, resetsAt: new Date(1797692400_000).toISOString() } }])

  // `quota()` is one small run at the economy model with the Account's token and config directory, and reads the same line.
  const plan = join(dir, 'fake-plan.json')
  const ask = async (worker: Worker, body: Record<string, unknown>) => {
    writeFileSync(plan, JSON.stringify({ out, mode: 'noop', ...body }))
    return worker.quota!(new AbortController().signal)
  }
  assert.equal(typeof two!.quota, 'function')
  assert.deepEqual((await ask(one!, { rate })).quota?.windows, windows)
  const asked = seen()
  assert.equal(asked.env.SYSTEM_ATTEMPT, undefined)
  assert.deepEqual([asked.env.CLAUDE_CODE_OAUTH_TOKEN, asked.env.CLAUDE_CONFIG_DIR, model(), asked.prompt], ['token-one', dir, 'haiku', 'Reply with the single word: ok'])
  assert.ok(asked.argv.includes('--no-session-persistence') && asked.argv[asked.argv.indexOf('--tools') + 1] === '', 'a bare run with no tools')
  assert.equal(existsSync(asked.cwd), false, 'its empty directory is removed afterwards')
  assert.deepEqual(await ask(one!, { mode: 'signedout' }), { unavailable: 'signed-out' })
  assert.deepEqual((await ask(one!, { mode: 'quota', rate })).unavailable, 'quota')
  assert.deepEqual(await ask(one!, {}), {}, 'a CLI that prints no reading gives none')
  delete tokens.TOKEN_ONE
  assert.deepEqual(await one!.quota!(new AbortController().signal), { unavailable: 'signed-out' }, 'an unset credential is signed out')
})

test('how the CLI ends decides the Attempt: final blocked and unmet results and an unavailable Worker keep a pinned change, and other failures keep nothing', { timeout: 300_000 }, async (t) => {
  // What a message says when no HTTP status comes with it. The documented wordings are those of https://code.claude.com/docs/en/errors.
  const said: [ReturnType<typeof vendorFailure>, string[]][] = [
    ['quota', [
      'rate limit', 'rate_limit_error', 'Too Many Requests', 'status 429', 'usage limit', 'out of credits', 'quota exceeded',
      'You\'ve hit your limit', 'You\'ve hit your weekly limit · resets 2am', 'RESOURCE_EXHAUSTED', 'You have exhausted your capacity',
      'You\'ve hit your monthly spend limit · raise it at https://claude.ai/settings/usage',
      'You\'ve hit your individual spend limit · ask your admin for a higher limit',
      'You\'ve hit your org\'s monthly spend limit · visit https://claude.ai/admin-settings/usage to raise it',
      'You\'ve hit your channel\'s monthly spend limit', 'You\'ve hit your team\'s shared budget',
      'Credit balance is too low', 'Credit balance too low · Add funds: https://platform.claude.com/settings/billing',
      'Usage credits ran out before the response was finished.', 'Out of usage credits · waiting for auto-reload',
      'spend limit reached · resets Dec 1', 'API Error: spend limit reached', 'This request exceeds your group\'s budget.',
      'Usage is paused for your organization',
    ]],
    ['signed-out', [
      'authentication failed', 'Authentication required · Sign in again to continue', 'Not logged in', 'not signed in', 'Please run /login',
      'Invalid API key', 'OAuth token has expired', 'authentication_error', '401 Unauthorized', 'Please log out and sign in again.',
      'Your refresh token was revoked',
      'Failed to authenticate: OAuth token revoked. Please log in again or contact your administrator.', 'OAuth token revoked',
      'OAuth access token has expired', 'Failed to authenticate: OAuth session expired and could not be refreshed',
      'Failed to authenticate: this login reached its time limit', 'Failed to authenticate: your claude.ai login expired',
      'Login expired · Sign in again to continue', 'Login expired · Run /login to sign in again, or re-authenticate your Anthropic profile', 'Anthropic profile login expired · Re-authenticate your Anthropic profile',
      'Your account does not have access to Claude. Please login again or contact your administrator.',
      'Your account is on hold and can\'t use Claude Code.', 'Your ANTHROPIC_API_KEY belongs to a disabled organization',
      'API Error: 400 This organization has been disabled.', 'Your organization has disabled API key authentication',
      'Your organization has disabled Claude subscription access for Claude Code', 'Could not resolve authentication method.',
    ]],
    // A limit that a Task speaks of, or a change of a limit that was refused, says nothing about the login.
    [undefined, [
      'Raise the monthly spend limit in the settings page', 'show "spend limit reached" when the cap is hit', 'fix the credit balance page',
      'Could not update your spend limit: too low', 'You have hit your retry budget', 'add a test for a revoked token',
      // Codex's words are not Claude Code's.
      'Selected model is at capacity.',
    ]],
  ]
  for (const [kind, messages] of said) for (const message of messages) assert.equal(vendorFailure(message), kind, message)
  const { repo, root, worker, instructions } = await setup(t)
  const run = async (plan: Record<string, unknown>) => worker.run(await makeRequest(repo, { instructions: instructions(plan) }))
  const base = (await makeRequest(repo)).base.commit

  const unchanged = await run({ mode: 'noop' })
  assert.deepEqual([unchanged.status, unchanged.change?.commit], ['succeeded', base], 'an unchanged worktree is the base itself')
  // The last column: a login that is out of quota or refused, or a service overloaded, says nothing about the Task, so another Worker may take the step.
  const ends: [string, RegExp, string?][] = [
    ['exit3', /exited with status 3: boom: the fake CLI crashed/],
    ['nostructured', /missing structured final result/],
    ['quota', /usage limit/, 'quota'],
    ['signedout', /signed out.*401 Invalid bearer token/, 'signed-out'],
    ['overloaded', /overloaded.*529/, 'overloaded'],
  ]
  for (const [mode, reason, unavailable] of ends) {
    const result = await run({ mode, criteria: [{ id: 'finish-edit', status: 'unmet', evidence: 'README.md:1' }] })
    assert.deepEqual([result.status, result.unavailable], ['failed', unavailable], mode)
    assert.match(result.reason!, reason, mode)
    // The `quota` stand-in writes a file before it is cut off; the other modes change nothing.
    if (mode !== 'quota') assert.equal(result.change, undefined, mode)
    else {
      assert.equal(git(repo, 'show', `${result.change!.commit}:half.txt`), 'interrupted edit\n')
      assert.equal(git(repo, 'rev-parse', `refs/system/artifacts/${result.change!.commit}`).trim(), result.change!.commit)
    }
    assert.ok(result.log !== undefined && result.prompt !== undefined, `${mode}: what the CLI printed and was given is kept`)
  }
  const criteria = [{ id: 'finish-edit', status: 'unmet', evidence: 'README.md:1' }]
  for (const [mode, file, content, reason] of [
    ['blocked', 'half.txt', 'half done\n', 'the Worker is blocked: the schema is missing'],
    ['edit', 'new.txt', 'a new file\n', 'the Worker is blocked'],
  ]) {
    const result = await run({ mode, criteria })
    assert.equal(result.status, 'failed')
    assert.equal(result.reason, reason)
    assert.deepEqual(result.report, {
      status: mode === 'blocked' ? 'blocked' : 'done',
      reason: mode === 'blocked' ? 'the schema is missing' : 'edited README and added new.txt',
      criteria,
    })
    assert.equal(result.unavailable, undefined)
    assert.ok(result.log !== undefined && result.prompt !== undefined, `${mode}: what the CLI printed and was given is kept`)
    assert.ok(result.change, 'a final result keeps the change')
    assert.equal(git(repo, 'rev-list', '--parents', '-1', result.change.commit).trim(), `${result.change.commit} ${base}`)
    assert.equal(git(repo, 'show', `${result.change.commit}:${file}`), content)
    assert.equal(git(repo, 'rev-parse', `refs/system/artifacts/${result.change.commit}`).trim(), result.change.commit)
  }
  // A CLI that did not end normally, and did not say it could not work, keeps nothing, whatever it printed.
  const badExit = await run({ mode: 'blocked', criteria, exit: 2 })
  assert.deepEqual([badExit.status, badExit.change], ['failed', undefined])
  assert.match(badExit.reason!, /the Worker is blocked: the schema is missing/)
  const blockedNoChange = await run({ mode: 'noop', status: 'blocked' })
  assert.deepEqual([blockedNoChange.status, blockedNoChange.change], ['failed', undefined])
  const captureRequest = await makeRequest(repo)
  const captureFailed = await runAttempt({
    root,
    request: captureRequest,
    turn: async () => {
      // Preparation succeeded, but the base is unavailable when capture starts.
      captureRequest.base.commit = 'f'.repeat(40)
      return { completed: true, failure: 'the Worker is blocked: needs a decision' }
    },
  })
  assert.equal(captureFailed.status, 'failed')
  assert.equal(captureFailed.change, undefined)
  assert.match(captureFailed.reason!, /^the Worker is blocked: needs a decision; could not capture the change:/)
  const lostRequest = await makeRequest(repo)
  const lost = await runAttempt({
    root,
    request: lostRequest,
    turn: async () => {
      lostRequest.base.commit = 'f'.repeat(40)
      return { failure: 'out of quota', unavailable: 'quota' }
    },
  })
  assert.deepEqual([lost.status, lost.unavailable, lost.change], ['failed', 'quota', undefined], 'a failed capture still lets another Worker take the step')
  assert.match(lost.reason!, /^out of quota; could not capture the change:/)
  const extra = await run({ mode: 'text', text: 'a text nobody asked for' })
  assert.deepEqual([extra.status, extra.change], ['failed', undefined], 'a change step cannot return text in place of criteria')
  assert.match(extra.reason!, /invalid structured final result/)
  const malformed = await run({ mode: 'edit', criteria: [{ id: 'finish-edit', status: 'met', evidence: 'README.md:1', 'usage limit': true }] })
  assert.equal(malformed.status, 'failed')
  assert.equal(malformed.unavailable, undefined)
  assert.match(malformed.reason!, /^invalid structured final result:.*usage limit/s)

  const wrapper = join(scratch(t), 'bad-schema.mjs')
  writeFileSync(wrapper, `#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
const args = process.argv.slice(2)
const at = args.indexOf('--json-schema') + 1
args[at] = JSON.stringify({ ...JSON.parse(args[at]), '$schema': 'https://json-schema.org/draft/2020-12/schema' })
const child = spawnSync(${JSON.stringify(fakeClaude)}, args, { stdio: 'inherit' })
process.exit(child.status ?? 1)
`, { mode: 0o755 })
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const refused = await claudeCodeWorkers({ command: wrapper, root }, { subprocess })[0]!.run(await makeRequest(repo))
  assert.equal(refused.status, 'failed')
  assert.match(refused.reason!, /exited with status 1: Error: --json-schema is not a valid JSON Schema: no schema with key or ref "https:\/\/json-schema.org\/draft\/2020-12\/schema"/)
  const absent = await claudeCodeWorkers({ command: '/nonexistent/claude', root }, { subprocess })[0]!.run(await makeRequest(repo))
  assert.deepEqual([absent.status, absent.change], ['failed', undefined])
  assert.match(absent.reason!, /exited with status 127: .*\/nonexistent\/claude: not found/)
  assert.deepEqual([readdirSync(root), worktrees(repo)], [[], 1], 'nothing is left of any of them')
})

test('an Attempt goes on from the files cut-off ones left and is one commit on the base with every part, or starts from the base when they are gone', BOUND, async (t) => {
  const { repo, root, worker, instructions } = await setup(t)
  const base = (await makeRequest(repo)).base.commit
  const cutOff = async (attempt: string, kept: string | undefined, act: (worktree: string) => void) => {
    const result = await runAttempt({
      root,
      request: await makeRequest(repo, { attempt, ...(kept === undefined ? {} : { kept }) }),
      turn: async ({ worktree }) => (act(worktree), { failure: 'out of quota', unavailable: 'quota' }),
    })
    return result.change!.commit
  }
  const first = await cutOff('a-1', undefined, (worktree) => {
    rmSync(join(worktree, 'src', 'a.txt'))
    writeFileSync(join(worktree, 'first.txt'), 'first part\n')
  })
  let found: boolean[] = []
  const second = await cutOff('a-2', first, (worktree) => {
    found = ['src/a.txt', 'first.txt'].map((path) => existsSync(join(worktree, path)))
    writeFileSync(join(worktree, 'second.txt'), 'second part\n')
  })
  assert.deepEqual(found, [false, true], 'the deletion and the new file are in the worktree')
  const plan = instructions({ mode: 'edit' })
  const finish = async (kept?: string) => {
    const result = await worker.run(await makeRequest(repo, { attempt: 'a-3', instructions: plan, ...(kept === undefined ? {} : { kept }) }))
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(git(repo, 'rev-list', '--parents', '-1', result.change!.commit).trim(), `${result.change!.commit} ${base}`)
    return { prompt: result.prompt!, files: git(repo, 'ls-tree', '-r', '--name-only', result.change!.commit).trim().split('\n') }
  }
  const continued = await finish(second)
  assert.deepEqual(continued.files, ['README.md', 'first.txt', 'new.txt', 'second.txt'])
  for (const part of [/earlier Worker.*stopped midway/, /half written or wrong/, new RegExp(`git diff ${base}`), /responsible for the whole result and every acceptance criterion/]) assert.match(continued.prompt, part)

  const plain = await finish()
  assert.doesNotMatch(plain.prompt, /earlier Worker/)
  // The commit is not in the repository, or its files are not.
  const damaged = git(repo, 'commit-tree', `${second}^{tree}`, '-p', base, '-m', 'damaged').trim()
  const blob = git(repo, 'rev-parse', `${second}:second.txt`).trim()
  rmSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)))
  for (const gone of ['f'.repeat(40), damaged]) assert.deepEqual(await finish(gone), plain, 'neither the result nor the prompt knows of earlier files')
  assert.deepEqual([worktrees(repo), readdirSync(root)], [1, []])
})

test('aborting the request while the CLI runs is cancelled promptly, kills its whole process group, keeps what it wrote and cleans up', BOUND, async (t) => {
  const { repo, root, worker, instructions } = await setup(t)
  const pids = join(scratch(t), 'pids.json')
  const controller = new AbortController()
  const running = worker.run(await makeRequest(repo, { instructions: instructions({ mode: 'hang', pids }), signal: controller.signal }))
  while (!existsSync(pids)) await delay(20, undefined, { signal: t.signal })
  assert.deepEqual([runs(root), runs(pids)], [true, true], 'the CLI, with its settings file, and the process it started')
  const aborted = Date.now()
  controller.abort()
  const result = await running
  assert.deepEqual([result.status, result.reason], ['cancelled', 'cancelled; the Worker was stopped'])
  assert.equal(git(repo, 'show', `${result.change?.commit}:half.txt`), 'interrupted edit\n')
  assert.ok(Date.now() - aborted < 15_000, 'stops within the grace period')
  assert.deepEqual([runs(root), runs(pids)], [false, false])
  assert.deepEqual([readdirSync(root), worktrees(repo)], [[], 1])
})

test('a cancelled Attempt is captured only once no process of it is left, and a capture that takes too long is given up', BOUND, async (t) => {
  const repo = makeRepo(t)
  const root = scratch(t)
  /** A turn that ends on the abort and leaves a process of the Attempt, which still writes when it is told to end. */
  const cancel = async (attempt: string) => {
    const controller = new AbortController()
    const request = await makeRequest(repo, { attempt, signal: controller.signal })
    return runAttempt({ root, request, turn: async ({ worktree, dir }) => {
      const ready = join(dir, 'ready')
      const child = startProcess('sh', ['-c', `trap 'trap "" TERM; sleep 0.3; echo last > last.txt; exit' TERM; : > "$1"; while :; do sleep 0.05; done`, 'sh', ready], { cwd: worktree, env: { ...process.env, SYSTEM_ATTEMPT: attempt }, stdio: 'ignore' })
      t.after(() => child.kill('SIGKILL'))
      while (!existsSync(ready)) await delay(20, undefined, { signal: t.signal })
      controller.abort()
      return {}
    } })
  }
  const kept = await cancel('w-1.implement.1')
  assert.ok(kept.change, `a change is kept: ${kept.reason}`)
  assert.equal(git(repo, 'show', `${kept.change.commit}:last.txt`), 'last\n')

  // Git asks this filter for the content of every file it captures.
  git(repo, 'config', 'filter.slow.clean', 'sleep 20; cat')
  writeFileSync(join(repo, '.git', 'info', 'attributes'), '*.txt filter=slow\n')
  const slow = await cancel('w-1.implement.2')
  assert.deepEqual([slow.status, slow.change, slow.reason], ['cancelled', undefined, 'cancelled; the Worker was stopped; nothing was kept: it took longer than 3 s'])
  assert.deepEqual([readdirSync(root), worktrees(repo)], [[], 1])
})

test('settling an Attempt of a killed Host keeps its change and removes what it left, and nothing it finds keeps the Attempt', BOUND, async (t) => {
  const { repo, root, worker } = await setup(t)
  const settle = async (attempt: string, damage: (left: { dir: string; worktree: string }) => void = () => {}, over: { produces?: 'text' } = {}) => {
    const request = await makeRequest(repo, { attempt, ...over })
    damage(await abandoned(root, request, { 'half.txt': 'interrupted edit\n' }))
    const left = await worker.settle!(attempt, request)
    assert.ok(typeof left === 'object', `what ${attempt} left is told`)
    return { request, ...left }
  }
  const clean = (what: string) => assert.deepEqual([readdirSync(root), worktrees(repo)], [[], 1], what)

  const lost = await settle('w.implement.1')
  assert.equal(git(repo, 'show', `${lost.change?.commit}:half.txt`), 'interrupted edit\n')
  assert.deepEqual([lost.change!.parent, lost.reason], [lost.request.base.commit, undefined])
  clean('the worktree, its registration and the directory are gone')
  assert.deepEqual(await worker.settle!(lost.request.attempt, lost.request), { change: lost.change }, 'a Host that stopped before it recorded the answer gets it again')
  assert.equal(git(repo, 'branch', '--format=%(refname)').trim(), 'refs/heads/main')

  const text = await settle('w.review.1', undefined, { produces: 'text' })
  assert.deepEqual([text.change, text.reason], [undefined, undefined], 'a text step keeps nothing')
  clean('a text step leaves nothing')

  const missing = await settle('w.implement.2', ({ dir }) => rmSync(dir, { recursive: true }))
  assert.deepEqual([missing.change, missing.reason], [undefined, 'nothing was kept: its directory was gone'])
  clean('the registration of a missing worktree is removed')

  const broken = await settle('w.implement.3', ({ dir, worktree }) => {
    rmSync(join(worktree, '.git'))
    git(dir, 'init', '-q')
  })
  assert.equal(broken.change, undefined)
  assert.match(broken.reason!, /^nothing was kept: .*work is not a git repository of its own$/, 'the repository around it is not captured')
  clean('a worktree that cannot be captured is removed')

  // The files are checked out one by one: a tree of half of them would read as a change that deletes the others.
  const half = await makeRequest(repo, { attempt: 'w.implement.4' })
  await addWorktree(repo, join(root, half.attempt, 'work'), half.base.commit)
  rmSync(join(root, half.attempt, 'work', 'README.md'))
  assert.deepEqual(await worker.settle!(half.attempt, half), { reason: 'nothing was kept: its Worker had not started, or its files were being removed' })
  clean('a worktree still being made is removed')

  // The limit is 30 seconds; here it comes after one.
  const { setTimeout: set } = globalThis
  const limits = t.mock.method(globalThis, 'setTimeout', ((act: () => void, ms?: number, ...rest: unknown[]) => set(act, ms === 30_000 ? 1_000 : ms, ...rest)) as typeof setTimeout)
  git(repo, 'config', 'filter.slow.clean', 'sleep 20; cat')
  writeFileSync(join(repo, '.git', 'info', 'attributes'), 'half.txt filter=slow\n')
  const slow = await settle('w.implement.5')
  assert.deepEqual([slow.change, slow.reason], [undefined, 'nothing was kept: it took longer than 30 s'])
  limits.mock.restore()
  clean('a worktree whose capture took too long is removed')

  // Another repository under the name of the Attempt is not the Attempt's.
  const foreign = join(root, 'w.implement.6', 'work')
  mkdirSync(foreign, { recursive: true })
  git(foreign, 'init', '-q')
  writeFileSync(join(foreign, 'precious.txt'), 'not ours\n')
  const other = await worker.settle!('w.implement.6', await makeRequest(repo, { attempt: 'w.implement.6' }))
  assert.deepEqual(other, { reason: `nothing was kept: ${foreign} is not a worktree of ${repo}` })
  assert.ok(existsSync(join(foreign, 'precious.txt')), 'and is left alone')
})

test('the time limit fails the Attempt with a reason that says it timed out, and kills the CLI', BOUND, async (t) => {
  const { repo, root, worker, instructions } = await setup(t, { timeoutMinutes: 0.03 })
  const pids = join(scratch(t), 'pids.json')
  // The time limit comes once the CLI hangs, however long it took to start, and only if it is still set then.
  const { setTimeout: set, clearTimeout: clear } = globalThis
  let limit: { act: () => void, timer: NodeJS.Timeout } | undefined
  t.mock.method(globalThis, 'setTimeout', ((act: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms !== 1_800) return set(act, ms, ...rest)
    limit = { act, timer: set(() => {}, 0) }
    return limit.timer
  }) as typeof setTimeout)
  t.mock.method(globalThis, 'clearTimeout', ((timer?: NodeJS.Timeout) => {
    if (timer && timer === limit?.timer) limit = undefined
    clear(timer)
  }) as typeof clearTimeout)
  const controller = new AbortController()
  t.after(() => controller.abort())
  const running = worker.run(await makeRequest(repo, { instructions: instructions({ mode: 'hang', pids }), signal: controller.signal }))
  while (!existsSync(pids)) await delay(20, undefined, { signal: t.signal })
  assert.ok(limit, 'the time limit of the Attempt is still set while the CLI hangs')
  limit.act()
  const result = await running
  assert.equal(result.status, 'failed')
  assert.match(result.reason!, /^attempt timed out after 1\.8 s$/)
  assert.equal(git(repo, 'show', `${result.change!.commit}:half.txt`), 'interrupted edit\n')
  assert.deepEqual([runs(root), runs(pids)], [false, false])
  assert.deepEqual(readdirSync(root), [])
})

test('what outlives a command of an Attempt has the whole grace of its group to end before it is terminated', BOUND, async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  let terminated = false
  /**
   * The subprocess service, with a group that takes all of its grace to empty after the command ended. The installed one
   * reports a command ended only when its output is closed, so a real command does not show how long `spawn` waits.
   */
  const slow = {
    spawn: (spec: Parameters<typeof subprocess.spawn>[0]) => ({
      ...subprocess.spawn(spec),
      waitForExit: (signal?: AbortSignal) => new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(true), spec.graceMs)
        signal?.addEventListener('abort', () => (clearTimeout(timer), resolve(false)))
      }),
      terminate: () => void (terminated = true),
    }),
  } as unknown as typeof subprocess
  await spawn(slow, { argv: ['true'], cwd: scratch(t), env: { PATH: process.env.PATH! }, stdin: '', signal: new AbortController().signal }).done
  assert.equal(terminated, false)
})

test('a mistake in the config of the row is refused with the name of the field', BOUND, async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const make = (config: unknown) => () => claudeCodeWorkers(config as ClaudeCodeConfig, { subprocess, credentials: { resolve: async () => undefined } })
  assert.throws(make({ timeoutMinutes: 0 }), /timeoutMinutes/)
  assert.throws(make({ denyRead: ['relative/path'] }), /absolute path[^]*denyRead/)
  assert.throws(make({ allowWrite: 'nope' }), /allowWrite/)
  assert.throws(make({ allowLocalSockets: 'yes' }), /boolean[^]*allowLocalSockets/)
  assert.throws(make({ allowNestedNamespaces: 1 }), /boolean[^]*allowNestedNamespaces/)
  assert.throws(make({ commandHome: 'relative' }), /absolute path[^]*commandHome/)
  assert.throws(make({ command: '' }), /command/)
  assert.throws(make({ root: 'relative' }), /absolute path[^]*root/)
  assert.throws(make({ colour: 'red' }), /colour/)
  assert.throws(make('text'), /config/)
  const account = { ref: 'claude-code/1', tokenRef: 'TOKEN' }
  const deps = { subprocess, credentials: { resolve: async () => undefined } }
  const configDir = scratch(t)
  assert.equal(claudeCodeWorkers({ maxConcurrentAttempts: 3 }, deps)[0]!.concurrency, 1, 'the operator login stays at one')
  assert.equal(claudeCodeWorkers({ accounts: [{ ...account, configDir }] }, deps)[0]!.concurrency, 1)
  const configured = claudeCodeWorkers({ maxConcurrentAttempts: 3, accounts: [{ ...account, configDir, maxConcurrentAttempts: 2 }, { ...account, ref: 'claude-code/2', configDir }] }, deps)
  assert.deepEqual(configured.map(worker => worker.concurrency), [2, 3])
  for (const maxConcurrentAttempts of [0, 1.5]) {
    assert.throws(make({ maxConcurrentAttempts }), /maxConcurrentAttempts/)
    assert.throws(make({ accounts: [{ ...account, configDir, maxConcurrentAttempts }] }), /maxConcurrentAttempts/)
  }
  assert.throws(make({ accounts: [{ ...account, ref: 'codex/1' }] }), /claude-code\/<number>/)
  assert.throws(make({ accounts: [account, account] }), /lists the Account claude-code\/1 twice/)
})

test('a text step runs in an empty directory, reads its inputs, returns its text and cleans up', BOUND, async (t) => {
  const { root, worker, instructions, seen } = await setup(t, { sandbox: true })
  const run = (plan: Record<string, unknown>) => worker.run({
    work: 'prose', attempt: 'prose.synthesis.1', step: 'synthesis', produces: 'text',
    stepInstructions: 'Combine the proposals.', memory: 'Prefer small experiments.',
    instructions: instructions(plan, 'Choose a course.'),
    inputs: [{ step: 'idea-a', text: 'First proposal.' }, { step: 'idea-b', text: 'Second proposal.' }],
    signal: new AbortController().signal,
  })
  const result = await run({ mode: 'text', text: '# A course\nTry it.', reason: 'a recommendation' })
  assert.deepEqual([result.status, result.text, result.summary, result.change], ['succeeded', '# A course\nTry it.', 'a recommendation', undefined], result.reason)
  const observed = seen()
  assert.deepEqual([observed.entries, observed.git], [[], false])
  assert.equal(observed.cwd, join(root, 'prose.synthesis.1', 'work'))
  const parts = ['Step: synthesis', 'Combine the proposals.', 'Prefer small experiments.', 'Choose a course.', 'Text of step idea-a:\nFirst proposal.', 'Text of step idea-b:\nSecond proposal.']
  let previous = -1
  for (const part of parts) {
    const at = observed.prompt.indexOf(part)
    assert.ok(at > previous, part)
    previous = at
  }
  assert.doesNotMatch(observed.prompt, /Check|worktree|commit/i)
  assert.match(observed.prompt, /Markdown/)
  assert.match(observed.prompt, /nothing you write to disk is kept/)
  assert.equal(result.prompt, observed.prompt)
  const schema = JSON.parse(observed.argv[observed.argv.indexOf('--json-schema') + 1]!)
  assert.deepEqual(schema.required, ['status', 'reason', 'text'])
  assert.equal(schema.additionalProperties, false)
  assert.equal(Object.hasOwn(schema, '$schema'), false)
  assert.deepEqual(observed.settings.sandbox.filesystem.denyWrite, [])
  assert.equal(observed.settings.sandbox.enabled, true)
  assert.deepEqual(readdirSync(root), [])

  const missing = await run({ mode: 'noop' })
  assert.equal(missing.status, 'failed')
  assert.match(missing.reason!, /invalid structured final result/)
  // The reason is the Worker's own: a limit it quotes says nothing about the login.
  const blocked = await run({ mode: 'text', status: 'blocked', reason: 'where to show "Credit balance is too low"?', text: 'An open question.' })
  assert.deepEqual([blocked.status, blocked.reason, blocked.unavailable], ['failed', 'the Worker is blocked: where to show "Credit balance is too low"?', undefined])
  assert.deepEqual(readdirSync(root), [])
})

test('a text step that names a repository runs in a checkout of its commit, is given the evidence, and throws away what it writes', BOUND, async (t) => {
  const { repo, root, worker, instructions, seen } = await setup(t, { sandbox: true })
  const branches = git(repo, 'branch', '--list')
  const request = await makeRequest(repo, { step: 'review', attempt: 'w-2.review.1', produces: 'text', evidence: 'Head you read: the-head\nPull request: #7', instructions: instructions({ mode: 'text', text: 'A review.' }, 'Review it.') })
  delete (request as { check?: unknown }).check
  const result = await worker.run(request)
  assert.deepEqual([result.status, result.text, result.change], ['succeeded', 'A review.', undefined], result.reason)
  const observed = seen()
  assert.ok(observed.entries.includes('README.md'), 'a file of the head is there to read')
  assert.equal(observed.git, true)
  assert.equal(observed.cwd, join(root, 'w-2.review.1', 'work'))
  assert.match(observed.prompt, new RegExp(`git checkout of commit ${request.base.commit}; what you change there is thrown away`))
  assert.match(observed.prompt, /Do not read or change anything outside the working directory\.\nA command you run may write to the system's temporary directory: leave `TMPDIR` as it is\./)
  assert.match(observed.prompt, /Evidence:\nHead you read: the-head\nPull request: #7/)
  assert.ok(observed.settings.sandbox.filesystem.denyWrite.length > 0, "the repository's git directory is guarded as for a change")
  assert.deepEqual([worktrees(repo), git(repo, 'status', '--short', '--untracked-files=all'), git(repo, 'branch', '--list'), existsSync(join(repo, 'discard.txt')), readdirSync(root)], [1, '', branches, false, []])
  assert.equal(git(repo, 'rev-parse', 'HEAD').trim(), request.base.commit)
})
