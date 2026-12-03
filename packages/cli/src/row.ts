/**
 * The System app row (the `@system/cli/row` entry): reads the launcher's inner arguments, runs one command
 * after the host has started, and exits through the launcher's shutdown path.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { parseCmdline } from '@deepseek-ai/dsh-cmdline'
import { CLOCKS, dshHome, describeCpuPressure } from '@system/work/contract'
import type { Run } from './cli.ts'
import { buildHostProgram, type HostProcess } from './host-program.ts'
import type { DoctorService, HostStatus } from '@system/doctor/contract'
import type { HostProcessService } from '@system/host-server/contract'
import { caller, errorLine, explain } from '@system/host-protocol/client'
import { NotAnswering, VERSION, connect } from '@system/host-protocol'
import { operatorSocketPath, socketPath } from '@system/host-protocol/socket'

export const name = 'system-app'
export const inject = ['cmdlineArgs', 'appExit']

/** The DSH runtime version, from the launcher's own package (process.argv[1] is its bin). */
function dshVersion(): string {
  try {
    const manifest = join(dirname(process.argv[1] ?? ''), '..', 'package.json')
    const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string; version?: string }
    return parsed.name === '@deepseek-ai/dsh' && parsed.version ? parsed.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * How long a probe waits without any sign of life from the Host before it reads it as busy (the client pings while a call is pending, so a Host
 * that is only slow keeps answering). A busy Host is "unknown", never "no Host": only a refused or missing socket says the Host is not running.
 */
const PROBE_QUIET_MS = CLOCKS.probeQuietMs

/** Whether the operator socket (ADR-0016) answers a hello: the one the operator commands need; `unknown` when it connected but did not answer in time. */
async function operatorAnswers(home: string): Promise<'yes' | 'no' | 'unknown'> {
  try {
    const client = await connect(operatorSocketPath(home), { timeout: PROBE_QUIET_MS })
    try {
      await client.call('host.hello', { version: VERSION, caller: caller() })
      return 'yes'
    } finally {
      client.close()
    }
  } catch (error) {
    return error instanceof NotAnswering ? 'unknown' : 'no'
  }
}

/** Whether a Host answers on the socket of `home`: a hello and a status. One that connects but stays silent is `busy` (unknown), not absent. */
export async function probeHost(home: string): Promise<HostStatus> {
  try {
    const client = await connect(socketPath(home), { timeout: PROBE_QUIET_MS })
    try {
      await client.call('host.hello', { version: VERSION, caller: caller() })
      const status = (await client.call('host.status')) as { version: string; pid: number }
      const operator = await operatorAnswers(home)
      return {
        answering: true,
        detail: `version ${status.version}, pid ${status.pid}; operator socket ${operator === 'yes' ? 'answering' : operator === 'unknown' ? 'busy (no answer yet)' : 'not answering (restart the Host: it makes it at start)'}`,
      }
    } finally {
      client.close()
    }
  } catch (error) {
    if (error instanceof NotAnswering)
      return {
        answering: false,
        busy: true,
        detail: `the Host accepted the connection but gave no sign of life for ${PROBE_QUIET_MS} ms: it is running and busy (or hung); try again before restarting it, see docs/operations/recovery.md, "The Host is not answering"`,
      }
    return { answering: false, detail: (explain(error, home) as Error).message }
  }
}

/**
 * The optional services the app reads, each declared through `ctx.inject` so a Host composed without one still runs `system doctor`
 * (the app stays active) and a command that needs it names it. A service is here while its row is up; `get` is the same answer as
 * `ctx.get` for the names in `OPTIONAL`.
 */
const OPTIONAL = ['appReady', 'doctor', 'hostProcess'] as const
type Optional = (typeof OPTIONAL)[number]
/** The type of each service: its contract's `Context` entry where a contract declares one, else the shape the app reads. */
interface Provided {
  appReady: NonNullable<Context['appReady']>
  doctor: DoctorService
  hostProcess: HostProcessService
}
interface Mounted {
  get<K extends Optional>(name: K): Provided[K] | undefined
  /** The services named, or an error naming those not available. */
  need<K extends Optional>(...names: K[]): { [N in K]: Provided[N] }
}

function track(ctx: Context): Mounted {
  const live = new Map<Optional, unknown>()
  for (const name of OPTIONAL) {
    ctx.inject([name], (inner) => {
      live.set(name, (inner as Context).get(name))
      inner.effect(
        () => () => {
          live.delete(name)
        },
        `${name} service`,
      )
    })
  }
  return {
    get: (name) => live.get(name) as never,
    need: (...names) => {
      const missing = names.filter((name) => live.get(name) === undefined)
      if (missing.length) throw new Error(`the ${missing.join(' and ')} service${missing.length > 1 ? 's are' : ' is'} not available (run \`system doctor\`)`)
      return Object.fromEntries(names.map((name) => [name, live.get(name)])) as never
    },
  }
}

/** The row has no configuration; a config that is not an object is refused at activation. */
export interface Config {}
export const Config: Schema<Config> = Schema.object({})

export function apply(ctx: Context, _config: Config): void {
  const mounted = track(ctx)
  const host: HostProcess = {
    // Without the doctor row there is nothing to report on: `need` names it.
    rows: () => mounted.need('doctor').doctor.rows(),
    dshVersion,
    probeStorage: () => mounted.need('doctor').doctor.probeStorage(),
    probeHost: () => probeHost(dshHome(ctx)),
    cpuPressure: () => describeCpuPressure(),
    checkStore: () => mounted.need('doctor').doctor.checkStore(),
    runHost: async () => mounted.need('hostProcess').hostProcess.run(),
    profileProblem: () => mounted.get('doctor')?.profileProblem(),
  }
  let selected: Run | undefined
  const io = {
    out: (text: string) => {
      process.stdout.write(text)
    },
  }
  const program = buildHostProgram(host, io, (run) => {
    selected = run
  })
  parseCmdline(ctx, program)
  const run = selected
  if (run === undefined) return
  const exit = ctx.get('appExit')!
  const start = (): void => {
    run().then(exit, (error: unknown) => {
      process.stderr.write(errorLine(error))
      exit(1)
    })
  }
  // The services declared above are mounted by the next turn of the loop, not inside this call.
  setImmediate(() => {
    const ready = mounted.get('appReady')
    if (ready) ready.onReady(start)
    else start()
  })
}
