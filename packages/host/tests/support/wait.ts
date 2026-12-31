/**
 * For the tests that start processes: a wait for a condition, and whether a process lives. It names no program of the Host,
 * so a test that uses it is not chosen for each change that a Host reaches (scripts/tests.ts).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

/** Waits until `holds` gives a value; `what` says what did not happen in that time. The limit is the backstop against a hang. */
export async function until<T>(holds: () => T | Promise<T>, what: string | (() => unknown), limit = 120_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + limit; ; await sleep(50)) {
    const value = await holds()
    if (value) return value
    if (Date.now() > end) assert.fail(`not within ${limit} ms: ${typeof what === 'string' ? what : await what()}`)
  }
}

/** Whether a process runs. One that ended and was not yet waited for is gone too. */
export const lives = (pid: number) => {
  try {
    return process.platform === 'linux' ? !/^\d+ \(.*\) [ZX]/s.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) : process.kill(pid, 0)
  } catch {
    return false
  }
}
