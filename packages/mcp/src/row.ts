/**
 * The `mcp` row: runs `bin/http.ts`, the MCP server of the devices the settings name, as a process beside the Host, and
 * gives it its address with `tailscale serve`, both kept as the package `beside` says. The config is all the process
 * knows of a device, so a changed row ends it and starts another. It loads no code of the MCP SDK into the Host.
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { machineName, projectName } from '@system/api'
import { hostHome } from '@system/api/socket'
import { isSettings, provideBeside, serveConfig, type Context, type Kept, type Serve } from '@system/beside'

export const name = 'mcp'

/** What every entry holds that a token is judged by, in the config of the row and in the settings of `bin/gateway.ts`. */
export interface Entry {
  name: string
  /** `sha256:` and the SHA-256 of the token in hex. System never holds the token. */
  token: string
  /** The last day the entry holds, `YYYY-MM-DD` in the time zone of the process that judges it. */
  until: string
}

/** An entry of the row. For `submit`, its name is that of the machine that each request is made for. */
export interface Device extends Entry {
  mode: 'read-only' | 'submit'
  /** For `submit`, the most Works of the device that may be unfinished at once; the Host says what holds without it. */
  works?: number
  /** For `submit`, the names of the Projects whose notes the device may read and add to. The Host holds it to them at each request. */
  notes?: string[]
}

export interface Config {
  serve: Serve
  devices: Device[]
}

const HTTP = join(import.meta.dirname, '..', 'bin', 'http.ts')
/** What an entry of the row holds beside what every entry holds. */
const OWN: Own = {
  mode: { rule: 'is read-only or submit', fits: (value) => value === 'read-only' || value === 'submit' },
  works: { rule: 'is a whole number of at least 1', fits: (value) => value === undefined || (Number.isSafeInteger(value) && (value as number) >= 1) },
  notes: {
    rule: 'is a list of names of Projects, each once, and stands only beside mode submit',
    fits: (value, { mode }) =>
      value === undefined ||
      (mode === 'submit' && Array.isArray(value) && value.every((name) => projectName.safeParse(name).success) && new Set(value).size === value.length),
  },
}

/** Today in the time zone of this process; the row gives its server that of the Host. */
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
  if (isSettings(config.serve) && Object.keys(config.serve).some((key) => key !== 'https' && key !== 'command'))
    throw refuse('serve has a setting that is not https or command')
  const serve = config.serve === undefined ? undefined : serveConfig(config.serve, refuse)
  const devices = devicesOf<Device>(config.devices ?? [], OWN, refuse)
  // Taking out the last entry ends the access: a refusal would leave the config before it running.
  if (devices.length === 0) return undefined
  if (serve === undefined) throw refuse('devices needs serve')
  return { serve, devices }
}

/** What an entry holds beside what every entry holds, by the name of the setting, first what it may use. `fits` is given the whole entry too. */
export type Own = Record<string, { rule: string; fits(value: unknown, entry: Record<string, unknown>): boolean }>

/** The entries of `listed`, each with a name and a token of its own. The reason of a refusal repeats no value. */
export function devicesOf<D extends Entry>(listed: unknown, own: Own, refuse: (why: string) => Error): D[] {
  if (!Array.isArray(listed)) throw refuse('devices is a list')
  const devices = listed.map((entry, at) => deviceConfig<D>(entry, own, (why) => refuse(`devices[${at}]${why}`)))
  const twice = (key: 'name' | 'token') => new Set(devices.map((device) => device[key])).size < devices.length
  if (twice('name')) throw refuse('two devices have one name')
  if (twice('token')) throw refuse('two devices have one token')
  return devices
}

function deviceConfig<D extends Entry>(entry: unknown, own: Own, refuse: (why: string) => Error): D {
  if (!isSettings(entry)) throw refuse(' is a list of settings')
  const [first, ...rest] = Object.keys(own)
  const keys = ['name', first!, 'token', 'until', ...rest]
  if (Object.keys(entry).some((key) => !keys.includes(key))) throw refuse(` has a setting that is not ${keys.slice(0, -1).join(', ')} or ${keys.at(-1)}`)
  const { name, token, until } = entry
  if (!machineName.safeParse(name).success) throw refuse('.name is lower-case letters and digits with single hyphens between them, at most 40 characters')
  for (const [key, { rule, fits }] of Object.entries(own)) if (!fits(entry[key], entry)) throw refuse(`.${key} ${rule}`)
  if (typeof token !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(token)) throw refuse('.token is sha256: and 64 hex digits in lower case')
  if (!isDay(until)) throw refuse('.until is a day, as 2027-01-26')
  return { ...entry } as unknown as D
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
      return spawn(process.execPath, [HTTP], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true })
    },
  }
}

/** The config is checked at the mount; the server starts when the Host says that it serves, so `host check` starts none. */
export function apply(ctx: Context, raw: unknown): void {
  const config = rowConfig(raw)
  provideBeside(ctx, 'mcpAccess', config && server(config))
}
