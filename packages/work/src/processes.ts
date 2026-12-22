/** The process namespace and the settlement of a command, shared by implementations of the Worker's and Check runner's ports. */
import { execFile } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { constants } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'

/** Every process started for an Attempt inherits this mark. Quota reads have none. */
export const ATTEMPT_ENV = 'SYSTEM_ATTEMPT'
const GRACE_MS = 1_000
const KILL_WAIT_MS = 1_000
/** Scans after the wait for KILL that may still find a process not seen before. */
const LATE_SCANS = 5

/**
 * The first process of a namespace. The kernel kills the others when it ends, so what a command leaves behind ends with
 * it. The kernel also keeps every signal but KILL from it, so a TERM to the whole group ends the command and not this shell.
 */
const FIRST = '"$@"; exit $?'

/**
 * `argv` in a process namespace of its own, made by bubblewrap: it sees and signals only the processes it starts. Files,
 * network and environment stay as they are. The machine sees every process of it, with its mark.
 *
 * bubblewrap stays outside as the parent. A signal to the process group or the systemd scope ends that parent at once
 * and gives the command its grace, so on an abort the end of the group is the end of the command. A caller that signals
 * only the process it started passes `--die-with-parent`, and the command has no grace.
 */
export const inNamespace = (argv: readonly string[], ...options: '--die-with-parent'[]): string[] =>
  ['bwrap', '--dev-bind', '/', '/', '--unshare-pid', '--as-pid-1', '--proc', '/proc', ...options, '--', '/bin/sh', '-c', FIRST, 'system-command', ...argv]

/** Rejects, saying why, where this machine cannot make such a namespace: `/bin/true` is run in one. */
export async function probeNamespace(env: Record<string, string> = {}): Promise<void> {
  const [bwrap, ...args] = inNamespace(['/bin/true'])
  await new Promise<void>((resolve, reject) => {
    execFile(bwrap!, args, { env: { PATH: process.env.PATH, ...env }, timeout: 30_000, killSignal: 'SIGKILL' }, (error, _stdout, stderr) => {
      if (!error) return resolve()
      reject(new Error(`no process namespace can be made: a trial run of bubblewrap failed (${stderr.trim() || error.message})`))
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
async function marked(attempt: string): Promise<number[] | undefined> {
  if (!process.getuid) return undefined
  try {
    const pids: number[] = []
    for (const name of await readdir('/proc')) {
      if (!/^\d+$/.test(name)) continue
      try {
        if ((await stat(`/proc/${name}`)).uid !== process.getuid()) continue
        const env = await readFile(`/proc/${name}/environ`)
        if (env.toString().split('\0').includes(`${ATTEMPT_ENV}=${attempt}`)) pids.push(Number(name))
      } catch {
        // Exited during the scan, or hides its environment from its own user: not seen.
      }
    }
    return pids
  } catch { return undefined }
}

/**
 * End what a previous Host left behind. Confirm only after a fresh scan finds no marked process. Answer false only when
 * the processes cannot be listed, or one outlives its KILL, cannot be signalled, or keeps being replaced. A scan can take
 * longer than either wait, so the grace starts at the first TERM, and the wait after the first KILL is over only for a
 * scan that starts after it.
 */
export async function settleAttempt(attempt: string): Promise<boolean> {
  if (!attempt) return false
  const killed = new Set<number>()
  let termedAt: number | undefined
  let killedAt: number | undefined
  let lateScans = 0
  let giveUp = false
  for (;;) {
    const scanned = Date.now()
    const pids = await marked(attempt)
    if (!pids) return false
    if (!pids.length) return true
    if (killedAt !== undefined && scanned - killedAt >= KILL_WAIT_MS) {
      // A process first seen now gets its KILL and another look, a limited number of times: past it, the KILL alone.
      if (pids.every(pid => killed.has(pid))) return false
      giveUp = ++lateScans > LATE_SCANS
    }
    const now = Date.now()
    termedAt ??= now
    const signal = now - termedAt < GRACE_MS ? 'SIGTERM' : 'SIGKILL'
    if (signal === 'SIGKILL') killedAt ??= now
    for (const pid of pids) {
      try { process.kill(pid, signal) }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return false }
      if (signal === 'SIGKILL') killed.add(pid)
    }
    if (giveUp) return false
    await delay(25)
  }
}
