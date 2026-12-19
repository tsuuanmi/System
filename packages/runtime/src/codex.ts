/**
 * The Profile row `codex`: one Worker for each Codex Account it lists, each running the Codex CLI (`codex exec`) in the
 * Attempt's worktree and returning what it changed as one commit.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { WorkerPort, WorkerRequest, WorkerResult } from '@system/work'
import { clip, finalResult, FINAL_RESULT_SCHEMA, prompt, runAttempt, spawn, workerEnv, type TurnContext, type TurnOutcome } from './index.ts'
import { vendorFailure, vendorPhrase } from './vendor-text.ts'
import { z } from 'zod'

export const name = 'codex'
export const inject = ['work', 'subprocess']

const TIERS = ['economy', 'standard', 'frontier'] as const
const absolute = z.string().refine(isAbsolute, 'must be an absolute path')

/** One Codex login: a directory (`CODEX_HOME`) holding the `auth.json` the CLI signed in with and keeps refreshing. */
const accountSchema = z
  .object({
    /** How records name the Worker: `codex/<number>`. A number is not given to another login later. */
    ref: z.string().regex(/^codex\/[1-9][0-9]*$/, 'an Account is named codex/<number>'),
    /** The login's `CODEX_HOME`. Default `accounts/<ref>` in the Host home; a relative path is taken from `accounts` there. It must stay the same directory and be writable. */
    home: z.string().min(1).optional(),
    /** The model of each tier this Account offers. A step that asks for a tier goes only to an Account that maps it. */
    models: z.object({ economy: z.string().min(1).optional(), standard: z.string().min(1).optional(), frontier: z.string().min(1).optional() }).strict().default({}),
    /** The steps this Account may take. */
    capabilities: z.array(z.string().min(1)).min(1).default(['develop.implement']),
  })
  .strict()

const configSchema = z
  .object({
    /** The CLI to run. */
    command: z.string().min(1).default('codex'),
    /** The backstop for one Attempt, not a budget. Node reduces an out-of-range timer to 1 ms, so the range is checked. */
    timeoutMinutes: z.number().positive().max(Math.floor((2 ** 31 - 1) / 60_000)).default(60),
    /** Where Attempt directories go. */
    root: absolute.default(join(tmpdir(), 'system-attempts')),
    /** The CLI's own sandbox. Off in the Development phase (ADR-0009): `danger-full-access`; true: `workspace-write`. */
    sandbox: z.boolean().default(false),
    /** The logins to run on, one Worker each. None: no Worker; the operator's own login is never used. */
    accounts: z.array(accountSchema).default([]),
  })
  .strict()
export type CodexConfig = z.input<typeof configSchema>
type Settled = z.output<typeof configSchema>
type Signed = Settled['accounts'][number] & { home: string }

/** The Host home, which the launcher sets for every row. */
const hostHome = () => process.env.DSH_HOME ?? join(homedir(), '.system')

/** What the CLI's `--json` stream said. */
interface Parsed {
  /** The message of a `turn.failed`, or of an `error` no completed turn followed. */
  failure?: string
  turns: number
  usage?: { inputTokens: number; outputTokens: number }
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

function parse(stdout: string): Parsed {
  let failure: string | undefined
  let unrecovered: string | undefined
  let turns = 0
  let inputTokens = 0
  let outputTokens = 0
  let known = true
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue
    let event: any
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (event?.type === 'turn.completed') {
      turns++
      unrecovered = undefined
      const { input_tokens: input, output_tokens: output } = event.usage ?? {}
      if (isCount(input) && isCount(output)) {
        inputTokens += input
        outputTokens += output
      } else known = false
    } else if (event?.type === 'turn.failed') failure ??= String(event.error?.message ?? 'the turn failed')
    else if (event?.type === 'error') unrecovered = String(event.message ?? 'the CLI reported an error')
  }
  return { turns, ...((failure ?? unrecovered) === undefined ? {} : { failure: failure ?? unrecovered }), ...(turns > 0 && known ? { usage: { inputTokens, outputTokens } } : {}) }
}

/** The command line of one run: the prompt is on stdin (`-`), not here. */
function argvFor(config: Settled, model: string | undefined, worktree: string, schemaFile: string, resultFile: string): string[] {
  return [
    config.command,
    'exec',
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    '--ignore-user-config',
    ...(model ? ['-m', model] : []),
    '-s',
    config.sandbox ? 'workspace-write' : 'danger-full-access',
    '-C',
    worktree,
    '--output-schema',
    schemaFile,
    '-o',
    resultFile,
    '-',
  ]
}

