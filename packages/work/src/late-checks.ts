/**
 * The checks a Work's checks step skips (ct-2, ADR-0014): those of `.system/checks.yaml` on `dev` whose `on:` lacks `pull_request`.
 * `work report` counts a failed release verdict on one of them as a late-caught defect.
 */
import { git } from '@system/git'
import { CHECKS_FILE, parseChecksFile } from './checks-file.ts'
import { DEFAULTS, repositoryConfig } from './repository.ts'

export async function lateChecks(repositories: readonly string[]): Promise<Set<string>> {
  const names = new Set<string>()
  for (const repository of repositories) {
    const { integrationBranch, remote } = await repositoryConfig(repository).catch(() => DEFAULTS)
    for (const ref of [`refs/remotes/${remote}/${integrationBranch}`, `refs/heads/${integrationBranch}`]) {
      try {
        const doc = parseChecksFile(await git(repository, ['show', `${ref}:${CHECKS_FILE}`]))
        if ('problem' in doc) continue
        for (const c of doc.checks) if (c.on && !c.on.includes('pull_request')) names.add(c.name)
        break
      } catch { /* try the next ref */ }
    }
  }
  return names
}
