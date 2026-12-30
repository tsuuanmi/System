/**
 * The command that tells what each release brought, with a stand-in `gh` alone on its `PATH`, and what the dashboard makes of it.
 * `start` runs the program; `told` calls its function for many cases, one after the other, in one child process.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { text } from 'node:stream/consumers'
import { describe, test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { changelogs } from '../src/changelog-read.ts'
import { createUi } from '../src/server.ts'

const ENTRY = join(import.meta.dirname, '..', 'bin', 'changelog.ts')
const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const REPOSITORY = 'example/system'
/** A bound for a run that hangs. */
const LIMIT = 120_000
const CACHE = process.env.NODE_COMPILE_CACHE ? { NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE } : {}

/** A pull request has the number of its commit. */
const sha = (n: number) => n.toString(16).padStart(40, '0')
const time = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString()
const url = (n: number) => `https://github.com/${REPOSITORY}/pull/${n}`
const pull = (n: number, body: string | null = null) => ({
  number: n,
  title: `Change ${n}`,
  body,
  html_url: url(n),
  merged_at: time(n) as string | null,
  merge_commit_sha: sha(n),
})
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
  /** The read that says 33 MiB, and what one says in place of its rows. */
  flood?: string
  says?: Record<string, string>
}

/** `main` was made at the first of `moves` and then moved to each other. `dev` has the commits 1 to `newest`. */
const world = (newest: number, moves: number[], body: (n: number) => string | null = () => null): State => ({
  activity: moves
    .map((to, at) => ({
      activity_type: at ? 'push' : 'branch_creation',
      timestamp: time(1000 + at),
      before: sha(moves[at - 1] ?? 0),
      after: sha(to),
      actor: { login: 'someone' },
    }))
    .reverse(),
  commits: down(newest, 1).map((n) => ({ sha: sha(n) })),
  pulls: down(newest, 1).map((n) => pull(n, body(n))),
})

/** The three reads the command makes and no other, answered from the files of `says`. It is a shell, which starts in a few milliseconds. */
const gh = (dir: string) => `#!/bin/sh
fail() { printf %s "$1" >&2; exit 1; }
printf '%s\\n' "$*" >> '${dir}/calls'
# Not \`\${*##…}\`: bash, which is /bin/sh on macOS, takes the pattern off each argument apart.
all="$*"
page=\${all##*&page=}
api='api --method GET repos/${REPOSITORY}/'
case "$*" in
  "$api"'activity?ref=refs/heads/main&per_page=100 --paginate --jq .[] | @json') step=activity page=1 ;;
  "$api"'commits?sha=dev&per_page=100&page='"$page") step=commits ;;
  "$api"'pulls?state=closed&base=dev&sort=updated&direction=desc&per_page=100&page='"$page") step=pulls ;;
  *) fail "unexpected gh $*" ;;
esac
case "$page" in ''|*[!0-9]*) fail "unexpected gh $*" ;; esac
[ "$GH_PROMPT_DISABLED" = 1 ] || fail 'gh would ask a question'
. '${dir}/how'
if [ "$hang" = $step ]; then
  # It leaves a process of its own, which holds its pipes.
  /bin/sleep 600 &
  printf '%s\\n' $$ $! >> '${dir}/pids'
fi
[ -z "$slow" ] || kill -USR2 $PPID
[ "$hang" != $step ] || wait
[ "$fail" != $step ] || fail 'gh: Not Found for someone in /home/someone/.config (HTTP 404)'
[ "$flood" != $step ] || exec /usr/bin/head -c ${33 * 1024 * 1024} /dev/zero
if [ -f '${dir}/'$step-$page ]; then exec /bin/cat '${dir}/'$step-$page; fi
printf '[]'
`

/** Loaded into the command: its time stands still but for 5 s at each SIGUSR2, so that no load of the machine moves its limit. */
const CLOCK = [
  '--import',
  `data:text/javascript,${encodeURIComponent("import { mock } from 'node:test'; mock.timers.enable({ apis: ['setTimeout', 'Date'] }); process.on('SIGUSR2', () => mock.timers.tick(5000))")}`,
]

