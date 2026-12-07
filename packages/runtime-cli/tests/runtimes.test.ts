import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { baseEnv } from '../src/runtimes.ts'
import { ADAPTERS, adapterFor } from '../src/adapters/index.ts'
import { FINAL_RESULT_SCHEMA } from '../src/adapters/final-result.ts'

const claude = adapterFor('claude-code')!
const codex = adapterFor('codex')!
const parseClaude = (out: string) => claude.parse(out, { structured: false })
const parseCodex = (out: string) => codex.parse(out)
const claudeInvocation = (command: string, ws: never, prompt: string, token: string, model?: string, codeWrite = false) =>
  claude.invocation({ command, ws, prompt, model, codeWrite, env: { CLAUDE_CODE_OAUTH_TOKEN: token } })
const codexInvocation = (command: string, ws: never, prompt: string, home: string, model?: string) =>
  codex.invocation({ command, ws, prompt, model, codeWrite: false, env: { CODEX_HOME: home } })

const line = (value: unknown) => JSON.stringify(value)

test('Codex usage is summed over completed turns, cache read apart and no cache write', () => {
  const out = [
    line({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 } }),
    line({ type: 'turn.completed', usage: { input_tokens: 5, cached_input_tokens: 0, output_tokens: 1 } }),
  ].join('\n')
  assert.deepEqual(parseCodex(out).usage, {
    inputTokens: 15,
    cacheReadTokens: 4,
    outputTokens: 3,
    source: 'codex turn.completed usage over 2 turn(s) (input_tokens includes cached_input_tokens)',
  })
})

test('Codex usage without cached_input_tokens in every turn has no cache split', () => {
  const out = [
    line({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 } }),
    line({ type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 1 } }),
  ].join('\n')
  assert.deepEqual(parseCodex(out).usage, {
    inputTokens: 15,
    outputTokens: 3,
    source: 'codex turn.completed usage over 2 turn(s) (input_tokens includes cached_input_tokens)',
  })
})

test('a Codex turn without token counts makes usage unknown, never zero', () => {
  const out = [
    line({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } }),
    line({ type: 'turn.completed', usage: { input_tokens: 5 } }),
  ].join('\n')
  assert.equal(parseCodex(out).usage, undefined)
  assert.equal(parseCodex(line({ type: 'turn.completed' })).usage, undefined)
})

const SOURCE = (n: number) =>
  `claude-code usage (excludes subagents) over ${n} result(s) (input_tokens is fresh; total adds cache_creation and cache_read); cost is a client-side API-equivalent estimate`
const MODEL_SOURCE = (n: number) =>
  `claude-code modelUsage (includes subagents) over ${n} result(s) (inputTokens is fresh; total adds cache_creation and cache_read); cost is a client-side API-equivalent estimate`
const tokens = (inputTokens: number, cacheReadInputTokens: number, cacheCreationInputTokens: number, outputTokens: number, costUSD?: number) => ({
  inputTokens,
  cacheReadInputTokens,
  cacheCreationInputTokens,
  outputTokens,
  ...(costUSD === undefined ? {} : { costUSD }),
})
const result = (usage: Record<string, number> | undefined, extra: Record<string, unknown> = {}) =>
  line({ type: 'result', is_error: false, result: 'ok', usage, ...extra })

test('Claude Code usage without both token counts is unknown', () => {
  assert.equal(parseClaude(result({ input_tokens: 3 })).usage, undefined)
  assert.deepEqual(parseClaude(result({ input_tokens: 3, output_tokens: 4 })).usage, { inputTokens: 3, outputTokens: 4, source: SOURCE(1) })
  assert.deepEqual(parseClaude(result({ input_tokens: 3, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 4 })).usage, {
    inputTokens: 33,
    cacheReadTokens: 20,
    cacheWriteTokens: 10,
    outputTokens: 4,
    source: SOURCE(1),
  })
})

test('Claude Code usage is summed over every result, such as the turn a background command starts', () => {
  const out = [
    line({ type: 'system', subtype: 'init' }),
    result({ input_tokens: 3, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 5 }),
    result({ input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 4, output_tokens: 6 }),
  ].join('\n')
  assert.deepEqual(parseClaude(out).usage, { inputTokens: 40, cacheReadTokens: 24, cacheWriteTokens: 12, outputTokens: 11, source: SOURCE(2) })
})

