/** Item mcpappr-2: the hand-run probe that shows whether a client sends the MCP Tasks extension on tools/call. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'

const VERSION = '2026-07-28'
const meta = (extensions: Record<string, unknown> | undefined, version: string | null = VERSION) => ({
  ...(version === null ? {} : { 'io.modelcontextprotocol/protocolVersion': version }),
  'io.modelcontextprotocol/clientCapabilities': extensions === undefined ? {} : { extensions },
  'io.modelcontextprotocol/clientInfo': { name: 'probe-test', version: '9.9' },
})

/** Starts the probe, sends each request, and returns the answers by id plus the log's lines. */
async function drive(requests: { id: number; method: string; params?: Record<string, unknown> }[]) {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-tasks-probe-'))
  const log = join(dir, 'log.jsonl')
  const child = spawn(process.execPath, ['scripts/mcp-tasks-probe.mjs', '--log', log], { stdio: ['pipe', 'pipe', 'inherit'] })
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

test('mcpappr-2: the probe lists one tool with execution.taskSupport optional, and logs for each tools/call the client and whether it sent the Tasks extension', async () => {
  const tasks = { 'io.modelcontextprotocol/tasks': {} }
  const { answers, logged } = await drive([
    { id: 1, method: 'server/discover', params: { _meta: meta(undefined) } },
    { id: 2, method: 'tools/list', params: { _meta: meta(undefined) } },
    { id: 3, method: 'tools/call', params: { name: 'probe', arguments: {}, _meta: meta(tasks) } },
    { id: 4, method: 'tools/call', params: { name: 'probe', arguments: {}, _meta: meta(undefined) } },
  ])
  assert.equal(answers.get(1).error, undefined)
  const tools = answers.get(2).result.tools
  assert.equal(tools.length, 1)
  assert.equal(tools[0].execution.taskSupport, 'optional')
  for (const id of [3, 4]) {
    assert.equal(answers.get(id).error, undefined)
    assert.equal(answers.get(id).result.resultType, 'complete')
    assert.ok(Array.isArray(answers.get(id).result.content))
    assert.equal(answers.get(id).result.task, undefined)
  }
  assert.deepEqual(
    logged.map((l) => [l.method, l.client, l.tasks]),
    [
      ['server/discover', { name: 'probe-test', version: '9.9' }, false],
      ['tools/call', { name: 'probe-test', version: '9.9' }, true],
      ['tools/call', { name: 'probe-test', version: '9.9' }, false],
    ],
  )
})

test('mcpappr-2: the probe answers a request that names no protocol version with -32022 naming 2026-07-28', async () => {
  const { answers } = await drive([{ id: 1, method: 'server/discover', params: { _meta: meta(undefined, null) } }])
  assert.equal(answers.get(1).error.code, -32022)
  assert.deepEqual(answers.get(1).error.data.supported, [VERSION])
})
