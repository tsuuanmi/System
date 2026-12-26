/**
 * The `ui` row: runs the dashboard of the same release beside the Host, as a process of its own, so that the page never
 * holds the Host's thread. It starts only when the Host serves, starts the page again after it ends by itself and ends
 * it when the row is disposed. With `serve` it also runs `tailscale serve` in the foreground, which gives the page its
 * address, only while the page listens, and the page's port answers only under a path that only the two of them are
 * given. The page is a client like any other: it reaches the Host by its socket. With
 * `approve` the page is given `bin/approve.ts` to run, and with `changelog` it runs `bin/changelog.ts`; the row ends what of them
 * is left when the page has ended.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { hostHome } from '@system/api/socket'
import { REPOSITORY } from './approve-button.ts'
import { CHANGELOG_REPOSITORY } from './changelog-read.ts'

export const name = 'ui'

export interface Config {
  /** None with `serve`: then the system gives a free one at each start. */
  port?: number
  allow: string
  /** The names file, as a full path. */
  names: string
  /** Whether the page shows and edits the Schedules of the Host home. */
  schedules?: true
  serve?: {
    /** The port of the address that `command` serves. */
    https: number
    /** `tailscale` and its options. */
    command: string[]
  }
  /**
   * Where the page's button merges: the repository, and the full path of the checkout `bin/approve.ts` acts in. Only with
   * `serve`, whose address goes when the page goes.
   */
  approve?: { repository: string; checkout: string }
  /** The repository whose releases the page tells, by `bin/changelog.ts`. */
  changelog?: string
}

/** What the row provides as `dashboard`. */
export interface Dashboard {
  /** Start the page; the Host calls it when it serves, also after a change of the row. */
  start(): void
}

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const APPROVE = join(import.meta.dirname, '..', 'bin', 'approve.ts')
const GUARD = join(import.meta.dirname, '..', 'bin', 'guard.ts')
/** How long after a process ended by itself it is started again. */
const PAUSE_MS = 10_000
/** A page that has not ended this long after SIGTERM is killed. */
const KILL_MS = 2_000
/** How long a command that a page left has to end on SIGTERM, and then to be gone after SIGKILL. */
const GROUP_MS = 1_000
/** A reason that changed is said at most once in this long: it can differ each time, by a time or an ID in it. */
const QUIET_MS = 5 * 60_000
/** A command of `serve` that runs this long is said to serve. */
const STEADY_MS = 2_000
/** How much of what a process says of its end is kept, and how much of it is said. */
const MOST_KEPT = 2_000
const MOST_SAID = 500
/** The shortest part of the page's path that is kept from the log: a shorter one says nothing, and is in many words. */
const LEAST_PART = 4

