/**
 * The two records `system update` leaves in the install directory for the Host and the cli, in one place (plain JavaScript, so
 * update.mjs runs unbuilt): their names, their shape, reading (an absent record is none; an unreadable one is reported, not taken
 * for absent), writing, removing, and whether the process that wrote one still lives.
 *
 * - the hold `upgrade-hold.json` (Item inst-2): `{ commit, pid, since }`, there from the update's first step until it ends;
 *   see packages/install/src/upgrade-hold.ts, the Host's follower.
 * - the Install record `pending-install-check.json` (Item inst-3; upd-1 before it): the commit being installed and each step it
 *   passed (`built`, `profile`, `task`, `releaseCheck`), then at the switch `previous`, `workflow`, `installCheck: 'pending'`, and
 *   `updatePid` of the writer. The name stays so a Host of an older release still finds a pending install check; the on-disk
 *   shape is that of the previous release (N-1), whose Host reads what this writes and the reverse.
 *
 * `io` is `{ read(path): string | undefined, write(path, text), remove(path) }`, the same functions update.mjs is given.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const HOLD = 'upgrade-hold.json'
export const PENDING = 'pending-install-check.json'

/** The io of a process that reads the install's files directly (the Host). An absent file reads as undefined; any other failure throws. */
export const fileIo = {
  read: (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return undefined
      throw error
    }
  },
  write: (path, text) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  },
  remove: (path) => {
    rmSync(path, { force: true })
  },
}

/** Whether a process with this pid lives (a process of another user does: EPERM). */
export const isAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Parse a record's text and check its shape: `{}` when the file is absent, `{ record }` or `{ invalid: <reason> }`. */
function load(read, path, name, shape) {
  let text
  try {
    text = read(path)
  } catch (error) {
    return { invalid: `${name} cannot be read (${error.message})` }
  }
  if (text === undefined) return {}
  let record
  try {
    record = JSON.parse(text)
  } catch (error) {
    return { invalid: `${name} is not JSON (${error.message})` }
  }
  const bad = shape(record)
  return bad ? { invalid: `${name} ${bad}` } : { record }
}

/** The Install record: `{}` (none), `{ record }` or `{ invalid }`. A record names the commit being installed. */
export function readInstallRecord(io, install) {
  return load(io.read, join(install, PENDING), PENDING, (record) => (isObject(record) && typeof record.commit === 'string' ? undefined : 'has no `commit`'))
}
export function writeInstallRecord(io, install, record) {
  io.write(join(install, PENDING), JSON.stringify(record, null, 2))
}
export function removeInstallRecord(io, install) {
  io.remove(join(install, PENDING))
}

/** Whether the record's install check waits: the switch is done (or about to be) and its afterInstall verdict is not in. A record of upd-1 has no `installCheck`. */
export const installCheckPending = (record) => typeof record.previous === 'string' && (record.installCheck === undefined || record.installCheck === 'pending')

/** Whether the `system update` that wrote the Install record still lives. */
export const updateAlive = (record, alive = isAlive) => typeof record.updatePid === 'number' && alive(record.updatePid)

/** The hold: `{}` (none), `{ hold }` or `{ invalid }`. */
export function readHold(io, install) {
  const loaded = load(io.read, join(install, HOLD), HOLD, (hold) =>
    isObject(hold) && typeof hold.commit === 'string' && typeof hold.pid === 'number' ? undefined : 'has no `commit` and `pid`',
  )
  return loaded.record ? { hold: loaded.record } : loaded
}
export function writeHold(io, install, hold) {
  io.write(join(install, HOLD), JSON.stringify(hold))
}
export function removeHold(io, install) {
  io.remove(join(install, HOLD))
}

/** Whether the process that wrote the hold still lives. */
export const holdAlive = (hold, alive = isAlive) => alive(hold.pid)
