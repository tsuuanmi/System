/** For the tests that start processes: a Host in a temporary home, a wait for a condition, and whether a process lives. */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

export const launcher = resolve(import.meta.dirname, '..', '..', 'bin', 'host.ts')

/** Waits until `holds` gives a value; `what` says what did not happen in that time. The limit is the backstop against a hang. */
export async function until<T>(holds: () => T | Promise<T>, what: string | (() => unknown), limit = 120_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + limit; ; await sleep(50)) {
    const value = await holds()
    if (value) return value
    if (Date.now() > end) assert.fail(`not within ${limit} ms: ${typeof what === 'string' ? what : await what()}`)
  }
}

/** Whether a process runs. One that ended and was not yet waited for is gone too. */
export const lives = (pid: number) => {
  try {
    return process.platform === 'linux' ? !/^\d+ \(.*\) [ZX]/s.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) : process.kill(pid, 0)
  } catch {
    return false
  }
}

/** The homes go after all tests: a test's clean-ups run in the order they were asked for, and its Host can end after one that removes. */
const homes: string[] = []
after(() => homes.forEach((home) => rmSync(home, { recursive: true, force: true })))
export function temporaryHome(prefix: string): string {
  const home = mkdtempSync(join(tmpdir(), prefix))
  homes.push(home)
  return home
}

export interface Serving {
  child: ChildProcess
  /** All that it has written so far. */
  output: { stdout: string; stderr: string }
  exited: Promise<number | null>
}

/**
 * Runs the launcher with `args` and waits until it listens, which its first line says. The test ends the process: `started`
 * is given it before the wait, so that one that does not start is ended too.
 */
export async function serveHost(
  env: NodeJS.ProcessEnv,
  started: (host: Serving) => void,
  { args = ['serve'], node = [] as string[], detached = false } = {},
): Promise<Serving> {
  const child = spawn(process.execPath, [...node, launcher, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], detached })
  const output = { stdout: '', stderr: '' }
  child.stdout.setEncoding('utf8').on('data', (text) => (output.stdout += text))
  child.stderr.setEncoding('utf8').on('data', (text) => (output.stderr += text))
  const host = { child, output, exited: new Promise<number | null>((done) => child.once('exit', done)) }
  started(host)
  const listens = () => {
    if (output.stdout.includes('\n')) return true
    const ended = child.exitCode ?? child.signalCode
    if (ended !== null) throw new Error(`the Host exited with ${ended}: ${output.stderr}`)
    return false
  }
  await until(listens, () => `the Host did not start: ${output.stderr}`)
  return host
}
