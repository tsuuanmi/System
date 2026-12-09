/** `system items migrate`: the Item files of a repository's STATUS.md, written to its checkout. Commits nothing and deletes nothing. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { migrateStatus } from '@system/work/contract'
import type { ItemsIo } from './io.ts'
import { canonicalRepo } from './repository.ts'

/** Writes `.system/items/<id>.yaml` for each Item of `<repo>/STATUS.md`; one line per file, and one per file that is not complete. Returns the exit code. */
export function migrateItems(repo: string, io: ItemsIo): number {
  const top = canonicalRepo(repo)
  const status = join(top, 'STATUS.md')
  if (!existsSync(status)) throw new Error(`${status} does not exist`)
  const files = migrateStatus(readFileSync(status, 'utf8'))
  const dir = join(top, '.system', 'items')
  for (const file of files) if (existsSync(join(top, file.path))) throw new Error(`${file.path} exists already: migrate writes none over an Item file`)
  mkdirSync(dir, { recursive: true })
  for (const file of files) {
    writeFileSync(join(top, file.path), file.text)
    io.out(`${file.path}\n`)
  }
  for (const file of files) if (file.incomplete) io.out(`incomplete: ${file.id} ${file.incomplete}\n`)
  return 0
}
