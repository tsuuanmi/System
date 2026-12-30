/** For the tests that start a Host in a temporary home. */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after } from 'node:test'
import { until } from './wait.ts'

export const launcher = resolve(import.meta.dirname, '..', '..', 'bin', 'host.ts')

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
