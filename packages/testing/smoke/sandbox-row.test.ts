/** sbx-2: the bundle mounts DSH's Sandbox (`sandbox-local`), seen through a real Host. */
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { systemCli } from '../support/cli.ts'

const cli = systemCli('system-sandbox-row', {})

before(() => {
  const ran = cli.run(['init'])
  assert.equal(ran.status, 0, ran.stderr)
})

after(() => rmSync(cli.home, { recursive: true, force: true }))

test('the booted Host has ctx.sandbox, and the profile validates with the sandbox-local row', () => {
  const dumped = cli.run(['--dump-config'])
  assert.equal(dumped.status, 0, dumped.stderr)
  assert.match(dumped.stdout, /- id: sandbox-local\n  name: '@deepseek-ai\/dsh-sandbox-local'/)
  const ran = cli.run(['doctor', '--json'])
  const report = JSON.parse(ran.stdout) as { rows: { id: string; mounted: boolean }[] }
  assert.equal(report.rows.find((row) => row.id === 'sandbox-local')?.mounted, true, ran.stdout)
})

test('a profile with attemptData on the runtime-cli row validates', () => {
  const patch = join(cli.home, 'profiles', 'system', 'cordis.patch.yml')
  writeFileSync(patch, '- id: runtime-cli\n  config:\n    attemptData:\n      /srv/repo: { DATA_DIR: /srv/data }\n')
  const dumped = cli.run(['--dump-config'])
  assert.equal(dumped.status, 0, dumped.stderr)
  assert.match(dumped.stdout, /attemptData/)
  const ran = cli.run(['doctor', '--json'])
  assert.equal(ran.status, 0, ran.stderr)
  const report = JSON.parse(ran.stdout) as { rows: { id: string; mounted: boolean }[] }
  assert.equal(report.rows.find((row) => row.id === 'runtime-cli')?.mounted, true, ran.stdout)
})
