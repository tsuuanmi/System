/** The MCP server as a child process on stdio, against a fake Host on a real socket in a temporary home. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError, operationNames, operations, perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { connect } from './support/client.ts'

const SHA = 'a'.repeat(40)
const base = { repository: '/repo', commit: SHA, tree: SHA }

const handlers: Handlers = {
  status: () => { throw new ApiError('refused', 'not asked here') },
  'host.status': () => ({ ready: true, root: '/r', pid: 1, rows: [], slots: 1, unconfirmed: [], schedules: [], works: { total: 0, running: 0 } }),
  'todo.add': () => { throw new ApiError('refused', 'not asked here') },
  'todo.change': () => { throw new ApiError('refused', 'not asked here') },
  'work.submit': () => ({ work: 'work:1', status: 'running', base, key: 'k', duplicate: false }),
  'work.show': ({ work }) => {
    throw new ApiError('not_found', `no Work ${work}`)
  },
  'work.wait': ({ work }) => ({ id: work, status: 'running' }),
  'work.publish': () => { throw new ApiError('refused', 'no passed candidate') },
    'work.list': () => ({ works: [] }),
    'work.report': () => ({ works: { total: 0, byWorkflow: {}, byStatus: { succeeded: 0, failed: 0, running: 0 } }, pullRequests: { recorded: 0, open: 0, merged: 0, closed: 0, mergedWithoutRepair: 0, repairWorks: 0, repairsPerPullRequest: 0, unknown: [] }, acceptedOutcomes: { count: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, durationMs: 0, attempts: 0, attemptsWithoutUsage: 0, attemptsWithoutCost: 0 }, criteria: { declared: 0, met: 0, worksWithoutReport: 0 }, timeToMerge: { count: 0 }, failures: [], workers: [], schedules: [], scheduleDuration: { count: 0 }, replays: [] }),
  'worker.list': () => ({ workers: [] }),
  'account.list': () => ({ accounts: [] }),
  'artifact.read': () => ({ id: 'a', kind: 'text', bytes: 0, offset: 0, text: '', more: false }),
}

async function withHost(t: TestContext): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), 'system-mcp-'))
  const served = await serve(socketPath(home), (name, params) => perform(handlers, name, params))
  t.after(async () => {
    await served.close()
    rmSync(home, { recursive: true, force: true })
  })
  return home
}

test('initialize tells the client when to use System, which Workflow takes which work and how to read a Work, and tools/list describes every operation from the table', async (t) => {
  const c = await connect(t, await withHost(t))
  assert.equal(c.initialized.serverInfo.name, 'system')
  for (const phrase of ['work_wait', 'work_show', 'work_submit', 'artifact_read', 'unverified', 'not connected', 'system <operation>', 'asks how System is doing, call status first', 'no candidate and no Check', 'result names the Artifact']) assert.ok(c.initialized.instructions.includes(phrase), phrase)
  assert.match(c.initialized.instructions, /^Use System /, 'a client may show only the start, so the choice comes first')
  for (const workflow of operations['work.submit'].params.shape.workflow.unwrap().options) assert.match(c.initialized.instructions, new RegExp(`^- ${workflow}: \\S`, 'm'), `no line says which work goes to ${workflow}`)
  assert.ok(c.initialized.instructions.length <= 4096, `a client cuts instructions after 4096 characters; these have ${c.initialized.instructions.length}`)

  const { tools } = (await c.rpc('tools/list')).result
  assert.equal(tools.length, operationNames.length)
  for (const name of operationNames) {
    const tool = tools.find((candidate: any) => candidate.name === name.replace('.', '_'))
    assert.equal(tool.description, operations[name].summary)
    assert.equal(tool.annotations.readOnlyHint, operations[name].read, name)
    assert.ok(tool.outputSchema, name)
  }
  const submit = tools.find((tool: any) => tool.name === 'work_submit')
  assert.deepEqual(Object.keys(submit.inputSchema.properties).sort(), ['key', 'project', 'ref', 'replay', 'reports', 'repository', 'task', 'tier', 'workflow'])
  assert.deepEqual(submit.inputSchema.required.sort(), ['task'])
  for (const line of c.lines) assert.equal(JSON.parse(line).jsonrpc, '2.0', 'nothing but the protocol is written to stdout')
})

test("an operation the Host refuses comes back as an error in the tool's result, with the Host's message", async (t) => {
  const c = await connect(t, await withHost(t))
  const result = await c.call('work_show', { work: 'work:nope' })
  assert.equal(result.isError, true)
  assert.match(result.content[0].text, /no Work work:nope/)
})

test('with no Host running, a call says not connected and not to submit a new Work', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-mcp-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const c = await connect(t, home)
  const result = await c.call('work_show', { work: 'work:1' })
  assert.equal(result.isError, true)
  assert.match(result.content[0].text, /^not connected/)
  assert.match(result.content[0].text, /submit no new Work/i)
})
