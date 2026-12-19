/** The Claude Code Worker against a fake CLI (fixtures/fake-claude.mjs) on real git and the real `ctx.subprocess`. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { claudeCodeWorker, type ClaudeCodeConfig } from '../src/claude-code.ts'
import { bootTree, fakeClaude, git, makeRepo, makeRequest, scratch } from './support/index.ts'

const BOUND = { timeout: 30_000 }

interface Seen {
  argv: string[]
  env: Record<string, string>
  prompt: string
  cwd: string
  settings: any
}

async function setup(t: TestContext, config: ClaudeCodeConfig = {}) {
  const repo = makeRepo(t)
  const root = scratch(t)
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const worker = claudeCodeWorker({ command: fakeClaude, root, ...config }, { subprocess })
  const out = join(scratch(t), 'seen.json')
  /** Instructions that make the fake CLI do `plan`, and write what it saw to `out`. */
  const instructions = (plan: Record<string, unknown> = {}, text = 'Change the README.') => `${text}\nFAKE ${JSON.stringify({ out, ...plan })}`
  const seen = (): Seen => JSON.parse(readFileSync(out, 'utf8'))
  return { repo, root, worker, instructions, seen, out }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const worktrees = (repo: string) => git(repo, 'worktree', 'list', '--porcelain').split('worktree ').length - 1

test("a successful Attempt returns one commit by System on the base with the CLI's edits, what it used, and leaves nothing behind", BOUND, async (t) => {
  const { repo, root, worker, instructions } = await setup(t)
  assert.deepEqual([worker.ref, worker.runtime, worker.capabilities], ['claude-code/1', 'claude-code', ['develop.implement']])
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
  const { repo, worker, instructions, seen } = await setup(t, { denyRead: [secret], allowWrite: [store], allowedDomains: ['registry.npmjs.org'], model: 'haiku' })
  // The Host home is the one this process booted with, read when the Attempt runs.
  process.env.DSH_HOME = home
  process.env.SYSTEM_TEST_CANARY = 'canary'
  process.env.ANTHROPIC_API_KEY = 'sk-should-not-leak'
  const request = await makeRequest(repo, { instructions: instructions({ mode: 'noop' }) })
  const result = await worker.run(request)
  const { argv, cwd, env, prompt, settings } = seen()
  const flag = (name: string) => argv[argv.indexOf(name) + 1]

  assert.equal(result.prompt, prompt, 'the prompt is what the CLI read on stdin')
  for (const part of ['Change the README.', cwd, request.base.commit, '`pnpm check`', 'Write the test first']) assert.ok(prompt.includes(part), part)

  const allowed = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'GIT_SSH_COMMAND', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_BACKGROUND_TASKS']
  assert.deepEqual(Object.keys(env).filter((key) => !allowed.includes(key)), [], 'nothing of the Host environment but the names a Worker keeps')
  assert.deepEqual([env.PATH, env.GIT_AUTHOR_NAME], [process.env.PATH, 'System'])
  assert.match(env.GIT_SSH_COMMAND!, /no push access/)

  assert.deepEqual({ ...settings.sandbox, filesystem: undefined, network: undefined }, { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, filesystem: undefined, network: undefined })
  assert.deepEqual(settings.sandbox.network.allowedDomains, ['registry.npmjs.org'])
  for (const path of [home, join(homedir(), '.dsh'), join(homedir(), '.system'), secret, join(homedir(), '.claude', '.credentials.json')]) {
    assert.ok(settings.sandbox.filesystem.denyRead.includes(path), `sandboxed commands are denied ${path}`)
    assert.ok(settings.permissions.deny.includes(`Read(/${path}/**)`), `the Read tool is denied ${path}`)
  }
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, [cwd, store])
  // The CLI lets a Worker write the repository's git directory so that a worktree can commit; refs, HEAD, config and hooks are taken back.
  assert.deepEqual(settings.sandbox.filesystem.denyWrite, ['refs', 'HEAD', 'config', 'hooks', 'info'].map((part) => join(repo, '.git', part)))
  for (const rule of ['Bash(git push *)', 'Bash(git stash *)', 'Bash(gh *)']) assert.ok(settings.permissions.deny.includes(rule), rule)
  assert.ok(flag('--settings')!.startsWith(cwd.replace(/\/work$/, '/')) && !flag('--settings')!.startsWith(`${cwd}/`), 'the settings file is in the Attempt directory, not in the worktree that is captured')
  // No user settings, hooks, plugins, MCP servers or skills of the operator, and no question asked.
  assert.deepEqual(['--setting-sources', '--mcp-config', '--permission-mode', '--model', '--output-format'].map(flag), ['project', '{"mcpServers":{}}', 'acceptEdits', 'haiku', 'stream-json'])
  for (const name of ['-p', '--verbose', '--strict-mcp-config', '--disable-slash-commands']) assert.ok(argv.includes(name), name)
  assert.match(flag('--disallowedTools')!, /AskUserQuestion/)
  assert.deepEqual(JSON.parse(flag('--json-schema')!).required, ['status', 'reason'])
})

