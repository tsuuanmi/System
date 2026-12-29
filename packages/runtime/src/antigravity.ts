/**
 * The Profile row `antigravity`: one Worker for the one Account it names, which runs the Antigravity CLI (`agy`) for the step
 * `review.finding` alone: it reads a clone of the commit under review, and nothing it writes is kept.
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { git, type GitTree } from '@system/git'
import type { Worker, WorkerRequest, WorkerResult } from '@system/work'
import { ATTEMPT_ENV } from '@system/work/processes'
import { z } from 'zod'
import {
  absolute,
  ANTIGRAVITY_LOGIN,
  clip,
  finalResult,
  finalResultSchema,
  hostHomes,
  isCount,
  jsonLines,
  loginNames,
  loginValues,
  prompt,
  resolved,
  rowFields,
  runAttempt,
  settleIn,
  spawn,
  within,
  workerEnv,
  type Machine,
  type TurnContext,
  type TurnOutcome,
} from './index.ts'

export const name = 'antigravity'
export const inject = ['work', 'subprocess']

const CAPABILITY = 'review.finding'

const FITTING_ROOT =
  'set root to a directory that only you can write, outside the home, /tmp, /srv, any git repository and every path that another row lists in allowWrite'

const configSchema = z
  .object({
    /** The CLI to run. */
    command: z.string().min(1).default('agy'),
    timeoutMinutes: rowFields.timeoutMinutes,
    /** Where Attempt directories go: required with an Account, and no default. A command of another Worker must not be able to write it. */
    root: absolute.optional(),
    /** The operator's own login of the CLI, in a list as in the other rows, by which a scratch Host finds it. None: no Worker. */
    accounts: z
      .array(
        z
          .object({
            ref: z.string().regex(/^antigravity\/[1-9][0-9]*$/, 'an Account is named antigravity/<number>'),
            model: z.string().min(1),
            /** The percent used, 1 to 100, from which it takes no step; absent, that of the `work` row. */
            quotaCeilingPercent: z.number().min(1).max(100).optional(),
            /** It takes a review only when no regular Worker is left for it. */
            standby: z.boolean().default(false),
          })
          .strict(),
      )
      .max(1, 'the row takes at most one Account, because the vendor forbids the pooling of several')
      .default([]),
  })
  .strict()
  .refine(({ accounts, root }) => accounts.length === 0 || root !== undefined, { path: ['root'], message: FITTING_ROOT })
export type AntigravityConfig = z.input<typeof configSchema>
/** The config of a row with an Account, which names a `root`. */
type Settled = z.output<typeof configSchema> & { root: string }
type Account = Settled['accounts'][number]

export interface Deps extends Machine {
  subprocess: SubprocessRuntime
  /** The mode of a directory, `undefined` where none can be read; absent, that of the disk. */
  modeOf?: (directory: string) => number | undefined
}

function modeOnDisk(directory: string): number | undefined {
  try {
    return statSync(directory).mode
  } catch {
    return undefined
  }
}

/**
 * The longest prompt that is sent, in bytes. Of a longer message than about 191,500 bytes the CLI (1.6.4) cuts the end and
 * says so to the model alone.
 */
const PROMPT_BYTES = 190_000

const loginFile = () => join(homedir(), ANTIGRAVITY_LOGIN)

/** The entries of `/` that commands may read: the system's own. Without `/etc` the CLI has no TLS roots. */
const SYSTEM_ENTRIES = [
  'bin',
  'boot',
  'dev',
  'etc',
  'lib',
  'lib32',
  'lib64',
  'libx32',
  'proc',
  'run',
  'sbin',
  'sys',
  'usr',
  'var',
  'lost+found',
  'swap.img',
  'cdrom',
]

/** The paths hidden from the CLI's tools and commands, each by its name and by the place it leads to. */
function hiddenPaths(): string[] {
  const top = readdirSync('/')
    .filter((entry) => !SYSTEM_ENTRIES.includes(entry))
    .map((entry) => `/${entry}`)
  return [...new Set([...top, homedir(), ...hostHomes(), ...loginNames()].flatMap((path) => [path, resolved(path)]))]
}

