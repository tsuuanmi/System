/** Process settlement shared by implementations of the Worker's and Check runner's ports. */
import { readdir, readFile, stat } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

/** Every process started for an Attempt inherits this mark. Quota reads have none. */
export const ATTEMPT_ENV = 'SYSTEM_ATTEMPT'
const GRACE_MS = 1_000
const KILL_WAIT_MS = 1_000

/** The marked processes among those of this user whose environment can be read. The others are not looked at. */
async function marked(attempt: string): Promise<number[] | undefined> {
  if (!process.getuid) return undefined
  try {
    const pids: number[] = []
    for (const name of await readdir('/proc')) {
      if (!/^\d+$/.test(name)) continue
      try {
        if ((await stat(`/proc/${name}`)).uid !== process.getuid()) continue
        const env = await readFile(`/proc/${name}/environ`)
        if (env.toString().split('\0').includes(`${ATTEMPT_ENV}=${attempt}`)) pids.push(Number(name))
      } catch {
        // Exited during the scan, or hides its environment from its own user: not seen.
      }
    }
    return pids
  } catch { return undefined }
}

/** End what a previous Host left behind. Confirm only after a fresh scan finds no marked process. */
export async function settleAttempt(attempt: string): Promise<boolean> {
  if (!attempt) return false
  const started = Date.now()
  for (;;) {
    const pids = await marked(attempt)
    if (!pids) return false
    if (!pids.length) return true
    if (Date.now() - started >= GRACE_MS + KILL_WAIT_MS) return false
    for (const pid of pids) {
      try { process.kill(pid, Date.now() - started < GRACE_MS ? 'SIGTERM' : 'SIGKILL') }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return false }
    }
    await delay(25)
  }
}
