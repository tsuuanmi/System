/** The command that tells what each release brought, as a child process, with a stand-in `gh` alone on its `PATH`. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'

const ENTRY = join(import.meta.dirname, '..', 'bin', 'changelog.ts')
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
if (state.hang === step) {
  // It leaves a process of its own, which holds its pipes.
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit' })
  appendFileSync(file + '.pids', process.pid + '\\n' + child.pid + '\\n')
  await new Promise(done => setTimeout(done, 600000))
}
if (state.fail === step) await fail('gh: Not Found for someone in /home/someone/.config (HTTP 404)')
if (state.says?.[step] !== undefined) await say(state.says[step] === 'flood' ? ' '.repeat(33 * 1024 * 1024) : state.says[step])
else if (step === 'activity') await say(state.activity.map(one => JSON.stringify(one) + '\\n').join(''))
else if (step === 'commits') await say(page(commits === '1' ? state.commits : [{ sha: 'f'.repeat(40) }, ...state.commits], Number(commits)))
else await say(page(state.pulls, Number(pulls)))
process.exit(0)
`

function start(t: TestContext, state: State, { args = [REPOSITORY], limit = 60, gh = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-changelog-'))
  const [bin, file] = [join(dir, 'bin'), join(dir, 'state.json')]
  mkdirSync(bin)
  writeFileSync(join(dir, 'gh.mjs'), GH)
  if (gh) writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${join(dir, 'gh.mjs')}' "$@"\n`)
  if (gh) chmodSync(join(bin, 'gh'), 0o755)
  writeFileSync(file, JSON.stringify(state))
  const lines = (name: string) => (existsSync(name) ? readFileSync(name, 'utf8').split('\n').slice(0, -1) : [])
  const pids = () => lines(`${file}.pids`).map(Number)
  t.after(() => {
    for (const pid of pids()) try { process.kill(pid, 'SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  const child = spawn(process.execPath, [ENTRY, '--limit', String(limit), ...args], { env: { HOME: dir, PATH: bin, GH_STATE: file }, timeout: 120_000 })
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
  return { child, done, pids, calls: () => lines(`${file}.calls`) }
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
      ['It says `Changelog: not at the start`.', undefined],
      ['', undefined],
      [null, undefined],
    ]
    const { reply } = await start(t, world(texts.length, [1], n => texts[n - 1]![0])).done
    assert.deepEqual(texts.map((_, at) => reply.next.lines.find((one: { number: number }) => one.number === at + 1)?.sentence), texts.map(([, sentence]) => sentence))
  })

  test('a value that is no `owner/name` is refused, and nothing is asked', async t => {
    for (const args of [[], ['system'], ['example/..'], ['example/system/x'], ['example/system?x=1'], ['/home/someone'], [REPOSITORY, 'more']]) {
      const run = start(t, world(1, [1]), { args })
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

describe('a failure is told', { concurrency: 4 }, () => {
  const good = () => world(6, [2, 4])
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
    const began = Date.now()
    const run = start(t, { ...good(), hang: 'commits' }, { limit: 5 })
    assert.deepEqual(await run.done, { status: 1, reply: { ok: false, reason: 'the read of the commits of dev did not end within the 5 s of the command' } })
    assert.ok(Date.now() - began < 20_000, 'it ended long after its limit')
    assert.equal(run.pids().length, 2)
    await until('a process is left', () => run.pids().every(ended))
  })

  test('a signal ends the command and what it started', async t => {
    const run = start(t, { ...good(), hang: 'activity' })
    await until('the stand-in did not start', () => run.pids().length === 2)
    run.child.kill('SIGTERM')
    assert.deepEqual(await run.done, { status: 1, reply: { ok: false, reason: 'stopped by SIGTERM during the read of the releases' } })
    await until('a process is left', () => run.pids().every(ended))
  })
})
