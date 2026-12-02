/**
 * The private display of the `web` Runtime (PROP-0005): System never
 * runs the browser headless. It runs a real, headed Chrome on an invisible
 * display, a private Xvfb that this process owns and stops. Other local users
 * cannot draw on it or read it: it takes only an X authority cookie that sits
 * in a directory of mode 0700, and it listens on no TCP port.
 */
import type { SubprocessHandle, SubprocessRuntime, SubprocessStdio } from '@deepseek-ai/dsh-subprocess'
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { CLOCKS } from '@system/work/contract'
import { refuseBrowser } from './no-browser.ts'

export const XVFB_MISSING = 'Xvfb is not installed (apt install xvfb): System runs the browser headed on a private display, never headless'

/** The first of `names` found executable on `PATH` (the names in order, as System 1's login plugin looks for a VNC server), or undefined. */
export function findOnPath(names: readonly string[]): string | undefined {
  for (const name of names) {
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
      if (!dir) continue
      const file = join(dir, name)
      try {
        accessSync(file, constants.X_OK)
        return file
      } catch {
        // Next directory.
      }
    }
  }
  return undefined
}

/** `Xvfb` on `PATH`, or undefined. */
export const findXvfb = (): string | undefined => findOnPath(['Xvfb'])

export const VNC_MISSING = 'remote login needs a VNC server on PATH: x11vnc (apt install x11vnc) or x0vncserver (apt install tigervnc-scraping-server)'

/** The VNC server of the remote login on `PATH`: `x0vncserver` (TigerVNC) or `x11vnc`, or undefined. */
export const findVnc = (): string | undefined => findOnPath(['x0vncserver', 'x11vnc'])

/** A process of the DSH subprocess service, with the pid its own shell recorded (the handle carries none). */
export interface Proc {
  /** Undefined until the shell has written it. */
  pid(): number | undefined
  /** Whether it has not exited yet. */
  running(): boolean
  /** Resolves when it has exited. */
  exited: Promise<void>
  handle: SubprocessHandle
  /** End its range: SIGTERM, then SIGKILL after `graceMs`; returns once the range is empty. */
  stop(): Promise<void>
}

/**
 * How long a program may take: to come up (`startMs`, Xvfb owning its display number; the wait ends at once when it exits), and
 * to leave after SIGTERM (`graceMs`) before it is killed. Generous, because they are backstops: a loaded Host is not a failure.
 */
export interface DisplayClocks {
  startMs?: number
  graceMs?: number
}

const QUIET: SubprocessStdio = { stdin: 'ignore', stdout: { maxBytes: 1024 }, stderr: { maxBytes: 1024 } }

/** Spawn `argv` through `subprocess`; a shell writes its pid to `pidFile` and `exec`s it, so the pid is the program's. */
export function startProc(
  subprocess: SubprocessRuntime,
  argv: readonly string[],
  options: { cwd: string; pidFile: string; env?: NodeJS.ProcessEnv; stdio?: SubprocessStdio; graceMs?: number; inetd?: boolean },
): Proc {
  const graceMs = options.graceMs ?? CLOCKS.displayGraceMs
  const handle = subprocess.spawn({
    // `inetd`: the program's stdin and stdout are the one socket of the control channel (fd 7), as `inetd` gives them; a pair of pipes is not a socket.
    argv: [
      '/bin/sh',
      '-c',
      `echo "$$" > "$1.tmp" && mv "$1.tmp" "$1" && shift && exec "$@"${options.inetd ? ' <&7 >&7 7>&-' : ''}`,
      'sh',
      options.pidFile,
      ...argv,
    ],
    cwd: options.cwd,
    env: options.env,
    graceMs,
    stdio: options.stdio ?? QUIET,
  })
  let over = false
  const exited = handle.done
    .then(
      () => undefined,
      () => undefined,
    )
    .then(() => {
      over = true
    })
  let pid: number | undefined
  return {
    handle,
    exited,
    pid() {
      if (pid === undefined) {
        try {
          pid = Number(readFileSync(options.pidFile, 'utf8')) || undefined
        } catch {
          /* not written yet */
        }
      }
      return pid
    },
    running: () => !over,
    async stop() {
      if (over) return
      handle.terminate()
      await handle.waitForExit(AbortSignal.timeout(graceMs * 2)).catch(() => false)
    },
  }
}

