import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { readWorkflowFile, usedFiles } from '../src/workflow-files.ts'

const root = mkdtempSync(join(tmpdir(), 'system-used-'))
after(() => rmSync(root, { recursive: true, force: true }))
const fresh = () => mkdtempSync(join(root, 'd-'))
const uses = (name: string) => `schema: system.workflow/v1\nid: h\nversion: 1\nsteps:\n  - id: c\n    uses: ${name}\n`

test('readWorkflowFile returns contents and Sub-workflows beside the file', () => {
  const dir = fresh()
  const workflow = uses('sub.yaml')
  writeFileSync(join(dir, 'main.yaml'), workflow)
  writeFileSync(join(dir, 'sub.yaml'), 'x: 1\n')
  assert.deepEqual(readWorkflowFile(join(dir, 'main.yaml')), { workflow, uses: { 'sub.yaml': 'x: 1\n' } })
})

test('readWorkflowFile expands ~ using HOME', () => {
  const dir = fresh()
  const original = process.env.HOME
  const workflow = uses('sub.yaml')
  writeFileSync(join(dir, 'main.yaml'), workflow)
  writeFileSync(join(dir, 'sub.yaml'), 'x: 1\n')
  try {
    process.env.HOME = dir
    assert.deepEqual(readWorkflowFile('~/main.yaml'), { workflow, uses: { 'sub.yaml': 'x: 1\n' } })
  } finally {
    if (original === undefined) delete process.env.HOME
    else process.env.HOME = original
  }
})

test('readWorkflowFile throws ENOENT for a missing path', () => {
  // Resolve the export before assert.throws so a missing implementation is its own assertion.
  assert.throws(() => readWorkflowFile(join(fresh(), 'missing.yaml')), { code: 'ENOENT' })
})

test('a used file not beside the Workflow is left to the Host', () => {
  assert.deepEqual(usedFiles(uses('checks.yaml'), fresh()), {})
})

test('a used file beside the Workflow is sent', () => {
  const dir = fresh()
  writeFileSync(join(dir, 'checks.yaml'), 'x: 1\n')
  assert.deepEqual(usedFiles(uses('checks.yaml'), dir), { 'checks.yaml': 'x: 1\n' })
})

test('a file beside it that uses a missing one is sent, and nothing throws', () => {
  const dir = fresh()
  writeFileSync(join(dir, 'a.yaml'), uses('b.yaml'))
  assert.deepEqual(usedFiles(uses('a.yaml'), dir), { 'a.yaml': uses('b.yaml') })
})

test('an error other than a missing file still throws', () => {
  const dir = fresh()
  mkdirSync(join(dir, 'checks.yaml'))
  assert.throws(() => usedFiles(uses('checks.yaml'), dir), { code: 'EISDIR' })
})

test('a Workflow file is sent with every Workflow file it uses, read from beside it, nested ones too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'system-uses-'))
  try {
    const head = (id: string) => `schema: system.workflow/v1\nid: ${id}\nversion: 1\nsteps:\n`
    writeFileSync(join(dir, 'outer.yaml'), `${head('outer')}  - id: a\n    uses: middle.yaml\n  - id: b\n    uses: middle.yaml\n`)
    writeFileSync(join(dir, 'middle.yaml'), `${head('middle')}  - id: c\n    uses: inner.yaml\n`)
    writeFileSync(join(dir, 'inner.yaml'), `${head('inner')}  - id: d\n    capabilities: [x]\n    outputs: [y]\n`)
    writeFileSync(join(dir, 'self.yaml'), `${head('self')}  - id: a\n    uses: self.yaml\n`)
    assert.deepEqual(Object.keys(readWorkflowFile(join(dir, 'outer.yaml')).uses).sort(), ['inner.yaml', 'middle.yaml'])
    // Recursion is the Host's to refuse; each file is read once.
    assert.deepEqual(Object.keys(readWorkflowFile(join(dir, 'self.yaml')).uses), ['self.yaml'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a bare old Workflow name is refused naming the new one (wf-4); the new name resolves', () => {
  for (const [old, now] of [
    ['hygiene', 'maintain'],
    ['integrate', 'merge'],
    ['plan-items', 'plan'],
    ['code-checks', 'checks'],
  ] as const) {
    assert.throws(() => readWorkflowFile(old), new RegExp(`workflow "${old}" is now "${now}"`))
    assert.match(readWorkflowFile(now).workflow, new RegExp(`^id: ${now}$`, 'm'))
  }
})

test('a file named by `instructions: { file }` is sent with the Workflow', () => {
  const dir = fresh()
  mkdirSync(join(dir, 'prompts'))
  writeFileSync(join(dir, 'prompts', 'i.md'), 'Do it.\n')
  const text =
    'schema: system.workflow/v1\nid: h\nversion: 1\nsteps:\n  - id: w\n    capabilities: [a.b]\n    outputs: [r]\n    instructions: { file: prompts/i.md }\n'
  assert.deepEqual(usedFiles(text, dir), { 'prompts/i.md': 'Do it.\n' })
})
