/**
 * The command that merges what the operator approved, against a stand-in `gh` and a stand-in gate. `run` calls the function
 * of the command in this process; `start` runs the command as a child process, for what only a process shows. The `PATH`
 * of both holds that `gh` and `git` alone, so no run reaches the real `gh`.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test, type TestContext } from 'node:test'
import { readState, updateState } from '../../work/tests/fixtures/ghstate.ts'
import { approvals } from '../src/approve-button.ts'
import { perform, reader, requestOf, SECONDS, type Progress } from '../src/approve.ts'
import { standIns } from './support/approve-stand-ins.ts'

const NODE = process.execPath
const ENTRY = join(import.meta.dirname, '..', 'bin', 'approve.ts')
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
  pull: {
    number: number
    title: string
    url: string
    state: string
    isDraft: boolean
    baseRefName: string
    headRefOid: string
    mergeCommit?: { oid: string } | null
  }
  checks: { id: number; name: string; status: string; conclusion: string | null; check_suite: { id: number } }[]
  /** The runs of `check` on each commit of `dev` before the newest, the last one first. */
  older?: State['checks'][]
  /** The head that the command looks for in its own comments. */
  approved: string
  comments: string[]
  gate: {
    answer: string
    reasons: string[]
    head?: string
    delay?: number
    fails?: string
    hang?: boolean
    leaves?: boolean
    floods?: boolean
    escapes?: boolean
    number?: number
    status?: number
  }
  hang?: string
  fail?: string
  /** What `gh` says of the call that `fail` names. */
  error?: string
  lost?: string
  dies?: string
  /** What changes of the pull request while the gate runs, as it is marked ready, as the runs are read, and as the merge call or the comment arrives. */
  onGate?: Partial<State['pull']>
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

interface Told {
  reply: Record<string, any>
  out: string
}
interface Run extends Told {
  status: number | null
  err: string
}

/** The `PATH` of every run, and a checkout that each site copies: a site starts no process. */
const BIN = mkdtempSync(join(tmpdir(), 'system-approve-bin-'))
const EMPTY = mkdtempSync(join(tmpdir(), 'system-approve-empty-'))
const GIT = join(BIN, 'git')
symlinkSync(realpathSync(execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()), GIT)
execFileSync(GIT, ['init', '--quiet', '--template=', EMPTY], { env: { HOME: EMPTY } })
const close = await standIns(BIN)
/** Whether a call in this process did not end in its bound. */
let hung = false
after(() => {
  close()
  for (const dir of [BIN, EMPTY]) rmSync(dir, { recursive: true, force: true })
  // What such a call holds, as the lock of the merges, would keep this process after its last test has been told.
  if (hung) setTimeout(() => process.exit(1), 1000).unref()
})
// `run` gives its programs the environment of this process, and starts the gate with the program that runs this process: a
// shell here, which the stand-in gate is a script of. `start` has the environment of its own and Node.
for (const name of Object.keys(process.env)) if (!/^(NODE_|TMPDIR$)/.test(name)) delete process.env[name]
Object.assign(process.env, { HOME: EMPTY, PATH: BIN })
process.execPath = '/bin/bash'

/** Every row, all at once. Each one that fails is named, by its first value. */
async function rows<Row extends readonly [string, ...unknown[]]>(cases: readonly Row[], check: (row: Row) => Promise<void>): Promise<void> {
  const ended = await Promise.allSettled(cases.map(check))
  const failed = ended.flatMap((one, at) =>
    one.status === 'rejected' ? [`${cases[at]![0]}: ${one.reason instanceof Error ? one.reason.message : one.reason}`] : [],
  )
  assert.ok(!failed.length, failed.join('\n\n'))
}

/** What a call of the command's function gives, within the bound of a run. `progress` has the step it is at. */
async function bounded<Got>(request: object, progress: Progress, call: Promise<Got>): Promise<Got> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      hung = true
      reject(new Error(`the run did not end within ${LIMIT / 1000} s, last at the step "${progress.step}": ${JSON.stringify(request).slice(0, 500)}`))
    }, LIMIT)
  })
  try {
    return await Promise.race([call, late])
  } finally {
    clearTimeout(timer)
  }
}

function site(t: { after(fn: () => void): unknown }, change: (state: State) => void = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-approve-'))
  const [checkout, file] = [join(dir, 'a checkout'), join(dir, 'gh.json')]
  const cache = process.env.NODE_COMPILE_CACHE
  const env = { HOME: dir, PATH: BIN, ...(cache && { NODE_COMPILE_CACHE: cache }) }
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
    for (const pid of lines(`${file}.pids`))
      try {
        process.kill(Number(pid), 'SIGKILL')
      } catch {}
    rmSync(dir, { recursive: true, force: true })
  })

  const start = (
    input: string | object,
    {
      args = [],
      limit,
      more = {},
      files,
      from = checkout,
    }: { args?: string[]; limit?: number; more?: Record<string, string>; files?: number; from?: string } = {},
  ) => {
    const command = [NODE, ENTRY, '--gate', GATE, ...(limit ? ['--limit', String(limit)] : []), from, ...args]
    // `files` is the most file descriptors the command may have.
    const [program = '', ...rest] = files ? ['/bin/sh', '-c', `ulimit -n ${files} && exec "$0" "$@"`, ...command] : command
    const child = spawn(program, rest, { env: { ...env, ...more }, timeout: LIMIT })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk) => {
      out += chunk
    })
    child.stderr.on('data', (chunk) => {
      err += chunk
    })
    // The command stops reading a line that is too long, and may close its input before all of it is written.
    child.stdin.on('error', () => {})
    child.stdin.end(typeof input === 'string' ? input : `${JSON.stringify(input)}\n`)
    const done = new Promise<Run>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', (status) => {
        const found = out.trimEnd().split('\n')
        if (found.length !== 1 || !found[0]) return reject(new Error(`not one line: ${out}\n${err}`))
        resolve({ status, reply: JSON.parse(found[0]), out, err })
      })
    })
    return { child, done }
  }
  /**
   * The answer to a request, with `limit` for every step as `--limit` gives it. What the command itself makes of its arguments,
   * its clock and the time of a press is shown by `start` alone.
   */
  const run = async (input: object = MERGE, limit?: number): Promise<Told> => {
    const request = requestOf(JSON.stringify(input))
    const asked = new Date((request.do === 'merge' && request.pressed) || Date.now())
    const progress = { step: '' }
    const out = JSON.stringify(
      await bounded(request, progress, perform({ checkout, gate: join(BIN, 'gate'), seconds: (step) => limit ?? SECONDS[step] }, request, asked, progress)),
    )
    return { reply: JSON.parse(out), out }
  }
  const calls = () => lines(`${file}.calls`).map((line) => JSON.parse(line) as string[])
  return {
    dir,
    checkout,
    file,
    env,
    start,
    run,
    calls,
    state: (): State => readState(file),
    set: (change: (state: State) => void) => updateState(file, change),
    /** The calls that change something on GitHub, by their verb. */
    writes: () =>
      calls().flatMap((args) => (args[0] === 'pr' && ['ready', 'merge', 'comment'].includes(args[1]!) ? [args.includes('--undo') ? 'undo' : args[1]!] : [])),
    /** When each read of the merged pull request failed. */
    unread: () => lines(`${file}.unread`).map(Number),
    gates: () => lines(`${file}.gate`).map((line) => JSON.parse(line) as { args: string[]; cwd: string }),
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
  while (here.pids().length < 2 && child.exitCode === null && child.signalCode === null) await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(here.pids().length, 2, 'the command ended before it started what the test is about')
}
async function allEnded(here: Site, count: number): Promise<void> {
  const pids = here.pids()
  assert.equal(pids.length, count, 'the stand-in started what the test is about')
  for (let tries = 0; !pids.every(isGone); tries++) {
    assert.ok(tries < 100, `still running: ${pids.filter((pid) => !isGone(pid))}`)
    await new Promise((done) => setTimeout(done, 50))
  }
}

/** The command ends with this and merges nothing: nothing on GitHub was changed. */
async function refused(here: Site, reason: RegExp, input: object = MERGE): Promise<Told> {
  return unsent(here, await here.run(input), reason)
}
function unsent<Got extends Told>(here: Site, got: Got, reason: RegExp): Got {
  assert.deepEqual([got.reply.ok, got.reply.merged], [false, false], got.out)
  assert.match(got.reply.reason, reason)
  assert.deepEqual(here.writes(), [])
  return got
}
/** What the last read of the pull request would find. */
const left = (here: Site) => [here.state().pull.state, here.state().pull.isDraft]

