/** ms-2: MCP `artifact.confirm` stores a `confirmation@1`; `intent.new` with `settledByOperator` marks an Intent; `work report` counts both as operator acts, through a real Host. */
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { Client } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import { StdioClientTransport } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js'
import { entryOf, repo, systemCli } from '../support/cli.ts'

const cli = systemCli('system-confirm', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const client = new Client({ name: 'confirm', version: '0' })

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  await cli.start()
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string> }))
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
  const out = JSON.parse(ran.stdout)
  return out.envelope ?? out
}
const headline = () => {
  const ran = cli.run(['work', 'report', '--since', '2000-01-01'])
  assert.equal(ran.status, 0, ran.stderr)
  return JSON.parse(ran.stdout).headline
}

test('artifact.confirm stores a confirmation@1 and the report counts it, with a settled Intent and not an unsettled one', async () => {
  assert.deepEqual(headline().parts, { intentsSettled: 0, confirmations: 0, releases: 0, humanTouches: 0 })
  const settled = (await ok('intent.new', { title: 'Settled', body: 'x', settledByOperator: true })).intent as string
  assert.equal(shown(settled).content.settledBy, 'operator')
  const plain = (await ok('intent.new', { title: 'Plain', body: 'x' })).intent as string
  assert.equal(shown(plain).content.settledBy, undefined)

  const confirmed = await ok('artifact.confirm', { subject: settled, note: 'labelled set checked', date: '2026-11-17' })
  const envelope = shown(confirmed.confirmation)
  assert.equal(envelope.kind, 'confirmation')
  assert.deepEqual(envelope.content, { subject: settled, by: 'operator', date: '2026-11-17', note: 'labelled set checked' })
  assert.equal((await call('artifact.confirm', { subject: `sha256:${'0'.repeat(64)}`, note: 'x' })).failed, true, 'an unknown Artifact is refused')

  assert.equal(shown((await ok('artifact.confirm', { subject: plain, note: 'second' })).confirmation).kind, 'confirmation')

  // The unsettled Intent is not counted; the confirmation dated 2026-11-17 and the one made now are.
  assert.deepEqual(headline(), {
    itemsMerged: 0,
    parts: { intentsSettled: 1, confirmations: 2, releases: 0, humanTouches: 0 },
    operatorActs: 3,
    itemsPerAct: 0,
    releasesByCaller: 0,
  })
  const before = JSON.parse(cli.run(['work', 'report', '--since', '2000-01-01', '--until', '2001-01-01']).stdout).headline
  assert.equal(before.operatorActs, 0, 'acts outside the range are not counted')
})
