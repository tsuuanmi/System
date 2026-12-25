/**
 * The command as a child process, against a stand-in `gh` and a stand-in gate. Its `PATH` holds that `gh` and `git` alone,
 * so no run reaches the real `gh`.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test, type TestContext } from 'node:test'
import { perform, type Handlers } from '../../api/src/index.ts'
import { serve, socketPath } from '../../api/src/socket.ts'
import { commitTree, git, treeOn } from '../../reports/tests/support/remote.ts'
import { readState, updateState } from '../../work/tests/fixtures/ghstate.ts'

const SUPPORT = join(import.meta.dirname, 'support')
const ENTRY = join(SUPPORT, 'entry.ts')
const BIN = join(import.meta.dirname, '..', 'bin', 'merge.ts')
const APPROVE = join(import.meta.dirname, '..', '..', 'ui', 'bin', 'approve.ts')
/** The lock of the merges is an abstract Unix socket. */
const LINUX = { concurrency: 4, skip: process.platform !== 'linux' && 'merging needs Linux' }

const run = (status: string, conclusion: string | null = null) => [{ id: 1, name: 'check', status, conclusion, check_suite: { id: 1 } }]
const GREEN = run('completed', 'success')
const MET = ['met: the head holds the newest dev', 'met: no conversation is open']
const OUTDATED = `missing: the run of \`check\` tested the join with dev ${'d'.repeat(40)}, which is out of date: since then dev, now ${'e'.repeat(40)}, changed packages/api`
const CONFLICT = `missing: the head conflicts with the newest dev, ${'e'.repeat(40)}`
const head = (number: number) => String(number).padStart(40, 'a')

const merges = { gate: { answer: 'merge', reasons: MET } }
const stale = { gate: { answer: 'not-yet', reasons: [OUTDATED, 'ask: the operator decides'] } }
const asks = { gate: { answer: 'ask', reasons: ['ask: the operator decides'] } }
const lacks = { gate: { answer: 'not-yet', reasons: ['missing: no review Work has read this pull request'] } }
/** Its head is a join with `dev`, on which `check` still runs. */
const joined = { gate: { answer: 'not-yet', reasons: ['missing: the check `check` is in_progress'] }, parents: [{}, {}], checks: run('in_progress') }

/**
 * A checkout that each site copies. A site starts no process: while `execFileSync` holds this process, the Host that a test
 * serves in it answers no command, which waits 30 s for that answer.
 */
const GIT = realpathSync(execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim())
const EMPTY = mkdtempSync(join(tmpdir(), 'system-merge-empty-'))
after(() => rmSync(EMPTY, { recursive: true, force: true }))
execFileSync(GIT, ['init', '--quiet', EMPTY], { env: { HOME: EMPTY } })

