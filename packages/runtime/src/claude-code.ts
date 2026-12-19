/**
 * The Profile row `claude-code`: a Worker that runs the Claude Code CLI in the Attempt's worktree, confined by the CLI's own
 * sandbox, and returns what it changed as one commit.
 */
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { git } from '@system/git'
import type { WorkerPort, WorkerRequest, WorkerResult } from '@system/work'
import { runAttempt, spawn, workerEnv, type TurnContext, type TurnOutcome } from './index.ts'
import { VENDOR_PHRASE, vendorFailure } from './vendor-text.ts'

export const name = 'claude-code'
export const inject = ['work', 'subprocess']

export interface ClaudeCodeConfig {
  /** The CLI to run. Default `claude`. */
  command?: string
  /** Passed as `--model`; absent, the CLI's own default. */
  model?: string
  /** The backstop for one Attempt. Default 60. */
  timeoutMinutes?: number
  /** Where Attempt directories go. Default `<tmpdir>/system-attempts`, outside the Host home so the Host home can be denied whole. */
  root?: string
  /** Absolute paths the Worker may not read, besides the Host home and the CLI's login file. */
  denyRead?: string[]
  /** Absolute paths the Worker's commands may write besides the worktree, for example a package manager's store. */
  allowWrite?: string[]
  /** Domains the Worker's commands may reach. Default none: no network. */
  allowedDomains?: string[]
}

const KEYS = ['command', 'model', 'timeoutMinutes', 'root', 'denyRead', 'allowWrite', 'allowedDomains']
/** Names the Worker in records. One row, one Worker, until Accounts give a row its own name. */
const REF = 'claude-code/1'

interface Settled {
  command: string
  model: string | undefined
  timeoutMs: number
  root: string
  denyRead: string[]
  allowWrite: string[]
  allowedDomains: string[]
}

function strings(config: Record<string, unknown>, key: string, absolute: boolean): string[] {
  const value = config[key] ?? []
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || v === '')) throw new Error(`claude-code config: ${key} must be a list of non-empty strings`)
  if (absolute && value.some((v) => !isAbsolute(v))) throw new Error(`claude-code config: ${key} must hold absolute paths, got ${JSON.stringify(value.find((v) => !isAbsolute(v)))}`)
  return value as string[]
}

/** Checks a row's config by hand and fills in the defaults; a wrong field is an error that names it. */
function settle(input: unknown): Settled {
  if (input !== undefined && (typeof input !== 'object' || input === null || Array.isArray(input))) throw new Error('claude-code config must be an object')
  const config = (input ?? {}) as Record<string, unknown>
  for (const key of Object.keys(config)) if (!KEYS.includes(key)) throw new Error(`claude-code config: unknown field ${key} (known: ${KEYS.join(', ')})`)
  const text = (key: string, fallback: string | undefined): string | undefined => {
    const value = config[key]
    if (value === undefined) return fallback
    if (typeof value !== 'string' || value === '') throw new Error(`claude-code config: ${key} must be a non-empty string`)
    return value
  }
  const minutes = config.timeoutMinutes ?? 60
  const ms = typeof minutes === 'number' ? minutes * 60_000 : NaN
  // Node reduces an out-of-range timer to 1 ms, turning a wide backstop into an immediate stop.
  if (!(ms >= 1 && ms <= 2 ** 31 - 1)) throw new Error(`claude-code config: timeoutMinutes must be a number of minutes up to ${Math.floor((2 ** 31 - 1) / 60_000)}, got ${JSON.stringify(minutes)}`)
  const root = text('root', join(tmpdir(), 'system-attempts'))!
  if (!isAbsolute(root)) throw new Error(`claude-code config: root must be an absolute path, got ${JSON.stringify(root)}`)
  return {
    command: text('command', 'claude')!,
    model: text('model', undefined),
    timeoutMs: ms,
    root,
    denyRead: strings(config, 'denyRead', true),
    allowWrite: strings(config, 'allowWrite', true),
    allowedDomains: strings(config, 'allowedDomains', false),
  }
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
 * The CLI's per-run settings: its own sandbox on and required, reads of the Host home and any `denyRead` refused for the
 * sandboxed commands and for the Read and Edit tools, writes allowed in the worktree and `allowWrite` only, no network but
 * `allowedDomains`, and no push, stash or GitHub CLI. `denyWrite` takes back the parts of the repository's git directory that
 * would change the operator's repository (see `gitGuards`).
 */
function settingsFor(config: Pick<Settled, 'allowWrite' | 'allowedDomains'>, worktree: string, denied: string[], denyWrite: string[]) {
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem: { denyRead: denied, allowWrite: [worktree, ...config.allowWrite], denyWrite },
      network: { allowedDomains: config.allowedDomains },
    },
    permissions: {
      deny: [...denied.flatMap((p) => [...rules('Read', p), ...rules('Edit', p)]), 'Bash(git push *)', 'Bash(git stash *)', 'Bash(gh *)'],
    },
    autoMemoryEnabled: false,
  }
}

