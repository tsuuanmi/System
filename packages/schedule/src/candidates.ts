/** Which Items of STATUS.md a Pass may take: `status.items` read as Ready, claimed or active candidates, and the paths each Item's line names. */
import { git } from '@system/git'
import type { Result } from '@system/host-protocol/client'
import { canonicalRepo } from './repository.ts'

export type StatusItems = Result<'status.items'>

export interface ParsedStatusItem {
  repository: string
  canonical: string
  id: string
  key: string
  itemLine: string
  workId?: string
  kind: 'ready' | 'claimed' | 'active'
  claimedBy?: string
}

/** The files the index tracks (`ls-files`, not HEAD's tree: a staged add or remove counts). A git failure throws. */
export const trackedFiles = (repository: string): Promise<Set<string>> =>
  git(repository, ['ls-files', '-z'], {}, { maxBuffer: 256 * 1024 * 1024 }).then((out) => new Set(out.split('\0').filter(Boolean)))

/** The words of an Item's line that are tracked paths of the repository (pass-8: two Items naming one path do not run at once). */
export function namedPaths(line: string, tracked: Set<string>): Set<string> {
  const named = new Set<string>()
  for (const word of line.split(/\s+/)) {
    const path = word.replace(/^[(\[{'"`]+/, '').replace(/[)\]}'"`,;:.]+$/, '')
    if (tracked.has(path)) named.add(path)
  }
  return named
}

/** The Items of `status.items` a Pass can look at: listed, not done, and Ready, claimed or with an active Work. */
export function parseStatusItems(repository: string, items: StatusItems['items']): ParsedStatusItem[] {
  const canonical = canonicalRepo(repository)
  const found: ParsedStatusItem[] = []
  for (const i of items) {
    if (!i.listed || i.state === 'done') continue
    const base = { repository, canonical, id: i.id, key: `${canonical}\0${i.id}`, itemLine: i.line }
    if (i.state === 'todo') {
      if (!i.blocked) found.push({ ...base, kind: 'ready' })
    } else if (i.workId) found.push({ ...base, kind: 'active', workId: i.workId })
    else if (i.claimedBy) found.push({ ...base, kind: 'claimed', claimedBy: i.claimedBy })
  }
  return found
}
