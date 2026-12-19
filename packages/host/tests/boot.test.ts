/**
 * Boots a real Host through the launcher, each test in its own home. These are the exit evidence of PLAN step 2 and the
 * guard for a DSH upgrade: a row that stops mounting, or a Sandbox row that is no longer disabled, turns them red.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'

const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'system-host-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Runs the launcher with only the given variables; the caller's own SYSTEM_HOME and DSH_HOME never leak in. */
function host(args: string[], homes: Record<string, string>) {
  const { SYSTEM_HOME: _system, DSH_HOME: _dsh, ...rest } = process.env
  // A Host that never exits fails here, with status null, instead of hanging the run.
  const result = spawnSync(process.execPath, [launcher, ...args], { env: { ...rest, ...homes }, encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test('an empty Host boots: every DSH row is mounted, the Sandbox row is disabled, and a second boot does the same', (t) => {
  const home = scratch(t)
  const expected = {
    ready: true,
    rows: [
      { id: 'storage', name: '@deepseek-ai/dsh-storage', state: 'mounted' },
      { id: 'storage-sqlite', name: '@deepseek-ai/dsh-storage-sqlite', state: 'mounted' },
      { id: 'storage-domain', name: '@deepseek-ai/dsh-storage-domain', state: 'mounted' },
      { id: 'attachment-local', name: '@deepseek-ai/dsh-attachment-local', state: 'mounted' },
      { id: 'subprocess', name: '@deepseek-ai/dsh-subprocess-local', state: 'mounted' },
      { id: 'credentials', name: '@deepseek-ai/dsh-credentials-local', state: 'mounted' },
      { id: 'sandbox', name: '@deepseek-ai/dsh-sandbox-local', state: 'disabled' },
      { id: 'host', name: '@system/host', state: 'mounted' },
    ],
  }
  for (const boot of ['first', 'second']) {
    const run = host(['check'], { SYSTEM_HOME: home })
    assert.equal(run.status, 0, `${boot} boot: ${run.stderr}`)
    assert.deepEqual(JSON.parse(run.stdout), expected, `${boot} boot`)
  }
  assert.ok(existsSync(join(home, 'state.sqlite')), 'the store is created in the Host home')
})

test('the Host home is ~/.system, never the DSH home of the environment', (t) => {
  const userHome = scratch(t)
  const dshHome = scratch(t)
  const run = host(['check'], { HOME: userHome, DSH_HOME: dshHome })
  assert.equal(run.status, 0, run.stderr)
  assert.ok(existsSync(join(userHome, '.system', 'state.sqlite')), 'the store is in ~/.system')
  assert.deepEqual(readdirSync(dshHome), [], 'nothing is written to the DSH home that was in the environment')
})

test('a boot needs no package manager: it succeeds with an empty PATH', (t) => {
  const run = host(['check'], { SYSTEM_HOME: scratch(t), PATH: scratch(t) })
  assert.equal(run.status, 0, run.stderr)
})

test('without a command the Host prints its usage and exits 2', (t) => {
  const run = host([], { SYSTEM_HOME: scratch(t) })
  assert.equal(run.status, 2, run.stderr)
  assert.equal(run.stdout, '', 'no readiness report is printed')
})

test('an overlay row that cannot mount makes the Host not ready: check names the row and exits 1', (t) => {
  const home = scratch(t)
  const overlay = join(home, 'overlay.yml')
  // The row waits for a service that no row provides, so it never mounts.
  writeFileSync(overlay, "- insert:\n    - id: waiting\n      name: '@deepseek-ai/dsh-attachment-local'\n      inject: [serviceNobodyProvides]\n")
  const run = host(['--patch', overlay, 'check'], { SYSTEM_HOME: home })
  assert.equal(run.status, 1, run.stderr)
  const report = JSON.parse(run.stdout) as { ready: boolean; rows: { id: string; state: string }[] }
  assert.equal(report.ready, false)
  assert.deepEqual(report.rows.filter((row) => row.state === 'not mounted').map((row) => row.id), ['waiting'])
})

test("a later boot keeps the operator's own patch file in the profile", (t) => {
  const home = scratch(t)
  const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
  assert.equal(host(['check'], { SYSTEM_HOME: home }).status, 0)
  const mine = "# The operator's overrides.\n- id: attachment-local\n  disabled: true\n"
  writeFileSync(patch, mine)
  const run = host(['check'], { SYSTEM_HOME: home })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(readFileSync(patch, 'utf8'), mine)
  const rows = (JSON.parse(run.stdout) as { rows: { id: string; state: string }[] }).rows
  assert.equal(rows.find((row) => row.id === 'attachment-local')?.state, 'disabled', 'the override is applied')
})

/** A Host home whose profile already links another checkout's bundle. */
function homeOf(t: TestContext, otherBundle: string): { home: string; manifest: string; before: string } {
  const home = scratch(t)
  const manifest = join(home, 'profiles', 'system', 'package.json')
  const before = `${JSON.stringify({ name: 'dsh-profile-system', private: true, dependencies: { '@system/host': `link:${otherBundle}` } })}\n`
  mkdirSync(join(home, 'profiles', 'system'), { recursive: true })
  writeFileSync(manifest, before)
  return { home, manifest, before }
}

test("a home that belongs to another checkout's Host is refused and left as it was", (t) => {
  const other = scratch(t)
  const { home, manifest, before } = homeOf(t, other)
  const run = host(['check'], { SYSTEM_HOME: home })
  assert.equal(run.status, 3, run.stderr)
  assert.ok(run.stderr.includes(other), 'the message names the checkout that owns the home')
  assert.equal(readFileSync(manifest, 'utf8'), before)
  assert.ok(!existsSync(join(home, 'state.sqlite')), 'no Host was started in that home')
})

test('a home whose checkout is gone is taken over', (t) => {
  const { home, manifest } = homeOf(t, join(scratch(t), 'removed-checkout', 'packages', 'host'))
  const run = host(['check'], { SYSTEM_HOME: home })
  assert.equal(run.status, 0, run.stderr)
  const linked = (JSON.parse(readFileSync(manifest, 'utf8')) as { dependencies: Record<string, string> }).dependencies['@system/host']
  assert.equal(linked, `link:${resolve(import.meta.dirname, '..')}`)
})