describe('read', { concurrency: true }, () => {
  test('a pull request that is merged or closed is told so, with its commit, and the gate is not run', async (t) => {
    // A commit that GitHub names for one that was not merged is not what its merge made.
    for (const [state, merged, into, commit] of [
      ['MERGED', true, 'dev', OTHER],
      ['MERGED', true, 'release', OTHER],
      ['CLOSED', false, 'dev', undefined],
    ] as const) {
      const here = site(t, (now) => Object.assign(now.pull, { state, baseRefName: into, mergeCommit: { oid: OTHER } }))
      // The answer and reason are for a dashboard that knows no `closed`.
      assert.deepEqual((await here.run(READ)).reply, {
        ok: true,
        number: 7,
        title: 'A change',
        head: HEAD,
        url: URL,
        answer: 'not-yet',
        reasons: ['missing: the pull request is closed'],
        closed: { merged, into, ...(commit ? { commit } : {}) },
      })
      assert.deepEqual(here.gates(), [])
    }
  })

  test('a pull request that is merged or closed while the gate runs is told so, whatever the gate answers', async (t) => {
    const cases: [string, State['onGate'], Partial<State['gate']>?][] = [
      ['merged', { state: 'MERGED' }],
      ['closed', { state: 'CLOSED' }],
      ['closed, not-yet', { state: 'CLOSED' }, { answer: 'not-yet' }],
      ['merged at another head', { state: 'MERGED', headRefOid: OTHER }],
      ['closed, and the gate fails', { state: 'CLOSED' }, { fails: 'it is gone' }],
    ]
    await rows(cases, async ([, onGate, gate]) => {
      const here = site(t, (state) => {
        Object.assign(state.gate, gate)
        state.onGate = onGate!
        state.pull.mergeCommit = { oid: OTHER }
      })
      const { reply, out } = await here.run(READ)
      assert.deepEqual(
        [reply.ok, reply.answer, reply.reasons, reply.closed],
        [
          true,
          'not-yet',
          ['missing: the pull request is closed'],
          onGate!.state === 'MERGED' ? { merged: true, into: 'dev', commit: OTHER } : { merged: false, into: 'dev' },
        ],
        out,
      )
      assert.equal(here.gates().length, 1)
    })
  })

  test('of one that is still open no answer is told when the gate failed or judged another head', async (t) => {
    await rows(
      [
        ['failed', { fails: 'it is gone' }, /the gate gave no answer: gate: it is gone/],
        ['another head', { head: OTHER }, /the head moved/],
      ] as const,
      async ([, gate, reason]) => {
        const got = await site(t, (state) => {
          Object.assign(state.gate, gate)
        }).start(READ).done
        assert.deepEqual([got.status, got.reply.ok, got.reply.closed, got.reply.answer], [1, false, undefined, undefined], got.out)
        assert.match(got.reply.reason, reason)
      },
    )
  })

  test('it gives the title, head, address, the answer and reasons of the gate, and whether it is no draft, and writes nothing', async (t) => {
    const here = site(t)
    assert.deepEqual((await here.run(READ)).reply, {
      ok: true,
      number: 7,
      title: 'A change',
      head: HEAD,
      url: URL,
      answer: 'ask',
      reasons: ['ask: the operator decides'],
    })
    assert.deepEqual(here.writes(), [])
    assert.deepEqual(here.gates(), [{ args: ['7'], cwd: realpathSync(here.checkout) }])
    // As it is when the gate has answered.
    here.set((state) => {
      state.onGate = { isDraft: false }
    })
    assert.equal((await here.run(READ)).reply.ready, true)
  })

  test('`not-yet` is told as an answer, with every one of many reasons', async (t) => {
    // More than a pipe holds at once.
    const reasons = Array.from({ length: 3000 }, (_, at) => `missing: ${'a long reason '.repeat(5)}${at}`)
    const got = await site(t, (state) => {
      state.gate = { answer: 'not-yet', reasons }
    }).start(READ).done
    assert.deepEqual([got.status, got.reply.ok, got.reply.answer, got.reply.reasons], [0, true, 'not-yet', reasons])
  })
})

