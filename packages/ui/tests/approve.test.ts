/**
 * The command that merges what the operator approved, as a child process, against a stand-in `gh` and a stand-in gate. Its
 * `PATH` holds that `gh` and `git` alone, so no run reaches the real `gh`.
 */
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { readState, updateState } from '../../work/tests/fixtures/ghstate.ts'
import { approvals } from '../src/approve-button.ts'
import { SECONDS } from '../src/approve.ts'

const ENTRY = join(import.meta.dirname, '..', 'bin', 'approve.ts')
const GH = join(import.meta.dirname, 'support', 'approve-gh.ts')
const GATE = join(import.meta.dirname, 'support', 'approve-gate.ts')
/** A bound for a run that hangs. */
const LIMIT = 2 * 60_000
/** The lock of a merge is an abstract Unix socket, and a process is looked up in `/proc`. */
const LINUX = { concurrency: true, skip: process.platform !== 'linux' && 'merging needs Linux' }
const URL = 'https://github.com/example/system/pull/7'
const HEAD = 'a'.repeat(40)
const LINE = 2 * 1024 * 1024
const OTHER = 'b'.repeat(40)
const READ = { do: 'read', number: 7 }
/** What the operator was shown is what the stand-in gate answers unless a test says otherwise. */
const MERGE = { do: 'merge', number: 7, head: HEAD, answer: 'ask', reasons: ['ask: the operator decides'] }
const passed = (id = 1, suite = id) => ({ id, name: 'check', status: 'completed', conclusion: 'success', check_suite: { id: suite } })
const going = (id: number, status = 'in_progress') => ({ ...passed(id), status, conclusion: null })
const ended = (id: number, conclusion: string) => ({ ...passed(id), conclusion })

interface State {
  repository: string
  pull: { number: number; title: string; url: string; state: string; isDraft: boolean; baseRefName: string; headRefOid: string; mergeCommit?: { oid: string } | null }
  checks: { id: number; name: string; status: string; conclusion: string | null; check_suite: { id: number } }[]
  /** The runs of `check` on each commit of `dev` before the newest, the last one first. */
  older?: State['checks'][]
  /** The head that the command looks for in its own comments. */
  approved: string
  comments: string[]
  gate: { answer: string; reasons: string[]; head?: string; delay?: number; move?: string; merges?: boolean; closes?: boolean; fails?: string; hang?: boolean; leaves?: boolean; floods?: boolean; escapes?: boolean; number?: number; status?: number }
  hang?: string
  fail?: string
  /** What `gh` says of the call that `fail` names. */
  error?: string
  lost?: string
  dies?: string
  /** What changes of the pull request as it is marked ready, and as the merge call arrives. */
  onReady?: Partial<State['pull']>
  onChecks?: Partial<State['pull']>
  onMerge?: Partial<State['pull']>
  onComment?: Partial<State['pull']>
  /** What changes of the pull request as the call that `fail` names fails. */
  onFail?: Partial<State['pull']>
  /** Whether the lock of the merges was held as the undo arrived. */
  locked?: boolean
  /** `gh pr merge` succeeds and merges nothing, as into a merge queue. */
  queued?: boolean
  /** How many reads of the merged pull request fail before one answers. */
  unread?: number
}

interface Run { status: number | null; reply: Record<string, any>; out: string; err: string }

/**
 * A checkout that each site copies. A site starts no process: the tests of a suite all begin at once, and while `execFileSync`
 * holds this process for one after the other, no command that runs already gets the end of its request, which it waits 30 s for.
 */
const GIT = realpathSync(execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim())
const EMPTY = mkdtempSync(join(tmpdir(), 'system-approve-empty-'))
after(() => rmSync(EMPTY, { recursive: true, force: true }))
execFileSync(GIT, ['init', '--quiet', EMPTY], { env: { HOME: EMPTY } })

function site(t: { after(fn: () => void): unknown }, change: (state: State) => void = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-approve-'))
  const [bin, checkout, file] = [join(dir, 'bin'), join(dir, 'a checkout'), join(dir, 'gh.json')]
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${GH}' "$@"\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  symlinkSync(GIT, join(bin, 'git'))
  const cache = process.env.NODE_COMPILE_CACHE
  const env = { HOME: dir, PATH: bin, GH_STATE: file, ...(cache && { NODE_COMPILE_CACHE: cache }) }
  // Merges of one repository wait for each other across the machine, so each test has a repository of its own.
  const repository = `example/system-${randomUUID()}`
  cpSync(EMPTY, checkout, { recursive: true })
  appendFileSync(join(checkout, '.git', 'config'), `[remote "origin"]\n\turl = https://github.com/${repository}.git\n`)
  const state: State = {
    repository,
    pull: { number: 7, title: 'A change', url: URL, state: 'OPEN', isDraft: true, baseRefName: 'dev', headRefOid: HEAD },
    checks: [passed()],
    approved: HEAD,
    comments: [],
    gate: { answer: 'ask', reasons: ['ask: the operator decides'] },
  }
  change(state)
  writeFileSync(file, JSON.stringify(state))
  const lines = (name: string) => (existsSync(name) ? readFileSync(name, 'utf8').split('\n').slice(0, -1) : [])
  t.after(() => {
    for (const pid of lines(`${file}.pids`)) try { process.kill(Number(pid), 'SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  })

  const start = (input: string | object, { args = [], limit, more = {}, files, from = checkout }: { args?: string[]; limit?: number; more?: Record<string, string>; files?: number; from?: string } = {}) => {
    const command = [process.execPath, ENTRY, '--gate', GATE, ...(limit ? ['--limit', String(limit)] : []), from, ...args]
    // `files` is the most file descriptors the command may have.
    const [program = '', ...rest] = files ? ['/bin/sh', '-c', `ulimit -n ${files} && exec "$0" "$@"`, ...command] : command
    const child = spawn(program, rest, { env: { ...env, ...more }, timeout: LIMIT })
    let out = ''
    let err = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { err += chunk })
    // The command stops reading a line that is too long, and may close its input before all of it is written.
    child.stdin.on('error', () => {})
    child.stdin.end(typeof input === 'string' ? input : `${JSON.stringify(input)}\n`)
    const done = new Promise<Run>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', status => {
        const found = out.trimEnd().split('\n')
        if (found.length !== 1 || !found[0]) return reject(new Error(`not one line: ${out}\n${err}`))
        resolve({ status, reply: JSON.parse(found[0]), out, err })
      })
    })
    return { child, done }
  }
  const calls = () => lines(`${file}.calls`).map(line => JSON.parse(line) as string[])
  return {
    dir, checkout, file, start, calls,
    run: (input: string | object = MERGE, options?: Parameters<typeof start>[1]) => start(input, options).done,
    state: (): State => readState(file),
    set: (change: (state: State) => void) => updateState(file, change),
    /** The calls that change something on GitHub, by their verb. */
    writes: () => calls().flatMap(args => args[0] === 'pr' && ['ready', 'merge', 'comment'].includes(args[1]!) ? [args.includes('--undo') ? 'undo' : args[1]!] : []),
    /** When each read of the merged pull request failed. */
    unread: () => lines(`${file}.unread`).map(Number),
    gates: () => lines(`${file}.gate`).map(line => JSON.parse(line) as { args: string[]; cwd: string }),
    pids: () => lines(`${file}.pids`).map(Number),
  }
}
type Site = ReturnType<typeof site>

/** Whether the process is gone, or ended and not yet collected by its parent. */
function isGone(pid: number): boolean {
  try {
    return /\) [ZX] /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return true
  }
}
/** Waits until the command has started `gh` or the gate and what that leaves running. A command that ends without is red. */
async function working(here: Site, { child }: ReturnType<Site['start']>): Promise<void> {
  while (here.pids().length < 2 && child.exitCode === null && child.signalCode === null) await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(here.pids().length, 2, 'the command ended before it started what the test is about')
}
async function allEnded(here: Site, count: number): Promise<void> {
  const pids = here.pids()
  assert.equal(pids.length, count, 'the stand-in started what the test is about')
  for (let tries = 0; !pids.every(isGone); tries++) {
    assert.ok(tries < 100, `still running: ${pids.filter(pid => !isGone(pid))}`)
    await new Promise(done => setTimeout(done, 50))
  }
}

/** The command ends with this and merges nothing: nothing on GitHub was changed. */
async function refused(here: Site, reason: RegExp, input: object = MERGE, options?: Parameters<Site['run']>[1]): Promise<Run> {
  const got = await here.run(input, options)
  assert.equal(got.status, 1, got.out + got.err)
  assert.equal(got.reply.ok, false, got.out)
  assert.equal(got.reply.merged, false, got.out)
  assert.match(got.reply.reason, reason)
  assert.deepEqual(here.writes(), [])
  return got
}