interface ClaudeResult {
  is_error?: boolean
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
  summary?: string
  usage?: { inputTokens: number; outputTokens: number; costUsd?: number }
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
  if (!terminal) return { ok: false, noResult: true, message: 'Claude Code printed no result event' }
  // A successful prose follow-up keeps the last structured result. A terminal failure must report its own cause.
  const last = terminal.is_error === false ? (results.findLast((r) => r.structured_output !== undefined) ?? terminal) : terminal
  // `modelUsage` counts subagents, `usage` does not; use it when every result has it.
  const byModel = results.every((r) => r.modelUsage && Object.keys(r.modelUsage).length > 0)
  const usage = totalUsage(results, byModel)
  const base = { ...(usage ? { usage } : {}) }
  if (last.is_error !== false) return { ...base, ok: false, message: String(last.result ?? last.subtype ?? 'Claude Code reported an error') }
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
function argvFor(config: Pick<Settled, 'command' | 'model'>, settingsFile: string): string[] {
  return [
    config.command,
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    ...(config.model ? ['--model', config.model] : []),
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

/** The Worker, ready to run Attempts. `deps.subprocess` is the DSH subprocess service. */
export function claudeCodeWorker(input: unknown, deps: { subprocess: SubprocessRuntime }): WorkerPort {
  const config = settle(input)
  return {
    ref: REF,
    runtime: 'claude-code',
    capabilities: ['develop.implement'],
    run(request) {
      mkdirSync(config.root, { recursive: true, mode: 0o700 })
      const root = realpathSync(config.root)
      return runAttempt({ request, root, timeoutMs: config.timeoutMs, turn: (turn) => turnOf(config, deps.subprocess, request, turn) })
    },
  }
}

async function turnOf(config: Settled, subprocess: SubprocessRuntime, request: WorkerRequest, { worktree, dir, signal }: TurnContext): Promise<TurnOutcome> {
  const text = prompt(request, worktree)
  const denied = [...new Set([...hostPaths(), ...config.denyRead])]
  const inside = denied.find((p) => worktree === p || worktree.startsWith(`${p}/`))
  if (inside !== undefined) return { failure: `the attempt root ${config.root} is inside ${inside}, which a Worker may not read: set root elsewhere`, prompt: text }
  const settingsFile = join(dir, 'settings.json')
  writeFileSync(settingsFile, `${JSON.stringify(settingsFor(config, worktree, denied, await gitGuards(request.base.repository)), null, 2)}\n`, { mode: 0o600 })
  const started = Date.now()
  let outcome: { exitCode: number | null; signal: string | null }
  const handle = (() => {
    try {
      return spawn(subprocess, {
        argv: argvFor(config, settingsFile),
        cwd: worktree,
        env: { ...workerEnv(), CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' },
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
  const kept = { log, prompt: text, usage }
  const stderr = handle.stderr().trim()
  const exited = outcome.exitCode !== 0 || outcome.signal !== null
  const status = outcome.signal ? `was killed by ${outcome.signal}` : `exited with status ${outcome.exitCode}`
  if (!parsed.ok) {
    // The CLI's own account, when it gave one; without a result event its exit status and the end of stderr are all there is.
    if (parsed.noResult) return { ...kept, failure: clip(`${config.command} ${exited ? status : 'printed no result event'}${stderr ? `: ${stderr.slice(-300)}` : ''}`) }
    const kind = vendorFailure(parsed.message)
    return { ...kept, failure: clip(kind ? `${VENDOR_PHRASE[kind]}: ${parsed.message}` : parsed.message) }
  }
  if (exited) return { ...kept, failure: clip(`${config.command} ${status}${stderr ? `: ${stderr.slice(-300)}` : ''}`) }
  return { ...kept, ...(parsed.summary === undefined ? {} : { summary: parsed.summary }) }
}

export function apply(ctx: Context, config: unknown): void {
  const worker = claudeCodeWorker(config, { subprocess: ctx.subprocess })
  ctx.effect(() => ctx.work.registerWorker(worker))
}
