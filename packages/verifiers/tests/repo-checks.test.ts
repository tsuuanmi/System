/**
 * This repository's own `.system/checks.yaml`: valid, and fast by construction.
 * The verifier runs the checks in one worktree with one HOME, so the install
 * and the build belong in one check each, and no later check repeats them.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'yaml'
import { checkSelected, checksFileSchema } from '@system/work/contract'

const { checks } = checksFileSchema.parse(parse(readFileSync(new URL('../../../.system/checks.yaml', import.meta.url), 'utf8')))
const running = (word: string) => checks.filter((check) => new RegExp(`pnpm (${word})\\b`).test(check.run)).map((check) => check.name)

test('the install and the build each run once, in a check of their own name', () => {
  assert.deepEqual(running('install'), ['install'])
  assert.deepEqual(running('build'), ['build'])
})

test('the parts run in order: install, build, then the checks that need them', () => {
  const order = checks.map((check) => check.name)
  assert.ok(order.indexOf('install') < order.indexOf('build'))
  for (const name of ['typecheck', 'unit', 'smoke']) assert.ok(order.indexOf('build') < order.indexOf(name), name)
  assert.ok(!order.some((name) => name.startsWith('unit-')), 'one `unit` check runs the affected packages in one process (ckt-11, ADR-0021)')
})

test('lint runs after install, on TypeScript files and the config', () => {
  const lint = checks.find((check) => check.name === 'lint')
  assert.ok(lint)
  assert.match(lint.run, /node scripts\/lint-affected\.ts\b/)
  assert.ok(checks.map((check) => check.name).indexOf('install') < checks.indexOf(lint))
  assert.ok(lint.paths?.includes('eslint.config.js'))
})

test('format runs after install on pull_request and release, on the code, the scripts and biome.json', () => {
  const format = checks.find((check) => check.name === 'format')
  assert.ok(format)
  assert.equal(format.run, 'corepack pnpm format:check')
  assert.deepEqual(format.on, ['pull_request', 'release'])
  assert.ok(checks.map((check) => check.name).indexOf('install') < checks.indexOf(format))
  for (const path of ['biome.json', 'packages/**', 'scripts/**/*.ts']) assert.ok(format.paths?.includes(path), path)
})

// ct-2, ADR-0014 decision 2: which checks each event runs.
const runsOn = (event: 'pull_request' | 'merge_group' | 'release') => checks.filter((check) => !check.on || check.on.includes(event)).map((check) => check.name)

test('pull_request runs neither upgrade nor install-guide', () => {
  const names = runsOn('pull_request')
  assert.ok(!names.includes('upgrade') && !names.includes('install-guide'))
  for (const name of ['secrets', 'lint', 'smoke', 'web', 'unit']) assert.ok(names.includes(name), name)
})

test('merge_group runs neither smoke, lint, secrets nor web', () => {
  const names = runsOn('merge_group')
  for (const name of ['smoke', 'lint', 'secrets', 'web']) assert.ok(!names.includes(name), name)
  for (const name of ['docs', 'statusmd', 'install', 'build', 'typecheck', 'unit']) assert.ok(names.includes(name), name)
})

test('inst-4: merge_group runs the update-path checks, upgrade and install-guide, so a Batch that breaks the update path fails before a Release', () => {
  const names = runsOn('merge_group')
  for (const name of ['upgrade', 'install-guide']) assert.ok(names.includes(name), name)
})

test('speed-3: upgrade and install-guide select the install, Host and update-path files, not the rest of the code', () => {
  const selects = (name: string, file: string) => checkSelected(checks.find((check) => check.name === name)!, [file], 'merge_group')
  for (const name of ['upgrade', 'install-guide']) {
    for (const file of ['packages/install/src/index.ts', 'packages/host/src/index.ts', 'packages/cli/src/bin.ts'])
      assert.ok(selects(name, file), `${name} ${file}`)
    for (const file of ['packages/mcp/src/index.ts', 'packages/cli/src/program.ts', 'packages/workflows/integrate.yaml', 'packages/effects/src/github.ts'])
      assert.ok(!selects(name, file), `${name} ${file}`)
  }
  assert.ok(selects('install-guide', 'packages/bundle/cordis.patch.yml') && !selects('upgrade', 'packages/bundle/cordis.patch.yml'))
  assert.ok(selects('upgrade', 'packages/work/src/releases.ts') && !selects('upgrade', 'packages/work/src/next-move.ts'))
})

test('release runs every check', () => {
  assert.deepEqual(
    runsOn('release'),
    checks.map((check) => check.name),
  )
})
