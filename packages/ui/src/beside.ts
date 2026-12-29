/**
 * What a row that runs a process beside the Host shares, the `ui` row and the `mcp` row: keeping the process running
 * and, with `serve`, running `tailscale serve` in the foreground for it, which gives the process its address, only while
 * it listens. The process says `<row>: http://127.0.0.1:<port>/` as its first line.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

export interface Serve {
  /** The port of the address that `command` serves. */
  https: number
  /** `tailscale` and its options. */
  command: string[]
}

/** What such a row provides: the Host calls `start` when it serves, also after a change of the row. */
export interface Beside {
  start(): void
}

const GUARD = join(import.meta.dirname, '..', 'bin', 'guard.ts')
/** How long after a process ended by itself it is started again. */
const PAUSE_MS = 10_000
/** A process that has not ended this long after SIGTERM is killed. */
const KILL_MS = 2_000
/** A reason that changed is said at most once in this long: it can differ each time, by a time or an ID in it. */
const QUIET_MS = 5 * 60_000
/** A command of `serve` that runs this long is said to serve. */
const STEADY_MS = 2_000
/** How much of what a process says of its end is kept, and how much of it is said. */
const MOST_KEPT = 2_000
const MOST_SAID = 500
/** The shortest part of the process's path that is kept from the log: a shorter one says nothing, and is in many words. */
const LEAST_PART = 4

export const isPort = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65535
export const isSettings = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export function serveConfig(serve: unknown, refuse: (why: string) => Error): Serve {
  if (!isSettings(serve)) throw refuse('serve is a list of settings')
  const unknown = Object.keys(serve).filter((key) => !['https', 'command'].includes(key))
  if (unknown.length > 0) throw refuse(`serve has no setting ${unknown.join(', ')}`)
  const { https, command = ['tailscale'] } = serve
  if (!isPort(https)) throw refuse('serve.https is a whole number from 1 to 65535')
  const isText = (part: unknown) => typeof part === 'string' && part !== '' && !part.includes('\0')
  if (!Array.isArray(command) || command.length === 0 || !command.every(isText)) throw refuse('serve.command is a program and its options, as a list of texts')
  return { https, command: command as string[] }
}

/** What a process wrote, its end only. */
function tail(child: ChildProcess, streams: ('stdout' | 'stderr')[]): () => string {
  let text = ''
  for (const stream of streams)
    child[stream]!.setEncoding('utf8').on('data', (more: string) => {
      text = (text + more).slice(-MOST_KEPT)
    })
  return () => text.trim().replace(/\s*\n\s*/g, ' | ')
}

/**
 * Replaces each part of `path` of `LEAST_PART` characters or more, wherever it stands: a command can end within the path,
 * the cut of its output can fall in it, and its other stream can come between. A port of `ports` after a colon stays.
 */
function withoutPath(path: string, ports: number[]): (text: string) => string {
  const parts: string[] = []
  // The longest first, as a pattern takes the first that fits.
  for (let length = path.length; length >= LEAST_PART; length--) for (let at = 0; at + length <= path.length; at++) parts.push(path.slice(at, at + length))
  const pattern = new RegExp(`(:(?:${ports.join('|')})\\b)|${parts.join('|')}`, 'g')
  return (text) => text.replace(pattern, (_part, kept?: string) => kept ?? '<path>')
}

/** The last reason said of a process, and when; no reason after it ran. */
interface Told {
  reason?: string
  at?: number
}

/** One start of a process that is kept running. */
interface Run {
  child: ChildProcess
  /** Listens to it; called only for a process that there is. Gives what it said of its end. */
  watch(): () => string
  /** Ends it, when the row ends it. */
  end(): void
  /** Ends what is left of it once it has ended. */
  after?(): Promise<void>
}

/**
 * Keeps a process of `run` running until the returned function is called, which ends it and settles when it is gone.
 * `told` is the last reason said and when, so that one that stays, such as a taken port, is said once and not every ten
 * seconds.
 */
function keep(say: (line: string) => void, trouble: string, told: Told, run: () => Run): () => Promise<void> {
  let current: Run | undefined
  let ended: Promise<void> | undefined
  let again: NodeJS.Timeout | undefined
  let stopped = false

  const later = (reason: string) => {
    if (stopped) return
    if (told.reason === undefined || (reason !== told.reason && performance.now() - told.at! >= QUIET_MS)) {
      say(`${trouble}, and is started again every ${PAUSE_MS / 1000} s: ${reason}`)
      told.reason = reason
      told.at = performance.now()
    }
    again = setTimeout(start, PAUSE_MS)
  }

  function start(): void {
    let next: Run
    try {
      next = run()
    } catch (error) {
      return later((error as Error).message)
    }
    const { child } = next
    let failed = ''
    // Before anything else: without a file descriptor for them there is no process and no pipe, only this event, and one
    // that nothing hears ends the Host.
    child.on('error', (error) => {
      failed = error.message
      if (child.pid === undefined) later(failed)
    })
    if (child.pid === undefined) return
    current = next
    const said = next.watch()
    ended = new Promise((done) =>
      child.once('close', async (code, signal) => {
        await next.after?.()
        current = undefined
        done()
        later(`${signal ?? `status ${code}`} ${failed || said()}`.trim())
      }),
    )
  }

  start()
  return async () => {
    stopped = true
    clearTimeout(again)
    current?.end()
    await ended
  }
}

