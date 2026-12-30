/**
 * `host backup`: a copy of what a Host knows, taken while it serves and opened before it counts. The Schedule state is
 * copied first, so that it names no Work the store lacks; then the Questions and the settings, so that a Firing sent again
 * asks what the store has under its key; then the store, with SQLite's online backup; then the attachments, so every file a
 * record names is in the copy, but those of Artifacts whose bytes a cleaning removed. The copy is made under a
 * temporary name and renamed once its records and attachments were read back. Logins are never copied, no symlink below
 * a copied entry is followed, and nothing is written to the Host home but the copy, in its `backups/`, which no copy holds.
 */
import { createHash } from 'node:crypto'
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  chmodSync,
  type BigIntStats,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { resolve as commitOf } from '@system/git'
import { acquireLock } from './lock.ts'
import { quote } from './release.ts'

/** No backup was made and every older one is as it was; the message says why. */
export class BackupFailed extends Error {}

export const NOT_INCLUDED =
  'no login is in the copy: not .credentials.yaml and not accounts/. After a restore, sign in to every Account again: store each token and website login in .credentials.yaml, and sign in to each Account directory under accounts/'

/** The Schedule state. */
const SCHEDULES = 'schedules'
const ATTACHMENTS = 'attachments'
/** What is copied from the Host home beside the store. */
const ENTRIES = [ATTACHMENTS, 'cordis.patch.yml', 'projects', 'reports.yml', SCHEDULES]
/** Where the attachment store stages a file before it publishes it: no record names one. */
const STAGING = join(ATTACHMENTS, 'v1', 'tmp')
const STORE = 'state.sqlite'
/** Where a backup goes by default, and the one directory of the Host home in which or below which it may. */
const BACKUPS = 'backups'
/** A complete backup is a directory named by its UTC time that holds this file, written by this command. */
const MANIFEST = 'backup.json'
const MADE_BY = 'system backup'
const NAMED = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z$/
const PARTIAL = '.system-backup-partial-'

export interface Report {
  path: string
  works: number
  artifacts: number
  bytes: number
  notIncluded: string
  /** Paths left out of the copied entries: excluded logins, unresolved links and files that vanished. */
  leftOut: string[]
}

/** Whether `path` is `directory` or lies below it. */
const within = (directory: string, path: string) => path === directory || path.startsWith(join(directory, sep))

/** The real path of `path`, of which the end may not exist yet. */
function realPath(path: string): string {
  if (existsSync(path)) return realpathSync(path)
  return join(realPath(dirname(path)), relative(dirname(path), path))
}

/** The SHA-256 of a file, in hex. */
function digest(path: string): string {
  const hash = createHash('sha256')
  const chunk = Buffer.alloc(1 << 16)
  const file = openSync(path, 'r')
  try {
    for (let read = readSync(file, chunk); read > 0; read = readSync(file, chunk)) hash.update(chunk.subarray(0, read))
  } finally {
    closeSync(file)
  }
  return hash.digest('hex')
}

function flush(path: string): void {
  const file = openSync(path, 'r')
  try {
    fsyncSync(file)
  } finally {
    closeSync(file)
  }
}

async function online(from: string | URL, to: string): Promise<void> {
  const store = new DatabaseSync(from, { readOnly: true })
  try {
    // Every page in one step: a step between writes of the Host would start the copy over.
    await backup(store, to, { rate: 2 ** 31 - 1 })
  } finally {
    store.close()
  }
}

/** Copy the store with SQLite's online backup. `from` is its real path: SQLite keeps the write-ahead log beside that. */
async function copyStore(from: string, to: string): Promise<void> {
  // Without a write-ahead log no Host has the store open, and reading it the usual way would create one in the home.
  if (!existsSync(`${from}-wal`)) {
    const before = statSync(from)
    const still = pathToFileURL(from)
    still.searchParams.set('immutable', '1')
    await online(still, to)
    const after = statSync(from)
    if (!existsSync(`${from}-wal`) && after.mtimeMs === before.mtimeMs && after.size === before.size) return
    // A Host started meanwhile: copy again, as from any serving Host.
    rmSync(to)
  }
  await online(from, to)
}

