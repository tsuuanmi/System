/** The command that tells what each release brought, as a child process, with a stand-in `gh` alone on its `PATH`, and what the dashboard makes of it. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { text } from 'node:stream/consumers'
import { describe, test, type TestContext } from 'node:test'
import { changelogs } from '../src/changelog-read.ts'
import { createUi } from '../src/server.ts'

const ENTRY = join(import.meta.dirname, '..', 'bin', 'changelog.ts')
const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const REPOSITORY = 'example/system'

/** A pull request has the number of its commit. */
const sha = (n: number) => n.toString(16).padStart(40, '0')
const time = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString()
const url = (n: number) => `https://github.com/${REPOSITORY}/pull/${n}`
const pull = (n: number, body: string | null = null) => ({ number: n, title: `Change ${n}`, body, html_url: url(n), merged_at: time(n) as string | null, merge_commit_sha: sha(n) })
/** The numbers from the newest to the oldest. */
const down = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, at) => from - at)

interface State {
  activity: object[]
  commits: { sha: string }[]
  pulls: object[]
  /** What goes wrong, and in which of the three reads. */
  hang?: string
  fail?: string
  /** Each read takes 5 s on the clock of a command that runs with `CLOCK`. */
  slow?: boolean
  says?: Record<string, string>
}

/** `main` was made at the first of `moves` and then moved to each other. `dev` has the commits 1 to `newest`. */
const world = (newest: number, moves: number[], body: (n: number) => string | null = () => null): State => ({
  activity: moves.map((to, at) => ({ activity_type: at ? 'push' : 'branch_creation', timestamp: time(1000 + at), before: sha(moves[at - 1] ?? 0), after: sha(to), actor: { login: 'someone' } })).reverse(),
  commits: down(newest, 1).map(n => ({ sha: sha(n) })),
  pulls: down(newest, 1).map(n => pull(n, body(n))),
})

/** The three reads the command makes and no other. A change arrives on `dev` after the first page of its commits. */
const GH = `
import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
const file = process.env.GH_STATE
const state = JSON.parse(readFileSync(file, 'utf8'))
const args = process.argv.slice(2).join(' ')
appendFileSync(file + '.calls', args + '\\n')
const say = text => new Promise(done => process.stdout.write(text, done))
const fail = async why => { await new Promise(done => process.stderr.write(why, done)); process.exit(1) }
const page = (rows, at) => JSON.stringify(rows.slice((at - 1) * 100, at * 100))
const api = 'api --method GET repos/${REPOSITORY}/'
const [, commits] = args.match(/^(?:.*)commits\\?sha=dev&per_page=100&page=(\\d+)$/) ?? []
const [, pulls] = args.match(/^(?:.*)pulls\\?state=closed&base=dev&sort=updated&direction=desc&per_page=100&page=(\\d+)$/) ?? []
const step = args === api + 'activity?ref=refs/heads/main&per_page=100 --paginate --jq .[] | @json' ? 'activity' : args.startsWith(api) && commits ? 'commits' : args.startsWith(api) && pulls ? 'pulls' : await fail('unexpected gh ' + args)
if (process.env.GH_PROMPT_DISABLED !== '1') await fail('gh would ask a question')
const pass = () => state.slow && process.kill(process.ppid, 'SIGUSR2')
if (state.hang === step) {
  // It leaves a process of its own, which holds its pipes.
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit' })
  appendFileSync(file + '.pids', process.pid + '\\n' + child.pid + '\\n')
  pass()
  await new Promise(done => setTimeout(done, 600000))
}
pass()
if (state.fail === step) await fail('gh: Not Found for someone in /home/someone/.config (HTTP 404)')
if (state.says?.[step] !== undefined) await say(state.says[step] === 'flood' ? ' '.repeat(33 * 1024 * 1024) : state.says[step])
else if (step === 'activity') await say(state.activity.map(one => JSON.stringify(one) + '\\n').join(''))
else if (step === 'commits') await say(page(commits === '1' ? state.commits : [{ sha: 'f'.repeat(40) }, ...state.commits], Number(commits)))
else await say(page(state.pulls, Number(pulls)))
process.exit(0)
`

