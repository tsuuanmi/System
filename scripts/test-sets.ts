/**
 * The test sets of package.json's scripts, from one data file (scripts/test-sets.json) and the directories' contents, so no script holds a hand-written file list:
 *   unit        every packages/<package>/tests/*.test.ts except those of the `web` set (they need a headed Chrome: `test:web`) and the `upgrade` file (the `upgrade` check);
 *   smoke       the core smoke set (tagged `smoke`);
 *   smoke-full  every packages/testing/smoke/*.test.ts not tagged `smoke`, `web` or `install-guide`;
 *   web         the Website Worker's tests (tagged `web`).
 * The tags are the only list: a new smoke file is in `smoke-full` unless a tag moves it (scripts/tests/smoke-sets.test.ts).
 * Usage (repository root): node scripts/test-sets.ts <unit|smoke|smoke-full|web>   (prints the files, one per line)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'

const DATA = 'scripts/test-sets.json'
export const SMOKE_DIR = 'packages/testing/smoke'
export type Tags = Record<'smoke' | 'web' | 'install-guide' | 'upgrade', string[]>

export const tags = (): Tags => JSON.parse(readFileSync(DATA, 'utf8')) as Tags
export const testFiles = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .sort()
        .filter((f) => f.endsWith('.test.ts'))
        .map((f) => `${dir}/${f}`)
    : []

/** The unit tests of the packages in `dirs` (every package by default), minus the files of the `web` set and the upgrade rehearsal (the `upgrade` check runs that one). scripts/unit-affected.ts selects with it too. */
export function unit(dirs: string[] = existsSync('packages') ? readdirSync('packages').sort() : []): string[] {
  const web = new Set([...tags().web, ...tags().upgrade])
  return dirs.flatMap((dir) => testFiles(`packages/${dir}/tests`)).filter((f) => !web.has(f))
}
/** The smoke files no tag claims. */
export function smokeFull(): string[] {
  const claimed = new Set(Object.values(tags()).flat())
  return testFiles(SMOKE_DIR).filter((f) => !claimed.has(f))
}
export function set(name: string): string[] {
  const t = tags()
  if (name === 'unit') return unit()
  if (name === 'smoke') return t.smoke
  if (name === 'smoke-full') return smokeFull()
  if (name === 'web') return t.web
  throw new Error(`unknown set ${name} (unit, smoke, smoke-full, web)`)
}

if (import.meta.main) {
  try {
    for (const file of set(process.argv[2] ?? '')) console.log(file)
  } catch (error) {
    console.error((error as Error).message)
    process.exit(2)
  }
}
