/** Item sch-5: `system items carry --schedule <file> --check` starts nothing, is silent when all is well, and otherwise exits 1 with the notifier line. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { NotRunning } from '@system/host'
import { buildProgram, type Run } from '../../cli/src/cli.ts'
import { itemsCommand } from '../src/command.ts'
import type { HostClient } from '../../cli/src/remote.ts'
import { fakeHost } from './status-fixture.ts'

async function system(args: string[], host: HostClient) {
  let out = ''
  let err = ''
  let run: Run | undefined
  const io = { out: (t: string) => { out += t }, err: (t: string) => { err += t }, confirmHuman: async () => 'tan' } as any
  const program = buildProgram(host, io, (r) => { run = r }, '/nonexistent-home', [itemsCommand])
  program.exitOverride()
  await program.parseAsync(['node', 'system', ...args])
  return { code: await run!(), out, err }
}

/** The failure fields a Runtime would have written for a reason these fixtures name: classification reads fields, never the words. */
const fieldsFor = (reason: string) => ({ failure: reason.includes('credits') ? { kind: 'quota' } : reason.includes('restart') ? { kind: 'restart' } : reason.includes('v10') ? { kind: 'toolchain' } : reason.includes('model selection') ? { kind: 'adapter' } : { kind: 'check', check: 'unit' } })
const NOW = Date.parse('2026-11-28T00:00:00.000Z')
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString()
const account = (ref: string, extra: Record<string, unknown> = {}) => ({ ref, runtime: 'claude', available: true, reason: 'ready', ...extra })

/** A Host that answers `workers.list` with `view`, and fails the test on anything that would start something. */
function hostOf(view: (p: any) => unknown, calls: string[] = []) {
  return fakeHost({ 'workers.list': (p: any) => { calls.push('workers.list'); return view(p) }, status: () => [], 'work.list': () => [] })
}
const view = (over: { ready?: unknown[]; room?: Record<string, unknown>; accounts?: unknown[] } = {}) => () => ({
  registered: ['claude/a'],
  accounts: over.accounts ?? [account('claude/a')],
  room: { accounts: 1, free: 1, unknown: [], ready: over.ready ?? [{ repository: '/w/A', count: 2 }], ...over.room },
})

async function check(host: HostClient, schedule = 'kind: items\nrepositories: [/w/A]\nat: daily\n') {
  const dir = mkdtempSync(join(tmpdir(), 'system-check-test-'))
  const marker = join(dir, 'notified')
  const saved = process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND
  process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND = `printf '%s\\n' "$1" >> ${marker}`
  try {
    const file = join(dir, 'daily.yaml')
    writeFileSync(file, schedule)
    const result = await system(['items', 'carry', '--schedule', file, '--check'], host)
    let notified = ''
    try { notified = (await import('node:fs')).readFileSync(marker, 'utf8') } catch { /* none sent */ }
    return { ...result, notified }
  } finally {
    if (saved === undefined) delete process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND
    else process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND = saved
    rmSync(dir, { recursive: true, force: true })
  }
}

test('sch-5: all well is silent, exits 0, sends nothing and starts nothing', async () => {
  const calls: string[] = []
  const r = await check(hostOf(view({ accounts: [account('claude/a', { credentialExpiresAt: new Date(Date.now() + 10 * 86_400_000).toISOString() })] }), calls))
  assert.deepEqual({ code: r.code, out: r.out, err: r.err, notified: r.notified }, { code: 0, out: '', err: '', notified: '' })
  assert.deepEqual(calls, ['workers.list'])
})

test('sch-5: no Ready Item is not a problem', async () => {
  const r = await check(hostOf(view({ ready: [{ repository: '/w/A', count: 0 }], room: { free: 0 } })))
  assert.deepEqual({ code: r.code, out: r.out, err: r.err, notified: r.notified }, { code: 0, out: '', err: '', notified: '' })
})

test('sch-5: a Host that does not answer exits 1 and notifies', async () => {
  const r = await check(fakeHost({ 'workers.list': async () => { throw new NotRunning('/h') } }))
  assert.equal(r.code, 1)
  assert.match(r.err, /Host/i)
  assert.match(r.notified, /A: check failed: .*Host/i)
})

test('sch-5: a repository whose status cannot be read exits 1 and names it', async () => {
  const r = await check(hostOf(view({ ready: [{ repository: '/w/A', error: 'no STATUS.md' }] })))
  assert.equal(r.code, 1)
  assert.match(r.err, /\/w\/A: status cannot be read: no STATUS\.md/)
  assert.match(r.notified, /status cannot be read: no STATUS\.md/)
})

test('sch-5: Ready Items and no free Account exits 1', async () => {
  const r = await check(hostOf(view({ room: { free: 0 } })))
  assert.equal(r.code, 1)
  assert.match(r.err, /2 Ready Items.*no free Account \(0 of 1 free\)/)
  assert.match(r.notified, /2 Ready Items/)
})

test('sch-5: a signed-out Account exits 1 when Items are Ready, and names it', async () => {
  const r = await check(hostOf(view({ accounts: [account('claude/a'), account('claude/b', { available: false, reason: 'signed out' })] })))
  assert.equal(r.code, 1)
  assert.match(r.err, /claude\/b is not available: signed out/)
  assert.match(r.notified, /claude\/b is not available: signed out/)
})

