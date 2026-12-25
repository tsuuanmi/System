import { ATTEMPT_ENV } from '@system/work/processes'
/**
 * The Profile row `codex`: one Worker for each Codex Account it lists, each running the Codex CLI (`codex exec`) in the
 * Attempt's worktree and returning what it changed as one commit.
 */
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { Worker, WorkerResult } from '@system/work'
import { checkCeilings, clip, finalResult, finalResultSchema, gitMounts, hostHomes, listeningDirectories, loginPaths, loginValues, NO_LOCAL_SOCKETS, openLogin, prompt, resolved, resolveWritable, runAttempt, seatbelt, settleIn, SOCKET_DIRECTORIES, spawn, within, workerEnv, type Machine, type TurnContext, type TurnOutcome } from './index.ts'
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
    /** Concurrent Attempts for this Account; absent, the row's default. */
    maxConcurrentAttempts: z.number().int().min(1).optional(),
    /** The steps this Account may take. */
    capabilities: z.array(z.string().min(1)).min(1).default(['develop.implement']),
    /** The steps it takes only when no regular Worker is left for them. */
    standby: z.array(z.string().min(1)).min(1).optional(),
    /** The percent used, 1 to 100, from which it takes no step; absent, that of the `work` row. */
    quotaCeilingPercent: z.number().optional(),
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
    /** The CLI's own sandbox. Off in the Development phase (ADR-0009): `danger-full-access`; true: `workspace-write`, or on macOS a permission profile. */
    sandbox: z.boolean().default(false),
    /** Paths the Worker's commands may not read, besides the Host homes and the logins. The CLI hides them only in a permission profile: with `allowLocalSockets`, or on macOS. */
    denyRead: z.array(absolute).default([]),
    /** Paths the Worker's commands may write besides the worktree, for example a package manager's store. */
    allowWrite: z.array(absolute).default([]),
    /** The Worker's commands may open Unix sockets and loopback ports, in a network of their own. The directories that hold the machine's sockets are hidden, `/tmp` too. Refused on macOS with the sandbox on. */
    allowLocalSockets: z.boolean().default(false),
    /** The `HOME` of the Worker's commands, which they may write. The operator makes the directory. Absent: the operator's home, read-only. */
    commandHome: absolute.optional(),
    /** Default concurrent Attempts for each configured Account. */
    maxConcurrentAttempts: z.number().int().min(1).default(1),
    /** The logins to run on, one Worker each. None: no Worker; the operator's own login is never used. */
    accounts: z.array(accountSchema).default([]),
  })
  .strict()
export type CodexConfig = z.input<typeof configSchema>
type Settled = z.output<typeof configSchema>
type Signed = Settled['accounts'][number] & { home: string }

export interface Deps extends Machine {
  subprocess: SubprocessRuntime
}

/** What the CLI's `--json` stream said. */
interface Parsed {
  /** The message of a `turn.failed`, or of an `error` no completed turn followed. */
  failure?: string
  turns: number
  usage?: { inputTokens: number; cacheReadTokens?: number; outputTokens: number }
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

function parse(stdout: string): Parsed {
  let failure: string | undefined
  let unrecovered: string | undefined
  let turns = 0
  let inputTokens = 0
  let cacheReadTokens: number | undefined = 0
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
      const { input_tokens: input, cached_input_tokens: cached, output_tokens: output } = event.usage ?? {}
      if (isCount(input) && isCount(output)) {
        inputTokens += input
        cacheReadTokens = cacheReadTokens !== undefined && isCount(cached) ? cacheReadTokens + cached : undefined
        outputTokens += output
      } else known = false
    } else if (event?.type === 'turn.failed') failure ??= String(event.error?.message ?? 'the turn failed')
    else if (event?.type === 'error') unrecovered = String(event.message ?? 'the CLI reported an error')
  }
  return { turns, ...((failure ?? unrecovered) === undefined ? {} : { failure: failure ?? unrecovered }), ...(turns > 0 && known ? { usage: { inputTokens, ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }), outputTokens } } : {}) }
}

