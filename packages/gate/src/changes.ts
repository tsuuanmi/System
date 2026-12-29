/** What git says two commits differ in, as the merge rule reads it. */
import { isRead, type Change } from './rule.ts'

export type Run = (...args: string[]) => Promise<string>

/** The files that differ, with their counts and without their text. */
export async function changedFiles(run: Run, from: string, to: string): Promise<Change[]> {
  return (await run('diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--numstat', '-z', from, to))
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [added, deleted, ...rest] = entry.split('\t')
      return { path: rest.join('\t'), ...(added === '-' ? {} : { added: Number(added), deleted: Number(deleted) }) }
    })
}

export async function changesOf(run: Run, from: string, to: string): Promise<Change[]> {
  const text = async (commit: string, path: string) =>
    (await run('ls-tree', commit, '--', `:(literal)${path}`)) ? run('cat-file', 'blob', `${commit}:${path}`) : undefined
  const changes: Change[] = []
  // One file at a time: a large change must not start a `git` for each of its files at once.
  for (const change of await changedFiles(run, from, to)) {
    changes.push(isRead(change.path) ? { ...change, before: await text(from, change.path), after: await text(to, change.path) } : change)
  }
  return changes
}
