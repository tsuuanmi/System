/** tools/unit-affected.ts (Item ckt-11, ADR-0021 decision 1): the packages whose files or `@system/*` dependencies changed between the base and HEAD. */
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
/** The packages the tool lists for a base: c depends on b, b on a, d on nothing. */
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

before(() => {
  git('init', '--quiet', '-b', 'main')
  for (const [name, deps] of [['a', []], ['b', ['a']], ['c', ['b']], ['d', []]] as const) {
    pkg(name, [...deps])
    write(`packages/${name}/tests/x.test.ts`, "import { test } from 'node:test'\ntest('x', () => {})\n")
  }
  write('package.json', JSON.stringify({ scripts: { test: "node --test $(ls packages/*/tests/*.test.ts | grep -Ev '/skip\\.test\\.ts$')" } }))
  write('packages/c/tests/skip.test.ts', '')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'base')
  git('tag', 'base')
})
after(() => rmSync(dir, { recursive: true, force: true }))

test('a change under a selects a, b and c; a change under c selects only c', () => {
  change({ 'packages/a/src/x.ts': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['a', 'b', 'c'])
  change({ 'packages/c/src/x.ts': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['c'])
})

test('a change to pnpm-lock.yaml, or an unset base, selects every package', () => {
  change({ 'pnpm-lock.yaml': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['a', 'b', 'c', 'd'])
  change({ 'packages/c/src/x.ts': 'x' })
  assert.deepEqual(listed(), ['a', 'b', 'c', 'd'])
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'no-such-ref' }), ['a', 'b', 'c', 'd'])
})

test('Markdown and the docs waivers select nothing; test-support selects every package', () => {
  change({ 'packages/a/README.md': 'x', '.system/docs-waivers': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), [])
  change({ 'packages/test-support/x.ts': 'x' })
  assert.deepEqual(listed({ SYSTEM_CHECK_BASE: 'base' }), ['a', 'b', 'c', 'd'])
})

test('--base overrides the environment', () => {
  change({ 'packages/d/src/x.ts': 'x' })
  const r = spawnSync(process.execPath, [tool, '--list', '--base', 'base'], { cwd: dir, encoding: 'utf8', env: { ...process.env, SYSTEM_CHECK_BASE: '' } })
  assert.equal(r.stdout.trim(), 'd')
})