/** Loaded into the command: its time stands still but for 5 s at each SIGUSR2, so that no load of the machine moves its limit. */
const CLOCK = ['--import', `data:text/javascript,${encodeURIComponent("import { mock } from 'node:test'; mock.timers.enable({ apis: ['setTimeout', 'Date'] }); process.on('SIGUSR2', () => mock.timers.tick(5000))")}`]

/** A directory with the stand-in and what it says, and the environment that finds it. */
function standIn(t: TestContext, state: State, gh = true) {
  const dir = mkdtempSync(join(tmpdir(), 'system-changelog-'))
  const [bin, file] = [join(dir, 'bin'), join(dir, 'state.json')]
  mkdirSync(bin)
  writeFileSync(join(dir, 'gh.mjs'), GH)
  if (gh) writeFileSync(join(bin, 'gh'), `#!/bin/sh\nGH_STATE='${file}' exec '${process.execPath}' '${join(dir, 'gh.mjs')}' "$@"\n`)
  if (gh) chmodSync(join(bin, 'gh'), 0o755)
  const says = (next: State) => writeFileSync(file, JSON.stringify(next))
  says(state)
  const lines = (name: string) => (existsSync(name) ? readFileSync(name, 'utf8').split('\n').slice(0, -1) : [])
  const pids = () => lines(`${file}.pids`).map(Number)
  t.after(() => {
    for (const pid of pids()) try { process.kill(pid, 'SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, says, pids, calls: () => lines(`${file}.calls`), env: { HOME: dir, PATH: bin } }
}

type Stand = ReturnType<typeof standIn>

function start(t: TestContext, state: State, { args = [REPOSITORY], limit = 60, gh = true } = {}) {
  const { env, pids, calls } = standIn(t, state, gh)
  const child = spawn(process.execPath, [...(state.slow ? CLOCK : []), ENTRY, '--limit', String(limit), ...args], { env, timeout: 120_000 })
  let out = ''
  let err = ''
  child.stdout.on('data', chunk => { out += chunk })
  child.stderr.on('data', chunk => { err += chunk })
  const done = new Promise<{ status: number | null; reply: Record<string, any> }>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', status => {
      if (!/^[^\n]+\n$/.test(out)) return reject(new Error(`not one line: ${out}\n${err}`))
      resolve({ status, reply: JSON.parse(out) })
    })
  })
  return { child, done, pids, calls }
}

/** What a part holds of these changes, where each even one has a line. */
const line = (n: number) => ({ sentence: `You get ${n}.`, number: n, url: url(n), time: time(n) })
const part = (numbers: number[]) => ({
  lines: numbers.filter(n => n % 2 === 0).map(line),
  inside: numbers.filter(n => n % 2).map(n => ({ title: `Change ${n}`, number: n, url: url(n) })),
})
const evenly = (n: number) => (n % 2 ? null : `Some text.\n\nChangelog: You get ${n}.\r\n\nMore.`)

