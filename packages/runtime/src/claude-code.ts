import { ATTEMPT_ENV } from '@system/work/processes'
/**
 * The Profile row `claude-code`: a Worker that runs the Claude Code CLI in the Attempt's worktree, confined by the CLI's own
 * sandbox, and returns what it changed as one commit.
 */
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { lstat, opendir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { git } from '@system/git'
import type { WorkerReport } from '@system/api'
import type { Worker, WorkerRequest, WorkerResult } from '@system/work'
import {
  absolute,
  accountDirectory,
  accountFields,
  asWritten,
  checkAccounts,
  clip,
  finalResult,
  finalResultSchema,
  gitMounts,
  hostHomes,
  isCount,
  jsonLines,
  lastLine,
  listeningDirectories,
  loginNames,
  loginPaths,
  loginValues,
  NO_LOCAL_SOCKETS,
  openLogin,
  openRoot,
  prompt,
  removeDirectory,
  resolved,
  resolveWritable,
  rowFields,
  runAttempt,
  seatbelt,
  settleIn,
  since,
  SOCKET_DIRECTORIES,
  spawn,
  within,
  workerEnv,
  type Machine,
  type Spawned,
  type TurnContext,
  type TurnOutcome,
  type Usage,
} from './index.ts'
import { namesOf, withMachine, workerMachineSchema, type CLOCKS } from './remote.ts'
import { saysBlocked, vendorFailure, vendorPhrase } from './vendor-text.ts'
import { cliVersion, type AskVersion } from './version.ts'
import { z } from 'zod'

type Quota = NonNullable<WorkerResult['quota']>
type Unavailable = NonNullable<WorkerResult['unavailable']>

export const name = 'claude-code'
export const inject = ['work', 'subprocess', 'credentials']

/** The Worker on the operator's own login, when the row lists no Account. */
const REF = 'claude-code/1'
const TIERS = ['economy', 'standard', 'frontier'] as const
const { models, maxConcurrentAttempts, ...otherAccountFields } = accountFields
const { timeoutMinutes, root, allowWrite, ...otherFields } = rowFields

/**
 * One login of the CLI. It keeps its state in a directory of its own and signs in with the token the credentials service holds
 * under `tokenRef`. On macOS with the sandbox on, where a command could read that token in the environment of the CLI, it signs
 * in with the file `LOGIN_FILE` of that directory, and `tokenRef` is refused.
 */
const accountSchema = z
  .object({
    /** How records name the Worker: `claude-code/<number>`. A number is not given to another login later. */
    ref: z.string().regex(/^claude-code\/[1-9][0-9]*$/, 'an Account is named claude-code/<number>'),
    /** The name of the credential that holds this login's token, as `claude setup-token` prints it. */
    tokenRef: z
      .string()
      .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'a credential name is a shell identifier')
      .optional(),
    /** The CLI's config directory for this login (`CLAUDE_CONFIG_DIR`). Default `accounts/<ref>` in the Host home; a relative path is taken from `accounts` there. */
    configDir: z.string().min(1).optional(),
    models,
    maxConcurrentAttempts,
    /** The CLI removes files of sessions in `configDir` that are older than this many days. Absent: it is not told to. */
    sessionDays: z.number().int().min(1).optional(),
    /** The name of the entry in `machines` where its Attempts run, or several in the order they are tried. Absent: on the Host's machine. */
    machine: z.union([z.string(), z.array(z.string())]).optional(),
    ...otherAccountFields,
  })
  .strict()

const configSchema = z
  .object({
    /** The CLI to run. */
    command: z.string().min(1).default('claude'),
    /** `--model` when an Account maps no model; absent, the CLI's own default. */
    model: z.string().min(1).optional(),
    timeoutMinutes,
    root,
    /** The CLI's own sandbox for the Worker's commands. Off in the Development phase; true turns it on. */
    sandbox: z.boolean().default(false),
    /** Paths the Worker may not read, besides the Host home and the CLI's login file; with the sandbox on, besides every login. */
    denyRead: z.array(absolute).default([]),
    allowWrite,
    /** Domains the Worker's commands may reach. None: no network. */
    allowedDomains: z.array(z.string().min(1)).default([]),
    /** The Worker's commands may open and use Unix sockets. The directories that hold those of the machine are hidden, `/tmp` too. Refused on macOS with the sandbox on. */
    allowLocalSockets: z.boolean().default(false),
    /** The Worker's commands may make user namespaces, as a bubblewrap of their own does. Refused on macOS with the sandbox on. */
    allowNestedNamespaces: z.boolean().default(false),
    ...otherFields,
    /** The logins to run on, one Worker each. None: one Worker, `claude-code/1`, on the operator's own login. */
    accounts: z.array(accountSchema).default([]),
    /** Other machines that run Attempts, each for the Accounts that name it. Refused on macOS. */
    machines: z
      .array(workerMachineSchema)
      .refine((all) => new Set(all.map(({ name }) => name)).size === all.length, 'must have distinct names')
      .default([]),
  })
  .strict()
export type ClaudeCodeConfig = z.input<typeof configSchema>
type Settled = z.output<typeof configSchema>

/** The file of a login in the CLI's config directory. The CLI keeps the login in the Keychain instead where that takes it. */
const LOGIN_FILE = '.credentials.json'
const signInWith = (dir: string) => `CLAUDE_CONFIG_DIR=${dir} claude auth login`

/** The config of a row on `machine`: what has no meaning there is refused by name. */
const configOn = (machine: Machine) =>
  configSchema.superRefine((config, ctx) => {
    const refuse = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message })
    const onMac = seatbelt(config, machine)
    if (onMac && config.allowLocalSockets) refuse(['allowLocalSockets'], NO_LOCAL_SOCKETS)
    if (onMac && config.allowNestedNamespaces) refuse(['allowNestedNamespaces'], 'macOS has no user namespaces: leave it false')
    if ((machine.platform ?? process.platform) === 'darwin' && config.machines.length > 0)
      refuse(['machines'], 'other machines run Attempts for a Host on Linux only: leave it out on macOS')
    for (const [index, { ref, tokenRef, configDir, machine: named }] of config.accounts.entries()) {
      for (const one of namesOf(named))
        if (!config.machines.some(({ name }) => name === one))
          refuse(['accounts', index, 'machine'], `the Account ${ref} names the machine ${one}, which machines does not list`)
      const at = ['accounts', index, 'tokenRef']
      if (onMac && tokenRef !== undefined)
        refuse(
          at,
          `on macOS any command can read the environment of the CLI, a token in it too: leave tokenRef out of the Account ${ref}, and sign it in with ${signInWith(accountDirectory(configDir ?? ref))}`,
        )
      if (!onMac && tokenRef === undefined) refuse(at, `the Account ${ref} needs the name of the credential that holds its token`)
    }
  })