test("Claude Code tokens come from modelUsage, so a subagent's model is counted though result.usage excludes it", () => {
  const out = [
    result(
      { input_tokens: 3, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 5 },
      { modelUsage: { main: tokens(3, 20, 10, 5, 0.5), subagent: tokens(100, 200, 50, 40, 0.25) } },
    ),
    result(
      { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 4, output_tokens: 6 },
      { modelUsage: { main: tokens(1, 4, 2, 6, 0.125) } },
    ),
  ].join('\n')
  assert.deepEqual(parseClaude(out).usage, {
    inputTokens: 33 + 350 + 7,
    cacheReadTokens: 224,
    cacheWriteTokens: 62,
    outputTokens: 51,
    costUsd: 0.875,
    source: MODEL_SOURCE(2),
  })
})

test('Claude Code modelUsage without costUSD in every model leaves cost absent; usage is the fallback only when modelUsage is absent', () => {
  const usage = { input_tokens: 1, output_tokens: 1 }
  const noCost = parseClaude(result(usage, { modelUsage: { main: tokens(7, 0, 0, 2), other: tokens(1, 0, 0, 1, 0.5) } })).usage
  assert.deepEqual(noCost, { inputTokens: 8, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 3, source: MODEL_SOURCE(1) })
  assert.deepEqual(parseClaude(result(usage, { modelUsage: {} })).usage, { inputTokens: 1, outputTokens: 1, source: SOURCE(1) })
  assert.deepEqual(parseClaude([result(usage, { modelUsage: { main: tokens(7, 0, 0, 2, 1) } }), result(usage)].join('\n')).usage, {
    inputTokens: 2,
    outputTokens: 2,
    source: SOURCE(2),
  })
})

test("Claude Code cost is the sum of every result's total_cost_usd, and absent unless every result reports it", () => {
  const usage = { input_tokens: 1, output_tokens: 1 }
  assert.equal(parseClaude([result(usage, { total_cost_usd: 0.5 }), result(usage, { total_cost_usd: 0.25 })].join('\n')).usage?.costUsd, 0.75)
  assert.equal(parseClaude([result(usage, { total_cost_usd: 0.5 }), result(usage)].join('\n')).usage?.costUsd, undefined)
  assert.equal(parseClaude(result(usage)).usage && 'costUsd' in parseClaude(result(usage)).usage!, false)
})

test('the last Claude Code result decides success and the message; served models are the union', () => {
  const usage = { input_tokens: 1, output_tokens: 1 }
  const failedLast = parseClaude(
    [result(usage, { result: 'first', modelUsage: { b: {} } }), result(usage, { is_error: true, result: 'second', modelUsage: { a: {} } })].join('\n'),
  )
  assert.equal(failedLast.ok, false)
  assert.equal(failedLast.message, 'second')
  assert.deepEqual(failedLast.servedModels, ['a', 'b'])
  const okLast = parseClaude([result(usage, { is_error: true, result: 'first' }), result(usage, { result: 'second' })].join('\n'))
  assert.equal(okLast.ok, true)
  assert.equal(okLast.message, 'second')
})

test('lines that are not JSON or not results are ignored', () => {
  const out = [
    'warning: not json',
    line({ type: 'assistant', usage: { input_tokens: 99, output_tokens: 99 } }),
    result({ input_tokens: 3, output_tokens: 4 }),
    '{"truncated',
  ].join('\n')
  const parsed = parseClaude(out)
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.usage, { inputTokens: 3, outputTokens: 4, source: SOURCE(1) })
})

test('a stream with no result is unreadable output', () => {
  const parsed = parseClaude([line({ type: 'system' }), 'garbage'].join('\n'))
  assert.equal(parsed.ok, false)
  assert.match(parsed.message, /^unreadable Claude Code output: /)
  assert.equal(parsed.usage, undefined)
})

test('Claude Code progress is read as the stream grows: turns are messages, tokens are fresh input, cache writes and output, input tokens include cache reads', () => {
  const read = claude.progress()
  const assistant = (id: string, tool: string | undefined, output: number) =>
    line({
      type: 'assistant',
      message: {
        id,
        content: [{ type: 'text', text: 'x' }, ...(tool ? [{ type: 'tool_use', name: tool }] : [])],
        usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: output },
      },
    })
  let stdout = `${line({ type: 'system', subtype: 'init' })}\n${assistant('m1', 'Bash', 3)}\n`
  assert.deepEqual(read(stdout), { turns: 1, lastTool: 'Bash', tokens: 18, inputTokens: 115 })
  // A message streamed as several events is one turn, counted once; a half-written line waits for its end.
  const half = assistant('m2', 'Read', 4)
  stdout += `${assistant('m1', 'Bash', 3)}\n${half.slice(0, 20)}`
  assert.deepEqual(read(stdout), { turns: 1, lastTool: 'Bash', tokens: 18, inputTokens: 115 })
  stdout += `${half.slice(20)}\n${assistant('m3', undefined, 1)}\nnot json\n`
  assert.deepEqual(read(stdout), { turns: 3, lastTool: 'Read', tokens: 18 + 19 + 16, inputTokens: 3 * 115 })
})

