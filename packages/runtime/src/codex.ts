import { ATTEMPT_ENV } from '@system/work/processes'
/**
 * The Profile row `codex`: one Worker for each Codex Account it lists, each running the Codex CLI (`codex exec`) in the
 * Attempt's worktree and returning what it changed as one commit.
 */
import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, open, opendir, readdir, readFile, readlink, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { git, GitError, worktreeGitDirectory } from '@system/git'
import type { Worker, WorkerResult } from '@system/work'
import {
  absolute,
  accountFields,
  checkAccounts,
  clip,
  commonDirectory,
  finalResult,
  finalResultSchema,
  gitMounts,
  hostHomes,
  isCount,
  jsonLines,
  keepInView,
  lastLine,
  listeningDirectories,
  loginPaths,
  loginValues,
  NO_LOCAL_SOCKETS,
  openLogin,
  openSockets,
  placesOf,
  prompt,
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
  type TurnContext,
  type TurnOutcome,
  type Usage,
} from './index.ts'
import { limitsQuestionFailure, saysBlocked, vendorFailure, vendorPhrase } from './vendor-text.ts'
import { z } from 'zod'

export const name = 'codex'
export const inject = ['work', 'subprocess']

const TIERS = ['economy', 'standard', 'frontier'] as const
const { timeoutMinutes, root, allowWrite, ...otherFields } = rowFields

/** One Codex login: a directory (`CODEX_HOME`) holding the `auth.json` the CLI signed in with and keeps refreshing. */
const accountSchema = z
  .object({
    /** How records name the Worker: `codex/<number>`. A number is not given to another login later. */
    ref: z.string().regex(/^codex\/[1-9][0-9]*$/, 'an Account is named codex/<number>'),
    /** The login's `CODEX_HOME`. Default `accounts/<ref>` in the Host home; a relative path is taken from `accounts` there. It must stay the same directory and be writable. */
    home: z.string().min(1).optional(),
    ...accountFields,
  })
  .strict()

const configSchema = z
  .object({
    /** The CLI to run. */
    command: z.string().min(1).default('codex'),
    timeoutMinutes,
    root,
    /** The CLI's own sandbox. Off in the Development phase (ADR-0009): `danger-full-access`; true: a permission profile, which needs `allowLocalSockets` but on macOS. */
    sandbox: z.boolean().default(false),
    /** Paths the Worker's commands may not read, besides the Host homes and the logins. Without the sandbox the field has no effect. */
    denyRead: z.array(absolute).default([]),
    allowWrite,
    /** The Worker's commands may open Unix sockets and loopback ports, in a network of their own. The directories that hold the machine's sockets are hidden, `/tmp` too. With the sandbox on it must be true, and on macOS false. */
    allowLocalSockets: z.boolean().default(false),
    ...otherFields,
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
  /** The ID the CLI gave its session. */
  session?: string
  /** The message of a `turn.failed`, or of an `error` no completed turn followed. */
  failure?: string
  turns: number
  /** The model began another turn after the last completed one. */
  later: boolean
  usage?: Usage
}

/** The `usage` of a turn or a session as the CLI gives it; undefined without input or output. */
function usageOf(counts: Record<string, unknown> | undefined): Usage | undefined {
  const { input_tokens: inputTokens, cached_input_tokens: cacheReadTokens, output_tokens: outputTokens } = counts ?? {}
  if (!isCount(inputTokens) || !isCount(outputTokens)) return undefined
  return { inputTokens, ...(isCount(cacheReadTokens) ? { cacheReadTokens } : {}), outputTokens }
}

function parse(stdout: string): Parsed {
  let session: string | undefined
  let failure: string | undefined
  let unrecovered: string | undefined
  let turns = 0
  let later = false
  let inputTokens = 0
  let cacheReadTokens: number | undefined = 0
  let outputTokens = 0
  let known = true
  for (const event of jsonLines(stdout, (line) => line.startsWith('{'))) {
    if (event?.type === 'turn.completed') {
      turns++
      later = false
      unrecovered = undefined
      const used = usageOf(event.usage)
      if (used) {
        inputTokens += used.inputTokens
        cacheReadTokens = cacheReadTokens !== undefined && used.cacheReadTokens !== undefined ? cacheReadTokens + used.cacheReadTokens : undefined
        outputTokens += used.outputTokens
      } else known = false
    } else if (event?.type === 'turn.failed') failure ??= String(event.error?.message ?? 'the turn failed')
    else if (event?.type === 'turn.started') later = turns > 0
    else if (event?.type === 'thread.started' && typeof event.thread_id === 'string') session ??= event.thread_id
    else if (event?.type === 'error') unrecovered = String(event.message ?? 'the CLI reported an error')
  }
  return {
    ...(session === undefined ? {} : { session }),
    turns,
    later,
    ...((failure ?? unrecovered) === undefined ? {} : { failure: failure ?? unrecovered }),
    ...(turns > 0 && known ? { usage: { inputTokens, ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }), outputTokens } } : {}),
  }
}

