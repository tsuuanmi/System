/**
 * Smoke test for Authority (Item authority-1, ADR-0011): through a real booted
 * Host, every `operator` operation is absent from `system mcp`'s tool list,
 * calling one over MCP is refused, and calling one from a non-terminal CLI is
 * refused while a terminal caller reaches the Host.
 */
import assert from 'node:assert/strict'
import { rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { connectMcp } from '../support/mcp.ts'
import { NOT_ALLOWED, VERSION, connect, connectHello, tableOf } from '../../host-protocol/src/index.ts'
import { operatorSocketPath, socketPath } from '../../host-protocol/src/socket.ts'
import { operations, type Services } from '../../host-protocol/src/operations.ts'
import { entryOf, fakeAgent, repo, systemCli } from '../support/cli.ts'
import { git as gitRun } from '../support/repo.ts'
import { createPublishEnv } from '../support/publish.ts'
import { appendFileSync, rmSync as removeFile } from 'node:fs'

const cli = systemCli('authority', {})
const table = tableOf(operations({} as Services))

before(async () => {
  const ran = cli.run(['init'])
  assert.equal(ran.status, 0, ran.stderr)
  await cli.start()
})

after(async () => {
  await cli.stop()
  rmSync(cli.home, { recursive: true, force: true })
})

test('through a real Host, operator operations are absent from system mcp and refused over MCP', { timeout: 120_000 }, async () => {
  const operators = Object.entries(table)
    .filter(([, m]) => m.authority === 'operator')
    .map(([name]) => name)
  // `approval.policy` is the Host's read for `system mcp` itself (mcpappr-4), not a tool.
  const callers = Object.entries(table)
    .filter(([name, m]) => m.authority === 'caller' && name !== 'approval.policy')
    .map(([name]) => name)
  assert.ok(operators.includes('approval.decide'), 'approval.decide has operator authority')

  const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'authority-smoke' })
  try {
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map((t) => t.name).sort(), callers.sort())
    for (const op of operators) {
      assert.ok(!tools.some((t) => t.name === op), `${op} must not appear in MCP tools`)
      const result = (await client.callTool({ name: op, arguments: {} })) as { isError?: boolean; content: { text: string }[] }
      assert.equal(result.isError, true, `calling ${op} over MCP must fail`)
      assert.match(result.content[0]!.text, /unknown tool/)
    }
    const list = (await client.callTool({ name: 'work.list', arguments: {} })) as { isError?: boolean; content: { text: string }[] }
    assert.notEqual(list.isError, true, list.content[0]?.text)
    assert.deepEqual(JSON.parse(list.content[0]!.text), [])
  } finally {
    await client.close()
  }
})

test('opsmcp-1: through a real Host, a client named claude-code lists workers.loginWait and credentials.status with no per-call prompt, and credentials.status returns no value', {
  timeout: 120_000,
}, async () => {
  const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'claude-code' })
  try {
    const { tools } = await client.listTools()
    for (const name of ['workers.loginWait', 'credentials.status']) {
      const tool = tools.find((t) => t.name === name)
      assert.ok(tool, `${name} is listed`)
      assert.equal(tool._meta?.['anthropic/requiresUserInteraction'], undefined, `${name} asks no one`)
    }
    for (const op of ['workers.login', 'credentials.set']) assert.ok(!tools.some((t) => t.name === op), `${op} stays absent`)
    const result = (await client.callTool({ name: 'credentials.status', arguments: { names: ['OPSMCP_1_UNSET_NAME'] } })) as Called
    assert.notEqual(result.isError, true, result.content[0]?.text)
    assert.deepEqual(JSON.parse(result.content[0]!.text), [{ name: 'OPSMCP_1_UNSET_NAME', configured: false, writable: true }])
  } finally {
    await client.close()
  }
})

