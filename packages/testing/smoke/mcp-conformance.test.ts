/**
 * Item mcpv2-4 (ADR-0034 decision 5): the official MCP conformance suite checks the server `system mcp` serves, for 2026-07-28.
 * The suite has no stdio mode, so this serves the server factory of `@system/mcp` over the SDK v2 Streamable HTTP handler on 127.0.0.1
 * (a port the OS picks), with a real Host behind it. The HTTP code lives in this test only; `system mcp` itself serves stdio.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { after, before, test } from 'node:test'
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  originValidationResponse,
  type McpHttpHandler,
} from '@modelcontextprotocol/server'
import { createMcpServer, type McpSession } from '@system/mcp'
import { openCurrent } from '@system/host-protocol/client'
import { systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'

const cli = systemCli('system-mcp-conf', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const out = mkdtempSync(join(tmpdir(), 'system-mcp-conf-out-'))
let http: HttpServer
let handler: McpHttpHandler
const sessions: McpSession[] = []
let url = ''

/**
 * Scenarios of the suite that do not apply to this server: a capability it does not declare (it declares `tools` with `listChanged`, `resources: {}` and the
 * Tasks extension), or a fixture of the suite's reference server it has not. Each has its reason. The suite runs them and they fail; every other scenario must pass.
 */
const NOT_APPLICABLE: Record<string, string> = {
  'completion-complete': 'completions: the server declares no `completions` capability',
  'prompts-list': 'prompts: the server declares no `prompts` capability',
  'prompts-get-simple': 'prompts: the server declares no `prompts` capability',
  'prompts-get-with-args': 'prompts: the server declares no `prompts` capability',
  'prompts-get-embedded-resource': 'prompts: the server declares no `prompts` capability',
  'prompts-get-with-image': 'prompts: the server declares no `prompts` capability',
  // The suite's reference server serves fixed fixtures (tools `test_*`, resources `test://...`); System's tools are its operation table
  // and its resources are `system://...` (the tool contract is unchanged), so these scenarios call something it does not have.
  'tools-call-image': 'fixture tool test_image_content: System has no tool returning image content',
  'tools-call-audio': 'fixture tool test_audio_content: System has no tool returning audio content',
  'tools-call-embedded-resource': 'fixture tool test_embedded_resource: System has no tool returning an embedded resource',
  'tools-call-mixed-content': 'fixture tool test_multiple_content_types: System has no tool returning mixed content',
  'tools-call-with-progress': 'fixture tool test_tool_with_progress: System has no tool reporting progress',
  'resources-read-text': 'fixture resource test://static-text: System serves system:// resources only',
  'resources-read-binary': 'fixture resource test://static-binary: System serves system:// resources only',
  'resources-templates-read': 'fixture resource template test://template/{id}/data: System serves system:// resources only',
}

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), withFakes({ workers: ['repo.write'] }))
  await cli.start()
  handler = createMcpHandler(
    () => {
      const session = createMcpServer(home, (who, onCode) => openCurrent(home, who, { onCode }))
      sessions.push(session)
      return session.server
    },
    { legacy: 'reject' },
  )
  http = createServer((req, res) => {
    const rejected = (request: Request) =>
      hostHeaderValidationResponse(request, localhostAllowedHostnames()) ?? originValidationResponse(request, localhostAllowedOrigins())
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
      const body = chunks.length ? Buffer.concat(chunks) : undefined
      const aborted = new AbortController()
      res.on('close', () => aborted.abort())
      const request = new Request(`http://${req.headers.host}${req.url}`, {
        method: req.method,
        headers,
        ...(body && req.method !== 'GET' ? { body } : {}),
        signal: aborted.signal,
      })
      const response = rejected(request) ?? (await handler.fetch(request))
      res.writeHead(response.status, Object.fromEntries(response.headers))
      if (response.body) Readable.fromWeb(response.body as never).pipe(res)
      else res.end()
    })
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`
})

after(async () => {
  http?.closeAllConnections()
  await new Promise((resolve) => http?.close(resolve))
  await handler?.close()
  await Promise.all(sessions.map((s) => s.close()))
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
  rmSync(out, { recursive: true, force: true })
})

test("mcpv2-4: the MCP conformance suite for 2026-07-28 passes every scenario that applies to system's server over HTTP", { timeout: 600_000 }, async () => {
  const bin = join(import.meta.dirname, '..', 'node_modules', '@modelcontextprotocol', 'conformance', 'dist', 'index.js')
  const child = spawn(process.execPath, [bin, 'server', '--url', url, '--spec-version', '2026-07-28', '-o', out], { stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', (d) => (log += d))
  child.stderr.on('data', (d) => (log += d))
  const status = await new Promise((resolve) => child.on('close', resolve))
  const checks = readdirSync(out, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('checks.json'))
    .map((f) => ({
      // The suite names a result directory `server-<scenario>-<timestamp>`.
      scenario: f
        .split('/')[0]!
        .replace(/^server-/, '')
        .replace(/-\d{4}-\d\d-\d\dT[\d-]+Z$/, ''),
      checks: JSON.parse(readFileSync(join(out, f), 'utf8')) as { status: string; id: string; errorMessage?: string }[],
    }))
  const ran = new Set(checks.map((c) => c.scenario))
  // The suite runs them all; a listed one must still fail (so an entry goes stale the day the server serves its capability) and is not counted.
  for (const name of Object.keys(NOT_APPLICABLE)) {
    assert.ok(ran.has(name), `${name} is listed as not applicable but the suite did not run it`)
    assert.ok(
      checks.some((c) => c.scenario === name && c.checks.some((k) => k.status === 'FAILURE')),
      `${name} now passes: remove it from NOT_APPLICABLE`,
    )
  }
  const failed = checks
    .filter((c) => !(c.scenario in NOT_APPLICABLE))
    .flatMap((c) => c.checks.filter((k) => k.status === 'FAILURE').map((k) => `${c.scenario}: ${k.id}: ${k.errorMessage ?? ''}`))
  assert.deepEqual(failed, [])
  assert.equal(status, Object.keys(NOT_APPLICABLE).length > 0 ? 1 : 0, log)
})
