/**
 * scripts/lint-affected.ts (the `lint` check): eslint on the packages a change affects (scripts/affected.ts) and its changed files outside
 * packages/, everything (`.`) for a lint root or no base.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'

const tool = resolve('scripts/lint-affected.ts')
const dir = mkdtempSync(join(tmpdir(), 'lint-affected-'))
const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' })
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}
const pkg = (name: string, deps: string[]) => write(`packages/${name}/package.json`, JSON.stringify({ name: `@system/${name}`, dependencies: Object.fromEntries(deps.map((d) => [`@system/${d}`, 'workspace:*'])) }))
const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [tool, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, SYSTEM_CHECK_BASE: '', ...env } })
/** The paths the tool lints for a base: b depends on a, c on nothing; b's tests import test/support/helper.ts; scripts/x.test.ts imports scripts/x.ts. */
const listed = (env: Record<string, string> = {}) => {
  const r = run(['--list'], env)
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim().split('\n').filter(Boolean)
}
const change = (files: Record<string, string>) => {
  git('checkout', '--quiet', '-B', 'work', 'base')
  for (const [file, text] of Object.entries(files)) write(file, text)
  git('add', '-A')
  git('commit', '--quiet', '-m', 'work')
}
const base = { SYSTEM_CHECK_BASE: 'base' }

before(() => {
  git('init', '--quiet', '-b', 'main')
  pkg('a', [])
  pkg('b', ['a'])
  pkg('c', [])
  pkg('test', [])
  for (const name of ['a', 'b', 'c']) write(`packages/${name}/src/index.ts`, 'export const x = 1\n')
  write('packages/test/support/helper.ts', 'export const helper = 1\n')
  write('packages/b/tests/x.test.ts', "import { helper } from '../../test/support/helper.ts'\nexport const y = helper\n")
  write('scripts/x.ts', 'export const x = 1\n')
  write('scripts/tests/x.test.ts', "import { x } from '../x.ts'\nexport const y = x\n")
  write('package.json', JSON.stringify({ scripts: {} }))
  // A plain rule, so the run needs no type information: `debugger` fails.
  write('eslint.config.js', "export default [{ files: ['**/*.ts'], rules: { 'no-debugger': 'error' } }]\n")
  write('.gitignore', 'node_modules\n')
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'))
  git('add', '-A')
  git('commit', '--quiet', '-m', 'base')
  git('tag', 'base')
})
after(() => rmSync(dir, { recursive: true, force: true }))

test('a change under a lints a and b, which depends on it; a change under b lints only b', () => {
  change({ 'packages/a/src/index.ts': 'export const x = 2\n' })
  assert.deepEqual(listed(base), ['packages/a', 'packages/b'])
  change({ 'packages/b/src/index.ts': 'export const x = 2\n' })
  assert.deepEqual(listed(base), ['packages/b'])
})

test('a change to eslint.config.js, a lint root, or no base lints everything', () => {
  change({ 'eslint.config.js': "export default [{ files: ['**/*.ts'], rules: { 'no-debugger': 'warn' } }]\n" })
  assert.deepEqual(listed(base), ['.'])
  change({ 'tsconfig.json': '{}' })
  assert.deepEqual(listed(base), ['.'])
  change({ 'packages/c/src/index.ts': 'export const x = 2\n' })
  assert.deepEqual(listed(), ['.'])
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'no-such-ref' }), ['.'])
})

test('a packages/test/support file lints packages/test and the packages whose tests reach it; a scripts file lints itself and what imports it', () => {
  change({ 'packages/test/support/helper.ts': 'export const helper = 2\n' })
  assert.deepEqual(listed(base), ['packages/b', 'packages/test'])
  change({ 'scripts/x.ts': 'export const x = 2\n' })
  assert.deepEqual(listed(base), ['scripts/tests/x.test.ts', 'scripts/x.ts'])
  change({ 'packages/c/README.md': 'x', 'docs/x.md': 'x' })
  assert.deepEqual(listed(base), [])
})

test('eslint runs on the selected paths only', () => {
  change({ 'packages/c/src/index.ts': 'export const x = 2\n', 'packages/a/src/bad.ts': 'debugger\n' })
  // a is selected: its `debugger` fails.
  const failed = run([], base)
  assert.equal(failed.status, 1, failed.stdout + failed.stderr)
  assert.match(failed.stdout, /no-debugger/)
  change({ 'packages/c/src/index.ts': 'export const x = 3\n' })
  write('packages/a/src/bad.ts', 'debugger\n') // not part of the change: c alone is linted
  const passed = run([], base)
  assert.equal(passed.status, 0, passed.stdout + passed.stderr)
  assert.match(passed.stdout, /lint-affected: packages\/c/)
  rmSync(join(dir, 'packages/a/src/bad.ts'))
})
