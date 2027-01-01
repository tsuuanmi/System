#!/usr/bin/env node
/**
 * Stands in for the `codex` CLI in tests. It reads the prompt on stdin and finds one line `FAKE {json}` in it:
 * `mode` is what to do (edit, text, noop, blocked, failed, errorthendone, erroronly, exit3), `text` or `texts` (by step) the text, `message` the text of a failure (in `errorthendone` that of a failed turn before the completed one), `exit` the status it ends with after the mode, `out` a file to
 * write what the CLI saw (argv, environment, prompt, working directory, whether `auth.json` was in `CODEX_HOME`, and in `text` whether the directory is in a repository), `run` a command run before the mode,
 * `cached` the cached input of each completed turn, null for a turn that does not say, `stays` a file written once everything
 * is printed, after which the CLI does not end, `after` a list of events printed after those of the mode, `unstarted` an end
 * before the first event, `flood` how many MiB of events follow the first ones, `uncounted` a session that does not say what it used. It prints
 * the event lines of `codex exec --json` and writes the file of `-o`, as CLI 0.171.0 did. It keeps each session under `sessions`
 * in `CODEX_HOME`, and `fork <id>` starts one that holds that of the ID, whose use the figures of the turn then include.
 * In `exit3` `message` is what stderr says. `--version` prints one.
 *
 * A test that needs no process of the CLI calls `exec` and `appServerAnswers` in its own (`inTest` of `support/index.ts`).
 */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (argv[0] === '--version') process.stdout.write('codex-cli 0.171.0\n')
  else if (argv[0] === 'app-server') await appServer(argv)
  else {
    let prompt = ''
    for await (const chunk of process.stdin) prompt += chunk
    // Not `process.exit`, which would lose what is not yet read.
    process.exitCode = exec({
      argv,
      env: process.env,
      cwd: process.cwd(),
      prompt,
      stdout: (text) => process.stdout.write(text),
      stderr: (text) => process.stderr.write(text),
    })
  }
}

/** What `codex app-server` says to each message that it is given, from the plan `result`, `error`, `notify` or the mode `garbage`. */
export function appServerAnswers(plan) {
  let initialized = false
  return ({ id, method }) => {
    if (method === 'initialize') return [{ id, result: { userAgent: 'fake' } }]
    if (method === 'initialized') initialized = true
    if (method !== 'account/rateLimits/read' || !initialized) return []
    if (plan.mode === 'garbage') return [{ id, result: 'nonsense' }]
    return [
      ...(plan.notify ? [{ method: 'account/rateLimits/updated', params: {} }] : []),
      plan.error === undefined ? { id, result: plan.result } : { id, error: { code: -1, message: plan.error } },
    ]
  }
}

/**
 * `codex app-server`: answers `initialize` and `account/rateLimits/read` on line-delimited JSON, from `app-server.json` in
 * `CODEX_HOME`: `result` (the answer), `error` (its message), `notify` (a notification line first), `mode` (`garbage`,
 * `exit`, `hang`, `deaf`: it closes its input before it answers the first message, and says no more).
 * It writes what it saw to `app-server-seen.json` there and never exits by itself.
 */
async function appServer(argv) {
  const home = process.env.CODEX_HOME
  const plan = JSON.parse(readFileSync(`${home}/app-server.json`, 'utf8'))
  // By a rename, so that whoever waits for the file never meets half of it.
  writeFileSync(
    `${home}/app-server-seen.json.part`,
    JSON.stringify({ argv, codexHome: home, pid: process.pid, canary: process.env.SYSTEM_TEST_CANARY, attempt: process.env.SYSTEM_ATTEMPT }),
  )
  renameSync(`${home}/app-server-seen.json.part`, `${home}/app-server-seen.json`)
  const reply = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
  const answers = appServerAnswers(plan)
  for await (const text of createInterface({ input: process.stdin })) {
    const message = JSON.parse(text)
    if (plan.mode === 'deaf') {
      // Node keeps the descriptor open when it destroys the stream.
      closeSync(0)
      reply({ id: message.id, result: { userAgent: 'fake' } })
      closeSync(1)
      // It stays until it is ended: the end of a process closes its input for the Host, which then writes nothing.
      setInterval(() => {}, 1000)
      break
    }
    const said = answers(message)
    if (message.method === 'account/rateLimits/read' && said.length > 0) {
      if (plan.mode === 'exit') process.exit(1)
      if (plan.mode === 'hang') continue
    }
    said.forEach(reply)
  }
  await new Promise(() => {})
}