describe('read', { concurrency: true }, () => {
  test('a pull request that is merged or closed is told so, with its commit, and the gate is not run', async t => {
    // A commit that GitHub names for one that was not merged is not what its merge made.
    for (const [state, merged, into, commit] of [['MERGED', true, 'dev', OTHER], ['MERGED', true, 'release', OTHER], ['CLOSED', false, 'dev', undefined]] as const) {
      const here = site(t, now => Object.assign(now.pull, { state, baseRefName: into, mergeCommit: { oid: OTHER } }))
      const got = await here.run(READ)
      // The answer and reason are for a dashboard that knows no `closed`.
      assert.deepEqual(got.reply, { ok: true, number: 7, title: 'A change', head: HEAD, url: URL, answer: 'not-yet', reasons: ['missing: the pull request is closed'], closed: { merged, into, ...(commit ? { commit } : {}) } }, got.err)
      assert.deepEqual(here.gates(), [])
    }
  })

  test('a pull request that is merged or closed while the gate runs is told so, whatever the gate answers', async t => {
    await Promise.all([{ merges: true }, { closes: true }, { closes: true, answer: 'not-yet' }, { merges: true, move: OTHER }, { closes: true, fails: 'it is gone' }].map(async gate => {
      const here = site(t, state => { Object.assign(state.gate, gate); state.pull.mergeCommit = { oid: OTHER } })
      const got = await here.run(READ)
      assert.deepEqual([got.status, got.reply.answer, got.reply.reasons, got.reply.closed], [0, 'not-yet', ['missing: the pull request is closed'], 'merges' in gate ? { merged: true, into: 'dev', commit: OTHER } : { merged: false, into: 'dev' }], got.out)
      assert.equal(here.gates().length, 1)
    }))
    // Of one that is still open, a gate that failed is told as that.
    const open = await site(t, state => { state.gate.fails = 'it is gone' }).run(READ)
    assert.deepEqual([open.status, open.reply.ok, open.reply.closed], [1, false, undefined])
    assert.match(open.reply.reason, /the gate gave no answer: gate: it is gone/)
  })

  test('it gives the title, head, address, the answer and reasons of the gate, and whether it is no draft, and writes nothing', async t => {
    const here = site(t)
    const got = await here.run(READ)
    assert.deepEqual([got.status, got.reply], [0, { ok: true, number: 7, title: 'A change', head: HEAD, url: URL, answer: 'ask', reasons: ['ask: the operator decides'] }], got.err)
    assert.deepEqual(here.writes(), [])
    assert.deepEqual(here.gates(), [{ args: ['7'], cwd: realpathSync(here.checkout) }])
    // As it is when the gate has answered.
    here.set(state => { state.gate.delay = 2000 })
    const late = here.start(READ)
    while (here.gates().length < 2) await new Promise(resolve => setTimeout(resolve, 20))
    here.set(state => { state.pull.isDraft = false })
    assert.equal((await late.done).reply.ready, true)
  })

  test('`not-yet` is told as an answer, with every one of many reasons', async t => {
    // More than a pipe holds at once.
    const reasons = Array.from({ length: 3000 }, (_, at) => `missing: ${'a long reason '.repeat(5)}${at}`)
    const got = await site(t, state => { state.gate = { answer: 'not-yet', reasons } }).run(READ)
    assert.deepEqual([got.status, got.reply.ok, got.reply.answer, got.reply.reasons], [0, true, 'not-yet', reasons])
  })

  test('a head the gate did not judge is not told', async t => {
    const got = await site(t, state => { state.gate.head = OTHER }).run(READ)
    assert.deepEqual([got.status, got.reply.ok], [1, false])
    assert.match(got.reply.reason, /the head moved/)
    assert.equal(got.reply.answer, undefined)
  })
})

