/**
 * The process of one attempt as the Host sees it (ADR-0017): what a spawner is given and returns, the identity a recording shell
 * writes before it starts the CLI, and the questions asked of a process by its ID (is it gone, when did it start, who is its parent).
 */
import { readFileSync } from 'node:fs'
import type { AttemptPolicy } from './sandbox.ts'

/** After the agent exits, its output is read for this long and its process range is given this long to empty; then both are closed (never waited for: a process it left holding the pipes would hold the attempt). */
export const DRAIN_MS = 5000

export interface SpawnSpec {
  argv: string[]
  cwd: string
  env: Record<string, string | undefined>
  signal: AbortSignal
  graceMs: number
  /** After the process exits: how long its output may still be read and its group may still empty before the pipes are closed and what is left is killed (default `DRAIN_MS`). */
  drainMs?: number
  /** Where the process writes its own ID before it starts the CLI (see `recordingPid`), for a later Host to find. */
  pidFile?: string
}

/**
 * The command a spawner runs for `spec`: the CLI itself, started by a shell that first writes its identity to `spec.pidFile`
 * (see `readIdentity`): its process ID and its own `/proc/<pid>/stat` after the command name. `exec` keeps the process, so the
 * identity is the CLI's; the shell's own `PWD` is not passed on.
 */
export function recordingPid(spec: SpawnSpec): string[] {
  return spec.pidFile
    ? ['/bin/sh', '-c', 'echo "$$ $(sed \'s/^.*) //\' /proc/$$/stat 2>/dev/null)" > "$1.tmp" && mv "$1.tmp" "$1" && shift && unset PWD && exec "$@"', 'sh', spec.pidFile, ...spec.argv]
    : spec.argv
}

interface Spawned {
  done: Promise<{ exitCode: number | null; signal: string | null }>
  stdout(): string
  stderr(): string
}

export interface Spawner {
  spawn(spec: SpawnSpec): Spawned
}

/** DSH's Sandbox (`ctx.sandbox`) as far as System uses it: the wrapped argv and how completely it is enforced. */
export interface Confiner {
  confine(argv: readonly string[], policy: AttemptPolicy, signal?: AbortSignal): Promise<{ argv: string[]; enforcement: string }>
}

/** The identity a pid file records: undefined when it has no pid; `pgid` and `start` are absent when the shell could not read /proc, so it cannot be verified. */
export function readIdentity(text: string): { pid: number; pgid?: number; start?: string } | undefined {
  const tokens = text.trim().split(/\s+/)
  const pid = Number(tokens[0])
  if (!Number.isInteger(pid) || pid <= 0) return undefined
  // After the pid come stat fields 3...: field n is tokens[n - 2].
  const pgid = Number(tokens[3])
  const start = tokens[20]
  return Number.isInteger(pgid) && pgid > 0 && start && /^\d+$/.test(start) ? { pid, pgid, start } : { pid }
}

/** The stat fields of a process after its command name (field 3 on), or undefined when `/proc` cannot say. */
function statFields(pid: number): { fields?: string[]; gone: boolean } {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    return { fields: stat.slice(stat.lastIndexOf(')') + 2).split(' '), gone: false }
  } catch (error) {
    return { gone: (error as NodeJS.ErrnoException).code === 'ENOENT' }
  }
}

/** The start time of a live process, or undefined when there is none (`'gone'`) or /proc cannot say (`'unknown'`). */
export function startOf(pid: number): string | 'gone' | 'unknown' {
  const { fields, gone } = statFields(pid)
  if (!fields) return gone ? 'gone' : 'unknown'
  const start = fields[19]
  return start && /^\d+$/.test(start) ? start : 'unknown'
}

/** The parent of process `pid` (Linux `/proc`); undefined when it cannot be read. */
export function parentOf(pid: number): number | undefined {
  const parent = Number(statFields(pid).fields?.[1])
  return Number.isInteger(parent) ? parent : undefined
}

/** Whether `pid` is a live process (a process of another user, which `kill 0` refuses with EPERM, is alive). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Whether a process is gone: no such process, or (with a recorded start time) a different process under the reused ID. Unknown is not gone. */
export function exited(pid: number, start?: string): boolean {
  if (start !== undefined) {
    const now = startOf(pid)
    if (now === 'gone') return true
    if (now !== 'unknown') return now !== start
  }
  return !processAlive(pid)
}
