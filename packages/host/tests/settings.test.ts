/** Follows a settings file with the clock of the test: `tick` is one read of the file. */
import assert from 'node:assert/strict'
import fs, { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setImmediate, setTimeout as sleep } from 'node:timers/promises'
import { loadOptionalPatches } from '@deepseek-ai/dsh-app-boot'
import { configNow, followSettings } from '../src/settings.ts'

const profile = resolve(import.meta.dirname, '..', 'cordis.yml')
const ctx = {
  get: () => undefined,
  schedule: { stop: async () => {}, start: () => {} },
  work: { replaceWorkers: (change: () => Promise<void>) => change() },
} as never

/** Follows `path` from a boot on what it holds now. `applied` has the rows given a new config. */
function follow(t: TestContext, path: string) {
  const applied: string[] = []
  const patches = loadOptionalPatches('host', path) ?? []
  const settings = followSettings(
    ctx,
    profile,
    path,
    patches,
    patches,
    (async (_ctx: unknown, _patches: unknown, _name: unknown, ids: string[]) => void applied.push(...ids)) as never,
  )
  t.after(() => settings.stop())
  const tick = async () => {
    t.mock.timers.tick(500)
    await setImmediate()
  }
  /** What is told once the settled file was read to its end. */
  const told = async () => {
    for (let reads = 0; reads < 3; reads++) await tick()
    await settings.stop()
    return settings.status()
  }
  /** Reads until `holds`. The clock of the file stands still unless it is ticked here; an import of a row takes real time. */
  const until = async (what: string, holds: () => boolean) => {
    // The limit ends only a hang: a first import on a full machine can take long.
    for (const end = performance.now() + 120_000; !holds() && performance.now() < end; ) await tick().then(() => sleep(10))
    assert.ok(holds(), `${what}: ${JSON.stringify(settings.status())}`)
  }
  return { applied, tick, told, until, status: settings.status }
}
function file(t: TestContext): string {
  const home = mkdtempSync(join(tmpdir(), 'system-settings-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return join(home, 'cordis.patch.yml')
}

test('a settings file that is gone is told and takes nothing away for some ten seconds, then it counts as removed; a home without one has no reason', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const path = file(t)
  const contents = `- id: machines
  config: { names: [laptop] }
- id: schedule
  config: { schedules: [{ name: watch, project: repo, workflow: research, at: daily }] }
- id: work
  config: { workspaces: [{ path: /home/me/repo, check: { name: check, run: 'true' } }] }
`
  writeFileSync(path, contents)
  const { applied, tick, until, status } = follow(t, path)
  const machines = () => configNow(ctx, profile, path, 'machines').machines
  for (let reads = 0; reads < 3; reads++) await tick()
  assert.deepEqual(status(), { pendingRestart: [] })

  rmSync(path)
  // Nine seconds.
  for (let reads = 0; reads < 18; reads++) {
    await tick()
    assert.match(status().reason ?? 'no reason', /^cordis\.patch\.yml: the file is missing/)
  }
  assert.deepEqual([applied, status().pendingRestart, machines()], [[], [], { names: ['laptop'] }])

  // Back in time, it is as it was, and the next time it is missing counts from its own start.
  writeFileSync(path, contents)
  await until('the file that is back has no reason', () => status().reason === undefined)
  assert.deepEqual([applied, status()], [[], { pendingRestart: [] }])

  rmSync(path)
  for (let reads = 0; reads < 18; reads++) await tick()
  assert.deepEqual(applied, [])
  for (let reads = 0; reads < 6; reads++) await tick()
  await until('the file counts as removed', () => status().reason === undefined)
  assert.deepEqual([applied, status(), machines()], [['schedule'], { pendingRestart: ['work'] }, {}])

  const none = follow(t, join(path, '..', 'never.yml'))
  for (let reads = 0; reads < 3; reads++) await none.tick()
  assert.deepEqual(none.status(), { pendingRestart: [] })
})

test('an edit applies live beside rows that are patched in a group with `group: false`; a later edit saved by halves is not applied', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const path = file(t)
  const contents = (at: string) => `- insert: [{ id: added, name: cordis:group, group: true, config: [{ id: within, name: '@system/website/muse' }] }]
- { id: added, group: false }
- { id: within, config: {} }
- insert: [{ id: other, name: '@system/website/muse', group: true, config: [{ id: lost, name: '@system/website/muse' }] }]
- { id: other, group: false }
- { id: lost, config: {} }
- insert: [{ id: plain, name: cordis:group, config: [null, { name: '@system/website/muse', disabled: no }] }]
- { id: work, config: { workspaces: [{ path: /home/me/repo, check: { name: check, run: 'true' } }] } }
- { id: schedule, config: { schedules: [{ name: watch, project: repo, workflow: research, at: ${at} }] } }
`
  writeFileSync(path, contents('daily'))
  const { applied, told, until } = follow(t, path)
  writeFileSync(path, contents('weekly'))
  await until('the edit is applied', () => applied.length > 0)

  // Half of a save, a shorter list that is valid without the row of the Schedules, is read once; then the whole is there.
  const half = contents('weekly').slice(0, contents('weekly').lastIndexOf('- { id: schedule'))
  let halves = 0
  const read = fs.readFileSync
  t.mock.method(fs, 'readFileSync', (...args: Parameters<typeof read>) => {
    const found = read(...args)
    if (args[0] === path && String(found) === half) halves++
    return found
  })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  writeFileSync(path, half)
  await until('the half is read', () => halves > 0)
  writeFileSync(path, contents('weekly'))
  assert.deepEqual([await told(), applied], [{ pendingRestart: [] }, ['schedule']])
})

test('a settings file that goes away between its two reads takes nothing away', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const path = file(t)
  writeFileSync(path, '- { id: schedule, config: { schedules: [{ name: watch, project: repo, workflow: research, at: daily }] } }\n')
  const { applied, tick, told, status } = follow(t, path)
  let reads = 0
  const read = fs.readFileSync
  t.mock.method(fs, 'readFileSync', (...args: Parameters<typeof read>) => {
    const contents = read(...args)
    // The second read alike settles the file; DSH then reads it on its own.
    if (args[0] === path && ++reads === 2) rmSync(path)
    return contents
  })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  await tick()
  await tick()
  assert.equal(status().reason, 'cordis.patch.yml: settings refused: the file went away while it was read')
  assert.match((await told()).reason ?? 'no reason', /the file is missing/)
  assert.deepEqual(applied, [])
})
