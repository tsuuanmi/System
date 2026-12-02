/**
 * Item upd-1: `system update` leaves `<install>/pending-install-check.json`, the Install record (Item inst-3), and names in it at
 * the switch of `current` the release before and an install check to run, which it removes when their Verdict passes (or it switches
 * back). A Host that starts on that release while its check is still pending runs `system update --finish-pending` of its own
 * release, which submits the install-check Work and switches `current` back on a failure. Nothing else of the update is in the
 * Host: the logic is bin/update.mjs's, a record and a command.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { releaseEntry } from '../bin/service.mjs'

const PENDING_INSTALL_CHECK = 'pending-install-check.json'

/** Whether the record names an install check of `commit` still to run (a record of upd-1 has no `installCheck`). */
function pendingFor(install: string, commit: string): boolean {
  try {
    const record = JSON.parse(readFileSync(join(install, PENDING_INSTALL_CHECK), 'utf8')) as { commit?: unknown; previous?: unknown; installCheck?: unknown }
    return record.commit === commit && typeof record.previous === 'string' && (record.installCheck === undefined || record.installCheck === 'pending')
  } catch {
    return false
  }
}

/** Start the command when this Host runs a release of an install (`<install>/current`) whose install check is pending; returns whether it did. */
export function completePendingInstallCheck(root: string, log: (line: string) => void, start: typeof spawn = spawn): boolean {
  if (basename(root) !== 'current') return false
  const install = dirname(root)
  let release: string
  try { release = realpathSync(root) } catch { return false }
  if (!pendingFor(install, basename(release))) return false
  log(`a pending install check of this release: running \`system update --finish-pending\``)
  let entry: string
  try { entry = releaseEntry(release, existsSync) } catch (error) { log(`could not run it: ${(error as Error).message}`); return false }
  const child = start(process.execPath, [entry, 'update', '--finish-pending'], { env: { ...process.env, SYSTEM_INSTALL: install }, stdio: ['ignore', 'ignore', 'pipe'] })
  child.stderr?.on('data', (data: Buffer) => { process.stderr.write(data) })
  child.on('error', (error) => { log(`could not run it: ${error.message}`) })
  child.unref()
  return true
}