test('pass-5: a signed-out Account that cannot do the Ready Items\' Worker steps does not fail the check', async () => {
  const develop = ['repo.write', 'develop.implement', 'tier.standard']
  const accounts = [account('claude/a', { capabilities: develop }), account('web/w', { runtime: 'web', available: false, reason: 'signed out', capabilities: ['research.web'] })]
  const status = () => ['[ ] i-1 An Item - todo: nobody']
  const workList = () => []
  const ok = await check(fakeHost({ 'workers.list': view({ accounts }), status, 'work.list': workList }))
  assert.deepEqual({ code: ok.code, err: ok.err, notified: ok.notified }, { code: 0, err: '', notified: '' })
  const bad = await check(fakeHost({ 'workers.list': view({ accounts: [account('claude/b', { available: false, reason: 'signed out', capabilities: develop }), account('claude/a', { capabilities: develop })] }), status, 'work.list': workList }))
  assert.equal(bad.code, 1)
  assert.match(bad.err, /claude\/b is not available: signed out/)
})

test('sch-5: a sign-in the Runtime says ends within 3 days exits 1; later does not', async () => {
  const soon = await check(hostOf(view({ accounts: [account('claude/a', { credentialExpiresAt: new Date(Date.now() + 2 * 86_400_000).toISOString() })] })))
  assert.equal(soon.code, 1)
  assert.match(soon.err, /claude\/a: sign-in ends 20\d\d-\d\d-\d\dT/)
  const gone = await check(hostOf(view({ accounts: [account('claude/a', { credentialExpiresAt: new Date(Date.now() - 1000).toISOString() })] })))
  assert.equal(gone.code, 1)
})

test('sch-5: --check without --schedule is refused', async () => {
  await assert.rejects(system(['items', 'carry', '--check', '--repo', '/w/A'], hostOf(view())), /--check goes with --schedule/)
})

test('pass-3: --check names a Ready Item with two recent failed Works of the change, and not one with old or Outside failures', async () => {
  const failed = (id: string, item: string, at: string, reason: string) => ({
    id,
    events: [
      { type: 'admitted', seq: 1, at, caller: { type: 'human', operatorId: 'tan' }, specId: 'sha256:s', item: { id: item, repository: '/w/A' }, source: { kind: 'workflow-file' } },
      { type: 'observed', seq: 2, at, stepId: 'implement', attemptId: 'a', status: 'failed', outputs: {}, reason, usage: { state: 'unknown' }, ...fieldsFor(reason) },
      { type: 'terminal', seq: 3, at, outcome: 'failed', reason, results: {} },
    ],
    state: { status: 'failed', specId: 'sha256:s', reason, steps: {}, results: {}, effects: {} },
  })
  const recent = new Date(Date.now() - 3_600_000).toISOString()
  const old = new Date(Date.now() - 9 * 86_400_000).toISOString()
  const works = [
    ['work:r1', 'x-1', recent, 'checks failed'], ['work:r2', 'x-1', recent, 'checks failed'],
    ['work:o1', 'x-2', old, 'checks failed'], ['work:o2', 'x-2', old, 'checks failed'],
    ['work:s1', 'x-3', recent, 'host restart'], ['work:s2', 'x-3', recent, 'host restart'],
  ] as const
  const host = fakeHost({
    'workers.list': view(),
    status: () => ['[ ] x-1 One - todo: nobody', '[ ] x-2 Two - todo: nobody', '[ ] x-3 Three - todo: nobody'],
    'work.list': () => works.map(([id, item]) => ({ id, status: 'failed', specId: 'sha256:s', item })),
    'work.show': ({ workId }) => { const w = works.find(([id]) => id === workId)!; return failed(w[0], w[1], w[2], w[3]) },
  })
  const r = await check(host)
  assert.equal(r.code, 1)
  assert.match(r.err, /x-1 already has 2 failed Works \(work:r1, work:r2\)/)
  assert.doesNotMatch(r.err, /x-2|x-3/)
  assert.match(r.notified, /x-1/)
})

/** A Host with one held Work whose last event is `hours` hours before the check's clock. */
function heldHost(hours: number, status = 'held') {
  const at = new Date(Date.now() - hours * 3_600_000).toISOString()
  const record = {
    id: 'work:held1',
    events: [
      { type: 'admitted', seq: 0, at: '2026-11-01T00:00:00.000Z', item: { id: 'a-4', repository: '/w/A' } },
      { type: 'terminal', seq: 1, at, outcome: 'held', reason: 'awaits operator approval' },
    ],
    state: { status, steps: {}, results: {}, effects: {} },
  }
  return fakeHost({
    'workers.list': view(),
    status: () => [],
    'work.list': () => [{ id: 'work:held1', status, specId: 'sha256:s', item: 'a-4' }],
    'work.show': () => record as any,
  })
}

test('pass-4: a Work held for 13 hours exits 1 and names the Work, since when and system approve', async () => {
  const r = await check(heldHost(13))
  assert.equal(r.code, 1)
  assert.match(r.err, /a-4.*work:held1.*held since \d{4}-.*system approve work:held1/)
  assert.match(r.notified, /system approve work:held1/)
})

test('pass-4: a Work held for 1 hour is listed on stderr but does not fail the check', async () => {
  const r = await check(heldHost(1))
  assert.equal(r.code, 0)
  assert.match(r.err, /work:held1.*system approve work:held1/)
  assert.equal(r.notified, '')
})
