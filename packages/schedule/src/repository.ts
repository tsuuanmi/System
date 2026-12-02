/** A repository's identity for the schedule: its canonical path, and whether a Work belongs to it. */
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import type { WorkRecord } from '@system/work'

export function canonicalRepo(path: string): string {
  const abs = resolve(path)
  try { return realpathSync(abs) } catch { return abs }
}

export function sameRepository(record: WorkRecord, repository: string): boolean {
  const first = record.events[0]
  if (first?.type !== 'admitted' || !first.item?.repository) return true
  return first.item.repository === repository || canonicalRepo(first.item.repository) === canonicalRepo(repository)
}
