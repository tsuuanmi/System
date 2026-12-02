/**
 * tools/unit-affected.ts (Item ckt-11, ADR-0021 decision 1): the packages whose files or `@system/*` dependencies changed between the base and
 * HEAD, and for a change under packages/test-support only the packages whose tests reach the changed file (tools/affected.ts).
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'

const tool = resolve('tools/unit-affected.ts')
const dir = mkdtempSync(join(tmpdir(), 'unit-affected-'))
const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' })
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}
const pkg = (name: string, deps: string[]) => write(`packages/${name}/package.json`, JSON.stringify({ name: `@system/${name}`, dependencies: Object.fromEntries(deps.map((d) => [`@system/${d}`, 'workspace:*'])) }))
/**
 * The packages the tool lists for a base: c depends on b, b on a, d on nothing; bundle on fake-workers. b's tests import test-support/helper.ts,
 * which imports deep.ts; c's tests import fakes.ts, which names `@system/fake-workers` in a profile row; d's tests start runner.mjs by its name.
 */
const listed = (env: Record<string, string> = {}) => {
  const r = spawnSync(process.execPath, [tool, '--list'], { cwd: dir, encoding: 'utf8', env: { ...process.env, SYSTEM_CHECK_BASE: '', ...env } })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim().split('\n').filter(Boolean)
}
const change = (files: Record<string, string>) => {
  git('checkout', '--quiet', '-B', 'work', 'base')
  for (const [file, text] of Object.entries(files)) write(file, text)
  git('add', '-A')
  git('commit', '--quiet', '-m', 'work')
}
const EVERY = ['a', 'b', 'bundle', 'c', 'd', 'fake-workers', 'test-support']

before(() => {
  git('init', '--quiet', '-b', 'main')
  for (const [name, deps] of [['a', []], ['b', ['a']], ['c', ['b']], ['d', []]] as const) {
    pkg(name, [...deps])
    write(`packages/${name}/tests/x.test.ts`, "import { test } from 'node:test'\ntest('x', () => {})\n")
  }
  pkg('fake-workers', [])
  pkg('bundle', ['fake-workers'])
  pkg('test-support', ['a'])
  write('package.json', JSON.stringify({ scripts: { test: "node --import ./packages/test-support/env.mjs --test $(ls packages/*/tests/*.test.ts | grep -Ev '/skip\\.test\\.ts$')" } }))
  write('packages/c/tests/skip.test.ts', '')
  write('packages/test-support/env.mjs', '')
  write('packages/test-support/deep.ts', 'export const deep = 1\n')
  write('packages/test-support/helper.ts', "import { deep } from './deep.ts'\nexport const helper = deep\n")
  write('packages/test-support/fakes.ts', "export const row = { name: '@system/fake-workers' }\n")
  write('packages/test-support/runner.mjs', '')
  write('packages/b/tests/helper.test.ts', "import { test } from 'node:test'\nimport { helper } from '../../test-support/helper.ts'\ntest('h', () => void helper)\n")
  write('packages/c/tests/fakes.test.ts', "import { test } from 'node:test'\nimport { row } from '../../test-support/fakes.ts'\ntest('f', () => void row)\n")
  write('packages/d/tests/runner.test.ts', "import { join } from 'node:path'\nexport const runner = join(import.meta.dirname, '..', '..', 'test-support', 'runner.mjs')\n")
  git('add', '-A')
  git('commit', '--quiet', '-m', 'base')
  git('tag', 'base')
})
after(() => rmSync(dir, { recursive: true, force: true }))

test('a change under a selects a, b and c; a change under c selects only c', () => {
  change({ 'packages/a/src/x.ts': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['a', 'b', 'c', 'test-support'])
  change({ 'packages/c/src/x.ts': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['c'])
})

test('a change to pnpm-lock.yaml or .system, or an unset base, selects every package', () => {
  change({ 'pnpm-lock.yaml': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY)
  change({ '.system/checks.yaml': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY)
  change({ 'packages/c/src/x.ts': 'x' })
  assert.deepEqual(listed(), EVERY)
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'no-such-ref' }), EVERY)
})

test('Markdown selects nothing', () => {
  change({ 'packages/a/README.md': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), [])
})

test('a test-support file selects only the packages whose tests reach it, directly or through another test-support file', () => {
  change({ 'packages/test-support/helper.ts': "import { deep } from './deep.ts'\nexport const helper = deep + 1\n" })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['b', 'test-support'], 'not a, which b depends on, nor c, which depends on b')
  change({ 'packages/test-support/deep.ts': 'export const deep = 2\n' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['b', 'test-support'])
  change({ 'packages/test-support/runner.mjs': '// started by its name\n' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['d', 'test-support'])
})

test('a test-support file the scan cannot place selects every package', () => {
  change({ 'packages/test-support/unused.ts': 'export const x = 1\n' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY, 'nothing reaches it')
  change({ 'packages/test-support/helper.ts': 'export const helper = 2\n', 'packages/d/tests/broken.test.ts': "import { gone } from '../../test-support/gone.ts'\n" })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY, 'an import that does not resolve')
  change({ 'packages/test-support/env.mjs': '// the --import of every run\n' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY, 'named by the test script')
  change({ 'packages/test-support/package.json': '{}' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY)
})

test('fake-workers is a package: it selects its dependents and the packages whose tests reach it through test-support', () => {
  change({ 'packages/fake-workers/src/index.ts': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['bundle', 'c', 'fake-workers'])
})

test('--base overrides the environment', () => {
  change({ 'packages/d/src/x.ts': 'x' })
  const r = spawnSync(process.execPath, [tool, '--list', '--base', 'base'], { cwd: dir, encoding: 'utf8', env: { ...process.env, SYSTEM_CHECK_BASE: '' } })
  assert.equal(r.stdout.trim(), 'd')
})
