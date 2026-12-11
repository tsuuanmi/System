/**
 * WW4: the report of packages/runtime-web/bin/web-canary. The runs and the report are read through a fake `system` (SYSTEM_BIN) that serves
 * scripted records, so the arithmetic and the gate are checked without an account, a Host or a browser. Moved from
 * packages/testing/smoke/web-canary.test.ts (web-3a), which keeps the tests that need a Host.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { repo } from '../../testing/support/cli.ts'

const canary = join(repo, 'packages', 'runtime-web', 'bin', 'web-canary')
// Async, so the tests of this file run concurrently: each one spends its time waiting on the canary's many `system` spawns, not on CPU.
const run = (args: string[], env: Record<string, string> = {}) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, [canary, ...args], { env: { ...process.env, ...env } })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdout += d
    })
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      stderr += d
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, stderr })
    })
  })

// A fake `system`: serves db.json, appends each call to calls.json, and admits a Work on `work submit`
// with the next scripted outcome of its --worker.
const fake = `#!/usr/bin/env node
const fs = require('node:fs')
const db = JSON.parse(fs.readFileSync(process.env.FAKE_DB, 'utf8'))
const args = process.argv.slice(2)
const log = fs.existsSync(process.env.FAKE_CALLS) ? JSON.parse(fs.readFileSync(process.env.FAKE_CALLS, 'utf8')) : []
log.push(args)
fs.writeFileSync(process.env.FAKE_CALLS, JSON.stringify(log))
const [a, b] = args
if (a === 'workers') process.stdout.write(b === '--json' ? db.workers : 'registered: web/chatgpt/a\\n')
else if (a === 'task') process.stdout.write((args.at(-1).includes('Cite one page') ? db.oldTask : db.task) + '\\n')
else if (a === 'work' && b === 'list' && args[2] === '--json') process.stdout.write(JSON.stringify(Object.entries(db.works).map(([id, r]) => ({ id, status: r.state.status, specId: 'sha256:spec' }))))
else if (a === 'work' && b === 'list') for (const [id, r] of Object.entries(db.works)) process.stdout.write(id + '  ' + r.state.status.padEnd(9) + '  sha256:spec\\n')
else if (a === 'artifact' && b === 'cat') process.stdout.write(db.artifacts[args[2]])
else if (a === 'work' && b === 'show' && args[2] === '--ndjson') for (const id of args.slice(3)) { if (!(db.omit ?? []).includes(id)) process.stdout.write(JSON.stringify({ id, ...db.works[id] }) + '\\n') }
else if (a === 'work' && b === 'show') process.stdout.write(JSON.stringify(db.works[args[2]]))
else if (a === 'work' && b === 'submit') {
  const worker = args[args.indexOf('--worker') + 1]
  const next = db.script[worker].shift()
  db.works[next.id] = next.record
  fs.writeFileSync(process.env.FAKE_DB, JSON.stringify(db))
  process.stdout.write(next.id + '\\n')
  process.exit(next.record.state.status === 'succeeded' ? 0 : 1)
} else process.exit(2)
`

const TASK = `sha256:${createHash('sha256').update('canary').digest('hex')}`
const OLD_TASK = `sha256:${createHash('sha256').update('old canary').digest('hex')}`
// What `system workers --json` prints, reduced to what the canary reads: `c` is configured and not a registered Worker.
const WEB = JSON.stringify({
  registered: ['web/chatgpt/a', 'web/chatgpt/b', 'claude-code/1'],
  accounts: [
    { ref: 'web/chatgpt/a', runtime: 'web', available: true },
    { ref: 'web/chatgpt/b', runtime: 'web', available: true },
    { ref: 'web/chatgpt/c', runtime: 'web', available: false },
    { ref: 'claude-code/1', runtime: 'claude-code', available: true },
  ],
})

/**
 * A Work record as `work show` prints it, reduced to what the canary reads. `stage` is where it stopped:
 * investigate (the Worker step failed with `reason`), citations (the verifier's verdict, with `reason`, was not a pass)
 * or accept (a later step; `reason` is the Work's).
 */