function site(t: TestContext, pulls: Record<number, object>, more: object = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-merge-'))
  const [bin, checkout, file] = [join(dir, 'bin'), join(dir, 'a checkout'), join(dir, 'gh.json')]
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${join(SUPPORT, 'gh.ts')}' "$@"\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  symlinkSync(GIT, join(bin, 'git'))
  const cache = process.env.NODE_COMPILE_CACHE
  const env = { HOME: dir, SYSTEM_HOME: join(dir, 'home'), PATH: bin, GH_STATE: file, ...(cache && { NODE_COMPILE_CACHE: cache }) }
  // Merges of one repository wait for each other across the machine, so each test has a repository of its own.
  const repository = `example/system-${randomUUID()}`
  cpSync(EMPTY, checkout, { recursive: true })
  appendFileSync(join(checkout, '.git', 'config'), `[remote "origin"]\n\turl = https://github.com/${repository}.git\n`)
  const all = Object.entries(pulls).map(([number, change]) => [number, {
    number: Number(number), title: 'A change', url: `https://github.com/example/system/pull/${number}`, state: 'OPEN', isDraft: false, isCrossRepository: false,
    baseRefName: 'dev', headRefName: 'topic', headRefOid: head(Number(number)), parents: [{}], checks: GREEN, comments: [], ...change,
  }])
  writeFileSync(file, JSON.stringify({ repository, dev: GREEN, pulls: Object.fromEntries(all), ...more }))
  const lines = (name: string) => (existsSync(name) ? readFileSync(name, 'utf8').split('\n').slice(0, -1) : [])
  t.after(() => {
    for (const pid of lines(`${file}.pids`)) try { process.kill(Number(pid), 'SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  const start = (args: string[], { entry = ENTRY, limits = {}, input = '', started }: { entry?: string; limits?: object; input?: string; started?: (child: ChildProcess) => void } = {}) => new Promise<{ status: number | null; lines: string[]; err: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...args], { cwd: dir, env: { ...env, LIMITS: JSON.stringify(limits) }, timeout: 60_000 })
    let [out, err] = ['', '']
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { err += chunk })
    child.stdin.end(input)
    started?.(child)
    child.on('error', reject)
    child.on('close', status => resolve({ status, lines: out.split('\n').slice(0, -1), err }))
  })
  return {
    dir, repository, checkout, start,
    set: (change: (state: any) => void) => updateState(file, change),
    /** Without and with `--merge`. The checkout is named from where the command runs. */
    dry: (options?: Parameters<typeof start>[1]) => start(['a checkout'], options),
    act: (options?: Parameters<typeof start>[1]) => start(['--merge', 'a checkout'], options),
    pull: (number: number) => readState(file).pulls[number],
    gates: () => lines(`${file}.gate`).map(Number),
    /** Lets a gate that is held answer. */
    release: () => writeFileSync(`${file}.release`, ''),
    /** One entry for each time a run of the command found the lock taken. */
    waits: () => lines(`${file}.waits`),
    pids: () => lines(`${file}.pids`).map(Number),
    /** The calls that change something on GitHub, as `<step> <number>`. */
    writes: () => lines(`${file}.calls`).map(line => JSON.parse(line) as string[]).flatMap(args =>
      args[0] === 'pr' && !['list', 'view'].includes(args[1]!) ? [`${args[1]} ${args[2]}`] : args.includes('PUT') ? [`join ${/pulls\/(\d+)/.exec(args.join(' '))![1]}`] : []),
  }
}
/** The one line of a pull request: what is done with it, and why. */
function of(lines: string[], number: number): string {
  const found = lines.filter(line => line.startsWith(`#${number} `))
  assert.equal(found.length, 1, lines.join('\n'))
  return found[0]!.replace(/^#\d+ [0-9a-f]{40} /, '')
}
const ended = (pid: number) => { try { return /\) [ZX] /.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) } catch { return true } }
async function until(holds: () => boolean, what: string) {
  for (let tries = 0; !holds(); tries++) {
    assert.ok(tries < 1200, what)
    await new Promise(done => setTimeout(done, 50))
  }
}

