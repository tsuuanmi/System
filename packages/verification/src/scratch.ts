/**
 * The scratch directory of an Attempt under the system temp directory, with a linked worktree in `work`. It is named by
 * the Attempt and names its repository, so that a later Host finds and removes what a killed one left.
 */
import { removeWorktree } from '@system/git'
import { ATTEMPT_ENV, settleAttempt } from '@system/work/processes'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** What the directory is for; its name begins with it. */
type Kind = 'case' | 'check'

const scratchOf = (kind: Kind, attempt: string) => join(tmpdir(), `system-${kind}-${attempt}`)

/** Make the scratch directory of an Attempt, for its user alone. One that is already there is an error. */
export function makeScratch(kind: Kind, attempt: string, repository: string): string {
  const scratch = scratchOf(kind, attempt)
  mkdirSync(scratch, { mode: 0o700 })
  writeFileSync(join(scratch, 'repository'), repository)
  return scratch
}

/** Longer than any path Linux takes: what a command wrote is not read whole, whatever its size. */
const PATH_BYTES = 4096

/** The repository a scratch directory names. A command can write there: anything but a small regular file names none. */
function repositoryOf(scratch: string): string | undefined {
  const named = join(scratch, 'repository')
  try {
    const found = lstatSync(named)
    return found.isFile() && found.size <= PATH_BYTES ? readFileSync(named, 'utf8') : undefined
  } catch {
    return undefined
  }
}

/**
 * Remove what an Attempt left: its checkout, with the registration in the repository, and its scratch directory. Without
 * `repository` it is the one the directory names. Files that cannot be deleted are an error, after the registration is gone.
 */
export async function removeScratch(kind: Kind, attempt: string, repository?: string): Promise<void> {
  const scratch = scratchOf(kind, attempt)
  const found = lstatSync(scratch, { throwIfNoEntry: false })
  if (!found) return
  // What a command put in its place may lead anywhere.
  if (!found.isDirectory() || found.uid !== process.getuid?.()) throw new Error(`${scratch} is not a directory of this user and is left as it is`)
  const env = { [ATTEMPT_ENV]: attempt }
  try {
    // A package store is read-only, and what is in it could not be removed.
    execFileSync('chmod', ['-R', 'u+rwX', scratch], { stdio: 'ignore', env: { PATH: process.env.PATH, ...env } })
  } catch {
    // Nothing to do; the removal reports what is left.
  }
  const worktree = join(scratch, 'work')
  // The files first: git does not remove a registration whose checkout is there and damaged.
  let failure: unknown
  try {
    rmSync(worktree, { recursive: true, force: true })
  } catch (error) {
    failure = error
    // Moved away, what is left does not keep the registration: git removes that of a checkout that is not there.
    try {
      renameSync(worktree, join(scratch, `left-${randomUUID()}`))
    } catch {
      // Git may still remove it; the first error is the one to report.
    }
  }
  const from = repository ?? repositoryOf(scratch)
  if (from) await removeWorktree(from, worktree, env)
  if (failure) throw failure
  // The directory last: it is what a later Host starts from.
  rmSync(scratch, { recursive: true, force: true })
}

/** End what an earlier Host left of an Attempt. What cannot be removed is reported and does not keep the Attempt. */
export async function settleScratch(kind: Kind, attempt: string): Promise<boolean> {
  if (!(await settleAttempt(attempt))) return false
  await removeScratch(kind, attempt).catch(error => process.stderr.write(`verification: removing ${scratchOf(kind, attempt)}: ${error instanceof Error ? error.message : String(error)}\n`))
  return true
}
