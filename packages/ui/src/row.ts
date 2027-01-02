/**
 * The `ui` row: runs the dashboard of the same release beside the Host, as a process of its own, so that the page never
 * holds the Host's thread. It starts only when the Host serves, and is kept running, and with `serve` given its address,
 * as the package `beside` says: the page's port then answers only under a path that only the page and the command are
 * given. The page is a client like any other: it reaches the Host by its socket.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hostHome } from '@system/api/socket'
import { isPort, isSettings, provideBeside, serveConfig, type Beside, type Context, type Kept, type Serve } from '@system/beside'

export const name = 'ui'

export interface Config {
  /** None with `serve`: then the system gives a free one at each start. */
  port?: number
  allow: string
  /** The names file, as a full path. */
  names: string
  /** Whether the page shows the Schedules of the Host home and their Questions. */
  schedules?: true
  /** Whether the page takes a pasted login of a website Account and stores it. */
  logins?: true
  /** Whether the page keeps what the operator answers on research, with `schedules` alone. */
  feedback?: true
  serve?: Serve
}

/** What the row provides as `dashboard`: `start` starts the page. */
export type Dashboard = Beside

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')

/** The first port that a user who is not root can take. */
function firstOwnPort(): number {
  if (process.getuid!() === 0) return 1
  if (process.platform !== 'linux') return 1024
  return Number(readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8'))
}

/**
 * The config of the row, in which any `approve` and any `changelog` are passed over; nothing when it asks for no page. It throws for a config
 * that does not fit, and never repeats a value of it: the login is an email, and every client may read the reason.
 */
export function rowConfig(raw: unknown): Config | undefined {
  const refuse = (why: string) => new Error(`the config of the ui row is not valid: ${why}`)
  const config = raw ?? {}
  if (!isSettings(config)) throw refuse('it is no list of settings')
  const unknown = Object.keys(config).filter(
    (key) => !['port', 'allow', 'names', 'serve', 'approve', 'changelog', 'schedules', 'logins', 'feedback'].includes(key),
  )
  if (unknown.length > 0) throw refuse(`it has no setting ${unknown.join(', ')}`)
  const { port, allow, names = join('ui', 'names.json'), serve } = config
  if (typeof names !== 'string' || names === '' || names.includes('\0')) throw refuse('names is a path')
  // No shell reads it, so `~` would be a folder of that name in the Host home.
  if (names.startsWith('~')) throw refuse('names is a path, and ~ is not your home in it')
  if (port !== undefined && !isPort(port)) throw refuse('port is a whole number from 1 to 65535')
  if (port !== undefined && port < firstOwnPort()) throw refuse('port is one that only root can take')
  if (allow !== undefined && !(typeof allow === 'string' && /^[^\s\p{Cc}]+$/u.test(allow))) throw refuse('allow is one login, with no space in it')
  const given = (['schedules', 'logins', 'feedback'] as const).filter((key) => {
    const { [key]: on = false } = config
    if (typeof on !== 'boolean') throw refuse(`${key} is true or false`)
    if (on && allow === undefined) throw refuse(`${key} needs allow`)
    // Another user could serve a page of the same origin on a port that nothing of ours listens on, and its script would live on.
    if (on && serve === undefined) throw refuse(`${key} needs serve, with which the address goes when the page goes`)
    if (on && key === 'feedback' && config.schedules !== true) throw refuse('feedback needs schedules, which shows what it answers')
    return on
  })
  if (port === undefined && allow === undefined && serve === undefined) return undefined
  if (serve === undefined && (port === undefined || allow === undefined)) throw refuse('give both port and allow, or neither')
  if (allow === undefined) throw refuse('serve needs allow')
  return {
    ...Object.fromEntries(given.map((key) => [key, true as const])),
    ...(port === undefined ? {} : { port }),
    allow,
    names: resolve(hostHome(), names),
    ...(serve === undefined ? {} : { serve: serveConfig(serve, refuse) }),
  }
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

/** The page of `config`, as `keepBeside` starts it. */
function page({ port, allow, names, serve, schedules, logins, feedback }: Config): Kept {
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
      // A check of a login runs as a turn of the Host does: `muse-cli` by `PATH` with its `MUSE_*`, and `ssh` to the machine of an Account.
      if (logins)
        for (const [key, value] of Object.entries(process.env))
          if (['HOME', 'PATH', 'LANG', 'SSH_AUTH_SOCK'].includes(key) || key.startsWith('MUSE_')) env[key] = value
      return spawn(
        process.execPath,
        [
          UI,
          ...['--port', String(port ?? 0), '--names', names],
          ...(schedules ? ['--schedules'] : []),
          ...(logins ? ['--logins'] : []),
          ...(feedback ? ['--feedback'] : []),
        ],
        { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true },
      )
    },
  }
}

/** The config is checked at the mount; the page starts when the Host says that it serves, so `host check` starts none. */
export function apply(ctx: Context, raw: unknown): void {
  const config = rowConfig(raw)
  if (isSettings(raw) && raw.approve !== undefined)
    say('the setting approve is ignored: the dashboard merges no pull request, and an approval kept in ui/approvals.json is not carried out')
  if (isSettings(raw) && raw.changelog !== undefined) say('the setting changelog is ignored: the dashboard has no Changelog')
  provideBeside(ctx, 'dashboard', config && page(config))
}
