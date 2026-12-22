import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { appendFileSync, linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { parse } from 'yaml'
import { serve, socketPath } from '@system/api/socket'

const bin = resolve(import.meta.dirname, '../bin')
test('measurement without an answering Host gives reasons, never zero; the case declares the limits and commands', t => {
  const home = mkdtempSync(join(tmpdir(), 'system-measure-'))
  t.after(() => rmSync(home, { force: true, recursive: true }))
  const env = { ...process.env, SYSTEM_HOME: home, SYSTEM_SINCE: '2026-12-01T00:00:00Z', SYSTEM_UNTIL: '2027-01-01T00:00:00Z' }
  const run = spawnSync(process.execPath, [join(bin, 'measure.ts')], { env, encoding: 'utf8', timeout: 10_000 })
  assert.equal(run.status, 0, run.stderr)
  const values = JSON.parse(run.stdout.trim().split('\n').at(-1)!)
  assert.deepEqual(Object.keys(values).sort(), ['duration-p95', 'first-failure', 'growth', 'unanswered', 'unreported'])
  for (const entry of Object.values(values) as Array<{ unknown: string }>) assert.ok(entry.unknown)
  const specification = parse(readFileSync(resolve('cases/schedules.yml'), 'utf8'))
  assert.equal(specification.id, 'schedules')
  assert.deepEqual(specification.limits.map((limit: { id: string; max: number }) => [limit.id, limit.max]), [
    ['unanswered', 2], ['first-failure', 5], ['unreported', 0], ['duration-p95', 30], ['growth', 1], ['recovery', 60], ['lost-or-twice', 0],
  ])
  assert.equal(specification.measure, 'corepack pnpm install --frozen-lockfile >&2 && node packages/schedule/bin/measure.ts')
  assert.equal(specification.faults, 'corepack pnpm install --frozen-lockfile >&2 && node packages/schedule/bin/faults.ts')
  const faults = spawnSync(process.execPath, [join(bin, 'faults.ts')], { env, encoding: 'utf8', timeout: 10_000 })
  assert.equal(faults.status, 0, faults.stderr)
  const unknown = JSON.parse(faults.stdout.trim())
  assert.ok(unknown.recovery.unknown && unknown['lost-or-twice'].unknown)
})

test('growth is the bytes of the files made or changed in the window, per day, and says which way it errs', async t => {
  const home = mkdtempSync(join(tmpdir(), 'system-growth-'))
  const elsewhere = mkdtempSync(join(tmpdir(), 'system-growth-elsewhere-'))
  t.after(() => { for (const path of [home, elsewhere]) rmSync(path, { force: true, recursive: true }) })
  const growth = (since: number, until: number) => {
    const run = spawnSync(process.execPath, [join(bin, 'measure.ts')], { env: { ...process.env, SYSTEM_HOME: home, SYSTEM_SINCE: new Date(since).toISOString(), SYSTEM_UNTIL: new Date(until).toISOString() }, encoding: 'utf8', timeout: 10_000 })
    assert.equal(run.status, 0, run.stderr)
    return JSON.parse(run.stdout.trim().split('\n').at(-1)!).growth as { value: number; source: string; unknown?: string }
  }
  const bytes = (entry: { value: number; unknown?: string }, since: number, until: number) => {
    assert.equal(entry.unknown, undefined)
    return Math.round(entry.value * 1e9 * (until - since) / 86_400_000)
  }
  writeFileSync(join(home, 'before'), Buffer.alloc(5_000_000))
  writeFileSync(join(home, 'log'), Buffer.alloc(300))
  mkdirSync(join(elsewhere, 'moved'))
  writeFileSync(join(elsewhere, 'moved', 'old'), Buffer.alloc(900_000))
  await delay(50)
  const since = Date.now()
  await delay(50)
  mkdirSync(join(home, 'artifacts', 'deep'), { recursive: true })
  writeFileSync(join(home, 'artifacts', 'deep', 'one'), Buffer.alloc(1_000_000))
  writeFileSync(join(home, 'two'), Buffer.alloc(500_000))
  linkSync(join(home, 'two'), join(home, 'two-again'))
  renameSync(join(elsewhere, 'moved'), join(home, 'moved'))
  symlinkSync('/', join(home, 'elsewhere'))
  await delay(50)
  const middle = Date.now()
  const written = 1_500_000 + 1 // the link is one byte, its target is not followed
  assert.equal(bytes(growth(since, middle), since, middle), written, 'files from before the window do not count, and a file with two names counts once')
  await delay(50)
  appendFileSync(join(home, 'log'), Buffer.alloc(200))
  writeFileSync(join(home, 'three'), Buffer.alloc(70_000))
  await delay(50)
  const until = Date.now()
  const all = growth(since, until)
  assert.equal(bytes(all, since, until), written + 70_000 + 500, 'a file that grew counts whole, never less than its growth')
  assert.match(all.source, /500 bytes in 1 file.*made before the window.*counted whole.*too much.*deleted after the window ended.*too little/)
  assert.match(all.source, /older files in a directory moved into the home from elsewhere.*too little/, 'the source names what it cannot see')
  assert.equal(bytes(growth(since, middle), since, middle), written + 500, 'a file made after the window does not count')
  assert.match(growth(until + 3_600_000, until + 7_200_000).unknown!, /not begun/)
})

test('unreported is the sum over the Schedules, and unknown when one of them cannot tell or nothing was due', async t => {
  const home = mkdtempSync(join(tmpdir(), 'system-unreported-'))
  t.after(() => rmSync(home, { force: true, recursive: true }))
  let answer: { works?: string[]; dueTimes?: object[] } = {}
  const served = await serve(socketPath(home), async () => ({
    schedules: (answer.works ?? []).map(name => ({ name, questionsEnded: 0, firstFailures: 0, unanswered: 0, pendingQuestions: 0, failedPendingQuestions: 0, retries: 0, running: 0, duration: { count: 0 } })),
    scheduleDuration: { count: 0 }, ...(answer.dueTimes === undefined ? {} : { dueTimes: answer.dueTimes }),
  }))
  t.after(() => served.close())
  const unreported = async (next: typeof answer) => {
    answer = next
    const env = { ...process.env, SYSTEM_HOME: home, SYSTEM_SINCE: '2026-12-01T00:00:00Z', SYSTEM_UNTIL: '2026-12-02T00:00:00Z' }
    const { stdout } = await promisify(execFile)(process.execPath, [join(bin, 'measure.ts')], { env, timeout: 10_000 })
    return JSON.parse(stdout.trim().split('\n').at(-1)!).unreported as { value?: number; source?: string; unknown?: string }
  }
  const a = { name: 'a', due: 8, unreported: 1, unreportedAt: ['2026-12-01T03:00:00.000Z'], gaps: [] }
  const b = { name: 'b', due: 4, unreported: 2, unreportedAt: ['2026-12-01T06:00:00.000Z', '2026-12-01T12:00:00.000Z'], gaps: [] }
  const both = await unreported({ works: ['a'], dueTimes: [a, b] })
  assert.equal(both.value, 3)
  assert.match(both.source!, /work\.report.*of 12 due times.*a 2026-12-01T03/)
  assert.match((await unreported({ dueTimes: [a, { name: 'c', unknown: 'calendar cannot run', gaps: [] }] })).unknown!, /c: calendar cannot run/)
  assert.match((await unreported({ works: ['gone'], dueTimes: [a] })).unknown!, /gone.*no state file/)
  assert.match((await unreported({ dueTimes: [{ name: 'a', due: 0, unreported: 0, gaps: [] }] })).unknown!, /no Schedule had a due time/)
  assert.match((await unreported({})).unknown!, /does not report/)
})