/** The first port that a user who is not root can take. */
function firstOwnPort(): number {
  if (process.getuid!() === 0) return 1
  if (process.platform !== 'linux') return 1024
  return Number(readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8'))
}

const isPort = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65535
const isSettings = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The config of the row; nothing when it asks for no page. It throws for a config that does not fit, and never repeats a
 * value of it: the login is an email, and every client may read the reason.
 */
export function rowConfig(raw: unknown): Config | undefined {
  const refuse = (why: string) => new Error(`the config of the ui row is not valid: ${why}`)
  const config = raw ?? {}
  if (!isSettings(config)) throw refuse('it is no list of settings')
  const unknown = Object.keys(config).filter((key) => !['port', 'allow', 'names', 'serve', 'approve', 'changelog', 'schedules'].includes(key))
  if (unknown.length > 0) throw refuse(`it has no setting ${unknown.join(', ')}`)
  const { port, allow, names = join('ui', 'names.json'), serve, approve, changelog } = config
  if (typeof names !== 'string' || names === '' || names.includes('\0')) throw refuse('names is a path')
  // No shell reads it, so `~` would be a folder of that name in the Host home.
  if (names.startsWith('~')) throw refuse('names is a path, and ~ is not your home in it')
  if (port !== undefined && !isPort(port)) throw refuse('port is a whole number from 1 to 65535')
  if (port !== undefined && port < firstOwnPort()) throw refuse('port is one that only root can take')
  if (allow !== undefined && !(typeof allow === 'string' && /^[^\s\p{Cc}]+$/u.test(allow))) throw refuse('allow is one login, with no space in it')
  if (approve !== undefined && allow === undefined) throw refuse('approve needs allow')
  if (changelog !== undefined && !(typeof changelog === 'string' && CHANGELOG_REPOSITORY.test(changelog))) throw refuse('changelog is a text of the form owner/name')
  if (changelog !== undefined && allow === undefined) throw refuse('changelog needs allow')
  // Another user could serve a page of the same origin on a port that nothing of ours listens on, and its script would live on.
  if (approve !== undefined && serve === undefined) throw refuse('approve needs serve, with which the address goes when the page goes')
  const { schedules = false } = config
  if (typeof schedules !== 'boolean') throw refuse('schedules is true or false')
  if (schedules && allow === undefined) throw refuse('schedules needs allow')
  // For the reason of `approve`.
  if (schedules && serve === undefined) throw refuse('schedules needs serve, with which the address goes when the page goes')
  if (port === undefined && allow === undefined && serve === undefined) return undefined
  if (serve === undefined && (port === undefined || allow === undefined)) throw refuse('give both port and allow, or neither')
  if (allow === undefined) throw refuse('serve needs allow')
  return { ...(schedules ? { schedules } : {}), ...(port === undefined ? {} : { port }), allow, names: resolve(hostHome(), names), ...(serve === undefined ? {} : { serve: serveConfig(serve, refuse) }), ...(approve === undefined ? {} : { approve: approveConfig(approve, refuse) }), ...(changelog === undefined ? {} : { changelog }) }
}

function approveConfig(approve: unknown, refuse: (why: string) => Error): NonNullable<Config['approve']> {
  if (!isSettings(approve)) throw refuse('approve is a list of settings')
  const unknown = Object.keys(approve).filter((key) => !['repository', 'checkout'].includes(key))
  if (unknown.length > 0) throw refuse(`approve has no setting ${unknown.join(', ')}`)
  const { repository, checkout } = approve
  if (typeof repository !== 'string' || !REPOSITORY.test(repository)) throw refuse('approve.repository is a text of the form owner/name')
  if (typeof checkout !== 'string' || !isAbsolute(checkout) || checkout.includes('\0')) throw refuse('approve.checkout is a full path')
  return { repository, checkout }
}

function serveConfig(serve: unknown, refuse: (why: string) => Error): NonNullable<Config['serve']> {
  if (!isSettings(serve)) throw refuse('serve is a list of settings')
  const unknown = Object.keys(serve).filter((key) => !['https', 'command'].includes(key))
  if (unknown.length > 0) throw refuse(`serve has no setting ${unknown.join(', ')}`)
  const { https, command = ['tailscale'] } = serve
  if (!isPort(https)) throw refuse('serve.https is a whole number from 1 to 65535')
  const isText = (part: unknown) => typeof part === 'string' && part !== '' && !part.includes('\0')
  if (!Array.isArray(command) || command.length === 0 || !command.every(isText)) throw refuse('serve.command is a program and its options, as a list of texts')
  return { https, command: command as string[] }
}

const say = (line: string) => process.stderr.write(`ui: ${line}\n`)

/** The names file and its directory, made for their owner alone where they are not there. What is there is left alone. */
function makeNames(path: string): void {
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, '{}\n', { mode: 0o600, flag: 'wx' })
  } catch (error) {
    // The page runs all the same, and says on itself that the file cannot be read.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') say(`the names file cannot be made: ${(error as Error).message}`)
  }
}