/** A string as a TOML value: a JSON string is a TOML basic string. */
const toml = (value: string) => JSON.stringify(value)

/** The paths hidden from every command, each by the place it leads to. The directories of other programs' sockets are found for each turn (`listeningDirectories`). */
const hiddenPaths = (config: Settled, machine: Machine): string[] =>
  ['/tmp', ...hostHomes(), ...loginPaths(), ...(seatbelt(config, machine) ? [] : SOCKET_DIRECTORIES), ...config.denyRead].map(resolved)

/** The paths that the sandbox denies its commands and those that it opens for writing, each resolved. A path that is both is denied. */
function pathsOf(config: Settled, machine: Machine): { denied: string[]; opened: string[] } {
  const writable = [...config.allowWrite, ...(config.commandHome === undefined ? [] : [config.commandHome])]
  const hidden = hiddenPaths(config, machine)
  const denied = seatbelt(config, machine) ? hidden : [...hidden, ...listeningDirectories(hidden, writable)]
  return { denied, opened: writable.filter((path) => !denied.includes(path)) }
}
type Paths = ReturnType<typeof pathsOf>

/**
 * Whether the git directory names a place by a path from its own: a relative include in its configuration, a relative line in
 * `objects/info/alternates`, or a relative link that leaves it. At its second place such a path leads to where commands may write, and a git
 * outside the CLI's sandbox would run or read what they put there. True also when that cannot be read. The worktree's own part needs
 * no look: git has just made it, its `config.worktree` a copy of the one here.
 */
async function leadsOut(common: string, signal: AbortSignal): Promise<boolean> {
  const read = (file: string) =>
    readFile(join(common, file), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return ''
      throw error
    })
  try {
    const input = `${await read('config')}\n${await read('config.worktree')}`
    // Each ends with a NUL and has its value after the first line end. Without a match git exits with 1.
    const includes = await git(
      common,
      ['config', '--file', '-', '--no-includes', '-z', '--get-regexp', '^include(if\\..*)?\\.path$'],
      {},
      { input, signal },
    ).catch((error) => {
      if (error instanceof GitError && error.exitCode === 1) return ''
      throw error
    })
    if (includes.split('\0').some((entry) => entry !== '' && !/^[/~]/.test(entry.slice(entry.indexOf('\n') + 1)))) return true
    if ((await read('objects/info/alternates')).split('\n').some((line) => line !== '' && !line.startsWith('#') && !isAbsolute(line))) return true
    for (const part of ['.', 'hooks', 'objects', 'objects/info', 'objects/pack']) {
      const directory = join(common, part)
      const entries = await readdir(directory, { withFileTypes: true }).catch((error) => {
        if (error.code === 'ENOENT') return []
        throw error
      })
      for (const entry of entries) {
        if (!entry.isSymbolicLink()) continue
        const target = await readlink(join(directory, entry.name))
        if (!isAbsolute(target) && !within(join(directory, target), common)) return true
      }
    }
    return false
  } catch {
    return true
  }
}

/**
 * The mounts, as options of bubblewrap, by which commands read a git directory that the sandbox hides (`common`), and nothing
 * beside it: it is mounted once more, read-only, in the Attempt's temporary directory, which the profile opens wherever the root is,
 * and over the worktree's file `.git` lies one that leads there. An entry of the profile cannot do it: one that opens a path for
 * reading inside a denied one has no effect. None for a git directory that is not hidden, for one that is or holds a denied
 * path, and for one with a socket, which a command could connect to through a read-only mount too: one that has an absolute name
 * and is there when the turn starts (`openSockets`). The caller asks `leadsOut` first.
 */