test('Codex progress counts completed turns and their tokens', () => {
  const read = codex.progress()
  assert.deepEqual(
    read(
      `${line({ type: 'item.completed', item: { type: 'command_execution' } })}\n${line({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 } })}\n`,
    ),
    { turns: 1, lastTool: 'command_execution', tokens: 8, inputTokens: 10 },
  )
})

const structuredStream = (structured_output: unknown) =>
  result({ input_tokens: 3, output_tokens: 4 }, { result: 'prose', ...(structured_output === undefined ? {} : { structured_output }) })

test('Claude Code reads the structured final result of the last result event: done, blocked, missing and invalid', () => {
  const done = claude.parse(structuredStream({ status: 'done', reason: 'all good' }))
  assert.deepEqual([done.ok, done.message, done.finalResult], [true, 'all good', { status: 'done', reason: 'all good' }])
  assert.deepEqual(done.usage, { inputTokens: 3, outputTokens: 4, source: SOURCE(1) })
  const blocked = claude.parse(structuredStream({ status: 'blocked', reason: 'no context artifact' }))
  assert.deepEqual([blocked.ok, blocked.message, blocked.finalResult], [false, 'no context artifact', { status: 'blocked', reason: 'no context artifact' }])
  const missing = claude.parse(structuredStream(undefined))
  assert.equal(missing.ok, false)
  assert.match(missing.message, /structured final result/)
  const invalid = claude.parse(structuredStream({ status: 'maybe' }))
  assert.equal(invalid.ok, false)
  assert.match(invalid.message, /invalid structured final result/)
  const last = claude.parse([structuredStream({ status: 'done', reason: 'first' }), structuredStream({ status: 'blocked', reason: 'second' })].join('\n'))
  assert.deepEqual([last.ok, last.message], [false, 'second'])
  // A later turn that only answers a background notification in prose does not erase the structured result.
  const later = claude.parse([structuredStream({ status: 'done', reason: 'first' }), structuredStream(undefined)].join('\n'))
  assert.deepEqual([later.ok, later.message, later.finalResult], [true, 'first', { status: 'done', reason: 'first' }])
  assert.deepEqual(later.usage?.outputTokens, 8)
})

test('Claude Code passes the final-result schema as --json-schema', () => {
  const { argv } = claudeInvocation('claude', ws, 'do it', 'token')
  assert.equal(argv[argv.indexOf('--json-schema') + 1], FINAL_RESULT_SCHEMA)
})

const ws = { inputs: '/ws/in', outputs: '/ws/out', work: '/ws/work', root: '/ws', home: '/ws/home' } as never

test('the Claude Code Runtime asks for acceptEdits, allows Bash and the web tools, and denies git push and gh', () => {
  const { argv } = claudeInvocation('claude', ws, 'do it', 'token')
  const after = (flag: string) => {
    const rest = argv.slice(argv.indexOf(flag) + 1)
    const end = rest.findIndex((a) => a.startsWith('--'))
    return end < 0 ? rest : rest.slice(0, end)
  }
  assert.deepEqual(after('--permission-mode'), ['acceptEdits'])
  assert.deepEqual(after('--allowedTools'), ['Bash', 'WebSearch', 'WebFetch'])
  assert.deepEqual(after('--disallowedTools'), ['Bash(git push:*)', 'Bash(git stash:*)', 'Bash(gh:*)'])
  assert.equal(argv.includes('--dangerously-skip-permissions'), false)
  assert.deepEqual(claudeInvocation('claude', ws, 'do it', 'token', undefined, true).argv.slice(-1), ['Monitor'])
})