function record(
  account: string,
  at: string,
  seconds: number,
  outcome: 'succeeded' | 'failed' | 'held' | 'running',
  stage?: string,
  reason?: string,
  input = TASK,
) {
  const end = new Date(Date.parse(at) + seconds * 1000).toISOString()
  const done = { state: 'succeeded', outputs: {} }
  const steps: Record<string, { state: string; outputs: Record<string, string>; verdict?: string }> = {
    investigate: { state: 'succeeded', outputs: { report: 'sha256:r', sources: 'sha256:s' } },
    citations: { ...done, verdict: 'pass' },
    accept: done,
  }
  // The step asks tier.standard (workflows/research.yaml, WW8b): a run dispatched without a tier is of an older series.
  const events: Record<string, unknown>[] = [
    { type: 'admitted', at, input, worker: account },
    { type: 'dispatched', stepId: 'investigate', at, capability: 'research,web-search,tier.standard' },
  ]
  if (stage === 'investigate') {
    steps.investigate = { state: 'failed', outputs: {} }
    events.push({ type: 'observed', stepId: 'investigate', status: 'failed', at, reason })
  } else if (stage === 'citations') {
    steps.citations!.verdict = 'inconclusive'
    events.push({ type: 'verified', stepId: 'citations', verdict: 'inconclusive', at, reason })
  } else if (stage) steps[stage] = { state: 'failed', outputs: {} }
  const why = stage === 'investigate' ? 'step investigate failed' : reason
  if (outcome !== 'running') events.push({ type: 'terminal', at: end, outcome, reason: why ?? '' })
  return { events, state: { status: outcome, steps, reason: outcome === 'running' ? undefined : why } }
}

/** The same record with the step IDs of a Work on the canary that `uses: research.yaml` (i-4): `research.` in front of the research steps. */
function joined(r: ReturnType<typeof record>) {
  const name = (id: string) => (id === 'investigate' || id === 'citations' ? `research.${id}` : id)
  return {
    events: r.events.map((e) => (typeof e.stepId === 'string' ? { ...e, stepId: name(e.stepId) } : e)),
    state: { ...r.state, steps: Object.fromEntries(Object.entries(r.state.steps).map(([id, s]) => [name(id), s])) },
  }
}

function setup(
  works: Record<string, unknown>,
  script: Record<string, { id: string; record: unknown }[]> = {},
  artifacts: Record<string, string> = {},
  omit: string[] = [],
) {
  const dir = mkdtempSync(join(tmpdir(), 'canary-fake-'))
  const bin = join(dir, 'system')
  writeFileSync(bin, fake)
  chmodSync(bin, 0o755)
  writeFileSync(join(dir, 'db.json'), JSON.stringify({ workers: WEB, task: TASK, oldTask: OLD_TASK, works, script, artifacts, omit }))
  const env = { SYSTEM_BIN: bin, FAKE_DB: join(dir, 'db.json'), FAKE_CALLS: join(dir, 'calls.json') }
  const calls = () => JSON.parse(readFileSync(env.FAKE_CALLS, 'utf8')) as string[][]
  return { dir, env, calls }
}

