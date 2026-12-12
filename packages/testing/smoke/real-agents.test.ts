/**
 * Credential-gated: runs the real Claude Code and Codex accounts of the
 * operator's own `system` profile ($DSH_HOME or ~/.dsh) on a throwaway git
 * repository. Skipped unless SYSTEM_REAL_AGENTS=1. Uses subscription quota, at
 * the economy tier only.
 *
 *   SYSTEM_REAL_AGENTS=1 node --test packages/testing/smoke/real-agents.test.ts
 *
 * The Host is the operator's own when one answers (the service); otherwise the
 * test starts `system host` for the profile and stops it after.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { systemCli } from '../support/cli.ts'
import { gitRaw, gitIn } from '../support/repo.ts'

const enabled = process.env.SYSTEM_REAL_AGENTS === '1'
/** The operator's own profile: real accounts and tokens. */
const cli = systemCli('system-real', { SYSTEM_CALLER: 'human' }, process.env.DSH_HOME || join(homedir(), '.dsh'))
const gitRepo = mkdtempSync(join(tmpdir(), 'system-real-'))

const system = (args: string[]) => cli.run(args, { timeoutMs: 900_000 })

type Observed = {
  type: string
  attemptId?: string
  status?: string
  usage?: { state: string; inputTokens?: number }
  worker?: { ref: string; version?: string; tier?: string; model?: string }
}
const show = (workId: string) =>
  JSON.parse(system(['work', 'show', workId]).stdout) as {
    events: Observed[]
    state: { status: string; reason?: string; steps: { task: { outputs: { result?: string }; partial?: { result?: string } } } }
  }
const tree = (id: string) =>
  (JSON.parse(system(['artifact', 'show', id]).stdout) as { envelope: { content: { commit: string; parent: string } } }).envelope.content
const fileAt = (commit: string, path: string) => gitRaw(gitRepo, 'show', `${commit}:${path}`)

