/**
 * The Profile row `claude-code`: a Worker that runs the Claude Code CLI in the Attempt's worktree, confined by the CLI's own
 * sandbox, and returns what it changed as one commit.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { git } from '@system/git'
import type { WorkerPort, WorkerRequest, WorkerResult } from '@system/work'
import { runAttempt, spawn, workerEnv, type TurnContext, type TurnOutcome } from './index.ts'
import { VENDOR_PHRASE, vendorFailure } from './vendor-text.ts'
import { z } from 'zod'

type Quota = NonNullable<WorkerResult['quota']>
type Unavailable = NonNullable<WorkerResult['unavailable']>

export const name = 'claude-code'
export const inject = ['work', 'subprocess', 'credentials']

/** The Worker on the operator's own login, when the row lists no Account. */
const REF = 'claude-code/1'
const TIERS = ['economy', 'standard', 'frontier'] as const
const absolute = z.string().refine(isAbsolute, 'must be an absolute path')

/** One login of the CLI. It keeps its state in a directory of its own and signs in with the token the credentials service holds under `tokenRef`. */
const accountSchema = z
  .object({
    /** How records name the Worker: `claude-code/<number>`. A number is not given to another login later. */
    ref: z.string().regex(/^claude-code\/[1-9][0-9]*$/, 'an Account is named claude-code/<number>'),
    /** The name of the credential that holds this login's token, as `claude setup-token` prints it. */
    tokenRef: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'a credential name is a shell identifier'),
    /** The CLI's config directory for this login (`CLAUDE_CONFIG_DIR`). Default `accounts/<ref>` in the Host home; a relative path is taken from `accounts` there. */
    configDir: z.string().min(1).optional(),
    /** The model of each tier this Account offers. A step that asks for a tier goes only to an Account that maps it. */
    models: z.object({ economy: z.string().min(1).optional(), standard: z.string().min(1).optional(), frontier: z.string().min(1).optional() }).strict().default({}),
    /** The steps this Account may take. */
    capabilities: z.array(z.string().min(1)).min(1).default(['develop.implement']),
  })
  .strict()

const configSchema = z
  .object({
    /** The CLI to run. */
    command: z.string().min(1).default('claude'),
    /** `--model` when an Account maps no model; absent, the CLI's own default. */
    model: z.string().min(1).optional(),
    /** The backstop for one Attempt, not a budget. Node reduces an out-of-range timer to 1 ms, so the range is checked. */
    timeoutMinutes: z.number().positive().max(Math.floor((2 ** 31 - 1) / 60_000)).default(60),
    /** Where Attempt directories go: outside the Host home, so the Host home can be denied. */
    root: absolute.default(join(tmpdir(), 'system-attempts')),
    /** The CLI's own sandbox for the Worker's commands. Off in the Development phase (ADR-0009); true turns it on. */
    sandbox: z.boolean().default(false),
    /** Paths the Worker may not read, besides the Host home and the CLI's login file. */
    denyRead: z.array(absolute).default([]),
    /** Paths the Worker's commands may write besides the worktree, for example a package manager's store. */
    allowWrite: z.array(absolute).default([]),
    /** Domains the Worker's commands may reach. None: no network. */
    allowedDomains: z.array(z.string().min(1)).default([]),
    /** The logins to run on, one Worker each. None: one Worker, `claude-code/1`, on the operator's own login. */
    accounts: z.array(accountSchema).default([]),
  })
  .strict()
export type ClaudeCodeConfig = z.input<typeof configSchema>
type Settled = z.output<typeof configSchema>
/** An Account with its config directory settled. */
type Signed = Settled['accounts'][number] & { configDir: string }

/** The credentials service, as far as this row uses it. */
export interface Credentials {
  resolve(ref: CredentialRef): Promise<{ value: string } | undefined>
}

/** The structured result the Worker ends with. */
const FINAL_RESULT_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'blocked'] },
    reason: { type: 'string' },
  },
  required: ['status', 'reason'],
  additionalProperties: false,
})

