/** The Host home is its user's alone: it holds the store, the settings and the logins. */
import { chmodSync, mkdirSync, realpathSync, statSync } from 'node:fs'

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
