/**
 * `system release prepare <commit>` (ADR-0019 decisions 1 and 2): cut `release/<7 hex>` at a commit of `dev`, push it, and
 * write the release report as Markdown from records. It prepares; it never merges and never opens the pull request.
 */
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { git, isAncestor, listRefs, resolve } from '@system/git'
import { branchRef, factsOf, localRef, releaseViolationPaths, remoteRef, repositoryConfig, type z } from '@system/work/contract'
import { operations } from '@system/host-protocol/operations'

type Table = ReturnType<typeof operations>
type Method = keyof Table & string
type Params<M extends Method> = Omit<z.input<NonNullable<Table[M]['params']>>, 'commandId'>
type Result<M extends Method> = Awaited<ReturnType<Table[M]['handler']>>
/** The one call of the Host client that the report reads with (`HostClient` of `@system/host-protocol/client` satisfies it). */
export interface ReleaseHost {
  call<M extends Method>(method: M, params: Params<M>): Promise<Result<M>>
}

/** The commit `current` (`$SYSTEM_CODE`, else `~/.system/current`) runs: the name of the release directory it links to. */
function runningCommit(): string | undefined {
  try {
    return basename(realpathSync(process.env.SYSTEM_CODE ?? join(homedir(), '.system', 'current')))
  } catch {
    return undefined
  }
}

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

export interface PrepareReleaseOptions {
  /** Allow creating the release branch even when another `release/*` branch on the remote is not yet merged into the release branch. */
  allowPending?: boolean
}

/** Create and push the release branch, and return the report. */
export async function prepareRelease(host: ReleaseHost, repository: string, given: string, options: PrepareReleaseOptions = {}): Promise<string> {
  if (!/^[0-9a-fA-F]{7,40}$/.test(given)) throw new Error('give the commit as 7 to 40 hex characters')
  const commit = await resolve(repository, given)
  if (!commit) throw new Error(`${given} is not a commit of ${repository}`)
  const { releaseBranch, integrationBranch, remote } = await repositoryConfig(repository)
  const initialMain = await branchRef(repository, releaseBranch, remote)
  const dev = await branchRef(repository, integrationBranch, remote)
  if (!initialMain || !dev) throw new Error(`the repository needs a ${releaseBranch} and a ${integrationBranch} branch`)
  if (!lines(await git(repository, ['rev-list', '--first-parent', dev])).includes(commit))
    throw new Error(`${commit.slice(0, 12)} is not on ${integrationBranch}'s first-parent history`)
  await git(repository, [
    'fetch',
    '--prune',
    remote,
    `+${localRef(releaseBranch)}:${remoteRef({ remote }, releaseBranch)}`,
    `+refs/heads/release/*:refs/remotes/${remote}/release/*`,
  ])
  const main = (await branchRef(repository, releaseBranch, remote))!
  const branch = `release/${commit.slice(0, 7)}`
  if (!options.allowPending) {
    const remotePrefix = `refs/remotes/${remote}/`
    const own = remoteRef({ remote }, branch)
    const pending: string[] = []
    for (const { ref, oid } of await listRefs(repository, `${remotePrefix}release/`)) {
      if (ref === own) continue
      if (!(await isAncestor(repository, oid, main))) pending.push(ref.slice(remotePrefix.length))
    }
    if (pending.length) {
      throw new Error(`another release is pending (not yet in ${releaseBranch}): ${pending.join(', ')}. Inspect or merge it first, or pass --allow-pending`)
    }
  }
  await git(repository, ['branch', '--force', branch, commit])
  await git(repository, ['push', remote, `${branch}:${localRef(branch)}`])

  const inRange = new Set(lines(await git(repository, ['rev-list', `${main}..${commit}`])))
  const merged: { id: string; item?: string; commit: string; accounts: string[]; cost: string }[] = []
  for (const listed of await host.call('work.list', {})) {
    const record = await host.call('work.show', { workId: listed.id })
    if (!record) continue
    const at = factsOf(record).mergeCommit
    if (!at || !inRange.has(at)) continue
    const { accounts } = factsOf(record)
    const usage = ((await host.call('work.report', { workId: listed.id })) as { usage?: { costUsdEstimate?: number } }).usage
    merged.push({
      id: listed.id,
      ...(listed.item ? { item: listed.item } : {}),
      commit: at,
      accounts,
      cost: usage?.costUsdEstimate === undefined ? 'unknown' : `$${usage.costUsdEstimate.toFixed(2)}`,
    })
  }
  const items = new Set(merged.flatMap((m) => (m.item ? [m.item] : [])))

  const { defects, withdrawals } = await host.call('defect.list', {})
  const gone = new Set<string>([...defects.flatMap((d) => (d.supersedes ? [d.supersedes] : [])), ...withdrawals.map((w) => w.withdraws)])
  const escaped = defects.filter(
    (d) => !gone.has(d.id) && ((d.item !== undefined && items.has(d.item)) || (d.commit !== undefined && merged.some((m) => m.commit.startsWith(d.commit!)))),
  )

  const waivers = lines(await git(repository, ['log', `${main}..${commit}`, '--format=%(trailers:key=Docs-Unchanged,valueonly,unfold)'])).map(
    (l) => `Docs-Unchanged: ${l}`,
  )

  const notDelegated = releaseViolationPaths(lines(await git(repository, ['diff', '--name-status', '--find-renames=100%', `${main}...${commit}`])), true)
  const running = runningCommit()

  const list = (rows: string[]) => (rows.length ? rows : ['None.'])
  return [
    `# Release ${commit.slice(0, 7)}`,
    '',
    `Branch \`${branch}\` at \`${commit}\`: ${inRange.size} commits not in \`${main.replace(/^refs\/(remotes|heads)\//, '')}\`.`,
    '',
    '## Items and Works merged',
    '',
    ...list(merged.map((m) => `- ${m.item ?? '(no Item)'}: ${m.id}, Account ${m.accounts.join(', ') || 'unknown'}, cost ${m.cost}`)),
    '',
    '## Escaped defects recorded for these Items',
    '',
    ...list(escaped.map((d) => `- ${d.item ?? d.commit}: ${d.reason} (${d.id})`)),
    '',
    '## Escaped defects without a Guardrail',
    '',
    ...list(escaped.filter((d) => !d.guardrail).map((d) => `- ${d.item ?? d.commit}: ${d.reason} (${d.id})`)),
    '',
    '## Docs waivers of the range',
    '',
    ...list(waivers.map((l) => `- ${l}`)),
    '',
    '## Paths not delegated',
    '',
    '`packages/verifiers/src`, `packages/effects/src` and `packages/workflows/*.yaml` take effect only at a release: a caller releases a range that touches them only for a commit the Operator approved (`system release approve`).',
    '',
    ...list(notDelegated.map((p) => `- ${p}`)),
    '',
    '## How to revert',
    '',
    running
      ? `\`system update --to ${running}\` (the commit the install runs now).`
      : 'The install runs no release now (`~/.system/current` is not set): there is nothing to revert to.',
    'A revert does not undo a record schema change (`git diff <commit>..<later> -- packages/work/src/record.ts packages/artifacts/src` shows it).',
    '',
  ].join('\n')
}
