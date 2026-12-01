/**
 * Item split-3: `system doctor` reads the mounted rows from the Loader, not from a list in the code. A row a test profile patch adds
 * (the `fakes` plugin, which no list of the doctor names) is reported by id, and a patch that disables a required row still fails it.
 */
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { systemCli } from '../../test-support/cli.ts'
import { withFakes } from '../../test-support/fakes.ts'

const cli = systemCli('system-doctor-rows', {})
const patch = join(cli.home, 'profiles', 'system', 'cordis.patch.yml')

before(() => {
  const ran = cli.run(['init'])
  assert.equal(ran.status, 0, ran.stderr)
})

after(() => {
  rmSync(cli.home, { recursive: true, force: true })
})

test('doctor names a row a test profile patch added', () => {
  writeFileSync(patch, withFakes({ workers: [] }))
  try {
    const ran = cli.run(['doctor', '--json'])
    const report = JSON.parse(ran.stdout) as { rows: { id: string; mounted: boolean; required: boolean }[] }
    assert.deepEqual(report.rows.find((row) => row.id === 'fakes'), { id: 'fakes', mounted: true, required: false, name: '@system/fake-workers' })
    assert.equal(report.rows.find((row) => row.id === 'verifiers')?.mounted, false)
    assert.equal(report.rows.find((row) => row.id === 'system-doctor')?.mounted, true)
  } finally {
    writeFileSync(patch, '[]\n')
  }
})
