/** in-1: MCP `intent_new` stores an `intent@1` Artifact through a real Host. */
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { connectMcp, type McpClient } from '../support/mcp.ts'
import { entryOf, repo, systemCli } from '../support/cli.ts'

const cli = systemCli('system-intent', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
let client: McpClient
const BODY = '## Outcome\nA\n\n## Why\nB\n\n## Constraints\nC\n\n## Out of scope\nD\n'

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  await cli.start()
  client = (await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'intent' })).client
})

after(async () => {
  await client.close()
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

const call = async (name: string, args: Record<string, unknown>) => {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { text: string }[])[0]!.text
  return { failed: result.isError === true, text }
}
/** A tool call that must succeed: its JSON result. */
const ok = async (name: string, args: Record<string, unknown>) => {
  const done = await call(name, args)
  assert.equal(done.failed, false, done.text)
  return JSON.parse(done.text)
}

const shown = (id: string) => {
  const ran = cli.run(['artifact', 'show', id])
  assert.equal(ran.status, 0, ran.stderr)
  return JSON.parse(ran.stdout)
}

test('intent.new returns an ID that artifact show reads as intent@1; supersedes is checked and a body is required', async () => {
  const id = (await ok('intent.new', { title: 'First', body: BODY })).intent as string
  const envelope = shown(id).envelope ?? shown(id)
  assert.equal(envelope.kind, 'intent')
  assert.equal(envelope.schemaVersion, 1)
  assert.deepEqual(envelope.content, { title: 'First', body: BODY })

  const second = (await ok('intent.new', { title: 'Second', body: 'Short.', supersedes: id })).intent as string
  assert.equal((shown(second).envelope ?? shown(second)).content.supersedes, id)

  assert.equal((await call('intent.new', { title: 'Bad', body: 'x', supersedes: `sha256:${'0'.repeat(64)}` })).failed, true)
  assert.equal((await call('intent.new', { title: 'Bad' })).failed, true, 'a body is required')
})

test('MCP intent_new (the tool intent.new) returns an ID that artifact show reads as intent@1', async () => {
  const result = await client.callTool({ name: 'intent.new', arguments: { title: 'Via MCP', body: BODY } })
  const text = (result.content as { text: string }[])[0]!.text
  assert.notEqual(result.isError, true, text)
  const { intent } = JSON.parse(text)
  const envelope = shown(intent).envelope ?? shown(intent)
  assert.equal(envelope.kind, 'intent')
  assert.deepEqual(envelope.content, { title: 'Via MCP', body: BODY })
})
