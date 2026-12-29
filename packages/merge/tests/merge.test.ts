/**
 * The command as a child process, against a stand-in GitHub and a stand-in gate. Its `PATH` holds a `gh` of the test, `git`
 * and what that `gh` needs, so no run reaches the real `gh`.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test, type TestContext } from 'node:test'
import { perform, type Handlers } from '../../api/src/index.ts'
import { serve, socketPath } from '../../api/src/socket.ts'
import { commitTree, git, treeOn } from '../../reports/tests/support/remote.ts'
import { GIT, github } from './support/github.ts'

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
/** What the list says of a head that moved between it and the gate. */
const MOVED = { headRefOid: 'b'.repeat(40) }
/** Its head is a join with `dev`, on which `check` still runs. */
const joined = { gate: { answer: 'not-yet', reasons: ['missing: the check `check` is in_progress'] }, parents: [{}, {}], checks: run('in_progress') }

/** A checkout that each site copies: a `git` for each would hold this process, which answers the calls of the others. */
const EMPTY = mkdtempSync(join(tmpdir(), 'system-merge-empty-'))
after(() => rmSync(EMPTY, { recursive: true, force: true }))
execFileSync(GIT, ['init', '--quiet', EMPTY], { env: { HOME: EMPTY } })

function site(t: TestContext, pulls: Record<number, object>, more: object = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-merge-'))
  const checkout = join(dir, 'a checkout')
  // Merges of one repository wait for each other across the machine, so each test has a repository of its own.
  const repository = `example/system-${randomUUID()}`
  cpSync(EMPTY, checkout, { recursive: true })
  appendFileSync(join(checkout, '.git', 'config'), `[remote "origin"]\n\turl = https://github.com/${repository}.git\n`)
  const all = Object.entries(pulls).map(([number, change]) => [
    number,
    {
      number: Number(number),
      title: 'A change',
      url: `https://github.com/example/system/pull/${number}`,
      state: 'OPEN',
      isDraft: false,
      isCrossRepository: false,
      baseRefName: 'dev',
      headRefName: 'topic',
      headRefOid: head(Number(number)),
      parents: [{}],
      checks: GREEN,
      comments: [],
      ...change,
    },
  ])
  const state = structuredClone({ repository, dev: GREEN, pulls: Object.fromEntries(all), ...more }) as any
  const { env, close, ...hub } = github(dir, state)
  const cache = process.env.NODE_COMPILE_CACHE
  t.after(() => {
    close()
    for (const pid of hub.pids)
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  const start = (
    args: string[],
    { entry = ENTRY, limits = {}, input = '', started }: { entry?: string; limits?: object; input?: string; started?: (child: ChildProcess) => void } = {},
  ) =>
    new Promise<{ status: number | null; lines: string[]; err: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [entry, ...args], {
        cwd: dir,
        timeout: 60_000,
        env: {
          HOME: dir,
          SYSTEM_HOME: join(dir, 'home'),
          GH_STATE: join(dir, 'gate.json'),
          ...env,
          LIMITS: JSON.stringify(limits),
          ...(cache && { NODE_COMPILE_CACHE: cache }),
        },
      })
      let [out, err] = ['', '']
      child.stdout.on('data', (chunk) => {
        out += chunk
      })
      child.stderr.on('data', (chunk) => {
        err += chunk
      })
      child.stdin.end(input)
      started?.(child)
      child.on('error', reject)
      child.on('close', (status) => resolve({ status, lines: out.split('\n').slice(0, -1), err }))
    })
  return {
    dir,
    repository,
    checkout,
    state,
    start,
    ...hub,
    /** Without and with `--merge`. The checkout is named from where the command runs. */
    dry: (options?: Parameters<typeof start>[1]) => start(['a checkout'], options),
    act: (options?: Parameters<typeof start>[1]) => start(['--merge', 'a checkout'], options),
  }
}
/** The one line of a pull request: what is done with it, and why. */
function of(lines: string[], number: number): string {
  const found = lines.filter((line) => line.startsWith(`#${number} `))
  assert.equal(found.length, 1, lines.join('\n'))
  return found[0]!.replace(/^#\d+ [0-9a-f]{40} /, '')
}
const ended = (pid: number) => {
  try {
    return /\) [ZX] /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return true
  }
}
async function until(holds: () => boolean, what: string) {
  for (let tries = 0; !holds(); tries++) {
    assert.ok(tries < 1200, what)
    await new Promise((done) => setTimeout(done, 50))
  }
}

