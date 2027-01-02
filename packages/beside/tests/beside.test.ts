/** What the package keeps, tried without a row: which lines of a running process reach the log, and what is left out of them. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { test, type TestContext } from 'node:test'
import { lives } from '../../host/tests/support/wait.ts'
import { keepBeside, type Kept } from '../src/index.ts'
import { clock, LOGIN, site as makeSite, until } from './support/site.ts'

/** A site with stand-in pages, all of them disposed at the end of the test. */
function site(t: TestContext) {
  const here = makeSite(t)
  /**
   * Keeps a stand-in page that runs `script`, in which `runs()` prints its address, and `fault(text)` writes to its error
   * output and then adds its start to `starts`. It stays until it is ended.
   */
  const stand = (script: string, more: Partial<Kept> = {}) => {
    const begin = `
      const [record, path] = process.argv.slice(1)
      const runs = () => process.stdout.write('ui: http://127.0.0.1:1/\\n')
      const fault = (text) => process.stderr.write(text, () =>
        require('node:fs').appendFileSync(record, JSON.stringify({ pid: process.pid, args: [path] }) + '\\n'))
      setInterval(() => {}, 60_000)
    `
    const start = (path: string) => spawn(process.execPath, ['-e', begin + script, here.record, path], { stdio: ['ignore', 'pipe', 'pipe'] })
    const dispose = keepBeside({ row: 'ui', what: 'page', start, ...more })
    here.disposals.push(dispose)
    return dispose
  }
  return { ...here, stand }
}

test('a line of the running page that begins with the name of the row is in the log when the page writes it, and no other line is', {
  timeout: 300_000,
}, async (t) => {
  const { stand, starts, pages, said, count } = site(t)
  const dispose = stand(`
    runs()
    fault('a line of a library\\nuid: 7\\n at ui: here\\nui: TypeError in /view.json\\n')
  `)
  await until('the line is in the log', () => said().includes('ui: TypeError in /view.json\n'))
  assert.equal(lives(pages()[0]!.pid), true)
  assert.equal(said().trimEnd().split('\n').length, 2, said())
  await dispose()
  assert.equal(said().trimEnd().split('\n').length, 2, said())

  // A line from before the address waits for it, and one that keeps coming does not take the place of another.
  stand(`fault('ui: RangeError in /\\n'.repeat(30) + 'ui: URIError in /\\n'); setTimeout(runs, 500)`)
  await until('the early lines are in the log', () => said().includes('ui: URIError in /\n'))
  assert.match(said(), /process \d+\nui: RangeError in \/\nui: URIError in \/\n$/)

  // One that ends without its address is told by its end alone.
  stand(`fault('ui: the port is taken\\n'); process.exitCode = 1; setTimeout(() => process.exit(), 500)`)
  await until('the end is said', () => count(/^ui: the page does not run.*: status 1 ui: the port is taken$/) === 1)
  assert.equal(count(/^ui: the port is taken$/), 0, said())
  assert.equal(starts().length, 3)
})

test('a line of the running page is logged without the login, an email or the path, also one that comes in pieces or is cut', {
  timeout: 300_000,
}, async (t) => {
  const { stand, serve, said, count } = site(t)
  // The first piece ends within the login.
  stand(
    `
    runs()
    process.stderr.write('ui: Error for a@exa')
    setTimeout(() => fault('mple.com of b@example.com at /' + path + '/view.json, ' + path.slice(9) + '\\n'), 500)
  `,
    { login: LOGIN, serve: serve('stay') },
  )
  await until('the line is in the log', () => count(/^ui: Error for <login> of <email> at \/<path>\/view\.json, <path>$/) === 1)

  // A login that is no email. The first 2000 characters, which are read, end within it.
  stand(`runs(); fault('ui: ' + (path + ' ').repeat(60) + 'invent operator-name ' + 'x'.repeat(100_000) + '\\n')`, {
    login: 'operator-name',
    serve: serve('stay'),
  })
  await until('the long line is in the log', () => said().includes(`ui: ${'<path> '.repeat(60)}invent …\n`))
  // Without `serve` there is no path, and 500 characters are said.
  stand(`runs(); fault('ui: ' + 'long '.repeat(200) + '\\n')`, { login: LOGIN })
  await until('the line is cut', () => said().includes(`ui: ${'long '.repeat(100)} …\n`))
  assert.doesNotMatch(said(), /example\.com|operator/)
})

test('a line that keeps coming is logged once in five minutes, also across starts of the page, and at most 20 lines are', { timeout: 300_000 }, async (t) => {
  const { pause } = clock(t)
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  const { stand, starts, pages, count } = site(t)
  const FAULT = /^ui: TypeError in \/$/
  /** Ends the start `n` of a page once it wrote everything; its end is said after all of it was read. */
  const end = async (n: number, runs: number) => {
    await until('the page runs', () => pages()[n])
    await until('the page wrote it', () => starts()[n])
    const before = count(/^ui: the page does not run/)
    process.kill(pages()[n]!.pid, 'SIGKILL')
    await until('its end is said', () => count(/^ui: the page does not run/) === before + 1)
    assert.equal(count(FAULT), runs)
  }
  const dispose = stand(`runs(); fault('ui: TypeError in /\\n'.repeat(1000))`)
  await end(0, 1)
  now += 5 * 60_000 - 1
  await pause()
  await end(1, 1)
  now += 1
  await pause()
  await end(2, 2)
  await dispose()

  // The first of them again is none more.
  for (const [n, lines, more] of [
    [3, 20, 0],
    [4, 1000, 1],
  ] as const) {
    const before = count(/^ui: fault \d+$/)
    const dispose = stand(`runs(); fault(Array.from({ length: ${lines} }, (_, n) => 'ui: fault ' + n + '\\n').join('') + 'ui: fault 0\\n')`)
    await end(n, 2)
    assert.equal(count(/^ui: fault \d+$/) - before, 20)
    assert.equal(count(/^ui: the page says more, which is not logged for up to 5 minutes$/), more)
    await dispose()
  }
})
