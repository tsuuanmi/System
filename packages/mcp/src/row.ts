/**
 * The `mcp` row: runs `bin/http.ts`, the MCP server of the devices the settings name, as a process beside the Host, and
 * gives it its address with `tailscale serve`, both kept as `ui/beside` says. The config is all the process knows of a
 * device, so a changed row ends it and starts another. It loads no code of the MCP SDK into the Host.
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { machineName } from '@system/api'
import { hostHome } from '@system/api/socket'
import { isSettings, provideBeside, serveConfig, type Context, type Kept, type Serve } from '@system/ui/beside'

export const name = 'mcp'

export interface Device {
  /** For `submit`, the name of the machine that each request is made for. */
  name: string
  mode: 'read-only' | 'submit'
  /** `sha256:` and the SHA-256 of the token in hex. System never holds the token. */
  token: string
  /** The last day the entry holds, `YYYY-MM-DD` in the Host's time zone. */
  until: string
  /** For `submit`, the most Works of the device that may be unfinished at once; the Host says what holds without it. */
  works?: number
}

export interface Config {
  serve: Serve
  devices: Device[]
}

const HTTP = join(import.meta.dirname, '..', 'bin', 'http.ts')
const KEYS = ['name', 'mode', 'token', 'until', 'works']

/** Today in the time zone of this process, the Host, or the server, to which the row gives the zone of the Host. */
export function today(): string {
  const now = new Date()
  const two = (part: number) => String(part).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}

/** Whether `value` is a day of the calendar, written `YYYY-MM-DD`. */
function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value)
  // A day that no month has is read as one of the next month.
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value)
}

/**
 * The config of the row; nothing when it names no device. It throws for a config that does not fit, and never repeats a
 * value of it, nor a key that it does not know: a hash written wrongly can be either.
 */
export function rowConfig(raw: unknown): Config | undefined {
  const refuse = (why: string) => new Error(`the config of the mcp row is not valid: ${why}`)
  const config = raw ?? {}
  if (!isSettings(config)) throw refuse('it is no list of settings')
  if (Object.keys(config).some((key) => key !== 'serve' && key !== 'devices')) throw refuse('it has a setting that is not serve or devices')
  // Said before `serveConfig` would name the key.
  if (isSettings(config.serve) && Object.keys(config.serve).some((key) => key !== 'https' && key !== 'command')) throw refuse('serve has a setting that is not https or command')
  const serve = config.serve === undefined ? undefined : serveConfig(config.serve, refuse)
  const listed = config.devices ?? []
  if (!Array.isArray(listed)) throw refuse('devices is a list')
  const devices = listed.map((entry, at) => deviceConfig(entry, (why) => refuse(`devices[${at}]${why}`)))
  const twice = (key: 'name' | 'token') => new Set(devices.map((device) => device[key])).size < devices.length
  if (twice('name')) throw refuse('two devices have one name')
  if (twice('token')) throw refuse('two devices have one token')
  // Taking out the last entry ends the access: a refusal would leave the config before it running.
  if (devices.length === 0) return undefined
  if (serve === undefined) throw refuse('devices needs serve')
  return { serve, devices }
}

function deviceConfig(entry: unknown, refuse: (why: string) => Error): Device {
  if (!isSettings(entry)) throw refuse(' is a list of settings')
  if (Object.keys(entry).some((key) => !KEYS.includes(key))) throw refuse(' has a setting that is not name, mode, token, until or works')
  const { name, mode, token, until, works } = entry
  if (!machineName.safeParse(name).success) throw refuse('.name is lower-case letters and digits with single hyphens between them, at most 40 characters')
  if (mode !== 'read-only' && mode !== 'submit') throw refuse('.mode is read-only or submit')
  if (typeof token !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(token)) throw refuse('.token is sha256: and 64 hex digits in lower case')
  if (!isDay(until)) throw refuse('.until is a day, as 2027-01-26')
  if (works !== undefined && !(Number.isSafeInteger(works) && (works as number) >= 1)) throw refuse('.works is a whole number of at least 1')
  return { name: name as string, mode, token, until, ...(works === undefined ? {} : { works: works as number }) }
}

/** The server of `config`, as `keepBeside` starts it. */
function server({ serve, devices }: Config): Kept {
  return {
    row: 'mcp',
    what: 'server',
    serve,
    start(path) {
      // By the environment, which other users of the machine cannot read, as they can the arguments. The channel closes
      // however this process ends, and the server ends with it. A group of its own keeps from it a signal to the Host's.
      const env: NodeJS.ProcessEnv = { SYSTEM_HOME: hostHome(), SYSTEM_MCP_PATH: path, SYSTEM_MCP_DEVICES: JSON.stringify(devices) }
      if (process.env.TZ !== undefined) env.TZ = process.env.TZ
      return { child: spawn(process.execPath, [HTTP], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true }) }
    },
  }
}

/** The config is checked at the mount; the server starts when the Host says that it serves, so `host check` starts none. */
export function apply(ctx: Context, raw: unknown): void {
  const config = rowConfig(raw)
  provideBeside(ctx, 'mcpAccess', config && server(config))
}
