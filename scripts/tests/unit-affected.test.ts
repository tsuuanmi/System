/**
 * scripts/unit-affected.ts (Item ckt-11, ADR-0021 decision 1): the packages whose files or `@system/*` dependencies changed between the base and
 * HEAD, and for a change under packages/testing/support only the packages whose tests reach the changed file (scripts/affected.ts).
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { makeRepo } from '../../packages/testing/support/repo.ts'

const tool = resolve('scripts/unit-affected.ts')
const made = makeRepo({ branch: 'main' })
const dir = made.dir
const git = made.git
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}
const pkg = (name: string, deps: string[]) =>
  write(
    `packages/${name}/package.json`,
    JSON.stringify({ name: `@system/${name}`, dependencies: Object.fromEntries(deps.map((d) => [`@system/${d}`, 'workspace:*'])) }),
  )
/**
 * The packages the tool lists for a base: c depends on b, b on a, d on nothing; bundle on testing, testing on a. b's tests import testing/support/helper.ts,
 * which imports deep.ts; c's tests import fakes.ts, which names `@system/testing` in a profile row; d's tests start runner.mjs by its name.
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
const EVERY = ['a', 'b', 'bundle', 'c', 'd', 'testing']

before(() => {
  for (const [name, deps] of [
    ['a', []],
    ['b', ['a']],
    ['c', ['b']],
    ['d', []],
  ] as const) {
    pkg(name, [...deps])
    write(`packages/${name}/tests/x.test.ts`, "import { test } from 'node:test'\ntest('x', () => {})\n")
  }
  pkg('bundle', ['testing'])
  pkg('testing', ['a'])
  write('package.json', JSON.stringify({ scripts: {} }))
  write(
    'scripts/test-sets.json',
    JSON.stringify({ smoke: [], web: ['packages/c/tests/skip.test.ts'], 'install-guide': [], upgrade: ['packages/d/tests/rehearsal.test.ts'] }),
  )
  write('packages/c/tests/skip.test.ts', '')
  // The `upgrade` file fails if it runs: the `unit` check must never run the rehearsal (it ran in an attempt's checks, 2026-12-03).
  write(
    'packages/d/tests/rehearsal.test.ts',
    "import { test } from 'node:test'\ntest('rehearsal', () => { throw new Error('the upgrade rehearsal ran in unit') })\n",
  )
  write('packages/testing/support/clean-git-env.mjs', '')
  write('packages/testing/support/env.mjs', '')
  write('packages/testing/support/deep.ts', 'export const deep = 1\n')
  write('packages/testing/support/helper.ts', "import { deep } from './deep.ts'\nexport const helper = deep\n")
  write('packages/testing/support/fakes.ts', "export const row = { name: '@system/testing' }\n")
  write('packages/testing/support/runner.mjs', '')
  write(
    'packages/b/tests/helper.test.ts',
    "import { test } from 'node:test'\nimport { helper } from '../../testing/support/helper.ts'\ntest('h', () => void helper)\n",
  )
  write('packages/c/tests/fakes.test.ts', "import { test } from 'node:test'\nimport { row } from '../../testing/support/fakes.ts'\ntest('f', () => void row)\n")
  write(
    'packages/d/tests/runner.test.ts',
    "import { join } from 'node:path'\nexport const runner = join(import.meta.dirname, '..', '..', 'testing', 'support', 'runner.mjs')\n",
  )
  git('add', '-A')
  git('commit', '--quiet', '-m', 'base')
  git('tag', 'base')
})
after(made.cleanup)

test('a change under a selects a, b and c; a change under c selects only c', () => {
  change({ 'packages/a/src/x.ts': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['a', 'b', 'bundle', 'c', 'testing'])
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

test('a packages/testing/support file selects only the packages whose tests reach it, directly or through another support file', () => {
  change({ 'packages/testing/support/helper.ts': "import { deep } from './deep.ts'\nexport const helper = deep + 1\n" })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['b', 'testing'], 'not a, which b depends on, nor c, which depends on b')
  change({ 'packages/testing/support/deep.ts': 'export const deep = 2\n' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['b', 'testing'])
  change({ 'packages/testing/support/runner.mjs': '// started by its name\n' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['d', 'testing'])
})

test('a packages/testing/support file the scan cannot place selects every package', () => {
  change({ 'packages/testing/support/unused.ts': 'export const x = 1\n' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY, 'nothing reaches it')
  change({
    'packages/testing/support/helper.ts': 'export const helper = 2\n',
    'packages/d/tests/broken.test.ts': "import { gone } from '../../testing/support/gone.ts'\n",
  })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY, 'an import that does not resolve')
  change({ 'packages/testing/support/env.mjs': '// the --import of every run\n' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY, 'named by the test script')
  change({ 'packages/testing/package.json': '{}' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), EVERY)
})

test('test is a package: its source selects its dependents and the packages whose tests reach it through its support folder', () => {
  change({ 'packages/testing/src/index.ts': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['bundle', 'c', 'testing'])
})

test('--base overrides the environment', () => {
  change({ 'packages/d/src/x.ts': 'x' })
  const r = spawnSync(process.execPath, [tool, '--list', '--base', 'base'], { cwd: dir, encoding: 'utf8', env: { ...process.env, SYSTEM_CHECK_BASE: '' } })
  assert.equal(r.stdout.trim(), 'd')
})

test('the tests it runs are the `unit` set: the `upgrade` file of a selected package is not run', () => {
  change({ 'packages/d/src/x.ts': 'x' })
  // Without NODE_TEST_CONTEXT, which would make the tool's own `node --test` skip every file inside this test.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const r = spawnSync(process.execPath, [tool], { cwd: dir, encoding: 'utf8', env: { ...env, SYSTEM_CHECK_BASE: 'base' } })
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`)
  assert.doesNotMatch(r.stdout, /rehearsal/)
})
