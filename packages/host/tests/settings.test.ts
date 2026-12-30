/** Follows a settings file with the clock of the test: `tick` is one read of the file. */
import assert from 'node:assert/strict'
import fs, { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

test('the patches of the setup guides and a `disabled` expression give no reason', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  // Each path is written whole: `scripts/tests.ts` finds by it that a change of the page reaches this test.
  const examples = [
    '../../../docs/operations/add-a-project.md',
    '../../../docs/operations/add-an-account.md',
    '../../../docs/operations/connect-with-an-ssh-key.md',
    '../../../docs/operations/open-the-dashboard.md',
    '../../../docs/operations/turn-on-the-sandbox.md',
  ].flatMap((page) => {
    const patches = [...readFileSync(resolve(import.meta.dirname, page), 'utf8').matchAll(/^( *)```yaml\n([^]*?)^ *```/gm)]
      .map(([, indent, text]) => text!.replaceAll(new RegExp(`^${indent}`, 'gm'), ''))
      .filter((text) => text.startsWith('- id: '))
    assert.ok(patches.length > 0, `${page} has an example of a patch`)
    return patches
  })
  const wide = `- insert:
    - id: added
      name: cordis:group
      group: true
      disabled: !!js 'true'
      config:
        - { id: within, name: '@system/website/muse', inject: [], intercept: {}, isolate: {}, config: {} }
- { id: muse-website, name: '@system/website/muse', disabled: !!js "process.platform === 'none'" }
- { id: codex, disabled: null }
`
  // Each row is right as the later patch leaves it.
  const filled = `- insert: [{ id: added, name: cordis:group, group: true }]
- { id: added, insert: [{ id: within, name: '@system/website/muse' }] }
`
  const mended = `- insert: [{ id: added, name: '@system/website/muse', disabled: no }]
- { id: added, disabled: false }
- { id: codex, disabled: no }
- { id: codex, disabled: true }
`
  for (const text of [...examples, wide, filled, mended]) {
    const path = file(t)
    writeFileSync(path, text)
    assert.deepEqual(await follow(t, path).told(), { pendingRestart: [] }, text)
  }
})

test('a reason is true of the row that the patches leave, and names the line that makes it so', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const kind = 'is refused: disabled must be a boolean, and a start leaves out a row that has it'
  const key = 'is no key of a row and has no effect: a setting of the plugin stands under config'
  const unnamed = 'give it one, by which pendingRestart and a patch can name it'
  for (const [text, ...reasons] of [
    [
      `- insert:
  - { id: empty, name: cordis:group, group: true }
  - { id: broken, name: '@system/website/muse' }
- { id: broken, disabled: no }
`,
      'empty: config (line 2) is refused: config is required, and a start leaves out a row that has it',
      `broken: disabled (line 4) ${kind}`,
    ],
    // The rows of a group that a patch supplies, one of them without an id.
    [
      `- insert: [{ id: added, name: cordis:group, group: true, config: [] }]
- id: added
  config:
  - { id: within, name: '@system/website/muse', disabled: no }
  - { name: '@system/website/muse', model: sonnet }
`,
      'added: config (line 3) replaces the config that an earlier patch of this file gives the row: only the last one counts',
      `within: disabled (line 4) ${kind}`,
      `a row without an id: model (line 5) ${key}`,
      `a row without an id (line 5): ${unnamed}`,
    ],
    // A start fails on a text among inserted rows, also in a patch it skips. A list in the config of a plugin holds no rows.
    [
      `- { id: nowhere, insert: [text] }
- { id: research, config: [text] }
`,
      'patch insert: entry "nowhere" not found',
      'a row without an id (line 1) is no mapping but a plain value, and a start fails on it',
    ],
    // The Loader mounts the rows of a `cordis:group` whatever its `group` says.
    [
      `- insert: [{ id: added, name: cordis:group, group: true, config: [{ id: within, name: '@system/website/muse', disabled: no }] }]
- { id: added, group: false }
`,
      `within: disabled (line 1) ${kind}`,
    ],
    // DSH skips the patch with the other name, so neither replaces a config of this file.
    [
      `- { id: codex, config: {} }
- { id: codex, name: '@example/other', config: {} }
`,
      'patch: name mismatch for "codex" (expected "@system/runtime/codex", got "@example/other"), skipping',
    ],
    [
      `- { id: codex, name: '@example/other', config: {} }
- { id: codex, config: {} }
`,
      'patch: name mismatch for "codex" (expected "@system/runtime/codex", got "@example/other"), skipping',
    ],
  ] as const) {
    const path = file(t)
    writeFileSync(path, text)
    const { reason } = await follow(t, path).told()
    assert.deepEqual(reason?.replace('cordis.patch.yml: ', '').split('; ').toSorted(), reasons.toSorted(), text)
  }
})