describe('without --merge', { concurrency: 4 }, () => {
  test('one line for each ready pull request says what would be done and why, one counts the drafts, and nothing is written', async t => {
    const here = site(t, { 3: stale, 4: asks, 5: lacks, 6: { ...merges, isDraft: true }, 7: merges, 8: merges })
    const got = await here.dry()
    assert.equal(got.status, 0, got.err)
    assert.ok(got.lines.includes('1 draft, not touched'), got.lines.join('\n'))
    assert.ok(got.lines.includes(`#7 ${head(7)} merge: the gate answers merge: ${MET.join('; ')}`), got.lines.join('\n'))
    assert.match(of(got.lines, 3), /^wait: #7 goes first.*out of date/)
    assert.match(of(got.lines, 4), /^ask: .*the operator decides$/)
    assert.match(of(got.lines, 5), /^wait: .*no review Work/)
    assert.match(of(got.lines, 8), /^wait: #7 goes first.*the gate answers merge/)
    assert.deepEqual(here.gates(), [3, 4, 5, 7, 8])
    const joins = site(t, { 3: stale, 9: stale })
    const { lines } = await joins.dry()
    assert.match(of(lines, 3), /^join: .*out of date/)
    assert.match(of(lines, 9), /^wait: #3 is joined first/)
    assert.deepEqual([...here.writes(), ...joins.writes()], [])
  })

  test('the command starts the gate of its own release, not one of the checkout', async t => {
    const here = site(t, { 7: merges })
    mkdirSync(join(here.checkout, 'packages', 'gate', 'bin'), { recursive: true })
    writeFileSync(join(here.checkout, 'packages', 'gate', 'bin', 'gate.ts'), `console.log('merge\\npull request #7 at ${head(7)}\\nmet: all')\n`)
    const got = await here.dry({ entry: BIN })
    // The real gate asks the stand-in `gh` for what it does not know.
    assert.match(of(got.lines, 7), /^wait: not judged: the gate gave no answer: gate: .*unexpected gh api --method GET .*pulls\/7/)
    assert.equal(got.status, 1)
  })

  test('the line of the real gate for a run that no longer covers the join with dev makes a join', async t => {
    const here = site(t, { 7: {} })
    const remote = join(here.dir, 'system.git')
    git(remote, ['init', '--quiet', '--bare'])
    const commit = (parents: string[], files: Record<string, string>) => commitTree(remote, treeOn(remote, parents[0], files), parents, 'a commit')
    const tested = commit([], { 'packages/api/src/a.ts': 'a\n', 'packages/api/src/b.ts': 'b\n' })
    const own = commit([tested], { 'packages/api/src/a.ts': 'changed\n' })
    git(remote, ['update-ref', 'refs/heads/dev', commit([tested], { 'packages/api/src/b.ts': 'changed\n' })])
    git(remote, ['update-ref', 'refs/heads/topic', own])
    execFileSync('git', ['-C', here.checkout, 'config', `url.${remote}.insteadOf`, `https://github.com/${here.repository}.git`])
    const real = join(here.dir, 'gate.json')
    writeFileSync(real, JSON.stringify({
      repository: here.repository, remote, pull: { number: 7, state: 'open', html_url: here.pull(7).url, head: { sha: own }, base: { ref: 'dev' } },
      checks: GREEN, statuses: [], threads: [], allows: true,
      logs: { 1: `2026-12-01T00:00:00Z ##[group]Run actions/checkout@v7\n2026-12-01T00:00:00Z HEAD is now at 1a2b3c4 Merge ${own} into ${tested}\n` },
    }))
    here.set(state => { state.pulls[7].headRefOid = own; state.real = real })
    mkdirSync(join(here.dir, 'home'))
    const host = await serve(socketPath(join(here.dir, 'home')), (name, params) => perform({ 'work.list': () => ({ works: [] }) } as Partial<Handlers> as Handlers, name, params))
    t.after(() => host.close())
    const got = await here.dry({ entry: BIN })
    assert.match(of(got.lines, 7), new RegExp(`^join: the gate answers not-yet: missing: .*${tested}`))
    assert.equal(got.status, 0)
  })

  test('a line holds nothing a terminal acts on and has an end, and a list that may not be whole is told', async t => {
    const drafts = Object.fromEntries(Array.from({ length: 999 }, (_, at) => [at + 2, { isDraft: true }]))
    const got = await site(t, { ...drafts, 1: { gate: { answer: 'ask', reasons: [`ask: \u001b[31m${'x'.repeat(5000)}`] } } }).dry()
    assert.match(of(got.lines, 1), /^ask: the gate answers ask: ask: \uFFFD\[31mx+$/)
    assert.ok(got.lines.every(line => line.length <= 1000))
    assert.ok(got.lines.some(line => /^only the newest 1000 open pull requests were read/.test(line)), got.lines.join('\n'))
    assert.equal(got.status, 1)
  })

  test('a call that names no checkout, or more, is refused', async t => {
    for (const args of [[], ['--merge'], ['--dry', 'a checkout'], ['a checkout', '--merge']]) {
      const got = await site(t, {}).start(args)
      assert.deepEqual([got.status, got.lines], [1, []])
      assert.match(got.err, /^usage: /)
    }
  })
})

describe('with --merge', LINUX, () => {
  test('one pull request is merged at the head the gate judged, after a comment with the program, the head and what is met', async t => {
    // The head of 7 moved between the list and the gate.
    const here = site(t, { 7: { ...merges, listed: { headRefOid: 'b'.repeat(40) } }, 8: merges, 3: stale })
    const got = await here.act()
    assert.equal(got.status, 0, got.lines.join('\n') + got.err)
    assert.match(of(got.lines, 7), /^merged: /)
    assert.match(of(got.lines, 8), /^wait: #7 was merged/)
    assert.match(of(got.lines, 3), /^wait: #7 was merged/)
    // The stand-in refuses a merge at another head.
    assert.deepEqual([here.gates(), here.writes()], [[3, 7, 8], ['comment 7', 'merge 7']])
    const [body] = here.pull(7).comments
    for (const part of ['`packages/merge`', `\`${head(7)}\``, `\n\`\`\`text\n${MET.join('\n')}\n\`\`\`\n`]) assert.ok(body.includes(part), body)
  })

  test('what changed after the answer of the gate is not merged, nor joined, and the next one is taken', async t => {
    const moved = 'b'.repeat(40)
    const cases: [object, RegExp][] = [
      [{ headRefOid: moved }, /^wait: the head is now b{40}/], [{ isDraft: true }, /^wait: .* a draft again/], [{ baseRefName: 'main' }, /^wait: .* goes into main/],
      [{ state: 'CLOSED' }, /^wait: the pull request is closed/], [{ state: 'MERGED' }, /^wait: the pull request is merged/],
    ]
    await Promise.all(cases.map(async ([after, why]) => {
      const here = site(t, { 6: { gate: { ...merges.gate, after } }, 7: merges })
      const got = await here.act()
      assert.equal(got.status, 0, got.lines.join('\n'))
      assert.match(of(got.lines, 6), why)
      assert.deepEqual(here.writes(), ['comment 7', 'merge 7'])
      const join = site(t, { 6: { gate: { ...stale.gate, after } }, 7: stale })
      await join.act()
      assert.deepEqual(join.writes(), ['join 7'])
    }))
  })

  test('a pull request that is a draft again after the comment is not merged, and one that someone else merged then is told so', async t => {
    const here = site(t, { 7: { ...merges, onComment: { isDraft: true } } })
    const got = await here.act()
    assert.match(of(got.lines, 7), /^wait: not merged: the pull request is a draft again/)
    assert.deepEqual([got.status, here.writes()], [1, ['comment 7']])
    const other = site(t, { 7: { ...merges, onComment: { state: 'MERGED' } } })
    assert.match(of((await other.act()).lines, 7), /^merged: it was merged already; only the comment was sent/)
    assert.deepEqual(other.writes(), ['comment 7'])
    const elsewhere = site(t, { 7: { ...merges, onComment: { state: 'MERGED', headRefOid: 'b'.repeat(40) } }, 8: merges })
    const { lines } = await elsewhere.act()
    assert.match(of(lines, 7), /^wait: merged, but not as judged: it was merged already, at the head b{40}/)
    assert.match(of(lines, 8), /^wait: #7 was merged/)
  })

  test('nothing is written for a draft, for `ask`, for another base, for another repository, or for an answer that is none', async t => {
    const here = site(t, {
      1: { ...merges, isDraft: true }, 2: asks, 3: { ...merges, baseRefName: 'main' }, 4: { ...merges, isCrossRepository: true },
      5: { gate: { fails: 'no Host answers' } }, 6: { gate: { answer: 'perhaps', reasons: MET } }, 7: { gate: { answer: 'merge', reasons: ['ask: the operator decides'] } },
      8: { gate: { answer: 'merge', reasons: [] } }, 9: merges,
    })
    const got = await here.act()
    assert.match(of(got.lines, 2), /^ask: /)
    assert.match(of(got.lines, 3), /^ask: it goes into main, not dev$/)
    assert.match(of(got.lines, 4), /^ask: it comes from another repository/)
    assert.match(of(got.lines, 5), /^wait: not judged: .*no Host answers/)
    for (const number of [6, 7, 8]) assert.match(of(got.lines, number), /^wait: not judged: the gate /)
    // The run went on, and says that not all was read.
    assert.match(of(got.lines, 9), /^merged: /)
    assert.deepEqual([got.status, here.writes()], [1, ['comment 9', 'merge 9']])
  })

  test('a list that cannot be read, or a checkout that is none, writes nothing and is told', async t => {
    const here = site(t, { 7: merges }, { fail: { list: 'could not reach github.com' } })
    const got = await here.act()
    assert.deepEqual([got.status, here.writes()], [1, []])
    assert.match(got.err, /gh pr list failed: could not reach github\.com/)
    const none = await here.start(['--merge', 'nowhere'])
    assert.equal(none.status, 1)
    assert.match(none.err, /not a repository on github\.com/)
  })

  test('a merge whose outcome is not known is told, and nothing more is merged', async t => {
    const lost = site(t, { 7: merges, 8: merges }, { fail: { merge: 'the answer was lost' } })
    const got = await lost.act()
    assert.match(of(got.lines, 7), /^wait: not merged, as far as is known: .*the answer was lost/)
    assert.match(of(got.lines, 8), /^wait: whether #7 was merged is not known/)
    assert.deepEqual([got.status, lost.writes()], [1, ['comment 7', 'merge 7']])
  })

  test('a head that a run tried is not commented on or merged again, whatever became of it, and holds back no other', async t => {
    const three = async (refusal: string) => {
      const here = site(t, { 7: merges, 8: merges }, { fail: { merge: refusal } })
      const runs = [await here.act(), await here.act(), await here.act()]
      for (const number of [7, 8]) assert.match(of(runs[2]!.lines, number), /^wait: an earlier run tried this head.*a Coordinator looks/)
      assert.deepEqual([runs[2]!.status, here.writes()], [0, ['comment 7', 'merge 7', 'comment 8', 'merge 8']])
      return here
    }
    const [refused] = await Promise.all([three('Pull request is not mergeable: the base branch policy prohibits the merge.'), three('the answer was lost')])
    // A new head is tried again.
    refused.set(state => { state.pulls[7].headRefOid = 'b'.repeat(40); state.fail = {} })
    assert.match(of((await refused.act()).lines, 7), /^merged: /)
    // Neither the words of a stranger nor a Coordinator's quote of the comment are the program's. One of a Coordinator's other account is.
    const [body] = refused.pull(8).comments
    const said = (authorAssociation: string, text = body, viewerDidAuthor = false) => ({ ...merges, comments: [{ body: text.replaceAll(head(8), head(7)), viewerDidAuthor, authorAssociation }] })
    // More than the 4 MiB that a program may print.
    const flood = { ...merges, comments: Array(70).fill(said('NONE', body + 'x'.repeat(64 * 1024)).comments[0]) }
    const cases: [object, string[]][] = [
      [said('NONE'), ['comment 7', 'merge 7']], [said('OWNER', `> ${body}`), ['comment 7', 'merge 7']], [flood, ['comment 7', 'merge 7']],
      [said('COLLABORATOR'), []], [said('NONE', body, true), []],
    ]
    await Promise.all(cases.map(async ([pull, writes]) => {
      const here = site(t, { 7: pull })
      await here.act()
      assert.deepEqual(here.writes(), writes)
    }))
    const unread = site(t, { 7: merges }, { fail: { comments: 'could not reach github.com' } })
    const got = await unread.act()
    assert.match(of(got.lines, 7), /^wait: .*could not reach github\.com/)
    assert.deepEqual([got.status, unread.writes()], [1, []])
  })

  test('a head that a run tried gets no join either, whatever the gate answers, and holds back no join of another', async t => {
    const tried = /^wait: an earlier run tried this head, and a Coordinator looks/
    const here = site(t, { 7: merges, 8: lacks }, { fail: { merge: 'Pull request is not mergeable: the base branch policy prohibits the merge.' } })
    await here.act()
    here.set(state => { for (const number of [7, 8]) state.pulls[number].gate = stale.gate })
    const got = await here.act()
    assert.deepEqual([got.status, here.writes()], [0, ['comment 7', 'merge 7', 'join 8']])
    assert.match(of(got.lines, 7), tried)
    const { comments } = here.pull(7)
    const cases: [Record<number, object>, object, string[]][] = [
      [{ 7: { ...asks, comments } }, {}, []],
      [{ 7: { ...joined, comments }, 8: stale }, {}, ['join 8']],
      [{ 6: merges, 7: { ...merges, comments } }, {}, ['comment 6', 'merge 6']],
      [{ 7: { ...merges, comments } }, { dev: run('completed', 'failure') }, []],
    ]
    await Promise.all(cases.map(async ([pulls, more, writes]) => {
      const one = site(t, pulls, more)
      assert.match(of((await one.act()).lines, 7), tried)
      assert.deepEqual(one.writes(), writes)
    }))
  })

  test('a run that is stopped during a merge or a join names the pull request, and the next run leaves the one it tried', async t => {
    const stopped = async (here: ReturnType<typeof site>) =>
      (await here.act({ started: child => void until(() => here.pids().length === 1, 'gh runs').then(() => child.kill('SIGTERM')) })).lines.at(-1)!
    const merging = site(t, { 6: lacks, 7: merges, 8: merges }, { hang: 'merge' })
    assert.match(await stopped(merging), /^stopped by SIGTERM, during gh pr merge for #7;/)
    merging.set(state => { state.hang = undefined })
    await merging.act()
    assert.deepEqual(merging.writes(), ['comment 7', 'merge 7', 'comment 8', 'merge 8'])
    assert.match(await stopped(site(t, { 6: lacks, 7: stale, 8: lacks }, { hang: 'join' })), /^stopped by SIGTERM, during the join for #7;/)
  })

  test('dev is not joined into a head branch that is main or dev', async t => {
    const here = site(t, { 5: { ...stale, headRefName: 'main' }, 6: { ...stale, headRefName: 'dev' }, 7: stale })
    const got = await here.act()
    assert.match(of(got.lines, 5), /^wait: not joined: its head branch is main/)
    assert.match(of(got.lines, 6), /^wait: not joined: its head branch is dev/)
    assert.deepEqual([got.status, here.writes()], [0, ['join 7']])
  })

  test('only the lowest one that lacks nothing but the join is joined, at its head, and none while a joined one waits for its CI', async t => {
    const here = site(t, { 3: { gate: { answer: 'not-yet', reasons: [OUTDATED, CONFLICT] } }, 4: { gate: { answer: 'not-yet', reasons: [OUTDATED, ...lacks.gate.reasons] } }, 5: stale, 10: stale })
    const first = await here.act()
    assert.equal(first.status, 0, first.lines.join('\n') + first.err)
    assert.match(of(first.lines, 3), /^wait: .*conflicts/)
    assert.match(of(first.lines, 5), /^joined: /)
    assert.match(of(first.lines, 10), /^wait: #5 is joined first/)
    const second = await here.act()
    assert.match(of(second.lines, 10), /^wait: #5 was joined with dev and waits for its CI/)
    assert.deepEqual(here.writes(), ['join 5'])
    // A run that ended, a head that is no join, and a pull request of another repository hold nothing.
    const free = site(t, { 1: { ...joined, checks: run('completed', 'failure') }, 2: { ...joined, parents: [{}] }, 3: { ...joined, isCrossRepository: true }, 10: stale })
    await free.act()
    assert.deepEqual(free.writes(), ['join 10'])
    // One that the gate could not judge still holds, and so does one whose head cannot be read.
    const unjudged = site(t, { 1: { ...joined, gate: { fails: 'no Host answers' } }, 10: stale })
    assert.match(of((await unjudged.act()).lines, 10), /^wait: #1 was joined/)
    const unread = site(t, { 1: joined, 10: stale }, { fail: { commit: 'could not reach github.com' } })
    const got = await unread.act()
    assert.match(of(got.lines, 10), /^wait: .*#1 .*could not reach/)
    assert.deepEqual([got.status, unjudged.writes(), unread.writes()], [1, [], []])
  })

  test('a join that GitHub refuses is named and the next one is joined; one whose outcome is not known is the last', async t => {
    const refused = site(t, { 5: { ...stale, conflict: true }, 10: stale })
    const got = await refused.act()
    assert.match(of(got.lines, 5), /^wait: not joined: .*merge conflict/)
    assert.deepEqual([got.status, refused.writes()], [0, ['join 5', 'join 10']])
    const lost = site(t, { 5: stale, 10: stale }, { fail: { join: 'the answer was lost' } })
    assert.equal((await lost.act()).status, 1)
    assert.deepEqual(lost.writes(), ['join 5'])
  })

  test('while `check` on dev is red, runs, did not run or cannot be read, nothing is merged and nothing joined', async t => {
    const cases: [object, RegExp, number][] = [
      [{ dev: run('completed', 'failure') }, /`check` on dev ended failure/, 0], [{ dev: run('in_progress') }, /`check` on dev is in_progress/, 0],
      [{ dev: [] }, /`check` has not run on the newest dev/, 0], [{ fail: { dev: 'could not reach github.com' } }, /could not reach github\.com/, 1],
    ]
    await Promise.all(cases.map(async ([more, why, status]) => {
      const here = site(t, { 3: stale, 7: merges }, more)
      const got = await here.act()
      assert.ok(got.lines.some(line => line.startsWith('nothing is merged or joined: ') && why.test(line)), got.lines.join('\n'))
      for (const number of [3, 7]) assert.match(of(got.lines, number), new RegExp(`^wait: .*${why.source}`))
      assert.deepEqual([got.status, here.writes()], [status, []])
    }))
    // `dev` moved while the gate ran.
    const here = site(t, { 3: { gate: { ...stale.gate, dev: run('queued') } }, 4: stale })
    assert.match(of((await here.act()).lines, 4), /^wait: `check` on dev is queued/)
    assert.deepEqual(here.writes(), [])
  })

  test('two runs at once merge once', async t => {
    const here = site(t, { 7: { gate: { ...merges.gate, hold: true } }, 8: merges })
    const first = here.act()
    await until(() => here.gates().length === 1, 'the first run holds the lock')
    const second = here.act()
    // Without the lock the second run would reach the gate too.
    await until(() => here.waits().length > 0 || here.gates().length > 1, 'the second run waits for the lock')
    assert.deepEqual(here.gates(), [7])
    here.release()
    const both = await Promise.all([first, second])
    assert.deepEqual(both.map(({ status }) => status), [0, 0])
    assert.deepEqual(here.writes(), ['comment 7', 'merge 7'])
  })

  test('beside `approve.ts`, a run waits for the lock no longer than its limit and writes nothing', async t => {
    const here = site(t, { 7: { gate: { ...merges.gate, hold: true } }, 8: merges })
    const request = { do: 'merge', number: 7, head: head(7), answer: 'merge', reasons: MET }
    const approving = here.start(['--gate', join(SUPPORT, 'gate.ts'), here.checkout], { entry: APPROVE, input: JSON.stringify(request) })
    await until(() => here.gates().length === 1, 'approve.ts holds the lock')
    const got = await here.act({ limits: { lock: 0.5 } })
    assert.equal(got.status, 1)
    assert.match(got.err, /the lock of the merges of this repository was not free after 0\.5 s, and nothing was written/)
    assert.deepEqual([here.gates(), here.writes()], [[7], []])
    here.release()
    assert.equal((await approving).status, 0)
    assert.deepEqual(here.writes(), ['comment 7', 'merge 7'])
  })

  test('a gate that hangs is ended with what it started, and the run goes on or, at a limit of its own, ends', async t => {
    const hangs = { gate: { hang: true } }
    const next = site(t, { 6: hangs, 7: merges })
    const got = await next.act({ limits: { gate: 2 } })
    assert.match(of(got.lines, 6), /^wait: not judged: the gate did not answer within 2 s/)
    assert.match(of(got.lines, 7), /^merged: /)
    const whole = site(t, { 6: hangs, 7: merges })
    const cut = await whole.act({ limits: { total: 3 } })
    assert.match(cut.lines.at(-1)!, /^stopped after 3 s, during the gate for #6;/)
    const told = site(t, { 6: hangs })
    const stopped = await told.act({ started: child => void until(() => told.pids().length === 2, 'the gate runs').then(() => child.kill('SIGTERM')) })
    assert.match(stopped.lines.at(-1)!, /^stopped by SIGTERM, during the gate/)
    // After the time for judging nothing is joined, also when every pull request was judged.
    const late = site(t, { 3: stale, 6: { gate: { ...lacks.gate, delay: 6500 } }, 7: merges })
    const last = site(t, { 3: { gate: { ...stale.gate, delay: 6500 } } })
    const [slow, judged] = await Promise.all([late, last].map(here => here.act({ limits: { pass: 6 } })))
    assert.match(of(slow!.lines, 7), /^wait: not judged: the 6 s for judging were over/)
    for (const { lines } of [slow!, judged!]) assert.match(of(lines, 3), /^wait: the 6 s for judging were over; the gate answers not-yet/)
    assert.deepEqual(last.writes(), [])
    assert.deepEqual([got.status, cut.status, stopped.status, slow!.status, whole.writes(), late.writes()], [1, 1, 1, 1, [], []])
    const pids = [...next.pids(), ...whole.pids(), ...told.pids()]
    assert.equal(pids.length, 6)
    await until(() => pids.every(ended), `still running: ${pids}`)
  })
})