describe('the changelog', { concurrency: 4 }, () => {
  test('each change stands under the release that first held it, over pages, for the last five releases', async t => {
    const state = world(250, [1, 10, 20, 30, 40, 60, 90, 230], evenly)
    // The list is in the order of the last update: an old change is first, a new one is on the last page.
    state.pulls.push(...state.pulls.splice(19, 1))
    state.pulls.unshift(...state.pulls.splice(-6, 1))
    const { status, reply } = await start(t, state).done
    assert.deepEqual(reply, {
      ok: true,
      next: part(down(250, 231)),
      releases: ([[7, 230, 91], [6, 90, 61], [5, 60, 41], [4, 40, 31], [3, 30, 21]] as const).map(([number, last, first]) => ({ number, commit: sha(last), time: time(1000 + number), ...part(down(last, first)) })),
      older: 2,
      unread: 0,
    })
    assert.equal(status, 0)
  })

  test('a repository with one release, or none, is told from the start of `main`', async t => {
    const one = (await start(t, world(6, [2, 4], evenly)).done).reply
    assert.deepEqual([one.next, one.releases, one.older], [part([6, 5]), [{ number: 1, commit: sha(4), time: time(1001), ...part([4, 3]) }], 0])
    const none = (await start(t, world(3, [2], evenly)).done).reply
    assert.deepEqual([none.next, none.releases, none.older], [part([3, 2, 1]), [], 0])
  })

  test('a pull request that was not read is counted', async t => {
    const state = world(6, [2, 4], evenly)
    // Closed without a merge, and more of them than the ten pages that are read.
    const closed = Array.from({ length: 999 }, (_, at) => ({ ...pull(5000 + at), merged_at: null }))
    // Such a commit is no merge, whatever it names.
    closed[0]!.merge_commit_sha = sha(5)
    state.pulls = [state.pulls[0]!, ...closed, ...state.pulls.slice(1)]
    const run = start(t, state)
    const { reply } = await run.done
    assert.deepEqual([reply.next, reply.releases[0].lines, reply.unread], [part([6]), [], 3])
    assert.equal(run.calls().filter(call => call.includes('/pulls?')).length, 10)
  })

  test('the first `Changelog:` line of a text counts, also in a list or in bold', async t => {
    const long = 'é'.repeat(200)
    const texts: [string | null, string | undefined][] = [
      ['Changelog: One.\nChangelog: Two.', 'One.'],
      ['Text\r\n- Changelog: In a list.\r\n', 'In a list.'],
      ['**Changelog:** Bold name.', 'Bold name.'],
      ['**Changelog**: Bold word.', 'Bold word.'],
      ['- **Changelog: Bold line.**', 'Bold line.'],
      [`Changelog: ${long}`, long],
      [`Changelog: ${long}é`, `${'é'.repeat(199)}…`],
      ['Changelog:\nThe next line.', undefined],
      ['Changelog: ** **', undefined],
      ['Changelog: none', undefined],
      ['**Changelog:** NONE. \r\nMore.', undefined],
      ['Changelog: None.\nChangelog: Not none.', 'Not none.'],
      ['Changelog: None of your data is lost.', 'None of your data is lost.'],
      ['It says `Changelog: not at the start`.', undefined],
      ['', undefined],
      [null, undefined],
    ]
    const { reply } = await start(t, world(texts.length, [1], n => texts[n - 1]![0])).done
    assert.deepEqual(texts.map((_, at) => reply.next.lines.find((one: { number: number }) => one.number === at + 1)?.sentence), texts.map(([, sentence]) => sentence))
  })

  test('a value that is no `owner/name` or no limit that a timer can hold is refused, and nothing is asked', async t => {
    const values: { args?: string[]; limit?: number }[] = [[], ['system'], ['example/..'], ['example/system/x'], ['example/system?x=1'], ['/home/someone'], [REPOSITORY, 'more']].map(args => ({ args }))
    for (const value of [...values, { limit: 0 }, { limit: NaN }, { limit: Infinity }, { limit: 2 ** 31 / 1000 }]) {
      const run = start(t, world(1, [1]), value)
      const { status, reply } = await run.done
      assert.deepEqual([status, reply, run.calls()], [1, { ok: false, reason: 'usage: changelog [--limit <seconds>] <owner/name>, such as example/shop' }, []])
    }
  })
})

/** Whether the process is gone, or ended and not yet collected by its parent. */
function ended(pid: number): boolean {
  try {
    return /\) [ZX] /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return true
  }
}
async function until(what: string, holds: () => boolean): Promise<void> {
  for (let tries = 0; !holds(); tries++) {
    assert.ok(tries < 400, what)
    await new Promise(done => setTimeout(done, 50))
  }
}

const good = () => world(6, [2, 4])

