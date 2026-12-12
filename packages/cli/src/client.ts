/**
 * The thin client entry of `system` (PROP-0004 C6): every command but
 * `init`, `update`, `host` and `doctor` runs here (`bootstrap check` reads git alone and never connects; `checks preflight` never connects), in a process that does not boot DSH
 * and talks to the Host on `$DSH_HOME/system/host.sock`, and over `operator/host.sock` for an `operator` operation (ADR-0016).
 */
import type { Caller } from '@system/work'
import { VERSION, connectHello, type Client } from '@system/host-protocol'
import { CONNECT_RETRY, errorLine, explain, HostGone, hostClient, openCurrent, type Code } from '@system/host-protocol/client'
import { operatorSocketPath } from '@system/host-protocol/socket'
import { buildProgram, EXIT_HOST_UNREACHABLE, type Extension, type Run } from './cli.ts'
import { hostAway } from './outlook.ts'
import { confirmHuman, readSecret } from './io.ts'

/** `system mcp`'s runner, given by `system` (the MCP server is `@system/mcp`'s). */
type RunMcp = (args: string[], home: string, open: (who: Caller, onCode: (code: Code) => void, operator?: boolean) => Promise<Client>) => Promise<number>

/** A test-only override in milliseconds (SYSTEM_WAIT_RECONNECT_MS, SYSTEM_WAIT_RETRY_MS, SYSTEM_CALL_TIMEOUT_MS, SYSTEM_CONNECT_RETRY_MS); unset or not a positive number is none. */
function testMs(name: string): number | undefined {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/** Run one command against the Host of `home`; resolves the exit code. */
export async function main(args: string[], home: string, runMcp?: RunMcp, extensions: Extension[] = []): Promise<number> {
  const out = (text: string) => {
    process.stdout.write(text)
  }
  const err = (text: string) => {
    process.stderr.write(text)
  }
  const retry = testMs('SYSTEM_CONNECT_RETRY_MS') ?? CONNECT_RETRY
  const timeout = testMs('SYSTEM_CALL_TIMEOUT_MS')
  let said = false
  const onUpgrading = () => {
    if (said) return
    said = true
    err('system: the Host is upgrading and finishing its attempts; waiting for it\n')
  }
  const keepTrying = async () => (await hostAway(home)) === 'coming'
  const open = (who: Caller, { operator, ...options }: { readOnly?: boolean; operator?: boolean; retry?: number } = {}): Promise<Client> => {
    const shared = {
      retry,
      onUpgrading,
      ...(timeout === undefined ? {} : { timeout }),
      ...options,
    }
    return operator ? connectHello(operatorSocketPath(home), { version: VERSION, caller: who, ...shared }) : openCurrent(home, who, { ...shared, keepTrying })
  }
  if (args[0] === 'bootstrap') {
    try {
      // Loaded only here: the check reaches the verifiers, and through them modules of DSH that every other command does not need.
      const { bootstrapMain } = await import('@system/bootstrap')
      return await bootstrapMain(args, out)
    } catch (error) {
      err(errorLine(error))
      return 1
    }
  }
  if (args[0] === 'mcp') {
    // The code version of this client, so a log shows which release serves a session (Item mcp-2: the front swaps it).
    err(`system mcp: client code ${VERSION}\n`)
    if (!runMcp) throw new Error('system mcp: no MCP server given to the client')
    return runMcp(args.slice(1), home, (who, onCode, operator) =>
      operator ? open(who, { operator: true, retry: 0 }) : openCurrent(home, who, { onCode, keepTrying }),
    )
  }
  let selected: Run | undefined
  const io = {
    out,
    err,
    write: (data: Uint8Array) => {
      process.stdout.write(data)
    },
    readSecret,
    confirmHuman,
  }
  buildProgram(
    hostClient({ open, err, reconnectMs: testMs('SYSTEM_WAIT_RECONNECT_MS'), retryMs: testMs('SYSTEM_WAIT_RETRY_MS'), away: () => hostAway(home) }),
    io,
    (run) => {
      selected = run
    },
    home,
    extensions,
  ).parse(args, { from: 'user' })
  if (selected === undefined) return 0
  try {
    return await selected()
  } catch (error) {
    err(errorLine(explain(error, home)))
    return error instanceof HostGone ? EXIT_HOST_UNREACHABLE : 1
  }
}
