/**
 * M3 on the real profile with the `agents` row pointed at a fake CLI
 * (packages/runtime-cli/tests/fake-agent.mjs) by a profile patch: per-attempt
 * worktrees, cross-process cancel, and a Codex takeover of cancelled Claude
 * work, all through `system`. No model credentials are used.
 */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { VERSION, connectHello } from '../../host-protocol/src/index.ts'
import { fakeCodexHome } from '../support/accounts.ts'
import { codexRateLimits, fakeQuotaCli } from '../support/quota.ts'
import { fakeAgent, systemCli } from '../support/cli.ts'
import { git, gitRaw } from '../support/repo.ts'

const cli = systemCli('system-agents')
const { home } = cli

const system = (args: string[], input?: string) => cli.run(args, { input })
/** Rechecking is a human's: a pseudo-terminal (ADR-0011). */
const human = (args: string[]) => cli.run(args, { terminal: true })

type Record = {
  events: { type: string; selected?: string; inputs?: { previous?: string }; worker?: { ref: string; version?: string }; status?: string }[]
  state: { status: string; reason?: string; steps: { task: { outputs: { result?: string }; partial?: { result?: string } } } }
}
const show = (workId: string) => JSON.parse(system(['work', 'show', workId]).stdout) as Record
async function showRpc(workId: string): Promise<Record> {
  const client = await connectHello(cli.socket, { version: VERSION, caller: { type: 'human', operatorId: 'tester' }, retry: 5_000 })
  try {
    return (await client.call('work.show', { workId })) as Record
  } finally {
    client.close()
  }
}
const tree = (id: string) =>
  (JSON.parse(system(['artifact', 'show', id]).stdout) as { envelope: { content: { commit: string; parent: string } } }).envelope.content

let gitRepo = ''
/** The fake agent behind a wrapper that logs each call's argv, so a test can tell an attempt from any other run of `agy`. */
const agyLog = join(home, 'agy-calls.log')
const agyLogged = join(home, 'agy-logged')