test('credmask-1: through a real Host and system mcp, credentials.status of a configured secret returns only name, configured, source and writable, and no substring of the value of 4 or more characters', {
  timeout: 120_000,
}, async () => {
  const value = 'credmask-test-value-plain-words'
  const set = cli.run(['credentials', 'set', 'CREDMASK_1_TOKEN'], { input: `${value}\n`, terminal: true })
  assert.equal(set.status, 0, set.stderr)
  const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'claude-code' })
  try {
    const result = (await client.callTool({ name: 'credentials.status', arguments: { names: ['CREDMASK_1_TOKEN'] } })) as Called
    assert.notEqual(result.isError, true, result.content[0]?.text)
    const text = result.content[0]!.text
    const [row] = JSON.parse(text) as Record<string, unknown>[]
    assert.equal(row!.configured, true)
    assert.deepEqual(
      Object.keys(row!).filter((k) => !['name', 'configured', 'source', 'writable'].includes(k)),
      [],
    )
    for (let i = 0; i + 4 <= value.length; i++) assert.ok(!text.includes(value.slice(i, i + 4)), `no part of the value: ${value.slice(i, i + 4)}`)
  } finally {
    await client.close()
  }
})

test('through a real Host, an operator operation refuses a non-terminal CLI caller (ADR-0011) and accepts a terminal caller', {
  timeout: 120_000,
}, async () => {
  const piped = cli.run(['workers', 'recheck', 'no-such-account'])
  assert.equal(piped.status, 1)
  assert.match(piped.stderr, /operator authority|not allowed for agents/)

  // Even a direct socket client declaring an agent caller is refused `approval.decide` by the real Host.
  const client = await connect(socketPath(cli.home))
  try {
    await client.call('host.hello', { version: VERSION, caller: { type: 'agent', operatorId: 'a1' } })
    await assert.rejects(
      client.call('approval.decide', { workId: 'work:none', decision: 'approved', reason: 'ok' }),
      (error: { code: number; message: string }) => error.code === NOT_ALLOWED && /operator authority|not allowed for agents/.test(error.message),
    )
  } finally {
    client.close()
  }

  const tty = cli.run(['workers', 'recheck', 'no-such-account'], { terminal: true })
  assert.equal(tty.status, 1, 'the account does not exist, but the Host answered')
  assert.doesNotMatch(tty.stderr, /operator authority|not allowed for agents/)
})

test('through a real Host, host.sock refuses every operator operation to a client that says it is a human; the operator socket directory is 0700', {
  timeout: 120_000,
}, async () => {
  assert.equal(statSync(dirname(operatorSocketPath(cli.home))).mode & 0o777, 0o700)
  const operators = Object.entries(table)
    .filter(([, m]) => m.authority === 'operator')
    .map(([name]) => name)
  const client = await connect(socketPath(cli.home))
  try {
    await client.call('host.hello', { version: VERSION, caller: { type: 'human', operatorId: 'a1' } })
    for (const name of operators) {
      await assert.rejects(client.call(name, {}), (error: { code: number }) => error.code === NOT_ALLOWED, name)
    }
  } finally {
    client.close()
  }
})

test('mcpappr-3: through a real Host, an approval at a terminal records channel terminal in the decided event and a release approval records it too', {
  timeout: 300_000,
  skip: spawnSync('script', ['--version']).status !== 0 && 'needs script(1) for a pseudo-terminal',
}, async () => {
  const h = createPublishEnv('authority-channel')
  try {
    await h.init()
    const gh = await h.github()
    h.profile(gh.url)
    await h.restart()
    const p = h.project()
    const ready = join(h.home, 'ready.yaml')
    writeFileSync(
      join(h.home, 'ship-ready.yaml'),
      readFileSync(join(repo, 'packages', 'workflows', 'integrate.yaml'), 'utf8').replace('params: { merge: true }', 'params: { ready: true }'),
    )
    writeFileSync(ready, readFileSync(h.SE, 'utf8').replace('uses: ship-draft.yaml', 'uses: ship-ready.yaml'))
    const held = h.system(['work', 'submit', '--workflow', ready, '--input', p.task])
    assert.equal(held.status, 3, held.stderr)
    const workId = held.stdout.trim()
    const approved = h.cli.run(['approve', workId, '--reason', 'reviewed'], {
      terminal: true,
      input: `approved\n${workId.slice(5, 13)}\n`,
      env: { SYSTEM_CALLER: '' },
    })
    assert.equal(approved.status, 0, approved.stdout)
    const decided = h.show(workId).events.find((e) => e.type === 'decided') as unknown as { caller: { type: string; channel?: unknown } }
    assert.equal(decided.caller.type, 'human')
    assert.deepEqual(decided.caller.channel, { type: 'terminal' })

    const commit = 'abcdef1'
    const released = h.cli.run(['release', 'approve', commit], { terminal: true, input: `${commit}\n`, env: { SYSTEM_CALLER: '' } })
    assert.equal(released.status, 0, released.stdout)
    const id = /sha256:[0-9a-f]{64}/.exec(released.stdout)![0]
    const stored = JSON.parse(h.system(['artifact', 'show', id]).stdout) as { envelope: { content: { commit: string; channel?: unknown } } }
    assert.equal(stored.envelope.content.commit, commit)
    assert.deepEqual(stored.envelope.content.channel, { type: 'terminal' })
  } finally {
    await h.close()
  }
})

