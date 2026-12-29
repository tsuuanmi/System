/** The process namespace and the settlement of a command, shared by implementations of the Worker's and Check runner's ports. */
import { execFile } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { constants } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { macos } from './macos.ts'

/** Every process started for an Attempt inherits this mark. Quota reads have none. */
export const ATTEMPT_ENV = 'SYSTEM_ATTEMPT'
const GRACE_MS = 1_000
const KILL_WAIT_MS = 1_000
/** Scans after the wait for KILL that may still find a process not seen before. */
const LATE_SCANS = 5
/** How long the processes of an Attempt may take to be gone once they are killed. */
const GONE_MS = 30_000

/**
 * The `sandbox-exec` profile of a command's launchd job on macOS: `signals`, the default, lets it signal only what it starts.
 * `none` starts it without `sandbox-exec`, which refuses another sandbox inside it: for a CLI that holds its commands in one.
 * `rules` are the caller's own, after those of `signals`: the last rule that matches wins.
 */
export type Profile = 'signals' | 'none' | { rules: string }
/**
 * A text is an option of bubblewrap. `profile` means nothing on Linux, whose namespace holds the signals. With `quiet`, on Linux
 * only, the shell of the namespace adds no word such as `Killed` to the stderr of a command that a signal ended.
 */
export type NamespaceOption = string | { profile: Profile; quiet?: true }

/** What differs between Linux, below, and macOS, in `macos.ts`. */
export interface Platform {
  /** `argv` so that what it starts ends with it. */
  argv(argv: readonly string[], options: readonly NamespaceOption[]): string[]
  /** The command of the trial run, what is said when it fails, and what the Host adds to that. */
  trial: string
  failure: string
  remedy: string
  /** The processes of an Attempt, whose environment holds `mark`; undefined when they cannot be listed. */
  processes(attempt: string, mark: string): Promise<number[] | undefined>
  /** Once no process is left: remove what else there is of the Attempt. False when that fails. */
  clear?(attempt: string): Promise<boolean>
}

/**
 * The first process of a namespace. The kernel kills the others when it ends, so what a command leaves behind ends with
 * it. The kernel also keeps every signal but KILL from it, so a TERM to the whole group ends the command and not this shell.
 */
const FIRST = '"$@"; exit $?'
/** The shell has another stderr than the command. Of the subshell the command takes the place. */
const QUIET = 'exec 3>&2 2>/dev/null; (exec "$@" 2>&3 3>&-); exit $?'

const linux: Platform = {
  argv: (argv, options) => [
    'bwrap',
    '--dev-bind',
    '/',
    '/',
    '--unshare-pid',
    '--as-pid-1',
    '--proc',
    '/proc',
    ...options.filter((option) => typeof option === 'string'),
    '--',
    '/bin/sh',
    '-c',
    options.some((option) => typeof option === 'object' && option.quiet) ? QUIET : FIRST,
    'system-command',
    ...argv,
  ],
  trial: '/bin/true',
  failure: 'no process namespace can be made: a trial run of bubblewrap failed',
  remedy:
    'Attempts and Checks run in one of their own, so the Host does not start: install bubblewrap and allow unprivileged user namespaces (docs/operations/when-something-fails.md)',
  processes: (_attempt, mark) => marked(mark),
}
const here = process.platform === 'darwin' ? macos() : linux

/** What a Host says after the reason when it does not start for want of such a namespace. */
export const namespaceRemedy = here.remedy

/**
 * `argv` in a process namespace of its own, made by bubblewrap: it sees and signals only the processes it starts. Files,
 * network and environment stay as they are. The machine sees every process of it, with its mark. On macOS it is a
 * launchd job (`macos.ts`): it sees every process and, unless its caller chose the profile `none`, signals only those it starts.
 *
 * bubblewrap stays outside as the parent. A signal to the process group or the systemd scope ends that parent at once
 * and gives the command its grace, so on an abort the end of the group is the end of the command. A caller that signals
 * only the process it started passes `--die-with-parent`, and the command has no grace. It starts the result itself, with
 * no process between: on macOS the parent is the process that called this. Any other option is one of bubblewrap, such as a
 * mount, and is for Linux only.
 */
