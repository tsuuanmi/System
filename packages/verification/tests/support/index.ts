/** Shared by the tests: a real Cordis tree, and real git repositories in temporary directories. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { git, snapshot, type GitTree } from '@system/git'
import type { Registry } from '@system/work'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { TestContext } from 'node:test'

export interface Tree {
  subprocess: SubprocessRuntime
  dispose(): Promise<void>
}

/** Boots `file` (beside this one) in a home of its own; `work` stands for the Work Controller's registry. */
export async function bootTree(file = 'cordis.yml', work?: Registry): Promise<Tree & { ctx: Awaited<ReturnType<typeof boot>> }> {
  const home = mkdtempSync(join(tmpdir(), 'system-verification-home-'))
  process.env.DSH_HOME = home
  const ctx = await boot('test', resolve(import.meta.dirname, file), [], async (root) => {
    if (work) root.provide('work', work)
  })
  return {
    ctx,
    subprocess: ctx.get('subprocess') as SubprocessRuntime,
    async dispose() {
      await ctx.fiber.dispose()
      rmSync(home, { recursive: true, force: true })
    },
  }
}

/** A repository in a temporary directory, with one commit per entry of `commits` (each a map of path to content). */
export async function makeRepo(t: TestContext, ...commits: Record<string, string>[]) {
  return makeRepoIn(tmpdir(), t, ...commits)
}

/** The same, in the directory `parent`. */
export async function makeRepoIn(parent: string, t: TestContext, ...commits: Record<string, string>[]): Promise<{ repository: string; trees: GitTree[] }> {
  const repository = mkdtempSync(join(parent, 'system-repo-'))
  t.after(() => rmSync(repository, { recursive: true, force: true }))
  await git(repository, ['init', '--quiet', '-b', 'main'])
  const trees: GitTree[] = []
  for (const [i, files] of commits.entries()) {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repository, path)), { recursive: true })
      writeFileSync(join(repository, path), content)
    }
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '--quiet', '-m', `commit ${i}`])
    trees.push(await snapshot(repository))
  }
  return { repository, trees }
}