before(async () => {
  if (!enabled) return
  await cli.pid().catch(() => cli.start())
  const git = (...args: string[]) => gitIn(gitRepo, args)
  git('init', '--quiet')
  writeFileSync(join(gitRepo, 'README.md'), '# scratch repository for System real-agent tests\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'base')
  const workers = system(['workers'])
  assert.match(workers.stdout, /claude-code\/1\s+available/, workers.stdout)
  assert.match(workers.stdout, /codex\/1\s+available/, workers.stdout)
})

after(async () => {
  await cli.stop()
  rmSync(gitRepo, { recursive: true, force: true })
})

const newTask = (text: string) => system(['task', 'new', '--text', text, '--repo', gitRepo]).stdout.trim()

test('Claude Code makes a real change, captured as an exact commit with observed usage', { skip: !enabled && 'set SYSTEM_REAL_AGENTS=1' }, () => {
  const ran = system([
    'work',
    'submit',
    '--capability',
    'repo.write',
    'tier.economy',
    '--input',
    newTask('Create a file named HELLO.md whose only content is the line: hello from System. Change nothing else.'),
  ])
  assert.equal(ran.status, 0, ran.stderr + ran.stdout)
  const record = show(ran.stdout.trim())
  const result = tree(record.state.steps.task.outputs.result!)
  assert.match(fileAt(result.commit, 'HELLO.md'), /hello from System/)
  const observed = record.events.find((e) => e.type === 'observed')!
  assert.equal(observed.worker?.ref, 'claude-code/1')
  assert.deepEqual([observed.worker?.tier, observed.worker?.model], ['economy', 'haiku'])
  assert.equal(observed.usage?.state, 'observed')
  assert.ok((observed.usage?.inputTokens ?? 0) > 0)
})

test('a cancelled Claude Code attempt is taken over by Codex from its partial tree', {
  skip: !enabled && 'set SYSTEM_REAL_AGENTS=1',
  timeout: 900_000,
}, async () => {
  const input = newTask(
    [
      'Do these three things in order, using the shell for step 2:',
      '1. Create NOTES.md containing the line: step one',
      '2. Run exactly this shell command in the foreground and wait for it to finish (do not background it, do not skip it): sleep 90',
      '3. Append the line: step two  to NOTES.md',
      'If NOTES.md already contains "step one", skip steps 1 and 2.',
    ].join('\n'),
  )
  const submit = cli.runAsync(['work', 'submit', '--capability', 'repo.write', 'tier.economy', '--input', input])
  while (!submit.stdout().trim()) await new Promise((r) => setTimeout(r, 200))
  const workId = submit.stdout().trim().split('\n')[0]!
  // Cancel 3 s after dispatch: an agent CLI takes longer than that just to start, so the attempt is
  // always mid-run, whatever the model does with its instructions.
  const started = Date.now()
  while (!show(workId).events.some((e) => e.type === 'dispatched') && Date.now() - started < 60_000) await new Promise((r) => setTimeout(r, 250))
  await new Promise((r) => setTimeout(r, 3_000))
  const cancel = system(['work', 'cancel', workId, '--reason', 'real takeover test', '--wait'])
  assert.equal(cancel.status, 0, `cancel: ${cancel.stdout}${cancel.stderr}\nsubmit stderr: ${submit.stderr()}`)
  assert.equal((await submit.done).status, 5)
  const cancelled = show(workId)
  assert.equal(cancelled.state.status, 'cancelled')
  const partial = tree(cancelled.state.steps.task.partial!.result!)

  const retried = system(['work', 'retry', workId, '--worker', 'codex/1', '--reason', 'real takeover test'])
  assert.equal(retried.status, 0, retried.stderr + retried.stdout)
  const done = show(workId)
  const final = tree(done.state.steps.task.outputs.result!)
  assert.equal(final.parent, partial.commit, "Codex started from the cancelled attempt's tree")
  assert.match(fileAt(final.commit, 'NOTES.md'), /step one/)
  const observed = done.events.filter((e) => e.type === 'observed')
  assert.deepEqual(
    observed.map((e) => [e.worker?.ref, e.status]),
    [
      ['claude-code/1', 'cancelled'],
      ['codex/1', 'succeeded'],
    ],
  )
  assert.equal(observed[1]!.usage?.state, 'observed')
  assert.deepEqual([observed[1]!.worker?.tier, observed[1]!.worker?.model], ['economy', 'gpt-6-luna'])
  assert.equal(system(['work', 'replay', workId]).status, 0)
})

// cliweb-1: Claude Code's own search, with runtime-web off. Its own isolated profile, the token from CLAUDE_CODE_OAUTH_TOKEN, sandbox true.
const realSearch = enabled && Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN)
const isolated = systemCli('system-real-cliweb', { SYSTEM_OPERATOR_ID: 'tester' })
test('cliweb-1: sandboxed real Claude Code searches and delivers research accepted by citations-v5 with runtime-web off', {
  skip: !realSearch && 'set SYSTEM_REAL_AGENTS=1 and CLAUDE_CODE_OAUTH_TOKEN',
  timeout: 1_800_000,
}, async () => {
  const run = (args: string[]) => isolated.run(args, { timeoutMs: 1_500_000 })
  try {
    assert.equal(run(['init']).status, 0)
    writeFileSync(
      join(isolated.home, 'profiles', 'system', 'cordis.patch.yml'),
      `- id: runtime-cli\n  config:\n    $patch: replace\n    accounts:\n      - {ref: claude-code/1, runtime: claude-code, capabilities: [research], tokenRef: CLAUDE_CODE_OAUTH_TOKEN, sandbox: true, models: {standard: sonnet}}\n`,
    )
    await isolated.start()
    assert.equal(
      isolated.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: `${process.env.CLAUDE_CODE_OAUTH_TOKEN}\n`, terminal: true }).status,
      0,
    )
    await isolated.start()
    const accounts = (JSON.parse(run(['workers', '--json']).stdout) as { accounts: { ref: string; capabilities: string[] }[] }).accounts
    assert.ok(accounts.find((a) => a.ref === 'claude-code/1')!.capabilities.includes('web.search'))
    const question = run([
      'task',
      'new',
      '--text',
      'Using web search, find the IANA page for the .example top-level domain reservation (RFC 2606) and report what it reserves. Cite only publicly readable pages.',
    ])
      .stdout.trim()
      .split('\n')
      .at(-1)!
    const ran = run(['work', 'submit', '--workflow', 'research', '--input', question])
    assert.equal(ran.status, 0, ran.stderr + ran.stdout)
    const workId = ran.stdout.trim().split('\n')[0]!
    const record = JSON.parse(run(['work', 'show', workId]).stdout) as {
      events: {
        type: string
        stepId?: string
        verdict?: string
        worker?: { ref: string; version?: string; scope?: { sandbox?: unknown; allowedTools?: string[] } }
        summary?: { toolCalls: unknown }
      }[]
      state: { status: string; steps: Record<string, { outputs: Record<string, string> }> }
    }
    assert.equal(record.state.status, 'succeeded')
    const observed = record.events.find((e) => e.type === 'observed' && e.worker?.ref === 'claude-code/1')!
    assert.equal(observed.worker!.scope?.sandbox, true)
    assert.ok(observed.worker!.scope?.allowedTools?.includes('WebSearch') && observed.worker!.scope.allowedTools.includes('WebFetch'))
    const tools = observed.summary?.toolCalls as Record<string, number> | undefined
    assert.ok(tools && (tools.WebSearch ?? 0) + (tools.WebFetch ?? 0) > 0, `recorded web tool use: ${JSON.stringify(tools)}`)
    assert.equal(record.events.filter((e) => e.type === 'verified').at(-1)!.verdict, 'pass')
    // Evidence for the Work result.
    console.log(`cliweb-1 evidence: work ${workId}, claude ${observed.worker!.version}, outputs ${JSON.stringify(record.state.steps.investigate!.outputs)}`)
  } finally {
    await isolated.stop()
    rmSync(isolated.home, { recursive: true, force: true })
  }
})