test('a Schedule may name a Project that only the running `work` row approves', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const path = file(t)
  const schedule = '- { id: schedule, config: { schedules: [{ name: watch, project: repo, workflow: research, at: daily }] } }\n'
  writeFileSync(path, `${schedule}- { id: work, config: { workspaces: [{ path: /home/me/repo, check: { name: check, run: 'true' } }] } }\n`)
  const { told } = follow(t, path)
  writeFileSync(path, schedule)
  assert.deepEqual(await told(), { pendingRestart: ['work'] })
})

test('an edit applies live beside rows that are patched in a group with `group: false`, and a fault without a line is not told; a later edit saved by halves is not applied', async (t) => {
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

test('an edit of rows without an id is not applied live, and each of them is checked; a number is no id that waits for the restart', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const path = file(t)
  // The last one is in a group that only a later patch makes one.
  const contents = (config: string, other: string) => `- insert:
  - { name: '@system/website/muse', config: ${config} }
  - { name: '@system/website/muse', config: ${config} }
  - { name: '@system/website/muse', config: ${other} }
  - { id: late, name: cordis:group, config: [{ name: '@system/website/muse', config: ${config} }] }
- { id: late, group: true }
`
  writeFileSync(path, contents('{}', '{}'))
  const { applied, told } = follow(t, path)
  writeFileSync(path, contents('{ notASetting: true }', '{ accounts: [] }'))
  const { pendingRestart, reason } = await told()
  assert.deepEqual([applied, pendingRestart], [[], []])
  const refused = reason?.split('; ').filter((one) => one.includes('settings refused')) ?? []
  assert.equal(refused.length, 3, reason)
  for (const one of refused) assert.match(one, /^a row without an id settings refused: .*notASetting/)

  // The contract of `host.status` takes only texts as the ids of rows.
  const numbered = file(t)
  writeFileSync(numbered, '[]\n')
  const later = follow(t, numbered)
  writeFileSync(
    numbered,
    `- insert:
  - { id: 5, name: '@system/website/muse', disabled: true }
  - { id: named, name: '@system/website/muse', disabled: true }
`,
  )
  assert.deepEqual((await later.told()).pendingRestart, ['named'])
})

test('an edit that enables a row with an Account of another row is told, whichever of the two waits for the restart, and one that moves the Account or disables the row is not', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const accounts = (...numbers: number[]) => JSON.stringify({ accounts: numbers.map((n) => ({ ref: `muse-website/${n}`, cookiesRef: `COOKIES_${n}` })) })
  const contents = (own: string, ownOff: boolean, second: string, secondOff: boolean) => `- { id: muse-website, disabled: ${ownOff}, config: ${own} }
- insert: [{ id: second, name: '@system/website/muse', disabled: ${secondOff}, config: ${second} }]
`
  const both = 'cordis.patch.yml: second: the row muse-website lists the Account muse-website/1 too, and a start fails on that'
  for (const [before, after, reason] of [
    [contents(accounts(1), false, accounts(2, 1), true), contents(accounts(1), false, accounts(2, 1), false), both],
    [contents(accounts(1), true, accounts(2, 1), false), contents(accounts(1), false, accounts(2, 1), false), both],
    [contents(accounts(1), false, accounts(2), false), contents(accounts(1), false, accounts(2, 1), true), undefined],
    [contents(accounts(1), false, accounts(2, 1), true), contents(accounts(), false, accounts(2, 1), false), undefined],
    // Neither waits: the running Host refuses the edit itself, which the stand-in does not.
    [contents(accounts(1), false, accounts(2), false), contents(accounts(1), false, accounts(2, 1), false), undefined],
  ] as const) {
    const path = file(t)
    writeFileSync(path, before)
    const { told } = follow(t, path)
    writeFileSync(path, after)
    assert.equal((await told()).reason, reason, after)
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