/** A file however it is named: its device and inode. */
const identity = (stat: BigIntStats) => `${stat.dev}:${stat.ino}`

const unreachable = (error: unknown) => ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')

/** `read()`, or nothing where the path is gone, or is a link that leads nowhere or into a loop. */
function reach<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch (error) {
    if (unreachable(error)) return undefined
    throw error
  }
}

/**
 * The logins: the real path of each file and directory, and the time of birth of each file by its identity. A login keeps
 * both when it is renamed; a new file that gets the number of a deleted login is born later.
 */
interface Logins {
  paths: Set<string>
  files: Map<string, bigint>
  /**
   * The devices that tell the time of birth: a path there has another one than its time of the last change. Where it is
   * not known, Node gives that time, or 0 for every file, and then none is born later than another.
   */
  births: Set<bigint>
}

/** Add `path` and every file below it to `found`. */
function findLogins(path: string, found: Logins, visited = new Set<string>()): void {
  const stat = reach(() => statSync(path, { bigint: true }))
  const real = reach(() => realpathSync(path))
  if (real !== undefined) found.paths.add(real)
  if (stat !== undefined && stat.birthtimeNs !== stat.ctimeNs) found.births.add(stat.dev)
  if (stat?.isFile()) found.files.set(identity(stat), stat.birthtimeNs)
  if (!stat?.isDirectory() || visited.has(identity(stat))) return
  visited.add(identity(stat))
  for (const entry of reach(() => readdirSync(path)) ?? []) findLogins(join(path, entry), found, visited)
}

interface Copy {
  home: string
  into: string
  /** The newest complete backup of this home, whose unchanged attachments the new one shares. */
  previous: string | undefined
  /** Real paths that are never copied. */
  excluded: string[]
  /** The files of the logins, which are never copied under another name either. */
  logins: Logins
  /** The copied entries and their real paths: a link that stays within them is made again. */
  roots: { entry: string; real: string }[]
  /** The copy already made of each file of the home with more than one link, so that two names of one file stay one. */
  copied: Map<string, string>
  leftOut: string[]
  bytes: number
}

/**
 * Whether the file `real` is a login: by its path, by a directory of logins it is in, where one may be saved meanwhile, or
 * as the same file under another name. Where the time of birth is not known, the number of a login is enough.
 */
function isLogin({ paths, files, births }: Logins, real: string, stat: BigIntStats): boolean {
  const born = files.get(identity(stat))
  if (born !== undefined && !(births.has(stat.dev) && stat.birthtimeNs > born)) return true
  for (let at = real; ; at = dirname(at)) {
    if (paths.has(at)) return true
    if (at === dirname(at)) return false
  }
}

/** Whether `real`, which is `path` of the home, is in a copy. */
const taken = (state: Copy, path: string, real: string, stat: BigIntStats) =>
  !within(STAGING, path) &&
  !state.excluded.some((excluded) => within(excluded, real)) &&
  (stat.isDirectory() || (stat.isFile() && !isLogin(state.logins, real, stat)))

/** Make the link at `path` again, relative and to the same file of the copy, or leave it out. */
function relink(state: Copy, path: string): void {
  const real = reach(() => realpathSync(join(state.home, path)))
  const stat = real === undefined ? undefined : reach(() => statSync(real, { bigint: true }))
  const root =
    real === undefined
      ? undefined
      : state.roots.find((root) => within(root.real, real) && stat !== undefined && taken(state, join(root.entry, relative(root.real, real)), real, stat))
  if (real !== undefined && stat !== undefined && root !== undefined) {
    const named = join(root.entry, relative(root.real, real))
    return symlinkSync(relative(dirname(path), named) || '.', join(state.into, path))
  }
  state.leftOut.push(path)
}