/** An Account with its config directory settled: `configDir` is the real path, `named` the path as written. */
type Signed = Settled['accounts'][number] & { configDir: string; named: string }

/** The credentials service, as far as this row uses it. */
export interface Credentials {
  resolve(ref: CredentialRef): Promise<{ value: string } | undefined>
}

export interface Deps extends Machine {
  subprocess: SubprocessRuntime
  credentials?: Credentials
  /** How long the files of a stopped Attempt may take where the process that runs it does not exit with a Host. */
  stoppedLimitMs?: number
  /** Other clocks for Attempts on another machine, for tests. */
  clocks?: Partial<typeof CLOCKS>
  /** False where the version of the CLI is told in another way: on another machine its `hello` does. */
  asksVersion?: false
}
type Running = Deps & { askVersion: AskVersion }

/** A path as a permission rule: `//` is the start of the absolute path in the CLI's rule syntax. */
const rules = (tool: 'Read' | 'Edit', path: string) => [`${tool}(/${path})`, `${tool}(/${path}/**)`]

/**
 * The Edit rules of a path that the tools are refused. The CLI's sandbox makes the path of an Edit rule read-only for commands,
 * a `commandHome` in it too, but on Linux skips a rule that is a glob, which the tools apply. So a path that holds the
 * `commandHome` is refused as all that is in it, whatever is made there later. On macOS, where the sandbox takes globs, the
 * rules are the usual ones (README, "A `commandHome` in the Host home").
 */
function editRules(path: string, { sandbox, commandHome }: Pick<Settled, 'sandbox' | 'commandHome'>, onMac: boolean): string[] {
  const place = resolved(path)
  const holds = sandbox && !onMac && commandHome !== undefined && commandHome !== place && within(commandHome, place)
  return rules('Edit', holds ? join(path, '*') : path)
}