/** A booted profile with a fake GitHub and two Works held for approval; `extra` is more of the profile (a row's config). */
async function heldEnv(prefix: string, extra = '') {
  const h = createPublishEnv(prefix)
  await h.init()
  const gh = await h.github()
  h.profile(gh.url)
  if (extra) appendFileSync(join(h.home, 'profiles', 'system', 'cordis.patch.yml'), extra)
  await h.restart()
  const p = h.project()
  const ready = join(h.home, 'ready.yaml')
  writeFileSync(
    join(h.home, 'ship-ready.yaml'),
    readFileSync(join(repo, 'packages', 'workflows', 'integrate.yaml'), 'utf8').replace('params: { merge: true }', 'params: { ready: true }'),
  )
  writeFileSync(ready, readFileSync(h.SE, 'utf8').replace('uses: ship-draft.yaml', 'uses: ship-ready.yaml'))
  const hold = () => {
    const held = h.system(['work', 'submit', '--workflow', ready, '--input', p.task])
    assert.equal(held.status, 3, held.stderr)
    return held.stdout.trim()
  }
  return { h, hold }
}

type Called = { isError?: boolean; content: { text: string }[] }

test('mcpappr-4: through a real Host, a client named claude-code sees approval.decide marked requiresUserInteraction and approves a held Work, recorded with channel mcp', {
  timeout: 300_000,
}, async () => {
  const { h, hold } = await heldEnv('authority-mcp-approve')
  try {
    const first = hold()
    const second = hold()
    // The policy `system mcp` reads is open to a caller session, with the defaults for a profile without the keys.
    const raw = await connect(socketPath(h.home))
    try {
      await raw.call('host.hello', { version: VERSION, caller: { type: 'agent', operatorId: 'a1' } })
      assert.deepEqual(await raw.call('approval.policy', {}), {
        heldWork: true,
        verifyAgain: true,
        releaseApprove: true,
        accounts: true,
        clients: ['claude-code'],
      })
    } finally {
      raw.close()
    }
    const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: h.env as Record<string, string>, name: 'claude-code' })
    try {
      const { tools } = await client.listTools()
      const decide = tools.find((t) => t.name === 'approval.decide')
      assert.ok(decide, 'approval.decide is listed')
      assert.equal(decide._meta?.['anthropic/requiresUserInteraction'], true)
      for (const op of ['workers.login', 'credentials.set']) assert.ok(!tools.some((t) => t.name === op), `${op} stays absent`)
      const result = (await client.callTool({
        name: 'approval.decide',
        arguments: { workIds: [first, second], decision: 'approved', reason: 'reviewed' },
      })) as Called
      assert.notEqual(result.isError, true, result.content[0]?.text)
    } finally {
      await client.close()
    }
    for (const id of [first, second]) {
      const decided = h.show(id).events.find((e) => e.type === 'decided') as unknown as { caller: { type: string; channel?: unknown } }
      assert.equal(decided.caller.type, 'human')
      assert.deepEqual(decided.caller.channel, { type: 'mcp', client: { name: 'claude-code', version: '0' } })
      // accstate-1: the Work the approval let run on is succeeded, and so is the accept step that decided it.
      const state = h.show(id).state
      assert.equal(state.status, 'succeeded')
      assert.equal(state.steps.accept!.state, 'succeeded')
    }
  } finally {
    await h.close()
  }
})

