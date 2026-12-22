import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'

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
