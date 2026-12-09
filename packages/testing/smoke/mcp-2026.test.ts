/**
 * `system mcp` serves only MCP 2026-07-28 (ADR-0034, Item mcpv2-2), through a real Host: a pinned client discovers it, calls `status`; a 2025 `initialize` is refused
 * with -32022 naming the one era it serves. `system mcp` serves no resource subscriptions and tells a session with no version to reconnect (ADR-0035, Item mcpexec-1).
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { VERSION, connect } from '../../host-protocol/src/index.ts'
import { socketPath } from '../../host-protocol/src/socket.ts'
import { connectMcp, type McpClient } from '../support/mcp.ts'
import { entryOf, repo, systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-mcp-2026', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
let project = ''
let client: McpClient

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), withFakes({ workers: ['repo.write'] }))
  await cli.start()
  project = realpathSync(mkdtempSync(join(home, 'repo-')))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '--quiet', '-b', 'dev')
  mkdirSync(join(project, '.system'))
  writeFileSync(join(project, '.system', 'checks.yaml'), 'checks:\n  - name: ok\n    run: "true"\n')
  writeFileSync(join(project, 'STATUS.md'), '# P\n\nAim: smoke test\n\n## Items\n\n- [ ] o-1 Output `STATUS.md`: "Aim:"\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
})

after(async () => {
  await client?.close()
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('mcpv2-2: a client pinned to 2026-07-28 discovers system mcp and calls status; a 2025 initialize is refused with -32022', async () => {
  const connected = await connectMcp({
    args: [entryOf(repo), 'mcp'],
    env: cli.env as Record<string, string>,
    name: 'mcp-2026',
    listen: { toolsListChanged: true },
  })
  client = connected.client
  assert.deepEqual(connected.subscription?.honoredFilter, { toolsListChanged: true })

  // server/discover: the capabilities and the instructions.
  assert.equal(client.getDiscoverResult()?.supportedVersions.includes('2026-07-28'), true)
  assert.equal(client.getServerCapabilities()?.tools?.listChanged, true)
  assert.match(client.getInstructions() ?? '', /durable work control plane/)

  const status = await client.callTool({ name: 'status', arguments: { repository: project } })
  assert.notEqual(status.isError, true, JSON.stringify(status.content))
  assert.ok(status.structuredContent)

  // A 2025 initialize line: -32022, and the one revision served.
  const child = spawn(process.execPath, [entryOf(repo), 'mcp'], { env: cli.env as Record<string, string>, stdio: ['pipe', 'pipe', 'ignore'] })
  try {
    const answer = new Promise<any>((resolve, reject) => {
      createInterface({ input: child.stdout }).once('line', (line) => resolve(JSON.parse(line)))
      child.once('error', reject)
    })
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '0' } } })}\n`,
    )
    const reply = await answer
    assert.equal(reply.error.code, -32022)
    assert.deepEqual(reply.error.data.supported, ['2026-07-28'])
    assert.match(reply.error.message, /\/mcp/)
  } finally {
    child.kill()
  }
})

test('mcpexec-1: through a real Host, a request naming no protocol version gets -32022 telling the session to reconnect, and a listen naming a resource is refused while a toolsListChanged listen is acknowledged', async () => {
  const child = spawn(process.execPath, [entryOf(repo), 'mcp'], { env: cli.env as Record<string, string>, stdio: ['pipe', 'pipe', 'ignore'] })
  try {
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const next = async () => JSON.parse((await lines.next()).value as string)
    const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`)
    send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    const reply = await next()
    assert.equal(reply.id, 1)
    assert.equal(reply.error.code, -32022)
    assert.deepEqual(reply.error.data.supported, ['2026-07-28'])
    assert.match(reply.error.message, /\/mcp/)
  } finally {
    child.kill()
  }

  const refused = await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'mcp-refused' })
  try {
    assert.equal(refused.client.getServerCapabilities()?.resources?.subscribe, undefined)
    await assert.rejects(refused.client.listen({ resourceSubscriptions: ['system://work/work:x'] }), (error: any) => {
      assert.equal(error.code, -32602)
      assert.match(error.message, /no resource subscriptions/)
      return true
    })
    await assert.rejects(refused.client.listen({ toolsListChanged: true, resourceSubscriptions: ['system://work/work:x'] }), /no resource subscriptions/)
    const listen = await refused.client.listen({ toolsListChanged: true })
    assert.deepEqual(listen.honoredFilter, { toolsListChanged: true })
    await listen.close()
  } finally {
    await refused.client.close()
  }
})

test('mcpexec-2: through a real Host, system mcp lists no work_watch or work_unwatch tool, and the Host refuses work.watch as an unknown method', async () => {
  const connected = await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'mcp-tools' })
  const names = await connected.client
    .listTools()
    .then((listed) => listed.tools.map((tool) => tool.name))
    .finally(() => connected.client.close())
  assert.ok(names.includes('work.events'), 'the tools are listed')
  assert.deepEqual(
    names.filter((name) => /^work[._](watch|unwatch)$/.test(name)),
    [],
  )

  const socket = await connect(socketPath(cli.home))
  try {
    await socket.call('host.hello', { version: VERSION, caller: { type: 'agent', operatorId: 'a1' } })
    for (const method of ['work.watch', 'work.unwatch']) {
      await assert.rejects(socket.call(method, { workId: 'work:none' }), (error: { code: number }) => error.code === -32601)
    }
  } finally {
    socket.close()
  }
})

test('mcpappr-1: through a real system mcp, the instructions name the skill item-line and no path under .agents/skills/', async () => {
  const instructions = client.getInstructions() ?? ''
  assert.match(instructions, /skill `item-line`/)
  assert.match(instructions, /~\/\.claude\/skills\/item-line/)
  assert.doesNotMatch(instructions, /\.agents\/skills\//)
})
