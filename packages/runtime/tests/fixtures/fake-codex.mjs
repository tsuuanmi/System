#!/usr/bin/env node
/**
 * Stands in for the `codex` CLI in tests. It reads the prompt on stdin and finds one line `FAKE {json}` in it:
 * `mode` is what to do (edit, text, noop, blocked, failed, errorthendone, erroronly, exit3), `text` or `texts` (by step) the text, `message` the text of a failure (in `errorthendone` that of a failed turn before the completed one), `exit` the status it ends with after the mode, `out` a file to
 * write what the CLI saw (argv, environment, prompt, working directory, whether `auth.json` was in `CODEX_HOME`), `run` a command run before the mode,
 * `cached` the cached input of each completed turn, null for a turn that does not say, `stays` a file written once everything
 * is printed, after which the CLI does not end, `after` a list of events printed after those of the mode. It prints
 * the event lines of `codex exec --json` and writes the file of `-o`, as CLI 0.171.0 did.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const argv = process.argv.slice(2)
if (argv[0] === 'app-server') await appServer()
else await exec()

/**
 * `codex app-server`: answers `initialize` and `account/rateLimits/read` on line-delimited JSON, from `app-server.json` in
 * `CODEX_HOME`: `result` (the answer), `error` (its message), `notify` (a notification line first), `mode` (`garbage`,
 * `exit`, `hang`). It writes what it saw to `app-server-seen.json` there and never exits by itself.
 */
async function appServer() {
  const home = process.env.CODEX_HOME
  const plan = JSON.parse(readFileSync(`${home}/app-server.json`, 'utf8'))
  // By a rename, so that whoever waits for the file never meets half of it.
  writeFileSync(`${home}/app-server-seen.json.part`, JSON.stringify({ argv, codexHome: home, pid: process.pid, canary: process.env.SYSTEM_TEST_CANARY, attempt: process.env.SYSTEM_ATTEMPT }))
  renameSync(`${home}/app-server-seen.json.part`, `${home}/app-server-seen.json`)
  const reply = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
  let initialized = false
  for await (const text of createInterface({ input: process.stdin })) {
    const message = JSON.parse(text)
    if (message.method === 'initialize') reply({ id: message.id, result: { userAgent: 'fake' } })
    else if (message.method === 'initialized') initialized = true
    else if (message.method === 'account/rateLimits/read' && initialized) {
      if (plan.mode === 'exit') process.exit(1)
      if (plan.mode === 'hang') continue
      if (plan.mode === 'garbage') reply({ id: message.id, result: 'nonsense' })
      else {
        if (plan.notify) reply({ method: 'account/rateLimits/updated', params: {} })
        reply(plan.error === undefined ? { id: message.id, result: plan.result } : { id: message.id, error: { code: -1, message: plan.error } })
      }
    }
  }
  await new Promise(() => {})
}

async function exec() {
let prompt = ''
for await (const chunk of process.stdin) prompt += chunk
const line = prompt.split('\n').find((l) => l.startsWith('FAKE '))
const plan = line ? JSON.parse(line.slice(5)) : { mode: 'noop' }
const flag = (name) => argv[argv.indexOf(name) + 1]
const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)

if (plan.out) {
  const auth = existsSync(`${process.env.CODEX_HOME}/auth.json`)
  writeFileSync(plan.out, JSON.stringify({ argv, env: process.env, prompt, cwd: process.cwd(), entries: readdirSync('.'), git: spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).status === 0, auth, schema: JSON.parse(readFileSync(flag('--output-schema'), 'utf8')) }))
}
if (plan.run) spawnSync(plan.run[0], plan.run.slice(1), { stdio: 'ignore' })
const final = (status, reason, extra = {}) => {
  const text = JSON.stringify({ status, reason, ...(plan.mode === 'text' ? {} : { criteria: plan.criteria ?? [] }), ...extra })
  writeFileSync(flag('-o'), text)
  say({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text } })
}
// JSON leaves an undefined figure out.
const turn = () => (plan.cached ?? [9000]).forEach((cached) => say({ type: 'turn.completed', usage: { input_tokens: 13463, cached_input_tokens: cached ?? undefined, cache_write_input_tokens: 0, output_tokens: 19, reasoning_output_tokens: 0 } }))

say({ type: 'thread.started', thread_id: '01a2' })
say({ type: 'turn.started' })
switch (plan.mode) {
  case 'text':
    writeFileSync('discard.txt', 'not kept')
    final(plan.status ?? 'done', plan.reason ?? 'a text', { text: plan.text ?? plan.texts?.[prompt.match(/^Step: (.+)$/m)?.[1]] })
    turn()
    break
  case 'edit':
    writeFileSync('README.md', 'edited by the worker\n')
    final('done', 'edited README')
    turn()
    break
  case 'noop':
    final(plan.status ?? 'done', 'nothing to change')
    turn()
    break
  case 'blocked':
    writeFileSync('half.txt', 'half done\n')
    final('blocked', 'the schema is missing')
    turn()
    break
  case 'failed':
    writeFileSync('half.txt', 'interrupted edit\n')
    say({ type: 'turn.failed', error: { message: plan.message } })
    process.exit(1)
    break
  case 'errorthendone':
    say(plan.message === undefined ? { type: 'error', message: 'Reconnecting... 1/5' } : { type: 'turn.failed', error: { message: plan.message } })
    final('done', 'recovered')
    turn()
    break
  case 'erroronly':
    // An error that ends the run, with no turn after it.
    say({ type: 'error', message: plan.message })
    process.exit(1)
    break
  case 'exit3':
    process.stderr.write('boom: the fake CLI crashed\n')
    process.exit(3)
    break
  default:
    throw new Error(`unknown mode ${plan.mode}`)
}
for (const event of plan.after ?? []) say(event)
if (plan.stays) {
  writeFileSync(plan.stays, '')
  setInterval(() => {}, 1000)
}
if (plan.exit) process.exit(plan.exit)
}