before(async () => {
  assert.equal(system(['init']).status, 0)
  writeFileSync(agyLogged, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(agyLog)}\nexec ${JSON.stringify(fakeAgent)} "$@"\n`, { mode: 0o755 })
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: claude-code/1
        runtime: claude-code
        label: main Claude
        capabilities: [repo.write]
        command: ${fakeAgent}
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN
      - ref: codex/1
        runtime: codex
        capabilities: [repo.write]
        command: ${fakeAgent}
        codexHome: codex/1
`,
  )
  mkdirSync(join(home, 'system', 'codex', '1'), { recursive: true })
  writeFileSync(join(home, 'system', 'codex', '1', 'auth.json'), '{}')
  // The Host reads its credentials when it starts: store the token, then start it again.
  await cli.start()
  assert.equal(cli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake-token\n', terminal: true }).status, 0)
  await cli.start()
  gitRepo = mkdtempSync(join(home, 'repo-'))
  git(gitRepo, 'init', '--quiet')
  writeFileSync(join(gitRepo, 'README.md'), 'base\n')
  git(gitRepo, 'add', '.')
  git(gitRepo, 'commit', '--quiet', '-m', 'base')
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

const newTask = (text: string) => {
  const out = system(['task', 'new', '--text', text, '--repo', gitRepo])
  assert.equal(out.status, 0, out.stderr)
  return out.stdout.trim()
}

test('both configured accounts are registered, with the CLI version', () => {
  const out = system(['workers'])
  assert.match(out.stdout, /registered: claude-code\/1, codex\/1/)
  assert.match(out.stdout, /claude-code\/1\s+available\s+0\.0\.0-fake \(Claude Code\)/)
})

test('sign-in of an Account whose Runtime has none is refused by name, through the real Host (ADR-0018 decision 2)', () => {
  // A runtime-cli Account has `recheck` since lockkind-4, so only sign-in is refused here.
  for (const args of [
    ['login', 'claude-code/1'],
    ['login', 'claude-code/1', '--remote'],
  ]) {
    const ran = cli.run(['workers', ...args], { terminal: true })
    assert.equal(ran.status, 1, args.join(' '))
    assert.match(ran.stdout + ran.stderr, /not supported by runtime claude-code/, args.join(' '))
  }
  const unknown = cli.run(['workers', 'login', 'nope/none'], { terminal: true })
  assert.equal(unknown.status, 1)
  assert.match(unknown.stdout + unknown.stderr, /nope\/none is not a registered Account/)
})

test('system workers ends with the room line, with Ready Items for --repo', () => {
  const out = system(['workers', '--repo', gitRepo])
  assert.equal(out.status, 0, out.stderr)
  const last = out.stdout.trimEnd().split('\n').at(-1)!
  assert.match(last, /^room: 2 of 2 Accounts free \(slot and Headroom under Ceiling\)/)
  assert.match(last, /; Ready Items: repo-\w+ unknown$/)
})

test('a direct Task runs Claude Code in its own worktree and records the exact resulting commit', () => {
  const ran = system(['work', 'submit', '--capability', 'repo.write', '--input', newTask('FAKE:edit')])
  assert.equal(ran.status, 0, ran.stderr)
  const record = show(ran.stdout.trim())
  const observed = record.events.find((e) => e.type === 'observed')!
  assert.deepEqual(observed.worker, {
    ref: 'claude-code/1',
    account: '1',
    command: fakeAgent,
    version: '0.0.0-fake (Claude Code)',
    servedModels: ['served-default', 'served-subagent'],
    scope: {
      permissionMode: 'acceptEdits',
      allowedTools: ['Bash', 'WebSearch', 'WebFetch'],
      disallowedTools: ['Bash(git push:*)', 'Bash(git stash:*)', 'Bash(gh:*)', 'Monitor'],
      sandbox: false,
    },
  })
  const result = tree(record.state.steps.task.outputs.result!)
  assert.equal(gitRaw(gitRepo, 'show', `${result.commit}:NOTE.md`), 'edited by claude\n')
  assert.equal(git(gitRepo, 'status', '--porcelain'), '')
})

test('cancel from another process stops the attempt, keeps its partial tree, and Codex takes over', { timeout: 120_000 }, async () => {
  const ready = join(cli.home, 'agent-ready')
  const input = newTask(`FAKE:sleep FAKE:edit FAKE:ready=${ready}`)
  const submit = cli.runAsync(['work', 'submit', '--capability', 'repo.write', '--worker', 'claude-code/1', '--input', input])
  // Wait for the Work to be admitted and dispatched.
  let workId = ''
  for (let i = 0; i < 1200 && !workId; i++) {
    await new Promise((r) => setTimeout(r, 100))
    if (submit.stdout().trim()) workId = submit.stdout().trim().split('\n')[0]!
  }
  assert.ok(workId, 'the submit printed its Work ID')
  for (let i = 0; i < 1200 && !(await showRpc(workId)).events.some((e) => e.type === 'dispatched'); i++) await new Promise((r) => setTimeout(r, 50))
  // The agent has its SIGTERM handler in place: a cancel before that would leave no partial output.
  for (let i = 0; i < 1200 && !existsSync(ready); i++) await new Promise((r) => setTimeout(r, 50))
  assert.ok(existsSync(ready), 'the agent is running')

  // A second `work run` is refused while the Host runs the Work.
  const contested = system(['work', 'run', workId])
  assert.equal(contested.status, 1)
  assert.match(contested.stderr, /is already being run/)

  const cancel = cli.run(['work', 'cancel', workId, '--reason', 'switch accounts', '--wait'], { terminal: true })
  assert.equal(cancel.status, 0, cancel.stderr)
  assert.match(cancel.stdout, /cancellation requested from the running host/)
  assert.equal((await submit.done).status, 5, 'the following submit exits 5: cancelled')
  const cancelled = show(workId)
  assert.equal(cancelled.state.status, 'cancelled')
  assert.match(cancelled.state.reason!, /cancelled by human tester: switch accounts/)
  assert.equal(cancelled.events.find((e) => e.type === 'observed')?.status, 'cancelled')
  const partialId = cancelled.state.steps.task.partial!.result!
  const partial = tree(partialId)
  assert.equal(gitRaw(gitRepo, 'show', `${partial.commit}:PARTIAL.md`), 'half done\n')

  const retried = system(['work', 'retry', workId, '--worker', 'codex/1', '--reason', 'take over'])
  assert.equal(retried.status, 0, retried.stderr)
  const done = show(workId)
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(
    done.events.filter((e) => e.type === 'dispatched').map((e) => e.selected),
    ['claude-code/1', 'codex/1'],
  )
  assert.equal(done.events.filter((e) => e.type === 'dispatched')[1]!.inputs!.previous, partialId)
  const final = tree(done.state.steps.task.outputs.result!)
  // reopenbase-1: the partial tree is carried onto the Task's base uncommitted, so the change sits on the base and holds the partial output.
  assert.equal(final.parent, partial.parent, "Codex's change sits on the Task's base")
  assert.equal(gitRaw(gitRepo, 'show', `${final.commit}:PARTIAL.md`), 'half done\n', 'Codex started from the partial tree, not a transcript')
  assert.equal(gitRaw(gitRepo, 'show', `${final.commit}:NOTE.md`), 'edited by codex\n')
  assert.equal(system(['work', 'replay', workId]).status, 0)
})

test('a retry naming an unknown Worker is refused', () => {
  const ran = system(['work', 'submit', '--capability', 'repo.write', '--input', newTask('FAKE:fail')])
  assert.equal(ran.status, 1)
  const workId = ran.stdout.trim()
  const retried = system(['work', 'retry', workId, '--worker', 'nobody/default'])
  assert.equal(retried.status, 1)
  assert.match(retried.stderr, /no enabled Worker nobody\/default/)
})

test('system workers shows free when idle and busy while a Work is running', { timeout: 120_000 }, async () => {
  const idle = system(['workers'])
  assert.equal(idle.status, 0, idle.stderr)
  const idleBlocks = idle.stdout
    .trimEnd()
    .split(/\n(?=\S)/)
    .slice(1, -1)
  assert.equal(idleBlocks.length, 2)
  for (const block of idleBlocks) assert.match(block, /^  free$/m)

  const ready = join(cli.home, 'workers-busy-ready')
  const input = newTask(`FAKE:sleep FAKE:ready=${ready}`)
  const submit = cli.runAsync(['work', 'submit', '--capability', 'repo.write', '--worker', 'claude-code/1', '--input', input])
  let workId = ''
  for (let i = 0; i < 1200 && !workId; i++) {
    await new Promise((r) => setTimeout(r, 100))
    if (submit.stdout().trim()) workId = submit.stdout().trim().split('\n')[0]!
  }
  assert.ok(workId, 'the submit printed its Work ID')
  for (let i = 0; i < 1200 && !existsSync(ready); i++) await new Promise((r) => setTimeout(r, 50))
  assert.ok(existsSync(ready), 'the agent is running')

  try {
    const busy = system(['workers'])
    assert.equal(busy.status, 0, busy.stderr)
    const blocks = busy.stdout
      .trimEnd()
      .split(/\n(?=\S)/)
      .slice(1, -1)
    const claude = blocks.find((b) => b.startsWith('claude-code/1'))!
    const codex = blocks.find((b) => b.startsWith('codex/1'))!
    assert.match(claude, new RegExp(`^  busy: ${workId} - \\(-\\) step task since `, 'm'))
    assert.match(codex, /^  free$/m)
  } finally {
    cli.run(['work', 'cancel', workId, '--reason', 'done', '--wait'], { terminal: true })
    await submit.done
  }
})

test('workers lists an Account with its label and provider account, and no secret', () => {
  const out = system(['workers'])
  assert.match(out.stdout, /claude-code\/1[^\n]*main Claude/)
  assert.equal(out.status, 0, out.stderr)
  assert.doesNotMatch(out.stdout, /\[[^\]\n]*\bprimary\b/)
  assert.match(out.stdout, /codex\/1[^\n]*provider account/i)
  assert.doesNotMatch(out.stdout, /fake-token/)
})

test('workers shows each account quota or why it is unreadable, never for its CLI version', () => {
  const out = system(['workers'])
  assert.equal(out.status, 0, out.stderr)
  assert.doesNotMatch(out.stdout, /fake-token/)
  const blocks = out.stdout
    .trimEnd()
    .split(/\n(?=\S)/)
    .slice(1)
  for (const ref of ['claude-code/1', 'codex/1']) {
    const block = blocks.find((line) => line.startsWith(ref))
    assert.ok(block, `${ref} is listed`)
    assert.match(block, /^  quota: unreadable - /m)
    assert.doesNotMatch(block, /^  quota: [^\n]*(?:version|not verified)/m)
    assert.equal(block.match(/^  quota:/gm)?.length ?? 0, 1)
  }
})

test('duplicate provider account IDs refuse the later account, while unreadable IDs remain registered', async () => {
  const writeAccount = (name: string, accountId?: string) => {
    const dir = join(home, 'system', 'codex', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'auth.json'), JSON.stringify(accountId ? { tokens: { account_id: accountId } } : {}))
  }
  writeAccount('identity-a', 'same-provider-account')
  writeAccount('identity-b', 'same-provider-account')
  writeAccount('identity-unknown')
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli\n  config:\n    $patch: replace\n    accounts:\n      - {ref: codex/x1, runtime: codex, capabilities: [repo.write], command: ${fakeAgent}, codexHome: codex/identity-a}\n      - {ref: codex/x2, runtime: codex, capabilities: [repo.write], command: ${fakeAgent}, codexHome: codex/identity-b}\n      - {ref: codex/x3, runtime: codex, capabilities: [repo.write], command: ${fakeAgent}, codexHome: codex/identity-unknown}\n`,
  )
  await cli.start()
  const out = system(['workers'])
  assert.match(out.stdout, /codex\/x2[^\n]*codex\/x1[^\n]*provider account/i)
  assert.match(out.stdout, /codex\/x3\s+available/)
})

async function readableQuotaAccount() {
  const codexHome = fakeCodexHome(join(home, 'quota-home'), 'quota-provider')
  const fake = fakeQuotaCli(join(home, 'quota-cli'), {
    kind: 'codex',
    version: '0.166.0',
    answer: codexRateLimits({ primary: { usedPercent: 17, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 } }),
  })
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - {ref: codex/quota, runtime: codex, capabilities: [research], command: ${JSON.stringify(fake.command)}, codexHome: ${JSON.stringify(codexHome)}}
- id: runtime-web
  disabled: false
  config:
    accounts:
      - {ref: web/chatgpt/quota, site: chatgpt, capabilities: [research]}
`,
  )
  await cli.start()
  return fake
}

test('workers shows a readable quota from the real Host and one quota line per account', async () => {
  await readableQuotaAccount()
  const out = system(['workers'])
  assert.equal(out.status, 0, out.stderr)
  assert.doesNotMatch(out.stdout, /fake-token|SECRET-ACCESS|SECRET-REFRESH/)
  assert.match(out.stdout, /quota: 5h 17% \(resets [^)]*\), read /)
  const blocks = out.stdout
    .trimEnd()
    .split(/\n(?=\S)/)
    .slice(1, -1)
  assert.equal(blocks.length, 2)
  assert.match(out.stdout.trimEnd().split('\n').at(-1)!, /^room: /)
  for (const block of blocks) assert.equal(block.match(/^  quota:/gm)?.length ?? 0, 1)
  assert.match(out.stdout, /quota: unreadable - a web account has no quota reader/)
})

