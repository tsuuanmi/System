/** The afterInstall check `workers` (.system/checks.yaml) reads `system workers --json`: at least one Account, each with capabilities (Item st-1). */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'

const repo = new URL('../../../', import.meta.url).pathname
const checks = parse(readFileSync(join(repo, '.system', 'checks.yaml'), 'utf8')) as { afterInstall: { name: string; run: string }[] }
const script = checks.afterInstall.find((check) => check.name === 'workers')?.run
assert.ok(script, 'the workers check is in checks.yaml')

/** Runs the check with a stand-in `system` that prints `view` for `workers --json`. */
function run(view: unknown) {
  const dir = mkdtempSync(join(tmpdir(), 'wc-'))
  writeFileSync(join(dir, 'view.json'), JSON.stringify(view))
  writeFileSync(join(dir, 'system'), `#!/bin/sh\ncat '${join(dir, 'view.json')}'\n`)
  chmodSync(join(dir, 'system'), 0o755)
  return spawnSync('bash', ['-c', script!], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: 'utf8' }).status
}

test('the workers check accepts Accounts that each have capabilities', () => {
  assert.equal(
    run({
      registered: ['a', 'b'],
      accounts: [
        { ref: 'a', capabilities: ['x'] },
        { ref: 'b', capabilities: ['y'] },
      ],
    }),
    0,
  )
})
test('the workers check rejects an Account without capabilities, and no Account', () => {
  assert.equal(
    run({
      registered: ['a', 'b'],
      accounts: [
        { ref: 'a', capabilities: ['x'] },
        { ref: 'b', capabilities: [] },
      ],
    }),
    1,
  )
  assert.equal(run({ registered: [], accounts: [] }), 1)
})
