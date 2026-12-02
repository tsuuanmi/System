/** Item split-9: `.system/checks.yaml` selects the split `@system/install` package paths for `upgrade` and `install-guide`. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { matchesGlob } from 'node:path'
import { test } from 'node:test'

const checks = readFileSync('.system/checks.yaml', 'utf8')

const pathsOf = (name: string): string[] => {
  const start = checks.indexOf(`  - name: ${name}\n`)
  assert.ok(start >= 0, `check ${name} exists`)
  const next = checks.indexOf('\n  - name:', start + 1)
  const block = checks.slice(start, next >= 0 ? next : undefined)
  const match = block.match(/^\s+paths:\s*\[([^\]]+)\]/m)
  assert.ok(match, `check ${name} has inline paths`)
  return match[1]!.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
}

const pathIncluded = (paths: readonly string[], file: string): boolean =>
  paths.reduce(
    (in_, glob) => glob.startsWith('!') ? (matchesGlob(file, glob.slice(1)) ? false : in_) : (matchesGlob(file, glob) ? true : in_),
    false,
  )

const filesIn = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${dir}/${entry.name}`)

test('every non-doc file under packages/install/bin/ and packages/install/src/ is selected by upgrade', () => {
  const upgradePaths = pathsOf('upgrade')
  const files = [...filesIn('packages/install/bin'), ...filesIn('packages/install/src')].filter((f) => !f.endsWith('.md'))
  assert.ok(files.length > 0)
  for (const file of files) {
    assert.ok(pathIncluded(upgradePaths, file), `upgrade paths should select ${file}`)
  }
})

test('every file under packages/install/bin/ is selected by install-guide', () => {
  const installGuidePaths = pathsOf('install-guide')
  const files = filesIn('packages/install/bin')
  assert.ok(files.length > 0)
  for (const file of files) {
    assert.ok(pathIncluded(installGuidePaths, file), `install-guide paths should select ${file}`)
  }
})