/**
 * The prompt of one Attempt: the role, the Task's instructions, where the Worker is and what System does with its work, and
 * the Check it will have to pass.
 */
function prompt(request: WorkerRequest, worktree: string): string {
  return [
    'You are a Worker for System, a work control plane. Complete this one step, then stop.',
    '',
    `Step: ${request.step}`,
    '',
    'Instructions:',
    request.instructions,
    '',
    `Your working directory is ${worktree}.`,
    `It is a git checkout of commit ${request.base.commit}. Make your changes there and leave them in the working tree: System captures the working tree as one commit.`,
    'Committing is not needed, and the sandbox may refuse it. Do not push, stash or open pull requests.',
    '',
    'Do not read or change anything outside the working directory.',
    'Run each command in the foreground and wait for it, however long it takes while it keeps printing; do not start background jobs or monitors.',
    `Write the test first: a change of behaviour starts with a test you have seen fail for the reason you predicted. Your change must pass this Check, which System runs after you finish: \`${request.check.run}\`. Before you finish, run focused tests (the tests of the files you changed and the tests you wrote) and the typecheck, and fix your change until they pass. Leave the full Check to System. If a check cannot pass for a reason outside your change, say so in your final message.`,
    '',
    'End with the structured result: status "done" when the change is complete, or "blocked" with the reason when you cannot complete it.',
  ].join('\n')
}

/** A path as a permission rule: `//` is the start of the absolute path in the CLI's rule syntax. */
const rules = (tool: 'Read' | 'Edit', path: string) => [`${tool}(/${path})`, `${tool}(/${path}/**)`]

/**
 * The CLI lets a Worker write the git directory of the repository its worktree belongs to, so that `git commit` works in a
 * linked worktree; that includes refs, HEAD, config and hooks of the operator's repository. Those that exist are denied
 * again. Only existing ones: a denied path that does not exist is mounted as an unreadable placeholder and breaks git. Objects
 * stay writable, a known limit (README).
 */
