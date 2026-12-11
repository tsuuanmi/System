import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Capabilities, type WorkerPort } from '../src/registry.ts'
import { WorkflowError, parseWorkflow, resolve, type AvailableCapabilities } from '../src/workflow.ts'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const fixture = (name: string) => readFileSync(join(repo, 'packages', 'workflows', name), 'utf8')
const everything: AvailableCapabilities = {
  workers: new Set(['repo.read', 'repo.write', 'develop.implement', 'web.search', 'tier.standard', 'tier.economy']),
  verifiers: new Set(['code.required-checks', 'research.citation-check', 'plan.items-check']),
  effects: new Set(['git.publish']),
}

function caps(spec: ReturnType<typeof resolve>, id: string): string[] {
  const step = spec.steps.find((candidate) => candidate.id === id)
  assert.ok(step && 'capabilities' in step, `expected ${id} to be a Worker step`)
  return step.capabilities
}

const cases = [
  { file: 'develop.yaml', with: ['implement'], without: [] },
  { file: 'maintain.yaml', with: ['plan', 'implement'], without: ['scout-docs', 'scout-code', 'scout-tree'] },
]

test('develop.implement is on the plan and implement steps of the code Workflows, and on no other step', () => {
  for (const { file, with: yes, without: no } of cases) {
    const spec = resolve(parseWorkflow(fixture(file)), everything, fixture)
    for (const id of yes) assert.ok(caps(spec, id).includes('develop.implement'), `${file}:${id}`)
    for (const id of no) assert.ok(!caps(spec, id).includes('develop.implement'), `${file}:${id}`)
  }
})

test('repo.write stays on the steps that write the checkout', () => {
  for (const [file, ids] of [
    ['develop.yaml', ['implement']],
    ['maintain.yaml', ['plan', 'implement']],
  ] as const) {
    const spec = resolve(parseWorkflow(fixture(file)), everything, fixture)
    for (const id of ids) assert.ok(caps(spec, id).includes('repo.write'), `${file}:${id}`)
  }
})

test('no shipped Workflow outputs a checkout without repo.write', () => {
  const available = {
    ...everything,
    workers: new Set([
      ...everything.workers,
      'brainstorm.idea',
      'brainstorm.synthesis',
      'research.lane',
      'research.synthesis',
      'critique.finding',
      'critique.synthesis',
      'tier.frontier',
    ]),
  }
  for (const file of readdirSync(join(repo, 'packages', 'workflows')).filter((name) => name.endsWith('.yaml') && name !== 'integrate.yaml')) {
    const spec = resolve(parseWorkflow(fixture(file)), available, fixture)
    for (const step of spec.steps) {
      if ('capabilities' in step && step.outputs.includes('checkout')) {
        assert.ok(step.capabilities.includes('repo.write'), `${file}:${step.id}`)
      }
    }
  }
})

test('a Workflow with a develop.implement step is refused when no Worker provides it', () => {
  const available: AvailableCapabilities = {
    workers: new Set(['repo.write', 'web.search', 'tier.standard']),
    verifiers: new Set(['code.required-checks']),
    effects: new Set(['git.publish']),
  }
  assert.throws(
    () => resolve(parseWorkflow(fixture('develop.yaml')), available, fixture),
    (error: unknown) => {
      assert.ok(error instanceof WorkflowError)
      assert.deepEqual(error.problems, ['step implement needs Worker capability develop.implement, which no enabled Worker provides'])
      return true
    },
  )
})

test('research investigate needs web.search, resolves without the role', () => {
  const spec = resolve(parseWorkflow(fixture('research.yaml')), { ...everything, workers: new Set(['web.search', 'tier.standard']) }, fixture)
  const step = spec.steps.find((s) => s.id === 'investigate')!
  assert.deepEqual(caps(spec, 'investigate'), ['web.search', 'tier.standard'])
  assert.deepEqual(Reflect.get(step, 'retry'), { onFail: ['investigate', 'citations'], max: 1 })
})

test('research investigate routes to the web Worker and, with it absent, is refused naming web.search', () => {
  const spec = resolve(parseWorkflow(fixture('research.yaml')), everything, fixture)
  const needs = caps(spec, 'investigate')
  const port = (ref: string, capabilities: string[]): WorkerPort => ({ ref, capabilities, run: async () => ({ status: 'succeeded', outputs: {} }) })
  const web = port('web/chatgpt/1', ['web.search', 'research', 'tier.standard'])
  const claude = port('claude-code/a', ['repo.read', 'repo.write', 'research', 'tier.standard'])
  const both = new Capabilities()
  both.registerWorker(claude)
  both.registerWorker(web)
  assert.equal(both.routeWorker(needs).selected?.ref, web.ref)
  const without = new Capabilities()
  without.registerWorker(claude)
  assert.equal(without.routeWorker(needs).selected, undefined)
  assert.throws(
    () => resolve(parseWorkflow(fixture('research.yaml')), { ...everything, workers: without.available().workers }, fixture),
    (error: Error & { problems?: string[] }) => {
      assert.deepEqual(error.problems, ['step investigate needs Worker capability web.search, which no enabled Worker provides'])
      return true
    },
  )
})

test('no shipped Workflow names a retired capability', () => {
  const retired = /\b(code-write|code\.develop|code\.tests|code\.docs|web-search|research\.web)\b|\[research[,\]]/
  const dirs = ['packages/workflows']
  for (const dir of dirs) {
    for (const name of readdirSync(join(repo, dir)).filter((n) => n.endsWith('.yaml'))) {
      const lines = readFileSync(join(repo, dir, name), 'utf8')
        .split('\n')
        .filter((l) => /^\s*capabilities:/.test(l))
      for (const line of lines) assert.doesNotMatch(line, retired, `${dir}/${name}: ${line}`)
    }
  }
})

test('research investigate instructions state the bracket rule of citations-v5', () => {
  const spec = resolve(parseWorkflow(fixture('research.yaml')), everything, fixture)
  const text = String(Reflect.get(spec.steps.find((s) => s.id === 'investigate')!, 'instructions')).replace(/\s+/g, ' ')
  assert.match(text, /"answered": "full"\|"partial"\|"none"/)
  assert.match(text, /square brackets in the report are only for source ids such as \[s1\]/i)
  assert.match(text, /every \[id\] must be in "?sources"?/)
  assert.match(text, /every source must be cited at least once/)
  assert.match(text, /without square brackets/)
  assert.match(text, /citations-v5/)
})
