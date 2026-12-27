#!/usr/bin/env node
/**
 * Stands in for the `claude` CLI in tests. It reads the prompt on stdin and finds one line `FAKE {json}` in it:
 * `mode` is what to do (edit, write, text, noop, blocked, exit3, hang, quota, apierror, signedout, nostructured), `quotaTokens` the logins that are out
 * of quota whatever the mode, `hangTokens` the logins that hang, `out` a file to write what the CLI saw
 * (argv, environment, prompt, working directory, the settings file it was given), `model` the model the init event names, `until` a file the mode `write` waits for, for five minutes at most.
 * `pids` is a file written once the CLI hangs; its name is on the command line of the process the CLI started. `run` is a
 * command run before the mode, whose exit status goes to the file `ran`.
 * `says` is a command whose output the CLI prints in an event of its own, before the mode.
 * `modelUsages` gives the mode `noop` one result for each, with that `modelUsage`.
 * `ignoresTerm` makes the mode `hang` go on after a SIGTERM.
 * `session` is what the mode `hang` leaves in the file of its own session, in the Account's config directory, once it is stopped.
 * `message`, `errors`, `subtype` and `apiStatus` are the text, the list of errors, the subtype and the HTTP status of the mode `apierror`; `reason` is that of the final result of `text`, `noop` and `blocked`.
 * `refuseResume` makes it refuse to go on in a session. `last` is what one more `result` event after those of the mode says, and
 * `exit` the status it ends with after them.
 * `turn` is a text the model says before the mode. `stdout` and `stderr` are what the mode `exit3` prints there. `stays` is a file
 * written once everything is printed, after which the CLI does not end; with `half` only half of its `result` line was printed.
 * `after` is a list of events printed after the results, as those of a turn that has begun.
 * A review step reads the plan of the change in its evidence: any mode but `text` is then a clean review.
 * It prints stream-json events like the real CLI, ending with a `result` event.
 */
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

const argv = process.argv.slice(2)
if (argv[0] === '--version') {
  process.stdout.write('2.1.354 (Claude Code)\n')
  process.exit(0)
}
const schemaIndex = argv.indexOf('--json-schema')
if (schemaIndex !== -1) {
  const schema = JSON.parse(argv[schemaIndex + 1])
  if (Object.hasOwn(schema, '$schema')) {
    process.stderr.write(`Error: --json-schema is not a valid JSON Schema: no schema with key or ref "${schema.$schema}"\n`)
    process.exit(1)
  }
}
let prompt = ''
for await (const chunk of process.stdin) prompt += chunk
const line = prompt.split('\n').find((l) => l.startsWith('FAKE '))
// A run with no plan in its prompt (the quota run) reads the plan the test left in the Account's config directory.
let planFile
try {
  planFile = JSON.parse(readFileSync(`${process.env.CLAUDE_CONFIG_DIR}/fake-plan.json`, 'utf8'))
} catch {}
const told = line ? JSON.parse(line.slice(5)) : (planFile ?? { mode: 'noop' })
const plan = /^Step: review/m.test(prompt) && told.mode !== 'text' ? { mode: 'text', text: 'It holds.\n\nMerge evidence: important=0; tests-weakened=0; always-asked=none' } : told
const settingsPath = argv[argv.indexOf('--settings') + 1]
const say = (event) => {
  const line = `${JSON.stringify(event)}\n`
  process.stdout.write(plan.half && event.type === 'result' ? line.slice(0, line.length / 2) : line)
}

if (plan.out) {
  let settings
  try {
    settings = JSON.parse(readFileSync(settingsPath, 'utf8'))
    if (plan.settingsCopy) copyFileSync(settingsPath, plan.settingsCopy)
  } catch {
    settings = undefined
  }
  const envFile = process.env.CLAUDE_ENV_FILE ? readFileSync(process.env.CLAUDE_ENV_FILE, 'utf8') : undefined
  writeFileSync(plan.out, JSON.stringify({ argv, env: process.env, prompt, cwd: process.cwd(), entries: readdirSync('.'), git: spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).status === 0, settings, envFile }))
}
if (plan.refuseResume && argv.includes('--resume')) {
  // What CLI 2.1.354 printed for a session it does not keep (run 2026-12-23).
  say({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: {}, errors: ['No conversation found'], startup_failure_reason: 'resume_target_not_found' })
  process.exit(1)
}
// `model` is the model the real CLI announces in the init event; without it the event names none.
say({ type: 'system', subtype: 'init', model: plan.model, mcp_servers: [], plugins: [], tools: ['Bash'] })
// `rate` is the `rate_limit_info` of the line the real CLI prints in every run.
// A list gives one line for each. `rates` is the same by token, so two Accounts can report different shares used.
const rate = plan.rates?.[process.env.CLAUDE_CODE_OAUTH_TOKEN] ?? plan.rate
// `timed` puts an event that names its time before that line and one after `run`, as the CLI does for a tool's result.
const timed = () => plan.timed && say({ type: 'user', timestamp: new Date().toISOString() })
timed()
for (const info of [rate ?? []].flat()) say({ type: 'rate_limit_event', rate_limit_info: info })

const result = (extra) => {
  if (extra.structured_output && mode !== 'text') extra.structured_output.criteria = (plan.criteria ?? []).map(criterion => plan.absoluteEvidence ? { ...criterion, evidence: `${process.cwd()}/${criterion.evidence}` } : criterion)
  say({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'finished',
    duration_ms: 5,
    num_turns: 2,
    total_cost_usd: 0.0123,
    usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50 },
    ...extra,
  })
}