/** The settings of one run. Deny wins over allow, and what is neither is refused, which ends the turn. */
const settingsOf = (checkout: string, temporary: string) => ({
  agentMode: '',
  enableTerminalSandbox: true,
  toolPermission: 'proceed-in-sandbox',
  // Not the credits that are paid for beyond the quota.
  useG1Credits: false,
  permissions: {
    // The checkout is named, because the CLI does not start in it.
    allow: [`read_file(${checkout})`, `write_file(${temporary})`],
    ask: [],
    deny: ['execute_url(*)', 'download_url(*)', 'read_url(*)', 'mcp(*)', ...hiddenPaths().map((path) => `read_file(${path})`)],
  },
})

/** What the model is told of where it starts, and of `settingsOf`: a refused action costs the whole review, and the prompt that all Workers share invites some. */
const limitsOf = (checkout: string, temporary: string) =>
  [
    `You were started in an empty directory and not in the working directory named above. Read and run commands in ${checkout}, and begin each command with \`cd ${checkout}\`. Its rule files were not loaded: first read \`AGENTS.md\` in its root, where there is one.`,
    '',
    'The settings of this run are narrower than what is said above. An action that they refuse ends your turn at once, and the text is lost, so do not try one:',
    `- Write only in ${temporary} (\`TMPDIR\`), and change nothing in the checkout. To try a change, copy what it needs there.`,
    '- Open no URL and call no MCP server, also where the Task names an address. Commands have no network, and the checkout has no remote: what you need of the repository is in the checkout and its history.',
    '- Read nothing in the home, in /tmp or in another directory of the operator.',
  ].join('\n')

const cliEnv = () => ({ ...workerEnv(), AGY_CLI_DISABLE_AUTO_UPDATE: 'true' })

/** The Worker of the row's Account, if it names one. `deps.subprocess` is the DSH service. */
export function antigravityWorkers(input: unknown, deps: Deps): Worker[] {
  const parsed = configSchema.safeParse(input ?? {})
  if (!parsed.success) throw new Error(`the config of the antigravity row is not valid: ${z.prettifyError(parsed.error)}`)
  const [account] = parsed.data.accounts
  if (account === undefined) return []
  // The schema refuses an Account without it.
  const config: Settled = { ...parsed.data, root: parsed.data.root! }
  if ((deps.platform ?? process.platform) !== 'linux') throw new Error('the antigravity row needs Linux: that its sandbox holds is known only there')
  return [
    {
      ref: account.ref,
      runtime: 'antigravity',
      capabilities: account.standby ? [] : [CAPABILITY],
      ...(account.standby ? { standby: [CAPABILITY] } : {}),
      ...(account.quotaCeilingPercent === undefined ? {} : { quotaCeilingPercent: account.quotaCeilingPercent }),
      // Without the base, as in `run`: the checkout is no worktree of the repository.
      settle: (attempt, { base: _, ...ended }) => settleIn(config.root, attempt, ended),
      secrets: async () => loginValues(loginFile(), ['expiry', 'writer_id']),
      async run(request) {
        const refusal = request.signal.aborted ? undefined : refused(config, request, deps.modeOf ?? modeOnDisk)
        if (refusal !== undefined) return { status: 'failed', reason: refusal }
        const { base: _, ...alone } = request
        return runAttempt({
          request: alone,
          root: config.root,
          timeoutMs: config.timeoutMinutes * 60_000,
          turn: (turn) => turnOf(config, deps, { ...turn, request }, account),
        })
      },
      quota: (signal) => quotaOf(config, deps, account, cliEnv(), signal),
    },
  ]
}

/** Why no Attempt is started, before anything is made. */
function refused({ root }: Settled, { produces }: WorkerRequest, modeOf: NonNullable<Deps['modeOf']>): string | undefined {
  if (produces !== 'text') return 'the antigravity Worker takes text steps only and makes no change'
  const real = resolved(root)
  const hidden = hiddenPaths().find((path) => within(real, path))
  if (hidden !== undefined)
    return `the root of the antigravity row, ${real}, lies in ${hidden}, which its sandbox hides, so the CLI could not read its checkout: ${FITTING_ROOT}`
  // What every user can write, a command of another Worker can write too.
  for (let at = real; ; at = dirname(at)) {
    if ((modeOf(at) ?? 0) & 0o002) return `the root of the antigravity row, ${real}, is or lies below ${at}, which every user can write: ${FITTING_ROOT}`
    if (at === '/') break
  }
  let top = real
  while (top !== '/' && !existsSync(join(top, '.git'))) top = dirname(top)
  return existsSync(join(top, '.git'))
    ? `the root of the antigravity row, ${real}, lies in the git repository ${top}, whose hooks and MCP servers the CLI could run: ${FITTING_ROOT}`
    : undefined
}

