/**
 * `system update` and `system update --finish-pending`: the wiring of bin/update.mjs (the logic) to this machine's files,
 * processes and clock. `bin.ts` of `@system/cli` parses the arguments, finds the code root and calls these.
 */
import { spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isAlive } from '../bin/records.mjs'
import { unitPath } from '../bin/service.mjs'
import { finishPending, update } from '../bin/update.mjs'
import { UPGRADING } from '@system/host-protocol'
import type { InstallContext } from './init.ts'

/** The deps of `update` and of `finishPending` that read and write the install's files. */
const files = {
  write: (path: string, text: string, mode?: number): void => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    if (mode !== undefined) chmodSync(path, mode)
  },
  read: (path: string): string | undefined => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return undefined
    }
  },
  remove: (path: string): void => {
    rmSync(path, { force: true })
  },
  exists: existsSync,
  switchLink: (link: string, target: string): void => {
    rmSync(`${link}.new`, { force: true })
    symlinkSync(target, `${link}.new`)
    renameSync(`${link}.new`, link)
  },
}

const installBase = (): string => process.env.SYSTEM_INSTALL || join(homedir(), '.system')

/** Run a command with its output shown and kept; resolves its status and output. */
function capture(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd?: string,
  stdin: 'inherit' | 'ignore' = 'inherit',
): Promise<{ status: number; stdout: string }> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, stdio: [stdin, 'pipe', 'inherit'], env })
    let stdout = ''
    child.stdout.on('data', (data) => {
      stdout += data
      process.stdout.write(data)
    })
    child.on('error', (error) => done({ status: 127, stdout: `${error.message}\n` }))
    child.on('exit', (code) => done({ status: code ?? 1, stdout }))
  })
}

/**
 * The Host's client side of another release, loaded by path on purpose: this reads the *other* release's code, not this one's.
 * The socket paths are in `lib/socket.js` since the Host reshape (2026-12-03); a release laid before it has them in `lib/process.js`.
 * N-1: the `process.js` fallback and the `packages/host` directory (the Host client's name before it became `host-protocol`) serve the releases the previous release laid; remove both in the release after this one.
 */
export async function loadHostApi(
  release: string,
): Promise<{ VERSION: string; connectHello: typeof import('@system/host-protocol').connectHello; socketPath: (home: string) => string }> {
  const dir = existsSync(join(release, 'packages', 'host-protocol')) ? 'host-protocol' : 'host'
  const lib = (file: string) => pathToFileURL(join(release, 'packages', dir, 'lib', file)).href
  const { VERSION, connectHello } = (await import(lib('index.js'))) as typeof import('@system/host-protocol')
  const socket = existsSync(join(release, 'packages', dir, 'lib', 'socket.js')) ? 'socket.js' : 'process.js'
  const { socketPath } = (await import(lib(socket))) as typeof import('@system/host-protocol/socket')
  return { VERSION, connectHello, socketPath }
}

/**
 * One hello of `release`'s code to the Host at `home`: true when the Host accepts it. `other` is called only for the Host's
 * answer `UPGRADING` (a Host of other code that is draining to upgrade): that is the one refusal that restarts the wait.
 * A refusal that does not drain (`REFUSED`, `NOT_ALLOWED`) and a socket nobody answers on do not.
 */
export async function probeHost(home: string, operatorId: string, release: string, other?: () => void): Promise<boolean> {
  const { VERSION, connectHello, socketPath } = await loadHostApi(release)
  try {
    const client = await connectHello(socketPath(home), { version: VERSION, caller: { type: 'agent', operatorId } })
    client.close()
    return true
  } catch (error) {
    if (error instanceof Error && (error as { code?: unknown }).code === UPGRADING) other?.()
    return false
  }
}

/** `system update [--wait <minutes>] [--to <release>]`: see update.mjs. Resolves the exit status; throws an Error whose message `bin.ts` prints for a bad argument. */
export async function runUpdate(context: InstallContext, args: string[], origin: () => Promise<string>): Promise<number> {
  const { entry, home } = context
  const at = args.indexOf('--wait')
  const waitMs = (at >= 0 ? Number(args[at + 1]) : 75) * 60_000
  if (!(waitMs > 0)) throw new Error('--wait takes a number of minutes')
  const toAt = args.indexOf('--to')
  const to = toAt >= 0 ? args[toAt + 1] : undefined
  if (toAt >= 0 && !to) throw new Error('--to takes a release (a commit in ~/.system/releases)')
  const base = installBase()
  mkdirSync(join(base, 'releases'), { recursive: true })
  const env = { ...process.env, PATH: [dirname(process.execPath), process.env.PATH].filter(Boolean).join(':') }
  return update({
    to,
    install: base,
    // update.mjs runs the entry as a command; it is a file for Node, so it runs as `node <entry>` (no executable bit needed).
    cli: entry,
    origin: await origin(),
    unit: unitPath(homedir()),
    home: process.env.HOME,
    mkdir: (path) => {
      mkdirSync(path, { recursive: true })
    },
    run: (command, commandArgs, cwd) =>
      command === entry ? capture(process.execPath, [entry, ...commandArgs], env, cwd) : capture(command, commandArgs, env, cwd),
    ...files,
    readlink: (link) => {
      try {
        return readlinkSync(link)
      } catch {
        return undefined
      }
    },
    releases: () => readdirSync(join(base, 'releases')),
    // A hello of the new code: accepted only by a Host running it; to a Host of other code, the ask to upgrade.
    probe: (release, other) => probeHost(home, userInfo().username, release, other),
    sleep: (ms) =>
      new Promise((done) => {
        setTimeout(done, ms)
      }),
    now: Date.now,
    log: (line) => process.stderr.write(`system update: ${line}\n`),
    waitMs,
  })
}

/** `system update --finish-pending`: what a Host started on a release with a pending install check runs (Item upd-1); see update.mjs. */
export function finishPendingCheck(context: InstallContext): Promise<number> {
  return finishPending({
    install: installBase(),
    commit: basename(realpathSync(context.repo)),
    alive: isAlive,
    run: (command, args) => capture(command, args, process.env, undefined, 'ignore'),
    ...files,
    log: (line) => process.stderr.write(`system update: ${line}\n`),
  })
}
