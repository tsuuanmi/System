import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { memoryWorkTable } from '../../testing/support/memory.ts'
import { WorkController, type SpecStore } from '../src/controller.ts'
import { Slots } from '../src/slots.ts'
import { Capabilities, type WorkerPort } from '../src/registry.ts'
import { parseWorkflow, resolve, WorkflowError, type ResolvedSpec } from '../src/workflow.ts'

const caller = { type: 'human', operatorId: 'other-provider-test' } as const
const digest = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`
const ROLE = 'brainstorm.idea'
type Row = { ref: string; provider?: string }
const rows = (): Row[] => [
  { ref: 'web/chatgpt/1', provider: 'openai' },
  { ref: 'web/chatgpt/2', provider: 'openai' },
  { ref: 'web/gemini/1', provider: 'google' },
]

function registry(run: (ref: string) => ReturnType<WorkerPort['run']> = async () => ({ status: 'succeeded', outputs: {} })) {
  const capabilities = new Capabilities()
  for (const row of rows())
    capabilities.registerWorker({ ref: row.ref, capabilities: [ROLE], ...(row.provider ? { provider: row.provider } : {}), run: () => run(row.ref) })
  return capabilities
}
/** The trailing argument is passed reflectively: the test fails on the choice, not on the old signature. */
const route = (capabilities: Capabilities, free: ((w: WorkerPort) => boolean) | undefined, otherThan: ReadonlySet<string>) =>
  Reflect.apply(capabilities.routeWorker, capabilities, [
    [ROLE],
    undefined,
    free,
    new Map(),
    new Set(),
    new Map(),
    new Set(),
    undefined,
    otherThan,
  ]) as ReturnType<Capabilities['routeWorker']>

const workflow = (other: string) => `
schema: system.workflow/v1
id: two-ideas
version: 1
steps:
  - id: idea-a
    capabilities: [${ROLE}]
    preferOtherProvider: [${other}]
    outputs: [proposal]
  - id: idea-b
    capabilities: [${ROLE}]
    preferOtherProvider: [idea-a]
    outputs: [proposal]
`
const available = { workers: new Set([ROLE]), verifiers: new Set<string>(), effects: new Set<string>() }

test('an Account of another Provider than the named ones is chosen first, and the passed-over Accounts say why', () => {
  const result = route(registry(), undefined, new Set(['openai']))
  assert.equal(result.selected?.ref, 'web/gemini/1')
  assert.equal(result.candidates.find((c) => c.ref === 'web/chatgpt/1')?.reason, 'capable; an Account of another Provider than openai preferred')
})

test('with no Account of another Provider free, one of the same Provider takes the step, and its reason says so', () => {
  const result = route(registry(), (w) => w.ref !== 'web/gemini/1', new Set(['openai']))
  assert.equal(result.selected?.ref, 'web/chatgpt/1')
  assert.match(result.candidates.find((c) => c.selected)!.reason, /; no Account of another Provider than openai could take the step$/)
  assert.doesNotMatch(route(registry(), undefined, new Set(['openai'])).candidates.find((c) => c.selected)!.reason, /another Provider/)
})

test('two steps of a Work that prefer another Provider than each other run on Accounts of two Providers', async () => {
  const stored = new Set<string>()
  const specs = new Map<string, ResolvedSpec>()
  const specStore: SpecStore = {
    unchangedBase: () => undefined,
    kindOf: (id) => (specs.has(id) ? 'workflow-spec' : stored.has(id) ? 'output' : undefined),
    putSpec: async (spec) => {
      const id = digest(JSON.stringify(spec))
      specs.set(id, structuredClone(spec))
      return id
    },
    getSpec: (id) => structuredClone(specs.get(id)),
    exists: (id) => stored.has(id) || specs.has(id),
    putVerdict: async () => {
      throw new Error('no verifier in this test')
    },
    taskOf: () => undefined,
    withNote: async () => {
      throw new Error('no Item in this test')
    },
  }
  let n = 0
  const capabilities = registry(async (ref) => {
    const output = digest(`${ref}:${++n}`)
    stored.add(output)
    return { status: 'succeeded', outputs: { proposal: output } }
  })
  const controller = new WorkController(memoryWorkTable(), specStore, capabilities, undefined, new Slots(capabilities))
  const { id } = await controller.admit({ spec: resolve(parseWorkflow(workflow('idea-b')), available), caller, source: { kind: 'workflow-file' } })
  const done = await controller.run(id)
  assert.equal(done.state.status, 'succeeded')
  const chosen = Object.fromEntries(done.events.flatMap((e) => (e.type === 'dispatched' ? [[e.stepId, e.selected]] : [])))
  assert.deepEqual(chosen, { 'idea-a': 'web/chatgpt/1', 'idea-b': 'web/gemini/1' })
})

test('a step that prefers another Provider than itself or than a step the Workflow has not is refused', () => {
  for (const [other, problem] of [
    ['idea-a', 'step idea-a prefers another Provider than itself'],
    ['idea-c', 'step idea-a prefers another Provider than unknown step idea-c'],
  ] as const)
    assert.throws(
      () => resolve(parseWorkflow(workflow(other)), available),
      (error) => error instanceof WorkflowError && error.problems.includes(problem),
    )
})

test('in a Sub-workflow the named steps are renamed with the step that uses it', () => {
  const outer = `