/**
 * Checks `commit` out with its history into a repository of its own in the empty directory `at`. A worktree would name the
 * repository, which the sandbox hides, and `git clone` leaves its path in the configuration and the log.
 */
async function cloneInto(at: string, { repository, commit }: GitTree, env: Record<string, string>, signal: AbortSignal): Promise<void> {
  const run = (...args: string[]) => git(at, args, env, { signal, flush: false })
  await run('init', '--quiet', '--template=')
  await run('fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance', '--update-shallow', repository, commit)
  await run('checkout', '--quiet', '--detach', '--no-recurse-submodules', commit)
}

type Quota = NonNullable<WorkerResult['quota']>
const QUOTA_TIMEOUT_MS = 20_000

/** The windows of an answer of `agy usage --json` that count for `model`: the `gemini-...` models are one group, all others the second. One without a share from 0 to 1 is left out. */
function readWindows(answer: any, model: string): Quota['windows'] {
  const windows: Quota['windows'] = {}
  const group = model.startsWith('gemini-') ? 'gemini' : '3p'
  const names: Record<string, string> = { [`${group}-5h`]: 'five_hour', [`${group}-weekly`]: 'seven_day' }
  for (const bucket of answer.status === 'SUCCESS' ? answer.command.data.groups.flatMap((each: any) => each.buckets) : []) {
    const name = names[bucket?.id]
    const left = bucket?.remaining_fraction
    if (name === undefined || typeof left !== 'number' || !(left >= 0 && left <= 1)) continue
    const resets = new Date(String(bucket.reset_time))
    windows[name] = { percentUsed: 100 - left * 100, ...(Number.isNaN(resets.getTime()) ? {} : { resetsAt: resets.toISOString() }) }
  }
  return windows
}

/** Asks how much quota is used, which spends no turn. It ends the process on abort and after `QUOTA_TIMEOUT_MS`, and never throws; what it cannot read is `{}`. */
async function quotaOf(
  config: Settled,
  deps: Deps,
  { model }: Account,
  env: Record<string, string>,
  signal: AbortSignal,
): Promise<{ quota?: Quota; unavailable?: 'signed-out' }> {
  if (!existsSync(loginFile())) return { unavailable: 'signed-out' }
  try {
    const handle = spawn(deps.subprocess, {
      argv: [config.command, 'usage', '--json'],
      cwd: homedir(),
      env,
      stdin: '',
      signal: AbortSignal.any([signal, AbortSignal.timeout(QUOTA_TIMEOUT_MS)]),
    })
    await handle.done
    const windows = readWindows(JSON.parse(handle.stdout()), model)
    return Object.keys(windows).length === 0 ? {} : { quota: { observedAt: new Date().toISOString(), windows } }
  } catch {
    return {}
  }
}

