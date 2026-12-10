/**
 * The operator rule "no hardcoded names or paths" for the scripts that run by path: mcp-probe takes its protocol version from the server,
 * install.sh takes the Node it needs from the repository (scripts/node-bin.ts, `engines.node`) instead of a version of its own, and the upgrade
 * rehearsal names neither the repository's owner nor `/tmp`.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('mcp-probe holds no protocol version and sends the one the server names in -32022 data.supported', () => {
  const text = readFileSync('scripts/mcp-probe.mjs', 'utf8')
  assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}/)
  assert.doesNotMatch(text, /@modelcontextprotocol/)
  const key = 'io.modelcontextprotocol/protocolVersion'
  const server = `process.stdin.on('data', (d) => { for (const line of String(d).split('\\n').filter(Boolean)) { const m = JSON.parse(line); const v = m.params._meta['${key}']
    if (m.method === 'server/discover' && !/^\\d{4}-/.test(v)) console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32022, message: 'unsupported', data: { supported: ['2099-01-01'] } } }))
    else if (m.method === 'server/discover') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }))
    else console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'seen-' + v }] } })) } })`
  const run = spawnSync(process.execPath, ['scripts/mcp-probe.mjs', '--timeout', '10', '--', process.execPath, '-e', server], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /seen-2099-01-01/)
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
