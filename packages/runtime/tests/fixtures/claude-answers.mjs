/**
 * What the stand-in for the `claude` CLI does, for `fake-claude.mjs` and for a test that answers a run in its own process (`answering` in
 * `support/claude.ts`). It reads the prompt and finds one line `FAKE {json}` in it:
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
 * `steps` gives a step, by its ID, a plan of its own in place of all that.
 * `$CWD` in the text of a step is its working directory, and `$LABEL` the first label of a criterion that its prompt lists.
 * A review step reads the plan of the change in its evidence: any mode but `text` is then a clean review.
 * It prints stream-json events like the real CLI, ending with a `result` event.
 * It takes its command line, environment, working directory, `input` (gives the prompt), and `out` and `err` (take what it prints) from
 * its caller, and gives the status it exits with, or nothing where it just comes to its end. The mode `hang` and `stays` keep the program
 * alive until a signal. A caller that is no program of its own gives `stopped`, a promise that settles when it is to end,
 * and `commandMs`, after which a command of the plan is killed and the run fails: the commands hold the thread of the caller.
 */
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export async function claude({ argv, env, cwd, input, out, err, stopped, commandMs }) {
  const at = (path) => resolve(cwd, path)
  const start = ([file, ...args], options) => {
    const ended = spawnSync(file, args, { cwd, env, timeout: commandMs, killSignal: 'SIGKILL', ...options })
    if (ended.error?.code === 'ETIMEDOUT') throw new Error(`${file} did not end in ${commandMs} ms`)
    return ended
  }
  if (argv[0] === '--version') {
    out('2.1.354 (Claude Code)\n')
    return 0
  }
  const schemaIndex = argv.indexOf('--json-schema')
  if (schemaIndex !== -1) {
    const schema = JSON.parse(argv[schemaIndex + 1])
    if (Object.hasOwn(schema, '$schema')) {
      err(`Error: --json-schema is not a valid JSON Schema: no schema with key or ref "${schema.$schema}"\n`)
      return 1
    }
  }
  const prompt = await input()
  const line = prompt.split('\n').find((l) => l.startsWith('FAKE '))
  // A run with no plan in its prompt (the quota run) reads the plan the test left in the Account's config directory.
  let planFile
  try {
    planFile = JSON.parse(readFileSync(`${env.CLAUDE_CONFIG_DIR}/fake-plan.json`, 'utf8'))
  } catch {}
  const all = line ? JSON.parse(line.slice(5)) : (planFile ?? { mode: 'noop' })
  const told = all.steps?.[/^Step: (.+)$/m.exec(prompt)?.[1]] ?? all
  const plan =
    /^Step: review/m.test(prompt) && told.mode !== 'text'
      ? { mode: 'text', text: 'It holds.\n\nMerge evidence: important=0; tests-weakened=0; always-asked=none' }
      : told
  const settingsPath = argv[argv.indexOf('--settings') + 1]
  const say = (event) => {
    const line = `${JSON.stringify(event)}\n`
    out(plan.half && event.type === 'result' ? line.slice(0, line.length / 2) : line)
  }

  if (plan.out) {
    let settings
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf8'))
      if (plan.settingsCopy) copyFileSync(settingsPath, plan.settingsCopy)
    } catch {
      settings = undefined
    }
    const envFile = env.CLAUDE_ENV_FILE ? readFileSync(env.CLAUDE_ENV_FILE, 'utf8') : undefined
    writeFileSync(
      plan.out,
      JSON.stringify({
        argv,
        env,
        prompt,
        cwd,
        entries: readdirSync(cwd),
        git: start(['git', 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).status === 0,
        settings,
        envFile,
      }),
    )
  }
  if (plan.refuseResume && argv.includes('--resume')) {
    // What CLI 2.1.354 printed for a session it does not keep (run 2026-12-23).
    say({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      num_turns: 0,
      total_cost_usd: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
      modelUsage: {},
      errors: ['No conversation found'],
      startup_failure_reason: 'resume_target_not_found',
    })
    return 1
  }
  // `model` is the model the real CLI announces in the init event; without it the event names none.
  say({ type: 'system', subtype: 'init', model: plan.model, mcp_servers: [], plugins: [], tools: ['Bash'] })
  // `rate` is the `rate_limit_info` of the line the real CLI prints in every run.
  // A list gives one line for each. `rates` is the same by token, so two Accounts can report different shares used.
  const rate = plan.rates?.[env.CLAUDE_CODE_OAUTH_TOKEN] ?? plan.rate
  // `timed` puts an event that names its time before that line and one after `run`, as the CLI does for a tool's result.
  const timed = () => plan.timed && say({ type: 'user', timestamp: new Date().toISOString() })
  timed()
  for (const info of [rate ?? []].flat()) say({ type: 'rate_limit_event', rate_limit_info: info })

  const result = (extra) => {
    if (extra.structured_output && mode !== 'text')
      extra.structured_output.criteria = (plan.criteria ?? []).map((criterion) =>
        plan.absoluteEvidence ? { ...criterion, evidence: `${cwd}/${criterion.evidence}` } : criterion,
      )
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

  if (plan.says) say({ type: 'user', said: start(plan.says, { encoding: 'utf8', maxBuffer: Infinity }).stdout })

  const mode = (plan.quotaTokens ?? []).includes(env.CLAUDE_CODE_OAUTH_TOKEN)
    ? 'quota'
    : (plan.hangTokens ?? []).includes(env.CLAUDE_CODE_OAUTH_TOKEN)
      ? 'hang'
      : plan.mode
  if (plan.run) {
    const { status } = start(plan.run, { stdio: 'ignore' })
    writeFileSync(plan.ran, String(status))
  }
  timed()
  if (plan.turn) say({ type: 'assistant', message: { content: [{ type: 'text', text: plan.turn }] } })
  switch (mode) {
    case 'text': {
      const step = prompt.match(/^Step: (.+)$/m)?.[1]
      writeFileSync(at('discard.txt'), 'not kept')
      result({
        structured_output: {
          status: plan.status ?? 'done',
          reason: plan.reason ?? 'a proposal',
          text: plan.read
            ? readFileSync(plan.read, 'utf8')
            : (plan.text ?? plan.texts?.[step])?.replaceAll('$CWD', cwd).replaceAll('$LABEL', () => /^- ([0-9a-f]{8}\/\S+)$/m.exec(prompt)?.[1]),
        },
      })
      break
    }
    case 'edit':
      writeFileSync(at('README.md'), 'edited by the worker\n')
      writeFileSync(at('new.txt'), 'a new file\n')
      say({ type: 'assistant', message: { content: [{ type: 'text', text: 'editing' }] } })
      result({ structured_output: { status: 'done', reason: 'edited README and added new.txt' } })
      break
    case 'write':
      // Bounded, so that a test that never writes the file leaves no process behind.
      for (const deadline = Date.now() + 300_000; plan.until && !existsSync(plan.until); await new Promise((done) => setTimeout(done, 50))) {
        if (Date.now() > deadline) throw new Error(`${plan.until} did not appear`)
      }
      // The files a test names, as a Worker carrying out its Task would leave them.
      for (const [path, content] of Object.entries(plan.files)) writeFileSync(at(path), content)
      result({ structured_output: { status: 'done', reason: `wrote ${Object.keys(plan.files).join(', ')}` } })
      break
    case 'noop':
      for (const modelUsage of plan.modelUsages ?? [undefined])
        result({ structured_output: { status: plan.status ?? 'done', reason: plan.reason ?? 'nothing to change' }, modelUsage })
      break
    case 'blocked':
      writeFileSync(at('half.txt'), 'half done\n')
      result({ structured_output: { status: 'blocked', reason: plan.reason ?? 'the schema is missing' } })
      break
    case 'nostructured':
      result({ result: 'I forgot the schema' })
      break
    case 'quota':
      writeFileSync(at('half.txt'), 'interrupted edit\n')
      say({ type: 'result', subtype: 'success', is_error: true, result: 'You have hit your usage limit', api_error_status: 429, usage: {}, total_cost_usd: 0 })
      return 1
    case 'apierror':
      writeFileSync(at('half.txt'), 'interrupted edit\n')
      say({
        type: 'result',
        subtype: plan.subtype ?? 'success',
        is_error: true,
        result: plan.message,
        errors: plan.errors,
        api_error_status: plan.apiStatus ?? null,
        usage: {},
        total_cost_usd: 0,
      })
      return 1
    case 'overloaded':
      say({
        type: 'result',
        subtype: 'success',
        is_error: true,
        result: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}',
        api_error_status: 529,
        usage: {},
        total_cost_usd: 0,
      })
      return 1
    case 'signedout':
      // What CLI 2.1.353 printed for a token the API refuses (run 2026-12-19).
      say({
        type: 'result',
        subtype: 'success',
        is_error: true,
        result: 'Failed to authenticate. API Error: 401 Invalid bearer token',
        api_error_status: 401,
        usage: {},
        total_cost_usd: 0,
      })
      return 1
    case 'exit3':
      if (plan.stdout) out(plan.stdout)
      err(plan.stderr ?? 'boom: the fake CLI crashed\n')
      return 3
    case 'hang': {
      writeFileSync(at('half.txt'), 'interrupted edit\n')
      const leaveSession = () => {
        const id = argv[argv.indexOf('--session-id') + 1]
        const directory = `${env.CLAUDE_CONFIG_DIR}/projects/-tmp-of-this-attempt`
        mkdirSync(directory, { recursive: true })
        writeFileSync(`${directory}/${id}.jsonl`, plan.session)
      }
      if (stopped) {
        writeFileSync(plan.pids, '')
        await stopped
        if (plan.session) leaveSession()
        return 143
      }
      // A process of the CLI's own, so the test can see it die too.
      const child = spawn(process.execPath, ['-e', `${plan.ignoresTerm ? 'process.on("SIGTERM", () => {}); ' : ''}setInterval(() => {}, 1000)`, plan.pids], {
        stdio: 'ignore',
      })
      await new Promise((started) => child.once('spawn', started))
      if (plan.session) {
        process.once('SIGTERM', () => {
          leaveSession()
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
    if (stopped) return stopped.then(() => 143)
    setInterval(() => {}, 1000)
  }
  return plan.exit || undefined
}
