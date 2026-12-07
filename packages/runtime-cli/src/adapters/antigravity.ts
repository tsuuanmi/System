/** The Antigravity Runtime (`agy`): how its CLI is invoked, staged, read and measured (Item ag-2, RES-0015). */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { AttemptSummary, FailureFields, Progress } from '@system/work'
import { jsonEvents, unknownSummary } from '../attempt-summary.ts'
import { exclusiveHome } from '../exclusive-home.ts'
import { createQuotaCache } from '../quota.ts'
import { AGY_GROUPS, readAntigravityQuota, type AgyQuotaGroup } from '../quota/antigravity.ts'
import { vendorFailure } from '../vendor-text.ts'
import { baseEnv, type Invocation, type Parsed } from '../runtimes.ts'
import { applyFinalResult, FINAL_RESULT_SCHEMA } from './final-result.ts'
import type { CliAdapter, InvocationInput, ParseOptions } from './types.ts'

/** Where `agy` reads its login and its permission rules, under the Account's HOME. */
const CONFIG = ['.gemini', 'antigravity-cli'] as const
const TOKEN = 'antigravity-oauth-token'
/**
 * Headless permissions are file rules, not flags: a tool no `permissions.allow` rule names is auto-denied with no prompt (Item agyf-2: `read_file` and `write_file` were,
 * only `command(*)` was allowed). agy documents the file forms as `read_file(<absolute path>)` and `write_file(<absolute path>)`, never `*` or `/`. Deny wins; `command(git push:*)` and
 * `command(gh *)` do not match, these exact forms do (verified on agy 1.5.18). System owns this file and writes it before each attempt.
 */
const rules = (root?: string) => ({
  permissions: {
    allow: ['command(*)', ...(root ? [`read_file(${root})`, `write_file(${root})`] : [])],
    deny: ['command(git push)', 'command(git stash)', 'command(gh)'],
  },
})
/** The Account's file (read by `agy -p /usage` and kept as the base rules): commands only. The attempt's own file adds files under its root (`work`, `in`, `out`, `home`). */
const SETTINGS = `${JSON.stringify(rules(), null, 2)}\n`
const attemptSettings = (root: string) => `${JSON.stringify(rules(root), null, 2)}\n`

const MODE = 'accept-edits'

/**
 * `cwd` is the checkout (agy has no cwd flag) and HOME the attempt's throwaway `ws.home` (`.gemini/antigravity-cli` a real directory holding links to the Account's token and settings);
 * `--mode auto` is refused for these Accounts, so `accept-edits`; never `--dangerously-skip-permissions`. The session bus is never passed
 * (baseEnv has none), so the token is read from a file. Under the Account's `sandbox` option (the bubblewrap layer, ADR-0016) agy's own `--sandbox` is left out: it hides the
 * home, so `node` in a shell command is the system's, not the repository's; the layer already hides the passwd home and the Host's state and binds the toolchain. The scope says which boundary ran.
 */
function invocation({ command, ws, prompt, model, env, sandbox }: InvocationInput): Invocation {
  return {
    argv: [
      command,
      '-p',
      prompt,
      '--output-format',
      'stream-json',
      ...(model ? ['--model', model] : []),
      '--mode',
      MODE,
      ...(sandbox ? [] : ['--sandbox']),
      '--add-dir',
      ws.inputs,
      '--add-dir',
      ws.outputs,
      '--json-schema',
      FINAL_RESULT_SCHEMA,
    ],
    env: { ...baseEnv(ws), ...env },
    // The settings bytes `stage` writes into the attempt's home are `attemptSettings(resolve(ws.root))`.
    scope: {
      permissionMode: MODE,
      sandbox: sandbox ? 'bubblewrap' : true,
      settingsSha256: createHash('sha256')
        .update(attemptSettings(resolve(ws.root)))
        .digest('hex'),
    },
  }
}

const count = (value: unknown) => (Number.isInteger(value) ? (value as number) : undefined)
/**
 * Why a failed run failed: its `result.status` is a gRPC code name (`RESOURCE_EXHAUSTED`, `UNAUTHENTICATED`), so those are fields; any other
 * failure's error text is read only at the vendor-text boundary (vendor-text.ts), where agy offers nothing else.
 */
