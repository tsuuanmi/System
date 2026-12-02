import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const packages = new URL('../../', import.meta.url).pathname
const manifest = (name: string): { dependencies?: Record<string, string> } => JSON.parse(readFileSync(join(packages, name, 'package.json'), 'utf8'))

// The layer rule itself is scripts/tests/package-layers.test.ts (ADR-0025); this one pins that bin.ts loads schedule and mcp-server by name.
test('@system/cli depends on the packages it loads, so bin.ts imports them by name', () => {
  const { dependencies } = manifest('cli')
  for (const name of ['@system/schedule', '@system/mcp-server']) assert.ok(Object.hasOwn(dependencies ?? {}, name), name)
  assert.doesNotMatch(readFileSync(join(packages, 'cli', 'src', 'bin.ts'), 'utf8'), /pathToFileURL\(join\(repo, 'packages', '(schedule|mcp-server)'/)
})