describe('merge', LINUX, () => {
  test('`ask` and `merge` are merged: ready, one comment, then squash with the head as condition', async t => {
    for (const answer of ['ask', 'merge']) {
      const here = site(t, state => { state.gate.answer = answer })
      const got = await here.run()
      assert.deepEqual([got.status, got.reply], [0, { ok: true, number: 7, head: HEAD, url: URL, merged: true }], got.out + got.err)
      assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
      assert.equal(here.state().pull.state, 'MERGED')
      const [body, ...more] = here.state().comments
      assert.deepEqual(more, [])
      assert.match(body!, /^\*\*Dashboard \(approve command\)\*\*\n\nThe operator approved on the dashboard, at \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC, the merge of head `a{40}`\. The approval holds for that head alone\. This comment does not say that the pull request was merged\.\n$/)
    }
  })

  test('a pull request that is ready already, or that someone else marks ready meanwhile, is not marked again, and stays ready when its merge is refused', async t => {
    const here = site(t, state => { state.pull.isDraft = false })
    assert.equal((await here.run()).reply.merged, true)
    assert.deepEqual(here.writes(), ['comment', 'merge'])
    const cases: [(state: State) => void, string[]][] = [
      [state => { state.pull.isDraft = false }, ['comment', 'merge']],
      // The call finds it ready.
      [state => { state.onChecks = { isDraft: false } }, ['ready', 'comment', 'merge']],
    ]
    await Promise.all(cases.map(async ([change, writes]) => {
      const kept = site(t, state => { change(state); state.onMerge = { headRefOid: OTHER } })
      assert.equal((await kept.run()).reply.merged, false)
      assert.deepEqual([kept.writes(), kept.state().pull.isDraft], [writes, false])
    }))
  })

  test('one that was ready at the press and is a draft again merges nothing and is not tried again, whenever that turns up, with that reason', async t => {
    const ready = { ...MERGE, ready: true }
    const cases: [(state: State) => void, RegExp][] = [
      [() => {}, /^the pull request is a draft again$/],
      [state => { state.pull.isDraft = false; state.onChecks = { isDraft: true } }, /^the pull request is a draft again$/],
      [state => { state.pull.isDraft = false; state.onChecks = { isDraft: true }; state.checks = [ended(1, 'failure')] }, /^`check` on dev ended failure; the pull request is a draft again$/],
    ]
    await Promise.all(cases.map(async ([change, reason]) => {
      const here = site(t, change)
      const { reply } = await refused(here, reason, ready)
      assert.equal(reply.later, undefined)
    }))
    const here = site(t, state => { state.pull.isDraft = false })
    assert.equal((await here.run(ready)).reply.merged, true)
  })

  test('a head that is no longer the one named merges nothing', async t => {
    const here = site(t, state => { state.pull.headRefOid = OTHER })
    await refused(here, new RegExp(`the head is ${OTHER}, not ${HEAD}`))
    assert.deepEqual(here.gates(), [])
  })

  test('a head that moves while the gate answers merges nothing', async t => {
    // The gate still names the head it read.
    await refused(site(t, state => { state.gate.head = HEAD; state.gate.move = OTHER }), new RegExp(`the head is ${OTHER}, not ${HEAD}`))
  })

  test('a gate that judged another head merges nothing', async t => {
    await refused(site(t, state => { state.gate.head = OTHER }), /the gate judged the head b{40}/)
  })

  test('a head that moves after the last read is held by the condition of the merge', async t => {
    const here = site(t, state => { state.onMerge = { headRefOid: OTHER } })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.merged], [1, false], got.out)
    assert.match(got.reply.reason, /Head branch was modified/)
    assert.match(got.reply.reason, new RegExp(`the head is now ${OTHER}`))
    assert.match(got.reply.reason, new RegExp(`the approval was written for the earlier head ${HEAD}`))
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge', 'undo'])
    assert.deepEqual([here.state().pull.state, here.state().pull.isDraft], ['OPEN', true])
    // Else the merge program could merge a later head before the undo.
    assert.equal(here.state().locked, true, 'the lock of the merges is held during the undo')
  })

  test('when making it a draft again fails, the answer keeps the first failure and says that it is still ready, unless only the reply was lost', async t => {
    for (const how of ['fail', 'lost'] as const) {
      const here = site(t, state => { state.onMerge = { headRefOid: OTHER }; state[how] = 'undo' })
      const { reply } = await here.run()
      assert.equal(reply.merged, false)
      assert.match(reply.reason, new RegExp(`^gh pr merge failed: Head branch was modified.*earlier head ${HEAD}${how === 'fail' ? '; it is still ready: gh pr ready --undo failed: could not undo' : ''}$`))
      assert.deepEqual([here.writes(), here.state().pull.isDraft], [['ready', 'comment', 'merge', 'undo'], how === 'lost'])
    }
  })

  test('merged by someone else as the undo is sent is told as merged, with the first failure', async t => {
    const here = site(t, state => { state.onMerge = { headRefOid: OTHER }; state.fail = 'undo'; state.onFail = { state: 'MERGED' } })
    const { reply } = await here.run()
    assert.equal(reply.merged, true, reply.reason)
    assert.match(reply.reason, new RegExp(`^it was merged already, at the head ${OTHER}, not ${HEAD}; gh pr merge failed: Head branch was modified`))
    assert.doesNotMatch(reply.reason, /still ready/)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge', 'undo'])
  })

  test('an approval tried again after its merge was refused marks the draft ready again and merges it', async t => {
    const press = { ...MERGE, pressed: new Date().toISOString() }
    const here = site(t, state => { state.fail = 'merge'; state.error = 'GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)' })
    assert.equal((await here.run(press)).reply.merged, false)
    here.set(state => { delete state.fail })
    assert.equal((await here.run(press)).reply.merged, true)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge', 'undo', 'ready', 'merge'])
  })

  test('the approval is on the pull request when the command is killed while the merge call runs', async t => {
    const here = site(t, state => { state.hang = 'merge' })
    const started = here.start(MERGE)
    // It answers nothing.
    const cut = assert.rejects(started.done, /not one line/)
    await working(here, started)
    started.child.kill('SIGKILL')
    await cut
    assert.equal(here.state().pull.state, 'OPEN')
    assert.equal(here.state().comments.length, 1)
    assert.match(here.state().comments[0]!, new RegExp(`the merge of head \`${HEAD}\``))
    // A second press writes a second comment.
    here.set(state => { delete state.hang })
    assert.equal((await here.run()).reply.merged, true)
    assert.equal(here.state().comments.length, 2)
  })

  test('a head that moves after the comment merges nothing, and the reply says which head was approved', async t => {
    const here = site(t, state => { state.onComment = { headRefOid: OTHER } })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, false], got.out)
    assert.equal(got.reply.reason, `the head is ${OTHER}, not ${HEAD}; the approval was written for the earlier head ${HEAD}`)
    assert.deepEqual([here.writes(), here.state().pull.isDraft], [['ready', 'comment', 'undo'], true])
  })

  test('what else stops a merge stops it also when it turns up after the comment', async t => {
    const cases: [NonNullable<State['onComment']>, number, boolean, RegExp][] = [
      [{ state: 'CLOSED' }, 1, false, /^the pull request is closed; `gh pr ready` was sent and is not undone$/],
      [{ state: 'CLOSED', headRefOid: OTHER }, 1, false, new RegExp(`^the pull request is closed; the approval was written for the earlier head ${HEAD}; `)],
      [{ baseRefName: 'main', headRefOid: OTHER }, 1, false, new RegExp(`^the pull request goes into main, not dev; the approval was written for the earlier head ${HEAD}$`)],
      [{ baseRefName: 'main' }, 1, false, /^the pull request goes into main, not dev$/],
      [{ state: 'MERGED' }, 0, true, /^it was merged already; only `gh pr ready` and the comment were sent$/],
      [{ state: 'MERGED', headRefOid: OTHER }, 1, true, new RegExp(`at the head ${OTHER}, not ${HEAD}; .*the approval was written for the earlier head ${HEAD}$`)],
    ]
    await Promise.all(cases.map(async ([change, status, merged, reason]) => {
      const here = site(t, state => { state.onComment = change })
      const got = await here.run()
      assert.deepEqual([got.status, got.reply.merged], [status, merged], got.out)
      assert.match(got.reply.reason, reason)
      // The comment was written, and the answer says so.
      assert.equal(got.reply.recorded, got.reply.ok ? undefined : true, got.out)
      assert.deepEqual(here.writes(), ['ready', 'comment', ...(change.baseRefName ? ['undo'] : [])])
    }))
  })

  test('what turns up while the runs of `check` are read leaves no comment', async t => {
    const cases: [NonNullable<State['onChecks']>, RegExp][] = [
      [{ headRefOid: OTHER }, new RegExp(`^the head is ${OTHER}, not ${HEAD}$`)],
      [{ state: 'CLOSED' }, /^the pull request is closed$/],
    ]
    await Promise.all(cases.map(async ([change, reason]) => {
      const here = site(t, state => { state.pull.isDraft = false; state.onChecks = change })
      await refused(here, reason)
    }))
  })

  test('a base or head that changes between the late read and the merge merges nothing', async t => {
    const cases: [NonNullable<State['onReady']>, RegExp][] = [
      [{ baseRefName: 'main' }, /goes into main, not dev/],
      [{ headRefOid: OTHER }, new RegExp(`the head is ${OTHER}, not ${HEAD}`)],
    ]
    for (const [change, reason] of cases) {
      const here = site(t, state => { state.onReady = change })
      const got = await here.run()
      assert.deepEqual([got.status, got.reply.merged], [1, false], got.out)
      assert.match(got.reply.reason, reason)
      assert.deepEqual([here.writes(), here.state().pull.isDraft], [['ready', 'undo'], true])
    }
    const here = site(t, state => { state.onReady = { state: 'MERGED' } })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.merged], [0, true], got.out)
    assert.match(got.reply.reason, /merged already; only `gh pr ready` was sent/)
    assert.deepEqual(here.writes(), ['ready'])
  })

  test('merged by someone else while the gate runs is told as merged, and nothing is sent, whatever the gate answers', async t => {
    await Promise.all(['not-yet', 'ask', 'merge'].map(async answer => {
      const here = site(t, state => { state.gate.answer = answer; state.gate.merges = true })
      const got = await here.run()
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [0, true, true], got.out)
      assert.match(got.reply.reason, /merged already; nothing was sent/)
      assert.deepEqual(here.writes(), [])

      const moved = site(t, state => { state.gate.answer = answer; state.gate.merges = true; state.gate.move = OTHER })
      const other = await moved.run()
      assert.deepEqual([other.status, other.reply.ok, other.reply.merged], [1, false, true], other.out)
      assert.match(other.reply.reason, new RegExp(`at the head ${OTHER}, not ${HEAD}`))
      assert.deepEqual(moved.writes(), [])
    }))
  })

  test('a pull request merged while the runs of `check` are read is told as merged, also when they are red', async t => {
    const here = site(t, state => { state.onChecks = { state: 'MERGED' }; state.checks = [{ ...passed(), conclusion: 'failure' }] })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [0, true, true], got.out)
    assert.deepEqual(here.writes(), [])
  })

  test('a merge call that does not merge is `false` when GitHub clearly refused it or the pull request is closed, else unknown', async t => {
    const cases: [(state: State) => void, false | 'unknown', RegExp?][] = [
      [state => { state.fail = 'merge'; state.error = 'HTTP 502: 502 Bad Gateway (https://api.github.com/graphql)' }, 'unknown'],
      [state => { state.fail = 'merge'; state.error = 'GraphQL: Something went wrong while executing your query. (mergePullRequest)' }, 'unknown'],
      [state => { state.fail = 'merge'; state.error = 'Post "https://api.github.com/graphql": read: connection reset by peer' }, 'unknown'],
      // It succeeds and merges nothing.
      [state => { state.queued = true }, 'unknown', /gh pr merge ended without a failure; GitHub, read after it, does not say.*may still be merged; `gh pr ready` was sent and is not undone$/],
      [state => { state.fail = 'merge'; state.error = 'GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)' }, false],
      [state => { state.fail = 'merge'; state.error = 'X Pull request example/system#7 is not mergeable: the base branch policy prohibits the merge.' }, false],
      [state => { state.fail = 'merge'; state.error = 'GraphQL: Pull Request is still a draft (mergePullRequest)'; state.onFail = { isDraft: true } }, false],
      // Closed by someone else while the call failed: it cannot go through any more.
      [state => { state.fail = 'merge'; state.error = 'HTTP 502: 502 Bad Gateway (https://api.github.com/graphql)'; state.onFail = { state: 'CLOSED' } }, false],
    ]
    await Promise.all(cases.map(async ([change, merged, reason]) => {
      const here = site(t, change)
      const got = await here.run()
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, merged], got.out)
      if (reason) assert.match(got.reply.reason, reason)
      // One that is closed, or that someone else made a draft, needs no undo.
      const undone = merged === false && !here.state().onFail
      assert.deepEqual(here.writes(), ['ready', 'comment', 'merge', ...(undone ? ['undo'] : [])])
      assert.deepEqual([here.state().pull.state, here.state().pull.isDraft], [here.state().onFail?.state ?? 'OPEN', undone || !!here.state().onFail?.isDraft])
    }))
  })

  test('a merge into another base than `dev` is told so', async t => {
    const here = site(t, state => { state.onMerge = { baseRefName: 'main' } })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, true], got.out)
    assert.match(got.reply.reason, /it was merged into main, not dev/)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
  })

  test('merged at another head as the merge call arrives is not told as this merge', async t => {
    const here = site(t, state => { state.onMerge = { state: 'MERGED', headRefOid: OTHER } })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, true], got.out)
    assert.match(got.reply.reason, new RegExp(`the head is now ${OTHER}; the approval was written for the earlier head ${HEAD}`))
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
  })

  test('a merge call ended by a signal, with the pull request still open, is unknown', async t => {
    const here = site(t, state => { state.dies = 'merge' })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, 'unknown'], got.out)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
  })

  test('`not-yet` merges nothing, tells why and is tried again later, unless the head moved or it holds an `ask:` line that was not shown', async t => {
    const not = (reasons: string[], more: Partial<State['gate']> = {}) => site(t, state => { state.gate = { answer: 'not-yet', reasons, ...more } })
    const got = await refused(not(['missing: a review', ...MERGE.reasons]), /the gate answers not-yet/)
    assert.deepEqual([got.reply.answer, got.reply.reasons, got.reply.later], ['not-yet', ['missing: a review', ...MERGE.reasons], true])
    assert.equal((await refused(not(['missing: a review'], { move: OTHER, head: HEAD }), /the head is b{40}/)).reply.later, undefined)
    assert.equal((await refused(not(['missing: a review'], { head: OTHER }), /the gate judged the head b{40}/)).reply.later, undefined)
    const { reply } = await refused(not(['missing: a review', 'ask: a test was removed']), /^the gate now answers not-yet with what was not shown: ask: a test was removed$/)
    assert.deepEqual([reply.unshown, reply.later], [true, undefined])
  })

  test('a run of `check` on an older `dev` alone stops neither a read nor a merge, also when its line came or changed after the press; any other line does', async t => {
    const outdated = (dev: string) => `missing: the run of \`check\` tested the join with dev ${'d'.repeat(40)}, which is out of date: since then dev, now ${dev.repeat(40)}, changed packages/a/b.ts`
    const not = (reasons: string[]) => site(t, state => { state.gate = { answer: 'not-yet', reasons } })
    for (const [asks, answer] of [[MERGE.reasons, 'ask'], [[], 'merge']] as const) {
      const reasons = [outdated('e'), ...asks]
      const here = not(reasons)
      const { reply } = await here.run(READ)
      assert.deepEqual([reply.answer, reply.reasons], [answer, reasons])
      // It was shown with an older `dev`, and not at all.
      for (const shown of [[outdated('f'), ...asks], asks]) assert.equal((await not(reasons).run({ ...MERGE, answer, reasons: shown })).reply.merged, true, `${answer} ${shown}`)
    }
    const added = await refused(not([outdated('e'), 'ask: a test was removed']), /^the gate now answers ask with what was not shown: ask: a test was removed$/)
    assert.deepEqual([added.reply.unshown, added.reply.ready], [true, undefined])
    const ready = await refused(site(t, state => { state.pull.isDraft = false; state.gate.reasons = ['ask: a test was removed'] }), /what was not shown/)
    assert.equal(ready.reply.ready, true)
    await refused(site(t, state => { state.gate.reasons = ['note: of another form'] }), /what was not shown: note: of another form$/)
    for (const other of [
      `missing: the head conflicts with the newest dev, ${OTHER}`, 'missing: a review', 'note: of another form', 'missing: the check `check` is in_progress',
      `missing: the head does not hold the newest dev ${OTHER}, and no run of \`check\` that succeeded on it covers the join`,
      `missing: the head does not hold the newest dev ${OTHER}, and which dev the run of \`check\` tested cannot be told: why`,
    ]) for (const reasons of [[outdated('e'), other], [other]]) {
      await refused(not(reasons), /the gate answers not-yet/)
      assert.equal((await not(reasons).run(READ)).reply.answer, 'not-yet', other)
    }
  })

  test('`ask` at the press, where `merge` was shown, merges nothing and names the new reasons', async t => {
    const here = site(t, state => { state.gate = { answer: 'ask', reasons: ['ask: a test was removed', 'ask: a dependency changes'] } })
    const got = await refused(here, /^the gate now answers ask with what was not shown: ask: a test was removed; ask: a dependency changes$/, { ...MERGE, answer: 'merge', reasons: ['met: all of it'] })
    assert.deepEqual([got.reply.answer, got.reply.reasons, got.reply.unshown], ['ask', ['ask: a test was removed', 'ask: a dependency changes'], true])
    // Also where the reasons read the same: it was not shown as one to decide.
    await refused(site(t), /^the gate now answers ask, where merge was shown$/, { ...MERGE, answer: 'merge' })
  })

  test('a reason that was not shown merges nothing; the same in another order, or fewer, merge, and so does `merge`', async t => {
    const shown = { ...MERGE, reasons: ['ask: one', 'ask: two'] }
    const more = site(t, state => { state.gate.reasons = ['ask: two', 'ask: three', 'ask: one'] })
    const got = await refused(more, /^the gate now answers ask with what was not shown: ask: three$/, shown)
    assert.deepEqual([got.reply.reasons, got.reply.unshown], [['ask: two', 'ask: three', 'ask: one'], true])
    // Under `merge` the gate gives what holds, which names the newest dev and changes as it moves: nothing to decide.
    const cases: [string, string[]][] = [['ask', ['ask: two', 'ask: one']], ['ask', ['ask: two']], ['merge', ['met: something new']]]
    await Promise.all(cases.map(async ([answer, reasons]) => {
      const here = site(t, state => { state.gate = { answer, reasons } })
      assert.equal((await here.run(shown)).reply.merged, true, `${answer} ${reasons}`)
    }))
    // The reasons that were shown make the line of a merge longer than 1 KiB.
    assert.equal((await site(t).run({ ...MERGE, reasons: [...MERGE.reasons, 'x'.repeat(2000)] })).reply.merged, true)
  })

  test('a gate that fails merges nothing', async t => {
    const got = await refused(site(t, state => { state.gate.fails = 'no Host answers' }), /the gate gave no answer: gate: no Host answers/)
    assert.equal(got.reply.later, true)
  })

  test('an answer of the gate with another exit status, or about another pull request, is none', async t => {
    await refused(site(t, state => { state.gate = { ...state.gate, answer: 'merge', status: 1 } }), /the gate gave no answer/)
    await refused(site(t, state => { state.gate.number = 8 }), /the gate gave no answer/)
  })

  test('a checkout that is not there, or whose origin is not on GitHub, is told, the state is unknown, and it is tried again later', async t => {
    const here = site(t)
    const git = (...args: string[]) => execFileSync(join(here.dir, 'bin', 'git'), ['-C', here.checkout, ...args], { env: { HOME: here.dir } })
    git('remote', 'set-url', 'origin', 'git@example.com:example/system.git')
    const unread = async (reason: RegExp) => {
      const got = await here.run()
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged, got.reply.later], [1, false, 'unknown', true], got.out)
      assert.match(got.reply.reason, reason)
    }
    await unread(/not a repository on github\.com$/)
    rmSync(here.checkout, { recursive: true })
    await unread(/not a repository on github\.com: .*No such file or directory/)
    assert.deepEqual(here.calls(), [])
  })

  test('a lock that cannot be made is tried again later; a system without the lock of Linux merges nothing, and still reads', async t => {
    const spent = `import { Server } from 'node:net'
      Server.prototype.listen = function () { process.nextTick(() => this.emit('error', Object.assign(new Error('listen EMFILE'), { code: 'EMFILE' }))); return this }`
    const { reply } = await refused(site(t), /^listen EMFILE$/, MERGE, { more: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(spent)}` } })
    assert.equal(reply.later, true)
    const here = site(t)
    const more = { NODE_OPTIONS: '--import=data:text/javascript,Object.defineProperty(process,%22platform%22,{value:%22darwin%22})' }
    const got = await here.run(MERGE, { more })
    assert.deepEqual([got.status, got.reply.merged, got.reply.later], [1, false, undefined], got.out)
    assert.match(got.reply.reason, /merging needs Linux; this is darwin/)
    assert.deepEqual(here.writes(), [])
    assert.equal((await here.run(READ, { more })).reply.ok, true)
  })

  test('a gate that says more than 4 MiB is stopped', async t => {
    await refused(site(t, state => { state.gate.floods = true }), /the gate said more than 4 MiB/)
  })

  test('a closed pull request, or one into another branch, merges nothing', async t => {
    await refused(site(t, state => { state.pull.state = 'CLOSED' }), /the pull request is closed/)
    await refused(site(t, state => { state.pull.baseRefName = 'main' }), /goes into main, not dev/)
  })

  test('`dev` whose `check` still runs, or has not begun, is merged into at once', async t => {
    const cases: [State['checks'], State['older']?][] = [
      [[going(1)]], [[going(1, 'queued')], [[passed()]]], [[]], [[{ ...passed(), name: 'docs' }], [[], [passed()]]],
      // One that was cancelled or skipped says nothing, and what failed before a success is over.
      [[ended(3, 'cancelled')], [[ended(2, 'skipped')], [passed(1)], [ended(1, 'failure')]]],
      [[ended(1, 'failure'), passed(2, 2)]],
      // The 21st commit is not looked at.
      [[going(2)], [...Array.from({ length: 19 }, () => []), [ended(1, 'failure')]]],
    ]
    await Promise.all(cases.map(async ([checks, older]) => {
      const got = await site(t, state => { state.checks = checks; if (older) state.older = older }).run()
      assert.equal(got.reply.merged, true, `${JSON.stringify([checks, older])} ${got.out}`)
    }))
  })

  test('while the newest run of `check` on `dev` that ended with a result did not succeed nothing is merged, also while a newer one goes, and it is tried again later', async t => {
    const cases: [State['checks'], string, State['older']?, State['onChecks']?][] = [
      [[ended(1, 'failure')], 'failure'], [[ended(1, 'timed_out'), ended(2, 'cancelled')], 'timed_out'],
      [[passed(1), ended(2, 'failure')], 'failure'], [[ended(1, 'failure'), { ...going(2), check_suite: { id: 1 } }], 'failure'],
      // The newer one is of a newer commit.
      [[going(3)], 'failure', [[], [ended(2, 'failure')], [passed(1)]]],
      [[going(2)], 'failure', [...Array.from({ length: 18 }, () => []), [ended(1, 'failure')]]],
      // Something else is in the way as well.
      [[ended(1, 'failure')], 'failure', undefined, { state: 'CLOSED' }], [[ended(1, 'failure')], 'failure', undefined, { headRefOid: OTHER }],
    ]
    await Promise.all(cases.map(async ([checks, conclusion, older, onChecks]) => {
      const got = await refused(site(t, state => { state.checks = checks; if (older) state.older = older; if (onChecks) state.onChecks = onChecks }), new RegExp(`^\`check\` on dev ended ${conclusion}$`))
      assert.deepEqual([got.reply.later, got.reply.red], onChecks ? [undefined, undefined] : [true, true], JSON.stringify([checks, onChecks]))
    }))
  })

  test('for a program every check suite of the newest commit of `dev` has to have succeeded, each by its newest run, else its merge stops', async t => {
    const cases: [State['checks'], string | undefined][] = [
      [[ended(1, 'failure'), passed(2)], '`check` on dev ended failure'],
      [[going(1), passed(2)], '`check` on dev is in_progress'],
      [[ended(1, 'cancelled')], '`check` on dev ended cancelled'],
      [[], '`check` has not run on the newest dev'],
      // Whatever the other suite does, this one stays red.
      [[ended(1, 'failure'), going(2)], '`check` on dev ended failure'],
      [[passed(1, 1), ended(2, 'failure'), { ...ended(3, 'failure'), check_suite: { id: 1 } }, passed(4, 2)], '`check` on dev ended failure'],
      [[ended(1, 'failure'), passed(2), passed(3, 1)], undefined],
    ]
    await Promise.all(cases.map(async ([checks, reason]) => {
      const here = site(t, state => { state.checks = checks; state.pull.isDraft = false })
      const script = `import { perform, reader, SECONDS } from ${JSON.stringify(join(import.meta.dirname, '..', 'src', 'approve.ts'))}
        const setup = { checkout: ${JSON.stringify(here.checkout)}, gate: '', seconds: step => SECONDS[step] }
        const red = await (await reader(setup, { step: '' })).red()
        const { merged, reason } = await perform(setup, ${JSON.stringify({ do: 'merge', number: 7, head: HEAD, answer: 'merge', reasons: [] })}, new Date(), { step: '' }, { records: 'the decision', comment: 'It is merged.' })
        console.log(JSON.stringify([red, merged, reason]))`
      const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], { env: { HOME: here.dir, PATH: join(here.dir, 'bin'), GH_STATE: here.file }, timeout: LIMIT })
      assert.deepEqual(JSON.parse(stdout), [reason ?? null, !reason, reason ?? null], JSON.stringify(checks))
    }))
  })

  test('a pull request merged already is told as merged, and nothing is sent', async t => {
    const here = site(t, state => { state.pull.state = 'MERGED' })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [0, true, true], got.out)
    assert.match(got.reply.reason, /merged already; nothing was sent/)
    assert.deepEqual(here.writes(), [])
  })

  test('a pull request merged already into another branch is not told as merged into dev', async t => {
    for (const head of [HEAD, OTHER]) {
      const here = site(t, state => { Object.assign(state.pull, { state: 'MERGED', baseRefName: 'release', headRefOid: head }) })
      const got = await here.run()
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, true], got.out)
      assert.match(got.reply.reason, /merged already, into release, not dev/)
      assert.deepEqual(here.writes(), [])
    }
  })

  test('two processes at once merge and comment once', async t => {
    const here = site(t, state => { state.gate.delay = 2000 })
    // Another checkout of the same repository, whose origin writes its name in other cases: one lock holds both.
    const other = join(here.dir, 'another checkout')
    const git = (...args: string[]) => execFileSync(join(here.dir, 'bin', 'git'), args, { env: { HOME: here.dir } })
    git('init', '--quiet', other)
    git('-C', other, 'remote', 'add', 'origin', `https://github.com/${here.state().repository.toUpperCase()}.git`)
    const got = await Promise.all([here.run(), here.run(MERGE, { from: other })])
    assert.deepEqual(got.map(one => [one.status, one.reply.merged]), [[0, true], [0, true]], got.map(one => one.out).join(''))
    assert.equal(here.state().comments.length, 1)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
    assert.equal(here.gates().length, 1)
  })

  test('a lost reply of `ready` is read from GitHub, and it goes on; when the merge is then refused, it is a draft again', async t => {
    const here = site(t, state => { state.lost = 'ready' })
    assert.equal((await here.run()).reply.merged, true)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
    const refusing = site(t, state => { state.lost = 'ready'; state.onMerge = { headRefOid: OTHER } })
    assert.equal((await refusing.run()).reply.merged, false)
    assert.deepEqual([refusing.writes(), refusing.state().pull.isDraft], [['ready', 'comment', 'merge', 'undo'], true])
  })

  test('a `ready` that fails merges nothing', async t => {
    const here = site(t, state => { state.fail = 'ready' })
    const got = await here.run()
    assert.deepEqual([got.reply.ok, got.reply.merged], [false, false])
    assert.match(got.reply.reason, /could not ready/)
    assert.equal(got.reply.later, undefined, 'it is not tried again')
    assert.deepEqual(here.writes(), ['ready'])
  })

  test('a lost reply of the merge is read from GitHub: merged once, commented once', async t => {
    const here = site(t, state => { state.lost = 'merge' })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.merged], [0, true], got.out)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
  })

  test('a merge whose state cannot be read afterwards is told as unknown, and nothing more is sent', async t => {
    const here = site(t, state => { state.lost = 'merge'; state.fail = 'view-after-merge' })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, 'unknown'], got.out)
    assert.match(got.reply.reason, /the answer was lost.*cannot be read: .*could not reach github\.com.*; the approval is written on the pull request; look at https:\/\/github\.com\/example\/system\/pull\/7; `gh pr ready` was sent and is not undone$/)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
  })

  test('a merge that `gh` confirmed and that cannot be read back is unknown after three reads', async t => {
    const here = site(t, state => { state.fail = 'view-after-merge' })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged, got.reply.url], [1, false, 'unknown', URL], got.out)
    assert.match(got.reply.reason, /the merge was sent and could not be read back: .*could not reach github\.com.*; the approval is written on the pull request; look at https:\/\/github\.com\/example\/system\/pull\/7; `gh pr ready` was sent and is not undone$/)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
    const [first = 0, second = 0, third = 0, ...more] = here.unread()
    assert.deepEqual(more, [])
    // A pause between two reads, so that a fault of a moment is over.
    assert.ok(second - first >= 900 && third - second >= 900, `${[first, second, third]}`)
  })

  for (const [call, lost] of [['that `gh` confirmed', undefined], ['whose reply is lost', 'merge']] as const) {
    test(`one failed read after a merge ${call}, followed by a good one, gives the answer of the good one`, async t => {
      const here = site(t, state => { state.unread = 1; if (lost) state.lost = lost })
      const got = await here.run()
      assert.deepEqual([got.status, got.reply], [0, { ok: true, number: 7, head: HEAD, url: URL, merged: true }], got.out)
      assert.equal(here.unread().length, 1)
      assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
    })
  }

  test('a lost reply of the comment is read from GitHub: it is there, is not sent twice, and the merge goes on', async t => {
    const here = site(t, state => { state.lost = 'comment' })
    const got = await here.run()
    assert.equal(got.reply.merged, true, got.out)
    assert.equal(here.state().comments.length, 1)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
  })

  test('a comment that cannot be written stops the merge, with that said and why', async t => {
    // Also when nothing else was sent before it.
    for (const isDraft of [true, false]) {
      const here = site(t, state => { state.fail = 'comment'; state.pull.isDraft = isDraft })
      const got = await here.run()
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, false], got.out)
      assert.match(got.reply.reason, /^the comment that records the approval was not seen to be written, so no merge was sent: gh pr comment failed: could not comment$/)
      assert.equal(got.reply.later, undefined, 'it is not tried again')
      assert.deepEqual(here.writes(), isDraft ? ['ready', 'comment', 'undo'] : ['comment'])
      assert.deepEqual([here.state().pull.state, here.state().pull.isDraft], ['OPEN', isDraft])
    }
  })

  test('an older comment of the command is not taken for this one: a second press does not merge on the first', async t => {
    const older = `**Dashboard (approve command)**\n\nThe operator approved on the dashboard, at 2026-01-01 00:00:00 UTC, the merge of head \`${HEAD}\`. The approval holds for that head alone. This comment does not say that the pull request was merged.\n`
    const here = site(t, state => { state.comments = [older]; state.fail = 'comment' })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, false], got.out)
    assert.match(got.reply.reason, /so no merge was sent: gh pr comment failed/)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'undo'])
    assert.ok(here.calls().some(args => args.at(-1)!.includes('/issues/7/comments?')), 'the comments were read')
  })

  test('merged by someone else while the comment fails: the answer says that it failed, and why', async t => {
    const cases: [(state: State) => void, RegExp][] = [
      [() => {}, /^it was merged already; only `gh pr ready` and the comment were sent\. .*; the comment that records the approval was not seen to be written, so no merge was sent: gh pr comment failed: could not comment$/],
      [state => { state.lost = 'comment'; state.fail = 'comments' }, /^it was merged already; .*; whether the comment that records the approval was written is not known, so no merge was sent: gh pr comment failed: the answer was lost; .*could not comments$/],
    ]
    for (const [change, reason] of cases) {
      const here = site(t, state => {
        state.fail = 'comment'
        state.onFail = { state: 'MERGED' }
        change(state)
        // The reply of the comment is lost after someone else merged.
        if (state.lost) { delete state.onFail; state.onComment = { state: 'MERGED' } }
      })
      const got = await here.run()
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [0, true, true], got.out)
      assert.match(got.reply.reason, reason)
      assert.deepEqual(here.writes(), ['ready', 'comment'])
    }
  })

  test('a comment of which it is not known whether it was written stops the merge, with that said and why', async t => {
    const here = site(t, state => { state.lost = 'comment'; state.fail = 'comments' })
    const got = await here.run()
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, false], got.out)
    assert.match(got.reply.reason, /^whether the comment that records the approval was written is not known, so no merge was sent: gh pr comment failed: the answer was lost; .*could not comments$/)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'undo'])
    assert.equal(here.state().pull.state, 'OPEN')
  })
})