/**
 * Copy `path` of the home, whose real path is `real`. No symlink below it is followed. What vanishes meanwhile is left
 * out: the check finds what was needed.
 */
function copy(state: Copy, path: string, real: string): void {
  if (path === STAGING) return
  try {
    const target = join(state.into, path)
    const stat = reach(() => lstatSync(real, { bigint: true }))
    if (stat === undefined) {
      state.leftOut.push(path)
      return
    }
    if (stat.isSymbolicLink()) return relink(state, path)
    if (!taken(state, path, real, stat)) {
      if (stat.isDirectory() || stat.isFile()) state.leftOut.push(path)
      return
    }
    if (stat.isDirectory()) {
      mkdirSync(target, { mode: 0o700 })
      for (const name of readdirSync(real)) copy(state, join(path, name), join(real, name))
      flush(target)
      return
    }
    // With its last change, which every file system tells: a new file may get the number of one that was copied and deleted.
    const file = stat.nlink > 1n ? `${identity(stat)}:${stat.ctimeNs}` : undefined
    const twin = file === undefined ? undefined : state.copied.get(file)
    if (twin !== undefined) return linkSync(twin, target)
    const earlier = state.previous !== undefined && within(ATTACHMENTS, path) ? join(state.previous, path) : undefined
    // Shared with the previous backup only, and only once both hold the same bytes. Never with the live home.
    if (earlier !== undefined && existsSync(earlier) && lstatSync(earlier).isFile() && digest(earlier) === digest(real)) {
      linkSync(earlier, target)
    } else {
      copyFileSync(real, target)
      flush(target)
    }
    if (file !== undefined) state.copied.set(file, target)
    state.bytes += Number(stat.size)
  } catch (error) {
    if (!unreachable(error)) throw error
    state.leftOut.push(path)
  }
}

/** Open the copy: its integrity, and the bytes of every Artifact it has a record of and that was not removed. */
function check(directory: string): { works: number; artifacts: number } {
  const store = new DatabaseSync(join(directory, STORE))
  try {
    const found = store
      .prepare('PRAGMA integrity_check')
      .all()
      .map((row) => String(row.integrity_check))
    if (found.join() !== 'ok') throw new BackupFailed(`the copy of the store fails SQLite's integrity check: ${found.join('; ')}`)
    // One file, with no write-ahead log beside it.
    store.exec('PRAGMA journal_mode = DELETE')
    // The records of a domain are in the table `u_<domain>_<table>`; a store that never opened the domain has none.
    const records = (table: string) =>
      store.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
        ? store
            .prepare(`SELECT value FROM "${table}"`)
            .all()
            .map((row) => JSON.parse(String(row.value)) as unknown)
        : []
    const artifacts = records('u_system_artifacts_artifacts') as { id: string; content: string; bytes: number }[]
    // Cleaning took the bytes of these away; another record may still hold the same ones.
    const removed = new Set((records('u_system_artifacts_removed_removed') as { id: string }[]).map(({ id }) => id))
    const damaged = artifacts.flatMap(({ id, content, bytes }) => {
      if (removed.has(id)) return []
      const hex = content.slice('sha256:'.length)
      const file = join(directory, ATTACHMENTS, 'v1', 'files', hex.slice(0, 2), hex, 'artifact')
      if (!existsSync(file)) return [`Artifact ${id}: its attachment is missing`]
      return statSync(file).size === bytes && digest(file) === hex ? [] : [`Artifact ${id}: its attachment does not have the recorded size and SHA-256`]
    })
    if (damaged.length > 0) throw new BackupFailed(`the copy does not hold what its records name:\n${damaged.join('\n')}`)
    return { works: records('u_system_work_work').length, artifacts: artifacts.length }
  } finally {
    store.close()
  }
}

/** How a disk answers what it cannot do. */
const REFUSED = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'])
const unfit = (path: string) =>
  `the disk of ${path} does not keep the modes and links of a backup: name a directory on another disk with --to, such as one with ext4 or APFS`

