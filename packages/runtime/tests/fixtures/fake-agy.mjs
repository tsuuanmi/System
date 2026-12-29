#!/usr/bin/env node
/**
 * Stands in for the Antigravity CLI `agy` in tests, as 1.6.4 behaved. It reads one user message on stdin and finds a line
 * `FAKE {json}` in it: `mode` is what to do (absent: the result `status`, `reason` and `text`; else denied, error, cut, bare,
 * other, exit3, hang), `message` the text of an error, `exit` the status it ends with after a whole result, `stays` a file
 * written once everything is printed, after which it does not end, `pids` the file `hang` writes once it and a process of its
 * own run, `run` a command whose output is noted, `out` a file to write what it saw to (`argv`, `env`, `cwd`, `entries`
 * of that directory, `stdin`, `settings`, `schema`, `ran`). `usage --json` prints `usage.json` beside the login, never ends when that holds `hang`, and
 * notes what it saw in `usage-seen.json` there. Like the real one it does nothing without a login.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const own = join(process.env.HOME, '.gemini', 'antigravity-cli')
if (!existsSync(join(own, 'antigravity-oauth-token'))) fail('not signed in')
if (argv[0] === 'usage') usage()
else await turn()

function fail(text) {
  process.stderr.write(`${text}\n`)
  process.exit(1)
}

function usage() {
  if (argv.join(' ') !== 'usage --json') fail(`unknown arguments ${argv}`)
  const text = readFileSync(join(own, 'usage.json'), 'utf8')
  writeFileSync(join(own, 'usage-seen.json'), JSON.stringify({ env: process.env }))
  if (text === 'hang') return void setTimeout(() => {}, 300_000)
  process.stdout.write(text)
}

async function turn() {
  const flag = (name) => argv[argv.indexOf(name) + 1]
  let stdin = ''
  for await (const chunk of process.stdin) stdin += chunk
  const { event, message } = JSON.parse(stdin)
  if (event !== 'user') fail(`unknown event ${event}`)
  const line = message.content.split('\n').find((l) => l.startsWith('FAKE '))
  const plan = line ? JSON.parse(line.slice(5)) : {}
  const ran = plan.run && spawnSync(plan.run[0], plan.run.slice(1), { encoding: 'utf8' }).stdout
  if (plan.out)
    writeFileSync(
      plan.out,
      JSON.stringify({
        argv,
        env: process.env,
        cwd: process.cwd(),
        entries: readdirSync('.'),
        stdin,
        ran,
        settings: JSON.parse(readFileSync(flag('--settings'), 'utf8')),
        schema: JSON.parse(readFileSync(flag('--json-schema'), 'utf8')),
      }),
    )
  const say = (value) => process.stdout.write(`${JSON.stringify(value)}\n`)
  const used = { num_turns: 1, usage: { input_tokens: 17610, output_tokens: 928, thinking_tokens: 253, cache_read_tokens: 12040, total_tokens: 18538 } }
  const result = (value) => say({ event: 'result', result: { ...value, ...used } })
  say({ event: 'init', init: { model: `${flag('--model')}-announced` } })
  switch (plan.mode) {
    case undefined: {
      const answer = { status: plan.status ?? 'done', reason: plan.reason ?? 'a review', text: plan.text ?? '' }
      result({ status: 'SUCCESS', response: JSON.stringify(answer), structured_output: answer })
      break
    }
    case 'denied':
      result({ status: 'SUCCESS', response: '', denied_actions: [{ action: 'write_file', display_name: 'Edit' }] })
      break
    case 'error':
      result({ status: 'ERROR', error: plan.message })
      process.exitCode = 1
      break
    case 'cut':
      process.stdout.write('{"event":"result","result":{"status":"SUCCESS","resp')
      break
    case 'bare':
      result({ status: 'SUCCESS', response: 'Looks fine to me.' })
      break
    case 'other':
      result({ status: 'SUCCESS', response: '{}', structured_output: { verdict: 'fine' } })
      break
    case 'exit3':
      process.stderr.write('boom: the fake CLI crashed\n')
      process.exitCode = 3
      break
    case 'hang': {
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300_000)'], { stdio: 'ignore' })
      await new Promise((started) => child.once('spawn', started))
      writeFileSync(plan.pids, '')
      setTimeout(() => process.exit(1), 300_000)
      break
    }
    default:
      fail(`unknown mode ${plan.mode}`)
  }
  if (plan.exit) process.exitCode = plan.exit
  if (plan.stays) {
    writeFileSync(plan.stays, '')
    setInterval(() => {}, 1000)
  }
}