/**
 * Run the command with no file descriptor to spare at the moment it starts the program whose arguments hold `program`: a
 * preload takes them all for that one start. With `missing`, that program is not there instead. `meanwhile` is what
 * someone else did to the pull request by that moment.
 */
function starved(here: Site, program: string, missing = false, meanwhile?: Partial<State['pull']>): Promise<Run> {
  const preload = join(here.dir, 'starves.mjs')
  writeFileSync(preload, `import { ChildProcess } from 'node:child_process'
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs'
const spawn = ChildProcess.prototype.spawn
ChildProcess.prototype.spawn = function (options) {
  if (!options.args.join(' ').includes(${JSON.stringify(program)})) return spawn.call(this, options)
  if (${meanwhile !== undefined}) {
    const state = JSON.parse(readFileSync(${JSON.stringify(here.file)}, 'utf8'))
    Object.assign(state.pull, ${JSON.stringify(meanwhile ?? {})})
    writeFileSync(${JSON.stringify(here.file)}, JSON.stringify(state))
  }
  // A program that is not there: the child has its pipes, and says so later.
  if (${missing}) return spawn.call(this, { ...options, file: '/nonexistent' })
  const held = []
  try {
    for (;;) held.push(openSync('/dev/null'))
  } catch {}
  try {
    return spawn.call(this, options)
  } finally {
    held.forEach(file => closeSync(file))
  }
}
`)
  return here.start(MERGE, { files: 256, more: { NODE_OPTIONS: `--import=${preload}` } }).done
}

