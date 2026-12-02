/**
 * Item inst-2: from its first step `system update` leaves `<install>/upgrade-hold.json` (the commit it installs, its pid, since
 * when), and removes it when it ends, however it ends. The Host that runs that install's `current` starts no new Worker attempt
 * while the file names another commit than its own and the update that wrote it lives, so the drain at the switch overlaps the
 * build and the release check. Verify and effect attempts still start: the release check is a verify attempt of this Host.
 * Like the pending install check, the Host knows only a record: the logic is bin/update.mjs's.
 */
import { realpathSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { type Hold, fileIo, holdAlive, isAlive, readHold } from '../bin/records.mjs'

export { HOLD as UPGRADE_HOLD } from '../bin/records.mjs'

/** The hold that applies to the Host running `root`: none unless `root` is an install's `current`, the update lives and installs another commit; `invalid` says the record could not be read. */
function applying(root: string, alive: (pid: number) => boolean): { hold?: Hold; invalid?: string } {
  if (basename(root) !== 'current') return {}
  const { hold, invalid } = readHold(fileIo, dirname(root))
  if (!hold || !holdAlive(hold, alive)) return { invalid }
  try {
    if (basename(realpathSync(root)) === hold.commit) return {}
  } catch {
    /* no current: hold */
  }
  return { hold }
}

/**
 * One look at the hold, to run on a timer: calls `hold(true)` when one begins and `hold(false)` when it ends, and logs both,
 * the end with how long the hold lasted.
 */
export function upgradeHoldFollower(
  root: string,
  deps: { hold(on: boolean): void; log(line: string): void; alive?: (pid: number) => boolean; now?: () => number },
): () => void {
  const alive = deps.alive ?? isAlive
  const now = deps.now ?? Date.now
  let since: string | undefined
  let reported: string | undefined
  return () => {
    const { hold, invalid } = applying(root, alive)
    if (invalid !== reported) {
      reported = invalid
      if (invalid) deps.log(`${invalid}; no hold is applied from it`)
    }
    if (hold && since === undefined) {
      since = hold.since
      deps.hold(true)
      deps.log(
        `no new Worker attempt starts while \`system update\` (pid ${hold.pid}) builds and checks ${hold.commit.slice(0, 12)}, held since ${hold.since}; verify and effect attempts still start`,
      )
    } else if (!hold && since !== undefined) {
      const lasted = Math.round((now() - Date.parse(since)) / 1000)
      since = undefined
      deps.hold(false)
      deps.log(`the update hold is lifted after ${lasted} s; Worker attempts start again`)
    }
  }
}
