/**
 * MCP output and Item resources through a real Host and a real `system mcp` (ADR-0033 decision 5, Item itemf-7): every tool declares an
 * `outputSchema` and returns `structuredContent` that matches it; the Item resources are read, not subscribed (ADR-0035).
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { stringify } from 'yaml'
import { connectMcp, type McpClient } from '../support/mcp.ts'
import { entryOf, repo, systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-mcp-output', { SYSTEM_OPERATOR_ID: 'tester' })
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
  mkdirSync(join(project, '.system', 'items'), { recursive: true })
  writeFileSync(join(project, '.system', 'checks.yaml'), 'checks:\n  - name: ok\n    run: "true"\n')
  writeFileSync(join(project, 'README.md'), 'Aim: smoke test\n')
  writeFileSync(
    join(project, '.system', 'items', 'o-1.yaml'),
    stringify({
      id: 'o-1',
      title: 'Output',
      goal: 'Carry out o-1',
      anchors: [{ path: 'README.md', excerpt: 'Aim:' }],
      files: [{ path: 'README.md', why: 'smoke test' }],
      tests: [{ path: 'tests/o-1.test.ts', name: 'o-1' }],
      entryNone: 'smoke test',
      doneWhen: [{ text: 'it passes' }],
    }),
  )
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
  client = (await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'mcp-output' })).client
})

after(async () => {
  await client.close()
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('itemf-7: tools/list shows an outputSchema for every tool, and status_items returns structuredContent that matches it', async () => {
  const { tools } = await client.listTools()
  assert.ok(tools.length > 20)
  for (const tool of tools) assert.equal(tool.outputSchema?.type, 'object', `${tool.name} has no outputSchema`)
  // The SDK client validates structuredContent against the outputSchema it listed, and throws when it does not match.
  const result = await client.callTool({ name: 'status.items', arguments: { repository: project } })
  assert.notEqual(result.isError, true, JSON.stringify(result.content))
  const data = result.structuredContent as { items: { id: string }[] }
  assert.deepEqual(
    data.items.map((i) => i.id),
    ['o-1'],
  )
  assert.equal(JSON.stringify(JSON.parse((result.content as { text: string }[])[0]!.text)), JSON.stringify(data))
  const list = await client.callTool({ name: 'work.list', arguments: {} })
  assert.notEqual(list.isError, true, JSON.stringify(list.content))
  assert.ok(list.structuredContent)
})

test('itemf-7: the Item resources read', async () => {
  const { resourceTemplates } = await client.listResourceTemplates()
  assert.deepEqual(resourceTemplates.map((t) => t.uriTemplate).sort(), ['system://item/{repository}/{id}', 'system://items/{repository}', 'system://work/{id}'])
  const items = JSON.parse(((await client.readResource({ uri: `system://items/${project}` })).contents[0] as { text: string }).text)
  assert.equal(items.totals.items.todo, 1)
  const uri = `system://item/${project}/o-1`

  const made = cli.run(['task', 'new', '--text', 'FAKE:edit', '--repo', project, '--ref', 'dev', '--item', 'o-1'])
  assert.equal(made.status, 0, made.stderr)
  const wf = join(home, 'one.yaml')
  writeFileSync(wf, 'schema: system.workflow/v1\nid: one\nversion: 1\nsteps:\n  - id: a\n    capabilities: [repo.write]\n    outputs: [out]\n')
  const submitted = cli.run(['work', 'submit', '--workflow', wf, '--input', made.stdout.trim().split('\n').at(-1)!, '--no-run'])
  assert.equal(submitted.status, 0, submitted.stderr)
  const workId = submitted.stdout.trim()

  const item = JSON.parse(((await client.readResource({ uri })).contents[0] as { text: string }).text)
  assert.equal(item.item.id, 'o-1')
  assert.deepEqual(
    item.item.works.map((w: { id: string }) => w.id),
    [workId],
  )
})

test('mcpmeta-1: through a real Host, every listed tool has a title, an outputSchema and openWorldHint false, and idempotentHint is true for reads only unless the row says so', async () => {
  // The approval tools are listed to a client named in the profile's `approval.clients`.
  const approver = (await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'claude-code' })).client
  try {
    const { tools } = await approver.listTools()
    const names = tools.map((t) => t.name)
    for (const approval of ['approval.decide', 'work.verifyAgain', 'release.approve', 'workers.recheck', 'workers.loginRemote'])
      assert.ok(names.includes(approval), `${approval} is not listed`)
    for (const tool of tools) {
      const hints = tool.annotations
      assert.ok(typeof tool.title === 'string' && tool.title.length > 0, `${tool.name} has no title`)
      assert.equal(tool.outputSchema?.type, 'object', `${tool.name} has no outputSchema`)
      assert.equal(hints?.openWorldHint, false, `${tool.name} openWorldHint`)
      assert.equal(typeof hints?.idempotentHint, 'boolean', `${tool.name} idempotentHint`)
      // No row of the table is idempotent but a read, and the approval tools are writes.
      assert.equal(hints?.idempotentHint, hints?.readOnlyHint === true, `${tool.name} idempotentHint`)
    }
    assert.equal(tools.find((t) => t.name === 'work.verifyAgain')!.title, 'Work verify again')
  } finally {
    await approver.close()
  }
})