function failureOf(result: { status?: unknown; error?: unknown; response?: unknown }): FailureFields | undefined {
  const status = String(result.status ?? '')
  if (status === 'RESOURCE_EXHAUSTED') return { kind: 'quota', cause: status }
  if (status === 'UNAUTHENTICATED') return { kind: 'signed-out', cause: status }
  return vendorFailure(String(result.error ?? result.response ?? status))
}

/** The `result` event decides: SUCCESS is ok; a tool that ended in ERROR (a denied `git push`) is only a step of the run, and so are denied actions when the run still answered (without a response they fail the attempt, since headless mode cannot prompt). Its usage is the run's total. */
function parse(stdout: string, options?: ParseOptions): Parsed {
  const result = jsonEvents(stdout).findLast((event) => event.event === 'result')?.result
  if (!result) return { ok: false, message: `unreadable Antigravity output: ${stdout.slice(0, 200)}`, usageGap: 'antigravity printed no result event' }
  if (result.status !== 'SUCCESS')
    return {
      ok: false,
      message: String(result.error ?? result.response ?? result.status),
      ...(failureOf(result) ? { failure: failureOf(result) } : {}),
      usageGap: `the antigravity run ended ${String(result.status)} without usage counts`,
    }
  const denied: string[] = Array.isArray(result.denied_actions) ? result.denied_actions.map((d: any) => String(d?.action ?? d?.display_name ?? 'unknown')) : []
  if (denied.length > 0 && !String(result.response ?? '').trim()) {
    return {
      ok: false,
      message: `agy denied ${[...new Set(denied)].join(', ')} (headless mode cannot prompt) and ended with no response`,
      failure: { kind: 'adapter', cause: 'denied-action' },
    }
  }
  const u = result.usage ?? {}
  const input = count(u.input_tokens)
  const output = count(u.output_tokens)
  const cached = count(u.cache_read_tokens)
  const usage =
    input === undefined || output === undefined
      ? undefined
      : {
          inputTokens: input + (cached ?? 0),
          ...(cached === undefined ? {} : { cacheReadTokens: cached }),
          outputTokens: output,
          source: 'antigravity result usage over the run (input_tokens is fresh; inputTokens adds cache_read_tokens)',
        }
  const response = String(result.response ?? '').trimEnd()
  const base: Parsed = { ok: true, message: response, usage, ...(usage ? {} : { usageGap: 'the antigravity result carried no input and output token counts' }) }
  if (options?.structured === false) return base
  // agy 1.5.18 puts the schema-shaped JSON in the last `agent_response` step and a prose summary in `result.response`.
  const stepText = lastAgentResponse(stdout)
  const structured = stepText !== undefined && isJson(stepText) ? stepText : response
  return applyFinalResult(base, structured.trim() ? structured : undefined)
}

const isJson = (text: string) => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** The accumulated `text_delta` of the last `agent_response` step (all events with its `step_index`), or undefined when there is none. */
function lastAgentResponse(stdout: string): string | undefined {
  let index: unknown
  let text = ''
  for (const { step_update: step } of jsonEvents(stdout)) {
    if (step?.step_type !== 'agent_response') continue
    if (step.step_index !== index) {
      index = step.step_index
      text = ''
    }
    if (typeof step.text_delta === 'string') text += step.text_delta
  }
  return index === undefined ? undefined : text.trim()
}