/** The Workers of the row, one for each Account. `deps.subprocess` is the DSH service. */
export function codexWorkers(input: unknown, deps: { subprocess: SubprocessRuntime }): WorkerPort[] {
  const parsed = configSchema.safeParse(input ?? {})
  if (!parsed.success) throw new Error(`the config of the codex row is not valid: ${z.prettifyError(parsed.error)}`)
  const config = parsed.data
  const refs = config.accounts.map((account) => account.ref)
  const twice = refs.find((ref, index) => refs.indexOf(ref) !== index)
  if (twice !== undefined) throw new Error(`the config of the codex row lists the Account ${twice} twice`)
  return config.accounts.map((account) => {
    const given = account.home ?? account.ref
    const dir = isAbsolute(given) ? given : join(hostHome(), 'accounts', given)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const signed: Signed = { ...account, home: realpathSync(dir) }
    const tiers = TIERS.filter((tier) => account.models[tier] !== undefined).map((tier) => `tier.${tier}`)
    return {
      ref: account.ref,
      runtime: 'codex',
      capabilities: [...account.capabilities, ...tiers],
      run(request) {
        mkdirSync(config.root, { recursive: true, mode: 0o700 })
        const root = realpathSync(config.root)
        return runAttempt({ request, root, timeoutMs: config.timeoutMinutes * 60_000, turn: (turn) => turnOf(config, deps, request, turn, signed) })
      },
    }
  })
}

async function turnOf(config: Settled, deps: { subprocess: SubprocessRuntime }, request: WorkerRequest, { worktree, dir, signal }: TurnContext, account: Signed): Promise<TurnOutcome> {
  const text = prompt(request, worktree)
  if (!existsSync(join(account.home, 'auth.json')))
    return { failure: `the Account ${account.ref} is signed out: run CODEX_HOME=${account.home} codex login --device-auth`, unavailable: 'signed-out', prompt: text }
  const model = (request.tier ? account.models[request.tier] : account.models.standard) ?? undefined
  const schemaFile = join(dir, 'result-schema.json')
  const resultFile = join(dir, 'result.json')
  writeFileSync(schemaFile, FINAL_RESULT_SCHEMA, { mode: 0o600 })
  const started = Date.now()
  const handle = (() => {
    try {
      return spawn(deps.subprocess, {
        argv: argvFor(config, model, worktree, schemaFile, resultFile),
        cwd: worktree,
        env: { ...workerEnv(), CODEX_HOME: account.home },
        stdin: text,
        signal,
      })
    } catch (error) {
      throw new Error(`could not start ${config.command}: ${error instanceof Error ? error.message : String(error)}`)
    }
  })()
  let outcome: { exitCode: number | null; signal: string | null }
  try {
    outcome = await handle.done
  } catch (error) {
    throw new Error(`could not run ${config.command}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const log = handle.stdout()
  const parsed = parse(log)
  const kept = { log, prompt: text, usage: { ...parsed.usage, durationMs: Date.now() - started } as WorkerResult['usage'] }
  const stderr = handle.stderr().trim()
  const exited = outcome.exitCode !== 0 || outcome.signal !== null
  const status = outcome.signal ? `was killed by ${outcome.signal}` : `exited with status ${outcome.exitCode}`
  const ended = clip(`${config.command} ${exited ? status : 'completed no turn'}${stderr ? `: ${stderr.slice(-300)}` : ''}`)
  if (parsed.failure !== undefined) {
    const kind = vendorFailure(parsed.failure)
    // Out of quota or signed out is about the login, not the Task: the controller may ask another Worker.
    const unavailable = kind === 'quota' || kind === 'signed-out' ? { unavailable: kind } : {}
    return { ...kept, ...unavailable, failure: clip(kind ? `${vendorPhrase(kind, 'codex')}: ${parsed.failure}` : parsed.failure) }
  }
  if (parsed.turns === 0) return { ...kept, failure: ended }
  let value: unknown
  try {
    value = JSON.parse(readFileSync(resultFile, 'utf8'))
  } catch {
    value = undefined
  }
  const final = finalResult(value)
  if (typeof final === 'string') return { ...kept, failure: final }
  if (final.status === 'blocked') return { ...kept, failure: clip(`the Worker is blocked: ${final.reason || 'no reason given'}`) }
  if (exited) return { ...kept, failure: ended }
  return { ...kept, summary: final.reason }
}

export function apply(ctx: Context, config: unknown): void {
  for (const worker of codexWorkers(config, { subprocess: ctx.subprocess })) ctx.effect(() => ctx.work.registerWorker(worker))
}