describe('a program that cannot be started for want of file descriptors', LINUX, () => {
  const none = () => {}
  const merged = (state: State) => { state.onChecks = { state: 'MERGED' } }
  const cases: [string, string, (state: State) => void, number, boolean | 'unknown', RegExp, string[]][] = [
    ['git config', 'config --get', none, 1, 'unknown', /^git config could not start: spawn git EMFILE$/, []],
    ['gh pr view', 'pr view', none, 1, 'unknown', /^gh pr view could not start: .*EMFILE; and whether it was merged cannot be read/, []],
    ['the gate', 'approve-gate.ts', none, 1, false, /^the gate could not start: .*EMFILE$/, []],
    ['the read of `check`', 'check-runs', none, 1, false, /^the read of `check` on dev could not start: .*EMFILE$/, []],
    ['gh pr ready', 'pr ready', none, 1, false, /^gh pr ready could not start: spawn gh EMFILE$/, []],
    ['gh pr ready, merged by someone else', 'pr ready', merged, 0, true, /merged already; nothing was sent/, []],
    ['gh pr merge', 'pr merge', none, 1, false, /^gh pr merge could not start: spawn gh EMFILE$/, ['ready', 'comment', 'undo']],
    ['gh pr comment', 'pr comment', none, 1, false, /^the comment that records the approval could not be written, so no merge was sent: gh pr comment could not start: .*EMFILE$/, ['ready', 'undo']],
  ]
  for (const [name, program, change, status, state, reason, writes] of cases) {
    test(`${name} is told as not started`, async t => {
      const here = site(t, change)
      const got = await starved(here, program)
      assert.deepEqual([got.status, got.reply.merged], [status, state], got.out + got.err)
      assert.match(got.reply.reason, reason)
      assert.deepEqual(here.writes(), writes)
    })
  }

  test('a head that moved since the comment is told when the merge call could not start', async t => {
    const here = site(t)
    const got = await starved(here, 'pr merge', true, { headRefOid: OTHER })
    assert.deepEqual([got.status, got.reply.merged], [1, false], got.out + got.err)
    assert.match(got.reply.reason, new RegExp(`^gh pr merge could not start: .*ENOENT; the head is now ${OTHER}; the approval was written for the earlier head ${HEAD}$`))
  })

  test('a draft that someone else marked ready when `gh pr ready` could not start stays ready when its merge is refused', async t => {
    const here = site(t, state => { state.onMerge = { headRefOid: OTHER } })
    const got = await starved(here, 'pr ready', true, { isDraft: false })
    assert.equal(got.reply.merged, false, got.out + got.err)
    // An undo could not start either: only the answer would tell of it.
    assert.match(got.reply.reason, new RegExp(`the approval was written for the earlier head ${HEAD}$`))
    assert.deepEqual([here.writes(), here.state().pull.isDraft], [['comment', 'merge'], false])
  })

  test('a comment that did not start is not told as sent, when someone else merged meanwhile', async t => {
    const here = site(t)
    const got = await starved(here, 'pr comment', true, { state: 'MERGED' })
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [0, true, true], got.out + got.err)
    assert.match(got.reply.reason, /^it was merged already; only `gh pr ready` was sent\. .*; the comment that records the approval could not be written, so no merge was sent: gh pr comment could not start: .*ENOENT$/)
    assert.deepEqual(here.writes(), ['ready'])
  })
})

