/**
 * The scratch directory of an Attempt under the system temp directory, with a linked worktree in `work`. It is named by
 * the Attempt, so that a later Host finds and removes what a killed one left. A command can write there, so nothing in it
 * says where the Host runs git: the caller names the repository.
 */
import { git, GitError } from '@system/git'
import { ATTEMPT_ENV, settleAttempt } from '@system/work/processes'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync, renameSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

/** What the directory is for; its name begins with it. */
type Kind = 'case' | 'check'

const scratchOf = (kind: Kind, attempt: string) => join(tmpdir(), `system-${kind}-${attempt}`)

/** Make the scratch directory of an Attempt, for its user alone. One that is already there is an error. */
export function makeScratch(kind: Kind, attempt: string): string {
  const scratch = scratchOf(kind, attempt)
  mkdirSync(scratch, { mode: 0o700 })
  return scratch
}

/** A backstop for git in a repository that does not answer. */
const GIT_MS = 30_000

const report = (scratch: string, error: unknown) => void process.stderr.write(`verification: removing ${scratch}: ${error instanceof Error ? error.message : String(error)}\n`)

/** Remove the registration of the checkout of `scratch`, whose files are gone. What git cannot remove is reported. */
async function unregister(repository: string, scratch: string, attempt: string, limitMs: number): Promise<void> {
  // Git records the real path, and resolves another one only while its directory is there.
  const worktree = join(realpathSync(tmpdir()), basename(scratch), 'work')
  try {
    // `--force` twice: the registration is locked.
    await git(repository, ['worktree', 'remove', '--force', '--force', worktree], { [ATTEMPT_ENV]: attempt }, { timeoutMs: limitMs })
  } catch (error) {
    // An Attempt that ended before its checkout was made has no registration.
    if (!(error instanceof GitError && error.stderr.includes('is not a working tree'))) report(scratch, error)
  }
}

/**
 * Remove what an Attempt left: its checkout, with the registration in `repository`, and its scratch directory. Without
 * `repository` no git runs. What a command put in the place of the directory is left as it is and reported. Files that
 * cannot be deleted are an error, after the registration is gone.
 */
export async function removeScratch(kind: Kind, attempt: string, repository?: string, limitMs = GIT_MS): Promise<void> {
  const scratch = scratchOf(kind, attempt)
  const found = lstatSync(scratch, { throwIfNoEntry: false })
  if (!found) {
    if (repository) await unregister(repository, scratch, attempt, limitMs)
    return
  }
  if (!found.isDirectory() || found.uid !== process.getuid?.()) {
    report(scratch, 'it is not a directory of this user and is left as it is')
    if (!repository) return
    // It may lead anywhere, and git deletes the checkout it finds behind a link: it is out of the way while git runs.
    const aside = `${scratch}.left-${randomUUID()}`
    try {
      renameSync(scratch, aside)
    } catch (error) {
      return report(scratch, error)
    }
    await unregister(repository, scratch, attempt, limitMs)
    try {
      renameSync(aside, scratch)
    } catch (error) {
      report(scratch, error)
    }
    return
  }
  try {
    // A package store is read-only, and what is in it could not be removed.
    execFileSync('chmod', ['-R', 'u+rwX', scratch], { stdio: 'ignore', env: { PATH: process.env.PATH, [ATTEMPT_ENV]: attempt } })
  } catch {
    // Nothing to do; the removal reports what is left.
  }
  const worktree = join(scratch, 'work')
  // The files first: git does not remove a registration whose checkout is there and damaged.
  let failure: unknown
  try {
    await rm(worktree, { recursive: true, force: true })
  } catch (error) {
    failure = error
    // Moved away, what is left does not keep the registration: git removes that of a checkout that is not there.
    try {
      renameSync(worktree, join(scratch, `left-${randomUUID()}`))
    } catch {
      // Git may still remove it; the first error is the one to report.
    }
  }
  if (repository) await unregister(repository, scratch, attempt, limitMs)
  if (failure) throw failure
  // The directory last: a Host killed before this leaves what a later one starts from.
  await rm(scratch, { recursive: true, force: true })
}

/**
 * End what an earlier Host left of an Attempt of a Work on `repository`. What cannot be removed is reported and does not
 * keep the Attempt.
 */
export async function settleScratch(kind: Kind, attempt: string, repository?: string, limitMs?: number): Promise<boolean> {
  if (!(await settleAttempt(attempt))) return false
  await removeScratch(kind, attempt, repository, limitMs).catch(error => report(scratchOf(kind, attempt), error))
  return true
}
