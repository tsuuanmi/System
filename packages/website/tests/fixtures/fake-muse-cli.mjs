#!/usr/bin/env node
// A stand-in for muse-cli: answers session-start, send and session-delete as the real one prints them,
// history --raw, and appends each call to calls.jsonl in the directory of the name it is started by, a symlink.
// `mode` of behave.json there says how to behave: ok (its history ends with a message the agent pushed of its own), auth, noreply, busy,
// gateway (the gateway fails the send with a 503),
// slow (a send that nothing stops ends by itself after two minutes, and appends that it did),
// refused (the gateway refuses the request), usage (the command refuses its arguments),
// 401/403 (the gateway refuses the login), 408/409/429 (a gateway timeout, conflict or Account limit),
// upgrade-429 (the gateway refuses the WebSocket connection with that HTTP status, as muse-cli words it),
// `remove` there says how a delete behaves: refused (409 each time), gateway (503 each time) or hangs.
// preamble (the first reply only announces the work; the answer comes as a later message) and unfinished (it never comes).
// says: the first reply is `text` of behave.json, and the texts of its list `later` come as later messages, one at each read of the history from the third;
// { "writing": text } in that list is the next message at that read, still being written; its `status`, if it has one, is given.
// `status` there is that of the first reply in the history, when it is not completed.
// `unread` there is a list with one entry for each read of the history from the first, the last for all that follow: 503 (the
// gateway answers so), connection (none is made), text (no JSON is printed), 401, 429 and 400 (as above), or ok.
// `locked` there makes a directory in the home that its owner may not write, with a file in it.
import { appendFileSync, chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
// The Python script started as muse-cli gives its own command line and its arguments on stdin, so no command line
// here holds the text.
const [sender, command, ...rest] = JSON.parse(readFileSync(0, 'utf8'))
const directory = dirname(process.argv[1])
const log = join(directory, 'calls.jsonl')
const { mode, remove, unread, locked, text, status, later: messages = [] } = JSON.parse(readFileSync(join(directory, 'behave.json'), 'utf8'))
const cookies = `${process.env.HOME}/.config/muse-cli/cookies.txt`
let cookie = null
try { cookie = { text: readFileSync(cookies, 'utf8'), mode: (statSync(cookies).mode & 0o777).toString(8) } } catch {}
appendFileSync(log, JSON.stringify({ command, rest, sender, home: process.env.HOME, cookie, processes: process.platform === 'linux' ? readdirSync('/proc').filter(name => /^\d+$/.test(name)).length : undefined, env: Object.keys(process.env).sort() }) + '\n')
if (mode === 'auth') { process.stderr.write('auth error: hatch_sess refused\n'); process.exit(2) }
if (['401', '403'].includes(mode)) { process.stderr.write(`gateway error: gateway status=${mode} payload='{"error":{"code":"unauthorized"}}'\n`); process.exit(3) }
// The mark of the Attempt, as `send` got it.
if (command === 'send') appendFileSync(join(directory, 'mark'), process.env.SYSTEM_ATTEMPT ?? '')
if (command === 'session-start') { console.log(JSON.stringify({ session_id: 'side-7', title: 'System' }, null, 2)); process.exit(0) }
const conflict = `gateway error: gateway status=409 payload='{"error":{"code":"conflict","message":"session has an active message and cannot be deleted"}}'\n`
if (command === 'session-delete' && mode === 'busy' && readFileSync(log, 'utf8').split('\n').filter(line => line.includes('"session-delete"')).length === 1) {
  process.stderr.write(conflict); process.exit(3)
}
if (command === 'session-delete' && remove === 'gateway') { process.stderr.write('gateway error: 503\n'); process.exit(3) }
if (command === 'session-delete' && remove === 'refused') { process.stderr.write(conflict); process.exit(3) }
// A delete that does not answer ends by itself after two minutes.
if (command === 'session-delete' && remove === 'hangs') await new Promise(resolve => setTimeout(resolve, 120_000))
if (command === 'session-delete') { console.log(JSON.stringify({ ok: true })); process.exit(0) }
const assistant = (seq, text, status = 'completed') => ({ seq, event_name: 'message.assistant', payload: { role: 'assistant', message_id: `m-${seq}`, display_text: text, ...(status ? { status } : {}) } })
const pushed = assistant(10, 'A message nobody asked for.')
pushed.payload.reply_to_message_id = pushed.payload.message_id
const reply = mode === 'says' ? text : `One idea from Muse; cookie ${cookie?.text.trim()} stays out.`
const preamble = 'Synthesizing the three reports on https://example.org…'
if (command === 'send' && locked) {
  const directory = join(process.env.HOME, '.cache')
  mkdirSync(directory)
  writeFileSync(join(directory, 'kept'), '')
  chmodSync(directory, 0o500)
}
if (command === 'history') {
  const reads = readFileSync(log, 'utf8').split('\n').filter(line => line.includes('"history"')).length
  const failure = unread?.[Math.min(reads, unread.length) - 1] ?? 'ok'
  if (failure === 'text') { console.log('Traceback'); process.exit(0) }
  if (failure !== 'ok') { process.stderr.write(failure === 'connection' ? 'gateway error: [Errno 111] Connection refused\n' : `gateway error: gateway status=${failure} payload='{}'\n`); process.exit(3) }
  const later = messages.slice(0, Math.max(0, reads - 2))
  const user = { seq: 8, event_name: 'message.user', payload: { role: 'user', content: 'the step' } }
  const events = mode === 'preamble' ? [user, assistant(9, preamble), reads < 2 ? assistant(10, 'One idea, half', null) : assistant(10, reply)]
    : mode === 'unfinished' ? [user, assistant(9, preamble), assistant(10, 'One idea, half', null)]
    : [user, assistant(9, reply, status), ...(mode === 'ok' ? [pushed] : []), ...later.filter((one, i) => typeof one === 'string' || i === later.length - 1).map((one, i) => typeof one === 'string' ? assistant(10 + i, one) : assistant(10 + i, one.writing, one.status ?? null))]
  console.log(JSON.stringify({ chat_events: events.reverse() })); process.exit(0)
}
if (command === 'send') {
  if (['408', '409', '429'].includes(mode)) { process.stderr.write(`gateway error: gateway status=${mode} payload='{"error":{"code":"unavailable"}}'\n`); process.exit(3) }
  if (mode === 'upgrade-429') { process.stderr.write(`gateway error: gateway status=429 payload={'error': "Muse's gateway refused the WebSocket connection (HTTP 429)."}\n`); process.exit(3) }
  if (mode === 'gateway') { process.stderr.write('gateway error: 503\n'); process.exit(3) }
  if (mode === 'refused') { process.stderr.write(`gateway error: gateway status=400 payload='{"error":{"code":"invalid"}}'\n`); process.exit(3) }
  if (mode === 'usage') { process.stderr.write('usage: muse-cli send [-h] text\nmuse-cli: error: unrecognized arguments: --thread\n'); process.exit(2) }
  if (mode === 'noreply') { console.log(JSON.stringify({ sent: true, stream: 's-1' })); process.exit(0) }
  if (mode === 'slow') { setTimeout(() => appendFileSync(log, JSON.stringify({ command: 'send ended by itself' }) + '\n'), 120_000); process.on('SIGTERM', () => process.exit(143)); }
  else { console.log(JSON.stringify({ sent: true, stream: 's-1', reply: { seq: 9, role: 'assistant', message_id: 'm-9', text: ['preamble', 'unfinished'].includes(mode) ? preamble : reply } }, null, 2)); process.exit(0) }
}