/** A string or a list of strings as a TOML value: a JSON string is a TOML basic string. */
const toml = (value: string | string[]) => JSON.stringify(value)

/**
 * The sandbox on the command line. `workspace-write` without network access refuses a command every connection, a Unix
 * socket's and a loopback port's too. Its network access would open the machine's own network and sockets, so
 * `allowLocalSockets` selects a permission profile instead: the CLI's proxy, which gives commands a network of their own and,
 * with no domain allowed, reaches nothing; every Unix socket; and the directories that hold the machine's sockets hidden. A
 * sandbox mode (`-s`) would win over a profile, so it is left out there.
 *
 * The CLI covers a denied directory with an empty read-only one, in which it cannot make the place for another: with a denied
 * path inside a denied one, or one that is a symlink, no command starts. So denied paths are resolved, and one inside another
 * is left out, unless a writable path between them opens it again: there the CLI can deny it, and must. A path both denied
 * and writable is denied. With one more writable directory around the outer denied one no command starts. `unhidden` refuses
 * an entry of `denyRead` that this cannot hide.
 *
 * On macOS there is always such a profile, because `workspace-write` denies no read: it hides every login, the Host homes,
 * `denyRead` and `/tmp`, where the launchd jobs of the machine's commands have their files, and gives no network, so no socket.
 */
function sandboxArgs(config: Settled, home: string, machine: Machine): string[] {
  if (!config.sandbox) return ['-s', 'danger-full-access']
  const writable = [...config.allowWrite, ...(config.commandHome === undefined ? [] : [config.commandHome])]
  const env = config.commandHome === undefined ? [] : ['-c', `shell_environment_policy.set={HOME=${toml(config.commandHome)}}`]
  const onMac = seatbelt(config, machine)
  if (!config.allowLocalSockets && !onMac) {
    const roots = writable.length === 0 ? [] : ['-c', `sandbox_workspace_write.writable_roots=${toml(writable)}`]
    return ['-s', 'workspace-write', '-c', 'sandbox_workspace_write.network_access=false', ...roots, ...env]
  }
  const tmp = resolved('/tmp')
  const hidden = [tmp, ...[...hostHomes(), home, ...(onMac ? loginPaths() : SOCKET_DIRECTORIES)].map(resolved), ...config.denyRead.map((entry) => placesOf(entry).at(-1)!)]
  const denied = onMac ? hidden : [...hidden, ...listeningDirectories(hidden, writable)]
  const opened = writable.filter((path) => !denied.includes(path))
  const covers = (outer: string, path: string) => outer !== path && within(path, outer) && !opened.some((open) => within(path, open) && within(open, outer))
  const named = denied.filter((path) => !denied.some((outer) => covers(outer, path)))
  const paths = new Map([...named.map((path) => [path === tmp ? ':slash_tmp' : path, 'deny'] as const), ...opened.map((path) => [path, 'write'] as const)])
  const filesystem = [...paths].map(([path, access]) => `${toml(path)}=${toml(access)}`).join(',')
  return [
    '-c', 'default_permissions="system"',
    ...(onMac ? [] : ['-c', 'features.network_proxy=true']),
    '-c', `permissions.system={extends=":workspace",filesystem={${filesystem}},network={${onMac ? 'enabled=false' : 'enabled=true,dangerously_allow_all_unix_sockets=true'}}}`,
    ...env,
  ]
}

/** The program that `command` starts, without symlinks; undefined where none is found, which the start then says. */
function programOf(command: string): string | undefined {
  const places = command.includes('/') ? [command] : (process.env.PATH ?? '').split(delimiter).map((directory) => join(directory, command))
  for (const place of places) {
    try {
      accessSync(place, constants.X_OK)
      return realpathSync(place)
    } catch {
      // Not here.
    }
  }
  return undefined
}

