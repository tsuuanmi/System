/**
 * Process and host stand-ins shared by tests: a `Spawner` with the DSH
 * subprocess contract (a process group, SIGTERM on abort, SIGKILL after the
 * grace).
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { Duplex } from 'node:stream'
import { recordingPid, type Spawner } from '@system/attempt'

/** How long a test's process may still be read after it exits: far over the default, so a loaded machine never closes the pipes before the output is read. */
const DRAIN_TEST_MS = 60_000

export const processSpawner: Spawner = {
  spawn(spec) {
    const argv = recordingPid(spec)
    const env = Object.fromEntries(Object.entries(spec.env).filter(([, value]) => value !== undefined)) as NodeJS.ProcessEnv
    const child = spawn(argv[0]!, argv.slice(1), { cwd: spec.cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    // A process that cannot start (a missing command or working directory) ends the attempt with its reason, as a failed exit; it never goes unheard.
    const failed = new Promise<{ exitCode: number | null; signal: string | null }>((resolve) =>
      child.on('error', (error) => {
        stderr += `${error.message}${spec.cwd && !existsSync(spec.cwd) ? ` (the working directory ${spec.cwd} does not exist)` : ''}\n`
        resolve({ exitCode: 127, signal: null })
      }),
    )
    child.stdout.on('data', (d) => {
      stdout += d
    })
    child.stderr.on('data', (d) => {
      stderr += d
    })
    const group = (signal: NodeJS.Signals) => {
      try {
        process.kill(-child.pid!, signal)
      } catch {
        /* already gone */
      }
    }
    spec.signal.addEventListener(
      'abort',
      () => {
        group('SIGTERM')
        setTimeout(() => group('SIGKILL'), spec.graceMs).unref()
      },
      { once: true },
    )
    return {
      // The agent's exit ends the attempt: its output is drained for a bounded time, then the pipes are closed and what it left in its group is killed.
      done: Promise.race([
        failed,
        new Promise<{ exitCode: number | null; signal: string | null }>((resolve) =>
          child.on('exit', (exitCode, signal) => {
            const close = () => {
              child.stdout.destroy()
              child.stderr.destroy()
              group('SIGKILL')
              resolve({ exitCode, signal })
            }
            const drain = setTimeout(close, spec.drainMs ?? DRAIN_TEST_MS)
            child.on('close', () => {
              clearTimeout(drain)
              group('SIGKILL')
              resolve({ exitCode, signal })
            })
          }),
        ),
      ]),
      stdout: () => stdout,
      stderr: () => stderr,
    }
  },
}

/**
 * A stand-in for the DSH subprocess service (`ctx.subprocess`) over `node:child_process`: pipe and collect stdio, `terminate`
 * (SIGTERM to the group, SIGKILL after `graceMs`) and `waitForExit`. `spawned` lists every call (`state.refuse` makes `spawn` throw); `terminated` counts `terminate()`s.
 */
export function nodeSubprocess() {
  const spawned: { argv: readonly string[]; cwd: string; stdio: Record<string, unknown> }[] = []
  let terminated = 0
  const state = { refuse: false }
  const runtime = {
    resolveExecutable: async (command: string) => command,
    spawn(spec: {
      argv: readonly string[]
      cwd: string
      env?: NodeJS.ProcessEnv
      graceMs: number
      signal?: AbortSignal
      stdio: { stdin: string; stdout: unknown; stderr: unknown; control?: string }
    }) {
      if (state.refuse) throw new Error('this stand-in refuses to spawn')
      spawned.push({ argv: spec.argv, cwd: spec.cwd, stdio: spec.stdio })
      const piped = (mode: unknown) => mode === 'pipe'
      const child = spawn(spec.argv[0]!, spec.argv.slice(1), {
        cwd: spec.cwd,
        env: spec.env,
        detached: true,
        stdio: [
          spec.stdio.stdin === 'pipe' ? 'pipe' : 'ignore',
          'pipe',
          'pipe',
          ...(spec.stdio.control === 'pipe' ? (['ignore', 'ignore', 'ignore', 'ignore', 'pipe'] as const) : []),
        ],
      })
      const texts = { stdout: '', stderr: '' }
      for (const name of ['stdout', 'stderr'] as const) {
        if (!piped(spec.stdio[name]))
          child[name]!.on('data', (chunk: Buffer) => {
            texts[name] += chunk.toString()
          })
      }
      const group = (signal: NodeJS.Signals) => {
        try {
          process.kill(-child.pid!, signal)
        } catch {
          /* already gone */
        }
      }
      const done = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
        child.once('error', reject)
        child.once('close', (exitCode, signal) => resolve({ exitCode, signal }))
      })
      done.catch(() => undefined)
      const terminate = () => {
        terminated++
        group('SIGTERM')
        setTimeout(() => group('SIGKILL'), spec.graceMs).unref()
      }
      return {
        stdin: spec.stdio.stdin === 'pipe' ? child.stdin! : undefined,
        stdout: piped(spec.stdio.stdout) ? child.stdout! : undefined,
        stderr: piped(spec.stdio.stderr) ? child.stderr! : undefined,
        control: spec.stdio.control === 'pipe' ? ((child.stdio as unknown[])[7] as Duplex) : undefined,
        collected: {
          stdout: { readFrom: () => ({ text: texts.stdout, nextOffset: texts.stdout.length, lossy: false }) },
          stderr: { readFrom: () => ({ text: texts.stderr, nextOffset: texts.stderr.length, lossy: false }) },
        },
        done,
        terminate,
        waitForExit: async () => {
          await done.catch(() => undefined)
          return true
        },
      }
    },
  }
  return Object.defineProperty(Object.assign(runtime, { spawned, state }), 'terminated', { get: () => terminated }) as typeof runtime & {
    spawned: typeof spawned
    state: typeof state
    readonly terminated: number
  }
}

/** `nodeSubprocess()` for code that takes a `SubprocessRuntime` (this directory cannot name the type: it has no dependency on the package). */
export const realSubprocess = (): never => nodeSubprocess() as never