/** Hold the lock of the merges of the repository of a site, as another process would. */
async function holdLock(t: TestContext, here: Site): Promise<() => void> {
  const path = `\0system-approve:${createHash('sha256').update(here.state().repository.toLowerCase()).digest('hex')}`
  const server = createServer(socket => socket.destroy())
  await new Promise<void>(done => server.listen({ path }, done))
  const free = () => { server.close() }
  t.after(free)
  return free
}

/** Start the command for a site whose lock is held, and settle when it has tried the lock a second time: it waits. */
async function startWaiting(here: Site, input: object = MERGE) {
  const [preload, sign] = [join(here.dir, 'waits.mjs'), join(here.dir, 'waits')]
  writeFileSync(preload, `import { writeFileSync } from 'node:fs'
import { Server } from 'node:net'
const listen = Server.prototype.listen
let tries = 0
Server.prototype.listen = function (...args) {
  if (++tries === 2) writeFileSync(${JSON.stringify(sign)}, '')
  return listen.apply(this, args)
}
`)
  const started = here.start(input, { more: { NODE_OPTIONS: `--import=${preload}` } })
  while (!existsSync(sign)) {
    assert.ok(started.child.exitCode === null && started.child.signalCode === null, 'the command ended before it waited')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  return started
}

describe('a lock that is not free', LINUX, () => {
  test('a signal while the lock is waited for does not say "not merged"', async t => {
    const here = site(t)
    await holdLock(t, here)
    const waiter = await startWaiting(here)
    waiter.child.kill('SIGTERM')
    const got = await waiter.done
    assert.deepEqual([got.status, got.reply.merged], [1, 'unknown'], got.out)
    assert.match(got.reply.reason, /stopped by SIGTERM during waiting for the lock/)
  })

  test('a press of a day ago is carried out, and the comment has the time of the press that the request names', async t => {
    const pressed = new Date(Date.now() - 24 * 60 * 60_000).toISOString()
    const here = site(t)
    const got = await here.run({ ...MERGE, pressed })
    assert.equal(got.reply.merged, true, got.out + got.err)
    assert.ok(here.state().comments[0]!.includes(`, at ${pressed.slice(0, 19).replace('T', ' ')} UTC,`), here.state().comments[0])
    // A clock that runs up to a minute ahead: the comment has that time too, so that another try knows it, and is written then.
    const ahead = site(t)
    const soon = Date.now() + 4_000
    const taken = await ahead.run({ ...MERGE, pressed: new Date(soon).toISOString() })
    assert.equal(taken.reply.merged, true, taken.out + taken.err)
    assert.ok(Date.now() >= soon)
    assert.ok(ahead.state().comments[0]!.includes(`, at ${new Date(soon).toISOString().slice(0, 19).replace('T', ' ')} UTC,`), ahead.state().comments[0])
    await refused(site(t), /`pressed` lies in the future/, { ...MERGE, pressed: new Date(Date.now() + 2 * 60_000).toISOString() })
  })

  test('a press that is tried again after its comment was written writes no second one, and what cannot be read before anything is sent is tried again', async t => {
    const press = { ...MERGE, pressed: new Date(Date.now() - 60_000).toISOString() }
    const here = site(t, state => { state.hang = 'merge' })
    const started = here.start(press)
    const cut = assert.rejects(started.done, /not one line/)
    await working(here, started)
    started.child.kill('SIGKILL')
    await cut
    here.set(state => { delete state.hang; state.fail = 'own' })
    const unread = await here.run(press)
    assert.deepEqual([unread.reply.merged, unread.reply.later], [false, true], unread.out)
    here.set(state => { delete state.fail })
    assert.equal((await here.run(press)).reply.merged, true)
    assert.equal(here.state().comments.length, 1)
    // Another press on that head is another approval.
    here.set(state => { state.pull.state = 'OPEN' })
    assert.equal((await here.run({ ...press, pressed: new Date().toISOString() })).reply.merged, true)
    assert.equal(here.state().comments.length, 2)
  })

  test('without the time of a press the comment has that at which the request was read, before the wait for the lock and the gate', async t => {
    const here = site(t, state => { state.gate.delay = 1000 })
    const free = await holdLock(t, here)
    const second = (time: number) => Math.floor(time / 1000)
    const started = second(Date.now())
    const waiter = await startWaiting(here)
    const waiting = second(Date.now())
    // The comment names whole seconds: the lock is free only in a later one, and the gate ends later still.
    while (second(Date.now()) === waiting) await new Promise(resolve => setTimeout(resolve, 20))
    free()
    const got = await waiter.done
    assert.equal(got.reply.merged, true, got.out + got.err)
    const named = /, at (\S+) (\S+) UTC,/.exec(here.state().comments[0]!)!
    const at = second(Date.parse(`${named[1]}T${named[2]}Z`))
    assert.ok(started <= at && at <= waiting, `the comment names ${at - waiting} s after the command waited for the lock`)
  })

  test('after a wait, a first read that fails is unknown', async t => {
    const here = site(t, state => { state.fail = 'view' })
    const free = await holdLock(t, here)
    const waiter = await startWaiting(here)
    free()
    const got = await waiter.done
    assert.deepEqual([got.status, got.reply.merged, got.reply.later], [1, 'unknown', true], got.out)
    assert.match(got.reply.reason, /could not view.*cannot be read/)
  })

  test('the pull request is read once more: unknown while it is open or cannot be read, merged when it is', async t => {
    const cases: [(state: State) => void, number, boolean | 'unknown', RegExp][] = [
      [state => { state.fail = 'view' }, 1, 'unknown', /could not view/],
      [() => {}, 1, 'unknown', /it is open/],
      [state => { state.pull.state = 'CLOSED' }, 1, false, /the pull request is closed/],
      [state => { state.pull.state = 'MERGED' }, 0, true, /merged already/],
    ]
    await Promise.all(cases.map(async ([change, status, merged, reason]) => {
      const here = site(t, change)
      await holdLock(t, here)
      const got = await here.run(MERGE, { limit: 8 })
      assert.deepEqual([got.status, got.reply.merged, got.reply.later], [status, merged, merged === 'unknown' ? true : undefined], got.out)
      assert.match(got.reply.reason, reason)
      assert.doesNotMatch(got.reply.reason, /still running/)
      assert.deepEqual([here.writes(), here.gates()], [[], []])
    }))
    // The site's pull request is a draft.
    const again = site(t)
    await holdLock(t, again)
    const { reply } = await again.run({ ...MERGE, ready: true }, { limit: 8 })
    assert.deepEqual([reply.merged, reply.later], ['unknown', undefined])
    assert.match(reply.reason, /; the pull request is a draft again; it is open/)
  })
})

test('one press on the dashboard waits for a review of the head, for a checkout that cannot be read and for a red `dev`, is merged once all are there, a day later, and its comment has the time of the press', { skip: LINUX.skip, timeout: LIMIT }, async t => {
  const here = site(t)
  const { setTimeout: real } = globalThis
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // The server's clock, a day behind at the press.
  let behind = 24 * 60 * 60_000
  const command: [string, ...string[]] = [process.execPath, ENTRY, '--gate', GATE, here.checkout]
  const approve = approvals({ repository: 'example/system', command, env: { HOME: here.dir, PATH: join(here.dir, 'bin'), GH_STATE: here.file } }, { now: () => Date.now() - behind })
  t.after(() => approve.stop())
  const until = async (what: () => unknown) => {
    for (const end = performance.now() + LIMIT / 4; !what(); await new Promise(done => real(done, 20))) assert.ok(performance.now() < end, JSON.stringify(approve.state(7)))
  }
  approve.read(7)
  await until(() => approve.state(7).read)
  const { head, shown } = approve.state(7).read!
  here.set(state => { state.gate = { answer: 'not-yet', reasons: ['missing: a review', ...MERGE.reasons] }; state.checks = [ended(1, 'failure')] })
  approve.merge(7, head!, shown!)
  const { at } = approve.told().presses[0]!
  await until(() => approve.state(7).merge!.waits || approve.state(7).merge!.ended)
  assert.deepEqual([approve.state(7).merge!.waits, approve.state(7).merge!.reasons], ['gate', ['missing: a review', ...MERGE.reasons]])
  // What cannot be read before anything was sent leaves it waiting.
  renameSync(here.checkout, `${here.checkout} away`)
  t.mock.timers.tick(60_000)
  await until(() => approve.state(7).merge!.waits === 'again' && approve.state(7).merge!.reason || approve.state(7).merge!.ended)
  assert.match(approve.state(7).merge!.reason!, /not a repository on github\.com/)
  assert.equal(approve.state(7).merge!.ended, undefined)
  renameSync(`${here.checkout} away`, here.checkout)
  behind = 0
  here.set(state => { state.gate = { answer: 'ask', reasons: MERGE.reasons } })
  t.mock.timers.tick(60_000)
  await until(() => approve.state(7).merge!.waits === 'dev' || approve.state(7).merge!.ended)
  assert.equal(approve.state(7).merge!.reason, '`check` on dev ended failure')
  assert.deepEqual(here.writes(), [])
  here.set(state => { state.checks = [ended(1, 'failure'), passed(2)] })
  t.mock.timers.tick(60_000)
  await until(() => approve.state(7).merge!.ended)
  assert.equal(approve.state(7).merge!.merged, true, JSON.stringify(approve.state(7)))
  assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
  assert.ok(here.state().comments[0]!.includes(`, at ${at.slice(0, 19).replace('T', ' ')} UTC,`), `${at}: ${here.state().comments[0]}`)
})

for (const [when, isDraft] of [['the read', false], ['a try after it', true]] as const) test(`an approval of a pull request that was ready at ${when} ends when it is a draft again, also after a new start of the dashboard`, { skip: LINUX.skip, timeout: LIMIT }, async t => {
  const here = site(t, state => { state.pull.isDraft = isDraft })
  const file = join(here.dir, 'ui', 'approvals.json')
  const command: [string, ...string[]] = [process.execPath, ENTRY, '--gate', GATE, here.checkout]
  const start = () => {
    const page = approvals({ repository: 'example/system', command, env: { HOME: here.dir, PATH: join(here.dir, 'bin'), GH_STATE: here.file } }, { file })
    t.after(() => page.stop())
    return page
  }
  const until = async (what: () => unknown) => {
    for (const end = performance.now() + LIMIT / 4; !what(); await new Promise(done => setTimeout(done, 20))) assert.ok(performance.now() < end)
  }
  const first = start()
  first.read(7)
  await until(() => first.state(7).read)
  const { head, shown } = first.state(7).read!
  here.set(state => { state.gate = { answer: 'not-yet', reasons: ['missing: a review', ...MERGE.reasons] }; state.pull.isDraft = false })
  first.merge(7, head!, shown!)
  await until(() => first.state(7).merge!.waits === 'gate')
  await first.stop()
  here.set(state => { state.gate = { answer: 'ask', reasons: MERGE.reasons }; state.pull.isDraft = true })
  const second = start()
  second.start()
  await until(() => second.state(7).merge!.ended)
  const { merged, reason } = second.state(7).merge!
  assert.deepEqual([merged, reason, here.writes()], [false, 'the pull request is a draft again', []])
})

test('the time limits are those the README says', () => {
  const readme = readFileSync(join(import.meta.dirname, '..', 'README.md'), 'utf8').replace(/\s+/g, ' ')
  const [, short, gh, gate] = /(\d+) seconds for the request and for `git`, (\d+) for each call of `gh`, (\d+) minutes for the gate/.exec(readme)!.map(Number)
  const lock = Number(/gives up after (\d+) minutes of waiting/.exec(readme)![1])
  assert.deepEqual(SECONDS, { input: short, git: short, gh, gate: gate! * 60, lock: lock * 60 })
  assert.deepEqual([SECONDS.gate, SECONDS.lock], [600, 900])
})

describe('closed to anything else', { concurrency: true }, () => {
  const merge = (more: object) => JSON.stringify({ ...MERGE, ...more })
  const cases: [string, string, RegExp][] = [
    ['an unknown field', merge({ admin: true }), /a field it does not know/],
    ['a field of `merge` with `read`', JSON.stringify({ ...READ, head: HEAD }), /a field it does not know/],
    ['`__proto__`', `{"do":"read","number":7,"__proto__":{}}`, /a field it does not know/],
    ['another `do`', merge({ do: 'close' }), /`do` is `read` or `merge`/],
    ['no `do`', '{"number":7}', /`do` is `read` or `merge`/],
    ...['"7"', '0', '-1', '1.5', '1e400', '9007199254740993', 'null', '"--admin"', '[7]'].map((number): [string, string, RegExp] => [`the number ${number}`, `{"do":"read","number":${number}}`, /`number` is/]),
    ...[undefined, 'A'.repeat(40), 'a'.repeat(39), 'a'.repeat(41), '--admin', `${HEAD}\n--admin`, `$(touch x)`, [HEAD]].map((head): [string, string, RegExp] => [`the head ${JSON.stringify(head)}`, merge({ head }), /`head` is/]),
    ...[undefined, 'not-yet', 'yes', ['ask']].map((answer): [string, string, RegExp] => [`the shown answer ${JSON.stringify(answer)}`, merge({ answer }), /`answer` is/]),
    ...[undefined, null, 'ask: the operator decides', [1], {}].map((reasons): [string, string, RegExp] => [`the shown reasons ${JSON.stringify(reasons)}`, merge({ reasons }), /`reasons` is/]),
    ...[null, 1, '', 'now', '2026-01-15', '2026-02-30T10:00:00.000Z', [new Date().toISOString()]].map((pressed): [string, string, RegExp] => [`the time of the press ${JSON.stringify(pressed)}`, merge({ pressed }), /`pressed` is/]),
    ['a press in the future', merge({ pressed: new Date(Date.now() + 60 * 60_000).toISOString() }), /`pressed` lies in the future/],
    ...[false, null, 1].map((ready): [string, string, RegExp] => [`that it was ready as ${JSON.stringify(ready)}`, merge({ ready }), /`ready` is/]),
    ['the time of a press with `read`', JSON.stringify({ ...READ, pressed: new Date().toISOString() }), /a field it does not know/],
    ['text that is not JSON', 'merge 7', /not JSON/],
    ['a list', '[]', /not an object/],
    ['`null`', 'null', /not an object/],
    ['no line', '', /not JSON/],
    ['a second line', `${merge({})}\n${merge({})}\n`, /a second line/],
    ['an empty second line', `${merge({})}\n\n`, /a second line/],
    ['a line one byte too long', `${merge({}).padEnd(LINE + 1)}\n`, /over 2 MiB/],
    ['a byte too many with no end of line', merge({}).padEnd(LINE + 1), /over 2 MiB/],
  ]
  // No row may change anything of the site, so one is made for all of them.
  const cleanups: (() => void)[] = []
  let shared: Site | undefined
  after(() => cleanups.forEach(clean => clean()))
  for (const [name, input, reason] of cases) {
    test(`${name} is refused before anything is asked`, async () => {
      const here = (shared ??= site({ after: clean => cleanups.push(clean) }))
      const got = await here.run(input)
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, false], got.out)
      assert.match(got.reply.reason, reason)
      assert.deepEqual([here.calls(), here.gates()], [[], []])
    })
  }

  test('a line over 2 MiB is refused without waiting for its end', async t => {
    const here = site(t)
    const child = spawn(process.execPath, [ENTRY, '--gate', GATE, here.checkout], { env: { PATH: join(here.dir, 'bin') }, timeout: 120_000 })
    let out = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stdin.on('error', () => {})
    child.stdin.write('x'.repeat(LINE + 2))
    const status = await new Promise(resolve => child.on('close', resolve))
    assert.equal(status, 1, out)
    assert.match(JSON.parse(out).reason, /over 2 MiB/)
  })

  test('a line of 1024 bytes is taken', async t => {
    const got = await site(t).run(`${JSON.stringify(READ).padEnd(1024)}\n`)
    assert.equal(got.reply.ok, true, got.out)
  })

  test('nothing of a request is taken from the arguments or `SSH_ORIGINAL_COMMAND`', async t => {
    const here = site(t)
    const more = { SSH_ORIGINAL_COMMAND: JSON.stringify(MERGE) }
    const argued = await here.run(READ, { args: [JSON.stringify(MERGE)] })
    assert.deepEqual([argued.status, argued.reply.ok], [1, false])
    assert.match(argued.reply.reason, /usage/)
    assert.deepEqual(here.calls(), [])
    assert.equal((await here.run(READ, { more })).reply.answer, 'ask')
    assert.deepEqual(here.writes(), [])
  })
})