const sbWs = {
  root: '/fake/home/.dsh/attempt',
  home: '/fake/home/.dsh/attempt/home',
  inputs: '/fake/home/.dsh/attempt/in',
  outputs: '/fake/home/.dsh/attempt/out',
  work: '/fake/home/.dsh/attempt/work',
} as never
const sandboxed = (sandbox: unknown, codeWrite = false) =>
  claude.invocation({ command: 'claude', ws: sbWs, prompt: 'p', codeWrite, env: { CLAUDE_CODE_OAUTH_TOKEN: 't' }, sandbox: sandbox as never })

test('the recorded scope is what the Claude Code argv used, and says whether the layer was on', () => {
  const values = (argv: string[], flag: string) =>
    argv.slice(argv.indexOf(flag) + 1).filter((v, i, rest) => !rest.slice(0, i).some((x) => x.startsWith('--')) && !v.startsWith('--'))
  for (const codeWrite of [false, true]) {
    const { argv, scope } = sandboxed(undefined, codeWrite)
    assert.deepEqual(scope, {
      permissionMode: argv[argv.indexOf('--permission-mode') + 1],
      allowedTools: values(argv, '--allowedTools'),
      disallowedTools: values(argv, '--disallowedTools'),
      sandbox: false,
    })
  }
  assert.ok(sandboxed(undefined, true).scope.disallowedTools!.includes('Monitor'))
  const on = sandboxed(true)
  assert.equal(on.scope.sandbox, true)
  assert.deepEqual(on.argv, sandboxed(undefined).argv, 'the layer wraps the process: it changes no flag of the Runtime')
  assert.equal(JSON.stringify(on.scope).includes('CLAUDE_CODE_OAUTH_TOKEN'), false)
})

test('the recorded scope is the Codex -s mode of its argv', () => {
  const { argv, scope } = codexInvocation('codex', sbWs, 'p', '/h')
  assert.deepEqual(scope, { sandbox: argv[argv.indexOf('-s') + 1] })
  assert.equal(scope.sandbox, 'workspace-write')
})

test('the Codex Runtime runs in the workspace-write sandbox, never a wider one, and passes --output-schema and -o', () => {
  const { argv } = codexInvocation('codex', sbWs, 'do it', '/codex-home')
  assert.equal(argv[argv.indexOf('-s') + 1], 'workspace-write')
  assert.equal(
    argv.some((a) => /danger|bypass|read-only/.test(a)),
    false,
  )
  assert.equal(argv[argv.indexOf('--output-schema') + 1], join('/fake/home/.dsh/attempt', 'final-result.schema.json'))
  assert.equal(argv[argv.indexOf('-o') + 1], join('/fake/home/.dsh/attempt', 'final-result.json'))
})

test("inside System's Sandbox Codex's own sandbox is off: its shell would need a second bubblewrap nested in ours (codexsbx-1)", () => {
  const inside = adapterFor('codex')!.invocation({ command: 'codex', ws: sbWs, prompt: 'p', codeWrite: true, env: {}, sandbox: true })
  assert.equal(inside.argv[inside.argv.indexOf('-s') + 1], 'danger-full-access')
  assert.deepEqual(inside.scope, { sandbox: 'danger-full-access' })
  const outside = adapterFor('codex')!.invocation({ command: 'codex', ws: sbWs, prompt: 'p', codeWrite: true, env: {} })
  assert.equal(outside.argv[outside.argv.indexOf('-s') + 1], 'workspace-write')
})

test('Codex parse reads structured done and blocked outcomes from fixtures and fails on missing result', () => {
  const codexFixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', 'codex', name), 'utf8')
  const done = parseCodex(codexFixture('stream-done.jsonl'))
  assert.equal(done.ok, true)
  assert.equal(done.message, 'implemented the change')
  assert.deepEqual(done.finalResult, { status: 'done', reason: 'implemented the change' })
  assert.equal(done.usage?.inputTokens, 1500)

  const blocked = parseCodex(codexFixture('stream-blocked.jsonl'))
  assert.equal(blocked.ok, false)
  assert.equal(blocked.message, 'missing required context artifact')
  assert.deepEqual(blocked.finalResult, { status: 'blocked', reason: 'missing required context artifact' })

  const missing = parseCodex(
    [
      line({ type: 'item.completed', item: { type: 'agent_message', text: 'plain text' } }),
      line({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } }),
    ].join('\n'),
  )
  assert.equal(missing.ok, false)
  assert.match(missing.message, /structured final result/i)
})

test('the registry is keyed by Runtime name: both CLI Runtimes have an adapter, `web` has none', () => {
  assert.equal(claude.runtime, 'claude-code')
  assert.equal(codex.runtime, 'codex')
  assert.equal(adapterFor('web'), undefined)
})