describe('a failure is told', { concurrency: 4 }, () => {
  const cases: [string, Partial<State>, string][] = [
    ['`gh` fails, without its words', { fail: 'pulls' }, 'the read of the pull requests failed: HTTP 404'],
    ['a cut answer', { says: { pulls: JSON.stringify(good().pulls).slice(0, 300) } }, 'the read of the pull requests gave no whole answer'],
    ['an answer of another form', { says: { pulls: JSON.stringify([{ ...pull(1), html_url: null }]) } }, 'the read of the pull requests gave no whole answer'],
    ['an answer that is no list', { says: { commits: '{"message":"someone"}' } }, 'the read of the commits of dev gave no whole answer'],
    ['moves of `main` that do not reach its start', { activity: good().activity.slice(0, -1) }, 'the read of the releases gave no whole answer'],
    ['an answer without end', { says: { commits: 'flood' } }, 'the read of the commits of dev gave more than 32 MiB'],
    ['a release that is not on `dev`', { commits: good().commits.filter(one => one.sha !== sha(4)) }, `the commit ${sha(4)} of main is not on dev`],
  ]
  for (const [name, change, reason] of cases) test(name, async t => {
    assert.deepEqual(await start(t, { ...good(), ...change }).done, { status: 1, reply: { ok: false, reason } })
  })

  test('no `gh`', async t => {
    assert.deepEqual(await start(t, good(), { gh: false }).done, { status: 1, reply: { ok: false, reason: 'the read of the releases failed: gh could not start (ENOENT)' } })
  })

  test('a `gh` that hangs is ended at the time limit, with what it started', async t => {
    const run = start(t, { ...good(), hang: 'commits', slow: true }, { limit: 7 })
    assert.deepEqual(await run.done, { status: 1, reply: { ok: false, reason: 'the read of the commits of dev did not end within the 7 s of the command' } })
    assert.equal(run.pids().length, 2)
    await until('a process is left', () => run.pids().every(ended))
  })

  test('several slow reads share one limit', async t => {
    // The third has taken 5 s when the three have taken 15.
    assert.deepEqual(await start(t, { ...good(), hang: 'pulls', slow: true }, { limit: 12 }).done, { status: 1, reply: { ok: false, reason: 'the read of the pull requests did not end within the 12 s of the command' } })
  })

  test('a signal ends the command and what it started', async t => {
    const run = start(t, { ...good(), hang: 'activity' })
    await until('the stand-in did not start', () => run.pids().length === 2)
    run.child.kill('SIGTERM')
    assert.deepEqual(await run.done, { status: 1, reply: { ok: false, reason: 'stopped by SIGTERM during the read of the releases' } })
    await until('a process is left', () => run.pids().every(ended))
  })
})