/** Progress as the stream grows: a turn is a finished agent response with usage, the last tool the last tool step. */
function progress(): (stdout: string) => Progress {
  let consumed = 0
  let turns = 0
  let tokens = 0
  let input = 0
  let lastTool: string | undefined
  const n = (value: unknown) => count(value) ?? 0
  return (stdout) => {
    const end = stdout.lastIndexOf('\n') + 1
    for (const line of stdout.slice(consumed, Math.max(consumed, end)).split('\n')) {
      let step: any
      try {
        step = JSON.parse(line)?.step_update
      } catch {
        continue
      }
      if (step?.step_type === 'agent_response' && step.state === 'DONE' && step.usage) {
        turns += 1
        tokens += n(step.usage.input_tokens) + n(step.usage.output_tokens)
        input += n(step.usage.input_tokens) + n(step.usage.cache_read_tokens)
      }
      if (step?.step_type === 'tool' && typeof step.tool_name === 'string') lastTool = step.tool_name
    }
    consumed = Math.max(consumed, end)
    return { turns, ...(lastTool ? { lastTool } : {}), tokens, inputTokens: input }
  }
}

/** The stream says its tool calls by name (each step once, at its end); everything else is unknown. */
function summarize(output: string): AttemptSummary {
  const toolCalls: Record<string, number> = {}
  for (const { step_update: step } of jsonEvents(output)) {
    if (step?.step_type === 'tool' && step.state !== 'ACTIVE' && typeof step.tool_name === 'string')
      toolCalls[step.tool_name] = (toolCalls[step.tool_name] ?? 0) + 1
  }
  return { ...unknownSummary('antigravity'), toolCalls }
}

/** Write the permission rules into the Account's home: same bytes every time, renamed into place so attempts sharing the home never see half a file. */
async function writeSettings(home: string): Promise<void> {
  const dir = join(home, ...CONFIG)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  await writeFileAtomic(join(dir, 'settings.json'), SETTINGS, { mode: 0o600 })
}

export const antigravity: CliAdapter = {
  runtime: 'antigravity',
  provider: 'google',
  defaultCommand: 'agy',
  async preflight(account) {
    const home = account.agyHome
    if (!home) return { failed: `${account.ref}: no agyHome (the Account home holding .gemini/antigravity-cli)` }
    return {
      async stage(dir) {
        await writeSettings(home)
        // Run with the attempt's throwaway HOME so caches, stores and agy's working files (`brain/`) do not accumulate in agyHome. `.gemini/antigravity-cli`
        // is a real directory of the attempt; only the login token is linked to the Account's file (a link to the whole
        // `.gemini` made `brain/` resolve into agyHome, where agy's own permission check refuses it).
        const attemptHome = join(dir, 'home')
        const config = join(attemptHome, ...CONFIG)
        rmSync(join(attemptHome, '.gemini'), { recursive: true, force: true })
        mkdirSync(config, { recursive: true, mode: 0o700 })
        symlinkSync(resolve(home, ...CONFIG, TOKEN), join(config, TOKEN))
        // The rules name this attempt's root, so the file is the attempt's own, not a link to the Account's shared one.
        writeFileSync(join(config, 'settings.json'), attemptSettings(resolve(dir)))
        return { env: {}, finish() {} }
      },
    }
  },
  slotKey: (account) => account.agyHome && resolve(account.agyHome),
  exclusive: (account, fn) => (account.agyHome ? exclusiveHome(resolve(account.agyHome), fn) : fn()),
  invocation,
  parse,
  progress,
  summarize,
  // System never reads the token: `agy` does, from the Account's home.
  accountId: () => undefined,
  async register({ account, resolved, command, subprocess, home, quota }) {
    const group = account.quotaGroup
    if (group !== 'gemini' && group !== '3p') throw new Error(`quotaGroup must be one of ${Object.keys(AGY_GROUPS).join(', ')}`)
    const dir = account.agyHome ?? `antigravity/${account.ref.split('/')[1] ?? 'default'}`
    const agyHome = (resolved.agyHome = isAbsolute(dir) ? dir : home(dir))
    resolved.quotaGroup = group
    if (!existsSync(join(agyHome, ...CONFIG, TOKEN))) throw new Error(`no login in ${agyHome} (HOME=${agyHome} agy, then sign in)`)
    return {
      quota: createQuotaCache({
        ...quota,
        read: () => readAntigravityQuota({ subprocess, command, home: agyHome, group: group as AgyQuotaGroup, now: quota.now, timeoutMs: quota.readIdleMs }),
      }),
    }
  },
}