/** A directory with the stand-in and what it says, and the environment that finds it. A change arrives on `dev` after the first page of its commits. */
function standIn(t: TestContext, state: State, { without = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-changelog-'))
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  if (!without) writeFileSync(join(bin, 'gh'), gh(dir), { mode: 0o755 })
  const says = ({ activity, commits, pulls, hang = '', fail = '', slow, flood = '', says = {} }: State) => {
    const put = (name: string, content: string) => writeFileSync(join(dir, name), content)
    const pages = (step: string, rows: object[], from: number) => {
      for (let page = from; page === 1 || (page - 1) * 100 < rows.length; page++)
        put(`${step}-${page}`, says[step] ?? JSON.stringify(rows.slice((page - 1) * 100, page * 100)))
    }
    put('how', `hang=${hang} fail=${fail} slow=${slow ? 1 : ''} flood=${flood}\n`)
    put('activity-1', activity.map((one) => `${JSON.stringify(one)}\n`).join(''))
    pages('commits', commits.slice(0, 100), 1)
    pages('commits', [{ sha: 'f'.repeat(40) }, ...commits], 2)
    pages('pulls', pulls, 1)
  }
  says(state)
  const lines = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').split('\n').slice(0, -1) : [])
  const pids = () => lines('pids').map(Number)
  t.after(() => {
    for (const pid of pids())
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, says, pids, calls: () => lines('calls'), env: { HOME: dir, PATH: bin, ...CACHE } }
}

type Stand = ReturnType<typeof standIn>
type Reply = Record<string, any>
interface Run {
  args?: string[]
  limit?: number
  without?: boolean
}
type Told = Stand & { status: number; reply: Reply }
const argsOf = ({ args = [REPOSITORY], limit = 60 }: Run) => ['--limit', String(limit), ...args]

/** A child process, ended after `timeout`, and what it said when it has ended. */
function node(args: string[], env: NodeJS.ProcessEnv, timeout = LIMIT) {
  const child = spawn(process.execPath, args, { env, timeout, stdio: ['ignore', 'pipe', 'pipe'] })
  return {
    child,
    done: Promise.all([text(child.stdout), text(child.stderr), once(child, 'close')]).then(([out, err, [status]]) => ({
      out,
      err,
      status: status as number | null,
    })),
  }
}

/** The program itself. */
function start(t: TestContext, state: State, run: Run = {}) {
  const stand = standIn(t, state, run)
  const { child, done } = node([ENTRY, ...argsOf(run)], stand.env)
  return {
    child,
    ...stand,
    done: done.then(({ out, err, status }) => {
      assert.match(out, /^[^\n]+\n$/, `not one line: ${out}\n${err}`)
      return { status, reply: JSON.parse(out) as Reply }
    }),
  }
}

/** Calls the function of the program for each run, in the environment of that run, and writes its status under its line. */
const MANY = `
import { changelog } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '..', 'src', 'changelog.ts')).href)}
process.setMaxListeners(0)
for (const { env, args } of JSON.parse(process.argv[1])) {
  Object.assign(process.env, env)
  console.log(String(await changelog(args)))
}`
/** What the function of the program gives for each run, in their order. */
async function told(t: TestContext, runs: ({ state: State } & Run)[], flags: string[] = []): Promise<Told[]> {
  const stands = runs.map((run) => standIn(t, run.state, run))
  const input = JSON.stringify(runs.map((run, at) => ({ env: stands[at]!.env, args: argsOf(run) })))
  const { out, err } = await node([...flags, '--input-type=module', '-e', MANY, input], stands[0]!.env).done
  const lines = out.split('\n').slice(0, -1)
  assert.equal(
    lines.length,
    2 * runs.length,
    `not one line and a status for each run, of which the one at ${lines.length >> 1} is the first without: ${out.slice(-1000)}\n${err}`,
  )
  return stands.map((stand, at) => ({ ...stand, reply: JSON.parse(lines[2 * at]!) as Reply, status: Number(lines[2 * at + 1]) }))
}

/** What a part holds of these changes, where each even one has a line. */
const line = (n: number) => ({ sentence: `You get ${n}.`, number: n, url: url(n), time: time(n) })
const part = (numbers: number[]) => ({
  lines: numbers.filter((n) => n % 2 === 0).map(line),
  inside: numbers.filter((n) => n % 2).map((n) => ({ title: `Change ${n}`, number: n, url: url(n) })),
})
const evenly = (n: number) => (n % 2 ? null : `Some text.\n\nChangelog: You get ${n}.\r\n\nMore.`)

describe('the changelog', { concurrency: 4 }, () => {
  test('each change stands under the release that first held it, over pages, for the last five releases', async (t) => {
    const state = world(250, [1, 10, 20, 30, 40, 60, 90, 230], evenly)
    // The list is in the order of the last update: an old change is first, a new one is on the last page.
    state.pulls.push(...state.pulls.splice(19, 1))
    state.pulls.unshift(...state.pulls.splice(-6, 1))
    const { status, reply } = await start(t, state).done
    assert.deepEqual(reply, {
      ok: true,
      next: part(down(250, 231)),
      releases: (
        [
          [7, 230, 91],
          [6, 90, 61],
          [5, 60, 41],
          [4, 40, 31],
          [3, 30, 21],
        ] as const
      ).map(([number, last, first]) => ({ number, commit: sha(last), time: time(1000 + number), ...part(down(last, first)) })),
      older: 2,
      unread: 0,
    })
    assert.equal(status, 0)
  })

  test('a repository with one release or none, pull requests that were not read, and the first `Changelog:` line of a text, also in a list or in bold', async (t) => {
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
    const unread = world(6, [2, 4], evenly)
    // Closed without a merge, and more of them than the ten pages that are read.
    const closed = Array.from({ length: 999 }, (_, at) => ({ ...pull(5000 + at), merged_at: null }))
    // Such a commit is no merge, whatever it names.
    closed[0]!.merge_commit_sha = sha(5)
    unread.pulls = [unread.pulls[0]!, ...closed, ...unread.pulls.slice(1)]
    const [one, none, some, lines] = (await told(
      t,
      [world(6, [2, 4], evenly), world(3, [2], evenly), unread, world(texts.length, [1], (n) => texts[n - 1]![0])].map((state) => ({ state })),
    )) as [Told, Told, Told, Told]
    assert.deepEqual(
      [one.reply.next, one.reply.releases, one.reply.older],
      [part([6, 5]), [{ number: 1, commit: sha(4), time: time(1001), ...part([4, 3]) }], 0],
      'one release',
    )
    assert.deepEqual([none.reply.next, none.reply.releases, none.reply.older], [part([3, 2, 1]), [], 0], 'no release')
    assert.deepEqual([some.reply.next, some.reply.releases[0].lines, some.reply.unread], [part([6]), [], 3], 'not read')
    assert.equal(some.calls().filter((call) => call.includes('/pulls?')).length, 10, 'the pages of pull requests')
    assert.deepEqual(
      texts.map(([body], at) => [body, lines.reply.next.lines.find((line: { number: number }) => line.number === at + 1)?.sentence]),
      texts,
    )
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
    await new Promise((done) => setTimeout(done, 50))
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
    ['an answer without end', { flood: 'commits' }, 'the read of the commits of dev gave more than 32 MiB'],
    ['a release that is not on `dev`', { commits: good().commits.filter((one) => one.sha !== sha(4)) }, `the commit ${sha(4)} of main is not on dev`],
  ]
  const usage = 'usage: changelog [--limit <seconds>] <owner/name>, such as example/shop'
  // Neither the name of a repository nor a limit that a timer can hold: nothing is asked.
  const refused: Run[] = [
    ...[
      [],
      [''],
      ['system'],
      ['example/..'],
      ['_a/system'],
      ['example/system/x'],
      ['example/system?x=1'],
      ['/home/someone'],
      ['https://github.com/example/system'],
      [REPOSITORY, 'more'],
    ].map((args) => ({ args })),
    ...[0, NaN, Infinity, 2 ** 31 / 1000].map((limit) => ({ limit })),
  ]

  test('a value that is refused, before anything is asked, and a read that fails or is not whole', async (t) => {
    const all = await told(t, [...refused.map((run) => ({ state: good(), ...run })), ...cases.map(([, change]) => ({ state: { ...good(), ...change } }))])
    assert.deepEqual(
      all.map(({ status, reply, calls }, at) => [
        at < refused.length ? `${argsOf(refused[at]!)}: ${calls().length} calls` : cases[at - refused.length]![0],
        status,
        reply,
      ]),
      [
        ...refused.map((run) => [`${argsOf(run)}: 0 calls`, 1, { ok: false, reason: usage }]),
        ...cases.map(([name, , reason]) => [name, 1, { ok: false, reason }]),
      ],
    )
  })

  test('no `gh`, told by the program', async (t) => {
    assert.deepEqual(await start(t, good(), { without: true }).done, {
      status: 1,
      reply: { ok: false, reason: 'the read of the releases failed: gh could not start (ENOENT)' },
    })
  })

  test('one time limit holds for all reads, and ends a `gh` that hangs with what it started', async (t) => {
    const runs = await told(
      t,
      [
        { state: { ...good(), hang: 'commits', slow: true }, limit: 7 },
        // The third has taken 5 s when the three have taken 15.
        { state: { ...good(), hang: 'pulls', slow: true }, limit: 12 },
      ],
      CLOCK,
    )
    assert.deepEqual(
      runs.map(({ status, reply, pids }) => [status, reply.reason, pids().length]),
      [
        [1, 'the read of the commits of dev did not end within the 7 s of the command', 2],
        [1, 'the read of the pull requests did not end within the 12 s of the command', 2],
      ],
    )
    await until('a process is left', () => runs.flatMap((run) => run.pids()).every(ended))
  })

  test('a signal ends the command and what it started', async (t) => {
    await Promise.all(
      (['SIGTERM', 'SIGINT', 'SIGHUP'] as const).map(async (signal) => {
        const run = start(t, { ...good(), hang: 'activity' })
        await until('the stand-in did not start', () => run.pids().length === 2)
        run.child.kill(signal)
        assert.deepEqual(await run.done, { status: 1, reply: { ok: false, reason: `stopped by ${signal} during the read of the releases` } })
        await until('a process is left', () => run.pids().every(ended))
      }),
    )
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
        await new Promise((done) => setTimeout(done, 20))
      }
      return told
    }
    return { ask, ended }
  }
  /** The address of a server of this process, with no Host behind it. */
  async function listening(t: TestContext, options: { allow?: string; changelog?: ReturnType<typeof changelogs> } = {}) {
    const server = createUi({
      open: () => {
        throw new Error('no Host')
      },
      ...options,
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      await options.changelog?.stop()
      server.close()
    })
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }
  /** One without a login, so without a right to approve. */
  async function served(t: TestContext, options: { command: [string, ...string[]]; env?: NodeJS.ProcessEnv }, now?: () => number) {
    const changelog = changelogs({ repository: REPOSITORY, ...options }, now ? { now } : {})
    return { ...client(await listening(t, { changelog })), stop: changelog.stop }
  }

  test('GitHub is read when the page asks for it, else once in five minutes, once for two at a time; the last good answer outlives a failure', async (t) => {
    const stand = standIn(t, world(6, [2, 4], evenly))
    // The program reads, unless there is a line that it would say.
    const says = join(stand.dir, 'says')
    const command = `echo read >> "$HOME/reads"; [ ! -f "$HOME/says" ] || exec /bin/cat "$HOME/says"; exec "$0" "$@"`
    let clock = Date.UTC(2026, 0, 1)
    const page = await served(t, { command: ['/bin/sh', '-c', command, process.execPath, ENTRY, REPOSITORY], env: stand.env }, () => clock)
    const reads = () => readFileSync(join(stand.dir, 'reads'), 'utf8').length / 'read\n'.length
    // The first answer waits for nothing.
    const first = { repository: REPOSITORY, reading: true }
    assert.deepEqual(await Promise.all([page.ask(), page.ask('?read')]), [first, first])
    await page.ended()
    const good = {
      repository: REPOSITORY,
      at: '2026-01-01T00:00:00.000Z',
      next: part([6, 5]),
      releases: [{ number: 1, commit: sha(4), time: time(1001), ...part([4, 3]) }],
      older: 0,
      unread: 0,
    }
    assert.deepEqual([await page.ask(), reads()], [good, 1])
    const { repository: _, at: __, ...answer } = good
    writeFileSync(says, JSON.stringify({ ok: true, ...answer }))
    clock += 5 * 60_000 - 1
    assert.deepEqual([await page.ended(), reads()], [good, 1])
    clock += 1
    assert.deepEqual([(await page.ended()).at, reads()], ['2026-01-01T00:05:00.000Z', 2])
    // A page that is opened, or Refresh, does not wait for the five minutes.
    assert.deepEqual([(await page.ended('?read')).at, reads()], ['2026-01-01T00:05:00.000Z', 3])

    rmSync(says)
    stand.says({ ...world(6, [2, 4], evenly), fail: 'commits' })
    clock += 60_000
    assert.deepEqual(await page.ended('?read'), { ...good, at: '2026-01-01T00:05:00.000Z', failed: 'the read of the commits of dev failed: HTTP 404' })
    // A failure is not read again sooner either.
    assert.deepEqual([(await page.ended()).failed, reads()], ['the read of the commits of dev failed: HTTP 404', 4])
    writeFileSync(says, JSON.stringify({ ok: true, ...answer }))
    assert.deepEqual(await page.ended('?read'), { ...good, at: '2026-01-01T00:06:00.000Z' })
    // How long ago the last read was is not known when the clock was set back.
    clock -= 60 * 60_000
    assert.deepEqual([(await page.ended()).at, reads()], ['2025-12-31T23:06:00.000Z', 6])
    await page.stop()
    assert.deepEqual([(await page.ask('?read')).reading, reads()], [undefined, 6])
  })

  test('an answer of the command that is cut or malformed is a failure', async (t) => {
    const good = { ok: true, next: part([2, 1]), releases: [{ number: 1, commit: sha(1), time: time(1), ...part([]) }], older: 0, unread: 0 }
    const cases: [string, boolean][] = [
      [JSON.stringify(good), true],
      [JSON.stringify(good).slice(0, 100), false],
      ...[
        { next: null },
        { releases: {} },
        { older: '0' },
        { unread: -1 },
        { next: { lines: [{ ...line(2), url: 'javascript:alert(1)' }], inside: [] } },
        { next: { lines: [{ ...line(2), time: 'today' }], inside: [] } },
        { next: { lines: [], inside: [{ number: 1, url: url(1) }] } },
        { releases: [{ ...good.releases[0], commit: 'main' }] },
        { releases: [{ ...good.releases[0], number: 'one' }] },
      ].map((change): [string, boolean] => [JSON.stringify({ ...good, ...change }), false]),
    ]
    await Promise.all(
      cases.map(async ([answer, fits]) => {
        const told = await (await served(t, { command: ['/bin/sh', '-c', 'printf %s "$0"', answer] })).ended()
        assert.deepEqual([told.next !== undefined, /^the command's answer is not /.test(told.failed ?? '')], [fits, !fits], answer)
      }),
    )
    // What a command that breaks down says of it can hold a path or a login.
    const broken = await served(t, { command: ['/bin/sh', '-c', 'echo someone in /home/someone >&2; exit 1'] })
    assert.equal((await broken.ended()).failed, 'the command ended without an answer (status 1)')
    // So can what the system says of one that cannot start.
    const absent = await served(t, { command: ['/home/someone/node'] })
    assert.equal((await absent.ended()).failed, 'the command could not start')
  })

  test('a `gh` that hangs ends with the dashboard, and nothing is left', async (t) => {
    const stopped = [1, 2].map(() => standIn(t, { ...good(), hang: 'commits' }))
    // The command `ui` itself, whose `gh` is the one on its `PATH`: ended by a signal, and as the page of a row whose Host is gone.
    await Promise.all(
      stopped.map(async (stand, n) => {
        const ui = spawn(process.execPath, [UI, '--port', '0', '--changelog', REPOSITORY], {
          env: { ...stand.env, SYSTEM_HOME: stand.dir },
          stdio: ['ignore', 'pipe', 'inherit', ...(n ? ['ipc' as const] : [])],
        })
        t.after(() => void ui.kill('SIGKILL'))
        const groups: unknown[] = []
        ui.on('message', (message) => groups.push(message))
        const exited = once(ui, 'exit')
        const [said] = (await once(createInterface({ input: ui.stdout! }), 'line')) as [string]
        assert.deepEqual(await client(said.slice('ui: '.length, -1)).ask(), { repository: REPOSITORY, reading: true })
        await until('the stand-in did not start', () => stand.pids().length === 2)
        if (n) {
          // The row ends this group when the page is killed.
          assert.deepEqual(
            groups.map((one) => ({ ...(one as object), group: 0 })),
            [{ group: 0, running: true }],
          )
          ui.disconnect()
        } else ui.kill('SIGTERM')
        assert.deepEqual(await exited, n ? [0, null] : [null, 'SIGTERM'])
      }),
    )
    await until('a process is left', () => stopped.flatMap((stand) => stand.pids()).every(ended))
  })

  test('without the allowed login the route answers as that of the Questions, and nothing is read; without a repository there is no Changelog', async (t) => {
    let started = 0
    const changelog = changelogs(
      { repository: REPOSITORY, command: ['/bin/sh', '-c', ''] },
      {
        watch: (_group, running) => {
          if (running) started++
        },
      },
    )
    const at = await listening(t, { allow: 'a@example.com', changelog })
    const ask = async (path: string, headers: Record<string, string>) => {
      const answer = await fetch(`${at}/${path}`, { headers })
      return [answer.status, await answer.text()]
    }
    for (const headers of [{}, { 'Tailscale-User-Login': 'b@example.com' }] as Record<string, string>[])
      for (const query of ['', '?read']) {
        const refused = await ask(`changelog.json${query}`, headers)
        assert.deepEqual([refused, refused[0], started], [await ask('questions.json?schedule=weekly', headers), 403, 0])
      }
    assert.deepEqual([(await ask('changelog.json', { 'Tailscale-User-Login': 'a@example.com' }))[0], started], [200, 1])
    assert.equal((await fetch(`${await listening(t)}/changelog.json`)).status, 404, 'without a repository')
  })

  // The table of what is refused is that of the command, which has the same pattern.
  test('`ui` refuses in words a value that is no `owner/name`, also an empty one', async () => {
    await Promise.all(
      ['', '_a/system'].map(async (value) => {
        const { status, err } = await node([UI, '--port', '0', '--changelog', value], CACHE, 60_000).done
        assert.deepEqual([status, err.split('\n')[0]], [2, 'ui: --changelog is a text of the form owner/name'], value)
      }),
    )
  })
})

// Alone, since it stops the timers of the whole process.
test('a command that does not keep its own limit is ended after three minutes', async (t) => {
  const changelog = changelogs({ repository: REPOSITORY, command: [process.execPath, '-e', 'setTimeout(() => {}, 600000)'] }, { now: () => 0 })
  const wait = globalThis.setTimeout
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => changelog.stop())
  assert.equal(changelog.ask(true).reading, true)
  t.mock.timers.tick(3 * 60_000 - 1)
  await new Promise((done) => wait(done, 200))
  assert.equal(changelog.ask(false).reading, true)
  t.mock.timers.tick(1)
  for (let tries = 0; changelog.ask(false).reading; tries++) {
    assert.ok(tries < 400, 'it was not ended')
    await new Promise((done) => wait(done, 50))
  }
  assert.equal(changelog.ask(false).failed, 'the command did not answer within 3 min')
})