if (plan.says) say({ type: 'user', said: spawnSync(plan.says[0], plan.says.slice(1), { encoding: 'utf8', maxBuffer: Infinity }).stdout })

const mode = (plan.quotaTokens ?? []).includes(process.env.CLAUDE_CODE_OAUTH_TOKEN) ? 'quota'
  : (plan.hangTokens ?? []).includes(process.env.CLAUDE_CODE_OAUTH_TOKEN) ? 'hang' : plan.mode
if (plan.run) {
  const { status } = spawnSync(plan.run[0], plan.run.slice(1), { stdio: 'ignore' })
  writeFileSync(plan.ran, String(status))
}
timed()
if (plan.turn) say({ type: 'assistant', message: { content: [{ type: 'text', text: plan.turn }] } })
switch (mode) {
  case 'text': {
    const step = prompt.match(/^Step: (.+)$/m)?.[1]
    writeFileSync('discard.txt', 'not kept')
    result({ structured_output: { status: plan.status ?? 'done', reason: plan.reason ?? 'a proposal', text: plan.read ? readFileSync(plan.read, 'utf8') : (plan.text ?? plan.texts?.[step])?.replaceAll('$CWD', process.cwd()) } })
    break
  }
  case 'edit':
    writeFileSync('README.md', 'edited by the worker\n')
    writeFileSync('new.txt', 'a new file\n')
    say({ type: 'assistant', message: { content: [{ type: 'text', text: 'editing' }] } })
    result({ structured_output: { status: 'done', reason: 'edited README and added new.txt' } })
    break
  case 'write':
    // Bounded, so that a test that never writes the file leaves no process behind.
    for (const deadline = Date.now() + 300_000; plan.until && !existsSync(plan.until); await new Promise(done => setTimeout(done, 50))) {
      if (Date.now() > deadline) throw new Error(`${plan.until} did not appear`)
    }
    // The files a test names, as a Worker carrying out its Task would leave them.
    for (const [path, content] of Object.entries(plan.files)) writeFileSync(path, content)
    result({ structured_output: { status: 'done', reason: `wrote ${Object.keys(plan.files).join(', ')}` } })
    break
  case 'noop':
    for (const modelUsage of plan.modelUsages ?? [undefined]) result({ structured_output: { status: plan.status ?? 'done', reason: plan.reason ?? 'nothing to change' }, modelUsage })
    break
  case 'blocked':
    writeFileSync('half.txt', 'half done\n')
    result({ structured_output: { status: 'blocked', reason: plan.reason ?? 'the schema is missing' } })
    break
  case 'nostructured':
    result({ result: 'I forgot the schema' })
    break
  case 'quota':
    writeFileSync('half.txt', 'interrupted edit\n')
    say({ type: 'result', subtype: 'success', is_error: true, result: 'You have hit your usage limit', api_error_status: 429, usage: {}, total_cost_usd: 0 })
    process.exit(1)
    break
  case 'apierror':
    writeFileSync('half.txt', 'interrupted edit\n')
    say({ type: 'result', subtype: plan.subtype ?? 'success', is_error: true, result: plan.message, errors: plan.errors, api_error_status: plan.apiStatus ?? null, usage: {}, total_cost_usd: 0 })
    process.exit(1)
    break
  case 'overloaded':
    say({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', api_error_status: 529, usage: {}, total_cost_usd: 0 })
    process.exit(1)
    break
  case 'signedout':
    // What CLI 2.1.353 printed for a token the API refuses (run 2026-12-19).
    say({ type: 'result', subtype: 'success', is_error: true, result: 'Failed to authenticate. API Error: 401 Invalid bearer token', api_error_status: 401, usage: {}, total_cost_usd: 0 })
    process.exit(1)
    break
  case 'exit3':
    if (plan.stdout) process.stdout.write(plan.stdout)
    process.stderr.write(plan.stderr ?? 'boom: the fake CLI crashed\n')
    process.exit(3)
    break
  case 'hang': {
    writeFileSync('half.txt', 'interrupted edit\n')
    // A process of the CLI's own, so the test can see it die too.
    const child = spawn(process.execPath, ['-e', `${plan.ignoresTerm ? 'process.on("SIGTERM", () => {}); ' : ''}setInterval(() => {}, 1000)`, plan.pids], { stdio: 'ignore' })
    await new Promise((started) => child.once('spawn', started))
    if (plan.session) {
      process.once('SIGTERM', () => {
        const id = argv[argv.indexOf('--session-id') + 1]
        const directory = `${process.env.CLAUDE_CONFIG_DIR}/projects/-tmp-of-this-attempt`
        mkdirSync(directory, { recursive: true })
        writeFileSync(`${directory}/${id}.jsonl`, plan.session)
        process.exit(143)
      })
    }
    if (plan.ignoresTerm) process.on('SIGTERM', () => {})
    writeFileSync(plan.pids, '')
    setInterval(() => {}, 1000)
    break
  }
  default:
    throw new Error(`unknown mode ${plan.mode}`)
}
if (plan.last) result(plan.last)
for (const event of plan.after ?? []) say(event)
if (plan.stays) {
  writeFileSync(plan.stays, '')
  setInterval(() => {}, 1000)
}
if (plan.exit) process.exit(plan.exit)