/** Every place that `path` passes through, each symlink on the way included, a missing part as written; the last is where it leads. */
function placesOf(path: string): string[] {
  const places: string[] = []
  const left = path.split(sep)
  let at: string = sep
  // As many symlinks as Linux follows, so a loop ends.
  for (let links = 0; left.length > 0;) {
    const next = resolve(at, left.shift()!)
    places.push(next)
    let target: string | undefined
    try {
      if (links < 40) target = readlinkSync(next)
    } catch {
      // No symlink, or not there.
    }
    if (target === undefined) at = next
    else {
      links++
      at = dirname(next)
      if (isAbsolute(target)) at = sep
      left.unshift(...target.split(sep))
    }
  }
  return places
}

/**
 * Why the sandbox cannot hide an entry of `denyRead`, and what to change; undefined when it hides them all. Commands could move
 * a directory around an entry that lies where they may write, and the next command would read the entry under its new name; a
 * symlink there on the way to it they could point elsewhere, and the next Attempt would hide that place instead. The CLI reads
 * a denied path as a pattern: `notes[1]` hides `notes1` and leaves the file of that name open.
 * The CLI starts itself again inside the sandbox of each command, so none starts where its program is hidden, and a program
 * opened for reading inside a denied directory is not found. The writable paths are resolved (`resolveWritable`).
 */
function unhidden(config: Settled, machine: Machine, worktree: string): string | undefined {
  if (!config.sandbox) return undefined
  const program = programOf(config.command)
  for (const entry of config.denyRead) {
    const refuse = (why: string) => `the codex row's denyRead names ${entry}, ${why}`
    if (!config.allowLocalSockets && !seatbelt(config, machine)) return refuse('which its sandbox can hide only with allowLocalSockets: set allowLocalSockets: true, or empty denyRead')
    const places = placesOf(entry)
    const path = places.at(-1)!
    if (/[*?[\]{}\\]/.test(path)) return refuse(`which its sandbox reads as a pattern and not as the one path ${path}: name the directory it is in, or rename it`)
    if (within(worktree, path)) return refuse(`which holds the worktree: set root elsewhere than ${config.root}, or name less`)
    const open = [...config.allowWrite, ...(config.commandHome === undefined ? [] : [config.commandHome])].find((writable) => places.some((place) => within(place, writable)))
    if (open !== undefined) return refuse(`which commands may write ${open === path ? 'as' : 'in'} ${open}: take one of the two out of the row`)
    if (program !== undefined && within(program, path)) return refuse(`which holds the CLI, ${program}, without which no command starts: install it elsewhere, or name what is beside it`)
  }
  return undefined
}

/** The command line of one run: the prompt is on stdin (`-`), not here. */
function argvFor(config: Settled, machine: Machine, home: string, model: string | undefined, worktree: string, schemaFile: string, resultFile: string): string[] {
  return [
    config.command,
    'exec',
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    '--ignore-user-config',
    // No app connector and no plugin of the login.
    '--disable',
    'apps',
    '--disable',
    'plugins',
    ...(model ? ['-m', model] : []),
    ...sandboxArgs(config, home, machine),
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
export function codexWorkers(input: unknown, deps: Deps): Worker[] {
  const parsed = configSchema.superRefine((config, ctx) => {
    const refuse = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message })
    const onMac = seatbelt(config, deps)
    if (onMac && config.allowLocalSockets) refuse('allowLocalSockets', NO_LOCAL_SOCKETS)
  }).safeParse(input ?? {})
  if (!parsed.success) throw new Error(`the config of the codex row is not valid: ${z.prettifyError(parsed.error)}`)
  const config = parsed.data
  const refs = config.accounts.map((account) => account.ref)
  const twice = refs.find((ref, index) => refs.indexOf(ref) !== index)
  if (twice !== undefined) throw new Error(`the config of the codex row lists the Account ${twice} twice`)
  checkCeilings('codex', config.accounts)
  for (const { ref, capabilities, standby } of config.accounts) {
    const both = standby?.find((capability) => capabilities.includes(capability))
    if (both !== undefined) throw new Error(`the config of the codex row: the Account ${ref} names ${both} in both capabilities and standby`)
  }
  return config.accounts.map((account) => {
    const signed: Signed = { ...account, home: openLogin(account.home ?? account.ref) }
    const tiers = TIERS.filter((tier) => account.models[tier] !== undefined).map((tier) => `tier.${tier}`)
    return {
      ref: account.ref,
      runtime: 'codex',
      concurrency: account.maxConcurrentAttempts ?? config.maxConcurrentAttempts,
      login: signed.home,
      settle: (attempt, ended) => settleIn(config.root, attempt, ended),
      // oauth_provenance is public and the same for every login; last_refresh is a time.
      secrets: async () => loginValues(join(signed.home, 'auth.json'), ['oauth_provenance', 'last_refresh']),
      capabilities: [...account.capabilities, ...tiers],
      ...(account.standby === undefined ? {} : { standby: account.standby }),
      ...(account.quotaCeilingPercent === undefined ? {} : { quotaCeilingPercent: account.quotaCeilingPercent }),
      run(request) {
        return runAttempt({ request, root: config.root, timeoutMs: config.timeoutMinutes * 60_000, turn: (turn) => turnOf(config, deps, turn, signed) })
      },
      quota: (signal) => quotaOf(config, deps, signed, signal),
    }
  })
}