test('mcpappr-4: through a real Host, approval.decide is not listed and is refused for a client not in the list, with the switch off, or when the Operator socket does not answer', {
  timeout: 300_000,
}, async () => {
  /** An MCP-channel `approval.decide` sent on the Operator socket by a client of that name. */
  const direct = async (home: string, name: string) => {
    const client = await connectHello(operatorSocketPath(home), {
      version: VERSION,
      caller: { type: 'human', operatorId: 'a1', channel: { type: 'mcp', client: { name, version: '0' } } },
    })
    try {
      return await client.call('approval.decide', { workId: 'work:none', decision: 'approved', reason: 'ok' }).then(
        () => undefined,
        (error: { code: number; message: string }) => error,
      )
    } finally {
      client.close()
    }
  }
  const listed = async (h: { env: unknown }, name: string) => {
    const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: h.env as Record<string, string>, name })
    try {
      const { tools } = await client.listTools()
      const call = (await client.callTool({ name: 'approval.decide', arguments: { workIds: ['work:none'], decision: 'approved', reason: 'ok' } })) as Called
      return { listed: tools.some((t) => t.name === 'approval.decide'), call }
    } finally {
      await client.close()
    }
  }
  const { h, hold } = await heldEnv('authority-mcp-refuse')
  try {
    hold()
    // A client named otherwise.
    const other = await listed(h, 'some-other-client')
    assert.equal(other.listed, false)
    assert.equal(other.call.isError, true)
    assert.match(other.call.content[0]!.text, /unknown tool/)
    const refusedClient = await direct(h.home, 'some-other-client')
    assert.equal(refusedClient?.code, NOT_ALLOWED)
    assert.match(refusedClient!.message, /some-other-client/)
    // The client is listed, but the Operator socket does not answer.
    removeFile(operatorSocketPath(h.home))
    const noSocket = await listed(h, 'claude-code')
    assert.equal(noSocket.listed, false)
    assert.equal(noSocket.call.isError, true)
  } finally {
    await h.close()
  }
  // The switch off in the profile.
  const off = await heldEnv('authority-mcp-off', '- id: work\n  config:\n    approval:\n      heldWork: false\n')
  try {
    off.hold()
    const named = await listed(off.h, 'claude-code')
    assert.equal(named.listed, false)
    assert.equal(named.call.isError, true)
    const refused = await direct(off.h.home, 'claude-code')
    assert.equal(refused?.code, NOT_ALLOWED)
    assert.match(refused!.message, /heldWork/)
  } finally {
    await off.h.close()
  }
})

