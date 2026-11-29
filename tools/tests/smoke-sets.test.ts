/** Item ckt-3 (ADR-0021 decision 2): every packages/app/smoke/*.test.ts runs in exactly one set. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const SMOKE = 'packages/app/smoke/'
const scripts: Record<string, string> = JSON.parse(readFileSync('package.json', 'utf8')).scripts
const checks = readFileSync('.system/checks.yaml', 'utf8')

const filesOf = (text: string) => [...text.matchAll(/packages\/app\/smoke\/([\w-]+\.test\.ts)/g)].map((m) => m[1] as string)
const installGuide = filesOf(checks.slice(checks.indexOf('name: install-guide'), checks.indexOf('name: web')))
  .filter((f, i, a) => a.indexOf(f) === i)

test('the core smoke set is 5 to 10 files covering init, work, verify, MCP and authority', () => {
  const core = filesOf(scripts.smoke ?? '')
  assert.ok(core.length >= 5 && core.length <= 10, `core set has ${core.length} files`)
  for (const f of ['smoke', 'work', 'verify', 'cli-host', 'intent', 'authority', 'mcp-front', 'publish']) {
    assert.ok(core.includes(`${f}.test.ts`), `${f}.test.ts is in the core set`)
  }
})

test('every smoke file is in exactly one of smoke, smoke:full, test:web and the install-guide check', () => {
  const sets: Record<string, string[]> = {
    smoke: filesOf(scripts.smoke ?? ''),
    'smoke:full': filesOf(scripts['smoke:full'] ?? ''),
    'test:web': filesOf(scripts['test:web'] ?? ''),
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