describe('merge', LINUX, () => {
  test('`ask` and `merge` are merged: ready, one comment, then squash with the head as condition', async (t) => {
    await rows([['ask'], ['merge']], async ([answer]) => {
      const here = site(t, (state) => {
        state.gate.answer = answer
      })
      const got = await here.start(MERGE).done
      assert.deepEqual([got.status, got.reply], [0, { ok: true, number: 7, head: HEAD, url: URL, merged: true }], got.out + got.err)
      assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
      assert.equal(here.state().pull.state, 'MERGED')
      const [body, ...more] = here.state().comments
      assert.deepEqual(more, [])
      assert.match(
        body!,
        /^\*\*Dashboard \(approve command\)\*\*\n\nThe operator approved on the dashboard, at \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC, the merge of head `a{40}`\. The approval holds for that head alone\. This comment does not say that the pull request was merged\.\n$/,
      )
    })
  })

  test('a pull request that is ready already, or that someone else marks ready meanwhile, is not marked again, and stays ready when its merge is refused', async (t) => {
    const cases: [string, (state: State) => void, boolean, string[]][] = [
      [
        'ready',
        (state) => {
          state.pull.isDraft = false
        },
        true,
        ['comment', 'merge'],
      ],
      [
        'ready, refused',
        (state) => {
          state.pull.isDraft = false
          state.onMerge = { headRefOid: OTHER }
        },
        false,
        ['comment', 'merge'],
      ],
      // The call finds it ready.
      [
        'marked meanwhile, refused',
        (state) => {
          state.onChecks = { isDraft: false }
          state.onMerge = { headRefOid: OTHER }
        },
        false,
        ['ready', 'comment', 'merge'],
      ],
    ]
    await rows(cases, async ([, change, merged, writes]) => {
      const here = site(t, change)
      assert.equal((await here.run()).reply.merged, merged)
      assert.deepEqual([here.writes(), here.state().pull.isDraft], [writes, false])
    })
  })

  test('one that was ready at the press and is a draft again merges nothing and is not tried again, whenever that turns up, with that reason', async (t) => {
    const ready = { ...MERGE, ready: true }
    const cases: [string, (state: State) => void, RegExp][] = [
      ['at the first read', () => {}, /^the pull request is a draft again$/],
      [
        'as the runs are read',
        (state) => {
          state.pull.isDraft = false
          state.onChecks = { isDraft: true }
        },
        /^the pull request is a draft again$/,
      ],
      [
        'as red runs are read',
        (state) => {
          state.pull.isDraft = false
          state.onChecks = { isDraft: true }
          state.checks = [ended(1, 'failure')]
        },
        /^`check` on dev ended failure; the pull request is a draft again$/,
      ],
    ]
    await rows(cases, async ([, change, reason]) => assert.equal((await refused(site(t, change), reason, ready)).reply.later, undefined))
    assert.equal(
      (
        await site(t, (state) => {
          state.pull.isDraft = false
        }).run(ready)
      ).reply.merged,
      true,
    )
  })

  test('another head, a pull request that is closed or goes into another branch, and a gate without an answer merge nothing, and only the last is tried again', async (t) => {
    const other = new RegExp(`^the head is ${OTHER}, not ${HEAD}$`)
    const cases: [string, (state: State) => void, RegExp, number, true?][] = [
      [
        'another head',
        (state) => {
          state.pull.headRefOid = OTHER
        },
        other,
        0,
      ],
      [
        'closed',
        (state) => {
          state.pull.state = 'CLOSED'
        },
        /^the pull request is closed$/,
        0,
      ],
      [
        'another branch',
        (state) => {
          state.pull.baseRefName = 'main'
        },
        /^the pull request goes into main, not dev$/,
        0,
      ],
      // The gate still names the head it read.
      [
        'the head moves while the gate answers',
        (state) => {
          state.onGate = { headRefOid: OTHER }
        },
        other,
        1,
      ],
      [
        'the gate judged another head',
        (state) => {
          state.gate.head = OTHER
        },
        /^the gate judged the head b{40}/,
        1,
      ],
      [
        'the head moves as the runs of `check` are read',
        (state) => {
          state.pull.isDraft = false
          state.onChecks = { headRefOid: OTHER }
        },
        other,
        1,
      ],
      [
        'closed as the runs of `check` are read',
        (state) => {
          state.pull.isDraft = false
          state.onChecks = { state: 'CLOSED' }
        },
        /^the pull request is closed$/,
        1,
      ],
      [
        'the gate fails',
        (state) => {
          state.gate.fails = 'no Host answers'
        },
        /^the gate gave no answer: gate: no Host answers$/,
        1,
        true,
      ],
      [
        'another exit status',
        (state) => {
          state.gate = { ...state.gate, answer: 'merge', status: 1 }
        },
        /^the gate gave no answer/,
        1,
        true,
      ],
      [
        'another pull request',
        (state) => {
          state.gate.number = 8
        },
        /^the gate gave no answer/,
        1,
        true,
      ],
      [
        'a gate that floods',
        (state) => {
          state.gate.floods = true
        },
        /^the gate said more than 4 MiB$/,
        1,
        true,
      ],
    ]
    await rows(cases, async ([, change, reason, gates, later]) => {
      const here = site(t, change)
      assert.equal((await refused(here, reason)).reply.later, later)
      assert.equal(here.gates().length, gates, 'how often the gate ran')
    })
  })

  test('when making it a draft again fails, the answer keeps the first failure and says that it is still ready, unless only the reply was lost or someone else merged', async (t) => {
    const failed = `gh pr merge failed: Head branch was modified.*earlier head ${HEAD}`
    const cases: [string, Partial<State>, boolean, string][] = [
      ['fails', { fail: 'undo' }, false, `^${failed}; it is still ready: gh pr ready --undo failed: could not undo$`],
      ['only the reply is lost', { lost: 'undo' }, false, `^${failed}$`],
      ['merged by someone else', { fail: 'undo', onFail: { state: 'MERGED' } }, true, `^it was merged already, at the head ${OTHER}, not ${HEAD}; ${failed}`],
    ]
    await rows(cases, async ([, how, merged, reason]) => {
      const here = site(t, (state) => {
        state.onMerge = { headRefOid: OTHER }
        Object.assign(state, how)
      })
      const { reply } = await here.run()
      assert.equal(reply.merged, merged)
      assert.match(reply.reason, new RegExp(reason))
      if (merged) assert.doesNotMatch(reply.reason, /still ready/)
      assert.deepEqual([here.writes(), here.state().pull.isDraft], [['ready', 'comment', 'merge', 'undo'], !!how.lost])
    })
  })

  test('an approval tried again after its merge was refused marks the draft ready again and merges it', async (t) => {
    const press = { ...MERGE, pressed: new Date().toISOString() }
    const here = site(t, (state) => {
      state.fail = 'merge'
      state.error = 'GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)'
    })
    assert.equal((await here.run(press)).reply.merged, false)
    here.set((state) => {
      delete state.fail
    })
    assert.equal((await here.run(press)).reply.merged, true)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge', 'undo', 'ready', 'merge'])
  })

  test('what stops a merge stops it also when it turns up after `gh pr ready` or after the comment, and the reply says which head was approved', async (t) => {
    const cases: [string, 'onReady' | 'onComment', Partial<State['pull']>, boolean, RegExp][] = [
      ['base after ready', 'onReady', { baseRefName: 'main' }, false, /goes into main, not dev$/],
      ['head after ready', 'onReady', { headRefOid: OTHER }, false, new RegExp(`the head is ${OTHER}, not ${HEAD}$`)],
      ['merged after ready', 'onReady', { state: 'MERGED' }, true, /merged already; only `gh pr ready` was sent/],
      [
        'head',
        'onComment',
        { headRefOid: OTHER },
        false,
        new RegExp(`^the head is ${OTHER}, not ${HEAD}; the approval was written for the earlier head ${HEAD}$`),
      ],
      ['closed', 'onComment', { state: 'CLOSED' }, false, /^the pull request is closed; `gh pr ready` was sent and is not undone$/],
      [
        'closed at another head',
        'onComment',
        { state: 'CLOSED', headRefOid: OTHER },
        false,
        new RegExp(`^the pull request is closed; the approval was written for the earlier head ${HEAD}; `),
      ],
      [
        'base and head',
        'onComment',
        { baseRefName: 'main', headRefOid: OTHER },
        false,
        new RegExp(`^the pull request goes into main, not dev; the approval was written for the earlier head ${HEAD}$`),
      ],
      ['base', 'onComment', { baseRefName: 'main' }, false, /^the pull request goes into main, not dev$/],
      ['merged', 'onComment', { state: 'MERGED' }, true, /^it was merged already; only `gh pr ready` and the comment were sent$/],
      [
        'merged at another head',
        'onComment',
        { state: 'MERGED', headRefOid: OTHER },
        true,
        new RegExp(`at the head ${OTHER}, not ${HEAD}; .*the approval was written for the earlier head ${HEAD}$`),
      ],
    ]
    await rows(cases, async ([, when, change, merged, reason]) => {
      const here = site(t, (state) => {
        state[when] = change
      })
      const { reply, out } = await here.run()
      assert.deepEqual([reply.ok, reply.merged], [merged && !change.headRefOid, merged], out)
      assert.match(reply.reason, reason)
      const commented = when === 'onComment'
      // The comment was written, and the answer says so.
      assert.equal(reply.recorded, commented && !reply.ok ? true : undefined, out)
      assert.deepEqual(
        [here.writes(), here.state().pull.isDraft],
        [['ready', ...(commented ? ['comment'] : []), ...(change.state ? [] : ['undo'])], !change.state],
      )
    })
  })

  test('merged by someone else before anything was sent is told as merged, with the branch or head when it is another, and nothing is sent', async (t) => {
    const [plain, moved] = [/merged already; nothing was sent/, new RegExp(`at the head ${OTHER}, not ${HEAD}`)]
    const cases: [string, (state: State) => void, boolean, RegExp, number?][] = [
      [
        'already',
        (state) => {
          state.pull.state = 'MERGED'
        },
        true,
        plain,
      ],
      ...[HEAD, OTHER].map((headRefOid): [string, (state: State) => void, boolean, RegExp] => [
        `already into another branch, ${headRefOid}`,
        (state) => {
          Object.assign(state.pull, { state: 'MERGED', baseRefName: 'release', headRefOid })
        },
        false,
        /merged already, into release, not dev/,
      ]),
      ...['not-yet', 'ask', 'merge'].flatMap((answer): [string, (state: State) => void, boolean, RegExp][] => [
        [
          `while the gate answers ${answer}`,
          (state) => {
            state.gate.answer = answer
            state.onGate = { state: 'MERGED' }
          },
          true,
          plain,
        ],
        [
          `at another head while the gate answers ${answer}`,
          (state) => {
            state.gate.answer = answer
            state.onGate = { state: 'MERGED', headRefOid: OTHER }
          },
          false,
          moved,
        ],
      ]),
      [
        'while red runs of `check` are read',
        (state) => {
          state.onChecks = { state: 'MERGED' }
          state.checks = [ended(1, 'failure')]
        },
        true,
        plain,
      ],
      [
        'while the gate fails',
        (state) => {
          state.gate.fails = 'no Host answers'
          state.onGate = { state: 'MERGED' }
        },
        true,
        plain,
      ],
      [
        'while the gate hits its limit',
        (state) => {
          state.gate.hang = true
          state.onGate = { state: 'MERGED' }
        },
        true,
        plain,
        8,
      ],
    ]
    await rows(cases, async ([, change, ok, reason, limit]) => {
      const here = site(t, change)
      const { reply, out } = await here.run(MERGE, limit)
      assert.deepEqual([reply.ok, reply.merged], [ok, true], out)
      assert.match(reply.reason, reason)
      assert.deepEqual(here.writes(), [])
    })
  })

  test('a merge call that does not merge this head into `dev` is `false` when GitHub clearly refused it or the pull request is closed, true when it is merged otherwise, else unknown', async (t) => {
    const fails = (error: string, onFail?: Partial<State['pull']>) => (state: State) => {
      Object.assign(state, { fail: 'merge', error, onFail })
    }
    const cases: [string, (state: State) => void, boolean | 'unknown', RegExp?][] = [
      ['502', fails('HTTP 502: 502 Bad Gateway (https://api.github.com/graphql)'), 'unknown'],
      ['went wrong', fails('GraphQL: Something went wrong while executing your query. (mergePullRequest)'), 'unknown'],
      ['reset', fails('Post "https://api.github.com/graphql": read: connection reset by peer'), 'unknown'],
      [
        'ended by a signal',
        (state) => {
          state.dies = 'merge'
        },
        'unknown',
      ],
      [
        'succeeds and merges nothing',
        (state) => {
          state.queued = true
        },
        'unknown',
        /gh pr merge ended without a failure; GitHub, read after it, does not say.*may still be merged; `gh pr ready` was sent and is not undone$/,
      ],
      ['base modified', fails('GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)'), false],
      ['policy', fails('X Pull request example/system#7 is not mergeable: the base branch policy prohibits the merge.'), false],
      ['a draft', fails('GraphQL: Pull Request is still a draft (mergePullRequest)', { isDraft: true }), false],
      // Closed by someone else while the call failed: it cannot go through any more.
      ['closed', fails('HTTP 502: 502 Bad Gateway (https://api.github.com/graphql)', { state: 'CLOSED' }), false],
      // Held by the condition of the call.
      [
        'the head moves after the last read',
        (state) => {
          state.onMerge = { headRefOid: OTHER }
        },
        false,
        new RegExp(`Head branch was modified.*the head is now ${OTHER}; the approval was written for the earlier head ${HEAD}$`),
      ],
      [
        'merged at another head',
        (state) => {
          state.onMerge = { state: 'MERGED', headRefOid: OTHER }
        },
        true,
        new RegExp(`the head is now ${OTHER}; the approval was written for the earlier head ${HEAD}`),
      ],
      [
        'merged into another base',
        (state) => {
          state.onMerge = { baseRefName: 'main' }
        },
        true,
        /^it was merged into main, not dev$/,
      ],
    ]
    await rows(cases, async ([, change, merged, reason]) => {
      const here = site(t, change)
      const { reply, out } = await here.run()
      assert.deepEqual([reply.ok, reply.merged], [false, merged], out)
      if (reason) assert.match(reply.reason, reason)
      // One that is closed, or that someone else made a draft, needs no undo.
      const { onFail, locked } = here.state()
      const undone = merged === false && !onFail
      assert.deepEqual(here.writes(), ['ready', 'comment', 'merge', ...(undone ? ['undo'] : [])])
      assert.deepEqual(left(here), [onFail?.state ?? (merged === true ? 'MERGED' : 'OPEN'), undone || !!onFail?.isDraft])
      // Else the merge program could merge a later head before the undo.
      if (undone) assert.equal(locked, true, 'the lock of the merges is held during the undo')
    })
  })

  test('`not-yet` merges nothing, tells why and is tried again later, unless the head moved or it holds an `ask:` line that was not shown', async (t) => {
    const not = (reasons: string[], change: Partial<State> = {}, head?: string) =>
      site(t, (state) => {
        Object.assign(state, { gate: { answer: 'not-yet', reasons, ...(head && { head }) } }, change)
      })
    const got = await refused(not(['missing: a review', ...MERGE.reasons]), /the gate answers not-yet/)
    assert.deepEqual([got.reply.answer, got.reply.reasons, got.reply.later], ['not-yet', ['missing: a review', ...MERGE.reasons], true])
    assert.equal((await refused(not(['missing: a review'], { onGate: { headRefOid: OTHER } }), /the head is b{40}/)).reply.later, undefined)
    assert.equal((await refused(not(['missing: a review'], {}, OTHER), /the gate judged the head b{40}/)).reply.later, undefined)
    const { reply } = await refused(
      not(['missing: a review', 'ask: a test was removed']),
      /^the gate now answers not-yet with what was not shown: ask: a test was removed$/,
    )
    assert.deepEqual([reply.unshown, reply.later], [true, undefined])
  })

  test('a run of `check` on an older `dev` alone stops neither a read nor a merge, also when its line came or changed after the press; any other line does', async (t) => {
    const outdated = (dev: string) =>
      `missing: the run of \`check\` tested the join with dev ${'d'.repeat(40)}, which is out of date: since then dev, now ${dev.repeat(40)}, changed packages/a/b.ts`
    const not = (reasons: string[]) =>
      site(t, (state) => {
        state.gate = { answer: 'not-yet', reasons }
      })
    for (const [asks, answer] of [
      [MERGE.reasons, 'ask'],
      [[], 'merge'],
    ] as const) {
      const reasons = [outdated('e'), ...asks]
      const { reply } = await not(reasons).run(READ)
      assert.deepEqual([reply.answer, reply.reasons], [answer, reasons])
      // It was shown with an older `dev`, and not at all.
      for (const shown of [[outdated('f'), ...asks], asks])
        assert.equal((await not(reasons).run({ ...MERGE, answer, reasons: shown })).reply.merged, true, `${answer} ${shown}`)
    }
    const added = await refused(not([outdated('e'), 'ask: a test was removed']), /^the gate now answers ask with what was not shown: ask: a test was removed$/)
    assert.deepEqual([added.reply.unshown, added.reply.ready], [true, undefined])
    const ready = await refused(
      site(t, (state) => {
        state.pull.isDraft = false
        state.gate.reasons = ['ask: a test was removed']
      }),
      /what was not shown/,
    )
    assert.equal(ready.reply.ready, true)
    await refused(
      site(t, (state) => {
        state.gate.reasons = ['note: of another form']
      }),
      /what was not shown: note: of another form$/,
    )
    const others = [
      `missing: the head conflicts with the newest dev, ${OTHER}`,
      'missing: a review',
      'note: of another form',
      'missing: the check `check` is in_progress',
      `missing: the head does not hold the newest dev ${OTHER}, and no run of \`check\` that succeeded on it covers the join`,
      `missing: the head does not hold the newest dev ${OTHER}, and which dev the run of \`check\` tested cannot be told: why`,
    ]
    await rows(
      others.flatMap((other): [string, string[]][] => [
        [`beside it, ${other}`, [outdated('e'), other]],
        [other, [other]],
      ]),
      async ([, reasons]) => {
        await refused(not(reasons), /the gate answers not-yet/)
        assert.equal((await not(reasons).run(READ)).reply.answer, 'not-yet')
      },
    )
  })

  test('`ask` at the press, where `merge` was shown, merges nothing and names the new reasons', async (t) => {
    const here = site(t, (state) => {
      state.gate = { answer: 'ask', reasons: ['ask: a test was removed', 'ask: a dependency changes'] }
    })
    const got = await refused(here, /^the gate now answers ask with what was not shown: ask: a test was removed; ask: a dependency changes$/, {
      ...MERGE,
      answer: 'merge',
      reasons: ['met: all of it'],
    })
    assert.deepEqual([got.reply.answer, got.reply.reasons, got.reply.unshown], ['ask', ['ask: a test was removed', 'ask: a dependency changes'], true])
    // Also where the reasons read the same: it was not shown as one to decide.
    await refused(site(t), /^the gate now answers ask, where merge was shown$/, { ...MERGE, answer: 'merge' })
  })

  test('a reason that was not shown merges nothing; the same in another order, or fewer, merge, and so does `merge`', async (t) => {
    const shown = { ...MERGE, reasons: ['ask: one', 'ask: two'] }
    const more = site(t, (state) => {
      state.gate.reasons = ['ask: two', 'ask: three', 'ask: one']
    })
    const got = await refused(more, /^the gate now answers ask with what was not shown: ask: three$/, shown)
    assert.deepEqual([got.reply.reasons, got.reply.unshown], [['ask: two', 'ask: three', 'ask: one'], true])
    // Under `merge` the gate gives what holds, which names the newest dev and changes as it moves: nothing to decide.
    const cases: [string, string[]][] = [
      ['ask', ['ask: two', 'ask: one']],
      ['ask', ['ask: two']],
      ['merge', ['met: something new']],
    ]
    await rows(cases, async ([answer, reasons]) =>
      assert.equal(
        (
          await site(t, (state) => {
            state.gate = { answer, reasons }
          }).run(shown)
        ).reply.merged,
        true,
        `${reasons}`,
      ),
    )
    // The reasons that were shown make the line of a merge longer than 1 KiB.
    assert.equal((await site(t).start({ ...MERGE, reasons: [...MERGE.reasons, 'x'.repeat(2000)] }).done).reply.merged, true)
  })

  test('a checkout that is not there, or whose origin is not on GitHub, is told, the state is unknown, and it is tried again later', async (t) => {
    const here = site(t)
    const git = (...args: string[]) => execFileSync(GIT, ['-C', here.checkout, ...args], { env: { HOME: here.dir } })
    git('remote', 'set-url', 'origin', 'git@example.com:example/system.git')
    const unread = async (reason: RegExp) => {
      const got = await here.start(MERGE).done
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged, got.reply.later], [1, false, 'unknown', true], got.out)
      assert.match(got.reply.reason, reason)
    }
    await unread(/not a repository on github\.com$/)
    rmSync(here.checkout, { recursive: true })
    await unread(/not a repository on github\.com: .*No such file or directory/)
    assert.deepEqual(here.calls(), [])
  })

  test('a lock that cannot be made is tried again later; a system without the lock of Linux merges nothing, and still reads', async (t) => {
    const spent = `import { Server } from 'node:net'
      Server.prototype.listen = function () { process.nextTick(() => this.emit('error', Object.assign(new Error('listen EMFILE'), { code: 'EMFILE' }))); return this }`
    const here = site(t)
    const { status, reply } = unsent(
      here,
      await here.start(MERGE, { more: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(spent)}` } }).done,
      /^listen EMFILE$/,
    )
    assert.deepEqual([status, reply.later], [1, true])
    const more = { NODE_OPTIONS: '--import=data:text/javascript,Object.defineProperty(process,%22platform%22,{value:%22darwin%22})' }
    const got = unsent(here, await here.start(MERGE, { more }).done, /merging needs Linux; this is darwin/)
    assert.deepEqual([got.status, got.reply.later], [1, undefined], got.out)
    assert.equal((await here.start(READ, { more }).done).reply.ok, true)
  })

  test('`dev` whose `check` still runs, or has not begun, is merged into at once', async (t) => {
    const cases: [string, State['checks'], State['older']?][] = [
      ['one goes', [going(1)]],
      ['one is queued', [going(1, 'queued')], [[passed()]]],
      ['none', []],
      ['another name', [{ ...passed(), name: 'docs' }], [[], [passed()]]],
      // One that was cancelled or skipped says nothing, and what failed before a success is over.
      ['cancelled and skipped', [ended(3, 'cancelled')], [[ended(2, 'skipped')], [passed(1)], [ended(1, 'failure')]]],
      ['failed before a success', [ended(1, 'failure'), passed(2, 2)]],
      // The 21st commit is not looked at.
      ['the 21st failed', [going(2)], [...Array.from({ length: 19 }, () => []), [ended(1, 'failure')]]],
    ]
    await rows(cases, async ([, checks, older]) => {
      const got = await site(t, (state) => {
        state.checks = checks
        if (older) state.older = older
      }).run()
      assert.equal(got.reply.merged, true, got.out)
    })
  })

  test('while the newest run of `check` on `dev` that ended with a result did not succeed nothing is merged, also while a newer one goes, and it is tried again later', async (t) => {
    const cases: [string, State['checks'], string, State['older']?, State['onChecks']?][] = [
      ['failed', [ended(1, 'failure')], 'failure'],
      ['timed out, then cancelled', [ended(1, 'timed_out'), ended(2, 'cancelled')], 'timed_out'],
      ['failed after a success', [passed(1), ended(2, 'failure')], 'failure'],
      ['a newer one of its suite goes', [ended(1, 'failure'), { ...going(2), check_suite: { id: 1 } }], 'failure'],
      // The newer one is of a newer commit.
      ['a newer commit', [going(3)], 'failure', [[], [ended(2, 'failure')], [passed(1)]]],
      ['the 20th failed', [going(2)], 'failure', [...Array.from({ length: 18 }, () => []), [ended(1, 'failure')]]],
      // Something else is in the way as well.
      ['and closed', [ended(1, 'failure')], 'failure', undefined, { state: 'CLOSED' }],
      ['and another head', [ended(1, 'failure')], 'failure', undefined, { headRefOid: OTHER }],
    ]
    await rows(cases, async ([, checks, conclusion, older, onChecks]) => {
      const got = await refused(
        site(t, (state) => {
          state.checks = checks
          if (older) state.older = older
          if (onChecks) state.onChecks = onChecks
        }),
        new RegExp(`^\`check\` on dev ended ${conclusion}$`),
      )
      assert.deepEqual([got.reply.later, got.reply.red], onChecks ? [undefined, undefined] : [true, true])
    })
  })

  test('for a program every check suite of the newest commit of `dev` has to have succeeded, each by its newest run, else its merge stops', async (t) => {
    const cases: [string, State['checks'], string?][] = [
      ['another suite failed', [ended(1, 'failure'), passed(2)], '`check` on dev ended failure'],
      ['another suite goes', [going(1), passed(2)], '`check` on dev is in_progress'],
      ['cancelled', [ended(1, 'cancelled')], '`check` on dev ended cancelled'],
      ['none', [], '`check` has not run on the newest dev'],
      // Whatever the other suite does, this one stays red.
      ['one failed, one goes', [ended(1, 'failure'), going(2)], '`check` on dev ended failure'],
      [
        'a newer run of another suite',
        [passed(1, 1), ended(2, 'failure'), { ...ended(3, 'failure'), check_suite: { id: 1 } }, passed(4, 2)],
        '`check` on dev ended failure',
      ],
      ['every suite succeeded', [ended(1, 'failure'), passed(2), passed(3, 1)]],
    ]
    await rows(cases, async ([, checks, reason]) => {
      const here = site(t, (state) => {
        state.checks = checks
        state.pull.isDraft = false
      })
      const setup = { checkout: here.checkout, gate: '', seconds: (step: keyof typeof SECONDS) => SECONDS[step] }
      const progress = { step: '' }
      assert.equal(
        await bounded(
          { red: checks },
          progress,
          reader(setup, progress).then((github) => github.red()),
        ),
        reason,
      )
      const request = { do: 'merge' as const, number: 7, head: HEAD, answer: 'merge' as const, reasons: [] }
      const told = await bounded(request, progress, perform(setup, request, new Date(), progress, { records: 'the decision', comment: 'It is merged.' }))
      assert.deepEqual([told.merged, told.reason], [!reason, reason])
    })
  })

  test('two processes at once merge and comment once', async (t) => {
    const here = site(t, (state) => {
      state.gate.delay = 2000
    })
    // Another checkout of the same repository, whose origin writes its name in other cases: one lock holds both.
    const other = join(here.dir, 'another checkout')
    const git = (...args: string[]) => execFileSync(GIT, args, { env: { HOME: here.dir } })
    git('init', '--quiet', other)
    git('-C', other, 'remote', 'add', 'origin', `https://github.com/${here.state().repository.toUpperCase()}.git`)
    const got = await Promise.all([here.start(MERGE).done, here.start(MERGE, { from: other }).done])
    assert.deepEqual(
      got.map((one) => [one.status, one.reply.merged]),
      [
        [0, true],
        [0, true],
      ],
      got.map((one) => one.out).join(''),
    )
    assert.equal(here.state().comments.length, 1)
    assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
    assert.equal(here.gates().length, 1)
  })

  test('a lost reply of `ready`, the comment or the merge is read from GitHub: nothing is sent twice, and it goes on; when the merge is then refused, it is a draft again', async (t) => {
    await rows([['ready'], ['comment'], ['merge']], async ([lost]) => {
      const here = site(t, (state) => {
        state.lost = lost
      })
      const { reply, out } = await here.run()
      assert.deepEqual([reply.ok, reply.merged], [true, true], out)
      assert.equal(here.state().comments.length, 1)
      assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
    })
    const refusing = site(t, (state) => {
      state.lost = 'ready'
      state.onMerge = { headRefOid: OTHER }
    })
    assert.equal((await refusing.run()).reply.merged, false)
    assert.deepEqual([refusing.writes(), refusing.state().pull.isDraft], [['ready', 'comment', 'merge', 'undo'], true])
  })

  test('a `ready` that fails, and a comment that cannot be written or may not be, stop the merge, with that said and why, and it is not tried again', async (t) => {
    const older = `**Dashboard (approve command)**\n\nThe operator approved on the dashboard, at 2026-01-01 00:00:00 UTC, the merge of head \`${HEAD}\`. The approval holds for that head alone. This comment does not say that the pull request was merged.\n`
    const unseen = /^the comment that records the approval was not seen to be written, so no merge was sent: gh pr comment failed: could not comment$/
    const cases: [string, (state: State) => void, RegExp, string[]][] = [
      [
        'ready fails',
        (state) => {
          state.fail = 'ready'
        },
        /could not ready/,
        ['ready'],
      ],
      [
        'the comment fails',
        (state) => {
          state.fail = 'comment'
        },
        unseen,
        ['ready', 'comment', 'undo'],
      ],
      [
        'nothing else was sent before the comment',
        (state) => {
          state.fail = 'comment'
          state.pull.isDraft = false
        },
        unseen,
        ['comment'],
      ],
      // A second press does not merge on the comment of the first.
      [
        'an older comment of the command is there',
        (state) => {
          state.fail = 'comment'
          state.comments = [older]
        },
        unseen,
        ['ready', 'comment', 'undo'],
      ],
      [
        'not known whether it was written',
        (state) => {
          state.lost = 'comment'
          state.fail = 'comments'
        },
        /^whether the comment that records the approval was written is not known, so no merge was sent: gh pr comment failed: the answer was lost; .*could not comments$/,
        ['ready', 'comment', 'undo'],
      ],
    ]
    await rows(cases, async ([, change, reason, writes]) => {
      const here = site(t, change)
      const drafted = here.state().pull.isDraft
      const { reply, out } = await here.run()
      assert.deepEqual([reply.ok, reply.merged, reply.later], [false, false, undefined], out)
      assert.match(reply.reason, reason)
      assert.deepEqual([here.writes(), ...left(here)], [writes, 'OPEN', drafted])
      assert.equal(
        here.calls().some((args) => args.at(-1)!.includes('/issues/7/comments?')),
        writes.includes('comment'),
        'whether the comments were read',
      )
    })
  })

  test('merged by someone else while the comment fails: the answer says that it failed, and why', async (t) => {
    const cases: [string, (state: State) => void, RegExp][] = [
      [
        'it fails',
        () => {},
        /^it was merged already; only `gh pr ready` and the comment were sent\. .*; the comment that records the approval was not seen to be written, so no merge was sent: gh pr comment failed: could not comment$/,
      ],
      [
        'its reply is lost',
        (state) => {
          state.lost = 'comment'
          state.fail = 'comments'
        },
        /^it was merged already; .*; whether the comment that records the approval was written is not known, so no merge was sent: gh pr comment failed: the answer was lost; .*could not comments$/,
      ],
    ]
    await rows(cases, async ([, change, reason]) => {
      const here = site(t, (state) => {
        state.fail = 'comment'
        state.onFail = { state: 'MERGED' }
        change(state)
        // The reply of the comment is lost after someone else merged.
        if (state.lost) {
          delete state.onFail
          state.onComment = { state: 'MERGED' }
        }
      })
      const got = await here.run()
      assert.deepEqual([got.reply.ok, got.reply.merged], [true, true], got.out)
      assert.match(got.reply.reason, reason)
      assert.deepEqual(here.writes(), ['ready', 'comment'])
    })
  })

  test('after a merge call the pull request is read three times with a pause between: the first good read gives the answer, and without one it is unknown', async (t) => {
    const end =
      /cannot be read: .*could not reach github\.com.*; the approval is written on the pull request; look at https:\/\/github\.com\/example\/system\/pull\/7; `gh pr ready` was sent and is not undone$/
        .source
    const cases: [string, Partial<State>, RegExp?][] = [
      ['confirmed, never read', { fail: 'view-after-merge' }, new RegExp(`the merge was sent and ${end.replace('cannot be read', 'could not be read back')}`)],
      ['its reply lost, never read', { lost: 'merge', fail: 'view-after-merge' }, new RegExp(`the answer was lost.*${end}`)],
      ['confirmed, one failed read', { unread: 1 }],
      ['its reply lost, one failed read', { lost: 'merge', unread: 1 }],
    ]
    await rows(cases, async ([, change, reason]) => {
      const here = site(t, (state) => {
        Object.assign(state, change)
      })
      const { reply, out } = await here.run()
      if (reason) assert.match(reply.reason, reason)
      const ends = reason ? { ok: false, merged: 'unknown', reason: reply.reason, recorded: true } : { ok: true, merged: true }
      assert.deepEqual(reply, { number: 7, head: HEAD, url: URL, ...ends }, out)
      assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
      const reads = here.unread()
      assert.equal(reads.length, reason ? 3 : 1, 'the reads that failed')
      // A pause between two reads, so that a fault of a moment is over.
      assert.ok(
        reads.slice(1).every((read, at) => read - reads[at]! >= 900),
        `${reads}`,
      )
    })
  })
})

