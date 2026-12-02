import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REQUIRED_ROWS, formatReport, runDoctor, type DoctorHost, type HostStatus, type StorageStatus } from '../src/doctor.ts'
import { rowsOf } from '../src/index.ts'

/** The Loader's entries for the rows of the bundle (ids and packages), the second one off. */
const ids = [...REQUIRED_ROWS, 'verifiers', 'credentials']
const entry = (id: string, disabled = false) => ({ disabled, fiber: disabled ? undefined : { state: 2 }, options: { id, name: `@system/${id}` } })
const loader = (missing: string[]) => ({ entries: () => ids.map((id) => entry(id, missing.includes(id))) })

const okStorage: StorageStatus = { ok: true, backend: 'sqlite', detail: 'durable write and read back' }

function host(
  missing: string[] = [],
  storage: StorageStatus = okStorage,
  answering: HostStatus = { answering: true, detail: 'version 0.0.0, pid 42' },
): DoctorHost & { probes: number } {
  const fake = {
    probes: 0,
    rows: () => rowsOf(loader(missing)),
    dshVersion: () => '0.2.2-rc.1',
    probeHost: async () => answering,
    probeStorage: async () => {
      fake.probes += 1
      return storage
    },
  }
  return fake
}

test('every row mounted and storage answering is ok', async () => {
  const report = await runDoctor(host())
  assert.equal(report.ok, true)
  assert.deepEqual(report.problems, [])
  assert.equal(report.rows.length, ids.length)
  assert.match(formatReport(report), /^system doctor: ok/)
})

test('the report says the CPU pressure, or that it is not available', async () => {
  assert.match(formatReport(await runDoctor(host())), /\n  cpu pressure: not available\n/)
  assert.match(formatReport(await runDoctor({ ...host(), cpuPressure: () => 'cpu pressure: 12%' })), /\n  cpu pressure: 12%\n/)
})

test('a disabled optional row is reported but does not fail', async () => {
  const report = await runDoctor(host(['credentials']))
  assert.equal(report.ok, true)
  assert.equal(report.rows.find((row) => row.id === 'credentials')?.mounted, false)
  assert.match(formatReport(report), /credentials\s+disabled/)
})

test('a missing required row fails closed and names the row', async () => {
  const report = await runDoctor(host(['subprocess']))
  assert.equal(report.ok, false)
  assert.equal(report.problems.length, 1)
  assert.match(report.problems[0]!, /required row subprocess/)
  assert.match(formatReport(report), /subprocess\s+MISSING/)
})

test('storage is not probed when a storage row is missing', async () => {
  const fake = host(['storage-sqlite'])
  const report = await runDoctor(fake)
  assert.equal(fake.probes, 0)
  assert.equal(report.ok, false)
  assert.equal(report.storage.ok, false)
})

test('a failed storage probe fails the report', async () => {
  const report = await runDoctor(host([], { ok: false, backend: 'sqlite', detail: 'read back a different record' }))
  assert.equal(report.ok, false)
  assert.deepEqual(report.problems, ['storage probe failed: read back a different record'])
})

test('the report says whether a Host answers; none answering does not fail it', async () => {
  const up = await runDoctor(host())
  assert.deepEqual(up.host, { answering: true, detail: 'version 0.0.0, pid 42' })
  assert.match(formatReport(up), /host\s+answering: version 0.0.0, pid 42/)
  const down = await runDoctor(
    host([], okStorage, { answering: false, detail: 'the System Host is not running for /h: systemctl --user start system (or run: system host)' }),
  )
  assert.equal(down.ok, true)
  assert.match(formatReport(down), /host\s+not answering: the System Host is not running for \/h/)
  const busy = await runDoctor(host([], okStorage, { answering: false, busy: true, detail: 'no sign of life' }))
  assert.match(formatReport(busy), /host\s+busy: no sign of life/)
})

test('rows come from the Loader: an added row is reported, a group and an include are not, a required row the Loader lacks is missing', () => {
  const rows = rowsOf({
    entries: () => [
      entry('extra-row'),
      { ...entry('g'), options: { id: 'g', name: 'group', group: true } },
      { ...entry('inc'), subtree: {} },
      entry('storage'),
    ],
  })
  assert.deepEqual(rows.slice(0, 2), [
    { id: 'extra-row', name: '@system/extra-row', mounted: true, required: false },
    { id: 'storage', name: '@system/storage', mounted: true, required: true },
  ])
  assert.equal(rows.find((row) => row.id === 'work')?.mounted, false)
  assert.equal(
    rows.some((row) => row.id === 'g' || row.id === 'inc'),
    false,
  )
})

test('a row whose plugin is not active is not mounted', () => {
  const rows = rowsOf({ entries: () => [{ ...entry('extra-row'), fiber: { state: 0 } }] })
  assert.equal(rows[0]?.mounted, false)
})