test('quota readings survive a Host restart', async () => {
  const fake = fakeQuotaCli(join(home, 'restart-quota-cli'), { kind: 'claude', version: '2.1.322', answer: { rate_limits_available: false, rate_limits: {} } })
  const command = join(home, 'restart-claude')
  // Usage reads use the line-protocol peer; attempts use the existing fake agent.
  writeFileSync(
    command,
    `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = "--input-format" ] || [ "$arg" = "--version" ]; then
    exec '${fake.command}' "$@"
  fi
done
exec '${fakeAgent}' "$@"
`,
  )
  chmodSync(command, 0o700)
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - {ref: claude-code/restart, runtime: claude-code, capabilities: [research], command: ${JSON.stringify(command)}, tokenRef: CLAUDE_CODE_OAUTH_TOKEN}
`,
  )
  await cli.start()
  const ran = system(['work', 'submit', '--capability', 'research', '--input', newTask('FAKE:outputs FAKE:ratelimit=seven_day:0.77')])
  assert.equal(ran.status, 0, ran.stderr)
  const before = system(['workers'])
  assert.equal(before.status, 0, before.stderr)
  assert.match(before.stdout, /quota: 7d 77%.*from the last attempt/)
  await cli.start()
  const restarted = system(['workers'])
  assert.equal(restarted.status, 0, restarted.stderr)
  assert.match(restarted.stdout, /quota: 7d 77%.*from the last attempt/)
})

test('agyusage-1: through a real Host, workers lists an Antigravity Account with no quota reader and the fake agy is run only for an attempt', async () => {
  // The profile holds this Account alone for this test; the earlier tests' profile is put back after.
  const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
  const original = readFileSync(patch, 'utf8')
  mkdirSync(join(home, 'system', 'antigravity', '1', '.gemini', 'antigravity-cli'), { recursive: true })
  writeFileSync(join(home, 'system', 'antigravity', '1', '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), '{}')
  writeFileSync(
    patch,
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: antigravity/1
        runtime: antigravity
        capabilities: [repo.write]
        command: ${agyLogged}
        agyHome: antigravity/1
`,
  )
  try {
    await cli.start()
    const out = system(['workers'])
    assert.equal(out.status, 0, out.stderr)
    const block = out.stdout
      .trimEnd()
      .split(/\n(?=\S)/)
      .find((b) => b.startsWith('antigravity/1'))
    assert.ok(block, out.stdout)
    assert.match(block, /^  quota: unreadable - no quota reader for antigravity\/1$/m)
    const calls = () => (existsSync(agyLog) ? readFileSync(agyLog, 'utf8').split('\n').filter(Boolean) : [])
    const attempts = () => calls().filter((c) => c.includes('--mode')).length
    const before = attempts()
    const ran = system(['work', 'submit', '--capability', 'repo.write', '--input', newTask('FAKE:edit')])
    assert.equal(ran.status, 0, ran.stderr)
    assert.equal(show(ran.stdout.trim()).state.status, 'succeeded')
    system(['workers'])
    assert.equal(attempts(), before + 1)
    assert.deepEqual(
      calls().filter((c) => c.includes('/usage')),
      [],
    )
  } finally {
    writeFileSync(patch, original)
    await cli.start()
  }
})

