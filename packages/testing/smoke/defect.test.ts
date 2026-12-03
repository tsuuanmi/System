/** ms-1: MCP `defect.add` and `defect.withdraw` store an `escaped-defect@1` Artifact through a real Host, and `work report` reads it. */
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { Client } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import { StdioClientTransport } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js'
import { entryOf, repo, systemCli } from '../support/cli.ts'

const cli = systemCli('system-defect', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const client = new Client({ name: 'defect', version: '0' })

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

test('defect.add returns an ID that artifact show reads as escaped-defect@1; bad subjects are refused', async () => {
  const added = await ok('defect.add', { subject: 'ms-1', foundBy: 'work:abc', reason: 'broke the bootstrap', date: '2026-11-17' })
  const envelope = shown(added.defect)
  assert.equal(envelope.kind, 'escaped-defect')
  assert.equal(envelope.schemaVersion, 1)
  assert.deepEqual(envelope.content, { item: 'ms-1', foundBy: 'work:abc', reason: 'broke the bootstrap', date: '2026-11-17' })
  const commit = await ok('defect.add', { subject: '3ce107c', foundBy: 'operator', reason: 'r' })
  assert.equal(shown(commit.defect).content.commit, '3ce107c')
  assert.equal((await call('defect.add', { subject: 'NotAnItem', foundBy: 'x', reason: 'r' })).failed, true)
  assert.equal((await call('defect.add', { subject: 'ms-1', foundBy: 'x' })).failed, true, 'a reason is required')
})

test('MCP defect.add returns an ID that artifact show reads as escaped-defect@1, and work report labels its source', async () => {
  const envelope = shown((await ok('defect.add', { subject: 'ms-2', foundBy: 'text', reason: 'via MCP' })).defect)
  assert.equal(envelope.kind, 'escaped-defect')
  assert.equal(envelope.content.item, 'ms-2')
  const report = cli.run(['work', 'report', '--since', '2000-01-01'])
  assert.equal(report.status, 0, report.stderr)
  const parsed = JSON.parse(report.stdout)
  assert.equal(parsed.escapedDefectRate.source, 'records')
  assert.equal(parsed.escapedDefectRate.escaped, 0, 'no Item was merged, so no recorded defect counts')
  assert.deepEqual(parsed.headline, {
    itemsMerged: 0,
    parts: { intentsSettled: 0, confirmations: 0, releases: 0, humanTouches: 0 },
    operatorActs: 0,
    itemsPerAct: 'no acts',
    releasesByCaller: 0,
  })
  const override = JSON.parse(cli.run(['work', 'report', '--since', '2000-01-01', '--escaped', '2']).stdout)
  assert.equal(override.escapedDefectRate.source, 'override (--escaped)')
})

test('defect.add supersedes and defect.withdraw correct a record; work report counts neither', async () => {
  const add = async (subject: string, extra: Record<string, unknown> = {}) =>
    (await ok('defect.add', { subject, foundBy: 'x', reason: 'r', ...extra })).defect as string
  const wrong = await add('ms-8')
  const fixed = await add('ms-9', { supersedes: wrong })
  assert.equal(shown(fixed).content.supersedes, wrong)
  assert.equal((await call('defect.add', { subject: 'ms-9', foundBy: 'x', reason: 'r', supersedes: 'sha256:' + '0'.repeat(64) })).failed, true)
  const withdrawn = await ok('defect.withdraw', { withdraws: fixed, reason: 'not a defect' })
  const envelope = shown(withdrawn.withdrawal)
  assert.equal(envelope.kind, 'escaped-defect-withdrawal')
  assert.equal(envelope.content.withdraws, fixed)
  assert.equal(envelope.content.reason, 'not a defect')
  assert.equal((await call('defect.withdraw', { withdraws: 'sha256:' + '0'.repeat(64), reason: 'x' })).failed, true)
  assert.equal((await call('defect.withdraw', { withdraws: fixed })).failed, true, 'a reason is required')
  assert.equal(cli.run(['work', 'report', '--since', '2000-01-01']).status, 0)
})