describe('what never answers', LINUX, () => {
  /** Above what a step of a stand-in takes on a busy machine. */
  const limit = 8
  const hangs: [string, (state: State) => void, RegExp, number, boolean | 'unknown'][] = [
    ['`gh pr view`', state => { state.hang = 'view' }, /gh pr view did not answer within 8 s/, 4, 'unknown'],
    ['the gate', state => { state.gate.hang = true }, /the gate did not answer within 8 s/, 2, false],
    ['the read of `check`', state => { state.hang = 'checks' }, /the read of `check` on dev did not answer within 8 s/, 2, false],
    ['`gh pr ready`', state => { state.hang = 'ready' }, /gh pr ready did not answer within 8 s/, 2, false],
    ['`gh pr merge`', state => { state.hang = 'merge' }, /gh pr merge did not answer within 8 s/, 2, 'unknown'],
  ]
  for (const [name, change, reason, processes, merged] of hangs) {
    test(`${name} ends the command, is named and leaves no process`, async t => {
      const here = site(t, change)
      const got = await here.run(MERGE, { limit })
      assert.deepEqual([got.status, got.reply.merged], [1, merged], got.out)
      assert.match(got.reply.reason, reason)
      await allEnded(here, processes)
    })
  }

  const gates: [string, Partial<State['gate']>, RegExp, number?][] = [
    ['fails', { fails: 'no Host answers' }, /the gate gave no answer/],
    ['hits its limit', { hang: true }, /the gate did not answer within 8 s/, limit],
  ]
  for (const [name, gate, reason, limit] of gates) {
    const options = limit ? { limit } : {}
    const merges = (state: State) => { Object.assign(state.gate, gate, { merges: true }) }

    test(`a gate that ${name}, after someone else merged, is answered merged`, async t => {
      const here = site(t, merges)
      const got = await here.run(MERGE, options)
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [0, true, true], got.out)
      assert.match(got.reply.reason, /merged already; nothing was sent/)
      assert.deepEqual(here.writes(), [])
    })

    test(`a gate that ${name}, with a state that cannot be read after it, is answered unknown`, async t => {
      const here = site(t, state => { merges(state); state.fail = 'view-after-merge' })
      const got = await here.run(MERGE, options)
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, 'unknown'], got.out)
      assert.match(got.reply.reason, reason)
      assert.match(got.reply.reason, /cannot be read: .*could not reach github.com/)
      assert.deepEqual(here.writes(), [])
    })
  }

  test('`gh pr comment` that never answers is ended, and no merge is sent', async t => {
    const here = site(t, state => { state.hang = 'comment' })
    const got = await here.run(MERGE, { limit })
    assert.deepEqual([got.status, got.reply.merged], [1, false], got.out)
    // It may still arrive.
    assert.match(got.reply.reason, /^the comment that records the approval was not seen to be written, so no merge was sent: gh pr comment did not answer within 8 s$/)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'undo'])
    await allEnded(here, 2)
  })

  test('a process that left its group and holds a pipe does not keep the command from ending', async t => {
    const here = site(t, state => { state.gate.escapes = true })
    const got = await here.run(READ, { limit })
    assert.equal(got.reply.ok, true, got.out)
  })

  test('a process the gate left is ended with it', async t => {
    const here = site(t, state => { state.gate.leaves = true })
    assert.equal((await here.run(READ)).reply.ok, true)
    await allEnded(here, 1)
  })

  test('an input that is never closed ends the command', async t => {
    const here = site(t)
    const child = spawn(process.execPath, [ENTRY, '--gate', GATE, '--limit', '1', here.checkout], { env: { PATH: join(here.dir, 'bin') }, timeout: LIMIT })
    let out = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stdin.write(JSON.stringify(MERGE))
    const status = await new Promise(resolve => child.on('close', resolve))
    assert.equal(status, 1)
    assert.match(JSON.parse(out).reason, /reading the request did not answer within 1 s/)
    assert.deepEqual(here.calls(), [])
  })

  const signals: [NodeJS.Signals, string, (state: State) => void, RegExp, boolean | 'unknown'][] = [
    ['SIGTERM', 'the gate', state => { state.gate.hang = true }, /stopped by SIGTERM during the gate/, 'unknown'],
    ['SIGINT', 'the merge', state => { state.hang = 'merge' }, /stopped by SIGINT during gh pr merge/, 'unknown'],
    ['SIGHUP', 'the comment', state => { state.hang = 'comment' }, /stopped by SIGHUP during gh pr comment/, 'unknown'],
  ]
  for (const [signal, name, change, reason, merged] of signals) {
    test(`${signal} during ${name} ends the command and what it started, and says where it stopped`, async t => {
      const here = site(t, change)
      const started = here.start(MERGE)
      await working(here, started)
      started.child.kill(signal)
      const got = await started.done
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, merged], got.out)
      assert.match(got.reply.reason, reason)
      await allEnded(here, 2)
    })
  }
})