/** Refuses the destination `path` when another user may write in it: they could put a directory there that passes for a backup. */
function closedToOthers(path: string): void {
  const { uid, mode } = statSync(path)
  if (uid !== process.geteuid!())
    throw new BackupFailed(`${path} belongs to another user: make a directory of your own with mkdir -m 700 and name it with --to`)
  if (mode & 0o022)
    throw new BackupFailed(
      `${path} may be written by other users: close it with chmod go-w ${quote(path)}; where that changes nothing, its disk keeps no modes: name a directory on another disk with --to`,
    )
}

/** The complete backups this command made of `home` in `to`, oldest first: directories of this user that hold a store and the whole manifest. */
function complete(to: string, home: string): string[] {
  return readdirSync(to, { withFileTypes: true })
    .filter((entry) => {
      const path = join(to, entry.name)
      if (!entry.isDirectory() || !NAMED.test(entry.name)) return false
      try {
        if (lstatSync(path).uid !== process.geteuid!()) return false
        const manifest = JSON.parse(readFileSync(join(path, MANIFEST), 'utf8')) as Record<string, unknown>
        return (
          manifest.made === MADE_BY &&
          manifest.home === home &&
          typeof manifest.at === 'string' &&
          ['works', 'artifacts', 'bytes'].every((count) => typeof manifest[count] === 'number') &&
          lstatSync(join(path, STORE)).isFile()
        )
      } catch {
        return false
      }
    })
    .map((entry) => entry.name)
    .sort()
}

/** Do `removal`, which takes `path` away, or say why it could not: what stays costs no run its copy. */
function orSay(path: string, removal: () => void, say: (line: string) => void): boolean {
  try {
    removal()
    return true
  } catch (error) {
    say(`could not remove ${path}: ${(error as Error).message}`)
    return false
  }
}

/**
 * Back up the Host home `home` into a new directory of `to`, and keep the newest `keep` complete backups of it there.
 * `root` is the directory of the running code, whose commit the backup names.
 * `say` gets a line for each older backup and leftover that cannot be removed.
 * Rejects with LockHeld when a backup of this home, or into this destination, is running, or a cleaning of this home.
 */
