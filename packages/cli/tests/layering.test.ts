import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const packages = new URL('../../', import.meta.url).pathname
const manifest = (name: string): { dependencies?: Record<string, string> } => JSON.parse(readFileSync(join(packages, name, 'package.json'), 'utf8'))
const sources = (name: string): string[] => readdirSync(join(packages, name, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(join(packages, name, 'src', f), 'utf8'))

// `@system/cli` is the top of the layering: the packages it loads for `system items` and `system mcp` sit below it.
for (const name of ['schedule', 'mcp-server', 'host', 'work', 'workflows']) {
  test(`@system/${name} does not depend on @system/cli`, () => {
    assert.equal(Object.hasOwn(manifest(name).dependencies ?? {}, '@system/cli'), false)
    for (const text of sources(name)) assert.doesNotMatch(text, /@system\/cli|\.\.\/\.\.\/cli\//)
  })
}

test('@system/cli depends on the packages it loads, so bin.ts imports them by name', () => {
  const { dependencies } = manifest('cli')
  for (const name of ['@system/schedule', '@system/mcp-server']) assert.ok(Object.hasOwn(dependencies ?? {}, name), name)
  assert.doesNotMatch(readFileSync(join(packages, 'cli', 'src', 'bin.ts'), 'utf8'), /pathToFileURL\(join\(repo, 'packages', '(schedule|mcp-server)'/)
})