/**
 * Run the command with no file descriptor to spare at the moment it starts the program whose arguments hold `program`: a
 * preload takes them all for that one start. With `missing`, that program is not there instead. `meanwhile` is what
 * someone else did to the pull request by that moment.
 */
function starved(here: Site, program: string, missing = false, meanwhile?: Partial<State['pull']>): Promise<Run> {
  const preload = join(here.dir, 'starves.mjs')
  writeFileSync(
    preload,
    `import { ChildProcess } from 'node:child_process'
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
`,
  )
  return here.start(MERGE, { files: 256, more: { NODE_OPTIONS: `--import=${preload}` } }).done
}

describe('a program that cannot be started for want of file descriptors', LINUX, () => {
  const none = () => {}
  const merged = (state: State) => {
    state.onChecks = { state: 'MERGED' }
  }
  const cases: [string, string, (state: State) => void, number, boolean | 'unknown', RegExp, string[]][] = [
    ['git config', 'config --get', none, 1, 'unknown', /^git config could not start: spawn git EMFILE$/, []],
    ['gh pr view', 'pr view', none, 1, 'unknown', /^gh pr view could not start: .*EMFILE; and whether it was merged cannot be read/, []],
    ['the gate', 'approve-gate.ts', none, 1, false, /^the gate could not start: .*EMFILE$/, []],
    ['the read of `check`', 'check-runs', none, 1, false, /^the read of `check` on dev could not start: .*EMFILE$/, []],
    ['gh pr ready', 'pr ready', none, 1, false, /^gh pr ready could not start: spawn gh EMFILE$/, []],
    ['gh pr ready, merged by someone else', 'pr ready', merged, 0, true, /merged already; nothing was sent/, []],
    ['gh pr merge', 'pr merge', none, 1, false, /^gh pr merge could not start: spawn gh EMFILE$/, ['ready', 'comment', 'undo']],
    [
      'gh pr comment',
      'pr comment',
      none,
      1,
      false,
      /^the comment that records the approval could not be written, so no merge was sent: gh pr comment could not start: .*EMFILE$/,
      ['ready', 'undo'],
    ],
  ]
  test('each program is told as not started', async (t) => {
    await rows(cases, async ([, program, change, status, state, reason, writes]) => {
      const here = site(t, change)
      const got = await starved(here, program)
      assert.deepEqual([got.status, got.reply.merged], [status, state], got.out + got.err)
      assert.match(got.reply.reason, reason)
      assert.deepEqual(here.writes(), writes)
    })
  })

  test('a head that moved since the comment is told when the merge call could not start', async (t) => {
    const here = site(t)
    const got = await starved(here, 'pr merge', true, { headRefOid: OTHER })
    assert.deepEqual([got.status, got.reply.merged], [1, false], got.out + got.err)
    assert.match(
      got.reply.reason,
      new RegExp(`^gh pr merge could not start: .*ENOENT; the head is now ${OTHER}; the approval was written for the earlier head ${HEAD}$`),
    )
  })

  test('a draft that someone else marked ready when `gh pr ready` could not start stays ready when its merge is refused', async (t) => {
    const here = site(t, (state) => {
      state.onMerge = { headRefOid: OTHER }
    })
    const got = await starved(here, 'pr ready', true, { isDraft: false })
    assert.equal(got.reply.merged, false, got.out + got.err)
    // An undo could not start either: only the answer would tell of it.
    assert.match(got.reply.reason, new RegExp(`the approval was written for the earlier head ${HEAD}$`))
    assert.deepEqual([here.writes(), here.state().pull.isDraft], [['comment', 'merge'], false])
  })

  test('a comment that did not start is not told as sent, when someone else merged meanwhile', async (t) => {
    const here = site(t)
    const got = await starved(here, 'pr comment', true, { state: 'MERGED' })
    assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [0, true, true], got.out + got.err)
    assert.match(
      got.reply.reason,
      /^it was merged already; only `gh pr ready` was sent\. .*; the comment that records the approval could not be written, so no merge was sent: gh pr comment could not start: .*ENOENT$/,
    )
    assert.deepEqual(here.writes(), ['ready'])
  })
})

