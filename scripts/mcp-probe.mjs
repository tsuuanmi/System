#!/usr/bin/env node
// The `mcp` afterInstall check of .system/checks.yaml (Item fl-6): start an MCP server over stdio, send `server/discover`
// and `tools/list` (MCP 2026 era, ADR-0034), and exit 0 only when the server lists at least one tool. Plain Node, no dependency.
//   node scripts/mcp-probe.mjs [--timeout <seconds, default 30>] -- <command> [args...]
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'

// The protocol version the installed MCP SDK v2 (the one @system/mcp serves with) speaks in the 2026 era. The SDK does not export the list of
// modern versions from its entry, only from the shared chunk that entry imports, under a minified name; the probe finds it there as the list of
// revisions newer than the SDK's LATEST_PROTOCOL_VERSION (the newest 2025 one). No fallback: a checkout without the SDK, or an SDK that moved
// the list, fails the probe loudly.
const entry = createRequire(join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'mcp', 'package.json')).resolve('@modelcontextprotocol/server')
const esm = entry.replace(/\.cjs$/, '.mjs')
const sdk = await import(pathToFileURL(esm).href)
const chunk = /from "(\.\/src-[^"]+\.mjs)"/.exec(readFileSync(esm, 'utf8'))?.[1]
const modern = Object.values(await import(pathToFileURL(join(dirname(esm), chunk ?? 'missing-sdk-chunk.mjs')).href)).find(
  (value) =>
    Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v > sdk.LATEST_PROTOCOL_VERSION),
)
const protocolVersion = modern?.[0]
if (protocolVersion === undefined) throw new Error('the installed MCP SDK lists no 2026-era protocol version')
const meta = {
  [sdk.PROTOCOL_VERSION_META_KEY]: protocolVersion,
  [sdk.CLIENT_CAPABILITIES_META_KEY]: {},
  [sdk.CLIENT_INFO_META_KEY]: { name: 'mcp-probe', version: '0' },
}

const argv = process.argv.slice(2)
const split = argv.indexOf('--')
const options = split < 0 ? argv : argv.slice(0, split)
const command = split < 0 ? [] : argv.slice(split + 1)
const t = options.indexOf('--timeout')
const timeout = t >= 0 ? Number(options[t + 1]) : 30
if (command.length === 0 || !(timeout > 0)) {
  console.error('usage: mcp-probe.mjs [--timeout <seconds>] -- <command> [args...]')
  process.exit(2)
}

const fail = (message) => {
  console.error(`mcp-probe: ${message}`)
  child.kill('SIGKILL')
  process.exit(1)
}
const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] })
child.on('error', (error) => fail(`could not start ${command.join(' ')}: ${error.message}`))
child.on('exit', (code, signal) => fail(`${command.join(' ')} exited (${code ?? signal}) before answering`))
child.stdin.on('error', () => {})
const timer = setTimeout(() => fail(`timed out after ${timeout} s waiting for ${waiting}`), timeout * 1000)
const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

let waiting = 'server/discover'
send({ id: 1, method: 'server/discover', params: { _meta: meta } })
for await (const line of createInterface({ input: child.stdout })) {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    continue
  }
  if (message.error) fail(`${waiting} was refused: ${JSON.stringify(message.error)}`)
  if (message.id === 1 && waiting === 'server/discover') {
    waiting = 'tools/list'
    send({ id: 2, method: 'tools/list', params: { _meta: meta } })
  } else if (message.id === 2) {
    const tools = message.result?.tools
    if (!Array.isArray(tools) || tools.length === 0) fail('tools/list answered with no tool')
    clearTimeout(timer)
    console.log(
      `mcp-probe: ${tools.length} tool${tools.length === 1 ? '' : 's'} listed (${tools
        .slice(0, 3)
        .map((x) => x.name)
        .join(', ')}${tools.length > 3 ? ', ...' : ''})`,
    )
    child.removeAllListeners('exit')
    child.kill()
    process.exit(0)
  }
}
