/**
 * Item rb-1: the `upgrade` check. The rehearsal (packages/install/bin/upgrade-rehearsal.mjs) builds the last release (`origin/main`) in a temporary
 * install, starts its Host, and runs THAT install's `system update` to the commit under check. Not in `unit` (scripts/test-sets.json tags it `upgrade`):
 * it builds two releases, so only the `upgrade` check of .system/checks.yaml runs it.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { repo } from '../../testing/support/cli.ts'

// Item ckt-5: both cases share one release cache and run at the same time: one builds the last release, the other reuses it.
const cache = mkdtempSync(join(tmpdir(), 'upg-cache-'))
after(() => rmSync(cache, { recursive: true, force: true }))

const rehearse = (...args: string[]) =>
  new Promise<{ status: number | null; output: string }>((done) => {
    const child = spawn(process.execPath, [join(repo, 'packages', 'install', 'bin', 'upgrade-rehearsal.mjs'), '--release-cache', cache, ...args], {
      cwd: repo,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (data) => {
        output += data
      })
    const timer = setTimeout(() => child.kill('SIGKILL'), 800_000)
    child.on('exit', (status) => {
      clearTimeout(timer)
      done({ status, output })
    })
  })
const good = rehearse()
const bad = rehearse('--add-check-key', 'keyThatMainDoesNotKnow')
// Item revertstore-1: the same revert with a key in the stored Work record that neither release knows.
const refused = rehearse('--add-record-key', 'keyTheLastReleaseDoesNotKnow')

test('an update from the last release keeps this commit as the release, with its afterInstall Verdict passed', { timeout: 850_000 }, async () => {
  const ran = await good
  assert.equal(ran.status, 0, ran.output)
  assert.match(ran.output, /upgrade rehearsal passed/)
})

test('revertstore-1: after the revert the previous release shows the Work the new release wrote', { timeout: 850_000 }, async () => {
  const ran = await good
  assert.equal(ran.status, 0, ran.output)
  assert.match(ran.output, /the previous release read work:\S+ after the revert, with its terminal event/)
})

test('revertstore-1: a stored record with a key the last release does not know fails the rehearsal, naming the record; current is back on the new release and the store is unchanged', {
  timeout: 850_000,
}, async () => {
  const ran = await refused
  assert.notEqual(ran.status, 0, ran.output)
  assert.match(ran.output, /upgrade rehearsal failed/)
  assert.match(ran.output, /refused the revert: record work:\S+ with the key keyTheLastReleaseDoesNotKnow/)
  assert.match(ran.output, /current is releases\/[0-9a-f]{40}, the new release/)
  assert.match(ran.output, /the rows of the Work table are unchanged/)
})

test('Escaped defect 7: a checks.yaml key that the last release does not know fails the rehearsal, naming the refusal', { timeout: 850_000 }, async () => {
  const ran = await bad
  assert.notEqual(ran.status, 0, ran.output)
  assert.match(ran.output, /upgrade rehearsal failed/)
  assert.match(ran.output, /keyThatMainDoesNotKnow/)
  assert.match(ran.output, /\.system\/checks\.yaml at [0-9a-f]{40} is invalid/)
})

test('a second rehearsal with the same cache reuses the built last release and runs no build for it', { timeout: 850_000 }, async () => {
  const outputs = [(await good).output, (await bad).output, (await refused).output]
  const built = outputs.filter((output) => /building the last release in /.test(output))
  const reused = outputs.filter((output) => /reusing the built last release [0-9a-f]{12}/.test(output))
  assert.equal(built.length, 1, outputs.join('\n----\n'))
  assert.equal(reused.length, 2, outputs.join('\n----\n'))
  assert.doesNotMatch(reused[0] ?? '', /building the last release in /)
})
