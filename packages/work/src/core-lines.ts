/**
 * The active core's lines (ir-9, ADR-0015): the .ts lines of packages/work/src and packages/artifacts/src on `dev`, counted from git.
 * A trend `work report --since` shows at the range's start and end, never a gate.
 */
import { git } from '@system/git'
import { branchRef } from './repository.ts'
import { repoRef } from './refs.ts'
import type { Unknown } from './measures.ts'

export type CoreLines = { start: number | Unknown; end: number | Unknown } | Unknown

const CORE = ['packages/work/src/*.ts', 'packages/artifacts/src/*.ts']

/** The core's lines at the last commit of `dev` before `before` (now when omitted); unknown when there is none. */
async function linesAt(repository: string, dev: string, before?: string): Promise<number | Unknown> {
  try {
    const commit = (await git(repository, ['rev-list', '-1', ...(before === undefined ? [] : [`--before=${before}`]), dev])).trim()
    if (!commit) return 'unknown'
    let out = ''
    try {
      out = await git(repository, ['grep', '-c', '', commit, '--', ...CORE])
    } catch {
      return 0
    } // git grep exits 1 when nothing matches
    return out.split('\n').reduce((sum, line) => sum + (Number(line.slice(line.lastIndexOf(':') + 1)) || 0), 0)
  } catch {
    return 'unknown'
  }
}

/** The first repository that has a `dev` and core files at either end counts (a repository without them is not System's); `unknown` when git is unavailable or none does. */
export async function activeCoreLines(repositories: readonly string[], since: string, until?: string): Promise<CoreLines> {
  for (const repository of repositories) {
    // A trend, never a gate (ADR-0015): a path that is not a readable repository, or a git that fails on it, is `unknown`, not an error of the report.
    let dev: string | undefined
    try {
      const {
        top,
        config: { integrationBranch, remote },
      } = await repoRef(repository)
      dev = await branchRef(top, integrationBranch, remote)
    } catch {
      continue
    }
    if (!dev) continue
    const lines = { start: await linesAt(repository, dev, since), end: await linesAt(repository, dev, until) }
    if (lines.start || lines.end) return lines.start === 'unknown' && lines.end === 'unknown' ? 'unknown' : lines
  }
  return 'unknown'
}