/** A booted profile with a fake Worker whose Work fails its one check until a marker file exists; `extra` is more of the profile. */
async function verifyEnv(prefix: string, extra = '') {
  const v = systemCli(prefix)
  assert.equal(v.run(['init']).status, 0)
  writeFileSync(
    join(v.home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: claude-code/1
        runtime: claude-code
        capabilities: [repo.write, develop.implement, tier.standard]
        command: ${fakeAgent}
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN
        models: { standard: sonnet }
        maxConcurrentAttempts: 2
${extra}`,
  )
  await v.start()
  const set = v.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake\n', terminal: true })
  assert.equal(set.status, 0, set.stderr)
  await v.start()
  const dir = mkdtempSync(join(v.home, 'repo-'))
  gitRun(dir, 'init', '--quiet')
  writeFileSync(join(dir, 'README.md'), 'base\n')
  mkdirSync(join(dir, '.system'))
  writeFileSync(
    join(dir, '.system', 'checks.yaml'),
    'checks:\n  - name: environment\n    run: test ! -f NOTE.md || test -f "$(git rev-parse --git-common-dir)/environment-fixed"\n',
  )
  gitRun(dir, 'add', '.')
  gitRun(dir, 'commit', '--quiet', '-m', 'base')
  const SE = join(v.home, 'software-engineering-checks.yaml')
  writeFileSync(
    SE,
    readFileSync(join(repo, 'packages', 'workflows', 'develop.yaml'), 'utf8')
      .replace('uses: integrate.yaml', 'uses: checks.yaml')
      .replace('    with: { event: pull_request }\n', '')
      .replace('integrate.checks, integrate.publish', 'integrate.checks'),
  )
  const task = v.run(['task', 'new', '--text', 'FAKE:edit FAKE:append', '--repo', dir]).stdout.trim().split('\n').at(-1)!
  const failed = () => {
    const ran = v.run(['work', 'submit', '--workflow', SE, '--input', task])
    assert.equal(ran.status, 1, ran.stderr)
    return ran.stdout.trim()
  }
  const show = (id: string) =>
    JSON.parse(v.run(['work', 'show', id]).stdout) as { events: { type: string; caller?: { type: string; channel?: unknown } }[]; state: { status: string } }
  return { v, fix: () => writeFileSync(join(dir, '.git', 'environment-fixed'), ''), failed, show }
}

const ACCOUNT_TOOLS = ['workers.recheck', 'workers.loginRemote']

test('opsmcp-2: through a real Host, a client named claude-code sees workers.recheck and workers.loginRemote marked requiresUserInteraction and calls them over the Operator socket with channel mcp', {
  timeout: 120_000,
}, async () => {
  const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'claude-code' })
  try {
    const { tools } = await client.listTools()
    for (const name of ACCOUNT_TOOLS) {
      const tool = tools.find((t) => t.name === name)
      assert.ok(tool, `${name} is listed`)
      assert.equal(tool._meta?.['anthropic/requiresUserInteraction'], true)
    }
    for (const op of ['workers.login', 'credentials.set']) assert.ok(!tools.some((t) => t.name === op), `${op} stays absent`)
    // The Host answers for the Account itself: an unregistered one is its own refusal, not "unknown tool" or "not allowed".
    for (const name of ACCOUNT_TOOLS) {
      const called = (await client.callTool({ name, arguments: { ref: 'web/chatgpt/none' } })) as Called
      assert.equal(called.isError, true)
      assert.match(called.content[0]!.text, /web\/chatgpt\/none/)
      assert.doesNotMatch(called.content[0]!.text, /unknown tool|not allowed|switched off/)
    }
  } finally {
    await client.close()
  }
})

test('opsmcp-2: through a real Host, with approval.accounts off or a client not listed, workers.recheck and workers.loginRemote are not listed and the Host refuses them over the mcp channel', {
  timeout: 300_000,
}, async () => {
  const direct = async (home: string, name: string) => {
    const socket = await connectHello(operatorSocketPath(home), {
      version: VERSION,
      caller: { type: 'human', operatorId: 'a1', channel: { type: 'mcp', client: { name, version: '0' } } },
    })
    try {
      const refused: { code: number; message: string }[] = []
      for (const op of ACCOUNT_TOOLS)
        refused.push(
          await socket.call(op, { ref: 'web/chatgpt/none' }).then(
            () => ({ code: 0, message: '' }),
            (e: { code: number; message: string }) => e,
          ),
        )
      return refused
    } finally {
      socket.close()
    }
  }
  const unlisted = async (env: unknown, name: string) => {
    const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: env as Record<string, string>, name })
    try {
      const names = (await client.listTools()).tools.map((t) => t.name)
      for (const op of ACCOUNT_TOOLS) assert.ok(!names.includes(op), `${op} is unlisted`)
      const called = (await client.callTool({ name: ACCOUNT_TOOLS[0]!, arguments: { ref: 'web/chatgpt/none' } })) as Called
      assert.equal(called.isError, true)
      assert.match(called.content[0]!.text, /unknown tool/)
    } finally {
      await client.close()
    }
  }
  // A client not in approval.clients, the switch on.
  await unlisted(cli.env, 'some-other-client')
  for (const refused of await direct(cli.home, 'some-other-client')) {
    assert.equal(refused.code, NOT_ALLOWED)
    assert.match(refused.message, /some-other-client/)
  }
  // The switch off in the profile.
  const off = systemCli('authority-mcp-accounts-off')
  assert.equal(off.run(['init']).status, 0)
  writeFileSync(join(off.home, 'profiles', 'system', 'cordis.patch.yml'), '- id: work\n  config:\n    approval:\n      accounts: false\n')
  await off.start()
  try {
    await unlisted(off.env, 'claude-code')
    for (const refused of await direct(off.home, 'claude-code')) {
      assert.equal(refused.code, NOT_ALLOWED)
      assert.match(refused.message, /accounts/)
    }
  } finally {
    await off.stop()
    rmSync(off.home, { recursive: true, force: true })
  }
})

const verifyArgs = (workId: string) => ({ workId, step: 'integrate.checks', reason: 'the environment is fixed' })

test('mcpappr-5: through a real Host, a client named claude-code asks a verify step again and approves a release commit over system mcp, each recorded with channel mcp', {
  timeout: 300_000,
}, async () => {
  const e = await verifyEnv('authority-mcp-verify')
  try {
    const workId = e.failed()
    e.fix()
    const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: e.v.env as Record<string, string>, name: 'claude-code' })
    try {
      const { tools } = await client.listTools()
      for (const name of ['work.verifyAgain', 'release.approve']) {
        const tool = tools.find((t) => t.name === name)
        assert.ok(tool, `${name} is listed`)
        assert.equal(tool._meta?.['anthropic/requiresUserInteraction'], true)
      }
      for (const op of ['workers.login', 'credentials.set']) assert.ok(!tools.some((t) => t.name === op), `${op} stays absent`)
      const again = (await client.callTool({ name: 'work.verifyAgain', arguments: verifyArgs(workId) })) as Called
      assert.notEqual(again.isError, true, again.content[0]?.text)
      const released = (await client.callTool({ name: 'release.approve', arguments: { commit: 'abcdef1' } })) as Called
      assert.notEqual(released.isError, true, released.content[0]?.text)
      const id = /sha256:[0-9a-f]{64}/.exec(released.content[0]!.text)![0]
      const stored = JSON.parse(e.v.run(['artifact', 'show', id]).stdout) as { envelope: { kind: string; content: { commit: string; channel?: unknown } } }
      assert.equal(stored.envelope.kind, 'release-approval')
      assert.equal(stored.envelope.content.commit, 'abcdef1')
      assert.deepEqual(stored.envelope.content.channel, { type: 'mcp', client: { name: 'claude-code', version: '0' } })
    } finally {
      await client.close()
    }
    // The call returns once the attempt is running: wait for it to end.
    let record = e.show(workId)
    for (
      let i = 0;
      i < 600 &&
      ['running', 'failed'].includes(record.state.status) &&
      !record.events.some((ev) => ev.type === 'verified' && (ev as { verdict?: string }).verdict === 'pass');
      i++
    ) {
      await new Promise((r) => setTimeout(r, 500))
      record = e.show(workId)
    }
    assert.equal(record.state.status, 'succeeded')
    assert.ok(
      record.events.some((ev) => ev.caller?.type === 'human' && (ev.caller.channel as { type?: string } | undefined)?.type === 'mcp'),
      'the new attempt records a human caller with channel mcp',
    )
  } finally {
    await e.v.stop()
    rmSync(e.v.home, { recursive: true, force: true })
  }
})

test('mcpappr-5: through a real Host, switching off verify again or release approve removes only that tool and the Host refuses it over the mcp channel', {
  timeout: 300_000,
}, async () => {
  const cases = [
    { key: 'verifyAgain', off: 'work.verifyAgain', on: 'release.approve', params: verifyArgs('work:none') },
    { key: 'releaseApprove', off: 'release.approve', on: 'work.verifyAgain', params: { commit: 'abcdef1' } },
  ]
  for (const c of cases) {
    const e = await verifyEnv(`authority-mcp-${c.key}`, `- id: work\n  config:\n    approval:\n      ${c.key}: false\n`)
    try {
      const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: e.v.env as Record<string, string>, name: 'claude-code' })
      try {
        const names = (await client.listTools()).tools.map((t) => t.name)
        assert.ok(!names.includes(c.off), `${c.off} is unlisted`)
        for (const kept of [c.on, 'approval.decide']) assert.ok(names.includes(kept), `${kept} stays listed`)
        const called = (await client.callTool({ name: c.off, arguments: c.params })) as Called
        assert.equal(called.isError, true)
        assert.match(called.content[0]!.text, /unknown tool/)
      } finally {
        await client.close()
      }
      const direct = await connectHello(operatorSocketPath(e.v.home), {
        version: VERSION,
        caller: { type: 'human', operatorId: 'a1', channel: { type: 'mcp', client: { name: 'claude-code', version: '0' } } },
      })
      try {
        const error = await direct.call(c.off, c.params).then(
          () => undefined,
          (err: { code: number; message: string }) => err,
        )
        assert.equal(error?.code, NOT_ALLOWED)
        assert.match(error!.message, new RegExp(c.key))
        // Another client name is refused too, with the switches on.
      } finally {
        direct.close()
      }
    } finally {
      await e.v.stop()
      rmSync(e.v.home, { recursive: true, force: true })
    }
  }
})
