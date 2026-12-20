/**
 * The two client routes offer the same operations. Both are driven as the child processes a caller starts: the MCP
 * server's tools/list and the command line's help, and both are compared with the table of `@system/api`.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { operationNames } from '@system/api'

const packages = join(import.meta.dirname, '..', '..')
const home = mkdtempSync(join(tmpdir(), 'system-sync-'))
const env = { PATH: process.env.PATH, SYSTEM_HOME: home }

function mcpTools(): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(packages, 'mcp', 'bin', 'mcp.ts')], { env, stdio: 'pipe' })
    const timer = setTimeout(() => (child.kill(), reject(new Error('no tools/list reply'))), 15_000)
    let out = ''
    child.stdout.on('data', (chunk) => {
      out += chunk
      for (const line of out.split('\n')) {
        if (!line.trim()) continue
        const message = JSON.parse(line)
        if (message.id === 2) {
          clearTimeout(timer)
          child.kill()
          resolve(message.result.tools.map((tool: { name: string }) => tool.name))
        }
      }
    })
    child.stderr.resume()
    const send = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'sync', version: '0' } } })
    send({ method: 'notifications/initialized' })
    send({ id: 2, method: 'tools/list' })
  })
}

function cliOperations(): string[] {
  const help = spawnSync(process.execPath, [join(packages, 'cli', 'bin', 'system.ts'), 'help'], { env, encoding: 'utf8' })
  assert.equal(help.status, 0, help.stderr)
  // `help` prints one operation per line, indented two spaces, the name first.
  return help.stdout.split('\n').flatMap((line) => (/^ {2}([a-z]+\.[A-Za-z]+) /.exec(line)?.[1] ?? []))
}

test('the MCP tools, the CLI operations and the table of @system/api are the same set', async (t) => {
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const tools = (await mcpTools()).map((name) => name.replace('_', '.')).sort()
  const commands = cliOperations().sort()
  const table = [...operationNames].sort()
  assert.deepEqual(tools, table, 'MCP tools differ from the table')
  assert.deepEqual(commands, table, 'CLI operations differ from the table')
})