function hiddenGitMounts(common: string, { denied, opened }: Paths, worktree: string, dir: string, temporary: string): string[] {
  // The nearest path around it decides, as in the profile.
  const nearest = [...denied, ...opened].filter((path) => within(common, path)).sort((a, b) => b.length - a.length)[0]
  if (nearest === undefined || !denied.includes(nearest) || denied.some((path) => within(path, common))) return []
  for (const socket of openSockets()) if (within(socket, common)) return []
  const place = join(temporary, 'system-git')
  mkdirSync(place, { recursive: true })
  const pointer = join(dir, 'git-file')
  writeFileSync(pointer, `gitdir: ${join(place, 'worktrees', basename(worktreeGitDirectory(common, worktree)))}\n`)
  return ['--ro-bind', common, place, '--ro-bind', pointer, join(worktree, '.git')]
}

/**
 * The sandbox on the command line: a permission profile, which hides every login, the Host homes, `denyRead` and `/tmp`. On
 * Linux it also has the CLI's proxy, which gives commands a network of their own and, with no domain allowed, reaches nothing;
 * every Unix socket; and the directories that hold the machine's sockets hidden. A sandbox mode (`-s`) would win over a
 * profile, so it is left out.
 *
 * The CLI covers a denied directory with an empty read-only one, in which it cannot make the place for another: with a denied
 * path inside a denied one, or one that is a symlink, no command starts. So denied paths are resolved, and one inside another
 * is left out, unless a writable path between them opens it again: there the CLI can deny it, and must. A path both denied
 * and writable is denied. With one more writable directory around the outer denied one no command starts. `unhidden` refuses
 * an entry of `denyRead` that this cannot hide.
 *
 * On macOS, where the launchd jobs of the machine's commands have their files in `/tmp`, it gives no network, so no socket.
 */
function sandboxArgs(config: Settled, machine: Machine, sandboxed: Paths | undefined): string[] {
  if (sandboxed === undefined) return ['-s', 'danger-full-access']
  const { denied, opened } = sandboxed
  const env = config.commandHome === undefined ? [] : ['-c', `shell_environment_policy.set={HOME=${toml(config.commandHome)}}`]
  const onMac = seatbelt(config, machine)
  const tmp = resolved('/tmp')
  const covers = (outer: string, path: string) => outer !== path && within(path, outer) && !opened.some((open) => within(path, open) && within(open, outer))
  const named = denied.filter((path) => !denied.some((outer) => covers(outer, path)))
  const paths = new Map([...named.map((path) => [path === tmp ? ':slash_tmp' : path, 'deny'] as const), ...opened.map((path) => [path, 'write'] as const)])
  const filesystem = [...paths].map(([path, access]) => `${toml(path)}=${toml(access)}`).join(',')
  return [
    '-c',
    'default_permissions="system"',
    ...(onMac ? [] : ['-c', 'features.network_proxy=true']),
    '-c',
    `permissions.system={extends=":workspace",filesystem={${filesystem}},network={${onMac ? 'enabled=false' : 'enabled=true,dangerously_allow_all_unix_sockets=true'}}}`,
    ...env,
  ]
}

/** The program that `command` starts, without symlinks; undefined where none is found, which the start then says. */
function programOf(command: string): string | undefined {
  const places = command.includes('/') ? [command] : (process.env.PATH ?? '').split(delimiter).map((directory) => join(directory, command))
  for (const place of places) {
    try {
      accessSync(place, constants.X_OK)
      // A directory may be entered, which reads as executable; the start passes over it.
      if (!statSync(place).isFile()) continue
      return realpathSync(place)
    } catch {
      // Not here.
    }
  }
  return undefined
}

/**
 * Why the sandbox cannot hide an entry of `denyRead`, and what to change; undefined when it hides them all. Commands could move
 * a directory around an entry that lies where they may write, and the next command would read the entry under its new name; a
 * symlink there on the way to it they could point elsewhere, and the next Attempt would hide that place instead. The CLI reads
 * a denied path as a pattern: `notes[1]` hides `notes1` and leaves the file of that name open.
 * The writable paths are resolved (`resolveWritable`).
 */
