/** Item mcpprobe-1: the hand-run probe that logs what a client offers (Tasks, elicitation) and answers one MRTR form elicitation. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'

const VERSION = '2026-07-28'
const meta = (extensions: Record<string, unknown> | undefined, version: string | null = VERSION, elicitation?: Record<string, unknown>) => ({
  ...(version === null ? {} : { 'io.modelcontextprotocol/protocolVersion': version }),
  'io.modelcontextprotocol/clientCapabilities': {
    ...(extensions === undefined ? {} : { extensions }),
    ...(elicitation === undefined ? {} : { elicitation }),
  },
  'io.modelcontextprotocol/clientInfo': { name: 'probe-test', version: '9.9' },
})

/** Starts the probe, sends each request, and returns the answers by id plus the log's lines. */
async function drive(requests: { id: number; method: string; params?: Record<string, unknown> }[]) {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-client-probe-'))
  const log = join(dir, 'log.jsonl')
  const child = spawn(process.execPath, ['scripts/mcp-client-probe.mjs', '--log', log], { stdio: ['pipe', 'pipe', 'inherit'] })
  try {
    const answers = new Map<number, any>()
    const lines = createInterface({ input: child.stdout })
    const done = new Promise<void>((resolve) => {
      lines.on('line', (line) => {
        const message = JSON.parse(line)
        answers.set(message.id, message)
        if (answers.size === requests.length) resolve()
      })
    })
    for (const r of requests) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...r })}\n`)
    await done
    const text = existsSync(log) ? readFileSync(log, 'utf8') : ''
    return {
      answers,
      logged: text
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    }
  } finally {
    child.kill()
    rmSync(dir, { recursive: true, force: true })
  }
}

test('mcpprobe-1: the probe logs clientInfo, protocol version, Tasks and declared elicitation modes for server/discover and tools/call', async () => {
  const tasks = { 'io.modelcontextprotocol/tasks': {} }
  const { answers, logged } = await drive([
    { id: 1, method: 'server/discover', params: { _meta: meta(undefined, VERSION, { form: {}, url: {} }) } },
    { id: 2, method: 'tools/list', params: { _meta: meta(undefined) } },
    { id: 3, method: 'tools/call', params: { name: 'probe', arguments: {}, _meta: meta(tasks, VERSION, { form: {} }) } },
    { id: 4, method: 'tools/call', params: { name: 'probe', arguments: {}, _meta: meta(undefined) } },
  ])
  assert.equal(answers.get(1).error, undefined)
  const tools = answers.get(2).result.tools
  assert.deepEqual(
    tools.map((t: any) => t.name),
    ['probe', 'probe_confirm'],
  )
  assert.equal(tools[0].execution.taskSupport, 'optional')
  for (const id of [3, 4]) {
    assert.equal(answers.get(id).result.resultType, 'complete')
    assert.equal(answers.get(id).result.task, undefined)
  }
  const c = { name: 'probe-test', version: '9.9' }
  assert.deepEqual(
    logged.map((l) => [l.method, l.client, l.protocolVersion, l.tasks, l.elicitation]),
    [
      ['server/discover', c, VERSION, false, { form: true, url: true }],
      ['tools/call', c, VERSION, true, { form: true, url: false }],
      ['tools/call', c, VERSION, false, { form: false, url: false }],
    ],
  )
})

test('mcpprobe-1: probe_confirm answers input_required with a form elicitation, and a retry with inputResponses logs the action and completes', async () => {
  const call = (id: number, extra: Record<string, unknown>) => ({
    id,
    method: 'tools/call',
    params: { name: 'probe_confirm', arguments: {}, _meta: meta(undefined, VERSION, { form: {} }), ...extra },
  })
  const first = await drive([call(1, {})])
  const r = first.answers.get(1).result
  assert.equal(r.resultType, 'input_required')
  assert.equal(r.task, undefined)
  const keys: string[] = Object.keys(r.inputRequests)
  assert.equal(keys.length, 1)
  const key = keys[0] as string
  const req = r.inputRequests[key]
  assert.equal(req.method, 'elicitation/create')
  assert.equal(req.params.mode, 'form')
  // A required string enum and an optional boolean with a default: Claude Code 2.1.341 over --remote-control showed a required boolean
  // without a default as "not set" with no control to set it, and a defaulted one could not be changed (operator, 2026-12-10).
  const schema = req.params.requestedSchema
  assert.deepEqual(schema.properties.decision, { type: 'string', title: 'Decision', enum: ['approve', 'deny'] })
  assert.deepEqual(schema.properties.confirm, { type: 'boolean', title: 'Confirm', default: false })
  assert.deepEqual(schema.required, ['decision'])
  assert.equal(typeof r.requestState, 'string')
  const retry = await drive([
    call(1, {}),
    call(2, { inputResponses: { [key]: { action: 'accept', content: { decision: 'approve', confirm: true } } }, requestState: r.requestState }),
  ])
  assert.equal(retry.answers.get(2).result.resultType, 'complete')
  assert.equal(retry.answers.get(2).result.task, undefined)
  const last = retry.logged[retry.logged.length - 1]
  assert.deepEqual(last.inputResponse, { action: 'accept', content: { decision: 'approve', confirm: true } })
})

test('mcpprobe-1: the probe answers a request that names no protocol version with -32022 naming 2026-07-28', async () => {
  const { answers } = await drive([{ id: 1, method: 'server/discover', params: { _meta: meta(undefined, null) } }])
  assert.equal(answers.get(1).error.code, -32022)
  assert.deepEqual(answers.get(1).error.data.supported, [VERSION])
})
