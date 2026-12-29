/**
 * The `ui` row: runs the dashboard of the same release beside the Host, as a process of its own, so that the page never
 * holds the Host's thread. It starts only when the Host serves, and is kept running, and with `serve` given its address,
 * as `beside.ts` says: the page's port then answers only under a path that only the page and the command are given. The
 * page is a client like any other: it reaches the Host by its socket. With
 * `approve` the page is given `bin/approve.ts` to run, and with `changelog` it runs `bin/changelog.ts`; the row ends what of them
 * is left when the page has ended.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { hostHome } from '@system/api/socket'
import { REPOSITORY } from './approve-button.ts'
import { isPort, isSettings, provideBeside, serveConfig, type Beside, type Context, type Kept, type Serve } from './beside.ts'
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
  serve?: Serve
  /**
   * Where the page's button merges: the repository, and the full path of the checkout `bin/approve.ts` acts in. Only with
   * `serve`, whose address goes when the page goes.
   */
  approve?: { repository: string; checkout: string }
  /** The repository whose releases the page tells, by `bin/changelog.ts`. */
  changelog?: string
}

/** What the row provides as `dashboard`: `start` starts the page. */
export type Dashboard = Beside

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const APPROVE = join(import.meta.dirname, '..', 'bin', 'approve.ts')
/** How long a command that a page left has to end on SIGTERM, and then to be gone after SIGKILL. */
const GROUP_MS = 1_000

/** The first port that a user who is not root can take. */
function firstOwnPort(): number {
  if (process.getuid!() === 0) return 1
  if (process.platform !== 'linux') return 1024
  return Number(readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8'))
}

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
  if (changelog !== undefined && !(typeof changelog === 'string' && CHANGELOG_REPOSITORY.test(changelog)))
    throw refuse('changelog is a text of the form owner/name')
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
  return {
    ...(schedules ? { schedules } : {}),
    ...(port === undefined ? {} : { port }),
    allow,
    names: resolve(hostHome(), names),
    ...(serve === undefined ? {} : { serve: serveConfig(serve, refuse) }),
    ...(approve === undefined ? {} : { approve: approveConfig(approve, refuse) }),
    ...(changelog === undefined ? {} : { changelog }),
  }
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
    for (const end = performance.now() + GROUP_MS; [...groups].some((group) => send(group, 0)) && performance.now() < end; )
      await new Promise((done) => setTimeout(done, 50))
  }
}

/** The page of `config`, as `keepBeside` starts it. */
function page({ port, allow, names, serve, approve, changelog, schedules }: Config): Kept {
  return {
    row: 'ui',
    what: 'page',
    ...(serve ? { serve } : {}),
    login: allow,
    start(path) {
      makeNames(names)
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
      const child = spawn(
        process.execPath,
        [UI, '--port', String(port ?? 0), '--names', names, ...(changelog ? ['--changelog', changelog] : []), ...(schedules ? ['--schedules'] : [])],
        { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true },
      )
      /** The process groups of the commands the page says it runs. */
      const commands = new Set<number>()
      child.on('message', (message) => {
        const { group, running } = message as { group: number; running: boolean }
        if (running) commands.add(group)
        else commands.delete(group)
      })
      return { child, after: () => endGroups(commands) }
    },
  }
}

/** The config is checked at the mount; the page starts when the Host says that it serves, so `host check` starts none. */
export function apply(ctx: Context, raw: unknown): void {
  const config = rowConfig(raw)
  provideBeside(ctx, 'dashboard', config && page(config))
}
