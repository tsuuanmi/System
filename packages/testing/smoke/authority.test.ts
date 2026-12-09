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
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { connectMcp } from '../support/mcp.ts'
import { NOT_ALLOWED, VERSION, connect, connectHello, tableOf } from '../../host-protocol/src/index.ts'
import { operatorSocketPath, socketPath } from '../../host-protocol/src/socket.ts'
import { operations, type Services } from '../../host-protocol/src/operations.ts'
import { entryOf, repo, systemCli } from '../support/cli.ts'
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

test('through a real Host, an operator operation refuses a non-terminal CLI caller (ADR-0011) and accepts a terminal caller', {
  timeout: 120_000,
}, async () => {
  const piped = cli.run(['credentials', 'status', 'NO_SUCH_KEY'])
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

  const tty = cli.run(['credentials', 'status', 'NO_SUCH_KEY'], { terminal: true })
  assert.equal(tty.status, 1, 'key is not configured, but the Host answered')
  assert.match(tty.stdout, /NO_SUCH_KEY {2}not configured/)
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
      readFileSync(join(repo, 'packages', 'workflows', 'ship.yaml'), 'utf8').replace('params: { merge: true }', 'params: { ready: true }'),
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
    readFileSync(join(repo, 'packages', 'workflows', 'ship.yaml'), 'utf8').replace('params: { merge: true }', 'params: { ready: true }'),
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
      assert.deepEqual(await raw.call('approval.policy', {}), { heldWork: true, verifyAgain: true, releaseApprove: true, clients: ['claude-code'] })
    } finally {
      raw.close()
    }
    const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: h.env as Record<string, string>, name: 'claude-code' })
    try {
      const { tools } = await client.listTools()
      const decide = tools.find((t) => t.name === 'approval.decide')
      assert.ok(decide, 'approval.decide is listed')
      assert.equal(decide._meta?.['anthropic/requiresUserInteraction'], true)
      for (const op of [
        'workers.login',
        'workers.loginRemote',
        'workers.loginWait',
        'workers.recheck',
        'credentials.status',
        'credentials.set',
        'release.approve',
        'work.verifyAgain',
      ])
        assert.ok(!tools.some((t) => t.name === op), `${op} stays absent`)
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
