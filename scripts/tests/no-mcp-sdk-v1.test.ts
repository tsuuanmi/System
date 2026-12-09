/** ADR-0034 decision 1: the 2025-era MCP SDK v1 (`@modelcontextprotocol/sdk`) is gone and stays gone. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const name = '@modelcontextprotocol/sdk'
const tracked = spawnSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).stdout.split('\0').filter(Boolean)

test('no package.json depends on @modelcontextprotocol/sdk and no file imports it', () => {
  const offenders: string[] = []
  for (const file of tracked) {
    if (file === 'scripts/tests/no-mcp-sdk-v1.test.ts') continue
    if (file.endsWith('package.json')) {
      const json = JSON.parse(readFileSync(file, 'utf8'))
      for (const key of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'])
        if (json[key]?.[name] !== undefined) offenders.push(`${file}: ${key}`)
    } else if (/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(file)) {
      const text = readFileSync(file, 'utf8')
      if (new RegExp(`(from|import|require)\\s*\\(?\\s*['"]${name}`).test(text)) offenders.push(`${file}: import`)
    }
  }
  assert.deepEqual(offenders, [])
})