test('the credential of each adapter reaches the CLI only through its env', () => {
  assert.equal(claudeInvocation('claude', ws, 'p', 'tok').env.CLAUDE_CODE_OAUTH_TOKEN, 'tok')
  assert.equal(codexInvocation('codex', ws, 'p', '/h').env.CODEX_HOME, '/h')
})

test("an attempt's git over ssh is refused by GIT_SSH_COMMAND, without a network", () => {
  const dir = mkdtempSync(join(tmpdir(), 'system-ssh-'))
  try {
    const env = baseEnv({ root: dir, home: dir, work: dir } as never)
    const git = (...args: string[]) => spawnSync('git', ['-C', dir, ...args], { env, encoding: 'utf8' })
    execFileSync('git', ['init', '--quiet', dir], { env })
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'x'], { env })
    git('remote', 'add', 'origin', 'ssh://git@example.invalid/x.git')
    for (const args of [
      ['push', '--dry-run', 'origin', 'HEAD:refs/heads/x'],
      ['fetch', 'origin'],
    ]) {
      const got = git(...args)
      assert.notEqual(got.status, 0, args.join(' '))
      assert.match(got.stderr, /System gives a Worker no push access\./, args.join(' '))
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a Worker's environment never holds the Host's credentials, whatever the Host's environment holds", () => {
  const forbidden = [
    'SSH_AUTH_SOCK',
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY',
    'GEMINI_API_KEY',
    'MY_SECRET',
    'CLIENT_SECRET_X',
    'AWS_ACCESS_KEY_ID',
    'AWS_PROFILE',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'DBUS_SESSION_BUS_ADDRESS',
  ]
  // An Account's own model credential is the only allowed exception, and it comes from the Account's env, not the Host's.
  const accountOwn = new Set(['CLAUDE_CODE_OAUTH_TOKEN'])
  const saved = new Map([...forbidden, 'CLAUDE_CODE_OAUTH_TOKEN'].map((k) => [k, process.env[k]]))
  const bad = /^(SSH_AUTH_SOCK|GH_TOKEN|GITHUB_TOKEN|GOOGLE_APPLICATION_CREDENTIALS|DBUS_SESSION_BUS_ADDRESS|AWS_.*|.*_API_KEY|.*_SECRET.*)$/
  try {
    for (const k of forbidden) process.env[k] = 'host-value'
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'host-token'
    // Every registered adapter, so a new one is checked without an edit here; each gets the env its Account would give it.
    const accountEnv: Record<string, Record<string, string>> = { 'claude-code': { CLAUDE_CODE_OAUTH_TOKEN: 'acct' }, codex: { CODEX_HOME: '/h' } }
    const envs: Record<string, Record<string, string>> = { baseEnv: baseEnv(ws as never) }
    for (const [name, adapter] of Object.entries(ADAPTERS)) {
      envs[name] = adapter.invocation({ command: name, ws: ws as never, prompt: 'p', codeWrite: false, env: accountEnv[name] ?? {} }).env
    }
    for (const [name, env] of Object.entries(envs)) {
      for (const k of Object.keys(env)) assert.ok(accountOwn.has(k) || !bad.test(k), `${name} holds ${k}`)
      for (const k of forbidden) assert.equal(env[k], undefined, `${name} holds ${k}`)
      assert.notEqual(env.CLAUDE_CODE_OAUTH_TOKEN, 'host-token', `${name} passes the Host's account token`)
    }
    assert.equal(envs['claude-code']!.CLAUDE_CODE_OAUTH_TOKEN, 'acct')
  } finally {
    for (const [k, v] of saved)
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
  }
})

test("a Worker's git commit under a HOME with no git config is by System", () => {
  const dir = mkdtempSync(join(tmpdir(), 'system-ident-'))
  try {
    const env = { ...baseEnv({ root: dir, home: dir, work: dir } as never), GIT_CONFIG_NOSYSTEM: '1' }
    const repo = join(dir, 'repo')
    execFileSync('git', ['init', '--quiet', repo], { env })
    execFileSync('git', ['-C', repo, 'commit', '--quiet', '--allow-empty', '-m', 'x'], { env })
    const author = execFileSync('git', ['-C', repo, 'log', '-1', '--format=%an <%ae>|%cn <%ce>'], { env, encoding: 'utf8' }).trim()
    assert.equal(author, 'System <system@localhost>|System <system@localhost>')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
