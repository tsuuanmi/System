/**
 * A command that the dashboard starts: it is written one line, prints one JSON line, and is ended with the processes of its
 * group at a time limit or when the dashboard stops.
 */
import { spawn } from 'node:child_process'

/** A repository, and the command of this package that acts on it: the operator's file, or what `bin/ui.ts` or the row gives. */
export interface Setup {
  repository: string
  command: [string, ...string[]]
  /** The whole environment of the command; without it, that of this process. */
  env?: NodeJS.ProcessEnv
}

/** A repository of GitHub by its name, `owner/name`. */
export const REPOSITORY = /^[A-Za-z\d][\w-]*\/(?!\.{1,2}$)[\w.-]+$/

/** Between SIGTERM, on which the command ends what it started in other groups, and SIGKILL. */
const GRACE_MS = 2000
/** The most the command may print. */
const OUTPUT = 1024 * 1024

export interface Ran {
  out: string
  err: string
  status: number | null
  /** Why it was not started. */
  unstarted?: string
  /** Why it was ended here. */
  stopped?: string
}

/** Told of the process group of each command when it starts and when it has ended. */
export type Watch = (group: number, running: boolean) => void

const signal = (group: number, name: NodeJS.Signals) => {
  try {
    process.kill(-group, name)
  } catch {
    // Nothing of the group runs any more.
  }
}

/**
 * Start the command with one line on its input. It leads a process group of its own, which is ended at the time limit, by
 * `stop`, and when the command itself has ended.
 */
export function run({ command: [file, ...args], env }: Setup, line: string, ms: number, watch: Watch): { ran: Promise<Ran>; stop(why: string): void } {
  let stop: (why: string) => void = () => {}
  const ran = new Promise<Ran>((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(file, args, { detached: true, stdio: 'pipe', ...(env ? { env } : {}) })
    } catch (error) {
      return resolve({ out: '', err: '', status: null, unstarted: (error as Error).message })
    }
    // Without the file descriptors for its pipes there are none, and the reason comes as an event.
    if (!child.stdout) return void child.on('error', (error) => resolve({ out: '', err: '', status: null, unstarted: error.message }))
    const group = child.pid
    if (group) watch(group, true)
    const out: Buffer[] = []
    let size = 0
    let err = ''
    let stopped: string | undefined
    let unstarted: string | undefined
    let kill: NodeJS.Timeout | undefined
    let drain: NodeJS.Timeout | undefined
    // A process that left the group may hold a pipe open: the pipes are closed, so it holds nothing up.
    const close = () => { child.stdout!.destroy(); child.stderr!.destroy() }
    stop = (why) => {
      if (stopped !== undefined || !group) return
      stopped = why
      signal(group, 'SIGTERM')
      kill = setTimeout(() => { signal(group, 'SIGKILL'); close() }, GRACE_MS)
    }
    const timer = setTimeout(() => stop(`the command did not answer within ${ms / 60_000} min`), ms)
    child.stdout!.on('data', (chunk: Buffer) => {
      if ((size += chunk.length) <= OUTPUT) out.push(chunk)
      else stop('the command said more than 1 MiB')
    })
    // The end of what it says of a failure.
    child.stderr!.on('data', (chunk: Buffer) => (err = (err + chunk.toString()).slice(-2000)))
    // A command that ends before it reads closes the pipe.
    child.stdin!.on('error', () => {})
    child.stdin!.end(`${line}\n`)
    child.on('error', (error) => { if (!group) unstarted = error.message })
    child.on('exit', () => {
      if (group) {
        signal(group, 'SIGKILL')
        watch(group, false)
      }
      drain = setTimeout(close, 1000)
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      clearTimeout(kill)
      clearTimeout(drain)
      resolve({ out: size <= OUTPUT ? Buffer.concat(out).toString() : '', err: err.trim().replace(/\s+/g, ' ').slice(-300), status, ...(unstarted === undefined ? {} : { unstarted }), ...(stopped === undefined ? {} : { stopped }) })
    })
  })
  return { ran, stop: (why) => stop(why) }
}

/** The object of the line the command answered, or why there is none. */
export function answerOf({ out, err, status, unstarted, stopped }: Ran): Record<string, unknown> | string {
  if (unstarted !== undefined) return `the command could not start: ${unstarted}`
  try {
    const found = JSON.parse(out) as Record<string, unknown> | null
    if (typeof found?.ok === 'boolean') return found
  } catch {}
  // Also when it was ended here: what it answered before that holds.
  if (stopped !== undefined) return stopped
  const said = err ? `: ${err}` : ''
  return out.trim() ? `the command's answer is not the one JSON line that was expected${said}` : `the command ended without an answer (${status === null ? 'by a signal' : `status ${status}`})${said}`
}