/** What a pattern of the CLI may read otherwise. */
const PATTERN_CHARACTERS = /[\\*?[\]{}()!+@|"]/g

/**
 * The patterns of `claudeMdExcludes` that leave out the instruction files of every directory above `directory`, where the CLI
 * starts. That is a real path under `root`, which is as the row gives it: the directories above both names count, and where a
 * file or the rules of one lead. A character that a pattern may read otherwise is a `?`, which stands for any one character:
 * whether the CLI takes an escape was not tried. It throws where `directory` is itself in the rules of a directory above.
 */
function instructionsAbove(directory: string, root: string): string[] {
  const above = new Set<string>()
  for (const path of [directory, join(root, relative(resolved(root), directory))]) {
    for (let at = path; at !== dirname(at); ) above.add((at = dirname(at)))
  }
  const places = (name: string) =>
    [...above].flatMap((parent) => {
      const path = join(parent, name)
      try {
        return [path, realpathSync.native(path)]
      } catch {
        // It is not there, or leads to nothing.
        return [path]
      }
    })
  // Not all of `.claude`, which may hold the root.
  const rules = places('.claude/rules')
  const around = rules.find((path) => within(directory, path))
  if (around !== undefined)
    throw new Error(`the attempt root ${root} is inside ${around}, where Claude Code reads every file as an instruction: set root elsewhere`)
  const literal = (path: string) => path.replace(PATTERN_CHARACTERS, '?')
  const files = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/CLAUDE.md'].flatMap(places)
  return [...new Set([...files.map(literal), ...rules.map((path) => `${literal(path)}/**`)])]
}

/** More than any settings file of a repository holds. */
const SETTINGS_BYTES = 1024 * 1024

/**
 * What takes back settings of the worktree's repository that name a program: the CLI runs it itself, outside the sandbox of
 * its commands. Those taken back are its hooks, its `apiKeyHelper`, and its `env`, which the CLI takes for its own, also for
 * the shell around the sandbox: each variable gets the value it has without them. What stays
 * open is in docs/confinement.md. The CLI lets the settings of the run win, and
 * does not let the repository's loosen the sandbox. A file that cannot be read here throws, because the CLI may read it, and so
 * does one that enables a plugin or names a marketplace.
 */
function withoutPrograms(worktree: string, env: Record<string, string>) {
  const file = join(worktree, '.claude', 'settings.json')
  let named: string[] = []
  let plugins: string[] = []
  try {
    const found = statSync(file, { throwIfNoEntry: false })
    if (found) {
      if (!found.isFile() || found.size > SETTINGS_BYTES) throw new Error(`it is not a file of at most ${SETTINGS_BYTES} bytes`)
      const settings = z.looseObject({ env: z.looseObject({}).optional() }).parse(JSON.parse(readFileSync(file, 'utf8')))
      named = Object.keys(settings.env ?? {})
      plugins = ['enabledPlugins', 'extraKnownMarketplaces'].filter((key) => {
        const value = settings[key]
        // A form that is not known here may say something to the CLI.
        if (typeof value !== 'object' || value === null) return value !== undefined
        return Object.values(value).some((one) => key !== 'enabledPlugins' || one !== false)
      })
    }
  } catch (error) {
    throw new Error(
      `the .claude/settings.json of the worktree cannot be read, so what it names cannot be kept from running outside the sandbox: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (plugins.length > 0)
    throw new Error(
      `the .claude/settings.json of the worktree enables or offers a Claude Code plugin with ${plugins.join(' and ')}, which is refused while the sandbox is on`,
    )
  return { disableAllHooks: true, apiKeyHelper: '', env: Object.fromEntries(named.map((name) => [name, env[name] ?? ''])) }
}

/**
 * Throws when the worktree brings a plugin: something at `.claude-plugin/plugin.json` in a directory of `.claude/skills`. It
 * throws too where a place on the way there cannot be read, is no regular file or directory, or is a link. Only `.claude` and
 * the entries of `.claude/skills` may be links, which are followed: a repository may keep its skills elsewhere.
 */
async function refusePlugins(worktree: string, signal: AbortSignal): Promise<void> {
  let place = '.claude'
  const seen = (path: string) =>
    lstat(join(worktree, (place = path))).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
      throw error
    })
  const isDirectory = async (path: string, mayLink: boolean) => {
    let found = await seen(path)
    if (found?.isSymbolicLink()) {
      if (!mayLink) throw new Error('it is a link')
      found = await stat(join(worktree, path))
    }
    if (found && !found.isDirectory() && !found.isFile()) throw new Error('it is no regular file or directory')
    return found?.isDirectory() === true
  }
  const pluginFile = async () => {
    const skills = join('.claude', 'skills')
    if (!(await isDirectory('.claude', true)) || !(await isDirectory(skills, false))) return undefined
    // One entry at a time: a repository can have very many, and the Host has one thread.
    for await (const { name } of await opendir(join(worktree, skills))) {
      signal.throwIfAborted()
      const skill = join(skills, name)
      if (!(await seen(skill))) throw new Error('it is listed and not found under its name')
      if (!(await isDirectory(skill, true)) || !(await isDirectory(join(skill, '.claude-plugin'), false))) continue
      const file = join(skill, '.claude-plugin', 'plugin.json')
      if (await seen(file)) return file
    }
    return undefined
  }
  const file = await pluginFile().catch((error: unknown) => {
    throw new Error(
      `the ${place} of the worktree cannot be read, so a plugin there cannot be kept from running outside the sandbox: ${error instanceof Error ? error.message : String(error)}`,
    )
  })
  if (file !== undefined) throw new Error(`the repository brings a Claude Code plugin with ${file}, which is refused while the sandbox is on`)
}

/**
 * On macOS, which has no mounts for `gitMounts`: the parts of the repository's git directory that exist and would change the
 * operator's repository. The CLI opens the directory to its commands, so that a worktree can commit, and these are denied again.
 */
async function gitGuards(repository: string): Promise<string[]> {
  const common = (await git(repository, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()
  return ['refs', 'HEAD', 'packed-refs', 'config', 'config.worktree', 'hooks', 'info'].map((p) => join(common, p)).filter((p) => existsSync(p))
}

/** The directory the CLI makes in `/tmp`, or in the CLAUDE_CODE_TMPDIR it is given, and names to its commands as `TMPDIR`. */
const cliDirectory = (parent: string) => join(parent, `claude-${process.getuid?.()}`)

/** Where every Claude Code session of this user keeps scratch files and scripts, unless CLAUDE_CODE_TMPDIR names another directory. On macOS `/tmp` is a link. */
const sharedDirectory = (onMac: boolean) => cliDirectory(onMac ? '/private/tmp' : '/tmp')

/**
 * The shared directory, to be denied for writing where a command could reach it: `/tmp` is in view without `allowLocalSockets`,
 * and a writable path that holds the directory or lies in it opens it again. It is made when it is not there, because one that
 * another session makes during the Attempt would be open. Left out when it is no directory: the CLI skips a writable path that
 * is a symlink, and a denied one that cannot be mounted breaks every command. On macOS nothing is mounted: it is always named.
 */
function sharedGuard(config: Pick<Settled, 'allowWrite' | 'allowLocalSockets' | 'commandHome'>, onMac: boolean): string[] {
  const shared = sharedDirectory(onMac)
  if (onMac) return [shared]
  const opened = [...config.allowWrite, ...(config.commandHome === undefined ? [] : [config.commandHome])]
  if (config.allowLocalSockets && !opened.some((path) => within(path, shared) || within(shared, path))) return []
  try {
    mkdirSync(shared, { mode: 0o700 })
  } catch {
    // It is there already, or cannot be made; what counts is what is there now.
  }
  return lstatSync(shared, { throwIfNoEntry: false })?.isDirectory() ? [shared] : []
}

/**
 * The longest path of the CLI's own directory, the part of the user ID counted. Measured with the CLI 2.1.354: one of 42, 43 and
 * 44 bytes is the `TMPDIR` of a command; with 45, 48 and 54 bytes the commands get the shared directory again, without a word
 * but in the debug log. The CLI keeps sockets there, and the path of one is 4 bytes shorter on macOS: the limit there is worked
 * out from that, not measured.
 */
const cliDirectoryBytes = (onMac: boolean) => (onMac ? 40 : 44)
/** As many as the default root under `/tmp` leaves for a user ID of six digits. */
const NAME_CHARS = 9

/**
 * The temporary directory of an Attempt and of the commands of its sandbox. An Attempt ID alone can fill the length, so it is
 * beside the Attempt's directory, named by a hash of the ID: who finds an Attempt that a Host left behind finds this too.
 */
const temporaryDirectory = (root: string, attempt: string) => join(root, createHash('sha256').update(attempt).digest('hex').slice(0, NAME_CHARS))

const removeTemporary = (path: string, attempt: string) => removeDirectory(path, attempt, 'claude-code', 'temporary directory')

/** The CLI's session of an Attempt, named by a hash of the Attempt's ID, so that a later Attempt finds it without a record of it. */
function sessionOf(attempt: string): string {
  const hex = createHash('sha256').update(`system.session/v1 ${attempt}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** The file in which the CLI keeps a session, in a directory for each working directory; undefined once it is gone. */
function sessionFile(configDir: string, session: string): string | undefined {
  const projects = join(configDir, 'projects')
  return existsSync(projects)
    ? readdirSync(projects)
        .map((directory) => join(projects, directory, `${session}.jsonl`))
        .find((path) => existsSync(path))
    : undefined
}

/**
 * What a session has used, as the last `cost-state` line of its file says; undefined when that cannot be read. The results of a
 * run that goes on in the session include it.
 */
async function usedBy(file: string | undefined): Promise<Usage | undefined> {
  const state: ClaudeResult | undefined = file ? await lastLine(file, '"type":"cost-state"') : undefined
  return state?.modelUsage && totalUsage([state], true)
}

/** The sockets in `/tmp` through which a sandboxed command reaches the CLI's own network proxy, which admits only `allowedDomains`. */
const PROXY_SOCKETS = ['/tmp/claude-http-*.sock', '/tmp/claude-socks-*.sock']

/**
 * The CLI's per-run settings. Always: the Read and Edit tools are refused the Host home and any `denyRead`, and there is no
 * push, stash or GitHub CLI. With `sandbox` on, the CLI's own sandbox is on and required for every command: the same reads
 * refused, writes in the worktree, `allowWrite` and the `commandHome` only, no network but `allowedDomains`, and `denyWrite` takes back the
 * directory that all sessions share, where a command could reach it (see `sharedGuard`). The CLI opens the repository's git
 * directory by itself, so that a worktree can commit; `gitMounts` guards that around the CLI. On Linux the CLI refuses every Unix socket or none, so
 * `allowLocalSockets` opens all and hides the directories that hold the machine's; the worktree and the temporary directory of
 * the Attempt stay open inside a hidden `/tmp`. On macOS every socket is refused, the machine's loopback ports too. With the sandbox off, a command the Worker runs has the operator's own access.
 */
function settingsFor(
  config: Pick<Settled, 'sandbox' | 'allowWrite' | 'allowedDomains' | 'allowLocalSockets' | 'allowNestedNamespaces' | 'commandHome'>,
  worktree: string,
  denied: string[],
  refused: string[],
  denyWrite: string[],
  onMac: boolean,
  sessionDays?: number,
) {
  const writable = [worktree, ...config.allowWrite, ...(config.commandHome === undefined ? [] : [config.commandHome])]
  const hidden = [...denied, ...(onMac ? [] : SOCKET_DIRECTORIES), ...(config.allowLocalSockets ? ['/tmp'] : [])]
  return {
    sandbox: config.sandbox
      ? {
          enabled: true,
          failIfUnavailable: true,
          autoAllowBashIfSandboxed: true,
          allowUnsandboxedCommands: false,
          ...(config.allowNestedNamespaces ? { allowNestedUserNamespaces: true } : {}),
          filesystem: {
            denyRead: config.allowLocalSockets ? [...hidden, ...listeningDirectories(hidden, writable)] : hidden,
            ...(config.allowLocalSockets ? { allowRead: PROXY_SOCKETS } : {}),
            allowWrite: writable,
            denyWrite,
          },
          network: { allowedDomains: config.allowedDomains, allowAllUnixSockets: config.allowLocalSockets, ...(onMac ? { allowLocalBinding: false } : {}) },
        }
      : { enabled: false },
    permissions: {
      deny: [...refused.flatMap((p) => [...rules('Read', p), ...editRules(p, config, onMac)]), 'Bash(git push *)', 'Bash(git stash *)', 'Bash(gh *)'],
    },
    autoMemoryEnabled: false,
    ...(sessionDays === undefined ? {} : { cleanupPeriodDays: sessionDays }),
  }
}

interface ClaudeResult {
  is_error?: boolean
  /** The HTTP status of the API error behind a failed result: 401 for a login the API refuses, 429 for a limit. */
  api_error_status?: number | null
  result?: unknown
  /** What went wrong, in a failed result that has no `result`. */
  errors?: unknown
  structured_output?: unknown
  subtype?: string
  usage?: Record<string, number>
  total_cost_usd?: unknown
  modelUsage?: Record<string, unknown>
}

const isAmount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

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
 * unknown, never a partial sum. Input is the fresh tokens plus cache reads and writes, and the cache reads are also told
 * apart. A cost or a count of cache reads that is not reported whole is left out, so a half-reported cost never reads as a
 * cheaper run.
 */
function totalUsage(results: ClaudeResult[], byModel: boolean): Usage | undefined {
  const parts = results.flatMap((r) => (byModel ? Object.values(r.modelUsage!).map(modelCounts) : [usageCounts(r)]))
  let inputTokens = 0
  let cacheReadTokens: number | undefined = 0
  let outputTokens = 0
  let costUsd: number | undefined = 0
  for (const { input, read, write, output, cost } of parts) {
    if (!isCount(input) || !isCount(output) || (read !== undefined && !isCount(read)) || (write !== undefined && !isCount(write))) return undefined
    inputTokens += input + (read ?? 0) + (write ?? 0)
    cacheReadTokens = cacheReadTokens !== undefined && read !== undefined ? cacheReadTokens + read : undefined
    outputTokens += output
    costUsd = costUsd !== undefined && isAmount(cost) ? costUsd + cost : undefined
  }
  return { inputTokens, ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }), outputTokens, ...(costUsd === undefined ? {} : { costUsd }) }
}

/** What the CLI printed, read: whether the run is done, and why not. */
interface Parsed {
  report?: WorkerReport
  ok: boolean
  message: string
  /** The CLI printed no `result` event at all. */
  noResult?: true
  /** The Worker ended the Task as blocked: `message` holds its own words, not the CLI's. */
  blocked?: true
  /** What may say that the Account or the prompt is why it failed, each text by itself, where its result says that it failed. */
  said?: string[]
  /** Its result says that the provider blocked the Account. */
  barred?: boolean
  /** The Account had reached a limit when the CLI failed. */
  limited?: true
  apiStatus?: number
  /** The model began another turn after the last result. */
  later?: true
  text?: string
  usage?: Usage
  quota?: Quota
}

const isoOf = (seconds: unknown): string | undefined =>
  typeof seconds === 'number' && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : undefined

/** One window of a `rate_limit_event`: a share used from 0 to 1, or full when it is rejected and gives none. */
function windowOf(w: unknown): { percentUsed: number; resetsAt?: string } | undefined {
  if (!w || typeof w !== 'object') return undefined
  const { utilization, resetsAt, status } = w as Record<string, unknown>
  const percentUsed = isAmount(utilization) ? Math.min(100, Math.round(utilization * 100)) : status === 'rejected' ? 100 : undefined
  if (percentUsed === undefined) return undefined
  const reset = isoOf(resetsAt)
  return { percentUsed, ...(reset === undefined ? {} : { resetsAt: reset }) }
}

/**
 * The last `rate_limit_event` line as a Quota reading. A line of another shape gives none. The output does not say when a
 * line came, so the reading is dated by the latest `timestamp` an event before it has, else by `started`, when the CLI
 * was: never after it came, since a failure that followed it must stay the newer of the two.
 */
function readQuota(stdout: string, started: number): Quota | undefined {
  let found: Quota | undefined
  let latest = started
  for (const line of stdout.split('\n')) {
    if (!line.includes('rate_limit_event') && !line.includes('"timestamp"')) continue
    try {
      const event = JSON.parse(line)
      const named = typeof event?.timestamp === 'string' ? Date.parse(event.timestamp) : NaN
      if (named > latest) latest = named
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
      if (Object.keys(windows).length > 0) found = { observedAt: new Date(latest).toISOString(), windows }
    } catch {
      continue
    }
  }
  return found
}

/**
 * The model the CLI says it runs, from its `init` event: the exact name, where `--model` may have been an alias. Absent when
 * no such event names one, also because the kept output lost it.
 */
function readModel(stdout: string): string | undefined {
  for (const event of jsonLines(stdout, (line) => line.includes('"init"')))
    if (event?.type === 'system' && event.subtype === 'init' && typeof event.model === 'string' && event.model) return event.model
  return undefined
}

/** Whether the last `rate_limit_event` says that the Account reached a limit and does not go on past it on extra usage. */
function isLimited(stdout: string): boolean {
  const last = [...jsonLines(stdout, (line) => line.includes('"rate_limit_event"'))].findLast((event) => event?.type === 'rate_limit_event')?.rate_limit_info
  return last?.status === 'rejected' && last.isUsingOverage !== true
}

/** Whether the CLI printed a turn of the model, also on a line that was cut: after one, its diagnostics can be of the Worker's own commands. */
const worked = (stdout: string) => stdout.includes('"type":"assistant"')

/** Whether a turn began after the last whole `result`. */
function beganLater(stdout: string): boolean {
  let later = false
  for (const line of stdout.split('\n')) {
    if (/"type":"(?:assistant|user)"|"subtype":"init"/.test(line)) later = true
    else if ([...jsonLines(line, (one) => one.includes('"result"'))].some((event) => event?.type === 'result')) later = false
  }
  return later
}

/** The subtypes of a failed `result` that name no cause of their own, as `error_max_turns` does. */
const NO_CAUSE: unknown[] = [undefined, '', 'success', 'error_during_execution']

const spoken = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

/** `stream-json` prints one `result` per turn, so a follow-up turn adds one. */
function parse(stdout: string, started: number, produces?: WorkerRequest['produces']): Parsed {
  const results: ClaudeResult[] = [...jsonLines(stdout, (line) => line.includes('"result"'))].filter((event) => event?.type === 'result')
  const terminal = results.at(-1)
  const quota = readQuota(stdout, started)
  if (!terminal) return { ...(quota ? { quota } : {}), ok: false, noResult: true, message: 'Claude Code printed no result event' }
  // A successful prose follow-up keeps the last structured result. A terminal failure must report its own cause.
  const last = terminal.is_error === false ? (results.findLast((r) => r.structured_output !== undefined) ?? terminal) : terminal
  // `modelUsage` counts subagents, `usage` does not; use it when every result has it.
  const byModel = results.every((r) => r.modelUsage && Object.keys(r.modelUsage).length > 0)
  // Each `modelUsage` counts the whole session so far, so the last one is the total.
  const usage = totalUsage(byModel ? [terminal] : results, byModel)
  const base = { ...(usage ? { usage } : {}), ...(quota ? { quota } : {}) }
  if (last.is_error !== false) {
    const apiStatus = typeof last.api_error_status === 'number' ? { apiStatus: last.api_error_status } : {}
    const errors = Array.isArray(last.errors) ? last.errors.filter(spoken) : []
    const told = spoken(last.result) ? [last.result] : errors.length > 0 ? errors : [last.subtype || 'Claude Code reported an error']
    const said = spoken(last.result) ? told : worked(stdout) ? [] : told.flatMap(linesToRead)
    return {
      ...base,
      ...apiStatus,
      ok: false,
      said,
      barred: said.length > 0 && saysBlocked(told.join('\n')),
      ...(NO_CAUSE.includes(last.subtype) && isLimited(stdout) ? { limited: true } : {}),
      message: told.join('; '),
    }
  }
  const final = finalResult(last.structured_output, produces)
  if (typeof final === 'string') return { ...base, ok: false, message: final }
  const report = final.criteria === undefined ? undefined : { status: final.status, reason: final.reason, criteria: final.criteria }
  if (final.status === 'blocked') return { ...base, report, ok: false, blocked: true, message: `the Worker is blocked: ${final.reason || 'no reason given'}` }
  return {
    ...base,
    report,
    ok: true,
    message: final.reason,
    ...(beganLater(stdout) ? { later: true } : {}),
    ...(final.text === undefined ? {} : { text: final.text }),
  }
}

/** What the first of the texts says that names a kind of failure, or that the Account is not at fault. */
const kindOf = (texts: string[], cli?: 'claude') => texts.map((text) => vendorFailure(text, cli)).find((kind) => kind !== undefined)

/** How much of the end of an output is read and told. */
const END_CHARS = 300
/** A line that names a place in a program, whose number may read as an HTTP status. */
const PLACE = /^\s*at |:\d+$/
const linesToRead = (text: string) => text.split('\n').filter((line) => !PLACE.test(line))
/** The whole lines at the end of an output: a line that the cut left in part no longer shows that it names a place. */
const wholeEnd = (text: string) => (text.length > END_CHARS ? text.slice(-END_CHARS - 1).replace(/^.*\n?/, '') : text)

/**
 * What a CLI that printed no `result` event said at its end, and whether that blames its Account: on stderr or, where it is no
 * JSON, on stdout. Only a CLI that printed no turn of the model is read for that: after one the words can be the Worker's.
 */
function lastWords(stdout: string, stderr: string): { words: string; unavailable?: Unavailable; blocked?: true } {
  const errors = stderr.slice(-END_CHARS)
  if (worked(stdout)) return { words: errors }
  const plain = stdout
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('{'))
    .join('\n')
  for (const output of [stderr, plain]) {
    if (saysBlocked(`${stderr}\n${plain}`, wholeEnd(output))) return { words: output.slice(-END_CHARS), unavailable: 'signed-out', blocked: true }
    const kind = kindOf(linesToRead(wholeEnd(output)), 'claude')
    if (kind === 'quota' || kind === 'signed-out' || kind === 'overloaded') return { words: output.slice(-END_CHARS), unavailable: kind }
  }
  return { words: errors || plain.slice(-END_CHARS) }
}

/** The command line of one run: the prompt is on stdin, not here. */
function argvFor(command: string, model: string | undefined, settingsFile: string, session: string[], request: WorkerRequest): string[] {
  return [
    command,
    '-p',
    ...session,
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
    '--json-schema',
    finalResultSchema(request, { counts: true }),
    // The built-in tools a Worker is offered, so that one a later CLI adds is not. `Task` is the subagent tool, whose calls show as `Agent`.
    // One value, with a flag after it: the CLI reads every value up to the next flag as a tool.
    '--tools',
    'Bash,Read,Edit,Write,Skill,Task',
    // Compound commands were refused without it.
    '--allowedTools',
    'Bash',
  ]
}

/**
 * The Workers of the row, ready to run Attempts: one for each Account, or one on the operator's own login when the row
 * lists no Account. `deps.subprocess` and `deps.credentials` are the DSH services.
 */
export function claudeCodeWorkers(input: unknown, deps: Deps): Worker[] {
  const parsed = configOn(deps).safeParse(input ?? {})
  if (!parsed.success) throw new Error(`the config of the claude-code row is not valid: ${z.prettifyError(parsed.error)}`)
  const config = parsed.data
  const running: Running = { ...deps, askVersion: deps.asksVersion === false ? () => () => undefined : cliVersion(config.command, deps) }
  const worker = (ref: string, capabilities: string[], account?: Signed): Worker =>
    withMachine(
      {
        ref,
        runtime: 'claude-code',
        concurrency: account ? (account.maxConcurrentAttempts ?? config.maxConcurrentAttempts) : 1,
        login: !account ? 'claude-code/operator' : account.tokenRef === undefined ? account.configDir : `claude-code/credential/${account.tokenRef}`,
        // Whatever `sandbox` says now: the Host that died may have run the Attempt with it on.
        settle: (attempt, ended) => settleIn(config.root, attempt, ended, () => removeTemporary(temporaryDirectory(config.root, attempt), attempt)),
        async secrets() {
          if (!account) return []
          // The names of scopes and tiers are the same for every login.
          if (account.tokenRef === undefined) return loginValues(join(account.configDir, LOGIN_FILE), ['scopes', 'subscriptionType', 'rateLimitTier'])
          try {
            const value = (await deps.credentials!.resolve(credentialRef(account.tokenRef)))?.value
            return value ? [value] : []
          } catch {
            return []
          }
        },
        capabilities,
        ...(account?.standby === undefined ? {} : { standby: account.standby }),
        ...(account?.quotaCeilingPercent === undefined ? {} : { quotaCeilingPercent: account.quotaCeilingPercent }),
        run(request) {
          return runAttempt({
            request,
            root: config.root,
            timeoutMs: config.timeoutMinutes * 60_000,
            stoppedLimitMs: deps.stoppedLimitMs,
            turn: (turn) => goOnOrStart(config, running, turn, account),
          })
        },
        ...(account ? { quota: (signal: AbortSignal) => quotaOf(config, deps, account, signal) } : {}),
      },
      config,
      account,
      deps.clocks,
    )
  if (config.accounts.length === 0) return [worker(REF, ['develop.implement'])]
  if (!deps.credentials && config.accounts.some(({ tokenRef }) => tokenRef !== undefined))
    throw new Error('the claude-code row lists Accounts, and no credentials service holds their tokens')
  checkAccounts('claude-code', config.accounts)
  const configDirs = openLogin(
    'claude-code',
    config.accounts.map((account) => account.configDir ?? account.ref),
  )
  return config.accounts.map((account, index) => {
    const tiers = TIERS.filter((tier) => account.models[tier] !== undefined).map((tier) => `tier.${tier}`)
    return worker(account.ref, [...account.capabilities, ...tiers], {
      ...account,
      configDir: configDirs[index]!,
      named: asWritten(account.configDir ?? account.ref),
    })
  })
}

/**
 * What the operator does to sign a login in again; absent, that is the operator's own, which `claude` may put in the Keychain on
 * macOS, where it does not count with the sandbox on. It names a credential, never a value.
 */
function signInAct(account?: Signed, onMac = false): string {
  if (!account)
    return onMac
      ? 'list an Account in the claude-code row'
      : 'run `claude` and log in; it is given no step until its rest ends or the Host restarts, and `status` names it until an Attempt on it succeeds'
  if (account.tokenRef === undefined) return `run ${signInWith(account.configDir)} over SSH, where the CLI cannot put the login in the Keychain`
  return `run \`claude setup-token\` and store the token as the credential ${account.tokenRef}`
}

/** What signs the CLI in to an Account, as its environment, or why it is signed out. The token is read each time, so one the operator replaced is used by the next Attempt. */
async function signIn(deps: Deps, account: Signed): Promise<{ env: Record<string, string> } | { signedOut: string }> {
  const { ref, tokenRef, configDir } = account
  const env = { CLAUDE_CONFIG_DIR: configDir }
  if (tokenRef === undefined) {
    if (existsSync(join(configDir, LOGIN_FILE))) return { env }
    return { signedOut: `the Account ${ref} is signed out: there is no ${LOGIN_FILE} in ${configDir}. To sign it in, ${signInAct(account)}` }
  }
  const token = (await deps.credentials!.resolve(credentialRef(tokenRef)))?.value
  return token
    ? { env: { ...env, CLAUDE_CODE_OAUTH_TOKEN: token } }
    : { signedOut: `the credential ${tokenRef} of the Account ${ref} is not set: ${signInAct(account)}` }
}

const QUOTA_PROMPT = 'Reply with the single word: ok'
const QUOTA_TIMEOUT_MS = 60_000

/**
 * Asks an Account how much quota is used: one small run of the CLI at the economy model, in an empty directory of its own.
 * It never throws; what it cannot read is `{}`. A root that is refused, or where no directory can be made, is said on the Host's stderr.
 */
async function quotaOf(config: Settled, deps: Deps, account: Signed, signal: AbortSignal): Promise<{ quota?: Quota; unavailable?: Unavailable }> {
  let dir: string | undefined
  try {
    const signed = await signIn(deps, account)
    if ('signedOut' in signed) return { unavailable: 'signed-out' }
    let claudeMdExcludes: string[]
    try {
      dir = mkdtempSync(join(openRoot(config.root), 'quota-'))
      claudeMdExcludes = instructionsAbove(dir, config.root)
    } catch (error) {
      process.stderr.write(`claude-code: the quota of ${account.ref} was not read: ${(error as Error).message}\n`)
      return {}
    }
    const model = account.models.economy ?? account.models.standard ?? config.model
    const started = Date.now()
    const handle = spawn(deps.subprocess, {
      argv: [
        config.command,
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        ...(model ? ['--model', model] : []),
        '--no-session-persistence',
        '--strict-mcp-config',
        '--mcp-config',
        '{"mcpServers":{}}',
        '--disable-slash-commands',
        '--setting-sources',
        'project',
        '--settings',
        JSON.stringify({ claudeMdExcludes }),
        '--tools',
        '',
      ],
      cwd: dir,
      env: { ...workerEnv(), ...signed.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' },
      stdin: QUOTA_PROMPT,
      signal: AbortSignal.any([signal, AbortSignal.timeout(QUOTA_TIMEOUT_MS)]),
      namespace: deps.namespace,
    })
    await handle.done
    const parsed = parse(handle.stdout(), started)
    if (parsed.apiStatus === 401) return { unavailable: 'signed-out' }
    if (parsed.apiStatus === 429) return { unavailable: 'quota', ...(parsed.quota ? { quota: parsed.quota } : {}) }
    return parsed.quota ? { quota: parsed.quota } : {}
  } catch {
    return {}
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * One turn, in the session of an earlier Attempt when the request names one the CLI still keeps. When the CLI says it cannot
 * go on in that session, it asked no model and kept nothing, so the turn is started once more, from the Task and the whole record.
 */
async function goOnOrStart(config: Settled, deps: Running, turn: TurnContext, account?: Signed): Promise<TurnOutcome> {
  const { continues, ...alone } = turn.request
  const fresh = { ...turn, request: alone }
  if (continues === undefined) return turnOf(config, deps, fresh, account)
  const id = sessionOf(continues.attempt)
  // Without what the session used before, what this run uses could not be told.
  const used = await usedBy(sessionFile(configDirOf(account), id))
  if (used === undefined) return turnOf(config, deps, fresh, account)
  const outcome = await turnOf(config, deps, turn, account, { id, used })
  const log = outcome.log ?? ''
  if (outcome.failure === undefined || !log.includes('"startup_failure_reason":"resume_target_not_found"')) return outcome
  const again = await turnOf(config, deps, fresh, account)
  return { ...again, log: `${log}\n[the session of ${continues.attempt} could not be gone on in]\n${again.log ?? ''}` }
}

/** Where the CLI keeps the state of a login. */
const configDirOf = (account?: Signed) => account?.configDir ?? join(homedir(), '.claude')

async function turnOf(
  config: Settled,
  deps: Running,
  { request, worktree, dir, signal, limit }: TurnContext,
  account?: Signed,
  earlier?: { id: string; used: Usage },
): Promise<TurnOutcome> {
  const own = sessionOf(request.attempt)
  // A fork: the session of the earlier Attempt stays as it was. The CLI refuses a session ID it already keeps.
  const taken = sessionFile(configDirOf(account), own) !== undefined
  const session = [...(earlier ? ['--resume', earlier.id, '--fork-session'] : []), ...(taken ? [] : ['--session-id', own])]
  const text = prompt(request, worktree, limit)
  const onMac = seatbelt(config, deps)
  // The operator's own login may be in the Keychain, which no setting here hides.
  const inFile = !onMac || existsSync(join(configDirOf(), LOGIN_FILE))
  const signed = account
    ? await signIn(deps, account)
    : inFile
      ? { env: {} }
      : { signedOut: `the claude-code row lists no Account and there is no ${LOGIN_FILE} in ${configDirOf()}: ${signInAct(undefined, onMac)}` }
  if ('signedOut' in signed) return { failure: signed.signedOut, unavailable: 'signed-out', prompt: text }
  const model = account ? ((request.tier ? account.models[request.tier] : account.models.standard) ?? config.model) : config.model
  // With the sandbox off, only the tools are refused what is named, and of the logins only the CLI's own.
  const logins = config.sandbox ? loginPaths() : [join(homedir(), '.claude', LOGIN_FILE), ...(account ? [account.configDir, account.named] : [])]
  const named = [...hostHomes(), ...config.denyRead]
  const both = (paths: string[]) => paths.flatMap((path) => [path, resolved(path)])
  // Seatbelt compares the path a file really has. bubblewrap may fail on a link, so there a login is named only by the place it leads to.
  const denied = [
    ...new Set(onMac ? both([...named, ...(config.sandbox ? loginNames() : logins)]) : [...named, ...(config.sandbox ? logins.map(resolved) : logins)]),
  ]
  // The tools have no mounts: with the sandbox on, they are refused a login by its real path and by the path as its row names it.
  const refused = [...new Set([...denied, ...(config.sandbox ? both(loginNames()) : [])])]
  // The worktree is named by its real path; an entry may be a symlink or end in a slash.
  const inside = denied.find((path) => within(worktree, resolved(path)))
  if (inside !== undefined)
    return { failure: `the attempt root ${config.root} is inside ${inside}, which a Worker may not read: set root elsewhere`, prompt: text }
  const shared = sharedDirectory(onMac)
  if (config.sandbox && worktree.startsWith(`${shared}/`))
    return { failure: `the attempt root ${config.root} is inside ${shared}, which a sandboxed command may not write: set root elsewhere`, prompt: text }
  const temporary = config.sandbox ? temporaryDirectory(dirname(dir), request.attempt) : undefined
  if (temporary !== undefined) {
    const own = cliDirectory(temporary)
    const most = cliDirectoryBytes(onMac)
    const over = Buffer.byteLength(own) - most
    if (over > 0)
      return {
        failure: `the temporary directory ${own} has ${most + over} bytes, and the CLI takes at most ${most}: set root to a path of at most ${Buffer.byteLength(dirname(dir)) - over} bytes, its symlinks resolved`,
        prompt: text,
      }
  }
  config = resolveWritable(config)
  const settingsFile = join(dir, 'settings.json')
  // The CLI keeps its state in the Account's directory. Its commands get CLAUDE_CONFIG_DIR, which only names
  // it, and no token: the CLI sources CLAUDE_ENV_FILE before each one, which takes the token out of their environment.
  const login: Record<string, string> = { ...signed.env }
  if (temporary !== undefined) login.CLAUDE_CODE_TMPDIR = temporary
  const commandEnv = [
    ...(login.CLAUDE_CODE_OAUTH_TOKEN ? ['unset CLAUDE_CODE_OAUTH_TOKEN\n'] : []),
    ...(config.sandbox && config.commandHome !== undefined ? [`export HOME='${config.commandHome.replaceAll("'", "'\\''")}'\n`] : []),
  ]
  if (commandEnv.length > 0) {
    login.CLAUDE_ENV_FILE = join(dir, 'env.sh')
    writeFileSync(login.CLAUDE_ENV_FILE, commandEnv.join(''), { mode: 0o600 })
  }
  const mounts = config.sandbox && !onMac && request.base !== undefined ? await gitMounts(request.base.repository, worktree) : []
  const guards = onMac && request.base !== undefined ? await gitGuards(request.base.repository) : []
  const env = {
    ...workerEnv(),
    [ATTEMPT_ENV]: request.attempt,
    ...login,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
    // `review`, and `review-<number>` after a repair: their turns nearly always follow each other within five minutes.
    // In any other step more can pass between two turns, as while a long command runs, and a short cache would be lost.
    ...(/^review(-\d+)?$/.test(request.step) ? { CLAUDE_CODE_PROMPT_CACHE_TTL: '5m' } : {}),
  }
  if (config.sandbox) await refusePlugins(worktree, signal)
  const settings = {
    ...settingsFor(config, worktree, denied, refused, config.sandbox ? [...guards, ...sharedGuard(config, onMac)] : [], onMac, account?.sessionDays),
    claudeMdExcludes: instructionsAbove(worktree, config.root),
    // The file is in view of the commands, so the token is not written there.
    ...(config.sandbox ? withoutPrograms(worktree, { ...env, CLAUDE_CODE_OAUTH_TOKEN: '' }) : {}),
  }
  writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 })
  // Not recursive, so that it throws for a directory or a link that is there already.
  if (temporary !== undefined) mkdirSync(temporary, { mode: 0o700 })
  const started = Date.now()
  // The time of day can be set back, and a negative duration would cost the whole usage.
  const from = performance.now()
  const version = deps.askVersion()
  let handle: Spawned | undefined
  let outcome: { exitCode: number | null; signal: string | null }
  try {
    handle = spawn(deps.subprocess, {
      argv: argvFor(config.command, model, settingsFile, session, request),
      cwd: worktree,
      env,
      stdin: text,
      signal,
      mounts,
      profile: config.sandbox ? 'none' : 'signals',
      namespace: deps.namespace,
    })
    outcome = await handle.done
  } catch (error) {
    throw new Error(`could not ${handle ? 'run' : 'start'} ${config.command}: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    if (temporary !== undefined) await removeTemporary(temporary, request.attempt)
  }
  const log = handle.stdout()
  const durationMs = Math.round(performance.now() - from)
  const parsed = parse(log, started, request.produces)
  // A CLI stopped before its result leaves what it used in its session file. A file from before this run is not this run's.
  const left = parsed.noResult && !taken ? since(earlier?.used, await usedBy(sessionFile(configDirOf(account), own))) : undefined
  // Figures that add nothing are those of the earlier session, or of one that had no answer yet: they do not say this run was free.
  const used = parsed.noResult ? (left && left.inputTokens + left.outputTokens > 0 ? left : undefined) : since(earlier?.used, parsed.usage)
  const usage: WorkerResult['usage'] = { ...used, durationMs }
  const ran = readModel(log) ?? model
  const cli = version()
  const kept = {
    log,
    prompt: text,
    usage,
    ...(ran === undefined ? {} : { model: ran }),
    ...(cli === undefined ? {} : { cliVersion: cli }),
    ...(parsed.report === undefined ? {} : { report: parsed.report }),
    ...(parsed.quota ? { quota: parsed.quota } : {}),
  }
  const stderr = handle.stderr().trim()
  const exited = outcome.exitCode !== 0 || outcome.signal !== null
  const status = outcome.signal ? `was killed by ${outcome.signal}` : `exited with status ${outcome.exitCode}`
  if (!parsed.ok) {
    // The CLI's own account, when it gave one; without a result event its exit status and the end of what it printed are all there is.
    if (parsed.noResult) {
      const { words, unavailable, blocked } = lastWords(log, stderr)
      const ended = `${config.command} ${exited ? status : 'printed no result event'}${words ? `: ${words}` : ''}`
      return {
        ...kept,
        ...(unavailable ? { unavailable } : {}),
        ...(blocked ? { blocked } : {}),
        failure: clip(unavailable ? `${vendorPhrase(blocked ? 'blocked' : unavailable, 'claude', signInAct(account, onMac))}: ${ended}` : ended),
      }
    }
    if (parsed.message.startsWith('invalid structured final result:')) return { ...kept, failure: parsed.message }
    if (parsed.blocked) return { ...kept, completed: !exited, failure: clip(parsed.message) }
    // The HTTP status the CLI reports says it first. Its words for a connection that failed are read only where it gives none.
    // A 5xx (529 is Anthropic's "overloaded") is the service's: the Account and the Task are not at fault.
    if (parsed.apiStatus !== undefined && parsed.apiStatus >= 500)
      return { ...kept, unavailable: 'overloaded', failure: clip(`the Claude API is overloaded or down: ${parsed.message}`) }
    const blocked = parsed.barred
    const named = kindOf(parsed.said ?? [], parsed.apiStatus === undefined ? 'claude' : undefined)
    const kind =
      blocked || parsed.apiStatus === 401
        ? 'signed-out'
        : parsed.apiStatus === 429
          ? 'quota'
          : named === undefined && parsed.limited && parsed.apiStatus === undefined
            ? 'quota'
            : named
    // None of these is about the Task: the controller may ask another Worker. A change is not one text: its prompt also grows with the work.
    const unavailable =
      kind === 'quota' || kind === 'signed-out' || kind === 'overloaded' || (kind === 'too-long' && request.produces === 'text') ? { unavailable: kind } : {}
    return {
      ...kept,
      ...unavailable,
      ...(blocked ? { blocked } : {}),
      failure: clip(kind ? `${vendorPhrase(blocked ? 'blocked' : kind, 'claude', signInAct(account, onMac))}: ${parsed.message}` : parsed.message),
    }
  }
  // The text of a CLI that did not end is an answer where the time limit stopped it (`runAttempt`), unless a later turn was running.
  const answer = { ...kept, ...(parsed.text === undefined || (signal.aborted && parsed.later) ? {} : { text: parsed.text }), summary: parsed.message }
  return exited ? { ...answer, failure: clip(`${config.command} ${status}${stderr ? `: ${stderr.slice(-END_CHARS)}` : ''}`) } : { ...answer, completed: true }
}

/** The Workers a config gives, without registering them; it throws when the row refuses the config. */
export const rowWorkers = (ctx: Context, config: unknown) => claudeCodeWorkers(config, { subprocess: ctx.subprocess, credentials: ctx.credentials })

export function apply(ctx: Context, config: unknown): void {
  for (const worker of rowWorkers(ctx, config)) ctx.effect(() => ctx.work.registerWorker(worker))
}