type Quota = NonNullable<WorkerResult['quota']>
const QUOTA_TIMEOUT_MS = 20_000

/** A window's name is its length, so a Coordinator can read it; the two common ones are named as the Claude Code Worker names them. */
const windowName = (minutes: unknown) => (minutes === 300 ? 'five_hour' : minutes === 10080 ? 'seven_day' : `${minutes}_minutes`)

/** The `primary` and `secondary` windows of an `account/rateLimits/read` answer; a window without a share from 0 to 100 is left out. */
function readWindows(result: unknown): Quota['windows'] {
  const windows: Quota['windows'] = {}
  const limits = (result as { rateLimits?: Record<string, any> } | null)?.rateLimits
  for (const key of ['primary', 'secondary']) {
    const w = limits?.[key]
    if (!w || typeof w.usedPercent !== 'number' || !(w.usedPercent >= 0 && w.usedPercent <= 100)) continue
    const resets = typeof w.resetsAt === 'number' && w.resetsAt > 0 ? new Date(w.resetsAt * 1000) : undefined
    windows[windowName(w.windowDurationMins)] = { percentUsed: w.usedPercent, ...(resets && !Number.isNaN(resets.getTime()) ? { resetsAt: resets.toISOString() } : {}) }
  }
  return windows
}

/** How many resets a reading names, and how long a name of the vendor may be. */
const RESETS_NAMED = 20
const RESET_NAME_CHARS = 80

/** The title of a reset, else its type, as one short line. Only the start of a long text is looked at. */
function resetName(credit: Record<string, unknown>): string {
  for (const text of [credit.title, credit.resetType]) {
    if (typeof text !== 'string') continue
    const line = Array.from(text.slice(0, 4 * RESET_NAME_CHARS).replace(/[\s\p{Cc}]+/gu, ' ').trim())
    if (line.length > 0) return line.length <= RESET_NAME_CHARS ? line.join('') : `${line.slice(0, RESET_NAME_CHARS - 1).join('')}…`
  }
  return 'reset'
}

/**
 * The `rateLimitResetCredits` of an `account/rateLimits/read` answer: undefined without a count. A credit is named when it
 * is `available` and has not expired at `now`, the soonest to expire first; one whose `expiresAt` cannot be read is left out.
 */