describe('without --merge', { concurrency: 4 }, () => {
  test('one line for each ready pull request says what would be done and why, one counts the drafts, and nothing is written', async (t) => {
    const here = site(t, { 3: stale, 4: asks, 5: lacks, 6: { ...merges, isDraft: true }, 7: merges, 8: merges })
    const joins = site(t, { 3: stale, 9: stale })
    const [got, { lines }] = await Promise.all([here.dry(), joins.dry()])
    assert.equal(got.status, 0, got.err)
    assert.ok(got.lines.includes('1 draft, not touched'), got.lines.join('\n'))
    assert.ok(got.lines.includes(`#7 ${head(7)} merge: the gate answers merge: ${MET.join('; ')}`), got.lines.join('\n'))
    assert.match(of(got.lines, 3), /^wait: #7 goes first.*out of date/)
    assert.match(of(got.lines, 4), /^ask: .*the operator decides$/)
    assert.match(of(got.lines, 5), /^wait: .*no review Work/)
    assert.match(of(got.lines, 8), /^wait: #7 goes first.*the gate answers merge/)
    assert.deepEqual(here.gates, [3, 4, 5, 7, 8])
    assert.match(of(lines, 3), /^join: .*out of date/)
    assert.match(of(lines, 9), /^wait: #3 is joined first/)
    assert.deepEqual([...here.writes, ...joins.writes], [])
  })

  test('the command starts the gate of its own release, not one of the checkout, and its line for a run that no longer covers the join with dev makes a join', async (t) => {
    const here = site(t, { 7: {} })
    mkdirSync(join(here.checkout, 'packages', 'gate', 'bin'), { recursive: true })
    writeFileSync(join(here.checkout, 'packages', 'gate', 'bin', 'gate.ts'), `console.log('merge\\npull request #7 at ${head(7)}\\nmet: all')\n`)
    const remote = join(here.dir, 'system.git')
    git(remote, ['init', '--quiet', '--bare'])
    const commit = (parents: string[], files: Record<string, string>) => commitTree(remote, treeOn(remote, parents[0], files), parents, 'a commit')
    const tested = commit([], { 'packages/api/src/a.ts': 'a\n', 'packages/api/src/b.ts': 'b\n' })
    const own = commit([tested], { 'packages/api/src/a.ts': 'changed\n' })
    git(remote, ['update-ref', 'refs/heads/dev', commit([tested], { 'packages/api/src/b.ts': 'changed\n' })])
    git(remote, ['update-ref', 'refs/heads/topic', own])
    execFileSync('git', ['-C', here.checkout, 'config', `url.${remote}.insteadOf`, `https://github.com/${here.repository}.git`])
    writeFileSync(
      join(here.dir, 'gate.json'),
      JSON.stringify({
        repository: here.repository,
        remote,
        pull: { number: 7, state: 'open', html_url: here.state.pulls[7].url, head: { sha: own }, base: { ref: 'dev' } },
        checks: GREEN,
        statuses: [],
        threads: [],
        allows: true,
        logs: { 1: `2026-12-01T00:00:00Z ##[group]Run actions/checkout@v7\n2026-12-01T00:00:00Z HEAD is now at 1a2b3c4 Merge ${own} into ${tested}\n` },
      }),
    )
    here.state.pulls[7].headRefOid = own
    here.state.real = true
    mkdirSync(join(here.dir, 'home'))
    const host = await serve(socketPath(join(here.dir, 'home')), (name, params) =>
      perform({ 'work.list': () => ({ works: [] }) } as Partial<Handlers> as Handlers, name, params),
    )
    t.after(() => host.close())
    const got = await here.dry({ entry: BIN })
    assert.match(of(got.lines, 7), new RegExp(`^join: the gate answers not-yet: missing: .*${tested}`))
    assert.equal(got.status, 0)
  })

  test('a line holds nothing a terminal acts on and has an end, and a list that may not be whole is told', async (t) => {
    const drafts = Object.fromEntries(Array.from({ length: 999 }, (_, at) => [at + 2, { isDraft: true }]))
    const got = await site(t, { ...drafts, 1: { gate: { answer: 'ask', reasons: [`ask: \u001b[31m${'x'.repeat(5000)}`] } } }).dry()
    assert.match(of(got.lines, 1), /^ask: the gate answers ask: ask: \uFFFD\[31mx+$/)
    assert.ok(got.lines.every((line) => line.length <= 1000))
    assert.ok(
      got.lines.some((line) => /^only the newest 1000 open pull requests were read/.test(line)),
      got.lines.join('\n'),
    )
    assert.equal(got.status, 1)
  })

  test('a call that names no checkout, or more, is refused', async (t) => {
    const here = site(t, {})
    await Promise.all(
      [[], ['--merge'], ['--dry'], ['--dry', 'a checkout'], ['a checkout', '--merge']].map(async (args) => {
        const got = await here.start(args, { entry: BIN })
        assert.deepEqual([args, got.status, got.lines, got.err.slice(0, 7)], [args, 1, [], 'usage: '])
      }),
    )
  })
})

describe('with --merge', LINUX, () => {
  test('one pull request is merged at the head the gate judged, after a comment with the program, the head and what is met', async (t) => {
    const here = site(t, { 7: { ...merges, listed: MOVED }, 8: merges, 3: stale })
    const got = await here.act()
    assert.equal(got.status, 0, got.lines.join('\n') + got.err)
    assert.match(of(got.lines, 7), /^merged: /)
    assert.match(of(got.lines, 8), /^wait: #7 was merged/)
    assert.match(of(got.lines, 3), /^wait: #7 was merged/)
    // The stand-in refuses a merge at another head.
    assert.deepEqual(
      [here.gates, here.writes],
      [
        [3, 7, 8],
        ['comment 7', 'merge 7'],
      ],
    )
    const [{ body }] = here.state.pulls[7].comments
    for (const part of ['`packages/merge`', `\`${head(7)}\``, `\n\`\`\`text\n${MET.join('\n')}\n\`\`\`\n`]) assert.ok(body.includes(part), body)
  })

  test('what changed after the answer of the gate is not merged, nor joined, and the next one is taken', async (t) => {
    const cases: [object, RegExp][] = [
      [{ headRefOid: 'b'.repeat(40) }, /^wait: the head is now b{40}/],
      [{ isDraft: true }, /^wait: .* a draft again/],
      [{ baseRefName: 'main' }, /^wait: .* goes into main/],
      [{ state: 'CLOSED' }, /^wait: the pull request is closed/],
      [{ state: 'MERGED' }, /^wait: the pull request is merged/],
    ]
    await Promise.all(
      [
        { ...merges, writes: ['comment 7', 'merge 7'] },
        { ...stale, writes: ['join 7'] },
      ].map(async ({ gate, writes }) => {
        const here = site(t, { ...cases.map(([after]) => ({ gate: { ...gate, after } })), 7: { gate } })
        const got = await here.act()
        for (const [number, [, why]] of cases.entries()) assert.match(of(got.lines, number), why)
        assert.deepEqual([got.status, here.writes], [0, writes])
      }),
    )
  })

  test('a pull request that is a draft again after the comment is not merged, and one that someone else merged then is told so', async (t) => {
    const here = site(t, { 6: { ...merges, onComment: { isDraft: true } }, 7: { ...merges, onComment: { state: 'MERGED' } } })
    const elsewhere = site(t, { 7: { ...merges, onComment: { state: 'MERGED', headRefOid: 'b'.repeat(40) } }, 8: merges })
    const [got, { lines }] = await Promise.all([here.act(), elsewhere.act()])
    assert.match(of(got.lines, 6), /^wait: not merged: the pull request is a draft again/)
    assert.match(of(got.lines, 7), /^merged: it was merged already; only the comment was sent/)
    assert.deepEqual([got.status, here.writes], [1, ['comment 6', 'comment 7']])
    assert.match(of(lines, 7), /^wait: merged, but not as judged: it was merged already, at the head b{40}/)
    assert.match(of(lines, 8), /^wait: #7 was merged/)
  })

  test('nothing is written for a draft, for `ask`, for another base, for another repository, or for an answer that is none', async (t) => {
    const here = site(t, {
      1: { ...merges, isDraft: true },
      2: asks,
      3: { ...merges, baseRefName: 'main' },
      4: { ...merges, isCrossRepository: true },
      5: { gate: { fails: 'no Host answers' } },
      6: { gate: { answer: 'perhaps', reasons: MET } },
      7: { gate: { answer: 'merge', reasons: ['ask: the operator decides'] } },
      8: { gate: { answer: 'merge', reasons: [] } },
      9: merges,
    })
    const got = await here.act()
    assert.match(of(got.lines, 2), /^ask: /)
    assert.match(of(got.lines, 3), /^ask: it goes into main, not dev$/)
    assert.match(of(got.lines, 4), /^ask: it comes from another repository/)
    assert.match(of(got.lines, 5), /^wait: not judged: .*no Host answers/)
    for (const number of [6, 7, 8]) assert.match(of(got.lines, number), /^wait: not judged: the gate /)
    // The run went on, and says that not all was read.
    assert.match(of(got.lines, 9), /^merged: /)
    assert.deepEqual([got.status, here.writes], [1, ['comment 9', 'merge 9']])
  })

  test('a list that cannot be read, or a checkout that is none, writes nothing and is told', async (t) => {
    const here = site(t, { 7: merges }, { fail: { list: 'could not reach github.com' } })
    const [got, none] = await Promise.all([here.act(), here.start(['--merge', 'nowhere'])])
    assert.deepEqual([got.status, here.writes], [1, []])
    assert.match(got.err, /gh pr list failed: could not reach github\.com/)
    assert.equal(none.status, 1)
    assert.match(none.err, /not a repository on github\.com/)
  })

  test('a head that a run tried is not commented on, merged or joined again, whatever became of it and whatever the gate answers, and holds back no other', async (t) => {
    const tried = /^wait: an earlier run tried this head, and a Coordinator looks/
    const all = ['comment 7', 'merge 7', 'comment 8', 'merge 8']
    const left = async (here: ReturnType<typeof site>) => {
      const got = await here.act()
      for (const number of [7, 8]) assert.match(of(got.lines, number), tried)
      assert.deepEqual([got.status, here.writes], [0, all])
    }
    const refused = site(t, { 7: merges, 8: merges }, { fail: { merge: 'Pull request is not mergeable: the base branch policy prohibits the merge.' } })
    const lost = site(t, { 7: merges, 8: merges }, { fail: { merge: 'the answer was lost' } })
    await Promise.all(
      [refused, lost].map(async (here) => {
        const got = await here.act()
        assert.equal(got.status, 1)
        if (here === lost) {
          // Nothing more is merged while the outcome is not known.
          assert.match(of(got.lines, 7), /^wait: not merged, as far as is known: .*the answer was lost/)
          assert.match(of(got.lines, 8), /^wait: whether #7 was merged is not known/)
          assert.deepEqual(here.writes, all.slice(0, 2))
          await here.act()
        }
        await left(here)
      }),
    )
    const [{ body }] = refused.state.pulls[8].comments
    /** The comments of a pull request, one of them with the program's words for its head. */
    const said = (number: number, authorAssociation = 'OWNER', { before = '', after = '', viewerDidAuthor = false } = {}) => ({
      comments: [{ body: before + body.replaceAll(head(8), head(number)) + after, viewerDidAuthor, authorAssociation }],
    })

    // Neither the words of a stranger, also more than the 4 MiB that a program may print, nor a Coordinator's quote of the
    // comment are the program's. One of a Coordinator's other account is.
    const strangers = {
      1: said(1, 'NONE'),
      2: said(2, 'OWNER', { before: '> ' }),
      3: { comments: Array(70).fill(said(3, 'NONE', { after: 'x'.repeat(64 * 1024) }).comments[0]) },
    }
    const own = { 4: said(4, 'COLLABORATOR'), 5: said(5, 'NONE', { viewerDidAuthor: true }), 6: said(6, 'MEMBER'), 7: { ...said(7), listed: MOVED } }
    const authors = site(t, Object.fromEntries(Object.entries({ ...strangers, ...own }).map(([number, one]) => [number, { ...merges, ...one }])))
    const answers = site(t, { 1: { ...asks, ...said(1) }, 2: { ...stale, ...said(2) }, 3: { ...joined, ...said(3) }, 4: stale })
    const red = site(t, { 7: { ...merges, ...said(7) } }, { dev: run('completed', 'failure') })
    const unread = site(t, { 7: merges }, { fail: { comments: 'could not reach github.com' } })
    // A new head is tried again.
    refused.state.pulls[7].headRefOid = 'b'.repeat(40)
    refused.state.fail = {}
    const [anew, heard, any, stopped, unheard] = await Promise.all([refused, authors, answers, red, unread].map((here) => here.act()))
    assert.match(of(anew!.lines, 7), /^merged: /)
    assert.match(of(heard!.lines, 1), /^merged: /)
    for (const number of [2, 3]) assert.match(of(heard!.lines, number), /^wait: #1 was merged/)
    for (const number of [4, 5, 6, 7]) assert.match(of(heard!.lines, number), tried)
    assert.deepEqual(authors.writes, ['comment 1', 'merge 1'])
    for (const number of [1, 2, 3]) assert.match(of(any!.lines, number), tried)
    assert.deepEqual([any!.status, answers.writes], [0, ['join 4']])
    assert.match(of(stopped!.lines, 7), tried)
    assert.deepEqual(red.writes, [])
    assert.match(of(unheard!.lines, 7), /^wait: .*could not reach github\.com/)
    assert.deepEqual([unheard!.status, unread.writes], [1, []])
  })

  test('a run that is stopped during a merge or a join names the pull request, and the next run leaves the one it tried', async (t) => {
    const stopped = async (here: ReturnType<typeof site>) =>
      (await here.act({ started: (child) => void until(() => here.pids.length === 1, 'gh runs').then(() => child.kill('SIGTERM')) })).lines.at(-1)!
    const merging = site(t, { 6: lacks, 7: merges, 8: merges }, { hang: 'merge' })
    const [merge, join] = await Promise.all([merging, site(t, { 6: lacks, 7: stale, 8: lacks }, { hang: 'join' })].map(stopped))
    assert.match(merge!, /^stopped by SIGTERM, during gh pr merge for #7;/)
    assert.match(join!, /^stopped by SIGTERM, during the join for #7;/)
    merging.state.hang = undefined
    await merging.act()
    assert.deepEqual(merging.writes, ['comment 7', 'merge 7', 'comment 8', 'merge 8'])
  })

  test('only the lowest one that lacks nothing but the join and that GitHub does not refuse is joined, at its head, and none while a joined one waits for its CI', async (t) => {
    const here = site(t, {
      // A run that ended, a head that is no join, and a pull request of another repository hold nothing.
      1: { ...joined, checks: run('completed', 'failure') },
      2: { ...joined, parents: [{}] },
      3: { ...joined, isCrossRepository: true },
      4: { gate: { answer: 'not-yet', reasons: [OUTDATED, CONFLICT] } },
      5: { gate: { answer: 'not-yet', reasons: [OUTDATED, ...lacks.gate.reasons] } },
      6: { ...stale, headRefName: 'main' },
      7: { ...stale, headRefName: 'dev' },
      8: { ...stale, conflict: true },
      9: { ...stale, listed: MOVED },
      10: stale,
    })
    // One that the gate could not judge still holds, and so does one whose head cannot be read.
    const unjudged = site(t, { 1: { ...joined, gate: { fails: 'no Host answers' } }, 10: stale })
    const unread = site(t, { 1: joined, 10: stale }, { fail: { commit: 'could not reach github.com' } })
    // One whose outcome is not known is the last.
    const lost = site(t, { 5: stale, 10: stale }, { fail: { join: 'the answer was lost' } })
    const [first, held, blind, last] = await Promise.all([here, unjudged, unread, lost].map((one) => one.act()))
    assert.equal(first!.status, 0, first!.lines.join('\n') + first!.err)
    assert.match(of(first!.lines, 4), /^wait: .*conflicts/)
    assert.match(of(first!.lines, 6), /^wait: not joined: its head branch is main/)
    assert.match(of(first!.lines, 7), /^wait: not joined: its head branch is dev/)
    assert.match(of(first!.lines, 8), /^wait: not joined: .*merge conflict/)
    assert.match(of(first!.lines, 9), /^joined: /)
    assert.match(of(first!.lines, 10), /^wait: #9 is joined first/)
    assert.match(of(held!.lines, 10), /^wait: #1 was joined/)
    assert.match(of(blind!.lines, 10), /^wait: .*#1 .*could not reach/)
    assert.deepEqual([blind!.status, unjudged.writes, unread.writes], [1, [], []])
    assert.deepEqual([last!.status, lost.writes], [1, ['join 5']])
    const second = await here.act()
    assert.match(of(second.lines, 10), /^wait: #9 was joined with dev and waits for its CI/)
    assert.deepEqual(here.writes, ['join 8', 'join 9'])
  })

  test('while `check` on dev is red, runs, did not run or cannot be read, nothing is merged and nothing joined', async (t) => {
    const cases: [object, RegExp, number][] = [
      [{ dev: run('completed', 'failure') }, /`check` on dev ended failure/, 0],
      [{ dev: run('in_progress') }, /`check` on dev is in_progress/, 0],
      [{ dev: [] }, /`check` has not run on the newest dev/, 0],
      [{ fail: { dev: 'could not reach github.com' } }, /could not reach github\.com/, 1],
    ]
    // `dev` moved while the gate ran.
    const moved = site(t, { 3: { gate: { ...stale.gate, dev: run('queued') } }, 4: stale })
    const [late] = await Promise.all([
      moved.act(),
      ...cases.map(async ([more, why, status]) => {
        const here = site(t, { 3: stale, 7: merges }, more)
        const got = await here.act()
        assert.ok(
          got.lines.some((line) => line.startsWith('nothing is merged or joined: ') && why.test(line)),
          `${why}: ${got.lines.join('\n')}`,
        )
        for (const number of [3, 7]) assert.match(of(got.lines, number), new RegExp(`^wait: .*${why.source}`))
        assert.deepEqual([got.status, here.writes], [status, []], String(why))
      }),
    ])
    assert.match(of(late.lines, 4), /^wait: `check` on dev is queued/)
    assert.deepEqual(moved.writes, [])
  })

  test('two runs at once merge once', async (t) => {
    const here = site(t, { 7: { gate: { ...merges.gate, hold: true } }, 8: merges })
    const first = here.act()
    await until(() => here.gates.length === 1, 'the first run holds the lock')
    const second = here.act()
    // Without the lock the second run would reach the gate too.
    await until(() => here.waits().length > 0 || here.gates.length > 1, 'the second run waits for the lock')
    assert.deepEqual(here.gates, [7])
    here.release()
    const both = await Promise.all([first, second])
    assert.deepEqual(
      both.map(({ status }) => status),
      [0, 0],
    )
    assert.deepEqual(here.writes, ['comment 7', 'merge 7'])
  })

  test('beside `approve.ts`, a run waits for the lock no longer than its limit and writes nothing', async (t) => {
    const here = site(t, { 7: { gate: { ...merges.gate, hold: true } }, 8: merges })
    const request = { do: 'merge', number: 7, head: head(7), answer: 'merge', reasons: MET }
    const approving = here.start(['--gate', join(SUPPORT, 'gate.mjs'), here.checkout], { entry: APPROVE, input: JSON.stringify(request) })
    await until(() => here.gates.length === 1, 'approve.ts holds the lock')
    const got = await here.act({ limits: { lock: 0.5 } })
    assert.equal(got.status, 1)
    assert.match(got.err, /the lock of the merges of this repository was not free after 0\.5 s, and nothing was written/)
    assert.deepEqual([here.gates, here.writes], [[7], []])
    here.release()
    assert.equal((await approving).status, 0)
    assert.deepEqual(here.writes, ['comment 7', 'merge 7'])
  })

  test('a gate that hangs is ended with what it started, and the run goes on or, at a limit of its own, ends', async (t) => {
    const hangs = { gate: { hang: true } }
    const next = site(t, { 6: hangs, 7: merges })
    const whole = site(t, { 6: hangs, 7: merges })
    const told = site(t, { 6: hangs })
    // One after the other: the limits are short.
    const got = await next.act({ limits: { gate: 2 } })
    const cut = await whole.act({ limits: { total: 3 } })
    const stopped = await told.act({ started: (child) => void until(() => told.pids.length === 2, 'the gate runs').then(() => child.kill('SIGTERM')) })
    // After the time for judging nothing is joined, also when every pull request was judged.
    const late = site(t, { 3: stale, 6: { gate: { ...lacks.gate, delay: 6500 } }, 7: merges })
    const last = site(t, { 3: { gate: { ...stale.gate, delay: 6500 } } })
    const [slow, judged] = await Promise.all([late.act({ limits: { pass: 6 } }), last.act({ limits: { pass: 6 } })])
    assert.match(of(got.lines, 6), /^wait: not judged: the gate did not answer within 2 s/)
    assert.match(of(got.lines, 7), /^merged: /)
    assert.match(cut.lines.at(-1)!, /^stopped after 3 s, during the gate for #6;/)
    assert.match(stopped.lines.at(-1)!, /^stopped by SIGTERM, during the gate/)
    assert.match(of(slow.lines, 7), /^wait: not judged: the 6 s for judging were over/)
    for (const { lines } of [slow, judged]) assert.match(of(lines, 3), /^wait: the 6 s for judging were over; the gate answers not-yet/)
    assert.deepEqual([got.status, cut.status, stopped.status, slow.status, whole.writes, late.writes, last.writes], [1, 1, 1, 1, [], [], []])
    const pids = [...next.pids, ...whole.pids, ...told.pids]
    assert.equal(pids.length, 6)
    await until(() => pids.every(ended), `still running: ${pids}`)
  })
})
