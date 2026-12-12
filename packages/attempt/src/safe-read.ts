/**
 * Read one file a Worker left under a trusted directory without letting the Worker choose what is read. Checked on the opened descriptor
 * (lstat of each path component, `O_NOFOLLOW|O_NONBLOCK`, `fstat`, link count, and the real path of the descriptor through the Linux
 * `/proc/self/fd` ABI); the descriptor is read once and closed on every path, the pathname is never reopened. Linux only: without
 * `/proc` every file is refused as `unverifiable` rather than read unchecked.
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

/** Why a present path was refused. */
export type RefusalCause = 'symlink' | 'escapes-root' | 'not-regular' | 'hard-link' | 'unverifiable'

export type SafeRead = { state: 'absent' } | { state: 'refused'; cause: RefusalCause } | { state: 'read'; data: Buffer }

const absent = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')
const refused = (cause: RefusalCause): SafeRead => ({ state: 'refused', cause })

/**
 * `relative` under `root`, a directory the caller made. The root's own parent is canonicalized, the root itself is not: a root replaced with
 * a symlink is refused, never trusted at its new target.
 */
export function readSafe(root: string, relative: string): SafeRead {
  let trusted: string
  try {
    trusted = join(realpathSync(dirname(resolve(root))), basename(resolve(root)))
    const rootStat = lstatSync(trusted)
    if (rootStat.isSymbolicLink()) return refused('symlink')
    if (!rootStat.isDirectory()) return refused('not-regular')
  } catch (e) {
    if (absent(e)) return { state: 'absent' }
    throw e
  }
  const path = resolve(trusted, relative)
  if (!path.startsWith(trusted + sep)) return refused('escapes-root')
  const parts = path.slice(trusted.length + 1).split(sep)
  let walked = trusted
  try {
    for (const part of parts.slice(0, -1)) {
      walked = join(walked, part)
      const stat = lstatSync(walked)
      if (stat.isSymbolicLink()) return refused('symlink')
      if (!stat.isDirectory()) return refused('not-regular')
    }
    if (lstatSync(path).isSymbolicLink()) return refused('symlink')
  } catch (e) {
    if (absent(e)) return { state: 'absent' }
    throw e
  }
  let fd: number
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (e) {
    if (absent(e)) return { state: 'absent' }
    if ((e as NodeJS.ErrnoException).code === 'ELOOP') return refused('symlink')
    throw e
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) return refused('not-regular')
    if (stat.nlink !== 1) return refused('hard-link')
    let real: string
    try {
      real = readlinkSync(`/proc/self/fd/${fd}`)
    } catch {
      return refused('unverifiable')
    }
    if (real !== path) return refused(real.startsWith(trusted + sep) ? 'symlink' : 'escapes-root')
    return { state: 'read', data: readFileSync(fd) }
  } finally {
    closeSync(fd)
  }
}