describe('web-canary report', { concurrency: true }, () => {
  test('i-4: the canary report counts runs with the old step IDs and runs with the joined ones in one series', { timeout: 60_000 }, async () => {
    const t = (n: number) => `2026-11-0${n}T00:00:00.000Z`
    const mixed = setup({
      'work:1': record('web/chatgpt/a', t(1), 5, 'succeeded'),
      'work:2': joined(record('web/chatgpt/a', t(2), 5, 'succeeded')),
      'work:3': record('web/chatgpt/a', t(3), 5, 'failed', 'investigate', 'timed out'),
      'work:4': joined(record('web/chatgpt/a', t(4), 5, 'failed', 'investigate', 'timed out')),
      'work:5': record('web/chatgpt/a', t(5), 5, 'failed', 'citations', 'no quote'),
      'work:6': joined(record('web/chatgpt/a', t(6), 5, 'failed', 'citations', 'no quote')),
    })
    const old = setup({
      'work:1': record('web/chatgpt/a', t(1), 5, 'succeeded'),
      'work:2': record('web/chatgpt/a', t(2), 5, 'succeeded'),
      'work:3': record('web/chatgpt/a', t(3), 5, 'failed', 'investigate', 'timed out'),
      'work:4': record('web/chatgpt/a', t(4), 5, 'failed', 'investigate', 'timed out'),
      'work:5': record('web/chatgpt/a', t(5), 5, 'failed', 'citations', 'no quote'),
      'work:6': record('web/chatgpt/a', t(6), 5, 'failed', 'citations', 'no quote'),
    })
    try {
      const a = await run(['--report'], mixed.env)
      const b = await run(['--report'], old.env)
      assert.equal(a.status, b.status, a.stderr)
      assert.equal(a.stdout, b.stdout)
      assert.match(a.stdout, /worker-failed: investigate: timed out/)
    } finally {
      rmSync(mixed.dir, { recursive: true, force: true })
      rmSync(old.dir, { recursive: true, force: true })
    }
  })

  test('a run submits the canary once to each chatgpt-web Account, one after the other, and prints a line per Work', { timeout: 60_000 }, async () => {
    const t = '2026-11-08T00:00:00.000Z'
    const s = setup(
      {},
      {
        'web/chatgpt/a': [{ id: 'work:1', record: record('web/chatgpt/a', t, 42.5, 'succeeded') }],
        'web/chatgpt/b': [{ id: 'work:2', record: record('web/chatgpt/b', t, 7, 'failed', 'investigate', 'the answer never stabilised') }],
      },
    )
    try {
      const ran = await run([], s.env)
      assert.equal(ran.status, 1, ran.stderr)
      assert.deepEqual(
        ran.stdout
          .trim()
          .split('\n')
          .map((l) => l.split(/\s+/)),
        [
          ['web/chatgpt/a', 'work:1', 'succeeded', '42.5'],
          ['web/chatgpt/b', 'work:2', 'failed', '7.0'],
        ],
      )
      const submits = s.calls().filter((c) => c[0] === 'work' && c[1] === 'submit')
      assert.equal(submits.length, 2)
      for (const [i, ref] of ['web/chatgpt/a', 'web/chatgpt/b'].entries()) {
        const args = submits[i]!
        assert.equal(args[args.indexOf('--worker') + 1], ref)
        assert.equal(args[args.indexOf('--input') + 1], TASK)
        assert.match(args[args.indexOf('--workflow') + 1]!, /workflows\/canary\.yaml$/)
      }
    } finally {
      rmSync(s.dir, { recursive: true, force: true })
    }
  })

  test('a run exits 0 when every Work succeeded', { timeout: 60_000 }, async () => {
    const t = '2026-11-08T00:00:00.000Z'
    const s = setup(
      {},
      {
        'web/chatgpt/a': [{ id: 'work:1', record: record('web/chatgpt/a', t, 4, 'succeeded') }],
        'web/chatgpt/b': [{ id: 'work:2', record: record('web/chatgpt/b', t, 5, 'succeeded') }],
      },
    )
    try {
      const ran = await run([], s.env)
      assert.equal(ran.status, 0, ran.stderr)
      assert.equal(ran.stdout.trim().split('\n').length, 2)
    } finally {
      rmSync(s.dir, { recursive: true, force: true })
    }
  })

  test('a `work show --ndjson` that leaves one Work out still gives every other run its own record', { timeout: 60_000 }, async () => {
    const works: Record<string, unknown> = {}
    for (const [i, id] of ['work:0', 'work:1', 'work:2'].entries())
      works[id] = record('web/chatgpt/a', `2026-11-0${i + 1}T00:00:00.000Z`, 5, i === 2 ? 'failed' : 'succeeded', i === 2 ? 'investigate' : undefined, 'x')
    const s = setup(works, {}, {}, ['work:1'])
    try {
      const ran = await run(['--report'], s.env)
      assert.match(ran.stderr, /work:1/, ran.stderr)
      assert.match(ran.stdout, /runs 2 /, ran.stdout)
      assert.match(ran.stdout, /work:2 +web\/chatgpt\/a +worker-failed/, ran.stdout)
    } finally {
      rmSync(s.dir, { recursive: true, force: true })
    }
  })

  const at = (n: number) => new Date(Date.parse('2026-11-01T00:00:00Z') + n * 3600_000).toISOString()

  /** 50 runs over two Accounts, one held by the verifier and one Worker step failure, an older Task's run and one in flight. */
  function fiftyRuns() {
    const works: Record<string, unknown> = {}
    let n = 0
    // a: 25 runs, 24 pass, one held by the verifier; b: 25 runs, 24 pass, one Worker step failure.
    for (const account of ['web/chatgpt/a', 'web/chatgpt/b']) {
      for (let i = 0; i < 25; i++) {
        works[`work:${n}`] =
          i !== 12
            ? record(account, at(n), 5, 'succeeded')
            : account.endsWith('a')
              ? record(account, at(n), 5, 'held', 'citations', '0 of 1 confirmed: s1 (HTTP 403, quote unreadable)')
              : record(account, at(n), 5, 'failed', 'investigate', 'timed out')
        n++
      }
    }
    works['work:old'] = record('web/chatgpt/a', at(1), 5, 'failed', 'investigate', 'x', 'sha256:' + 'f'.repeat(64))
    works['work:inflight'] = record('web/chatgpt/a', at(60), 0, 'running')
    return setup(works)
  }

  test('the report classifies each run, counts the Worker step apart, and holds the gate at 50 passing runs and 95%', { timeout: 60_000 }, async () => {
    const s = fiftyRuns()
    try {
      const all = await run(['--report'], s.env)
      assert.equal(all.status, 0, all.stdout + all.stderr)
      assert.match(all.stdout, /web\/chatgpt\/a\s+runs 25\s+passed 24 \(96\.0%\)\s+worker step ok 25 \(100\.0%\)\s+worker-failed 0\s+verifier 1\s+other 0/)
      assert.match(all.stdout, /web\/chatgpt\/b\s+runs 25\s+passed 24 \(96\.0%\)\s+worker step ok 24 \(96\.0%\)\s+worker-failed 1\s+verifier 0\s+other 0/)
      assert.match(all.stdout, /total\s+runs 50\s+passed 48 \(96\.0%\)\s+worker step ok 49 \(98\.0%\)\s+worker-failed 1\s+verifier 1\s+other 0/)
      assert.match(all.stdout, /work:12 {2}web\/chatgpt\/a {2}verifier: 0 of 1 confirmed: s1 \(HTTP 403, quote unreadable\)/)
      assert.match(all.stdout, /work:37 {2}web\/chatgpt\/b {2}worker-failed: investigate: timed out/)
      assert.match(all.stdout, /gate: holds/)
      // The cause of the timeouts under load was the number of `system` processes (one per Work, 50+). The Works are read
      // in one `work show --ndjson`, so a report costs a handful of processes however many runs there are.
      const made = s.calls()
      const shown = made.filter((c) => c[0] === 'work' && c[1] === 'show')
      assert.equal(shown.length, 1, 'the Works are read in one call')
      const ids = shown[0]!.filter((a) => a.startsWith('work:'))
      assert.equal(new Set(ids).size, ids.length, 'a Work is shown more than once')
      assert.ok(made.length <= 6, `the report of 52 Works made ${made.length} system calls, at most 6 allowed`)
      // --since drops the older runs: too few remain for the gate.
      const since = await run(['--report', '--since', at(30)], s.env)
      assert.equal(since.status, 3, since.stdout)
      assert.match(since.stdout, /total\s+runs 20 /)
      assert.match(since.stdout, /gate: does not hold \(20 of 50 runs; only 1 Account\)/)
    } finally {
      rmSync(s.dir, { recursive: true, force: true })
    }
    // Site errors are counted apart from the other Worker step failures.
    const t = '2026-11-02T00:00:00Z'
    const withEvidence = (id: string, r: unknown, evidence: object) => {
      ;(r as { state: { steps: Record<string, Record<string, unknown>> } }).state.steps.investigate!.partial = { evidence: id }
      return [r, { [id]: JSON.stringify(evidence) }] as const
    }
    // A site error is the evidence's field `siteError`, not the words of the reason; a run without evidence is not one.
    const [r1, a1] = withEvidence('sha256:site', record('web/chatgpt/a', t, 1, 'failed', 'investigate', 'the answer did not load'), { siteError: true })
    const [r4, a4] = withEvidence('sha256:words', record('web/chatgpt/a', t, 1, 'failed', 'investigate', 'site error: this response could not load'), {})
    const sites = setup(
      {
        'work:1': r1,
        'work:2': record('web/chatgpt/a', t, 1, 'failed', 'investigate', 'no answer within the time limit'),
        'work:3': record('web/chatgpt/a', t, 1, 'succeeded'),
        'work:4': r4,
        'work:5': record('web/chatgpt/a', t, 1, 'failed', 'investigate', 'site error: no evidence'),
      },
      {},
      { ...a1, ...a4 },
    )
    try {
      const ran = await run(['--report'], sites.env)
      assert.match(ran.stdout, /total\s+runs 5\s+passed 1 \(20\.0%\)\s+worker step ok 1 \(20\.0%\)\s+worker-failed 4 \(site error 1\)/)
    } finally {
      rmSync(sites.dir, { recursive: true, force: true })
    }
  })

  test('the report prints the median and p95 of the launch and wait stages per Account from the evidence', { timeout: 60_000 }, async () => {
    const t = '2026-11-02T00:00:00Z'
    const works: Record<string, unknown> = {}
    const artifacts: Record<string, string> = {}
    // Launch 1..5 s and wait 10..50 s on one Account; a run with no evidence on the other.
    for (let i = 1; i <= 5; i++) {
      const r = record('web/chatgpt/a', t, 1, 'succeeded') as { state: { steps: Record<string, Record<string, unknown>> } }
      r.state.steps.investigate!.partial = { evidence: `sha256:e${i}` }
      works[`work:${i}`] = r
      artifacts[`sha256:e${i}`] = JSON.stringify({
        stages: [
          { stage: 'launch', status: 'ok', elapsedMs: i * 1000 },
          // A turn's stages `model` and `power` have the names of two of the report's counts (seen on the Host on 2026-12-07: the report threw).
          { stage: 'model', status: 'ok', elapsedMs: 4000 },
          { stage: 'power', status: 'ok', elapsedMs: 3000 },
          { stage: 'wait', status: 'ok', elapsedMs: i * 10_000 },
          { stage: 'close', status: 'ok', elapsedMs: 5 },
        ],
      })
    }
    works['work:6'] = record('web/chatgpt/b', t, 1, 'succeeded')
    const s = setup(works, {}, artifacts)
    try {
      const ran = await run(['--report'], s.env)
      assert.match(ran.stdout, /web\/chatgpt\/a\s+launch 3\.0 \/ 5\.0 \(n 5\)\s+wait 30\.0 \/ 50\.0 \(n 5\)/)
      assert.match(ran.stdout, /web\/chatgpt\/b\s+launch -\s+wait -\s+\(1 without evidence\)/)
    } finally {
      rmSync(s.dir, { recursive: true, force: true })
    }
  })

  // Changing the canary to tier.standard starts a new series: the Task text is the same, so the runs are told apart by their target.
  test('runs of an older canary Task, before it asked tier.standard, or at another target, are an older series outside the gate', {
    timeout: 60_000,
  }, async () => {
    const t = '2026-11-02T00:00:00Z'
    const untiered = record('web/chatgpt/a', t, 1, 'succeeded') as { events: Record<string, unknown>[] }
    untiered.events = untiered.events.filter((e) => e.type !== 'dispatched')
    const economy = record('web/chatgpt/b', t, 1, 'succeeded') as { state: { steps: Record<string, Record<string, unknown>> } }
    economy.state.steps.investigate!.partial = { evidence: 'sha256:eco' }
    const s = setup(
      {
        'work:1': record('web/chatgpt/a', t, 1, 'succeeded'),
        'work:2': untiered,
        'work:3': economy,
        'work:4': record('web/chatgpt/a', t, 1, 'held', 'citations', '0 of 1 confirmed: s1 (HTTP 403, quote unreadable)', OLD_TASK),
      },
      {},
      { 'sha256:eco': JSON.stringify({ stages: [], powerTarget: 'economy' }) },
    )
    try {
      const ran = await run(['--report'], s.env)
      const [current, older] = ran.stdout.split('older canary version')
      assert.match(current!, /total\s+runs 1\s+passed 1 /)
      assert.match(older!, /total\s+runs 3\s+passed 2 /)
      assert.match(older!, /work:4 {2}web\/chatgpt\/a {2}verifier: 0 of 1 confirmed/)
      assert.doesNotMatch(current!, /HTTP 403/)
      assert.match(ran.stdout, /gate: does not hold \(1 of 50 runs; only 1 Account\)/)
    } finally {
      rmSync(s.dir, { recursive: true, force: true })
    }
  })

  // Seen on the Host on 2026-12-07: the records of the listed Works were more than Node's default 1 MiB for a child's output, and the report ended with ENOBUFS.
  test('the report reads records of any size', { timeout: 60_000 }, async () => {
    const t = '2026-11-08T00:00:00.000Z'
    const large = record('web/chatgpt/a', t, 1, 'succeeded') as { events: Record<string, unknown>[] }
    large.events[0]!.note = 'x'.repeat(3 * 1024 * 1024)
    const s = setup({ 'work:1': large, 'work:2': record('web/chatgpt/b', t, 1, 'succeeded') })
    try {
      const ran = await run(['--report'], s.env)
      assert.match(ran.stdout, /total\s+runs 2\s+passed 2 /, ran.stderr)
    } finally {
      rmSync(s.dir, { recursive: true, force: true })
    }
  })

  test('the gate does not hold when an Account never passed, even though the rate over all runs is above 95%', { timeout: 60_000 }, async () => {
    const works: Record<string, unknown> = {}
    for (let i = 0; i < 50; i++) works[`work:${i}`] = record('web/chatgpt/a', at(i), 5, 'succeeded')
    works['work:b'] = record('web/chatgpt/b', at(51), 5, 'failed', 'investigate', 'timed out')
    const s = setup(works)
    try {
      const ran = await run(['--report'], s.env)
      assert.equal(ran.status, 3, ran.stdout)
      assert.match(ran.stdout, /gate: does not hold \(only 1 Account; web\/chatgpt\/b 0\.0% passed, needs 95%\)/)
    } finally {
      rmSync(s.dir, { recursive: true, force: true })
    }
  })

  // WW-rename: old Work records keep their refs; the report counts `chatgpt-web/<name>` and `web/chatgpt/<name>` as one Account.
  test("the report counts an Account's old chatgpt-web ref and its web/chatgpt ref as one Account, named by the new ref", { timeout: 60_000 }, async () => {
    const t = '2026-11-08T00:00:00.000Z'
    const s = setup({
      'work:1': record('chatgpt-web/a', t, 1, 'succeeded'),
      'work:2': record('web/chatgpt/a', t, 1, 'succeeded'),
      'work:3': record('chatgpt-web/b', t, 1, 'failed', 'investigate', 'timed out'),
    })
    try {
      const ran = await run(['--report'], s.env)
      assert.match(ran.stdout, /^web\/chatgpt\/a\s+runs 2\s+passed 2 /m)
      assert.match(ran.stdout, /^web\/chatgpt\/b\s+runs 1\s+passed 0 /m)
      assert.doesNotMatch(ran.stdout, /^chatgpt-web\//m)
      assert.match(ran.stdout, /work:3 {2}web\/chatgpt\/b {2}worker-failed/, 'the failed run is listed under the new ref')
      assert.match(ran.stdout, /gate: does not hold \(3 of 50 runs; 66\.7% passed, needs 95%; only 1 Account; web\/chatgpt\/b 0\.0% passed, needs 95%\)/)
    } finally {
      rmSync(s.dir, { recursive: true, force: true })
    }
  })
})
