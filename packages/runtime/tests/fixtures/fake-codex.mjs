#!/usr/bin/env node
/**
 * Stands in for the `codex` CLI in tests. It reads the prompt on stdin and finds one line `FAKE {json}` in it:
 * `mode` is what to do (edit, noop, blocked, failed, errorthendone, exit3), `message` the text of a failure, `out` a file to
 * write what the CLI saw (argv, environment, prompt, working directory, whether `auth.json` was in `CODEX_HOME`). It prints
 * the event lines of `codex exec --json` and writes the file of `-o`, as CLI 0.171.0 did.
 */
import { existsSync, writeFileSync } from 'node:fs'

const argv = process.argv.slice(2)
let prompt = ''
for await (const chunk of process.stdin) prompt += chunk
const line = prompt.split('\n').find((l) => l.startsWith('FAKE '))
const plan = line ? JSON.parse(line.slice(5)) : { mode: 'noop' }
const flag = (name) => argv[argv.indexOf(name) + 1]
const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)

if (plan.out) {
  const auth = existsSync(`${process.env.CODEX_HOME}/auth.json`)
  writeFileSync(plan.out, JSON.stringify({ argv, env: process.env, prompt, cwd: process.cwd(), auth, schema: existsSync(flag('--output-schema')) }))
}
const final = (status, reason) => {
  const text = JSON.stringify({ status, reason })
  writeFileSync(flag('-o'), text)
  say({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text } })
}
const turn = () => say({ type: 'turn.completed', usage: { input_tokens: 13463, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 19, reasoning_output_tokens: 0 } })

say({ type: 'thread.started', thread_id: '01a2' })
say({ type: 'turn.started' })
switch (plan.mode) {
  case 'edit':
    writeFileSync('README.md', 'edited by the worker\n')
    final('done', 'edited README')
    turn()
    break
  case 'noop':
    final('done', 'nothing to change')
    turn()
    break
  case 'blocked':
    final('blocked', 'the schema is missing')
    turn()
    break
  case 'failed':
    say({ type: 'turn.failed', error: { message: plan.message } })
    process.exit(1)
    break
  case 'errorthendone':
    say({ type: 'error', message: 'Reconnecting... 1/5' })
    final('done', 'recovered')
    turn()
    break
  case 'exit3':
    process.stderr.write('boom: the fake CLI crashed\n')
    process.exit(3)
    break
  default:
    throw new Error(`unknown mode ${plan.mode}`)
}