test('how the CLI ends decides the Attempt: only a done result is captured, and every other end is failed with its reason', { timeout: 60_000 }, async (t) => {
  const { repo, root, worker, instructions } = await setup(t)
  const run = async (plan: Record<string, unknown>) => worker.run(await makeRequest(repo, { instructions: instructions(plan) }))
  const base = (await makeRequest(repo)).base.commit

  const unchanged = await run({ mode: 'noop' })
  assert.deepEqual([unchanged.status, unchanged.change?.commit], ['succeeded', base], 'an unchanged worktree is the base itself')
  const ends: [string, RegExp][] = [
    ['blocked', /^the Worker is blocked: the schema is missing$/],
    ['exit3', /exited with status 3: boom: the fake CLI crashed/],
    ['nostructured', /missing structured final result/],
    ['quota', /usage limit/],
  ]
  for (const [mode, reason] of ends) {
    const result = await run({ mode })
    assert.deepEqual([result.status, result.change], ['failed', undefined], mode)
    assert.match(result.reason!, reason, mode)
    assert.ok(result.log !== undefined && result.prompt !== undefined, `${mode}: what the CLI printed and was given is kept`)
  }
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const absent = await claudeCodeWorker({ command: '/nonexistent/claude', root }, { subprocess }).run(await makeRequest(repo))
  assert.deepEqual([absent.status, absent.change], ['failed', undefined])
  assert.match(absent.reason!, /could not (start|run) \/nonexistent\/claude/)
  assert.deepEqual([readdirSync(root), worktrees(repo)], [[], 1], 'nothing is left of any of them')
})

test('aborting the request while the CLI runs is cancelled promptly, kills its whole process group and cleans up', BOUND, async (t) => {
  const { repo, root, worker, instructions } = await setup(t)
  const pids = join(scratch(t), 'pids.json')
  const controller = new AbortController()
  const running = worker.run(await makeRequest(repo, { instructions: instructions({ mode: 'hang', pids }), signal: controller.signal }))
  for (let i = 0; i < 200 && !existsSync(pids); i++) await new Promise((r) => setTimeout(r, 50))
  const [cli, grandchild] = JSON.parse(readFileSync(pids, 'utf8')) as number[]
  const aborted = Date.now()
  controller.abort()
  const result = await running
  assert.deepEqual([result.status, result.change], ['cancelled', undefined])
  assert.ok(Date.now() - aborted < 15_000, 'stops within the grace period')
  for (let i = 0; i < 50 && (alive(cli!) || alive(grandchild!)); i++) await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual([alive(cli!), alive(grandchild!)], [false, false])
  assert.deepEqual([readdirSync(root), worktrees(repo)], [[], 1])
})

test('the time limit fails the Attempt with a reason that says it timed out, and kills the CLI', BOUND, async (t) => {
  const { repo, root, worker, instructions } = await setup(t, { timeoutMinutes: 0.03 })
  const pids = join(scratch(t), 'pids.json')
  const result = await worker.run(await makeRequest(repo, { instructions: instructions({ mode: 'hang', pids }) }))
  assert.deepEqual([result.status, result.change], ['failed', undefined])
  assert.match(result.reason!, /timed out/)
  const [cli] = JSON.parse(readFileSync(pids, 'utf8')) as number[]
  for (let i = 0; i < 50 && alive(cli!); i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(alive(cli!), false)
  assert.deepEqual(readdirSync(root), [])
})

test('a mistake in the config of the row is refused with the name of the field', BOUND, async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const make = (config: unknown) => () => claudeCodeWorker(config as ClaudeCodeConfig, { subprocess })
  assert.throws(make({ timeoutMinutes: 0 }), /timeoutMinutes/)
  assert.throws(make({ denyRead: ['relative/path'] }), /denyRead.*absolute/)
  assert.throws(make({ allowWrite: 'nope' }), /allowWrite/)
  assert.throws(make({ command: '' }), /command/)
  assert.throws(make({ root: 'relative' }), /root.*absolute/)
  assert.throws(make({ colour: 'red' }), /colour/)
  assert.throws(make('text'), /config/)
})
