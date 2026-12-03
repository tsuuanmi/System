/** Item ckt-3 (ADR-0021 decision 2): every packages/testing/smoke/*.test.ts runs in exactly one set. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { set, tags } from '../../../scripts/test-sets.ts'

const SMOKE = 'packages/testing/smoke/'
const scripts: Record<string, string> = JSON.parse(readFileSync('package.json', 'utf8')).scripts
const checks = readFileSync('.system/checks.yaml', 'utf8')

const filesOf = (text: string) => [...text.matchAll(/packages\/testing\/smoke\/([\w-]+\.test\.ts)/g)].map((m) => m[1] as string)
const smokeOf = (names: string[]) => names.filter((f) => f.startsWith(SMOKE)).map((f) => f.slice(SMOKE.length))
const installGuide = filesOf(checks.slice(checks.indexOf('name: install-guide'), checks.indexOf('name: web'))).filter((f, i, a) => a.indexOf(f) === i)

test('the core smoke set is 5 to 10 files covering init, work, verify, MCP and authority', () => {
  const core = smokeOf(set('smoke'))
  assert.ok(core.length >= 5 && core.length <= 10, `core set has ${core.length} files`)
  for (const f of ['smoke', 'work', 'verify', 'cli-host', 'intent', 'authority', 'mcp-front', 'publish']) {
    assert.ok(core.includes(`${f}.test.ts`), `${f}.test.ts is in the core set`)
  }
})

test('every smoke file is in exactly one of smoke, smoke:full, test:web and the install-guide check', () => {
  const sets: Record<string, string[]> = {
    smoke: smokeOf(set('smoke')),
    'smoke:full': smokeOf(set('smoke-full')),
    'test:web': smokeOf(set('web')),
    'install-guide': installGuide,
  }
  const files = readdirSync(SMOKE).filter((f) => f.endsWith('.test.ts'))
  for (const f of files) {
    const where = Object.keys(sets).filter((k) => sets[k]!.includes(f))
    assert.equal(where.length, 1, `${f} is in ${where.length} sets (${where.join(', ')}); it must be in exactly one`)
  }
  for (const [k, list] of Object.entries(sets)) {
    for (const f of list) assert.ok(files.includes(f), `${k} names ${f}, which does not exist`)
  }
})

test('the checks run smoke on pull_request and smoke-full on merge_group and release', () => {
  const block = (name: string) => {
    const at = checks.indexOf(`- name: ${name}\n`)
    assert.ok(at >= 0, `check ${name} exists`)
    return checks.slice(at, checks.indexOf('\n  - name:', at + 1))
  }
  assert.match(block('smoke'), /on: \[pull_request, release\][\s\S]*run: corepack pnpm smoke\n/)
  assert.match(block('smoke-full'), /on: \[merge_group, release\][\s\S]*run: corepack pnpm smoke:full\n/)
})

test('the check script runs smoke, smoke:full, test and test:tools (the GitHub CI runs pnpm check)', () => {
  const steps = [...(scripts.check ?? '').matchAll(/run ([\w:]+)/g)].map((m) => m[1])
  for (const s of ['smoke', 'smoke:full', 'test', 'test:tools']) assert.ok(steps.includes(s), `check runs ${s}`)
})

test('the scripts take their file sets from scripts/test-sets.ts: no hand-written list of test files, no per-test cap, no fixed concurrency', () => {
  for (const [script, name] of [
    ['test', 'unit'],
    ['smoke', 'smoke'],
    ['smoke:full', 'smoke-full'],
    ['test:web', 'web'],
  ] as const) {
    const text = scripts[script] ?? ''
    assert.ok(text.includes(`$(node scripts/test-sets.ts ${name})`), `${script} reads its files from test-sets.ts ${name}`)
    assert.ok(!/\.test\.ts/.test(text), `${script} names no test file`)
    assert.ok(!/--test-(timeout|concurrency)/.test(text), `${script} sets no per-test timeout or concurrency (the check's timeoutSeconds is the backstop)`)
  }
})

test("the tags name only files that exist, the web set is the unit set's whole exclusion, and install-guide is the check's file", () => {
  const t = tags()
  for (const f of Object.values(t).flat()) assert.ok(readdirSync(f.slice(0, f.lastIndexOf('/'))).includes(f.slice(f.lastIndexOf('/') + 1)), `${f} exists`)
  assert.deepEqual(smokeOf(t['install-guide']), installGuide)
  const unit = new Set(set('unit'))
  for (const f of t.web) assert.ok(!unit.has(f), `${f} is not a unit test`)
})
