/**
 * Driving the real `system` entry from smoke tests: one throwaway DSH home per
 * test file, a runner bound to it, and the Host (`system host`) that every
 * Work command talks to.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VERSION, connect } from '../../host-protocol/src/index.ts'
import { withoutCpuLimit } from './fakes.ts'

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
/**
 * The `system` entry of a tree laid out like this checkout (this checkout, or a copy of it that may not exist yet): the `bin` field of this
 * checkout's packages/cli/package.json, under `root`. Smoke tests run it as `node <entry>`.
 */
export const entryOf = (root: string): string => {
  const bin = (JSON.parse(readFileSync(join(repo, 'packages', 'cli', 'package.json'), 'utf8')) as { bin: string | { system: string } }).bin
  return join(root, 'packages', 'cli', typeof bin === 'string' ? bin : bin.system)
}
export const fakeAgent = join(repo, 'packages', 'runtime-cli', 'tests', 'fake-agent.mjs')

/**
 * Copy a release tree into `dest` using hardlinks (`cp -al`) so `node_modules`
 * (754 packages) is not byte-copied while every path and pnpm relative link
 * stays isolated inside `dest`. Callers that edit a file unlink it before writing.
 * A hardlink cannot cross devices, and in the Sandbox `/tmp` is a tmpfs: there
 * `cp -al` fails once per file (19 MB of stderr, so `ENOBUFS`), so it copies bytes.
 */
export function copyRelease(
  dest: string,
  from = repo,
  names = ['packages', 'node_modules', 'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'patches'],
): void {
  mkdirSync(dest, { recursive: true })
  const link = statSync(dest).dev === statSync(from).dev
  execFileSync('cp', [link ? '-al' : '-a', ...names.map((name) => join(from, name)), dest], { timeout: 60_000, stdio: ['ignore', 'ignore', 'pipe'] })
}

export interface Ran {
  status: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

/** A `system host` child process serving one home. */
export interface RunningHost {
  child: ChildProcess
  stderr(): string
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>
  /** SIGTERM, then SIGKILL if it has not exited after ten seconds. */
  stop(): Promise<void>
}

/** A `system` command running beside the test. */
export interface Running {
  child: ChildProcess
  stdout(): string
  stderr(): string
  done: Promise<Ran>
}

export interface SystemCli {
  home: string
  env: NodeJS.ProcessEnv
  /** `$DSH_HOME/system/host.sock`. */
  socket: string
  /** Run `system <args>`; `input` is piped to stdin, or with `terminal` typed at a pseudo-terminal (script(1)), the only way to be a human (ADR-0011). */
  run(args: string[], options?: { input?: string; env?: Record<string, string>; cwd?: string; timeoutMs?: number; terminal?: boolean }): Ran
  /** Run `system <args>` without waiting for it; with `terminal` on a pseudo-terminal, as a human (stdin stays open). */
  runAsync(args: string[], options?: { env?: Record<string, string>; terminal?: boolean }): Running
  /**
   * Start the Host of this home, with `env` added, and wait for its socket.
   * A Host this started before is stopped first: one Host per home.
   */
  start(options?: { env?: Record<string, string>; args?: string[] }): Promise<RunningHost>
  /** The process ID of the Host that answers on the socket: what a test kills to crash it. */
  pid(): Promise<number>
  /** Stop every Host this started. Call it from `after`. */
  stop(): Promise<void>
}

/**
 * A throwaway DSH home (or `home`, such as the operator's own) and a runner for it.
 * A socket path is limited to about 100 bytes, and tmpdir() may be longer.
 */
export function systemCli(
  prefix: string,
  base: Record<string, string> = { SYSTEM_OPERATOR_ID: 'tester', SYSTEM_CALLER: 'human' },
  home = mkdtempSync(join(existsSync('/tmp') ? '/tmp' : tmpdir(), `${prefix}-`)),
  entry = entryOf(repo),
): SystemCli {
  const env = { ...process.env, DSH_HOME: home, ...base }
  const socket = join(home, 'system', 'host.sock')
  const hosts: RunningHost[] = []

  async function stop(): Promise<void> {
    await Promise.all(hosts.splice(0).map((host) => host.stop()))
  }

  const launch = (args: string[], terminal?: boolean): readonly [string, string[]] =>
    terminal
      ? ['script', ['-qec', [process.execPath, entry, ...args].map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(' '), '/dev/null']]
      : [process.execPath, [entry, ...args]]

  return {
    home,
    env,
    socket,
    run(args, options = {}) {
      const [file, argv] = launch(args, options.terminal)
      const ran = spawnSync(file, argv, {
        env: { ...env, ...options.env },
        input: options.input,
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        encoding: 'utf8',
        timeout: options.timeoutMs ?? 600_000,
      })
      return { status: ran.status, signal: ran.signal, stdout: ran.stdout, stderr: ran.stderr }
    },
    runAsync(args, options = {}) {
      const [file, argv] = launch(args, options.terminal)
      const child = spawn(file, argv, { env: { ...env, ...options.env }, stdio: [options.terminal ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      child.stdout!.on('data', (d) => {
        stdout += d
      })
      child.stderr!.on('data', (d) => {
        stderr += d
      })
      const done = new Promise<Ran>((resolve) => child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr })))
      return { child, stdout: () => stdout, stderr: () => stderr, done }
    },
    async start(options = {}) {
      await stop()
      // psi-2: whatever patch the test wrote, its Host is not held by the machine's CPU pressure.
      const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
      if (existsSync(dirname(patch))) {
        const text = existsSync(patch) ? readFileSync(patch, 'utf8') : ''
        const next = withoutCpuLimit(text)
        if (next !== text) writeFileSync(patch, next)
      }
      const child = spawn(process.execPath, [entry, ...(options.args ?? []), 'host'], { env: { ...env, ...options.env }, stdio: ['ignore', 'ignore', 'pipe'] })
      let stderr = ''
      child.stderr!.on('data', (d) => {
        stderr += d
      })
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on('exit', (code, signal) => resolve({ code, signal })),
      )
      const host: RunningHost = {
        child,
        stderr: () => stderr,
        exited,
        stop: () => {
          if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
          const force = setTimeout(() => child.kill('SIGKILL'), 10_000)
          child.kill('SIGTERM')
          return exited.then(() => clearTimeout(force))
        },
      }
      hosts.push(host)
      // The Host says when it listens; waiting for that line, not for a number of tries, holds at any load.
      await new Promise<void>((resolve, reject) => {
        const heard = () => {
          if (!/listening on /.test(stderr)) return
          child.stderr!.off('data', heard)
          resolve()
        }
        child.stderr!.on('data', heard)
        heard()
        void exited.then(() => reject(new Error(`the Host exited before answering: ${stderr}`)))
      })
      return host
    },
    async pid() {
      const client = await connect(socket)
      try {
        await client.call('host.hello', { version: VERSION, caller: { type: 'human', operatorId: 'tester' } })
        return ((await client.call('host.status')) as { pid: number }).pid
      } finally {
        client.close()
      }
    },
    stop,
  }
}
