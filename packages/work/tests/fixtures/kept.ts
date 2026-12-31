/** A test file for `solo.test.ts`: one test fails, one passes, one does not end within its limit, and a hook that never ends then keeps the process of each. */
import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'

// The minute that such a process may last is a moment here. Set before `solo.ts` takes the timer.
const wait = globalThis.setTimeout
globalThis.setTimeout = ((run: () => void, ms: number) => wait(run, ms === 60_000 ? 200 : ms)) as typeof setTimeout
const { soloFrom } = await import('../support/solo.ts')

const it = soloFrom(import.meta.filename, 3)
const never = () => new Promise<void>((done) => setInterval(done, 2 ** 31 - 1))
const keep = (t: TestContext) => t.after(never)
it('kept after a fault', (t) => {
  keep(t)
  assert.fail('the fault of this test')
})
it('kept after a pass', keep)
it('kept after its limit', { timeout: 100 }, (t) => {
  keep(t)
  return never()
})