export const inNamespace = (argv: readonly string[], ...options: NamespaceOption[]): string[] => here.argv(argv, options)

/** Rejects, saying why, where this machine cannot make such a namespace: a command that does nothing is run in one. */
export async function probeNamespace(env: Record<string, string> = {}, platform: Platform = here): Promise<void> {
  const [file, ...args] = platform.argv([platform.trial], [])
  await new Promise<void>((resolve, reject) => {
    execFile(file!, args, { env: { PATH: process.env.PATH, ...env }, timeout: 30_000, killSignal: 'SIGKILL' }, (error, _stdout, stderr) => {
      if (!error) return resolve()
      reject(new Error(`${platform.failure} (${stderr.trim() || error.message})`))
    })
  })
}

/**
 * A command's exit status in words. The shell of the namespace gives 128 and the number for a command a signal ended,
 * so there is no signal to read: a command may also exit with such a status by itself.
 */
export function exitStatus(exitCode: number): string {
  const signal = Object.entries(constants.signals).find(([, number]) => number === exitCode - 128)?.[0]
  return `exit status ${exitCode}${signal ? `, as of a command ended by ${signal}` : ''}`
}

/** The marked processes among those of this user whose environment can be read. The others are not looked at. */
async function marked(mark: string): Promise<number[] | undefined> {
  if (!process.getuid) return undefined
  try {
    const pids: number[] = []
    for (const name of await readdir('/proc')) {
      if (!/^\d+$/.test(name)) continue
      try {
        if ((await stat(`/proc/${name}`)).uid !== process.getuid()) continue
        const env = await readFile(`/proc/${name}/environ`)
        if (env.toString().split('\0').includes(mark)) pids.push(Number(name))
      } catch {
        // Exited during the scan, or hides its environment from its own user: not seen.
      }
    }
    return pids
  } catch {
    return undefined
  }
}

/**
 * End what a previous Host left behind. Confirm only after a fresh scan finds no marked process. Answer false only when
 * the processes cannot be listed, or one outlives its KILL, cannot be signalled, or keeps being replaced. A scan can take
 * longer than either wait, so the grace starts at the first TERM, and the wait after the first KILL is over only for a
 * scan that starts after it. The process that asks is passed over: it may carry the mark itself, as the program that runs a
 * Check on another machine does.
 */
export async function settleAttempt(attempt: string, platform: Platform = here): Promise<boolean> {
  if (!attempt) return false
  const killed = new Set<number>()
  let termedAt: number | undefined
  let killedAt: number | undefined
  let lateScans = 0
  let giveUp = false
  for (;;) {
    const scanned = Date.now()
    const pids = (await platform.processes(attempt, `${ATTEMPT_ENV}=${attempt}`))?.filter((pid) => pid !== process.pid)
    if (!pids) return false
    if (!pids.length) return platform.clear ? await platform.clear(attempt) : true
    if (killedAt !== undefined && scanned - killedAt >= KILL_WAIT_MS) {
      // A process first seen now gets its KILL and another look, a limited number of times: past it, the KILL alone.
      if (pids.every((pid) => killed.has(pid))) return false
      giveUp = ++lateScans > LATE_SCANS
    }
    const now = Date.now()
    termedAt ??= now
    const signal = now - termedAt < GRACE_MS ? 'SIGTERM' : 'SIGKILL'
    if (signal === 'SIGKILL') killedAt ??= now
    for (const pid of pids) {
      try {
        process.kill(pid, signal)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return false
      }
      if (signal === 'SIGKILL') killed.add(pid)
    }
    if (giveUp) return false
    await delay(25)
  }
}

/** End every process that carries the mark of the Attempt, but this one. */
export async function endProcesses(attempt: string): Promise<boolean> {
  let settled = await settleAttempt(attempt)
  // On a busy machine its own time can pass before it has killed anything, so false is asked again, as the Work Controller does.
  for (const until = Date.now() + GONE_MS; !settled && Date.now() < until; settled = await settleAttempt(attempt)) await delay(100)
  return settled
}