function unhidden(config: Settled, worktree: string): string | undefined {
  if (!config.sandbox) return undefined
  for (const entry of config.denyRead) {
    const refuse = (why: string) => `the codex row's denyRead names ${entry}, ${why}`
    const places = placesOf(entry)
    const path = places.at(-1)!
    if (/[*?[\]{}\\]/.test(path))
      return refuse(`which its sandbox reads as a pattern and not as the one path ${path}: name the directory it is in, or rename it`)
    if (within(worktree, path)) return refuse(`which holds the worktree: set root elsewhere than ${config.root}, or name less`)
    const open = [...config.allowWrite, ...(config.commandHome === undefined ? [] : [config.commandHome])].find((writable) =>
      places.some((place) => within(place, writable)),
    )
    if (open !== undefined) return refuse(`which commands may write ${open === path ? 'as' : 'in'} ${open}: take one of the two out of the row`)
  }
  return undefined
}

/**
 * Refuses the row when the sandbox hides the CLI's own program: the CLI starts itself again inside the sandbox of each command,
 * so none would start, and a program opened for reading inside a denied directory is not found. `logins` are those of the row,
 * hidden once it is accepted.
 */
function checkProgram(config: Settled, machine: Machine, logins: string[]): void {
  const program = config.sandbox ? programOf(config.command) : undefined
  if (program === undefined) return
  const hidden = [...hiddenPaths(config, machine), ...logins].find((path) => within(program, path))
  if (hidden !== undefined)
    throw new Error(
      `the command of the codex row is ${program}, which lies in ${hidden}, a path that its sandbox hides, so no command would start: install it elsewhere, or, where denyRead names that path, name what is beside it`,
    )
}

/** What the operator does to sign the Account in again. */
const signInAct = ({ home }: Signed) => `run CODEX_HOME=${home} codex login --device-auth`

/** How much of a SKILL.md is read for its name, in bytes. */
const HEAD_BYTES = 4096
/** How deep under a directory of skills a skill is looked for, and in how many directories and links: a link can lead to a whole disk. */
const SKILL_DEPTH = 6
const SKILL_PLACES = 2000