/** What a process wrote, its end only. */
function tail(child: ChildProcess, streams: ('stdout' | 'stderr')[]): () => string {
  let text = ''
  for (const stream of streams) child[stream]!.setEncoding('utf8').on('data', (more: string) => {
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
function keep(trouble: string, told: Told, run: () => Run): () => Promise<void> {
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
    ended = new Promise((done) => child.once('close', async (code, signal) => {
      await next.after?.()
      current = undefined
      done()
      later(`${signal ?? `status ${code}`} ${failed || said()}`.trim())
    }))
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
 * Runs `tailscale serve` in the foreground for the page on `port`, with `path` in its target, which the proxy puts before
 * the path of each request: its config is then of that command, and goes when the
 * command ends, however it ends. The command and its guard are a process group of their own, killed as one.
 */
function serveRun({ https, command }: NonNullable<Config['serve']>, allow: string, port: number, path: string, told: Told): Run {
  const { HOME, PATH } = process.env
  const child = spawn(process.execPath, [GUARD, ...command, 'serve', `--https=${https}`, `http://127.0.0.1:${port}/${path}`], { env: { ...(HOME === undefined ? {} : { HOME }), ...(PATH === undefined ? {} : { PATH }) }, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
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
      const clean = () => hidePath(output().replaceAll(allow, '<login>').replace(/[^\s"'`/:,;<>()|]*@[^\s"'`/:,;<>()|]+/g, '<email>')).slice(-MOST_SAID)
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

/**
 * Ends the process groups of commands that a page left: SIGTERM, on which `bin/approve.ts` ends what it started in groups
 * of its own, and SIGKILL for what has not ended after `GROUP_MS`.
 */
async function endGroups(groups: Set<number>): Promise<void> {
  const send = (group: number, signal: NodeJS.Signals | 0) => {
    try {
      return process.kill(-group, signal)
    } catch {
      return false
    }
  }
  // A signal only asks: each is waited for, and not without end, since a process that none has collected stays listed.
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    for (const group of groups) send(group, signal)
    for (const end = performance.now() + GROUP_MS; [...groups].some((group) => send(group, 0)) && performance.now() < end; ) await new Promise((done) => setTimeout(done, 50))
  }
}

/** Keeps one page running, and with `serve` its command, until the returned function is called, which ends both. */
function keepPage({ port, allow, names, serve, approve, changelog, schedules }: Config): () => Promise<void> {
  const told: Told = {}
  const toldServe: Told = {}
  let stopServing: (() => Promise<void>) | undefined

  return keep('the page does not run', told, () => {
    makeNames(names)
    // With `serve` the port answers only under this path, so only what came through the address. New at each start.
    const path = serve ? randomBytes(16).toString('hex') : ''
    // The login goes by the environment, which other users of the machine cannot read, as they can the arguments. The
    // channel closes however this process ends, and the page ends with it. A group of its own keeps from it a signal to
    // the Host's group, such as Ctrl-C: the Host ends the page itself.
    const env: NodeJS.ProcessEnv = { SYSTEM_HOME: hostHome(), SYSTEM_UI_ALLOW: allow }
    // The days of a work list are of the Host's time zone, in which the page takes the day a Work ended. To say when an
    // `at` elapses as the Host would, it needs that zone and the Host's `systemd-analyze` too.
    for (const key of schedules ? ['PATH', 'TZ'] : ['TZ']) if (process.env[key] !== undefined) env[key] = process.env[key]
    if (serve) env.SYSTEM_UI_PATH = path
    // The commands of the page find `git` and `gh` on the Host's `PATH`, and the sign-in of `gh` under its `HOME`.
    if (approve || changelog) for (const key of ['HOME', 'PATH']) if (process.env[key] !== undefined) env[key] = process.env[key]
    if (approve) env.SYSTEM_UI_APPROVE = JSON.stringify({ repository: approve.repository, command: [process.execPath, APPROVE, approve.checkout] })
    const child = spawn(process.execPath, [UI, '--port', String(port ?? 0), '--names', names, ...(changelog ? ['--changelog', changelog] : []), ...(schedules ? ['--schedules'] : [])], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true })
    /** The process groups of the commands the page says it runs. */
    const commands = new Set<number>()
    child.on('message', (message) => {
      const { group, running } = message as { group: number; running: boolean }
      if (running) commands.add(group)
      else commands.delete(group)
    })
    let ending = false
    return {
      child,
      after: () => endGroups(commands),
      watch() {
        const errors = tail(child, ['stderr'])
        let text = ''
        let wrong: string | undefined
        const read = (more: string) => {
          text += more
          const newline = text.indexOf('\n')
          if (newline < 0 && text.length <= MOST_KEPT) return
          child.stdout!.off('data', read)
          // A line that is read late starts nothing: the row ends this page, or it is gone and its port is anybody's.
          if (ending || child.exitCode !== null || child.signalCode !== null) return
          const port = /^ui: http:\/\/127\.0\.0\.1:(\d+)\/$/.exec(text.slice(0, Math.max(newline, 0)))?.[1]
          if (port === undefined) {
            // The line is not repeated: what it holds is not known.
            wrong = 'its first line is not its address'
            child.kill('SIGKILL')
            return
          }
          const at = Number(port)
          told.reason = undefined
          say(`the page runs at http://127.0.0.1:${at}/, process ${child.pid}`)
          if (serve) stopServing = keep('the address is not served', toldServe, () => serveRun(serve, allow, at, path, toldServe))
        }
        child.stdout!.setEncoding('utf8').on('data', read)
        // The page is gone, so its command goes at once: another user could take the port.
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

/** The part of the Cordis context the row uses. */
interface Context {
  effect(run: () => () => Promise<void>, label: string): unknown
  provide(name: string, value: Dashboard): unknown
}

/** The config is checked at the mount; the page starts when the Host says that it serves, so `host check` starts none. */
export function apply(ctx: Context, raw: unknown): void {
  const config = rowConfig(raw)
  let stop: (() => Promise<void>) | undefined
  ctx.effect(() => async () => stop?.(), 'dashboard')
  ctx.provide('dashboard', {
    start() {
      if (config) stop ??= keepPage(config)
    },
  })
}