/** One `codex exec`: what it prints goes to `stdout` and `stderr`, and it returns the status it ends with. */
export function exec({ argv, env, cwd, prompt, stdout, stderr }) {
  const line = prompt.split('\n').find((l) => l.startsWith('FAKE '))
  const plan = line ? JSON.parse(line.slice(5)) : { mode: 'noop' }
  const flag = (name) => argv[argv.indexOf(name) + 1]
  const say = (event) => stdout(`${JSON.stringify(event)}\n`)
  const write = (name, text) => writeFileSync(join(cwd, name), text)

  if (plan.out) {
    const auth = existsSync(`${env.CODEX_HOME}/auth.json`)
    writeFileSync(
      plan.out,
      JSON.stringify({
        argv,
        env,
        prompt,
        cwd,
        entries: readdirSync(cwd),
        git: plan.mode === 'text' && spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd, env }).status === 0,
        auth,
        schema: JSON.parse(readFileSync(flag('--output-schema'), 'utf8')),
      }),
    )
  }
  if (plan.unstarted) return 3
  const sessions = `${env.CODEX_HOME}/sessions`
  const earlier = argv.includes('fork') ? readEarlier(sessions, flag('fork')) : { text: '', total: [0, 0, 0] }
  if (earlier.unread) {
    stderr(earlier.unread)
    return 1
  }
  const session = randomUUID()
  const now = new Date().toISOString()
  const day = `${sessions}/${now.slice(0, 10).replaceAll('-', '/')}`
  const file = `${day}/rollout-${now.slice(0, 19).replaceAll(':', '-')}-${session}.jsonl`
  mkdirSync(day, { recursive: true })
  writeFileSync(file, `${JSON.stringify({ timestamp: now, type: 'session_meta', payload: { id: session, cwd } })}\n${earlier.text}`)
  if (plan.run) spawnSync(plan.run[0], plan.run.slice(1), { cwd, env, stdio: 'ignore' })
  const final = (status, reason, extra = {}) => {
    const text = JSON.stringify({ status, reason, ...(plan.mode === 'text' ? {} : { criteria: plan.criteria ?? [] }), ...extra })
    writeFileSync(flag('-o'), text)
    say({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text } })
  }
  // JSON leaves an undefined figure out.
  const usageOf = ([input, cached, output]) => ({
    input_tokens: input,
    cached_input_tokens: cached,
    cache_write_input_tokens: 0,
    output_tokens: output,
    reasoning_output_tokens: 0,
  })
  const turn = () =>
    (plan.cached ?? [9000]).forEach((cached) => {
      const [input, read, output] = earlier.total
      const usage = usageOf([input + 13463, cached === null ? undefined : read + cached, output + 19])
      if (!plan.uncounted)
        appendFileSync(
          file,
          `${JSON.stringify({ timestamp: now, type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage }, rate_limits: null } })}\n`,
        )
      say({ type: 'turn.completed', usage })
    })

  say({ type: 'thread.started', thread_id: session })
  say({ type: 'turn.started' })
  for (let n = 0; n < (plan.flood ?? 0); n++) say({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'x'.repeat(1024 * 1024) } })
  switch (plan.mode) {
    case 'text':
      write('discard.txt', 'not kept')
      final(plan.status ?? 'done', plan.reason ?? 'a text', { text: plan.text ?? plan.texts?.[prompt.match(/^Step: (.+)$/m)?.[1]] })
      turn()
      break
    case 'edit':
      write('README.md', 'edited by the worker\n')
      final('done', 'edited README')
      turn()
      break
    case 'noop':
      final(plan.status ?? 'done', 'nothing to change')
      turn()
      break
    case 'blocked':
      write('half.txt', 'half done\n')
      final('blocked', 'the schema is missing')
      turn()
      break
    case 'failed':
      write('half.txt', 'interrupted edit\n')
      say({ type: 'turn.failed', error: { message: plan.message } })
      return 1
    case 'errorthendone':
      say(plan.message === undefined ? { type: 'error', message: 'Reconnecting... 1/5' } : { type: 'turn.failed', error: { message: plan.message } })
      final('done', 'recovered')
      turn()
      break
    case 'erroronly':
      // An error that ends the run, with no turn after it.
      say({ type: 'error', message: plan.message })
      return 1
    case 'exit3':
      stderr(`${plan.message ?? 'boom: the fake CLI crashed'}\n`)
      return 3
    default:
      throw new Error(`unknown mode ${plan.mode}`)
  }
  for (const event of plan.after ?? []) say(event)
  if (plan.stays) {
    writeFileSync(plan.stays, '')
    setInterval(() => {}, 1000)
  }
  return plan.exit ?? 0
}

/** The session to fork and what it used, or in `unread` why it cannot be forked: the CLI then ends before it asks a model. */
function readEarlier(sessions, id) {
  const path = existsSync(sessions) ? readdirSync(sessions, { recursive: true }).find((name) => name.endsWith(`-${id}.jsonl`)) : undefined
  const text = path && readFileSync(`${sessions}/${path}`, 'utf8')
  if (!text) {
    const unread = `thread-store internal error: failed to read session metadata ${sessions}/${path}: `
    return {
      unread: `Error: thread/fork: thread/fork failed: ${path ? `failed to read thread: ${unread}${unread}rollout at ${sessions}/${path} is empty (code -32603)` : `no rollout found for thread id ${id} (code -32600)`}\n`,
    }
  }
  const counts = text.split('\n').filter((line) => line.includes('"type":"token_count"'))
  const {
    input_tokens: input = 0,
    cached_input_tokens: cached = 0,
    output_tokens: output = 0,
  } = counts.length > 0 ? JSON.parse(counts.at(-1)).payload.info.total_token_usage : {}
  return { text, total: [input, cached, output] }
}