export async function backupHome({
  home,
  root,
  to = join(home, BACKUPS),
  keep,
  say,
}: {
  home: string
  root: string
  to?: string
  keep: number
  say: (line: string) => void
}): Promise<Report> {
  if (!existsSync(join(home, STORE))) throw new BackupFailed(`there is no ${STORE} in ${home}: no Host has served this home`)
  const source = realpathSync(home)
  const destination = resolve(to)
  const target = realPath(destination)
  const backups = join(source, BACKUPS)
  const choice = `name ${backups}/, a directory below it or one outside the Host home with --to`
  if (within(source, target) && !within(backups, target)) throw new BackupFailed(`${destination} is inside the Host home: ${choice}`)
  for (let at = destination; !existsSync(at); at = dirname(at))
    if (reach(() => lstatSync(at)) !== undefined) throw new BackupFailed(`${at} is a link that leads nowhere: ${choice}`)
  if (within(target, source)) throw new BackupFailed(`${destination} contains the Host home: name a directory beside it`)
  const remove = (path: string) => orSay(path, () => rmSync(path, { recursive: true, force: true }), say)
  const locks = [await acquireLock(source, 'Host backup')]
  try {
    mkdirSync(destination, { recursive: true, mode: 0o700 })
    closedToOthers(destination)
    // Another home's backup into this destination must not take this one's partial copy for a leftover.
    locks.push(await acquireLock(destination, 'Host backup'))
    // What a killed run left.
    for (const name of readdirSync(destination)) if (name.startsWith(PARTIAL) && NAMED.test(name.slice(PARTIAL.length))) remove(join(destination, name))

    const at = new Date().toISOString()
    const name = at.replaceAll(':', '-')
    const partial = join(destination, `${PARTIAL}${name}`)
    const path = join(destination, name)
    const previous = complete(destination, source).at(-1)
    let report: Report
    mkdirSync(partial, { mode: 0o700 })
    try {
      // On a disk without modes every account could read the copy.
      if (statSync(partial).mode & 0o077) throw new BackupFailed(unfit(destination))
      const excluded = [realpathSync(destination), realPath(backups)]
      const logins: Logins = { paths: new Set(), files: new Map(), births: new Set() }
      const look = () => {
        // Either may be a link, which can lead elsewhere the next time.
        for (const login of ['.credentials.yaml', 'accounts'].map((name) => realPath(join(source, name)))) {
          excluded.push(login)
          findLogins(login, logins)
        }
      }
      // Before anything is copied, for a login that is moved or replaced meanwhile, and again after each part, for one saved meanwhile.
      look()
      const state: Copy = {
        home: source,
        into: partial,
        previous: previous === undefined ? undefined : join(destination, previous),
        excluded,
        logins,
        roots: [],
        copied: new Map(),
        leftOut: [],
        bytes: 0,
      }
      // The entries themselves may be links, and are followed.
      const copyEntries = (chosen: (entry: string) => boolean) => {
        const there = ENTRIES.filter((entry) => reach(() => lstatSync(join(source, entry))) !== undefined).map((entry) => ({
          entry,
          real: reach(() => realpathSync(join(source, entry))),
        }))
        state.roots = there.flatMap(({ entry, real }) => (real === undefined ? [] : [{ entry, real }]))
        for (const { entry, real } of there.filter(({ entry }) => chosen(entry))) {
          if (real !== undefined) copy(state, entry, real)
          else state.leftOut.push(entry)
        }
      }
      // The Schedule state before the store: a Firing in between is sent again after a restore, under the same key, and
      // answered with its Work. The other way round the state would count a Question as asked whose Work is in no store.
      copyEntries((entry) => entry === SCHEDULES)
      look()
      // What the request of that Firing is built from again, so before the store too: an edit that the store does not know
      // of would make it a different request, which is refused under the known key at every due time.
      copyEntries((entry) => entry !== SCHEDULES && entry !== ATTACHMENTS)
      // The store before the attachments: one is written before the record that names it.
      await copyStore(realpathSync(join(source, STORE)), join(partial, STORE))
      chmodSync(join(partial, STORE), 0o600)
      look()
      copyEntries((entry) => entry === ATTACHMENTS)
      const counted = check(partial)
      flush(join(partial, STORE))
      report = { path, ...counted, bytes: state.bytes + statSync(join(partial, STORE)).size, notIncluded: NOT_INCLUDED, leftOut: state.leftOut.sort() }
      // Left out where git does not tell it.
      const release = await commitOf(root, 'HEAD').catch(() => undefined)
      writeFileSync(join(partial, MANIFEST), `${JSON.stringify({ made: MADE_BY, release, home: source, at, ...counted, bytes: report.bytes }, null, 2)}\n`, {
        mode: 0o600,
      })
      flush(join(partial, MANIFEST))
      flush(partial)
      renameSync(partial, path)
      flush(destination)
    } catch (error) {
      remove(partial)
      const { code = '', syscall = '' } = error as NodeJS.ErrnoException
      if (REFUSED.has(code) && ['chmod', 'link', 'symlink'].includes(syscall)) throw new BackupFailed(unfit(destination))
      throw error
    }

    const older = complete(destination, source).filter((other) => other !== name)
    for (const old of older.slice(0, Math.max(0, older.length - (keep - 1)))) {
      // Renamed first: a removal that is killed halfway leaves nothing that looks complete.
      const doomed = join(destination, `${PARTIAL}${old}`)
      if (orSay(join(destination, old), () => renameSync(join(destination, old), doomed), say)) remove(doomed)
    }
    return report
  } finally {
    for (const lock of locks) await lock.release()
  }
}
