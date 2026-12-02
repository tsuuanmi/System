/** The scratch directory and the worktree of one verification: made fresh, and removed by `done` (shared by `code.required-checks` and `release.install-check`). */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { addWorktree, removeWorktree } from '@system/git'

export type Checkout = { worktree: string; done(): Promise<void> } | { error: string }

export async function checkout(repository: string, commit: string, scratch: string): Promise<Checkout> {
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch)
  const worktree = join(scratch, 'work')
  try {
    await addWorktree(repository, worktree, commit)
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true })
    return { error: `could not check out ${commit}: ${(error as Error).message}` }
  }
  return {
    worktree,
    async done() {
      await removeWorktree(repository, worktree)
      rmSync(scratch, { recursive: true, force: true })
    },
  }
}