/** One turn, and after one that failed the question whether the quota is used up: the words with which the CLI says so are not known. */
async function turnOf(config: Settled, deps: Deps, { request, worktree, dir, signal, limit }: TurnContext, account: Account): Promise<TurnOutcome> {
  const temporary = join(dir, 'tmp')
  const text = `${prompt(request, worktree, limit)}\n\n${limitsOf(worktree, temporary)}`
  const bytes = Buffer.byteLength(text)
  if (bytes > PROMPT_BYTES)
    return {
      failure: `the prompt is too long for Antigravity: it has ${bytes} bytes, and at most ${PROMPT_BYTES} are sent, because the CLI cuts a longer one`,
      unavailable: 'too-long',
      prompt: text,
    }
  if (!existsSync(loginFile()))
    return { failure: `the Account ${account.ref} is signed out: run agy login --no-browser`, unavailable: 'signed-out', prompt: text }
  const mark = { [ATTEMPT_ENV]: request.attempt }
  if (request.base) await cloneInto(worktree, request.base, mark, signal)
  mkdirSync(temporary, { mode: 0o700 })
  // The CLI runs the hooks and starts the MCP servers that `.agents` of the directory it starts in names, outside its sandbox: never the checkout.
  const away = join(dir, 'away')
  mkdirSync(away, { mode: 0o700 })
  const settingsFile = join(dir, 'settings.json')
  const schemaFile = join(dir, 'result-schema.json')
  writeFileSync(settingsFile, JSON.stringify(settingsOf(worktree, temporary)), { mode: 0o600 })
  writeFileSync(schemaFile, finalResultSchema(request, { counts: false }), { mode: 0o600 })
  const env = { ...cliEnv(), ...mark }
  // Not the time of day, which can be set back.
  const started = performance.now()
  const handle = spawn(deps.subprocess, {
    argv: [
      config.command,
      '--model',
      account.model,
      '--settings',
      settingsFile,
      '--sandbox',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--json-schema',
      schemaFile,
      '--disable-slash-commands',
      '--no-server',
    ],
    cwd: away,
    env: { ...env, TMPDIR: temporary },
    stdin: `${JSON.stringify({ event: 'user', message: { content: text } })}\n`,
    signal,
  })
  const ended = await handle.done
  const log = handle.stdout()
  const status = `${config.command} ${ended.signal ? `was killed by ${ended.signal}` : `exited with status ${ended.exitCode}`}`
  const outcome: TurnOutcome = { prompt: text, log, model: account.model, ...read(log, status, handle.stderr().trim(), ended.exitCode === 0) }
  outcome.usage = { ...outcome.usage, durationMs: Math.round(performance.now() - started) }
  if (outcome.failure === undefined || signal.aborted) return outcome
  const { quota } = await quotaOf(config, deps, account, env, signal)
  if (quota === undefined) return outcome
  const spent = Object.values(quota.windows).some(({ percentUsed }) => percentUsed >= 100)
  return { ...outcome, quota, ...(spent ? { unavailable: 'quota', failure: clip(`Antigravity is out of quota: ${outcome.failure}`) } : {}) }
}

/** What the CLI's stream says; `status` is how the process ended, in words, and `normally` whether that was with 0. */
function read(log: string, status: string, stderr: string, normally: boolean): TurnOutcome {
  let model: string | undefined
  let result: any
  for (const event of jsonLines(log, (line) => line.startsWith('{'))) {
    if (event.event === 'init' && typeof event.init?.model === 'string') model = event.init.model
    else if (event.event === 'result') result = event.result
  }
  const { input_tokens: inputTokens, cache_read_tokens: cacheReadTokens, output_tokens: outputTokens } = result?.usage ?? {}
  const kept: TurnOutcome = {
    ...(model === undefined ? {} : { model }),
    // The cached tokens are a part of the input, and those of thinking a part of the output.
    usage: {
      ...(isCount(inputTokens) ? { inputTokens } : {}),
      ...(isCount(cacheReadTokens) ? { cacheReadTokens } : {}),
      ...(isCount(outputTokens) ? { outputTokens } : {}),
    },
  }
  const failed = (why: string): TurnOutcome => ({ ...kept, failure: clip(why) })
  if (!result) return failed(`${status} without a result${stderr ? `: ${stderr.slice(-300)}` : ''}`)
  if (result.status !== 'SUCCESS')
    return failed(typeof result.error === 'string' && result.error ? result.error : `the CLI ended its turn with the status ${result.status}`)
  // It ends the turn, with the status SUCCESS and no answer.
  if (result.denied_actions?.length)
    return failed(
      `the settings of the run refused what the model tried, which ended the turn: ${result.denied_actions.map((each: any) => `${each?.action} (${each?.display_name})`).join(', ')}`,
    )
  const final = finalResult(result.structured_output, 'text')
  if (typeof final === 'string') return failed(final)
  if (final.status === 'blocked') return failed(`the Worker is blocked: ${final.reason || 'no reason given'}`)
  // The text of a CLI that did not end is an answer where the time limit stopped it (`runAttempt`).
  return { ...kept, summary: final.reason, text: final.text!, ...(normally ? {} : { failure: status }) }
}

/** The Workers a config gives, without registering them; it throws when the row refuses the config. */
export const rowWorkers = (ctx: Context, config: unknown) => antigravityWorkers(config, { subprocess: ctx.subprocess })

export function apply(ctx: Context, config: unknown): void {
  for (const worker of rowWorkers(ctx, config)) ctx.effect(() => ctx.work.registerWorker(worker))
}
