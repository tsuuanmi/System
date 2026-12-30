/** How the dashboard runs the command of the Changelog, and how that command ends, with a stand-in for it. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { changelogs } from '../src/changelog-read.ts'
import { standIn, type How } from './support/changelog-command.ts'

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const COMMAND = join(import.meta.dirname, 'support', 'changelog-command.ts')
const REPOSITORY = 'example/system'
const LIMIT = { timeout: 300_000 }
/** What a whole answer without a release is. */
const NOTHING = JSON.stringify({ ok: true, next: { lines: [], inside: [] }, releases: [], older: 0, unread: 0 })

const lives = (pid: number) => {
  try {
    // On Linux a process that ended and was not collected still takes a signal.
    return process.platform === 'linux' ? !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) : process.kill(pid, 0)
  } catch {
    return false
  }
}
async function until<T>(what: string, ready: () => T | undefined | false, ms = 120_000): Promise<T> {
  for (const end = performance.now() + ms; performance.now() < end; await new Promise((done) => setTimeout(done, 10))) {
    const value = ready()
    if (value) return value
  }
  throw new Error(`not in ${ms} ms: ${what}`)
}
/** The 20 s are the promise: the processes would live for ten minutes. */
const gone = (what: string, pids: number[]) => until(what, () => !pids.some(lives), 20_000)

