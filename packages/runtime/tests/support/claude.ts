/** For the tests of the Claude Code Worker: runs answered in the test's own process. */
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import type { TestContext } from 'node:test'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
// @ts-expect-error The stand-in is no TypeScript: it is a part of the program `fake-claude.mjs`.
import { claude } from '../fixtures/claude-answers.mjs'
import type { Worker } from '@system/work'
import { claudeCodeWorkers, type ClaudeCodeConfig } from '../../src/claude-code.ts'
import { fakeClaude, scratch } from './index.ts'

type Spec = Parameters<SubprocessRuntime['spawn']>[0]

/** A stand-in login for a test that is about something else: an Account with a directory of its own, and the service that holds its token. */
export const standInAccount = (t: TestContext) => ({ ref: 'claude-code/1', tokenRef: 'TOKEN', configDir: scratch(t) })
export const standInCredentials = { resolve: async () => ({ value: 'made-up-token' }) }
/** The Worker of a row that runs the stand-in CLI on that Account, or what `config` says instead. */
export const workerOn = (t: TestContext, subprocess: SubprocessRuntime, config: ClaudeCodeConfig): Worker =>
  claudeCodeWorkers({ command: fakeClaude, accounts: [standInAccount(t)], ...config }, { subprocess, credentials: standInCredentials })[0]!

/** Shorter than the limit of a test: while a command of an answered run holds this thread, neither that limit nor an abort can come. */
const COMMAND_MS = 120_000

/** The plan of a run that has none in its prompt. */
const planFile = (directory?: string) => {
  try {
    return readFileSync(`${directory}/fake-plan.json`, 'utf8')
  } catch {
    return ''
  }
}

/**
 * The service, but that a start of `fake-claude.mjs` is a call in this process. The call gets the arguments, the directory and the
 * prompt of the start, and as its environment exactly what the start names. Any other program is started, and so is a run that waits,
 * hangs or stays, unless `stops` says that the abort alone is to end it. A test of the start itself (its namespace and mounts, its
 * environment, its pipes, its end and what it leaves) takes the real service.
 */
export function answering(subprocess: SubprocessRuntime, { stops = false } = {}): SubprocessRuntime {
  const spawn = (spec: Spec): ReturnType<SubprocessRuntime['spawn']> => {
    const at = spec.argv.indexOf(fakeClaude)
    const { stdin } = spec.stdio
    if (at < 0 || typeof stdin !== 'object' || spec.signal?.aborted) return subprocess.spawn(spec)
    if (!stops && /"mode":"hang"|"until":|"stays":/.test(stdin.data.includes('FAKE ') ? stdin.data : planFile(spec.env?.CLAUDE_CONFIG_DIR)))
      return subprocess.spawn(spec)
    const printed = { stdout: '', stderr: '' }
    const print = (name: keyof typeof printed) => (text: string) => void (printed[name] += text)
    const read = (name: keyof typeof printed) => ({
      readFrom: (from: number) => ({ text: printed[name].slice(from), nextOffset: printed[name].length, lossy: false }),
    })
    const done = claude({
      argv: spec.argv.slice(at + 1),
      env: Object.fromEntries(Object.entries(spec.env ?? {}).filter(([, value]) => value !== undefined)),
      cwd: spec.cwd,
      input: async () => stdin.data,
      out: print('stdout'),
      err: print('stderr'),
      commandMs: COMMAND_MS,
      ...(stops ? { stopped: once(spec.signal!, 'abort') } : {}),
    }).then(
      (status: number | undefined) => ({ exitCode: status ?? 0, signal: null }),
      (error: Error) => (print('stderr')(`${error.stack}\n`), { exitCode: 1, signal: null }),
    )
    return {
      stdin: undefined,
      stdout: undefined,
      stderr: undefined,
      control: undefined,
      collected: { stdout: read('stdout'), stderr: read('stderr') },
      done,
      terminate() {},
      waitForExit: async () => true,
    }
  }
  return { spawn } as unknown as SubprocessRuntime
}