async function gitGuards(repository: string): Promise<string[]> {
  const common = (await git(repository, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()
  return ['refs', 'HEAD', 'packed-refs', 'config', 'config.worktree', 'hooks', 'info'].map((p) => join(common, p)).filter((p) => existsSync(p))
}

/** The Host's own homes and the CLI's login file, which a Worker never reads. */
function hostPaths(): string[] {
  const home = homedir()
  const paths = [process.env.DSH_HOME, process.env.SYSTEM_HOME, join(home, '.system'), join(home, '.dsh'), join(home, '.claude', '.credentials.json')]
  return paths.filter((p): p is string => p !== undefined && p !== '' && isAbsolute(p))
}

/**
 * The CLI's per-run settings. Always: the Read and Edit tools are refused the Host home and any `denyRead`, and there is no
 * push, stash or GitHub CLI. With `sandbox` on, the CLI's own sandbox is on and required for every command: the same reads
 * refused, writes in the worktree and `allowWrite` only, no network but `allowedDomains`, and `denyWrite` takes back the
 * parts of the repository's git directory that would change the operator's repository (see `gitGuards`). With it off, a
 * command the Worker runs has the operator's own access.
 */
function settingsFor(config: Pick<Settled, 'sandbox' | 'allowWrite' | 'allowedDomains'>, worktree: string, denied: string[], denyWrite: string[]) {
  return {
    sandbox: config.sandbox
      ? {
          enabled: true,
          failIfUnavailable: true,
          autoAllowBashIfSandboxed: true,
          allowUnsandboxedCommands: false,
          filesystem: { denyRead: denied, allowWrite: [worktree, ...config.allowWrite], denyWrite },
          network: { allowedDomains: config.allowedDomains },
        }
      : { enabled: false },
    permissions: {
      deny: [...denied.flatMap((p) => [...rules('Read', p), ...rules('Edit', p)]), 'Bash(git push *)', 'Bash(git stash *)', 'Bash(gh *)'],
    },
    autoMemoryEnabled: false,
  }
}

interface ClaudeResult {
  is_error?: boolean
  /** The HTTP status of the API error behind a failed result: 401 for a login the API refuses, 429 for a limit. */
  api_error_status?: number | null
  result?: unknown
  structured_output?: unknown
  subtype?: string
  usage?: Record<string, number>
  total_cost_usd?: unknown
  modelUsage?: Record<string, unknown>
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const isPrice = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

/** One model's entry of a result's `modelUsage`, which includes the models of subagents. */
function modelCounts(m: unknown) {
  const u = (m ?? {}) as Record<string, unknown>
  return { input: u.inputTokens, read: u.cacheReadInputTokens, write: u.cacheCreationInputTokens, output: u.outputTokens, cost: u.costUSD }
}

/** A result's `usage`, which excludes subagents; its cost, `total_cost_usd`, includes them. */
function usageCounts(r: ClaudeResult) {
  const u = r.usage ?? {}
  return { input: u.input_tokens, read: u.cache_read_input_tokens, write: u.cache_creation_input_tokens, output: u.output_tokens, cost: r.total_cost_usd }
}

/**
 * What the results add up to, over every model of each when `byModel`. A part without both input and output makes the total
 * unknown, never a partial sum. Input is the fresh tokens plus cache reads and writes. A cost that is not reported whole is
 * left out, so a half-reported one never reads as a cheaper run.
 */
function totalUsage(results: ClaudeResult[], byModel: boolean): { inputTokens: number; outputTokens: number; costUsd?: number } | undefined {
  const parts = results.flatMap((r) => (byModel ? Object.values(r.modelUsage!).map(modelCounts) : [usageCounts(r)]))
  let inputTokens = 0
  let outputTokens = 0
  let costUsd: number | undefined = 0
  for (const { input, read, write, output, cost } of parts) {
    if (!isCount(input) || !isCount(output) || (read !== undefined && !isCount(read)) || (write !== undefined && !isCount(write))) return undefined
    inputTokens += input + (read ?? 0) + (write ?? 0)
    outputTokens += output
    costUsd = costUsd !== undefined && isPrice(cost) ? costUsd + cost : undefined
  }
  return { inputTokens, outputTokens, ...(costUsd === undefined ? {} : { costUsd }) }
}

const REASON_CHARS = 500
const clip = (text: string) => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= REASON_CHARS ? one : `${one.slice(0, REASON_CHARS - 1)}…`
}

/** What the CLI printed, read: whether the run is done, and why not. */
interface Parsed {
  ok: boolean
  message: string
  /** The CLI printed no `result` event at all. */
  noResult?: true
  apiStatus?: number
  summary?: string
  usage?: { inputTokens: number; outputTokens: number; costUsd?: number }
  quota?: Quota
}

const isShare = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
const isoOf = (seconds: unknown): string | undefined => (typeof seconds === 'number' && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : undefined)

/** One window of a `rate_limit_event`: a share used from 0 to 1, or full when it is rejected and gives none. */
function windowOf(w: unknown): { percentUsed: number; resetsAt?: string } | undefined {
  if (!w || typeof w !== 'object') return undefined
  const { utilization, resetsAt, status } = w as Record<string, unknown>
  const percentUsed = isShare(utilization) ? Math.min(100, Math.round(utilization * 100)) : status === 'rejected' ? 100 : undefined
  if (percentUsed === undefined) return undefined
  const reset = isoOf(resetsAt)
  return { percentUsed, ...(reset === undefined ? {} : { resetsAt: reset }) }
}

/** The last `rate_limit_event` line as a Quota reading. A line of another shape gives none. */
function readQuota(stdout: string): Quota | undefined {
  let found: Quota | undefined
  for (const line of stdout.split('\n')) {
    if (!line.includes('rate_limit_event')) continue
    try {
      const event = JSON.parse(line)
      if (event?.type !== 'rate_limit_event') continue
      const info = event.rate_limit_info ?? {}
      const windows: Quota['windows'] = {}
      if (info.unifiedWindows && typeof info.unifiedWindows === 'object') {
        for (const [name, w] of Object.entries(info.unifiedWindows)) {
          const window = windowOf(w)
          if (window) windows[name] = window
        }
      } else if (typeof info.rateLimitType === 'string') {
        const window = windowOf(info)
        if (window) windows[info.rateLimitType] = window
      }
      if (Object.keys(windows).length > 0) found = { observedAt: new Date().toISOString(), windows }
    } catch {
      continue
    }
  }
  return found
}

/** `stream-json` prints one `result` per turn, so a follow-up turn adds one; usage is summed over all of them. */
function parse(stdout: string): Parsed {
  const results: ClaudeResult[] = []
  for (const line of stdout.split('\n')) {
    if (!line.includes('"result"')) continue
    try {
      const event = JSON.parse(line)
      if (event?.type === 'result') results.push(event)
    } catch {
      continue
    }
  }
  const terminal = results.at(-1)
  const quota = readQuota(stdout)
  if (!terminal) return { ...(quota ? { quota } : {}), ok: false, noResult: true, message: 'Claude Code printed no result event' }
  // A successful prose follow-up keeps the last structured result. A terminal failure must report its own cause.
  const last = terminal.is_error === false ? (results.findLast((r) => r.structured_output !== undefined) ?? terminal) : terminal
  // `modelUsage` counts subagents, `usage` does not; use it when every result has it.
  const byModel = results.every((r) => r.modelUsage && Object.keys(r.modelUsage).length > 0)
  const usage = totalUsage(results, byModel)
  const base = { ...(usage ? { usage } : {}), ...(quota ? { quota } : {}) }
  if (last.is_error !== false) {
    const apiStatus = typeof last.api_error_status === 'number' ? { apiStatus: last.api_error_status } : {}
    return { ...base, ...apiStatus, ok: false, message: String(last.result ?? last.subtype ?? 'Claude Code reported an error') }
  }
  const final = finalResult(last.structured_output)
  if (typeof final === 'string') return { ...base, ok: false, message: final }
  if (final.status === 'blocked') return { ...base, ok: false, message: `the Worker is blocked: ${final.reason || 'no reason given'}` }
  return { ...base, ok: true, message: final.reason, summary: final.reason }
}

/** The `{status: done|blocked, reason}` the Worker ended with, or what is wrong with it. */
function finalResult(value: unknown): { status: 'done' | 'blocked'; reason: string } | string {
  if (value === undefined) return 'missing structured final result'
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'invalid structured final result: expected an object'
  const obj = value as Record<string, unknown>
  if (Object.keys(obj).length !== 2 || (obj.status !== 'done' && obj.status !== 'blocked') || typeof obj.reason !== 'string')
    return 'invalid structured final result: expected {status: done|blocked, reason}'
  return { status: obj.status, reason: obj.reason }
}

/** The command line of one run: the prompt is on stdin, not here. */
function argvFor(command: string, model: string | undefined, settingsFile: string): string[] {
  return [
    command,
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    ...(model ? ['--model', model] : []),
    '--permission-mode',
    'acceptEdits',
    '--settings',
    settingsFile,
    // Only the repository's own settings: not the operator's hooks, plugins, permissions or environment.
    '--setting-sources',
    'project',
    '--strict-mcp-config',
    '--mcp-config',
    '{"mcpServers":{}}',
    '--disable-slash-commands',
    '--json-schema',
    FINAL_RESULT_SCHEMA,
    '--allowedTools',
    'Bash',
    '--disallowedTools',
    'AskUserQuestion',
    'WebFetch',
    'WebSearch',
    'Monitor',
  ]
}

/** The Host home, which the launcher sets for every row. */
const hostHome = () => process.env.DSH_HOME ?? join(homedir(), '.system')

/**
 * The Workers of the row, ready to run Attempts: one for each Account, or one on the operator's own login when the row
 * lists no Account. `deps.subprocess` and `deps.credentials` are the DSH services.
 */
export function claudeCodeWorkers(input: unknown, deps: { subprocess: SubprocessRuntime; credentials?: Credentials }): WorkerPort[] {
  const parsed = configSchema.safeParse(input ?? {})
  if (!parsed.success) throw new Error(`the config of the claude-code row is not valid: ${z.prettifyError(parsed.error)}`)
  const config = parsed.data
  const worker = (ref: string, capabilities: string[], account?: Signed): WorkerPort => ({
    ref,
    runtime: 'claude-code',
    capabilities,
    run(request) {
      mkdirSync(config.root, { recursive: true, mode: 0o700 })
      const root = realpathSync(config.root)
      return runAttempt({ request, root, timeoutMs: config.timeoutMinutes * 60_000, turn: (turn) => turnOf(config, deps, request, turn, account) })
    },
    ...(account ? { quota: (signal: AbortSignal) => quotaOf(config, deps, account, signal) } : {}),
  })
  if (config.accounts.length === 0) return [worker(REF, ['develop.implement'])]
  if (!deps.credentials) throw new Error('the claude-code row lists Accounts, and no credentials service holds their tokens')
  const refs = config.accounts.map((account) => account.ref)
  const twice = refs.find((ref, index) => refs.indexOf(ref) !== index)
  if (twice !== undefined) throw new Error(`the config of the claude-code row lists the Account ${twice} twice`)
  return config.accounts.map((account) => {
    const given = account.configDir ?? account.ref
    const dir = isAbsolute(given) ? given : join(hostHome(), 'accounts', given)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const tiers = TIERS.filter((tier) => account.models[tier] !== undefined).map((tier) => `tier.${tier}`)
    return worker(account.ref, [...account.capabilities, ...tiers], { ...account, configDir: realpathSync(dir) })
  })
}

const QUOTA_PROMPT = 'Reply with the single word: ok'
const QUOTA_TIMEOUT_MS = 60_000

/**
 * Asks an Account how much quota is used: one small run of the CLI at the economy model, in an empty directory of its own.
 * It never throws; what it cannot read is `{}`.
 */
async function quotaOf(config: Settled, deps: { subprocess: SubprocessRuntime; credentials?: Credentials }, account: Signed, signal: AbortSignal): Promise<{ quota?: Quota; unavailable?: Unavailable }> {
  let dir: string | undefined
  try {
    const token = (await deps.credentials!.resolve(credentialRef(account.tokenRef)))?.value
    if (!token) return { unavailable: 'signed-out' }
    mkdirSync(config.root, { recursive: true, mode: 0o700 })
    dir = mkdtempSync(join(realpathSync(config.root), 'quota-'))
    const model = account.models.economy ?? account.models.standard ?? config.model
    const handle = spawn(deps.subprocess, {
      argv: [config.command, '-p', '--output-format', 'stream-json', '--verbose', ...(model ? ['--model', model] : []), '--no-session-persistence', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands', '--setting-sources', 'project', '--tools', ''],
      cwd: dir,
      env: { ...workerEnv(), CLAUDE_CONFIG_DIR: account.configDir, CLAUDE_CODE_OAUTH_TOKEN: token, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' },
      stdin: QUOTA_PROMPT,
      signal: AbortSignal.any([signal, AbortSignal.timeout(QUOTA_TIMEOUT_MS)]),
    })
    await handle.done
    const parsed = parse(handle.stdout())
    if (parsed.apiStatus === 401) return { unavailable: 'signed-out' }
    if (parsed.apiStatus === 429) return { unavailable: 'quota', ...(parsed.quota ? { quota: parsed.quota } : {}) }
    return parsed.quota ? { quota: parsed.quota } : {}
  } catch {
    return {}
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
}

async function turnOf(
  config: Settled,
  deps: { subprocess: SubprocessRuntime; credentials?: Credentials },
  request: WorkerRequest,
  { worktree, dir, signal }: TurnContext,
  account?: Signed,
): Promise<TurnOutcome> {
  const text = prompt(request, worktree)
  // The token is read for each Attempt, so a token the operator replaced is used by the next one.
  const token = account && (await deps.credentials!.resolve(credentialRef(account.tokenRef)))?.value
  if (account && !token) return { failure: `the credential ${account.tokenRef} of the Account ${account.ref} is not set`, unavailable: 'signed-out', prompt: text }
  const model = account ? ((request.tier ? account.models[request.tier] : account.models.standard) ?? config.model) : config.model
  const denied = [...new Set([...hostPaths(), ...(account ? [account.configDir] : []), ...config.denyRead])]
  const inside = denied.find((p) => worktree === p || worktree.startsWith(`${p}/`))
  if (inside !== undefined) return { failure: `the attempt root ${config.root} is inside ${inside}, which a Worker may not read: set root elsewhere`, prompt: text }
  const settingsFile = join(dir, 'settings.json')
  // The CLI signs in with the token and keeps its state in the Account's directory. Its commands get neither: the CLI
  // sources CLAUDE_ENV_FILE before each one, which takes the token out of their environment, and the directory is denied.
  const login: Record<string, string> = {}
  if (account) {
    const envFile = join(dir, 'env.sh')
    writeFileSync(envFile, 'unset CLAUDE_CODE_OAUTH_TOKEN\n', { mode: 0o600 })
    Object.assign(login, { CLAUDE_CONFIG_DIR: account.configDir, CLAUDE_CODE_OAUTH_TOKEN: token!, CLAUDE_ENV_FILE: envFile })
  }
  writeFileSync(settingsFile, `${JSON.stringify(settingsFor(config, worktree, denied, config.sandbox ? await gitGuards(request.base.repository) : []), null, 2)}\n`, { mode: 0o600 })
  const started = Date.now()
  let outcome: { exitCode: number | null; signal: string | null }
  const handle = (() => {
    try {
      return spawn(deps.subprocess, {
        argv: argvFor(config.command, model, settingsFile),
        cwd: worktree,
        env: { ...workerEnv(), ...login, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' },
        stdin: text,
        signal,
      })
    } catch (error) {
      throw new Error(`could not start ${config.command}: ${error instanceof Error ? error.message : String(error)}`)
    }
  })()
  try {
    outcome = await handle.done
  } catch (error) {
    throw new Error(`could not run ${config.command}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const log = handle.stdout()
  const durationMs = Date.now() - started
  const parsed = parse(log)
  const usage: WorkerResult['usage'] = { ...parsed.usage, durationMs }
  const kept = { log, prompt: text, usage, ...(parsed.quota ? { quota: parsed.quota } : {}) }
  const stderr = handle.stderr().trim()
  const exited = outcome.exitCode !== 0 || outcome.signal !== null
  const status = outcome.signal ? `was killed by ${outcome.signal}` : `exited with status ${outcome.exitCode}`
  if (!parsed.ok) {
    // The CLI's own account, when it gave one; without a result event its exit status and the end of stderr are all there is.
    if (parsed.noResult) return { ...kept, failure: clip(`${config.command} ${exited ? status : 'printed no result event'}${stderr ? `: ${stderr.slice(-300)}` : ''}`) }
    // The HTTP status the CLI reports says it first; its words are read only where it gives none.
    const kind = parsed.apiStatus === 401 ? 'signed-out' : parsed.apiStatus === 429 ? 'quota' : vendorFailure(parsed.message)
    // Out of quota or signed out is about the login, not the Task: the controller may ask another Worker.
    const unavailable = kind === 'quota' || kind === 'signed-out' ? { unavailable: kind } : {}
    return { ...kept, ...unavailable, failure: clip(kind ? `${VENDOR_PHRASE[kind]}: ${parsed.message}` : parsed.message) }
  }
  if (exited) return { ...kept, failure: clip(`${config.command} ${status}${stderr ? `: ${stderr.slice(-300)}` : ''}`) }
  return { ...kept, ...(parsed.summary === undefined ? {} : { summary: parsed.summary }) }
}

export function apply(ctx: Context, config: unknown): void {
  for (const worker of claudeCodeWorkers(config, { subprocess: ctx.subprocess, credentials: ctx.credentials })) ctx.effect(() => ctx.work.registerWorker(worker))
}