/** The file that says what the stand-in does, and the processes that it wrote down. */
function given(t: TestContext, how: How) {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-c-'))
  const file = join(dir, 'how.json')
  writeFileSync(file, JSON.stringify(how))
  const pids = () => (existsSync(`${file}.pids`) ? readFileSync(`${file}.pids`, 'utf8').split('\n').slice(0, -1).map(Number) : [])
  t.after(() => {
    for (const pid of pids().filter(lives)) process.kill(pid, 'SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, file, pids, command: [process.execPath, COMMAND, file] as [string, ...string[]] }
}

test(
  'a command that says more than 1 MiB is ended with that reason; what one that answered leaves in its group is ended, and one that left the group holds up no answer',
  LIMIT,
  async (t) => {
    const answer = async (how: How) => {
      const stand = given(t, how)
      const changelog = changelogs({ repository: REPOSITORY, command: stand.command })
      t.after(() => changelog.stop())
      changelog.ask(true)
      const told = await until(`the answer of ${Object.keys(how)}`, () => !changelog.ask(false).reading && changelog.ask(false), 20_000)
      return { ...stand, changelog, told }
    }
    assert.equal((await answer({ out: 'x'.repeat(2 * 1024 * 1024) })).told.failed, 'the command said more than 1 MiB')
    const full = await answer({ out: NOTHING })
    const line = { number: 1, url: `https://github.com/${REPOSITORY}/pull/1`, sentence: 'one', time: '2026-01-15T08:00:00Z' }
    const many = { ...JSON.parse(NOTHING), next: { lines: Array(20_000).fill(line), inside: [] } }
    writeFileSync(full.file, JSON.stringify({ out: JSON.stringify(many) } satisfies How))
    full.changelog.ask(true)
    const after = await until('the second answer', () => !full.changelog.ask(false).reading && full.changelog.ask(false), 20_000)
    assert.deepEqual([after.failed, after.next?.lines.length], ['the command said more than 1 MiB', 0], 'many small entries')
    for (const leaves of ['group', 'escaped'] as const) {
      const { told, pids } = await answer({ out: NOTHING, leaves })
      assert.deepEqual([told.failed, told.releases], [undefined, []], leaves)
      if (leaves === 'group') await gone('what the command left in its group', pids())
      else assert.deepEqual(pids().map(lives), [true], 'it held the output')
    }
  },
)

test(
  'a stopped dashboard ends a command that does not end on SIGTERM two seconds later, with what it started, and keeps what it answered before',
  LIMIT,
  async (t) => {
    const stopped = 'the dashboard was stopped'
    /** A whole answer whose every part says `n`. */
    const numbered = (n: number) => {
      const url = `https://github.com/${REPOSITORY}/pull/${n}`
      const time = '2026-01-15T08:00:00Z'
      const next = { lines: [{ number: n, url, sentence: `change ${n}`, time }], inside: [] }
      return { next, releases: [{ number: n, commit: String(n).repeat(40), time, lines: [], inside: [] }], older: n, unread: n }
    }
    const [earlier, newer] = [numbered(1), numbered(2)]
    const line = (answer: object) => JSON.stringify({ ok: true, ...answer })
    const refusal = JSON.stringify({ ok: false, reason: 'made-up reason' })
    const many = line({ ...newer, next: { lines: Array(20_000).fill(newer.next.lines[0]), inside: [] } })
    // What the command prints before it is ended and on SIGTERM, and then what is told: why the read failed, and the last
    // good answer. The first case has no read before it.
    await Promise.all(
      (
        [
          ['nothing, on the first read', {}, stopped, undefined],
          ['nothing', {}, stopped, earlier],
          ['half an answer', { out: line(newer).slice(0, 20) }, stopped, earlier],
          ['an answer', { out: line(newer) }, undefined, newer],
          ['a refusal on SIGTERM', { late: refusal }, 'made-up reason', earlier],
          ['a refusal without a reason', { late: '{"ok":false}' }, 'the command gave no reason', earlier],
          ['an object that says neither', { late: '{"reason":"made-up reason"}' }, stopped, earlier],
          ['an answer that is not whole', { late: '{"ok":true}' }, "the command's answer is not a whole Changelog", earlier],
          ['more than 1 MiB on SIGTERM', { late: many }, stopped, earlier],
        ] as const
      ).map(async ([what, how, failed, answer]) => {
        const stand = given(t, { out: line(earlier) })
        const changelog = changelogs({ repository: REPOSITORY, command: stand.command })
        t.after(() => changelog.stop())
        if (answer !== undefined) {
          changelog.ask(true)
          await until('the first read ends', () => !changelog.ask(false).reading)
        }
        writeFileSync(stand.file, JSON.stringify({ ...how, hang: true, deaf: true } satisfies How))
        changelog.ask(true)
        await until('the command runs', () => stand.pids().length === 2)
        const began = performance.now()
        await changelog.stop()
        const took = performance.now() - began
        assert.ok(took >= 1_900, `${what}: it was given ${took} ms`)
        const { next, releases, older, unread, ...told } = changelog.ask(false)
        assert.equal(told.failed, failed, what)
        const none = { next: undefined, releases: undefined, older: undefined, unread: undefined }
        assert.deepEqual({ next, releases, older, unread }, answer ?? none, what)
        await gone(`the command and its process: ${what}`, stand.pids())
      }),
    )
  },
)

test('a command that cannot be started for want of file descriptors is told as one that did not start', LIMIT, async (t) => {
  const { command } = given(t, { out: NOTHING })
  const script = `
    import { closeSync, openSync } from 'node:fs'
    import { changelogs } from ${JSON.stringify(join(import.meta.dirname, '..', 'src', 'changelog-read.ts'))}
    const changelog = changelogs(${JSON.stringify({ repository: REPOSITORY, command })})
    const held = []
    try { for (;;) held.push(openSync('/dev/null', 'r')) } catch {}
    changelog.ask(true)
    const wait = () => {
      const { failed, reading } = changelog.ask(false)
      if (reading) return setTimeout(wait, 20)
      held.forEach(closeSync)
      console.log(failed)
    }
    wait()`
  const child = spawn('/bin/sh', ['-c', 'ulimit -n 64 && exec "$0" --input-type=module -e "$1"', process.execPath, script], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(() => void child.kill('SIGKILL'))
  let out = ''
  let errors = ''
  child.stdout.on('data', (chunk) => (out += chunk))
  child.stderr.on('data', (chunk) => (errors += chunk))
  assert.deepEqual(await once(child, 'close'), [0, null], errors)
  assert.equal(out, 'the command could not start\n')
})

/** For the Node of `ui`: SIGUSR2 makes the listening server report an error, as a failed accept does. */
const FAILING = `import { Server } from 'node:net'
  const listen = Server.prototype.listen
  Server.prototype.listen = function (...args) {
    process.once('SIGUSR2', () => this.emit('error', new Error('made-up failure')))
    return listen.apply(this, args)
  }`
/**
 * For the Node of `ui`: the 2 s between SIGTERM and SIGKILL do not run out within the test. However slow the machine is,
 * a command that is sent SIGTERM then has its time to end on it, and one that is sent SIGKILL first still has none.
 */
const HELD_GRACE = 'const later = setTimeout; globalThis.setTimeout = (run, ms, ...args) => later(run, ms === 2000 ? 600_000 : ms, ...args)'

test(
  'a dashboard that gets SIGINT or SIGHUP, or fails after it listens, ends the command and its process group with SIGTERM first, and then ends by that signal or with 1',
  LIMIT,
  async (t) => {
    await Promise.all(
      (
        [
          ['SIGINT', [null, 'SIGINT']],
          ['SIGHUP', [null, 'SIGHUP']],
          ['SIGUSR2', [1, null]],
        ] as const
      ).map(async ([signal, end]) => {
        const stand = given(t, { hang: true, tidies: true })
        const preload = standIn(stand.file, `${FAILING}\n${HELD_GRACE}`)
        const ui = spawn(process.execPath, ['--import', preload, UI, '--port', '0', '--changelog', REPOSITORY], {
          env: { PATH: process.env.PATH, SYSTEM_HOME: stand.dir },
          stdio: ['ignore', 'pipe', 'ignore'],
        })
        t.after(() => void ui.kill('SIGKILL'))
        const exited = once(ui, 'exit')
        const [said] = (await once(createInterface({ input: ui.stdout }), 'line')) as [string]
        await fetch(`${said.slice('ui: '.length)}changelog.json?read`)
        await until('the command runs', () => stand.pids().length === 2)
        ui.kill(signal)
        assert.deepEqual(await exited, end, signal)
        await gone(`what ${signal} left`, stand.pids())
        assert.equal(existsSync(`${stand.file}.term`), true, `${signal}: SIGTERM first`)
      }),
    )
  },
)
