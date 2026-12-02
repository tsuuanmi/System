import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cpuWaitReason, describeCpuPressure, parseCpuPressure } from '../src/pressure.ts'

test('the "some avg60" of /proc/pressure/cpu is read, in percent', () => {
  assert.equal(parseCpuPressure('some avg10=1.00 avg60=12.34 avg300=0.50 total=123\n'), 12.34)
  assert.equal(parseCpuPressure('some avg10=1.00 avg60=12.34 avg300=0.50 total=123\nfull avg10=0.00 avg60=99.00 avg300=0.00 total=0\n'), 12.34)
  assert.equal(parseCpuPressure('nonsense'), undefined)
})

test('the doctor line and the wait reason', () => {
  assert.equal(
    describeCpuPressure(() => undefined),
    'cpu pressure: not available',
  )
  assert.equal(
    describeCpuPressure(() => 4.5),
    'cpu pressure: 4.5%',
  )
  assert.equal(cpuWaitReason(44.6), 'cpu pressure 45%')
})