function readResets(result: unknown, now: number): Quota['resets'] {
  const summary = (result as { rateLimitResetCredits?: Record<string, unknown> } | null)?.rateLimitResetCredits
  const count = summary?.availableCount
  if (!isCount(count)) return undefined
  const usable: { credit: Record<string, unknown>; ends: number }[] = []
  let expired = 0
  for (const credit of Array.isArray(summary!.credits) ? summary!.credits : []) {
    if (credit?.status !== 'available') continue
    const at: unknown = credit.expiresAt
    const ends = at === null || at === undefined ? Infinity : typeof at === 'number' ? new Date(at * 1000).getTime() : Number.NaN
    if (ends > now) usable.push({ credit, ends })
    else if (ends <= now) expired++
  }
  usable.sort((a, b) => (a.ends === b.ends ? 0 : a.ends - b.ends))
  const known = usable.slice(0, RESETS_NAMED).map(({ credit, ends }) => ({ name: resetName(credit), ...(ends === Infinity ? {} : { until: new Date(ends).toISOString() }) }))
  return { available: Math.max(usable.length, count - expired), known }
}

/**
 * Asks an Account how much quota is used: `codex app-server` answers `account/rateLimits/read` without running a turn. The
 * process is ended once the answer is read, on abort and after `QUOTA_TIMEOUT_MS`. Only the two windows and the free resets are
 * kept, and no reset is used. It never throws; what it cannot read is `{}`.
 */
async function quotaOf(config: Settled, deps: Deps, account: Signed, signal: AbortSignal): Promise<{ quota?: Quota; unavailable?: NonNullable<WorkerResult['unavailable']> }> {
  if (!existsSync(join(account.home, 'auth.json'))) return { unavailable: 'signed-out' }
  const stop = new AbortController()
  const ended = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(QUOTA_TIMEOUT_MS)])
  let handle: ReturnType<SubprocessRuntime['spawn']> | undefined
  try {
    const env: NodeJS.ProcessEnv = { ...workerEnv(), CODEX_HOME: account.home }
    for (const key of Object.keys(process.env)) if (!(key in env)) env[key] = undefined
    handle = deps.subprocess.spawn({ argv: [config.command, 'app-server'], cwd: account.home, env, signal: ended, graceMs: 2_000, stdio: { stdin: 'pipe', stdout: 'pipe', stderr: { maxBytes: 1024 } } })
    handle.done.catch(() => {})
    handle.stdin!.on('error', () => {})
    const send = (message: unknown) => handle!.stdin!.write(`${JSON.stringify(message)}\n`)
    const answers = createInterface({ input: handle.stdout! })[Symbol.asyncIterator]()
    const answer = async (id: number): Promise<any> => {
      for (;;) {
        const next = await Promise.race([answers.next(), new Promise<never>((_, reject) => ended.addEventListener('abort', () => reject(new Error('stopped')), { once: true }))])
        if (next.done) throw new Error('the CLI ended without an answer')
        let message: any
        try {
          message = JSON.parse(next.value)
        } catch {
          continue
        }
        if (message?.id === id) return message
      }
    }
    send({ id: 0, method: 'initialize', params: { clientInfo: { name: 'system', title: 'System', version: '0' } } })
    const hello = await answer(0)
    if (hello.error) return {}
    send({ method: 'initialized' })
    send({ id: 1, method: 'account/rateLimits/read' })
    const reply = await answer(1)
    if (reply.error) {
      const kind = vendorFailure(String(reply.error.message ?? ''), 'codex')
      return kind === 'quota' || kind === 'signed-out' ? { unavailable: kind } : {}
    }
    const windows = readWindows(reply.result)
    if (Object.keys(windows).length === 0) return {}
    const now = new Date()
    const resets = readResets(reply.result, now.getTime())
    return { quota: { observedAt: now.toISOString(), windows, ...(resets === undefined ? {} : { resets }) } }
  } catch {
    return {}
  } finally {
    stop.abort()
    handle?.terminate()
    await handle?.done.catch(() => {})
  }
}

