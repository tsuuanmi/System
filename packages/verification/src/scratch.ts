/**
 * The scratch directory of an Attempt under the system temp directory, with a linked worktree in `work`. It is named by
 * the Attempt and names its repository, so that a later Host finds and removes what a killed one left.
 */
import { removeWorktree } from '@system/git'
import { ATTEMPT_ENV, settleAttempt } from '@system/work/processes'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

/**
 * Remove what an Attempt left: its checkout, with the registration in the repository, and its scratch directory. Without
 * `repository` it is the one the directory names.
 */
export async function removeScratch(kind: Kind, attempt: string, repository?: string): Promise<void> {
  const scratch = scratchOf(kind, attempt)
  if (!existsSync(scratch)) return
  const env = { [ATTEMPT_ENV]: attempt }
  try {
    // A package store is read-only, and what is in it could not be removed.
    execFileSync('chmod', ['-R', 'u+rwX', scratch], { stdio: 'ignore', env: { PATH: process.env.PATH, ...env } })
  } catch {
    // Nothing to do; the removal reports what is left.
  }
  const worktree = join(scratch, 'work')
  // The files first: git does not remove a registration whose checkout is there and damaged.
  rmSync(worktree, { recursive: true, force: true })
  const named = join(scratch, 'repository')
  const from = repository ?? (existsSync(named) ? readFileSync(named, 'utf8') : undefined)
  if (from) await removeWorktree(from, worktree, env)
  // The directory last: it is what a later Host starts from.
  rmSync(scratch, { recursive: true, force: true })
}

/** End what an earlier Host left of an Attempt. What cannot be removed is reported and does not keep the Attempt. */
export async function settleScratch(kind: Kind, attempt: string): Promise<boolean> {
  if (!(await settleAttempt(attempt))) return false
  await removeScratch(kind, attempt).catch(error => process.stderr.write(`verification: removing ${scratchOf(kind, attempt)}: ${error instanceof Error ? error.message : String(error)}\n`))
  return true
}
