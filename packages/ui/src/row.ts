/**
 * The `ui` row: runs the dashboard of the same release beside the Host, as a process of its own, so that the page never
 * holds the Host's thread. It starts the page again after it ends by itself and ends it when the row is disposed. It is a
 * client like any other: the page reaches the Host by its socket.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hostHome } from '@system/api/socket'

export const name = 'ui'

export interface Config {
  port: number
  allow: string
  /** The names file, as a full path. */
  names: string
}

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
/** How long after the page ended by itself it is started again. */
const PAUSE_MS = 10_000
/** A page that has not ended this long after SIGTERM is killed. */
const KILL_MS = 2_000
/** How much of what the page says of its end is kept. */
const MOST_SAID = 500

/**
 * The config of the row; nothing when it asks for no page. It throws for a config that does not fit, and never repeats a
 * value of it: the login is an email, and every client may read the reason.
 */
export function rowConfig(raw: unknown): Config | undefined {
  const refuse = (why: string) => new Error(`the config of the ui row is not valid: ${why}`)
  const config = raw ?? {}
  if (typeof config !== 'object' || Array.isArray(config)) throw refuse('it is no list of settings')
  const unknown = Object.keys(config).filter((key) => !['port', 'allow', 'names'].includes(key))
  if (unknown.length > 0) throw refuse(`it has no setting ${unknown.join(', ')}`)
  const { port, allow, names = join('ui', 'names.json') } = config as { port?: unknown; allow?: unknown; names?: unknown }
  if (typeof names !== 'string' || names === '' || names.includes('\0')) throw refuse('names is a path')
  if (port !== undefined && !(Number.isInteger(port) && (port as number) >= 1 && (port as number) <= 65535)) throw refuse('port is a whole number from 1 to 65535')
  if (allow !== undefined && !(typeof allow === 'string' && /^[^\s\p{Cc}]+$/u.test(allow))) throw refuse('allow is one login, with no space in it')
  if (port === undefined && allow === undefined) return undefined
  if (port === undefined || allow === undefined) throw refuse('give both port and allow, or neither')
  return { port: port as number, allow: allow as string, names: resolve(hostHome(), names) }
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

/** Keeps one page running until the returned function is called, which ends it and waits for its end. */
function keep({ port, allow, names }: Config): () => Promise<void> {
  let child: ChildProcess | undefined
  let ended: Promise<void> | undefined
  let again: NodeJS.Timeout | undefined
  let stopped = false
  /** The last reason said, so that a port that stays taken is said once, not every ten seconds. */
  let told: string | undefined

  const later = (reason: string) => {
    if (stopped) return
    if (reason !== told) say(`the page does not run, and is started again every ${PAUSE_MS / 1000} s: ${reason}`)
    told = reason
    again = setTimeout(start, PAUSE_MS)
  }

  function start(): void {
    makeNames(names)
    let said = ''
    try {
      // The login goes by the environment, which other users of the machine cannot read, as they can the arguments. The
      // channel closes however this process ends, and the page ends with it.
      child = spawn(process.execPath, [UI, '--port', String(port), '--names', names], { env: { SYSTEM_HOME: hostHome(), SYSTEM_UI_ALLOW: allow }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    } catch (error) {
      return later((error as Error).message)
    }
    const running = child
    running.stdout!.once('data', () => {
      told = undefined
      say(`the page runs at http://127.0.0.1:${port}/, process ${running.pid}`)
    })
    running.stderr!.setEncoding('utf8').on('data', (text: string) => (said = (said + text).slice(-MOST_SAID)))
    running.on('error', (error) => (said = error.message))
    ended = new Promise((done) => running.once('close', (code, signal) => {
      done()
      later(`${signal ?? `status ${code}`} ${said.trim().replace(/\s*\n\s*/g, ' | ')}`.trim())
    }))
  }

  start()
  return async () => {
    stopped = true
    clearTimeout(again)
    child?.kill('SIGTERM')
    const kill = setTimeout(() => child?.kill('SIGKILL'), KILL_MS)
    await ended
    clearTimeout(kill)
  }
}

/** The part of the Cordis context the row uses. */
interface Context {
  effect(run: () => () => Promise<void>, label: string): unknown
}

export function apply(ctx: Context, raw: unknown): void {
  const config = rowConfig(raw)
  if (config) ctx.effect(() => keep(config), 'dashboard')
}
