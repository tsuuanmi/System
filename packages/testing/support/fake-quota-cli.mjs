#!/usr/bin/env node
/** Test-only line protocol peer. Append logs synchronously before replying or waiting. */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
const option = (key) =>
  args
    .find((arg) => arg.startsWith(`--fake-${key}=`))
    ?.split('=')
    .slice(1)
    .join('=')
const kind = option('kind')
const version = option('version')
// While `--fake-error-file` names a file, every read fails with its text (a signed-out Account); deleting it lets a later read succeed.
const errorFile = option('error-file')
const failing = () => (errorFile && existsSync(errorFile) ? readFileSync(errorFile, 'utf8') : undefined)
const mode = option('mode')
const argv = args.filter((arg) => !arg.startsWith('--fake-'))
const log = (entry) => appendFileSync(option('log'), `${JSON.stringify(entry)}\n`)
const send = (entry) => process.stdout.write(`${JSON.stringify(entry)}\n`)
if (argv.includes('--version')) {
  log({ argv })
  console.log(version === 'garbage' ? version : kind === 'claude' ? `${version} (Claude Code)` : `codex-cli ${version}`)
} else {
  log({
    argv,
    cwd: process.cwd(),
    home: process.env.HOME,
    token: process.env.CLAUDE_CODE_OAUTH_TOKEN,
    codexHome: process.env.CODEX_HOME,
    envKeys: Object.keys(process.env),
    pid: process.pid,
  })
  const answer = JSON.parse(readFileSync(option('answer'), 'utf8'))
  // A probe is a plain `claude -p <prompt>` turn: it prints the scripted stream lines (a `rate_limit_event` among them) and ends.
  if (kind === 'claude' && !argv.includes('--input-format')) {
    if (mode === 'exit') process.exit(1)
    const events = option('events')
    for (const entry of events ? JSON.parse(readFileSync(events, 'utf8')) : []) send(entry)
    send({ type: 'result', subtype: 'success', is_error: false, result: 'ok' })
    process.exit(0)
  }
  const lines = createInterface({ input: process.stdin })
  for await (const line of lines) {
    const message = JSON.parse(line)
    log({ stdin: message })
    if (mode === 'exit') process.exit(0)
    if (mode === 'hang') {
      setInterval(() => {}, 1000)
      continue
    }
    if (mode === 'garbage') {
      console.log('not JSON')
      continue
    }
    if (kind === 'claude') {
      if (message.type === 'control_request' && message.request?.subtype === 'get_usage') {
        send({ type: 'system', subtype: 'init' })
        // `drip`: stays slow but not quiet, each line well inside an idle bound that the whole answer far exceeds.
        if (mode === 'drip')
          for (let i = 0; i < 10; i++) {
            await new Promise((resolve) => setTimeout(resolve, 150))
            send({ type: 'system', subtype: 'status' })
          }
        send({
          type: 'control_response',
          response: {
            request_id: message.request_id,
            ...(mode === 'error' || failing() !== undefined
              ? { subtype: 'error', error: failing() ?? 'scripted failure' }
              : { subtype: 'success', response: answer }),
          },
        })
      }
    } else if (message.method === 'initialize') {
      send(
        mode === 'error' || failing() !== undefined
          ? { id: message.id, error: { code: -1, message: failing() ?? 'scripted initialize failure' } }
          : { id: message.id, result: {} },
      )
    } else if (message.method === 'account/rateLimits/read') send({ id: message.id, result: answer })
  }
}
