/** psi-2: every test Host boots with the CPU-pressure limit off (100), so a loaded machine never holds a test's Work. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parse } from 'yaml'
import { withFakes } from '../../testing/support/fakes.ts'
import { withoutCpuLimit, NO_CPU_LIMIT } from '../../testing/support/fakes.ts'

const work = (patch: string) => (parse(patch) as { id?: string; config?: { admission?: { maxCpuPressure?: number } } }[]).filter((row) => row.id === 'work')

test('the shared test patch sets admission.maxCpuPressure to 100 on the work row', () => {
  assert.equal(work(NO_CPU_LIMIT)[0]?.config?.admission?.maxCpuPressure, 100)
})

test('withFakes carries it', () => {
  assert.equal(work(withFakes({ workers: ['repo.write'] }))[0]?.config?.admission?.maxCpuPressure, 100)
})

test('withoutCpuLimit adds it to a patch that lacks it, once, and keeps a patch that sets its own', () => {
  const own = '- id: work\n  config:\n    admission:\n      maxCpuPressure: 0\n'
  assert.equal(withoutCpuLimit(own), own)
  const added = withoutCpuLimit('- id: runtime-cli\n  disabled: true\n')
  assert.equal(work(added).length, 1)
  assert.equal(withoutCpuLimit(added), added)
  assert.equal(work(withoutCpuLimit('[]\n'))[0]?.config?.admission?.maxCpuPressure, 100)
  const commented = withoutCpuLimit('# Operator overrides\n[]\n')
  assert.equal(work(commented)[0]?.config?.admission?.maxCpuPressure, 100)
})
