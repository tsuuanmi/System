/** mcp-1: a long-lived `system mcp` outlives a Host restart: its next call reconnects and is sent again, with no error. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { stringify } from 'yaml'
import { connectMcp, type McpClient } from '../support/mcp.ts'
import { entryOf, repo, systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-mcprs', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
let client: McpClient
const FAKES = withFakes({ workers: ['repo.write', 'develop.implement', 'tier.standard'], verifiers: ['code.required-checks'], effects: ['git.publish'] })

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), FAKES)
  await cli.start()
  client = (await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'restart' })).client
})

after(async () => {
  await client.close()
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

async function tool(name: string, args: Record<string, unknown>): Promise<any> {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { text: string }[])[0]!.text
  assert.notEqual(result.isError, true, `${name}: ${text}`)
  return JSON.parse(text)
}

test('status and work.submit succeed at the first call after a Host restart, and the submit makes one Work', { timeout: 240_000 }, async () => {
  const project = realpathSync(mkdtempSync(join(home, 'project-')))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '-q', '-b', 'dev')
  writeFileSync(join(project, 'README.md'), 'Aim: a project\n')
  mkdirSync(join(project, '.system', 'items'), { recursive: true })
  writeFileSync(
    join(project, '.system', 'items', 'n-1.yaml'),
    stringify({
      id: 'n-1',
      title: 'Do the thing',
      goal: 'Carry out n-1',
      anchors: [{ path: 'README.md', excerpt: 'Aim:' }],
      files: [{ path: 'README.md', why: 'smoke test' }],
      tests: [{ path: 'tests/n-1.test.ts', name: 'n-1' }],
      entryNone: 'smoke test',
      doneWhen: [{ text: 'it passes' }],
    }),
  )
  git('add', '.')
  git('commit', '-qm', 'status')

  await tool('status', { repository: project, state: 'todo' })
  const { task } = await tool('task.new', { instructions: 'Carry out Item n-1', repository: project, ref: 'dev', item: 'n-1' })

  // A plain restart (SIGTERM, then start again), not an update: the MCP's connection is dead.
  await cli.start()
  await tool('status', { repository: project, state: 'todo' })

  const before = (await tool('work.list', {})).length
  await cli.start()
  const submitted = await tool('work.submit', { workflow: join(repo, 'packages', 'workflows', 'develop.yaml'), input: task })
  assert.match(submitted.id, /^work/)
  const list = await tool('work.list', {})
  assert.equal(list.length - before, 1)
})
