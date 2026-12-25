/** Follows a settings file with the clock of the test: `tick` is one read of the file. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setImmediate, setTimeout as sleep } from 'node:timers/promises'
import { loadOptionalPatches } from '@deepseek-ai/dsh-app-boot'
import { configNow, followSettings } from '../src/settings.ts'

const profile = resolve(import.meta.dirname, '..', 'cordis.yml')
const ctx = { get: () => undefined, schedule: { stop: async () => {}, start: () => {} } } as never

/** Follows `path` from a boot on what it holds now. `applied` has the rows given a new config. */
function follow(t: TestContext, path: string) {
  const applied: string[] = []
  const settings = followSettings(ctx, profile, path, loadOptionalPatches('host', path) ?? [], (async (_ctx: unknown, _patches: unknown, _name: unknown, ids: string[]) => void applied.push(...ids)) as never)
  t.after(() => settings.stop())
  const tick = async () => {
    t.mock.timers.tick(500)
    await setImmediate()
  }
  return { applied, tick, status: settings.status }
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
  const { applied, tick, status } = follow(t, path)
  const machines = () => configNow(ctx, profile, path, 'machines')
  const until = async (what: string, holds: () => boolean) => {
    // The clock of the file stands still unless it is ticked here; an import of a row takes real time.
    for (let reads = 0; !holds() && reads < 200; reads++) await tick().then(() => sleep(10))
    assert.ok(holds(), `${what}: ${JSON.stringify(status())}`)
  }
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
  assert.deepEqual([applied, status(), machines()], [['schedule'], { pendingRestart: ['work'] }, undefined])

  const none = follow(t, join(path, '..', 'never.yml'))
  for (let reads = 0; reads < 3; reads++) await none.tick()
  assert.deepEqual(none.status(), { pendingRestart: [] })
})

test('the patches of the setup guide and a `disabled` expression give no reason', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const guide = readFileSync(resolve(import.meta.dirname, '../../../docs/operations/setup.md'), 'utf8')
  const examples = [...guide.matchAll(/^( *)```yaml\n([^]*?)^ *```/gm)].map(([, indent, text]) => text!.replaceAll(new RegExp(`^${indent}`, 'gm'), '')).filter((text) => text.startsWith('- id: '))
  assert.ok(examples.length > 5, 'the guide has examples of patches')
  const wide = `- insert:
    - id: added
      name: cordis:group
      group: true
      disabled: !!js 'true'
      config:
        - { id: within, name: '@system/website/kimi', inject: [], intercept: {}, isolate: {}, config: {} }
- { id: kimi-website, name: '@system/website/kimi', disabled: !!js "process.platform === 'none'" }
- { id: codex, disabled: null }
`
  for (const text of [...examples, wide]) {
    const path = file(t)
    writeFileSync(path, text)
    const { tick, status } = follow(t, path)
    for (let reads = 0; reads < 3; reads++) await tick()
    await sleep(20)
    assert.deepEqual(status(), { pendingRestart: [] }, text)
  }
})