/** Hold the lock of the merges of the repository of a site, as another process would. */
async function holdLock(t: TestContext, here: Site): Promise<() => void> {
  const path = `\0system-approve:${createHash('sha256').update(here.state().repository.toLowerCase()).digest('hex')}`
  const server = createServer((socket) => socket.destroy())
  await new Promise<void>((done) => server.listen({ path }, done))
  const free = () => {
    server.close()
  }
  t.after(free)
  return free
}

/** Start the command for a site whose lock is held, and settle when it has tried the lock a second time: it waits. */
async function startWaiting(here: Site, input: object = MERGE) {
  const [preload, sign] = [join(here.dir, 'waits.mjs'), join(here.dir, 'waits')]
  writeFileSync(
    preload,
    `import { writeFileSync } from 'node:fs'
import { Server } from 'node:net'
const listen = Server.prototype.listen
let tries = 0
Server.prototype.listen = function (...args) {
  if (++tries === 2) writeFileSync(${JSON.stringify(sign)}, '')
  return listen.apply(this, args)
}
`,
  )
  const started = here.start(input, { more: { NODE_OPTIONS: `--import=${preload}` } })
  while (!existsSync(sign)) {
    assert.ok(started.child.exitCode === null && started.child.signalCode === null, 'the command ended before it waited')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return started
}

describe('a lock that is not free', LINUX, () => {
  test('a signal while the lock is waited for does not say "not merged"', async (t) => {
    const here = site(t)
    await holdLock(t, here)
    const waiter = await startWaiting(here)
    waiter.child.kill('SIGTERM')
    const got = await waiter.done
    assert.deepEqual([got.status, got.reply.merged], [1, 'unknown'], got.out)
    assert.match(got.reply.reason, /stopped by SIGTERM during waiting for the lock/)
  })

  test('a press of a day ago is carried out, and the comment has the time of the press that the request names', async (t) => {
    const pressed = new Date(Date.now() - 24 * 60 * 60_000).toISOString()
    const here = site(t)
    const got = await here.start({ ...MERGE, pressed }).done
    assert.equal(got.reply.merged, true, got.out + got.err)
    assert.ok(here.state().comments[0]!.includes(`, at ${pressed.slice(0, 19).replace('T', ' ')} UTC,`), here.state().comments[0])
    // A clock that runs up to a minute ahead: the comment has that time too, so that another try knows it, and is written then.
    // The command shows that it takes that time as it is; its function, which starts at once also on a busy machine, that it waits.
    await rows([['the command'], ['its function']], async ([name]) => {
      const ahead = site(t)
      const soon = Date.now() + 4_000
      const press = { ...MERGE, pressed: new Date(soon).toISOString() }
      const taken = await (name === 'the command' ? ahead.start(press).done : ahead.run(press))
      assert.equal(taken.reply.merged, true, taken.out)
      assert.ok(Date.now() >= soon, 'it ended before the time of the press')
      assert.ok(ahead.state().comments[0]!.includes(`, at ${new Date(soon).toISOString().slice(0, 19).replace('T', ' ')} UTC,`), ahead.state().comments[0])
    })
  })

  test('the approval is on the pull request when the command is killed during the merge call: another try of the press writes no second one, another press does, and what cannot be read before anything is sent is tried again', async (t) => {
    const press = { ...MERGE, pressed: new Date(Date.now() - 60_000).toISOString() }
    const here = site(t, (state) => {
      state.hang = 'merge'
    })
    const started = here.start(press)
    // It answers nothing.
    const cut = assert.rejects(started.done, /not one line/)
    await working(here, started)
    started.child.kill('SIGKILL')
    await cut
    assert.equal(here.state().pull.state, 'OPEN')
    assert.equal(here.state().comments.length, 1, 'the comment is written before the merge call')
    assert.match(here.state().comments[0]!, new RegExp(`the merge of head \`${HEAD}\``))
    here.set((state) => {
      delete state.hang
      state.fail = 'own'
      state.pull.isDraft = true
    })
    const unread = await here.run(press)
    assert.deepEqual([unread.reply.merged, unread.reply.later], [false, true], unread.out)
    here.set((state) => {
      delete state.fail
    })
    for (const [name, request, comments] of [
      ['the same press', press, 1],
      ['another press', { ...press, pressed: new Date().toISOString() }, 2],
      ['one without a time', MERGE, 3],
    ] as const) {
      here.set((state) => {
        state.pull.state = 'OPEN'
      })
      assert.equal((await here.run(request)).reply.merged, true, name)
      assert.equal(here.state().comments.length, comments, name)
    }
  })

  test('without the time of a press the comment has that at which the request was read, before the wait for the lock and the gate', async (t) => {
    const here = site(t, (state) => {
      state.gate.delay = 1000
    })
    const free = await holdLock(t, here)
    const second = (time: number) => Math.floor(time / 1000)
    const started = second(Date.now())
    const waiter = await startWaiting(here)
    const waiting = second(Date.now())
    // The comment names whole seconds: the lock is free only in a later one, and the gate ends later still.
    while (second(Date.now()) === waiting) await new Promise((resolve) => setTimeout(resolve, 20))
    free()
    const got = await waiter.done
    assert.equal(got.reply.merged, true, got.out + got.err)
    const named = /, at (\S+) (\S+) UTC,/.exec(here.state().comments[0]!)!
    const at = second(Date.parse(`${named[1]}T${named[2]}Z`))
    assert.ok(started <= at && at <= waiting, `the comment names ${at - waiting} s after the command waited for the lock`)
  })

  test('after a wait, a first read that fails is unknown', async (t) => {
    const here = site(t, (state) => {
      state.fail = 'view'
    })
    const free = await holdLock(t, here)
    const waiter = await startWaiting(here)
    free()
    const got = await waiter.done
    assert.deepEqual([got.status, got.reply.merged, got.reply.later], [1, 'unknown', true], got.out)
    assert.match(got.reply.reason, /could not view.*cannot be read/)
  })

  test('the pull request is read once more: unknown while it is open or cannot be read, merged when it is', async (t) => {
    const cases: [string, (state: State) => void, boolean | 'unknown', RegExp, object?][] = [
      [
        'it cannot be read',
        (state) => {
          state.fail = 'view'
        },
        'unknown',
        /could not view/,
      ],
      ['open', () => {}, 'unknown', /it is open/],
      [
        'closed',
        (state) => {
          state.pull.state = 'CLOSED'
        },
        false,
        /the pull request is closed/,
      ],
      [
        'merged',
        (state) => {
          state.pull.state = 'MERGED'
        },
        true,
        /merged already/,
      ],
      ['a draft again', () => {}, 'unknown', /; the pull request is a draft again; it is open/, { ...MERGE, ready: true }],
    ]
    await rows(cases, async ([, change, merged, reason, input]) => {
      const here = site(t, change)
      await holdLock(t, here)
      const { status, reply, out } = await here.start(input ?? MERGE, { limit: 8 }).done
      assert.deepEqual([status, reply.merged, reply.later], [merged === true ? 0 : 1, merged, merged === 'unknown' && !input ? true : undefined], out)
      assert.match(reply.reason, reason)
      assert.doesNotMatch(reply.reason, /still running/)
      if (merged !== true) assert.match(reply.reason, /not free after 8 s, and nothing was sent/)
      assert.deepEqual([here.writes(), here.gates()], [[], []])
    })
  })
})

test('one press on the dashboard waits for a review of the head, for a checkout that cannot be read and for a red `dev`, is merged once all are there, a day later, and its comment has the time of the press', {
  skip: LINUX.skip,
  timeout: LIMIT,
}, async (t) => {
  const here = site(t)
  const { setTimeout: real } = globalThis
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // The server's clock, a day behind at the press.
  let behind = 24 * 60 * 60_000
  const command: [string, ...string[]] = [NODE, ENTRY, '--gate', GATE, here.checkout]
  const approve = approvals({ repository: 'example/system', command, env: here.env }, { now: () => Date.now() - behind })
  t.after(() => approve.stop())
  const until = async (what: () => unknown) => {
    for (const end = performance.now() + LIMIT / 4; !what(); await new Promise((done) => real(done, 20)))
      assert.ok(performance.now() < end, JSON.stringify(approve.state(7)))
  }
  approve.read(7)
  await until(() => approve.state(7).read)
  const { head, shown } = approve.state(7).read!
  here.set((state) => {
    state.gate = { answer: 'not-yet', reasons: ['missing: a review', ...MERGE.reasons] }
    state.checks = [ended(1, 'failure')]
  })
  approve.merge(7, head!, shown!)
  const { at } = approve.told().presses[0]!
  await until(() => approve.state(7).merge!.waits || approve.state(7).merge!.ended)
  assert.deepEqual([approve.state(7).merge!.waits, approve.state(7).merge!.reasons], ['gate', ['missing: a review', ...MERGE.reasons]])
  // What cannot be read before anything was sent leaves it waiting.
  renameSync(here.checkout, `${here.checkout} away`)
  t.mock.timers.tick(60_000)
  await until(() => (approve.state(7).merge!.waits === 'again' && approve.state(7).merge!.reason) || approve.state(7).merge!.ended)
  assert.match(approve.state(7).merge!.reason!, /not a repository on github\.com/)
  assert.equal(approve.state(7).merge!.ended, undefined)
  renameSync(`${here.checkout} away`, here.checkout)
  behind = 0
  here.set((state) => {
    state.gate = { answer: 'ask', reasons: MERGE.reasons }
  })
  t.mock.timers.tick(60_000)
  await until(() => approve.state(7).merge!.waits === 'dev' || approve.state(7).merge!.ended)
  assert.equal(approve.state(7).merge!.reason, '`check` on dev ended failure')
  assert.deepEqual(here.writes(), [])
  here.set((state) => {
    state.checks = [ended(1, 'failure'), passed(2)]
  })
  t.mock.timers.tick(60_000)
  await until(() => approve.state(7).merge!.ended)
  assert.equal(approve.state(7).merge!.merged, true, JSON.stringify(approve.state(7)))
  assert.deepEqual(here.writes(), ['ready', 'comment', 'merge'])
  assert.ok(here.state().comments[0]!.includes(`, at ${at.slice(0, 19).replace('T', ' ')} UTC,`), `${at}: ${here.state().comments[0]}`)
})

test(
  'an approval of a pull request that was ready at the read, or at a try after it, ends when it is a draft again, also after a new start of the dashboard',
  { skip: LINUX.skip, timeout: LIMIT },
  (t) =>
    rows(
      [
        ['ready at the read', false],
        ['ready at a try after it', true],
      ] as const,
      async ([, isDraft]) => {
        const here = site(t, (state) => {
          state.pull.isDraft = isDraft
        })
        const file = join(here.dir, 'ui', 'approvals.json')
        const command: [string, ...string[]] = [NODE, ENTRY, '--gate', GATE, here.checkout]
        const start = () => {
          const page = approvals({ repository: 'example/system', command, env: here.env }, { file })
          t.after(() => page.stop())
          return page
        }
        const until = async (what: () => unknown) => {
          for (const end = performance.now() + LIMIT / 4; !what(); await new Promise((done) => setTimeout(done, 20))) assert.ok(performance.now() < end)
        }
        const first = start()
        first.read(7)
        await until(() => first.state(7).read)
        const { head, shown } = first.state(7).read!
        here.set((state) => {
          state.gate = { answer: 'not-yet', reasons: ['missing: a review', ...MERGE.reasons] }
          state.pull.isDraft = false
        })
        first.merge(7, head!, shown!)
        await until(() => first.state(7).merge!.waits === 'gate')
        await first.stop()
        here.set((state) => {
          state.gate = { answer: 'ask', reasons: MERGE.reasons }
          state.pull.isDraft = true
        })
        const second = start()
        second.start()
        await until(() => second.state(7).merge!.ended)
        const { merged, reason } = second.state(7).merge!
        assert.deepEqual([merged, reason, here.writes()], [false, 'the pull request is a draft again', []])
      },
    ),
)

test('the time limits are those the page of the merge command says', () => {
  const page = readFileSync(join(import.meta.dirname, '..', 'docs', 'merge-command.md'), 'utf8').replace(/\s+/g, ' ')
  const [, short, gh, gate] = /(\d+) seconds for the request and for `git`, (\d+) for each call of `gh`, (\d+) minutes for the gate/.exec(page)!.map(Number)
  const lock = Number(/gives up after (\d+) minutes of waiting/.exec(page)![1])
  assert.deepEqual(SECONDS, { input: short, git: short, gh, gate: gate! * 60, lock: lock * 60 })
  assert.deepEqual([SECONDS.gate, SECONDS.lock], [600, 900])
})

describe('closed to anything else', { concurrency: true }, () => {
  const merge = (more: object) => JSON.stringify({ ...MERGE, ...more })
  const cases: [string, string | (() => string), RegExp][] = [
    ['an unknown field', merge({ admin: true }), /a field it does not know/],
    ['a field of `merge` with `read`', JSON.stringify({ ...READ, head: HEAD }), /a field it does not know/],
    ['`__proto__`', `{"do":"read","number":7,"__proto__":{}}`, /a field it does not know/],
    ['another `do`', merge({ do: 'close' }), /`do` is `read` or `merge`/],
    ['no `do`', '{"number":7}', /`do` is `read` or `merge`/],
    ...['"7"', '0', '-1', '1.5', '1e400', '9007199254740993', 'null', '"--admin"', '[7]'].map((number): [string, string, RegExp] => [
      `the number ${number}`,
      `{"do":"read","number":${number}}`,
      /`number` is/,
    ]),
    ...[undefined, 'A'.repeat(40), 'a'.repeat(39), 'a'.repeat(41), '--admin', `${HEAD}\n--admin`, `$(touch x)`, [HEAD]].map(
      (head): [string, string, RegExp] => [`the head ${JSON.stringify(head)}`, merge({ head }), /`head` is/],
    ),
    ...[undefined, 'not-yet', 'yes', ['ask']].map((answer): [string, string, RegExp] => [
      `the shown answer ${JSON.stringify(answer)}`,
      merge({ answer }),
      /`answer` is/,
    ]),
    ...[undefined, null, 'ask: the operator decides', [1], {}].map((reasons): [string, string, RegExp] => [
      `the shown reasons ${JSON.stringify(reasons)}`,
      merge({ reasons }),
      /`reasons` is/,
    ]),
    ...[null, 1, '', 'now', '2026-01-15', '2026-02-30T10:00:00.000Z', [new Date().toISOString()]].map((pressed): [string, string, RegExp] => [
      `the time of the press ${JSON.stringify(pressed)}`,
      merge({ pressed }),
      /`pressed` is/,
    ]),
    // The time is taken when the case is tried, however long after the list was made that is.
    ['a press in the future', () => merge({ pressed: new Date(Date.now() + 2 * 60_000).toISOString() }), /`pressed` lies in the future/],
    ...[false, null, 1].map((ready): [string, string, RegExp] => [`that it was ready as ${JSON.stringify(ready)}`, merge({ ready }), /`ready` is/]),
    ['the time of a press with `read`', JSON.stringify({ ...READ, pressed: new Date().toISOString() }), /a field it does not know/],
    ['text that is not JSON', 'merge 7', /not JSON/],
    ['a list', '[]', /not an object/],
    ['`null`', 'null', /not an object/],
    ['no line', '', /not JSON/],
  ]
  test('every request of another form is refused', async () => {
    await rows(cases, async ([, input, reason]) => assert.throws(() => requestOf(typeof input === 'string' ? input : input()), reason))
  })

  test('a line that is none, or not one alone, or too long, is refused before anything is asked', async (t) => {
    // No row may change anything of the site, so one is made for all of them.
    const here = site(t)
    const lines: [string, string, RegExp][] = [
      ['not JSON', 'merge 7', /not JSON/],
      ['a second line', `${merge({})}\n${merge({})}\n`, /a second line/],
      ['an empty second line', `${merge({})}\n\n`, /a second line/],
      ['a line one byte too long', `${merge({}).padEnd(LINE + 1)}\n`, /over 2 MiB/],
      ['a byte too many with no end of line', merge({}).padEnd(LINE + 1), /over 2 MiB/],
    ]
    await rows(lines, async ([, input, reason]) => {
      const got = await here.start(input).done
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, false], got.out)
      assert.match(got.reply.reason, reason)
    })
    assert.deepEqual([here.calls(), here.gates()], [[], []])
  })

  test('a line over 2 MiB is refused without waiting for its end', async (t) => {
    const here = site(t)
    const child = spawn(NODE, [ENTRY, '--gate', GATE, here.checkout], { env: { PATH: BIN }, timeout: 120_000 })
    let out = ''
    child.stdout.on('data', (chunk) => {
      out += chunk
    })
    child.stdin.on('error', () => {})
    child.stdin.write('x'.repeat(LINE + 2))
    const status = await new Promise((resolve) => child.on('close', resolve))
    assert.equal(status, 1, out)
    assert.match(JSON.parse(out).reason, /over 2 MiB/)
  })

  test('nothing of a request is taken from the arguments or `SSH_ORIGINAL_COMMAND`, and a line of 1024 bytes is taken', async (t) => {
    const here = site(t)
    const argued = await here.start(READ, { args: [JSON.stringify(MERGE)] }).done
    assert.deepEqual([argued.status, argued.reply.ok], [1, false])
    assert.match(argued.reply.reason, /usage/)
    assert.deepEqual(here.calls(), [])
    const got = await here.start(`${JSON.stringify(READ).padEnd(1024)}\n`, { more: { SSH_ORIGINAL_COMMAND: JSON.stringify(MERGE) } }).done
    assert.deepEqual([got.reply.ok, got.reply.answer], [true, 'ask'], got.out)
    assert.deepEqual(here.writes(), [])
  })
})

