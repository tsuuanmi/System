/**
 * `system mcp` serves only MCP 2026-07-28 (ADR-0034, Item mcpv2-2), through a real Host: a pinned client discovers it, calls `status` and hears
 * a Work end on a `subscriptions/listen`; a 2025 `initialize` is refused with -32022 naming the one era it serves.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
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

test('mcpv2-2: a client pinned to 2026-07-28 discovers system mcp, calls status and hears a Work end on a listen; a 2025 initialize is refused with -32022', async () => {
  const workflow = join(home, 'one.yaml')
  writeFileSync(workflow, 'schema: system.workflow/v1\nid: one\nversion: 1\nsteps:\n  - id: a\n    capabilities: [repo.write]\n    outputs: [out]\n')
  const made = cli.run(['task', 'new', '--text', 'FAKE:edit', '--repo', project, '--ref', 'dev', '--item', 'o-1'])
  assert.equal(made.status, 0, made.stderr)
  const submitted = cli.run(['work', 'submit', '--workflow', workflow, '--input', made.stdout.trim().split('\n').at(-1)!, '--no-run'])
  assert.equal(submitted.status, 0, submitted.stderr)
  const workId = submitted.stdout.trim()
  const uri = `system://work/${workId}`

  const heard: string[] = []
  const connected = await connectMcp({
    args: [entryOf(repo), 'mcp'],
    env: cli.env as Record<string, string>,
    name: 'mcp-2026',
    notifications: { 'notifications/resources/updated': (n) => heard.push(n.params!.uri) },
    listen: { resourceSubscriptions: [uri] },
  })
  client = connected.client
  assert.deepEqual(connected.subscription?.honoredFilter, { resourceSubscriptions: [uri] })

  // server/discover: the capabilities and the instructions.
  assert.equal(client.getDiscoverResult()?.supportedVersions.includes('2026-07-28'), true)
  assert.equal(client.getServerCapabilities()?.tools?.listChanged, true)
  assert.match(client.getInstructions() ?? '', /durable work control plane/)

  const status = await client.callTool({ name: 'status', arguments: { repository: project } })
  assert.notEqual(status.isError, true, JSON.stringify(status.content))
  assert.ok(status.structuredContent)

  assert.equal(cli.run(['work', 'run', workId]).status, 0)
  for (const end = Date.now() + 120_000; heard.length === 0 && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20))
  assert.equal(heard[0], uri)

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
  } finally {
    child.kill()
  }
})