schema: system.workflow/v1
id: outer
version: 1
steps:
  - id: both
    uses: two-ideas.yaml
`
  const spec = resolve(parseWorkflow(outer), available, () => workflow('idea-b'))
  assert.deepEqual(
    spec.steps.map((s) => [s.id, (s as { preferOtherProvider?: string[] }).preferOtherProvider]),
    [
      ['both.idea-a', ['both.idea-b']],
      ['both.idea-b', ['both.idea-a']],
    ],
  )
})

test('cliweb-1: mixed CLI and web search keeps all Providers eligible, ranks headroom and falls back to web', () => {
  const NEED = ['web.search', 'tier.standard']
  const capabilities = new Capabilities()
  const port = (ref: string, provider: string): WorkerPort => ({ ref, provider, capabilities: NEED, run: async () => ({ status: 'succeeded', outputs: {} }) })
  for (const [ref, provider] of [
    ['claude-code/1', 'anthropic'],
    ['claude-code/2', 'anthropic'],
    ['web/chatgpt/1', 'openai'],
    ['web/gemini/1', 'google'],
  ] as const)
    capabilities.registerWorker(port(ref, provider))
  const pick = (free?: (w: WorkerPort) => boolean, otherThan: ReadonlySet<string> = new Set()) =>
    Reflect.apply(capabilities.routeWorker, capabilities, [
      NEED,
      undefined,
      free,
      new Map(),
      new Set(),
      new Map(),
      new Set(),
      undefined,
      otherThan,
    ]) as ReturnType<Capabilities['routeWorker']>
  // Every Account of every Provider is a candidate beside Claude Code.
  assert.deepEqual(
    pick()
      .candidates.map((c) => c.ref)
      .sort(),
    ['claude-code/1', 'claude-code/2', 'web/chatgpt/1', 'web/gemini/1'],
  )
  // Naming anthropic: any Provider but Anthropic, whichever Runtime it is on.
  assert.match(pick(undefined, new Set(['anthropic'])).selected!.ref, /^web\//)
  // Two Accounts of Anthropic are one Provider: naming it passes both over while another Provider is free.
  const passed = pick(undefined, new Set(['anthropic'])).candidates.filter((c) => c.ref.startsWith('claude-code/'))
  assert.equal(passed.length, 2)
  // The CLI cannot take the step: web does.
  assert.match(pick((w) => !w.ref.startsWith('claude-code/')).selected!.ref, /^web\//)
  // Nothing but anthropic can take it: the same Provider is used, not refused.
  assert.match(pick((w) => w.provider === 'anthropic', new Set(['anthropic'])).selected!.ref, /^claude-code\//)
})