describe('what never answers', LINUX, () => {
  /** Above what a step of a stand-in takes on a busy machine. */
  const limit = 8
  test('each program that never answers ends the command, is named and leaves no process', async (t) => {
    const hangs: [string, (state: State) => void, RegExp, number, boolean | 'unknown', string[]?][] = [
      [
        '`gh pr view`',
        (state) => {
          state.hang = 'view'
        },
        /gh pr view did not answer within 8 s/,
        4,
        'unknown',
      ],
      [
        'the gate',
        (state) => {
          state.gate.hang = true
        },
        /the gate did not answer within 8 s/,
        2,
        false,
      ],
      [
        'the read of `check`',
        (state) => {
          state.hang = 'checks'
        },
        /the read of `check` on dev did not answer within 8 s/,
        2,
        false,
      ],
      [
        '`gh pr ready`',
        (state) => {
          state.hang = 'ready'
        },
        /gh pr ready did not answer within 8 s/,
        2,
        false,
      ],
      // It may still arrive, and no merge is sent.
      [
        '`gh pr comment`',
        (state) => {
          state.hang = 'comment'
        },
        /^the comment that records the approval was not seen to be written, so no merge was sent: gh pr comment did not answer within 8 s$/,
        2,
        false,
        ['ready', 'comment', 'undo'],
      ],
      [
        '`gh pr merge`',
        (state) => {
          state.hang = 'merge'
        },
        /gh pr merge did not answer within 8 s/,
        2,
        'unknown',
      ],
    ]
    await rows(hangs, async ([, change, reason, processes, merged, writes]) => {
      const here = site(t, change)
      const got = await here.start(MERGE, { limit }).done
      assert.deepEqual([got.status, got.reply.merged], [1, merged], got.out)
      assert.match(got.reply.reason, reason)
      if (writes) assert.deepEqual(here.writes(), writes)
      await allEnded(here, processes)
    })
  })

  test('a gate that fails or hits its limit, with a state that cannot be read after it, is answered unknown', async (t) => {
    await rows(
      [
        ['fails', { fails: 'no Host answers' }, /the gate gave no answer/],
        ['hits its limit', { hang: true }, /the gate did not answer within 8 s/, limit],
      ] as const,
      async ([, gate, reason, seconds]) => {
        const here = site(t, (state) => {
          Object.assign(state.gate, gate)
          state.onGate = { state: 'MERGED' }
          state.fail = 'view-after-merge'
        })
        const { reply, out } = await here.run(MERGE, seconds)
        assert.deepEqual([reply.ok, reply.merged], [false, 'unknown'], out)
        assert.match(reply.reason, reason)
        assert.match(reply.reason, /cannot be read: .*could not reach github.com/)
        assert.deepEqual(here.writes(), [])
      },
    )
  })

  test('a process that left its group and holds a pipe does not keep the command from ending', async (t) => {
    const here = site(t, (state) => {
      state.gate.escapes = true
    })
    const got = await here.start(READ, { limit }).done
    assert.equal(got.reply.ok, true, got.out)
  })

  test('the whole answer of a gate is read, also when the command was held up for longer than the wait after its exit', async (t) => {
    // More than one read of a pipe takes, 64 KiB, and less than a pipe holds: the gate ends without a read.
    const reasons = Array.from({ length: 1500 }, (_, at) => `ask: ${at} ${'x'.repeat(60)}`)
    const here = site(t, (state) => {
      state.gate.reasons = reasons
    })
    const preload = join(here.dir, 'holds.mjs')
    // The loop reads what a program said before it tells of an exit. Another program that has ended makes it tell of the
    // exit of the gate first: the gate goes on only in the read of that program, which waits until the gate has ended.
    writeFileSync(
      preload,
      `import { ChildProcess, spawn as start } from 'node:child_process'
import { readFileSync } from 'node:fs'
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
// This wait holds up the signal that ends a hung run as well, so it has an end of its own, before that signal.
const ended = (what, pid) => {
  for (const from = performance.now(); !readFileSync('/proc/' + pid + '/stat', 'utf8').includes(') Z '); pause(10))
    if (performance.now() - from > ${LIMIT / 2}) throw new Error(what + ' did not end in ${LIMIT / 2000} s')
}
const spawn = ChildProcess.prototype.spawn
ChildProcess.prototype.spawn = function (options) {
  if (!options.args.join(' ').includes('approve-gate.ts')) return spawn.call(this, options)
  const other = start('/bin/echo', ['x'])
  ended('the other program', other.pid)
  const failed = spawn.call(this, options)
  this.kill('SIGSTOP')
  other.stdout.once('data', () => {
    this.kill('SIGCONT')
    ended('the gate', this.pid)
  })
  // Once the command has begun its wait after the exit, for longer than that.
  this.once('exit', () => process.nextTick(pause, 1500))
  return failed
}
`,
    )
    const got = await here.start(READ, { more: { NODE_OPTIONS: `--import=${preload}` } }).done
    assert.deepEqual([got.reply.ok, got.reply.reasons], [true, reasons], got.out.slice(0, 500))
  })

  test('a process the gate left is ended with it', async (t) => {
    const here = site(t, (state) => {
      state.gate.leaves = true
    })
    assert.equal((await here.start(READ).done).reply.ok, true)
    await allEnded(here, 1)
  })

  test('an input that is never closed ends the command', async (t) => {
    const here = site(t)
    const child = spawn(NODE, [ENTRY, '--gate', GATE, '--limit', '1', here.checkout], { env: { PATH: BIN }, timeout: LIMIT })
    let out = ''
    child.stdout.on('data', (chunk) => {
      out += chunk
    })
    child.stdin.write(JSON.stringify(MERGE))
    const status = await new Promise((resolve) => child.on('close', resolve))
    assert.equal(status, 1)
    assert.match(JSON.parse(out).reason, /reading the request did not answer within 1 s/)
    assert.deepEqual(here.calls(), [])
  })

  test('a signal ends the command and what it started, and says where it stopped', async (t) => {
    const signals: [NodeJS.Signals, (state: State) => void, RegExp][] = [
      [
        'SIGTERM',
        (state) => {
          state.gate.hang = true
        },
        /stopped by SIGTERM during the gate/,
      ],
      [
        'SIGINT',
        (state) => {
          state.hang = 'merge'
        },
        /stopped by SIGINT during gh pr merge/,
      ],
      [
        'SIGHUP',
        (state) => {
          state.hang = 'comment'
        },
        /stopped by SIGHUP during gh pr comment/,
      ],
    ]
    await rows(signals, async ([signal, change, reason]) => {
      const here = site(t, change)
      const started = here.start(MERGE)
      await working(here, started)
      started.child.kill(signal)
      const got = await started.done
      assert.deepEqual([got.status, got.reply.ok, got.reply.merged], [1, false, 'unknown'], got.out)
      assert.match(got.reply.reason, reason)
      await allEnded(here, 2)
    })
  })
})
