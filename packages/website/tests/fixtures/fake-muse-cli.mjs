#!/usr/bin/env node
// A stand-in for muse-cli: answers session-start, send and session-delete as the real one prints them,
// and appends each call to $MUSE_FAKE_LOG. MUSE_FAKE says how to behave: ok, auth, noreply, slow, gateway, busy.
import { appendFileSync, readFileSync, statSync } from 'node:fs'
const [command, ...rest] = process.argv.slice(2)
const mode = process.env.MUSE_FAKE ?? 'ok'
const cookies = `${process.env.HOME}/.config/muse-cli/cookies.txt`
let cookie = null
try { cookie = { text: readFileSync(cookies, 'utf8'), mode: (statSync(cookies).mode & 0o777).toString(8) } } catch {}
appendFileSync(process.env.MUSE_FAKE_LOG, JSON.stringify({ command, rest, home: process.env.HOME, cookie, env: Object.keys(process.env).sort() }) + '\n')
if (mode === 'auth') { process.stderr.write('auth error: hatch_sess refused\n'); process.exit(2) }
if (command === 'session-start') { console.log(JSON.stringify({ session_id: 'side-7', title: 'System' }, null, 2)); process.exit(0) }
if (command === 'session-delete' && mode === 'busy' && readFileSync(process.env.MUSE_FAKE_LOG, 'utf8').split('\n').filter(line => line.includes('"session-delete"')).length === 1) {
  process.stderr.write(`gateway error: gateway status=409 payload='{"error":{"code":"conflict","message":"session has an active message and cannot be deleted"}}'\n`); process.exit(3)
}
if (command === 'session-delete') { console.log(JSON.stringify({ ok: true })); process.exit(0) }
if (command === 'send') {
  if (mode === 'gateway') { process.stderr.write('gateway error: 503\n'); process.exit(3) }
  if (mode === 'noreply') { console.log(JSON.stringify({ sent: true, stream: 's-1' })); process.exit(0) }
  if (mode === 'slow') { setTimeout(() => {}, 60_000); process.on('SIGTERM', () => process.exit(143)); }
  else { console.log(JSON.stringify({ sent: true, stream: 's-1', reply: { seq: 9, role: 'assistant', message_id: 'm-9', text: `One idea from Muse; cookie ${cookie?.text.trim()} stays out.` } }, null, 2)); process.exit(0) }
}
