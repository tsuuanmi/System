/** What the tests of a row that runs a process beside the Host share: a clock, a wait, and a home with what the row says. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { lives } from '../../../host/tests/support/wait.ts'

const STAND_IN = join(import.meta.dirname, 'tailscale.ts')
export const LOGIN = 'a@example.com'
// Kept from before a test puts its own timers in place.
const timer = setTimeout
export const sleep = (ms: number) => new Promise((done) => timer(done, ms))

/** What the row of the test that runs has said, for the error of a wait. */
let heard = () => ''

/** The limit ends only a test that hangs: on a machine under load each start of a process can take seconds. */
export async function until<T>(what: string, ready: () => T, ms = 60_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const value = ready()
    if (value) return value
  }
  throw new Error(`not in ${ms} ms: ${what}; the row said: ${heard()}`)
}

/**
 * Mocked timers. A tick passes by a timer that is not set yet, and how soon the row sets one depends on the load of the
 * machine, so `pause` waits until it has set a 10 s pause since the last tick, and only then ticks.
 */
export function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const set = t.mock.method(globalThis, 'setTimeout')
  const pauses = () => set.mock.calls.filter((call) => call.arguments[1] === 10_000).length
  let ticked = 0
  return {
    tick: (ms: number) => t.mock.timers.tick(ms),
    async pause() {
      await until('the pause is set', () => pauses() > ticked)
      ticked = pauses()
      t.mock.timers.tick(10_000)
    },
  }
}

interface Start {
  pid: number
  args: string[]
  env: string[]
  listens: boolean
}

/** A home of its own, what the row says, and `disposals`, each called at the end of the test. */
export function site(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'system-beside-'))
  const before = process.env.SYSTEM_HOME
  process.env.SYSTEM_HOME = home
  let said = ''
  const write = t.mock.method(process.stderr, 'write', (text: string) => ((said += text), true))
  heard = () => said
  const disposals: (() => Promise<void>)[] = []
  const record = join(home, 'starts')
  const starts = (): Start[] =>
    existsSync(record)
      ? readFileSync(record, 'utf8')
          .split('\n')
          .slice(0, -1)
          .map((line) => JSON.parse(line) as Start)
      : []
  const pages = () =>
    [...said.matchAll(/^ui: the page runs at http:\/\/127\.0\.0\.1:(\d+)\/, process (\d+)$/gm)].map(([, port, pid]) => ({
      port: Number(port),
      pid: Number(pid),
    }))
  t.after(async () => {
    await Promise.all(disposals.map((dispose) => dispose()))
    // A row that is disposed does not wait for its command, which until its end can still be said to serve: to the next test.
    await until('each process has ended', () => !process.getActiveResourcesInfo().includes('ProcessWrap'), 10_000).catch(() => {})
    write.mock.restore()
    // A test that failed leaves no stand-in behind.
    for (const { pid } of starts()) if (lives(pid)) process.kill(pid, 'SIGKILL')
    if (before === undefined) delete process.env.SYSTEM_HOME
    else process.env.SYSTEM_HOME = before
    rmSync(home, { recursive: true, force: true })
  })
  const serve = (mode: string) => ({ https: 8443, command: [process.execPath, STAND_IN, record, mode] })
  const count = (line: RegExp) => said.match(new RegExp(line, 'gm'))?.length ?? 0
  return { home, disposals, record, serve, starts, pages, said: () => said, count }
}
