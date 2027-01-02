/** The Host home is its user's alone: it holds the store, the settings and the logins. */
import { chmodSync, closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, realpathSync, statSync, type Stats } from 'node:fs'

/**
 * The real path of the Host home `home`, made when it is not there. One of this user that is open to others is set to mode
 * 0700, with one line for the operator; one of another user throws. A link is judged by the directory it leads to.
 */
export function openHome(home: string, say: (line: string) => void): string {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const real = realpathSync(home)
  const { uid, mode } = statSync(real)
  if (uid !== process.geteuid!()) throw new Error(`the Host home ${real} belongs to another user: set SYSTEM_HOME to a directory of your own`)
  if (mode & 0o077) {
    chmodSync(real, 0o700)
    say(`the Host home ${real} had mode ${(mode & 0o777).toString(8)}, open to other users, and now has 700`)
  }
  return real
}

/**
 * The bytes of a small file of the home, or why they are not read, in no word of the file; nothing without the file. Only a
 * file of at most `most` bytes is read. A link is not followed, as one that leads nowhere would read as no file; `link`, when
 * given, are the words for one.
 */
export function readSmall(path: string, most: number, link?: string): { bytes: Buffer; stat: Stats } | { why: string } | undefined {
  try {
    // Not blocking: opening a named pipe would wait for a writer.
    const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = fstatSync(file)
      if (!stat.isFile()) return { why: 'is not a file' }
      if (stat.size > most) return { why: `is over ${most < 1024 * 1024 ? `${most / 1024} KiB` : `${most / 1024 / 1024} MiB`}` }
      return { bytes: readFileSync(file), stat }
    } finally {
      closeSync(file)
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown error'
    if (code === 'ENOENT') return undefined
    return { why: code === 'ELOOP' && link ? link : `could not be read (${code})` }
  }
}