test("lockkind-2: through a real Host, an agy attempt that ends with the provider's lock sentence is recorded with failure kind locked", async () => {
  const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
  const original = readFileSync(patch, 'utf8')
  mkdirSync(join(home, 'system', 'antigravity', '1', '.gemini', 'antigravity-cli'), { recursive: true })
  writeFileSync(join(home, 'system', 'antigravity', '1', '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), '{}')
  writeFileSync(
    patch,
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: antigravity/1
        runtime: antigravity
        capabilities: [repo.write]
        command: ${agyLogged}
        agyHome: antigravity/1
`,
  )
  try {
    await cli.start()
    const ran = system(['work', 'submit', '--capability', 'repo.write', '--input', newTask('FAKE:locked')])
    const id = ran.stdout.trim()
    assert.ok(id, ran.stderr)
    const record = show(id) as unknown as { state: { status: string }; events: { type: string; failure?: { kind: string } }[] }
    assert.equal(record.state.status, 'failed')
    assert.equal(record.events.find((e) => e.type === 'observed' && e.failure)?.failure?.kind, 'locked')
    const report = JSON.parse(system(['work', 'report', id]).stdout) as { failures: { outside?: string }[] }
    assert.deepEqual(
      report.failures.map((f) => f.outside),
      ['locked'],
    )
  } finally {
    writeFileSync(patch, original)
    await cli.start()
  }
})

test("lockkind-3: through a real Host, after an attempt fails locked no step goes to that Account or to its Runtime's other Account, also after the Host restarts", async () => {
  const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
  const original = readFileSync(patch, 'utf8')
  for (const n of ['1', '2']) {
    mkdirSync(join(home, 'system', 'antigravity', n, '.gemini', 'antigravity-cli'), { recursive: true })
    writeFileSync(join(home, 'system', 'antigravity', n, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), '{}')
  }
  writeFileSync(
    patch,
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - {ref: antigravity/1, runtime: antigravity, capabilities: [repo.write], command: ${agyLogged}, agyHome: antigravity/1}
      - {ref: antigravity/2, runtime: antigravity, capabilities: [repo.write], command: ${agyLogged}, agyHome: antigravity/2}
      - {ref: claude-code/other, runtime: claude-code, capabilities: [repo.write], command: ${fakeAgent}, tokenRef: CLAUDE_CODE_OAUTH_TOKEN, claudeHome: claude/1}
`,
  )
  const submit = (instructions: string, ...only: string[]) => {
    const ran = cli.run(['work', 'submit', '--capability', 'repo.write', ...only, '--input', newTask(instructions)], { timeoutMs: 120_000 })
    const id = ran.stdout.trim()
    assert.ok(id, ran.stderr)
    return show(id)
  }
  const ranOn = (record: Record) => record.events.find((e) => e.type === 'observed')?.worker?.ref
  try {
    await cli.start()
    // An earlier test's lock of antigravity/1 is stored in the same home; only the operator clears it (lockkind-4).
    human(['workers', 'recheck', 'antigravity/1'])
    const first = submit('FAKE:locked', '--worker', 'antigravity/1')
    assert.equal(first.state.status, 'failed')
    assert.equal(ranOn(first), 'antigravity/1')
    for (const phase of ['before', 'after a restart']) {
      if (phase !== 'before') await cli.start()
      const workers = system(['workers']).stdout
      assert.match(workers, /antigravity\/1[^\n]*\n?[^\n]*locked by its provider/, `${phase}: ${workers}`)
      const next = submit('FAKE:edit')
      assert.equal(next.state.status, 'succeeded', phase)
      assert.equal(ranOn(next), 'claude-code/other', phase)
    }
  } finally {
    writeFileSync(patch, original)
    await cli.start()
  }
})

test("lockkind-4: through a real Host, the operator's workers recheck at a terminal clears a lock and the Account and its Runtime's other Account take steps again", async () => {
  const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
  const original = readFileSync(patch, 'utf8')
  for (const n of ['1', '2']) {
    mkdirSync(join(home, 'system', 'antigravity', n, '.gemini', 'antigravity-cli'), { recursive: true })
    writeFileSync(join(home, 'system', 'antigravity', n, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), '{}')
  }
  writeFileSync(
    patch,
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - {ref: antigravity/1, runtime: antigravity, capabilities: [repo.write], command: ${agyLogged}, agyHome: antigravity/1}
      - {ref: antigravity/2, runtime: antigravity, capabilities: [repo.write], command: ${agyLogged}, agyHome: antigravity/2}
`,
  )
  const submit = (instructions: string, ...only: string[]) => {
    const ran = cli.run(['work', 'submit', '--capability', 'repo.write', ...only, '--input', newTask(instructions)], { timeoutMs: 120_000 })
    const id = ran.stdout.trim()
    assert.ok(id, ran.stderr)
    return show(id)
  }
  const ranOn = (record: Record) => record.events.find((e) => e.type === 'observed')?.worker?.ref
  try {
    await cli.start()
    // An earlier test's lock of antigravity/1 is stored in the same home.
    human(['workers', 'recheck', 'antigravity/1'])
    assert.equal(submit('FAKE:locked', '--worker', 'antigravity/1').state.status, 'failed')
    assert.match(system(['workers']).stdout, /locked by its provider/)
    const agent = system(['workers', 'recheck', 'antigravity/1'])
    assert.notEqual(agent.status, 0, 'an agent caller is refused')
    assert.match(system(['workers']).stdout, /locked by its provider/)
    const cleared = human(['workers', 'recheck', 'antigravity/1'])
    assert.match(cleared.stdout, /ready/, cleared.stdout)
    assert.doesNotMatch(system(['workers']).stdout, /locked by its provider/)
    const next = submit('FAKE:edit', '--worker', 'antigravity/1')
    assert.equal(next.state.status, 'succeeded')
    assert.equal(ranOn(next), 'antigravity/1')
    assert.equal(submit('FAKE:edit', '--worker', 'antigravity/2').state.status, 'succeeded')
  } finally {
    writeFileSync(patch, original)
    await cli.start()
  }
})