/**
 * Runs `tailscale serve` in the foreground for the process on `port`, with `path` in its target, which the proxy puts before
 * the path of each request: its config is then of that command, and goes when the
 * command ends, however it ends. The command and its guard are a process group of their own, killed as one.
 */
function serveRun(say: (line: string) => void, { https, command }: Serve, login: string | undefined, port: number, path: string, told: Told): Run {
  const { HOME, PATH } = process.env
  const child = spawn(process.execPath, [GUARD, ...command, 'serve', `--https=${https}`, `http://127.0.0.1:${port}/${path}`], {
    env: { ...(HOME === undefined ? {} : { HOME }), ...(PATH === undefined ? {} : { PATH }) },
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  })
  const end = () => {
    try {
      process.kill(-child.pid!, 'SIGKILL')
    } catch {
      // None of the group is left.
    }
  }
  return {
    child,
    end,
    watch() {
      const output = tail(child, ['stdout', 'stderr'])
      const hidePath = withoutPath(path, [port, https])
      // The log is read by every client that reads the Host's log: no login and no email of it goes there, nor the path.
      // The path last, so that no part of it that a login holds too keeps the login from being found.
      const clean = () =>
        hidePath((login === undefined ? output() : output().replaceAll(login, '<login>')).replace(/[^\s"'`/:,;<>()|]*@[^\s"'`/:,;<>()|]+/g, '<email>')).slice(
          -MOST_SAID,
        )
      const steady = setTimeout(() => {
        told.reason = undefined
        say(`the address is served on port ${https} by \`tailscale serve\`: ${clean()}`)
      }, STEADY_MS)
      // A guard that was killed leaves the command, which would hold the port.
      child.once('exit', () => {
        clearTimeout(steady)
        end()
      })
      return clean
    },
  }
}

/** The process of a row and what of it is the row's own. */
export interface Kept {
  /** The name of the row, which begins each line about it and the first line of its process. */
  row: string
  /** What the log calls the process. */
  what: string
  serve?: Serve
  /** A login that the log leaves out. */
  login?: string
  /**
   * Starts the process, with its standard output and error as pipes. With `serve`, `path` is the one under which alone
   * its port is to answer, new at each start; '' without. `after` ends what is left once the process has ended.
   */
  start(path: string): { child: ChildProcess; after?(): Promise<void> }
}

/** Keeps the process running, and with `serve` its command, until the returned function is called, which ends both. */
export function keepBeside({ row, what, serve, login, start }: Kept): () => Promise<void> {
  const say = (line: string) => void process.stderr.write(`${row}: ${line}\n`)
  const address = new RegExp(`^${row}: http://127\\.0\\.0\\.1:(\\d+)/$`)
  const told: Told = {}
  const toldServe: Told = {}
  let stopServing: (() => Promise<void>) | undefined

  return keep(say, `the ${what} does not run`, told, () => {
    // With `serve` the port answers only under this path, so only what came through the address. New at each start.
    const path = serve ? randomBytes(16).toString('hex') : ''
    const { child, after } = start(path)
    let ending = false
    return {
      child,
      ...(after ? { after } : {}),
      watch() {
        const errors = tail(child, ['stderr'])
        let text = ''
        let wrong: string | undefined
        const read = (more: string) => {
          text += more
          const newline = text.indexOf('\n')
          if (newline < 0 && text.length <= MOST_KEPT) return
          child.stdout!.off('data', read)
          // A line that is read late starts nothing: the row ends this process, or it is gone and its port is anybody's.
          if (ending || child.exitCode !== null || child.signalCode !== null) return
          const port = address.exec(text.slice(0, Math.max(newline, 0)))?.[1]
          if (port === undefined) {
            // The line is not repeated: what it holds is not known.
            wrong = 'its first line is not its address'
            child.kill('SIGKILL')
            return
          }
          const at = Number(port)
          told.reason = undefined
          say(`the ${what} runs at http://127.0.0.1:${at}/, process ${child.pid}`)
          if (serve) stopServing = keep(say, 'the address is not served', toldServe, () => serveRun(say, serve, login, at, path, toldServe))
        }
        child.stdout!.setEncoding('utf8').on('data', read)
        // The process is gone, so its command goes at once: another user could take the port.
        child.once('close', () => void stopServing?.())
        return () => wrong ?? errors()
      },
      end() {
        ending = true
        // The command first, so that the address is never served while nothing of ours listens.
        void stopServing?.()
        child.kill('SIGTERM')
        const kill = setTimeout(() => child.kill('SIGKILL'), KILL_MS)
        child.once('close', () => clearTimeout(kill))
      },
    }
  })
}

/** The part of the Cordis context such a row uses. */
export interface Context {
  effect(run: () => () => Promise<void>, label: string): unknown
  provide(name: string, value: Beside): unknown
}

/**
 * Provides `service`, on whose `start` the row keeps what `kept` gives, so `host check` starts nothing. Without `kept`
 * the row starts nothing.
 */
export function provideBeside(ctx: Context, service: string, kept: Kept | undefined): void {
  let stop: (() => Promise<void>) | undefined
  ctx.effect(() => async () => stop?.(), service)
  ctx.provide(service, {
    start() {
      if (kept) stop ??= keepBeside(kept)
    },
  })
}
