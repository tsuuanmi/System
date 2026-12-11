/**
 * Releases (Item ms-2): a release is a merge of `dev` into `main`, seen in the repository, not recorded by System:
 * a merge commit on the first parent of `main` whose second parent is on the first-parent history of `dev`
 * (pull requests from other branches merged into `main` are not releases).
 */
import { git } from '@system/git'
import { branchRef } from './repository.ts'
import { repoRef } from './refs.ts'

/**
 * ms-4: who made a release. A release is a caller's, under the delegation of PLAN ("Release delegated", 2026-11-26),
 * when its merge commit carries the git trailer `Released-By: caller` (the marker a caller puts in the pull request
 * body, read by git's own trailer parser), or when it is one of `CALLER_RELEASE_MERGES`: the releases made before the marker existed.
 * The merge commit's author cannot tell them apart (GitHub records the Operator's account for every merge of the pull request).
 */
const CALLER_RELEASE_TRAILER = 'Released-By'

/** The git log format fragment that prints the values of the caller trailer of a commit, separated by `\x1d`. */
const TRAILER_FORMAT = `%(trailers:key=${CALLER_RELEASE_TRAILER},valueonly,separator=%x1d)`

/** The merge commits of the releases made before the marker existed, by pull request. */
export const CALLER_RELEASE_MERGES: readonly string[] = [
  '79b4f8da441ec4d466f2e9a373c5b09a5281125b', // #466
  'b85947c5996f6d5eb6db9de87996b11a7c7fb801', // #469
  '262ec40d60bda34cd0b709b42f17759e0872d856', // #471
  '5e9c6543438bf9036235ce6617715d96403f7851', // #478
  '71c24b97946144296042072a1b628090fb751e4e', // #490
]

/** Whether a release merge commit is a caller's: one of its `Released-By` trailer values is `caller`, or it is a legacy release. */
export function isCallerRelease(trailers: readonly string[], merge: string): boolean {
  return trailers.some((v) => v.trim() === 'caller') || CALLER_RELEASE_MERGES.includes(merge)
}

/** relgate-1: what a caller's release may not touch (PLAN "Release delegated", 2026-11-27): those take effect only at a release. The Workflow files are in `packages/workflows/`, before that `packages/app/workflows/`, and at the root `workflows/` before that. */
const NOT_DELEGATED = /^(packages\/(verifiers|effects)\/src\/|(packages\/(app\/)?)?workflows\/[^/]+\.yaml$)/

const WORKFLOW_FILE = /^(packages\/(app\/)?)?workflows\/[^/]+\.yaml$/

/**
 * The paths of a release's changed files that a caller's release may not touch; none for the Operator's release.
 * `entries` are `git diff --name-status --find-renames=100%` lines (`M\tpath`, `R100\told\tnew`): a rename with no change
 * of content between two Workflow files (relgate-2) is left out.
 */
export function releaseViolationPaths(entries: readonly string[], byCaller: boolean): string[] {
  if (!byCaller) return []
  return entries.flatMap((entry) => {
    const [status, ...paths] = entry.split('\t')
    if (status === 'R100' && paths.length === 2 && paths.every((p) => WORKFLOW_FILE.test(p))) return []
    return paths.filter((p) => NOT_DELEGATED.test(p))
  })
}

/** A caller's release that touched what is not delegated: the merge commit, the paths, the merge time. */
interface ReleaseViolation {
  merge: string
  paths: string[]
  at: string
}

/** Release times split by who made them (`violations`: filled by `releasesBy` from git). */
interface ReleasesBy {
  operator: string[]
  caller: string[]
  violations: ReleaseViolation[]
}

/** The release times in the output of `git log --merges --first-parent --format='%cI%x1f%P%x1f%B%x1e'`, split by `isCallerRelease`. */
export function releasesByMaker(log: string, devFirstParent: ReadonlySet<string>): Omit<ReleasesBy, 'violations'> {
  const releases = releaseMerges(log, devFirstParent)
  return { operator: releases.filter((r) => !r.caller).map((r) => r.at), caller: releases.filter((r) => r.caller).map((r) => r.at) }
}

/** The releases of a log (`%cI%x1f%P%x1f<trailers>%x1f%H%x1e`): time, whether a caller's, first parent and merge commit. */
function releaseMerges(log: string, devFirstParent: ReadonlySet<string>): { at: string; caller: boolean; first: string; second: string; merge: string }[] {
  const out = []
  for (const entry of log.split('\x1e')) {
    const [time, parents, trailers, merge] = entry.trim().split('\x1f')
    const [first, second] = parents?.split(/\s+/) ?? []
    if (time && first && second && devFirstParent.has(second))
      out.push({
        at: new Date(time).toISOString(),
        caller: isCallerRelease((trailers ?? '').split('\x1d'), merge?.trim() ?? ''),
        first,
        second,
        merge: merge?.trim() ?? '',
      })
  }
  return out
}

/**
 * The release times of one repository: merges into `origin/main` when it has one (the released tip), else `main`,
 * of `origin/dev` when it has one, else `dev`; none when it has no main or no dev, or is not a repository.
 */
export async function releasesOf(repository: string): Promise<string[]> {
  const by = await releasesBy(repository)
  return [...by.operator, ...by.caller].sort()
}

/**
 * `releasesOf` split by who made each release (ms-4). A caller's release whose second parent is one of the `approved`
 * commits (7 to 40 hex, a prefix of it: rel-2's `release-approval@1`) is no violation.
 */
export async function releasesBy(repository: string, approved: readonly string[] = []): Promise<ReleasesBy> {
  try {
    const {
      top,
      config: { releaseBranch, integrationBranch, remote },
    } = await repoRef(repository)
    const main = await branchRef(top, releaseBranch, remote)
    const dev = await branchRef(top, integrationBranch, remote)
    if (!main || !dev) return { operator: [], caller: [], violations: [] }
    const devCommits = new Set(
      (await git(repository, ['rev-list', '--first-parent', dev]))
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    )
    const releases = releaseMerges(
      await git(repository, ['log', '--merges', '--first-parent', `--format=%cI%x1f%P%x1f${TRAILER_FORMAT}%x1f%H%x1e`, main]),
      devCommits,
    )
    const violations: ReleaseViolation[] = []
    for (const r of releases.filter((x) => x.caller && !approved.some((a) => a.length >= 7 && x.second.startsWith(a)))) {
      const paths = releaseViolationPaths(
        (await git(repository, ['diff', '--name-status', '--find-renames=100%', r.first, r.merge])).split('\n').filter(Boolean),
        true,
      )
      if (paths.length) violations.push({ merge: r.merge, paths, at: r.at })
    }
    return { operator: releases.filter((r) => !r.caller).map((r) => r.at), caller: releases.filter((r) => r.caller).map((r) => r.at), violations }
  } catch {
    return { operator: [], caller: [], violations: [] }
  }
}