export interface Display {
  /** For example `:101`. */
  display: string
  pid: number
  /** `DISPLAY` and `XAUTHORITY`, to add to a browser's environment. */
  env: Record<string, string>
  /** Stop Xvfb and remove its authority file; returns once it has exited. */
  stop(): Promise<void>
}

const be16 = (n: number) => Buffer.from([n >> 8, n & 0xff])
const field = (data: Buffer) => Buffer.concat([be16(data.length), data])

/** An `.Xauthority` file with one MIT-MAGIC-COOKIE-1 entry for the display, for this host and as a wildcard. */
function xauthority(number: string, cookie: Buffer): Buffer {
  const entry = (family: number, address: string) =>
    Buffer.concat([be16(family), field(Buffer.from(address)), field(Buffer.from(number)), field(Buffer.from('MIT-MAGIC-COOKIE-1')), field(cookie)])
  return Buffer.concat([entry(256, hostname()), entry(0xffff, '')])
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
// The X11 paths stay literal: `/tmp/.X11-unix` and `/tmp/.X<n>-lock` are the X ABI's own places, not a choice of this package (`TMPDIR` does not move them).
const socketOf = (number: number) => `/tmp/.X11-unix/X${number}`
/** Whether `pid` is the Xvfb that owns display `number`: the socket can be another Xvfb's while this one is still losing the race, its lock file names the owner. */
const owns = (number: number, pid: number) => {
  try {
    return Number(readFileSync(`/tmp/.X${number}-lock`, 'utf8')) === pid && existsSync(socketOf(number))
  } catch {
    return false
  }
}

/** An Xvfb that is killed (its SIGTERM grace ran out on a loaded Host) leaves its socket and lock behind: remove them, only when the lock still names `pid`, never another Xvfb's that took the number since. */
function sweep(number: number, pid: number): void {
  try {
    if (Number(readFileSync(`/tmp/.X${number}-lock`, 'utf8')) !== pid) return
  } catch {
    return
  }
  rmSync(socketOf(number), { force: true })
  rmSync(`/tmp/.X${number}-lock`, { force: true })
}

/** Start an Xvfb on the first free display number from a random start; one that loses a race for a number exits, and the next number is tried. */
export async function startXvfb(subprocess: SubprocessRuntime, clocks: DisplayClocks = {}): Promise<Display> {
  refuseBrowser()
  const xvfb = findXvfb()
  if (!xvfb) throw new Error(XVFB_MISSING)
  const dir = mkdtempSync(join(tmpdir(), 'system-xvfb-'))
  const auth = join(dir, 'Xauthority')
  const cookie = randomBytes(16)
  const first = 100 + Math.floor(Math.random() * 800)
  try {
    for (let i = 0; i < 40; i++) {
      const number = first + i
      if (existsSync(socketOf(number)) || existsSync(`/tmp/.X${number}-lock`)) continue
      writeFileSync(auth, xauthority(String(number), cookie), { mode: 0o600 })
      const child = startProc(subprocess, [xvfb, `:${number}`, '-auth', auth, '-nolisten', 'tcp', '-screen', '0', '1440x1000x24'], {
        cwd: dir,
        pidFile: join(dir, `xvfb-${number}.pid`),
        ...(clocks.graceMs === undefined ? {} : { graceMs: clocks.graceMs }),
      })
      const ours = () => {
        const pid = child.pid()
        return pid !== undefined && owns(number, pid)
      }
      for (let waited = 0; child.running() && !ours() && waited < (clocks.startMs ?? CLOCKS.displayStartMs); waited += 25) await sleep(25)
      if (child.running() && ours()) {
        return {
          display: `:${number}`,
          pid: child.pid()!,
          env: { DISPLAY: `:${number}`, XAUTHORITY: auth },
          async stop() {
            await child.stop()
            sweep(number, child.pid()!)
            rmSync(dir, { recursive: true, force: true })
          },
        }
      }
      await child.stop()
    }
    throw new Error('no free display number for Xvfb')
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

/** What a browser runs on: the operator's own `DISPLAY` when one is set, else a private Xvfb. */
export async function acquireDisplay(subprocess: SubprocessRuntime, clocks: DisplayClocks = {}): Promise<Display> {
  const own = process.env.DISPLAY
  if (own) return { display: own, pid: 0, env: { DISPLAY: own }, stop: async () => {} }
  return startXvfb(subprocess, clocks)
}
