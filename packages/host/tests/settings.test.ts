/** Follows a settings file with the clock of the test: `tick` is one read of the file. */
import assert from 'node:assert/strict'
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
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
function follow(t: TestContext, path: string, running: object = ctx, reconcile?: (patches: any[]) => void) {
  const applied: string[] = []
  const patches = loadOptionalPatches('host', path) ?? []
  const settings = followSettings(running as never, profile, path, patches, patches, (async (_ctx: unknown, patches: any[], _name: unknown, ids: string[]) => {
    applied.push(...ids)
    reconcile?.(patches)
  }) as never)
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

test('a settings file that is gone is told and takes nothing away for some ten seconds, then it counts as removed; one that cannot be read never does; a home without one has no reason', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const path = file(t)
  const contents = `- id: machines
  config: { names: !!js "['laptop']" }
- id: schedule
  config: { schedules: [{ name: watch, project: repo, workflow: research, at: !!js "'daily'" }] }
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

  // One that cannot be read is told as that, and never counts as removed.
  rmSync(path)
  mkdirSync(path)
  for (let reads = 0; reads < 24; reads++) {
    await tick()
    assert.match(status().reason ?? 'no reason', /^cordis\.patch\.yml: settings refused: EISDIR/)
  }
  assert.deepEqual([applied, status().pendingRestart], [[], []])
  rmSync(path, { recursive: true })
  writeFileSync(path, contents)
  await until('the unchanged file that can be read again has no reason', () => status().reason === undefined)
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
- insert: [{ id: plain, name: cordis:group, config: [null, { name: '@system/website/muse' }] }]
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

test('an edit stops the Schedules and waits for that, a failed start puts the old ones back and starts them, and a put-back that fails too is not forgotten', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const path = file(t)
  const work = "- { id: work, config: { workspaces: [{ path: /home/me/repo, check: { name: check, run: 'true' } }] } }\n"
  const contents = (at: string, more = '') =>
    `${work}- { id: schedule, config: { schedules: [{ name: watch, project: repo, workflow: research, at: ${at}${more} }] } }\n`
  writeFileSync(path, contents('daily'))
  const calls: string[] = []
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  let failures = 0
  // Before the follower's own end, which waits for a stop that a failed test still holds.
  t.after(() => release())
  /** As in a Host, a reconcile mounts the row again: the one to start is not the one that was stopped. */
  const mounted = (row: number) => ({
    stop: async () => (calls.push(`stop ${row}`), await held, void calls.push('stopped')),
    start: () => calls.push(`start ${row}`),
  })
  let rows = 0
  const running = Object.assign({}, ctx as object, { schedule: mounted(rows) })
  const { until, status } = follow(t, path, running, (patches) => {
    calls.push(patches.findLast((patch) => patch.id === 'schedule').config.schedules[0].at)
    running.schedule = mounted(++rows)
    if (failures-- > 0) throw new Error('cannot start')
  })
  const edit = async (text: string, what: string, holds: () => boolean) => {
    calls.length = 0
    writeFileSync(path, text)
    await until(what, holds)
  }
  for (const [text, reason] of [
    [contents('daily', ', unexpected: true'), /unknown field/],
    ['[', /failed to parse/],
  ] as const) {
    await edit(text, 'refused', () => calls.length > 0 || reason.test(status().reason ?? ''))
    assert.deepEqual(calls, [], 'a refused edit leaves the Schedules running')
  }
  await edit(contents('daily'), 'repaired', () => status().reason === undefined)
  await edit(contents('weekly'), 'the stop', () => calls.length > 0)
  await setImmediate()
  assert.deepEqual(calls, ['stop 0'], 'nothing is changed before the Schedules have stopped')
  release()
  await until('the reconcile', () => calls.includes('weekly'))
  await setImmediate()
  assert.deepEqual(calls, ['stop 0', 'stopped', 'weekly', 'start 1'])
  failures = 1
  await edit(contents('monthly'), 'the failed start', () => /cannot start/.test(status().reason ?? ''))
  assert.deepEqual(calls, ['stop 1', 'stopped', 'monthly', 'weekly', 'start 3'])
  failures = 2
  await edit(contents('hourly'), 'the failed put-back', () => calls.includes('weekly'))
  await setImmediate()
  await edit(contents('weekly'), 'the old ones again', () => status().reason === undefined)
  assert.deepEqual(calls, ['stop 5', 'stopped', 'weekly', 'start 6'], 'what runs is not known, so the old config is applied again')
})

test('a Schedule may name a Project that only the running `work` row approves, or one with a directory in the Host home', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const path = file(t)
  const schedule = '- { id: schedule, config: { schedules: [{ name: watch, project: repo, workflow: research, at: daily }] } }\n'
  writeFileSync(path, `${schedule}- { id: work, config: { workspaces: [{ path: /home/me/repo, check: { name: check, run: 'true' } }] } }\n`)
  const { told } = follow(t, path)
  writeFileSync(path, schedule)
  assert.deepEqual(await told(), { pendingRestart: ['work'] })
  const before = process.env.DSH_HOME
  t.after(() => {
    if (before === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = before
  })
  process.env.DSH_HOME = dirname(path)
  mkdirSync(join(dirname(path), 'projects', 'repo'), { recursive: true })
  assert.deepEqual(await follow(t, path).told(), { pendingRestart: [] })
})

test('an edit that a start would refuse is told by its row, also of a row that waits for the restart or has no id, and a disabled row is not checked', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const account = '{ accounts: [{ ref: muse-website/1, cookiesRef: C }] }'
  const wrong = (row: string) => `- insert: [{ ${row}, name: '@system/website/muse', config: { notASetting: true } }]\n`
  for (const [text, pendingRestart, reason] of [
    ['- { id: work, config: { workspaces: [{ path: /home/me/repo }] } }\n', ['work'], /^cordis\.patch\.yml: work settings refused: [^]*check/],
    [wrong('disabled: false'), [], /a row without an id settings refused: .*notASetting/],
    [wrong('id: off, disabled: true'), ['off'], undefined],
    [
      `- { id: muse-website, config: ${account} }\n- insert: [{ id: second, name: '@system/website/muse', config: ${account} }]\n`,
      ['second'],
      /second: the row muse-website lists the Account muse-website\/1 too, and a start fails on that$/,
    ],
    [
      '- { id: schedule, config: { schedules: [{ name: watch, project: repo, workflow: research, at: daily }] } }\n',
      [],
      /schedule: schedules\[0\]\.project is no workspace of the work row, .*, so each Firing would be refused$/,
    ],
  ] as const) {
    const path = file(t)
    writeFileSync(path, '[]\n')
    const { told } = follow(t, path)
    writeFileSync(path, text)
    const status = await told()
    assert.deepEqual(status.pendingRestart, pendingRestart, text)
    if (reason) assert.match(status.reason ?? 'no reason', reason)
    else assert.equal(status.reason, undefined)
  }
})

test('a reason tells by its row a wrong option, also in a `cordis:group` whatever its `group` says, a row without an id, a plain value in an `insert` and a config that a later patch replaces', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const within = "config: [{ id: within, name: '@system/website/muse', disabled: no }] }]"
  const plain = 'a row without an id is no mapping but a plain value, and a start fails on it'
  const nameless = 'a row without an id: give it one, by which pendingRestart and a patch can name it'
  const replaced = (id: string) => `${id}: config replaces the config that an earlier patch of this file gives the row: only the last one counts`
  const skipped = 'patch: name mismatch for "codex" (expected "@system/runtime/codex", got "@example/other"), skipping'
  const wrong = 'within: disabled must be a boolean, and a start refuses the row'
  for (const [text, reason] of [
    [`- insert: [{ id: added, name: cordis:group, ${within}\n`, wrong],
    [`- insert: [{ id: added, name: cordis:group, group: true, ${within}\n- { id: added, group: false }\n`, wrong],
    ['- { id: nowhere, insert: [text] }\n', `${plain}; patch insert: entry "nowhere" not found`],
    ['- insert: [text]\n', plain],
    // Once for each such row, also in a group.
    [
      "- insert: [{ name: '@system/website/muse' }, { id: added, name: cordis:group, group: true, config: [{ name: '@system/website/muse' }] }]\n",
      `${nameless}; ${nameless}`,
    ],
    ['- insert: [{ id: added, name: cordis:group, group: true, config: oops }]\n', 'added: config must be an array, and a start refuses the row'],
    ['- { id: codex, config: {} }\n- { id: codex, config: {} }\n', replaced('codex')],
    ["- insert: [{ id: added, name: '@system/website/muse', config: {} }]\n- { id: added, config: {} }\n", replaced('added')],
    // An email in the id of a faulty row is left out.
    ["- insert: [{ id: owner@example.com, name: '@system/website/muse', config: {} }]\n- { id: owner@example.com, config: {} }\n", replaced('<email>')],
    // DSH skips the patch with the other name, so neither replaces a config of this file.
    ["- { id: codex, config: {} }\n- { id: codex, name: '@example/other', config: {} }\n", skipped],
    ["- { id: codex, name: '@example/other', config: {} }\n- { id: codex, config: {} }\n", skipped],
  ] as const) {
    const path = file(t)
    writeFileSync(path, text)
    assert.deepEqual(await follow(t, path).told(), { pendingRestart: [], reason: `cordis.patch.yml: ${reason}` }, text)
  }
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
