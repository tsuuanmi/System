/**
 * The operator rule "no hardcoded names or paths" for the scripts that run by path: mcp-probe asks the installed MCP SDK for its protocol version,
 * install.sh takes the Node it needs from the repository (scripts/node-bin.ts, `engines.node`) instead of a version of its own, and the upgrade
 * rehearsal names neither the repository's owner nor `/tmp`.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

test('mcp-probe sends the protocol version of the installed MCP SDK', async () => {
  const { LATEST_PROTOCOL_VERSION } = createRequire(`${process.cwd()}/packages/mcp/package.json`)('@modelcontextprotocol/server') as {
    LATEST_PROTOCOL_VERSION: string
  }
  const server =
    "process.stdin.once('data', (d) => { console.log(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: JSON.parse(d).params._meta['io.modelcontextprotocol/protocolVersion'] } })); setTimeout(() => process.exit(0), 50) })"
  const run = spawnSync(process.execPath, ['scripts/mcp-probe.mjs', '--timeout', '10', '--', process.execPath, '-e', server], { encoding: 'utf8' })
  assert.equal(run.status, 1)
  // The probe sends the SDK's own 2026-era version: a revision newer than the newest 2025 one the SDK exports.
  const sent = /"message":"(\d{4}-\d{2}-\d{2})"/.exec(run.stderr)?.[1]
  assert.ok(sent !== undefined && sent > LATEST_PROTOCOL_VERSION, run.stderr)
})

test('install.sh asks scripts/node-bin.ts for its Node and holds no Node version', () => {
  const text = readFileSync('scripts/install.sh', 'utf8')
  assert.match(text, /node-bin\.ts/)
  assert.doesNotMatch(text, /24\.9|-ge 24|a===24|a>24|v24\./)
})

test('upgrade-rehearsal.mjs names neither the repository owner nor /tmp', () => {
  const text = readFileSync('packages/install/bin/upgrade-rehearsal.mjs', 'utf8')
  assert.doesNotMatch(text, /tsuuanmi/)
  assert.doesNotMatch(text, /'\/tmp\//)
  assert.match(text, /tmpdir\(\)/)
})