describe('the dashboard', { concurrency: 4 }, () => {
  /** What the page is told of the Changelog at `at`: at once, and when nothing is read any more. */
  const client = (at: string) => {
    const ask = async (query = '') => (await fetch(`${at}/changelog.json${query}`)).json() as Promise<Record<string, any>>
    const ended = async (query = '') => {
      let told = await ask(query)
      for (const end = Date.now() + 60_000; told.reading; told = await ask()) {
        assert.ok(Date.now() < end, 'the read did not end')
        await new Promise(done => setTimeout(done, 20))
      }
      return told
    }
    return { ask, ended }
  }
  /** A server of this process, with no Host behind it and no login, so without a right to approve. */
  async function served(t: TestContext, options: { command: [string, ...string[]]; env?: NodeJS.ProcessEnv }, now?: () => number) {
    const changelog = changelogs({ repository: REPOSITORY, ...options }, now ? { now } : {})
    const server = createUi({ open: () => { throw new Error('no Host') }, changelog })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => { await changelog.stop(); server.close() })
    return { ...client(`http://127.0.0.1:${(server.address() as AddressInfo).port}`), stop: changelog.stop }
  }

  test('GitHub is read when the page asks for it, else once in five minutes, once for two at a time; the last good answer outlives a failure', async t => {
    const stand = standIn(t, world(6, [2, 4], evenly))
    let clock = Date.UTC(2026, 0, 1)
    const page = await served(t, { command: [process.execPath, ENTRY, REPOSITORY], env: stand.env }, () => clock)
    const reads = () => stand.calls().filter(call => call.includes('/activity?')).length
    // The first answer waits for nothing.
    const first = { repository: REPOSITORY, reading: true }
    assert.deepEqual(await Promise.all([page.ask(), page.ask('?read')]), [first, first])
    await page.ended()
    const good = { repository: REPOSITORY, at: '2026-01-01T00:00:00.000Z', next: part([6, 5]), releases: [{ number: 1, commit: sha(4), time: time(1001), ...part([4, 3]) }], older: 0, unread: 0 }
    assert.deepEqual([await page.ask(), reads()], [good, 1])
    clock += 5 * 60_000 - 1
    assert.deepEqual([await page.ended(), reads()], [good, 1])
    clock += 1
    assert.deepEqual([(await page.ended()).at, reads()], ['2026-01-01T00:05:00.000Z', 2])
    // A page that is opened, or Refresh, does not wait for the five minutes.
    assert.deepEqual([(await page.ended('?read')).at, reads()], ['2026-01-01T00:05:00.000Z', 3])

    stand.says({ ...world(6, [2, 4], evenly), fail: 'commits' })
    clock += 60_000
    assert.deepEqual(await page.ended('?read'), { ...good, at: '2026-01-01T00:05:00.000Z', failed: 'the read of the commits of dev failed: HTTP 404' })
    // A failure is not read again sooner either.
    assert.deepEqual([(await page.ended()).failed, reads()], ['the read of the commits of dev failed: HTTP 404', 4])
    stand.says(world(6, [2, 4], evenly))
    assert.deepEqual(await page.ended('?read'), { ...good, at: '2026-01-01T00:06:00.000Z' })
    // How long ago the last read was is not known when the clock was set back.
    clock -= 60 * 60_000
    assert.deepEqual([(await page.ended()).at, reads()], ['2025-12-31T23:06:00.000Z', 6])
    await page.stop()
    assert.deepEqual([(await page.ask('?read')).reading, reads()], [undefined, 6])
  })

  test('an answer of the command that is cut or malformed is a failure', async t => {
    const good = { ok: true, next: part([2, 1]), releases: [{ number: 1, commit: sha(1), time: time(1), ...part([]) }], older: 0, unread: 0 }
    const cases: [string, boolean][] = [
      [JSON.stringify(good), true],
      [JSON.stringify(good).slice(0, 100), false],
      ...[{ next: null }, { releases: {} }, { older: '0' }, { unread: -1 }, { next: { lines: [{ ...line(2), url: 'javascript:alert(1)' }], inside: [] } }, { next: { lines: [{ ...line(2), time: 'today' }], inside: [] } },
        { next: { lines: [], inside: [{ number: 1, url: url(1) }] } }, { releases: [{ ...good.releases[0], commit: 'main' }] }, { releases: [{ ...good.releases[0], number: 'one' }] }].map((change): [string, boolean] => [JSON.stringify({ ...good, ...change }), false]),
    ]
    await Promise.all(cases.map(async ([answer, fits]) => {
      const told = await (await served(t, { command: [process.execPath, '-e', 'process.stdout.write(process.argv[1])', answer] })).ended()
      assert.deepEqual([told.next !== undefined, /^the command's answer is not /.test(told.failed ?? '')], [fits, !fits], answer)
    }))
    // What a command that breaks down says of it can hold a path or a login.
    const broken = await served(t, { command: [process.execPath, '-e', "process.stderr.write('someone in /home/someone'); process.exitCode = 1"] })
    assert.equal((await broken.ended()).failed, 'the command ended without an answer (status 1)')
    // So can what the system says of one that cannot start.
    const absent = await served(t, { command: ['/home/someone/node'] })
    assert.equal((await absent.ended()).failed, 'the command could not start')
  })

  test('a `gh` that hangs ends in a failure, or with the dashboard, and nothing is left', async t => {
    const [slow, ...stopped] = [true, false, false].map(slow => standIn(t, { ...good(), hang: 'commits', slow })) as [Stand, Stand, Stand]
    assert.deepEqual(await (await served(t, { command: [process.execPath, ...CLOCK, ENTRY, '--limit', '7', REPOSITORY], env: slow.env })).ended(), { repository: REPOSITORY, failed: 'the read of the commits of dev did not end within the 7 s of the command' })
    // The command `ui` itself, whose `gh` is the one on its `PATH`: ended by a signal, and as the page of a row whose Host is gone.
    await Promise.all(stopped.map(async (stand, n) => {
      const ui = spawn(process.execPath, [UI, '--port', '0', '--changelog', REPOSITORY], { env: { ...stand.env, SYSTEM_HOME: stand.dir }, stdio: ['ignore', 'pipe', 'inherit', ...(n ? ['ipc' as const] : [])] })
      t.after(() => void ui.kill('SIGKILL'))
      const groups: unknown[] = []
      ui.on('message', message => groups.push(message))
      const exited = once(ui, 'exit')
      const [said] = await once(createInterface({ input: ui.stdout! }), 'line') as [string]
      assert.deepEqual(await client(said.slice('ui: '.length, -1)).ask(), { repository: REPOSITORY, reading: true })
      await until('the stand-in did not start', () => stand.pids().length === 2)
      if (n) {
        // The row ends this group when the page is killed.
        assert.deepEqual(groups.map(one => ({ ...one as object, group: 0 })), [{ group: 0, running: true }])
        ui.disconnect()
      } else ui.kill('SIGTERM')
      assert.deepEqual(await exited, n ? [0, null] : [null, 'SIGTERM'])
    }))
    await until('a process is left', () => [slow, ...stopped].flatMap(stand => stand.pids()).every(ended))
  })

  test('without the allowed login the route answers as that of the Questions, and nothing is read', async t => {
    let started = 0
    const changelog = changelogs({ repository: REPOSITORY, command: [process.execPath, '-e', ''] }, { watch: (_group, running) => { if (running) started++ } })
    const server = createUi({ open: () => { throw new Error('no Host') }, allow: 'a@example.com', changelog })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => { await changelog.stop(); server.close() })
    const ask = async (path: string, headers: Record<string, string>) => {
      const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`, { headers })
      return [answer.status, await answer.text()]
    }
    for (const headers of [{}, { 'Tailscale-User-Login': 'b@example.com' }] as Record<string, string>[]) for (const query of ['', '?read']) {
      const refused = await ask(`changelog.json${query}`, headers)
      assert.deepEqual([refused, refused[0], started], [await ask('questions.json?schedule=weekly', headers), 403, 0])
    }
    assert.deepEqual([(await ask('changelog.json', { 'Tailscale-User-Login': 'a@example.com' }))[0], started], [200, 1])
  })

  test('without a repository there is no Changelog, and a value that is no `owner/name` is refused in words', async t => {
    const server = createUi({ open: () => { throw new Error('no Host') } })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => void server.close())
    assert.equal((await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/changelog.json`)).status, 404)
    for (const value of ['', 'system', 'https://github.com/example/system', 'example/..', '_a/system']) {
      const ui = spawn(process.execPath, [UI, '--port', '0', '--changelog', value], { env: {}, stdio: ['ignore', 'ignore', 'pipe'], timeout: 60_000 })
      const [said, [status]] = await Promise.all([text(ui.stderr), once(ui, 'exit')])
      assert.deepEqual([status, said.split('\n')[0]], [2, 'ui: --changelog is a text of the form owner/name'], value)
    }
  })
})

// Alone, since it stops the timers of the whole process.
test('a command that does not keep its own limit is ended after three minutes', async t => {
  const changelog = changelogs({ repository: REPOSITORY, command: [process.execPath, '-e', 'setTimeout(() => {}, 600000)'] }, { now: () => 0 })
  const wait = globalThis.setTimeout
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => changelog.stop())
  assert.equal(changelog.ask(true).reading, true)
  t.mock.timers.tick(3 * 60_000 - 1)
  await new Promise(done => wait(done, 200))
  assert.equal(changelog.ask(false).reading, true)
  t.mock.timers.tick(1)
  for (let tries = 0; changelog.ask(false).reading; tries++) {
    assert.ok(tries < 400, 'it was not ended')
    await new Promise(done => wait(done, 50))
  }
  assert.equal(changelog.ask(false).failed, 'the command did not answer within 3 min')
})
