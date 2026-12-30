#!/usr/bin/env node
// A stand-in for muse-cli: answers session-start, send and session-delete as the real one prints them,
// history --raw, and appends each call to calls.jsonl in the directory of the name it is started by, a symlink.
// A test may call its `answer` in its own process instead of starting it.
// `mode` of behave.json there says how to behave: ok (its history ends with a message the agent pushed of its own), auth, noreply, busy,
// gateway (the gateway fails the send with a 503),
// slow (the send hangs: a call that hangs and that nothing stops ends after two minutes, and appends that it did),
// refused (the gateway refuses the request), usage (the command refuses its arguments),
// 401/403 (the gateway refuses the login), 408/409/429 (a gateway timeout, conflict or Account limit),
// echo (the send fails with a long last line that holds the login),
// upgrade-429 (the gateway refuses the WebSocket connection with that HTTP status, as muse-cli words it),
// `remove` there says how a delete behaves: refused (409 each time), gateway (503 each time) or hangs.
// says: the first reply is `text` of behave.json, and the texts of its list `later` come as later messages, one at each read of the history from the third;
// { "writing": text } in that list is the next message at that read, still being written; its `status`, if it has one, is given.
// `status` there is that of the first reply in the history, when it is not completed.
// `unread` there is a list with one entry for each read of the history from the first, the last for all that follow: 503 (the
// gateway answers so), connection (none is made), text (no JSON is printed), 401, 429 and 400 (as above), or ok.
// `locked` there makes a directory in the home that its owner may not write, with a file in it.
import { appendFileSync, chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const failed = (stderr, code = 3) => ({ code, stdout: '', stderr })
const printed = (value) => ({ code: 0, stdout: `${JSON.stringify(value, null, 2)}\n`, stderr: '' })
const refusal = (status, error) => failed(`gateway error: gateway status=${status} payload='${JSON.stringify({ error })}'\n`)
const assistant = (seq, text, status = 'completed') => ({
  seq,
  event_name: 'message.assistant',
  payload: { role: 'assistant', message_id: `m-${seq}`, display_text: text, ...(status ? { status } : {}) },
})

/** Logs one call and gives its exit status and output; `hangs` says that it gives them only when nothing stopped it for two minutes. */
export function answer(directory, [sender, command, ...rest], env) {
  const log = join(directory, 'calls.jsonl')
  const { mode, remove, unread, locked, text, status, later: messages = [] } = JSON.parse(readFileSync(join(directory, 'behave.json'), 'utf8'))
  const cookies = `${env.HOME}/.config/muse-cli/cookies.txt`
  let cookie = null
  try {
    cookie = { text: readFileSync(cookies, 'utf8'), mode: (statSync(cookies).mode & 0o777).toString(8) }
  } catch {}
  appendFileSync(
    log,
    JSON.stringify({
      command,
      rest,
      sender,
      home: env.HOME,
      cookie,
      processes: process.platform === 'linux' ? readdirSync('/proc').filter((name) => /^\d+$/.test(name)).length : undefined,
      env: Object.keys(env).sort(),
    }) + '\n',
  )
  const times = readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line.includes(`"${command}"`)).length
  if (mode === 'auth') return failed('auth error: hatch_sess refused\n', 2)
  // A whole line as muse-cli prints it for a token it did not get.
  if (mode.startsWith('auth error: ')) return failed(`${mode}\n`, 2)
  if (['401', '403'].includes(mode)) return refusal(mode, { code: 'unauthorized' })
  if (command === 'session-start') return printed({ session_id: 'side-7', title: 'System' })
  if (command === 'session-delete') {
    if (remove === 'gateway') return failed('gateway error: 503\n')
    if (remove === 'refused' || (mode === 'busy' && times === 1))
      return refusal(409, { code: 'conflict', message: 'session has an active message and cannot be deleted' })
    return { ...printed({ ok: true }), hangs: remove === 'hangs' }
  }
  const reply = mode === 'says' ? text : `One idea from Muse; cookie ${cookie?.text.trim()} stays out.`
  if (command === 'history') {
    const failure = unread?.[Math.min(times, unread.length) - 1] ?? 'ok'
    if (failure === 'text') return { code: 0, stdout: 'Traceback\n', stderr: '' }
    if (failure === 'connection') return failed('gateway error: [Errno 111] Connection refused\n')
    if (failure.startsWith('auth error: ')) return failed(`${failure}\n`, 2)
    if (failure !== 'ok') return refusal(failure)
    const later = messages.slice(0, Math.max(0, times - 2))
    const pushed = assistant(10, 'A message nobody asked for.')
    pushed.payload.reply_to_message_id = pushed.payload.message_id
    const events = [
      { seq: 8, event_name: 'message.user', payload: { role: 'user', content: 'the step' } },
      assistant(9, reply, status),
      ...(mode === 'ok' ? [pushed] : []),
      ...later
        .filter((one, i) => typeof one === 'string' || i === later.length - 1)
        .map((one, i) => (typeof one === 'string' ? assistant(10 + i, one) : assistant(10 + i, one.writing, one.status ?? null))),
    ]
    return printed({ chat_events: events.reverse() })
  }
  if (command !== 'send') return failed(`usage: muse-cli\nmuse-cli: error: invalid choice: '${command}'\n`, 2)
  // The mark of the Attempt, as `send` got it.
  appendFileSync(join(directory, 'mark'), env.SYSTEM_ATTEMPT ?? '')
  if (locked) {
    const cache = join(env.HOME, '.cache')
    mkdirSync(cache)
    writeFileSync(join(cache, 'kept'), '')
    chmodSync(cache, 0o500)
  }
  if (['408', '409', '429'].includes(mode)) return refusal(mode, { code: 'unavailable' })
  if (mode === 'upgrade-429')
    return failed(`gateway error: gateway status=429 payload={'error': "Muse's gateway refused the WebSocket connection (HTTP 429)."}\n`)
  if (mode === 'gateway') return failed('gateway error: 503\n')
  if (mode === 'echo') return failed(`${'x'.repeat(940)}${cookie?.text.trim()}${'y'.repeat(100)}\n`)
  if (mode === 'refused') return refusal(400, { code: 'invalid' })
  if (mode === 'usage') return failed('usage: muse-cli send [-h] text\nmuse-cli: error: unrecognized arguments: --thread\n', 2)
  if (mode === 'noreply') return printed({ sent: true, stream: 's-1' })
  return { ...printed({ sent: true, stream: 's-1', reply: { seq: 9, role: 'assistant', message_id: 'm-9', text: reply } }), hangs: mode === 'slow' }
}

if (import.meta.main) {
  // The Python script started as muse-cli gives its own command line and its arguments on stdin, so no command line
  // here holds the text.
  const directory = dirname(process.argv[1])
  const { code, stdout, stderr, hangs } = answer(directory, JSON.parse(readFileSync(0, 'utf8')), process.env)
  if (hangs) {
    process.on('SIGTERM', () => process.exit(143))
    await new Promise((resolve) => setTimeout(resolve, 120_000))
    appendFileSync(join(directory, 'calls.jsonl'), JSON.stringify({ command: 'a call that hangs ended by itself' }) + '\n')
  }
  process.stderr.write(stderr)
  process.stdout.write(stdout)
  process.exitCode = code
}