async function turnOf(config: Settled, deps: Deps, { request, worktree, dir, signal, limit }: TurnContext, account: Signed): Promise<TurnOutcome> {
  // The CLI is run without keeping its sessions, so there is none to go on in.
  const text = prompt({ ...request, continues: undefined }, worktree, limit)
  if (!existsSync(join(account.home, 'auth.json')))
    return { failure: `the Account ${account.ref} is signed out: run CODEX_HOME=${account.home} codex login --device-auth`, unavailable: 'signed-out', prompt: text }
  config = resolveWritable(config)
  const refusal = unhidden(config, deps, worktree)
  if (refusal !== undefined) return { failure: refusal, prompt: text }
  const mounts = config.sandbox && !seatbelt(config, deps) && request.base !== undefined ? await gitMounts(request.base.repository, worktree) : []
  const model = (request.tier ? account.models[request.tier] : account.models.standard) ?? undefined
  const schemaFile = join(dir, 'result-schema.json')
  const resultFile = join(dir, 'result.json')
  // That the service behind this CLI takes `minItems` and `maxItems` is not known, and a keyword it refuses fails the turn.
  writeFileSync(schemaFile, finalResultSchema(request, { counts: false }), { mode: 0o600 })
  // The profile hides `/tmp`, so commands get a temporary directory of the Attempt, which `:workspace` lets them write.
  const temporary: Record<string, string> = {}
  if (config.sandbox && (config.allowLocalSockets || seatbelt(config, deps))) mkdirSync((temporary.TMPDIR = join(dir, 'tmp')), { mode: 0o700 })
  const started = Date.now()
  const handle = (() => {
    try {
      return spawn(deps.subprocess, {
        argv: argvFor(config, deps, account.home, model, worktree, schemaFile, resultFile),
        cwd: worktree,
        env: { ...workerEnv(), [ATTEMPT_ENV]: request.attempt, CODEX_HOME: account.home, ...temporary },
        stdin: text,
        signal,
        mounts,
        profile: config.sandbox ? 'none' : 'signals',
        namespace: deps.namespace,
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
  const kept = { log, prompt: text, usage: { ...parsed.usage, durationMs: Date.now() - started } as WorkerResult['usage'], ...(model === undefined ? {} : { model }) }
  const stderr = handle.stderr().trim()
  const exited = outcome.exitCode !== 0 || outcome.signal !== null
  const status = outcome.signal ? `was killed by ${outcome.signal}` : `exited with status ${outcome.exitCode}`
  const ended = clip(`${config.command} ${exited ? status : 'completed no turn'}${stderr ? `: ${stderr.slice(-300)}` : ''}`)
  if (parsed.failure !== undefined) {
    const kind = vendorFailure(parsed.failure, 'codex')
    // Out of quota, signed out or overloaded is not about the Task: the controller may ask another Worker.
    const unavailable = kind === 'quota' || kind === 'signed-out' || kind === 'overloaded' ? { unavailable: kind } : {}
    return { ...kept, ...unavailable, failure: clip(kind ? `${vendorPhrase(kind, 'codex')}: ${parsed.failure}` : parsed.failure) }
  }
  if (parsed.turns === 0) return { ...kept, failure: ended }
  let value: unknown
  try {
    value = JSON.parse(readFileSync(resultFile, 'utf8'))
  } catch {
    value = undefined
  }
  const final = finalResult(value, request.produces)
  if (typeof final === 'string') return { ...kept, failure: final }
  const report = final.criteria === undefined ? {} : { report: { status: final.status, reason: final.reason, criteria: final.criteria } }
  if (final.status === 'blocked') return { ...kept, ...report, completed: !exited, failure: clip(`the Worker is blocked: ${final.reason || 'no reason given'}`) }
  if (exited) return { ...kept, ...report, failure: ended }
  return { ...kept, ...report, completed: true, summary: final.reason, ...(final.text === undefined ? {} : { text: final.text }) }
}

/** The Workers a config gives, without registering them; it throws when the row refuses the config. */
export const rowWorkers = (ctx: Context, config: unknown) => codexWorkers(config, { subprocess: ctx.subprocess })

export function apply(ctx: Context, config: unknown): void {
  for (const worker of rowWorkers(ctx, config)) ctx.effect(() => ctx.work.registerWorker(worker))
}