/** The name that the head of a SKILL.md gives in plain words on one line. Undefined for any other form, whose reading is the CLI's own: a comment, a block, a name on several lines, a head that does not begin the file or that does not end in the part that was read. */
function plainName(text: string): string | undefined {
  const head = /^---[ \t]*\r?\n([^]*?\n)---[ \t]*(?:\r?\n|$)/.exec(text)?.[1] ?? ''
  return /^name:[ \t]+(["']?)(\w+(?:[ .:/-]\w+)*)\1[ \t]*\r?\n(?!\s)/m.exec(head)?.[2]
}

/** The skills under a directory, links followed and no directory read twice: the file of each and its `plainName`. What cannot be read is none. It throws once `signal` is aborted. */
async function skillsUnder(top: string, signal: AbortSignal): Promise<{ name: string | undefined; file: string }[]> {
  const found: { name: string | undefined; file: string }[] = []
  const seen = new Set<string>()
  const left = [{ directory: top, depth: 0 }]
  // The nearest first, so that the bound leaves out the deepest.
  for (const { directory, depth } of left) {
    signal.throwIfAborted()
    const real = await realpath(directory).catch(() => undefined)
    if (real === undefined || seen.has(real)) continue
    seen.add(real)
    const file = join(directory, 'SKILL.md')
    // Not a pipe either, whose opening waits for a writer.
    if ((await stat(file).catch(() => undefined))?.isFile()) {
      const handle = await open(file).catch(() => undefined)
      const read = await handle?.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0).catch(() => undefined)
      await handle?.close()
      found.push({ name: plainName(read?.buffer.toString('utf8', 0, read.bytesRead) ?? ''), file })
    }
    if (depth === SKILL_DEPTH) continue
    try {
      for await (const entry of await opendir(directory)) {
        if (signal.aborted || left.length === SKILL_PLACES) break
        if (entry.isDirectory() || entry.isSymbolicLink()) left.push({ directory: join(directory, entry.name), depth: depth + 1 })
      }
    } catch {
      // It is no directory, or it cannot be read.
    }
  }
  return found
}

/**
 * The option that turns off the personal skills of the operator, `~/.agents/skills`, which the CLI offers with any `CODEX_HOME`.
 * By its name a skill is off wherever it is. So one is turned off by its file, by the path under that directory and, behind a
 * link, also by the place that leads to, where its name is not known for certain or a skill of the repository has it or may have it.
 */
async function withoutPersonalSkills(worktree: string, signal: AbortSignal): Promise<string[]> {
  const personal = await skillsUnder(join(homedir(), '.agents', 'skills'), signal)
  if (personal.length === 0) return []
  const own = new Set(
    (await Promise.all(['.agents', '.codex'].map((home) => skillsUnder(join(worktree, home, 'skills'), signal)))).flat().map(({ name }) => name),
  )
  const off = await Promise.all(
    personal.map(async ({ name, file }) =>
      name === undefined || own.has(name) || own.has(undefined)
        ? [...new Set([file, await realpath(file).catch(() => file)])].map((path) => `{path=${toml(path)},enabled=false}`)
        : [`{name=${toml(name)},enabled=false}`],
    ),
  )
  return ['-c', `skills.config=[${off.flat().join(',')}]`]
}

/** The command line of one run: the prompt is on stdin (`-`), not here. */
function argvFor(
  config: Settled,
  machine: Machine,
  model: string | undefined,
  worktree: string,
  schemaFile: string,
  resultFile: string,
  earlier: Earlier | undefined,
  skills: string[],
  sandboxed: Paths | undefined,
): string[] {
  return [
    config.command,
    'exec',
    '--json',
    '--skip-git-repo-check',
    '--ignore-user-config',
    // No app connector and no plugin of the login.
    '--disable',
    'apps',
    '--disable',
    'plugins',
    ...(model ? ['-m', model] : []),
    ...sandboxArgs(config, machine, sandboxed),
    ...skills,
    '-C',
    worktree,
    '--output-schema',
    schemaFile,
    '-o',
    resultFile,
    // Not `resume`, which writes in the earlier session itself.
    ...(earlier ? ['fork', earlier.id] : []),
    '-',
  ]
}

/** The Workers of the row, one for each Account. `deps.subprocess` is the DSH service. */
export function codexWorkers(input: unknown, deps: Deps): Worker[] {
  const parsed = configSchema
    .superRefine((config, ctx) => {
      const refuse = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message })
      const onMac = seatbelt(config, deps)
      if (onMac && config.allowLocalSockets) refuse('allowLocalSockets', NO_LOCAL_SOCKETS)
      if (config.sandbox && !onMac && !config.allowLocalSockets)
        refuse(
          'allowLocalSockets',
          'the sandbox of this row, which hides the logins and the Host home from commands, needs it here: set allowLocalSockets: true',
        )
    })
    .safeParse(input ?? {})
  if (!parsed.success) throw new Error(`the config of the codex row is not valid: ${z.prettifyError(parsed.error)}`)
  const config = parsed.data
  checkAccounts('codex', config.accounts)
  const homes = openLogin(
    'codex',
    config.accounts.map((account) => account.home ?? account.ref),
    (logins) => checkProgram(config, deps, logins),
  )
  const accounts: Signed[] = config.accounts.map((account, index) => ({ ...account, home: homes[index]! }))
  return accounts.map((account) => {
    const tiers = TIERS.filter((tier) => account.models[tier] !== undefined).map((tier) => `tier.${tier}`)
    return {
      ref: account.ref,
      runtime: 'codex',
      concurrency: account.maxConcurrentAttempts ?? config.maxConcurrentAttempts,
      login: account.home,
      settle: (attempt, ended) => settleIn(config.root, attempt, ended),
      // oauth_provenance is public and the same for every login; last_refresh is a time.
      secrets: async () => loginValues(join(account.home, 'auth.json'), ['oauth_provenance', 'last_refresh']),
      capabilities: [...account.capabilities, ...tiers],
      ...(account.standby === undefined ? {} : { standby: account.standby }),
      ...(account.quotaCeilingPercent === undefined ? {} : { quotaCeilingPercent: account.quotaCeilingPercent }),
      run(request) {
        return runAttempt({ request, root: config.root, timeoutMs: config.timeoutMinutes * 60_000, turn: (turn) => goOnOrStart(config, deps, turn, account) })
      },
      quota: (signal) => quotaOf(config, deps, account, signal),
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
    windows[windowName(w.windowDurationMins)] = {
      percentUsed: w.usedPercent,
      ...(resets && !Number.isNaN(resets.getTime()) ? { resetsAt: resets.toISOString() } : {}),
    }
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
    const line = Array.from(
      text
        .slice(0, 4 * RESET_NAME_CHARS)
        .replace(/[\s\p{Cc}]+/gu, ' ')
        .trim(),
    )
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
  const known = usable
    .slice(0, RESETS_NAMED)
    .map(({ credit, ends }) => ({ name: resetName(credit), ...(ends === Infinity ? {} : { until: new Date(ends).toISOString() }) }))
  return { available: Math.max(usable.length, count - expired), known }
}

/**
 * Asks an Account how much quota is used: `codex app-server` answers `account/rateLimits/read` without running a turn. The
 * process is ended once the answer is read, on abort and after `QUOTA_TIMEOUT_MS`. Only the two windows and the free resets are
 * kept, and no reset is used. It never throws; what it cannot read is `{}`.
 */
async function quotaOf(
  config: Settled,
  deps: Deps,
  account: Signed,
  signal: AbortSignal,
): Promise<{ quota?: Quota; unavailable?: NonNullable<WorkerResult['unavailable']> }> {
  if (!existsSync(join(account.home, 'auth.json'))) return { unavailable: 'signed-out' }
  const stop = new AbortController()
  const ended = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(QUOTA_TIMEOUT_MS)])
  let handle: ReturnType<SubprocessRuntime['spawn']> | undefined
  try {
    const env: NodeJS.ProcessEnv = { ...workerEnv(), CODEX_HOME: account.home }
    for (const key of Object.keys(process.env)) if (!(key in env)) env[key] = undefined
    handle = deps.subprocess.spawn({
      argv: [config.command, 'app-server'],
      cwd: account.home,
      env,
      signal: ended,
      graceMs: 2_000,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: { maxBytes: 1024 } },
    })
    handle.done.catch(() => {})
    handle.stdin!.on('error', () => {})
    const send = (message: unknown) => handle!.stdin!.write(`${JSON.stringify(message)}\n`)
    const answers = createInterface({ input: handle.stdout! })[Symbol.asyncIterator]()
    const answer = async (id: number): Promise<any> => {
      for (;;) {
        const next = await Promise.race([
          answers.next(),
          new Promise<never>((_, reject) => ended.addEventListener('abort', () => reject(new Error('stopped')), { once: true })),
        ])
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
      const kind = limitsQuestionFailure(String(reply.error.message ?? ''))
      return kind === undefined ? {} : { unavailable: kind }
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

/** How many days a session file stays in a login after its last change. */
const SESSION_DAYS = 30

/**
 * The file that holds the ID of the session of an Attempt: the CLI chooses the ID itself, and its own files name the Attempt only
 * in their text. It is named by a hash of the Attempt's ID, so a later Host finds it without a look at any other, and lies with
 * the sessions, so it goes when they do. The CLI keeps its files there in directories named by the year.
 */
const noteOf = (home: string, attempt: string) => join(home, 'sessions', 'system', createHash('sha256').update(attempt).digest('hex'))

/** The session of an earlier Attempt, and what it used; without `used` that is not known. */
interface Earlier {
  id: string
  used: Usage | undefined
}

/**
 * Removes the files under `sessions` of a login that did not change for `SESSION_DAYS`, and returns the file of the session `id`
 * where it is kept. No link is followed, one in the place of `sessions` included. It never throws: what cannot be read or removed stays.
 */
async function tidySessions(home: string, id: string | undefined, signal: AbortSignal): Promise<string | undefined> {
  const oldest = Date.now() - SESSION_DAYS * 86_400_000
  let found: string | undefined
  const top = join(home, 'sessions')
  const left = (await lstat(top).catch(() => undefined))?.isDirectory() ? [top] : []
  for (let directory = left.pop(); directory !== undefined; directory = left.pop()) {
    try {
      for await (const entry of await opendir(directory)) {
        if (signal.aborted) return found
        const path = join(directory, entry.name)
        if (entry.isDirectory()) left.push(path)
        else if (entry.isFile()) {
          try {
            if ((await lstat(path)).mtimeMs < oldest) await unlink(path)
            else if (id !== undefined && entry.name.endsWith(`-${id}.jsonl`)) found = path
          } catch {
            // Another Attempt of this login removed it, or it cannot be removed; the others can.
          }
        }
      }
    } catch {
      // It went, or it cannot be read.
    }
  }
  return found
}

/**
 * One turn, in a fork of the session of an earlier Attempt when the request names one this login keeps. When the CLI cannot fork
 * it, it asked no model, so the turn is started once more, from the Task and the whole record.
 */
async function goOnOrStart(config: Settled, deps: Deps, turn: TurnContext, account: Signed): Promise<TurnOutcome> {
  const { continues, ...alone } = turn.request
  // The ID can have been given before (`setEarlierAside`): that session is not this Attempt's.
  await rm(noteOf(account.home, alone.attempt), { force: true }).catch(() => {})
  const id = continues && (await readFile(noteOf(account.home, continues.attempt), 'utf8').catch(() => undefined))
  const file = await tidySessions(account.home, id, turn.signal)
  const fresh = { ...turn, request: alone }
  if (continues === undefined) return turnOf(config, deps, fresh, account)
  let why = 'no session of it is known'
  if (id) {
    const used = file === undefined ? undefined : usageOf((await lastLine(file, '"type":"token_count"'))?.payload?.info?.total_token_usage)
    const outcome = await turnOf(config, deps, turn, account, { id, used })
    if (outcome.unforked === undefined) return outcome
    why = outcome.unforked
  }
  const again = await turnOf(config, deps, fresh, account)
  return { ...again, log: `[the session of ${continues.attempt} could not be gone on in: ${why}]\n${again.log ?? ''}` }
}

async function turnOf(
  config: Settled,
  deps: Deps,
  { request, worktree, dir, signal, limit }: TurnContext,
  account: Signed,
  earlier?: Earlier,
): Promise<TurnOutcome & { unforked?: string }> {
  const text = prompt(request, worktree, limit)
  if (!existsSync(join(account.home, 'auth.json')))
    return { failure: `the Account ${account.ref} is signed out: ${signInAct(account)}`, unavailable: 'signed-out', prompt: text }
  config = resolveWritable(config)
  const refusal = unhidden(config, worktree)
  if (refusal !== undefined) return { failure: refusal, prompt: text }
  const repository = config.sandbox && !seatbelt(config, deps) ? request.base?.repository : undefined
  const mounts = repository === undefined ? [] : await gitMounts(repository, worktree)
  const common = repository === undefined ? undefined : await commonDirectory(repository)
  const second = common !== undefined && !(await leadsOut(common, signal))
  const model = (request.tier ? account.models[request.tier] : account.models.standard) ?? undefined
  const schemaFile = join(dir, 'result-schema.json')
  const resultFile = join(dir, 'result.json')
  // That the service behind this CLI takes `minItems` and `maxItems` is not known, and a keyword it refuses fails the turn.
  writeFileSync(schemaFile, finalResultSchema(request, { counts: false }), { mode: 0o600 })
  // The profile hides `/tmp`, so commands get a temporary directory of the Attempt, which `:workspace` lets them write.
  const temporary: Record<string, string> = {}
  // It is there when the turn is started once more.
  if (config.sandbox) mkdirSync((temporary.TMPDIR = join(dir, 'tmp')), { recursive: true, mode: 0o700 })
  // A read of a file system that hangs cannot be ended, so a stop or the time limit goes on without it.
  const aborted = new Promise<undefined>((resolve) =>
    signal.aborted ? resolve(undefined) : signal.addEventListener('abort', () => resolve(undefined), { once: true }),
  )
  const skills = await Promise.race([aborted, withoutPersonalSkills(worktree, signal)])
  if (skills === undefined) return { failure: 'stopped before the CLI was started', prompt: text }
  // Not the time of day, which can be set back: a negative duration would cost the whole usage.
  const started = performance.now()
  const handle = (() => {
    try {
      const paths = config.sandbox ? pathsOf(config, deps) : undefined
      if (paths && second) mounts.push(...hiddenGitMounts(common, paths, worktree, dir, temporary.TMPDIR!))
      return spawn(deps.subprocess, {
        argv: argvFor(config, deps, model, worktree, schemaFile, resultFile, earlier, skills, paths),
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
  const durationMs = Math.round(performance.now() - started)
  const parsed = parse(log)
  if (parsed.session !== undefined) {
    const note = noteOf(account.home, request.attempt)
    // Without it a repair starts from the Task, which is no reason to fail this Attempt.
    await mkdir(dirname(note), { recursive: true })
      .then(() => writeFile(note, parsed.session!))
      .catch(() => {})
  }
  // The turn of a fork counts from the start of the earlier session. Two of them could both hold it, and are not told apart.
  const used = !earlier ? parsed.usage : earlier.used && parsed.turns === 1 ? since(earlier.used, parsed.usage) : undefined
  const kept = { log, prompt: text, usage: { ...used, durationMs } as WorkerResult['usage'], ...(model === undefined ? {} : { model }) }
  const stderr = handle.stderr().trim()
  const exited = outcome.exitCode !== 0 || outcome.signal !== null
  const status = outcome.signal ? `was killed by ${outcome.signal}` : `exited with status ${outcome.exitCode}`
  const ended = clip(`${config.command} ${exited ? status : 'completed no turn'}${stderr ? `: ${stderr.slice(-300)}` : ''}`)
  if (parsed.failure !== undefined) {
    const blocked = saysBlocked(parsed.failure)
    const kind = blocked ? 'signed-out' : vendorFailure(parsed.failure, 'codex')
    // Out of quota, signed out or overloaded is not about the Task: the controller may ask another Worker.
    const unavailable = kind === 'quota' || kind === 'signed-out' || kind === 'overloaded' ? { unavailable: kind } : {}
    return {
      ...kept,
      ...unavailable,
      ...(blocked ? { blocked } : {}),
      failure: clip(kind ? `${vendorPhrase(blocked ? 'blocked' : kind, 'codex', signInAct(account))}: ${parsed.failure}` : parsed.failure),
    }
  }
  // Once its session starts the CLI prints events, of which a cut leaves the end: only where it printed none was no model asked.
  const unforked = earlier && log === '' ? /thread\/fork failed.*/.exec(stderr)?.[0] : undefined
  if (parsed.turns === 0) return { ...kept, failure: ended, ...(unforked === undefined ? {} : { unforked }) }
  let value: unknown
  try {
    value = JSON.parse(readFileSync(resultFile, 'utf8'))
  } catch {
    value = undefined
  }
  const final = finalResult(value, request.produces)
  if (typeof final === 'string') return { ...kept, failure: final }
  const report = final.criteria === undefined ? {} : { report: { status: final.status, reason: final.reason, criteria: final.criteria } }
  if (final.status === 'blocked')
    return { ...kept, ...report, completed: !exited, failure: clip(`the Worker is blocked: ${final.reason || 'no reason given'}`) }
  // The text of a CLI that did not end is an answer where the time limit stopped it (`runAttempt`), unless a later turn was running.
  const answer = { ...kept, ...report, summary: final.reason, ...(final.text === undefined || (signal.aborted && parsed.later) ? {} : { text: final.text }) }
  return exited ? { ...answer, failure: ended } : { ...answer, completed: true }
}

/** The Workers a config gives, without registering them; it throws when the row refuses the config. */
export const rowWorkers = (ctx: Context, config: unknown) => codexWorkers(config, { subprocess: ctx.subprocess })

export function apply(ctx: Context, config: unknown): void {
  const workers = rowWorkers(ctx, config)
  const { sandbox, command } = configSchema.parse(config ?? {})
  if (sandbox && workers.length > 0) ctx.effect(() => keepInView('codex', () => programOf(command)))
  for (const worker of workers) ctx.effect(() => ctx.work.registerWorker(worker))
}
