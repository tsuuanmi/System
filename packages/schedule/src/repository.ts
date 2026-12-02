/** A repository's identity for the schedule: its canonical path, and whether a Work belongs to it. */
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import type { WorkRecord } from '@system/work'
import { factsOf } from '@system/work/contract'

export function canonicalRepo(path: string): string {
  const abs = resolve(path)
  try {
    return realpathSync(abs)
  } catch {
    return abs
  }
}

export function sameRepository(record: WorkRecord, repository: string): boolean {
  const named = factsOf(record).item?.repository
  if (!named) return true
  return named === repository || canonicalRepo(named) === canonicalRepo(repository)
}
