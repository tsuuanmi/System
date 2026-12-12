import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { memoryWorkTable } from '../../testing/support/memory.ts'
import { WorkController, type SpecStore, type WorkTable } from '../src/controller.ts'
import { WorkError } from '../src/errors.ts'
import { fold, type WorkRecord } from '../src/record.ts'
import type { Verdict } from '../src/kinds.ts'
import {
  Capabilities,
  type EffectIntent,
  type VerifierPort,
  type VerifyResult,
  type WorkerPort,
  type WorkerRequest,
  type WorkerResult,
} from '../src/registry.ts'
import { Slots } from '../src/slots.ts'
import { WorkflowError, directTask, parseWorkflow, resolve, type ResolvedSpec } from '../src/workflow.ts'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const fixture = (name: string) => readFileSync(join(repo, 'packages', 'workflows', name), 'utf8')
const caller = { type: 'human', operatorId: 'tan' } as const
const id = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`

function memorySpecs(): SpecStore & {
  stored: Set<string>
  verdicts: Map<string, Verdict>
  unchanged: Map<string, string>
  tests: Map<string, { path: string; change: 'modified' | 'deleted' }[]>
} {
  const unchanged = new Map<string, string>()
  const tests = new Map<string, { path: string; change: 'modified' | 'deleted' }[]>()
  const specs = new Map<string, ResolvedSpec>()
  const stored = new Set<string>()
  const verdicts = new Map<string, Verdict>()
  return {
    stored,
    verdicts,
    unchanged,
    tests,
    async changedTests(artifactId) {
      return tests.get(artifactId)
    },
    unchangedBase: (artifactId) => unchanged.get(artifactId),
    kindOf: (artifactId) => (verdicts.has(artifactId) ? 'verdict' : specs.has(artifactId) ? 'workflow-spec' : stored.has(artifactId) ? 'output' : undefined),
    async putVerdict(verdict) {
      const verdictId = id(JSON.stringify(verdict))
      verdicts.set(verdictId, verdict)
      stored.add(verdictId)
      return verdictId
    },
    async putSpec(spec) {
      const specId = id(JSON.stringify(spec))
      specs.set(specId, structuredClone(spec))
      stored.add(specId)
      return specId
    },
    getSpec: (specId) => structuredClone(specs.get(specId)),
    exists: (artifactId) => stored.has(artifactId),
    taskOf: () => undefined,
    withNote: async () => {
      throw new Error('no Item in this test')
    },
  }
}

interface Harness {
  controller: WorkController
  capabilities: Capabilities
  calls: WorkerRequest[]
  verdicts: string[]
  table: ReturnType<typeof memoryWorkTable>
  specs: ReturnType<typeof memorySpecs>
}

function harness(
  options: {
    verdict?: VerifyResult['verdict']
    worker?: Partial<WorkerPort>
    verifier?: Partial<VerifierPort>
    table?: WorkTable
    specs?: ReturnType<typeof memorySpecs>
  } = {},
): Harness {
  // Tests that read `table.rows` pass no table; the snapshot tests read their own `disk`.
  const table = (options.table ?? memoryWorkTable()) as ReturnType<typeof memoryWorkTable>
  const specs = options.specs ?? memorySpecs()
  const capabilities = new Capabilities()
  const calls: WorkerRequest[] = []
  const verdicts: string[] = []
  capabilities.registerWorker({
    ref: 'fake',
    capabilities: ['repo.write', 'develop.implement', 'research', 'web.search', 'tier.standard', 'tier.economy'],
    async run(request) {
      calls.push(request)
      const outputs = Object.fromEntries(
        request.outputs.map((slot) => {
          const out = id(`${request.attemptId}/${slot}`)
          specs.stored.add(out)
          return [slot, out]
        }),
      )
      return { status: 'succeeded', outputs }
    },
    ...options.worker,
  })
  capabilities.registerVerifier({
    ref: 'fake-verifier',
    version: '1',
    capabilities: ['code.required-checks', 'research.citation-check', 'plan.items-check'],
    accepts: ['output'],
    environment: () => 'test',
    async criteria(request) {
      const criteria = id(`criteria/${request.name}`)
      specs.stored.add(criteria)
      return criteria
    },
    async verify(request) {
      verdicts.push(`${request.stepId}:${request.subject}`)
      const evidence = id(`evidence/${request.attemptId}`)
      specs.stored.add(evidence)
      return { verdict: options.verdict ?? 'pass', reason: 'scripted', subject: request.subject, criteria: request.criteria, evidence: [evidence] }
    },
    ...options.verifier,
  })
  capabilities.registerEffect({
    ref: 'fake-publisher',
    version: '1',
    capabilities: ['git.publish'],
    accepts: ['output'],
    validate: () => undefined,
    approval: () => undefined,
    async apply(intent) {
      return { state: 'applied', reason: 'published', detail: { subject: intent.subject } }
    },
    async reconcile() {
      return { state: 'absent', reason: 'nothing published' }
    },
  })
  return { controller: new WorkController(table, specs, capabilities), capabilities, calls, verdicts, table, specs }
}

async function input(h: Harness): Promise<string> {
  const artifactId = id('the task')
  h.specs.stored.add(artifactId)
  return artifactId
}

async function runFixture(h: Harness, name: string) {
  const spec = resolve(parseWorkflow(fixture(name)), h.capabilities.available(), fixture)
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: name } })
  return h.controller.run(admitted.id)
}

test("a verify step's further inputs reach the verifier as exact Artifact IDs (the report beside the sources)", async () => {
  const seen: Record<string, string>[] = []
  const h = harness({
    verifier: {
      async verify(request) {
        seen.push(request.inputs ?? {})
        const evidence = id(`evidence/${request.attemptId}`)
        h.specs.stored.add(evidence)
        return { verdict: 'pass', reason: 'scripted', subject: request.subject, criteria: request.criteria, evidence: [evidence] }
      },
    },
  })
  const done = await runFixture(h, 'research.yaml')
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(seen, [{ report: done.state.steps.investigate!.outputs.report! }])
})

test("a verify step's `event` (ckt-8) reaches the verifier in its request; without it the request names none", async () => {
  const seen: (string | undefined)[] = []
  const run = async (event?: string) => {
    seen.length = 0
    const h = harness({
      verifier: {
        async verify(request) {
          seen.push(request.event)
          const evidence = id(`evidence/${request.attemptId}`)
          h.specs.stored.add(evidence)
          return { verdict: 'pass', reason: 'scripted', subject: request.subject, criteria: request.criteria, evidence: [evidence] }
        },
      },
    })
    const text = fixture('research.yaml').replace(/(\n\s+)criteria: (\S+)/, `$1criteria: $2${event ? `$1event: ${event}` : ''}`)
    const spec = resolve(parseWorkflow(text), h.capabilities.available(), fixture)
    const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: 'research.yaml' } })
    assert.equal((await h.controller.run(admitted.id)).state.status, 'succeeded')
    return [...seen]
  }
  assert.deepEqual(await run('merge_group'), ['merge_group'])
  assert.deepEqual(await run(), [undefined])
})

/** A Worker whose every output is stored; the ones in `same` are a git tree equal to its base commit. */
function treeWorker(h: () => Harness, same: (slot: string) => boolean, message?: string): Partial<WorkerPort> {
  return {
    async run(request) {
      const outputs = Object.fromEntries(
        request.outputs.map((slot) => {
          const out = id(`${request.attemptId}/${slot}`)
          h().specs.stored.add(out)
          if (same(slot)) h().specs.unchanged.set(out, 'abcdef0123456789')
          return [slot, out]
        }),
      )
      return { status: 'succeeded', outputs, ...(message ? { message } : {}) }
    },
  }
}

test('a repo.write step whose change is its base tree fails with "no change", quoting the Worker\'s message', async () => {
  const h: Harness = harness({
    worker: treeWorker(
      () => h,
      () => true,
      `I looked\nand found  nothing to do ${'x'.repeat(400)}`,
    ),
  })
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.status, 'failed')
  assert.equal(done.state.steps.implement!.state, 'failed')
  const reason = done.events.findLast((e) => e.type === 'observed')
  assert.ok(
    reason?.type === 'observed' &&
      reason.reason?.startsWith('no change: the working tree is the same as the base commit abcdef0. The Worker said: I looked and found nothing to do x'),
  )
  assert.ok(reason.reason!.length < 400)
  assert.equal(reason.noChange, true, 'the controller marks its own no-change failure')
  assert.equal(h.verdicts.length, 0)
})

test('a step declared mayBeEmpty passes an unchanged tree on instead of failing', async () => {
  const h: Harness = harness({
    worker: treeWorker(
      () => h,
      () => true,
    ),
  })
  const text = fixture('develop.yaml').replace('    outputs: [change]\n', '    outputs: [change]\n    mayBeEmpty: true\n')
  assert.notEqual(text, fixture('develop.yaml'))
  const spec = resolve(parseWorkflow(text), h.capabilities.available(), fixture)
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: 'develop.yaml' } })
  const done = await h.controller.run(admitted.id)
  assert.equal(done.state.steps.implement!.state, 'succeeded')
})

test('a changed tree still passes, and a read-only scout with an unchanged checkout still succeeds', async () => {
  const changed: Harness = harness({
    worker: treeWorker(
      () => changed,
      () => false,
    ),
  })
  assert.equal((await runFixture(changed, 'develop.yaml')).state.status, 'succeeded')
  const scouts: Harness = harness({
    worker: treeWorker(
      () => scouts,
      (slot) => slot === 'checkout',
    ),
  })
  const spec = resolve(parseWorkflow(fixture('maintain.yaml')), scouts.capabilities.available(), fixture)
  const scouting = spec.steps.filter((s) => 'outputs' in s && s.outputs[0] === 'checkout')
  assert.ok(scouting.length >= 4)
  const admitted = await scouts.controller.admit({ spec, input: await input(scouts), caller, source: { kind: 'workflow-file', path: 'maintain.yaml' } })
  const done = await scouts.controller.run(admitted.id)
  for (const s of scouting) assert.equal(done.state.steps[s.id]!.state, 'succeeded', s.id)
})

test('plan.yaml run by a read-only Worker produces an items output', async () => {
  const h: Harness = harness({ worker: { capabilities: ['repo.read', 'tier.standard'] } })
  const done = await runFixture(h, 'plan.yaml')
  assert.equal(done.state.status, 'succeeded')
  assert.ok(done.state.steps.propose!.outputs.items)
  assert.deepEqual(
    h.calls.map((c) => c.outputs),
    [['items']],
  )
})

const GATED = `schema: system.workflow/v1
id: gated
version: 1
steps:
  - id: tests
    capabilities: [repo.write]
    inputs: { task: $work.input }
    outputs: [change]
  - id: red
    dependsOn: [tests]
    verify: { capability: code.required-checks, subject: $steps.tests.change, criteria: repo-checks-v1 }
  - id: implement
    dependsOn: [red]
    capabilities: [repo.write]
    inputs: { task: $work.input }
    outputs: [change]
  - id: checks
    dependsOn: [implement]
    verify: { capability: code.required-checks, subject: $steps.implement.change, criteria: repo-checks-v1 }
  - id: accept
    dependsOn: [checks]
    accept: { requires: [checks] }
`

async function runGated(verdicts: VerifyResult['verdict'][]) {
  const specs = memorySpecs()
  const h = harness({ specs, verifier: scripted(specs, verdicts) })
  const spec = resolve(parseWorkflow(GATED), h.capabilities.available())
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: 'gated.yaml' } })
  return { h, done: await h.controller.run(admitted.id) }
}

test('a step never starts after a failed or errored verdict it follows: the Work fails there, naming the verdict', async () => {
  for (const verdict of ['fail', 'error'] as const) {
    const { h, done } = await runGated([verdict, 'pass'])
    assert.equal(done.state.status, 'failed', verdict)
    assert.match(done.state.reason!, new RegExp(`red=${verdict}`))
    assert.equal(h.calls.length, 1, `implement never ran after a ${verdict} verdict`)
    assert.equal(h.controller.replay(done.id).matches, true)
  }
  // Inconclusive is decided at the end of the run.
  const { h, done } = await runGated(['inconclusive', 'pass'])
  assert.equal(h.calls.length, 2)
  assert.equal(done.state.status, 'succeeded')
})

test('accept with operator approval holds the Work after verification passes', async () => {
  const h = harness()
  const spec = resolve(parseWorkflow(`${fixture('develop.yaml')}      approval: operator\n`), h.capabilities.available(), fixture)
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file' } })
  const done = await h.controller.run(admitted.id)
  assert.equal(done.state.status, 'held')
  assert.match(done.state.reason!, /awaiting operator approval/)
  assert.equal(
    done.events.findLast((e) => e.type === 'terminal')?.type === 'terminal' && (done.events.findLast((e) => e.type === 'terminal') as { hold?: string }).hold,
    'approval',
  )
})

test("a Worker's claim of success without stored outputs fails the step", async () => {
  const h = harness({ worker: { run: async () => ({ status: 'succeeded', outputs: { change: id('never stored') } }) } })
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.status, 'failed')
  const observed = done.events.find((e) => e.type === 'observed')
  assert.match(observed && 'reason' in observed ? observed.reason! : '', /without stored outputs change/)
})

test('a Worker that throws or reports failure fails the Work with the reason', async () => {
  const threw = await runFixture(
    harness({
      worker: {
        run: async () => {
          throw new Error('boom')
        },
      },
    }),
    'research.yaml',
  )
  assert.equal(threw.state.status, 'failed')
  const reported = await runFixture(harness({ worker: { run: async () => ({ status: 'failed', outputs: {}, reason: 'tests red' }) } }), 'research.yaml')
  assert.equal(reported.state.status, 'failed')
  assert.match(reported.state.reason!, /step investigate failed/)
})

test('a Worker that disappears after admission fails the Work with a missing-capability reason', async () => {
  const h = harness()
  const spec = resolve(parseWorkflow(fixture('research.yaml')), h.capabilities.available(), fixture)
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file' } })
  const bare = new WorkController(h.table, h.specs, new Capabilities())
  const done = await bare.run(admitted.id)
  assert.equal(done.state.status, 'failed')
  assert.match(done.state.reason!, /no enabled Worker provides web.search, tier.standard/)
})

test('usage a Worker does not report is recorded as unavailable with a reason, never zero', async () => {
  const done = await runFixture(harness(), 'research.yaml')
  const observed = done.events.find((e) => e.type === 'observed')
  assert.deepEqual(observed && 'usage' in observed && observed.usage, {
    state: 'unknown',
    outcome: 'unavailable',
    reason: 'the Worker reported no usage',
    origin: 'none',
  })
})

test('the attempt summary a Worker computed is recorded with the observed event, and absent when it gave none', async () => {
  const summary = {
    runtime: 'claude-code' as const,
    toolCalls: { Bash: 2 },
    filesRead: [],
    filesEdited: [],
    longest: [{ tool: 'Bash', seconds: 30, command: 'pnpm test' }],
    toolSeconds: 30,
    toolShare: 0.3,
    durationMs: 100_000,
    numTurns: 4,
  }
  const h = harness({
    worker: {
      async run(request) {
        return {
          status: 'succeeded',
          outputs: Object.fromEntries(
            request.outputs.map((slot) => {
              const out = id(`${request.attemptId}/${slot}`)
              h.specs.stored.add(out)
              return [slot, out]
            }),
          ),
          summary,
        }
      },
    },
  })
  const done = await runFixture(h, 'research.yaml')
  const observed = done.events.find((e) => e.type === 'observed')
  assert.deepEqual(observed?.type === 'observed' && observed.summary, summary)
  const bare = await runFixture(harness(), 'research.yaml')
  assert.equal(
    bare.events.find((e) => e.type === 'observed' && e.summary),
    undefined,
  )
})

test('routing records every candidate and why it was or was not chosen', async () => {
  const h = harness()
  h.capabilities.registerWorker({ ref: 'coder-only', capabilities: ['repo.write'], run: async () => ({ status: 'failed', outputs: {} }) })
  const done = await runFixture(h, 'research.yaml')
  const dispatched = done.events.find((e) => e.type === 'dispatched')
  assert.deepEqual(dispatched && 'candidates' in dispatched && dispatched.candidates, [
    { ref: 'fake', selected: true, reason: 'no quota reader' },
    { ref: 'coder-only', selected: false, reason: 'lacks web.search, tier.standard' },
  ])
})

test('cancel with no live host records the outcome directly, with the caller', async () => {
  const h = harness()
  const spec = resolve(parseWorkflow(fixture('research.yaml')), h.capabilities.available(), fixture)
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file' } })
  const done = await h.controller.cancel(admitted.id, { reason: 'not needed', caller: { type: 'agent', operatorId: 'tan' } })
  assert.notEqual(done, 'requested')
  if (done === 'requested') return
  assert.equal(done.state.status, 'cancelled')
  assert.match(done.state.reason!, /cancelled by agent tan: not needed/)
  assert.equal(h.calls.length, 0)
  await assert.rejects(() => h.controller.cancel(admitted.id, { reason: 'again', caller }), /already cancelled/)
})

test('retry is refused for running or succeeded Work and for an unknown Worker', async () => {
  const h = harness()
  const done = await runFixture(h, 'research.yaml')
  await assert.rejects(() => h.controller.retry(done.id, { caller, reason: 'x' }), /only failed, cancelled or held Work is retried/)
  const failed = await runFixture(harness({ worker: { run: async () => ({ status: 'failed', outputs: {}, reason: 'red' }) } }), 'research.yaml')
  const fresh = harness({ table: memoryWorkTable(new Map([[failed.id, failed]])) })
  await assert.rejects(() => fresh.controller.retry(failed.id, { worker: 'nobody', caller, reason: 'x' }), /no enabled Worker nobody/)
})

test('a Work submitted for one Worker runs its Worker steps only there, and is refused for one that cannot', async () => {
  const h = harness()
  const ran: string[] = []
  const register = (ref: string, capabilities: string[]) =>
    h.capabilities.registerWorker({
      ref,
      capabilities,
      async run(request) {
        ran.push(ref)
        const out = id(`${ref}/${request.attemptId}`)
        h.specs.stored.add(out)
        return { status: 'succeeded', outputs: Object.fromEntries(request.outputs.map((slot) => [slot, out])) }
      },
    })
  register('first', ['research', 'web.search', 'tier.standard'])
  register('plain', ['repo.write'])
  const spec = resolve(parseWorkflow(fixture('research.yaml')), h.capabilities.available(), fixture)
  const base = { spec, input: await input(h), caller, source: { kind: 'workflow-file' as const } }
  await assert.rejects(() => h.controller.admit({ ...base, worker: 'nobody' }), /no enabled Worker nobody/)
  await assert.rejects(() => h.controller.admit({ ...base, worker: 'plain' }), /plain does not provide web.search, tier.standard for step investigate/)
  const admitted = await h.controller.admit({ ...base, worker: 'first' })
  assert.equal(admitted.events[0]!.type === 'admitted' && admitted.events[0]!.worker, 'first')
  const done = await h.controller.run(admitted.id)
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(ran, ['first'], 'the Worker "fake", registered first, did not take the step')
  assert.equal(h.controller.replay(admitted.id).matches, true)
  // Without the pin the first registered Worker that fits takes the step.
  const free = await h.controller.run((await h.controller.admit(base)).id)
  assert.equal(free.events.find((e) => e.type === 'dispatched')?.type === 'dispatched' && free.events.find((e) => e.type === 'dispatched')!.selected, 'fake')
})

test('an unpinned Work is refused at admit when no registered Account provides all capabilities of a Worker step, even with force', async () => {
  const table = memoryWorkTable()
  const specs = memorySpecs()
  const capabilities = new Capabilities()
  const noop = async (): Promise<WorkerResult> => ({ status: 'succeeded', outputs: {} })
  capabilities.registerWorker({ ref: 'partial-a', capabilities: ['research', 'web.search'], run: noop })
  capabilities.registerWorker({ ref: 'partial-b', capabilities: ['tier.standard'], run: noop })
  capabilities.registerVerifier({
    ref: 'fake-verifier',
    version: '1',
    capabilities: ['research.citation-check'],
    accepts: ['output'],
    environment: () => 'test',
    async criteria(request) {
      const c = id(`criteria/${request.name}`)
      specs.stored.add(c)
      return c
    },
    async verify(request) {
      return { verdict: 'pass', reason: 'ok', subject: request.subject, criteria: request.criteria, evidence: [] }
    },
  })
  const controller = new WorkController(table, specs, capabilities)
  const spec = resolve(parseWorkflow(fixture('research.yaml')), capabilities.available(), fixture)
  const taskId = id('task-unpinned-refusal')
  specs.stored.add(taskId)
  await assert.rejects(
    () => controller.admit({ spec, input: taskId, force: true, caller, source: { kind: 'workflow-file' } }),
    /no registered Account provides web\.search, tier\.standard for step investigate \(closest: partial-a lacks tier\.standard\)/,
  )
  const unknownSpec = directTask(['no.such.capability'], false, { workers: new Set(['no.such.capability']), verifiers: new Set(), effects: new Set() })
  await assert.rejects(
    () => controller.admit({ spec: unknownSpec, caller, source: { kind: 'direct-task' } }),
    /no registered Account provides no\.such\.capability for step task \(closest: partial-a lacks no\.such\.capability\)/,
  )
  assert.equal(controller.list().length, 0)
})

test('an unpinned Work whose only capable Account is over its Ceiling is admitted', async () => {
  const table = memoryWorkTable()
  const specs = memorySpecs()
  const capabilities = new Capabilities()
  capabilities.registerWorker({
    ref: 'capped',
    capabilities: ['research'],
    quotaCeilingPercent: 80,
    quota: async () => ({ observedAt: '2026-11-10T00:00:00Z', windows: { five_hour: { percentUsed: 95 } } }),
    run: async () => ({ status: 'succeeded', outputs: {} }),
  })
  const controller = new WorkController(table, specs, capabilities)
  const spec = directTask(['research'], false, capabilities.available())
  const admitted = await controller.admit({ spec, caller, source: { kind: 'direct-task' } })
  assert.equal(admitted.events[0]!.type, 'admitted')
})

test('a cancel during an attempt keeps its partial output, and retry hands it on as previous', async () => {
  const reasons: (string | undefined)[] = []
  const h = harness({
    worker: {
      async run(request) {
        reasons.push(request.reopenReason)
        if (request.inputs.previous) {
          const out = id(`${request.attemptId}/done`)
          h.specs.stored.add(out)
          return { status: 'succeeded', outputs: Object.fromEntries(request.outputs.map((s) => [s, out])) }
        }
        await new Promise((resolve) => request.signal.addEventListener('abort', resolve, { once: true }))
        const partial = id('partial')
        h.specs.stored.add(partial)
        return { status: 'cancelled', outputs: {}, partial: { report: partial } }
      },
    },
  })
  const spec = resolve(parseWorkflow(fixture('research.yaml')), h.capabilities.available(), fixture)
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file' } })
  const running = h.controller.run(admitted.id)
  while (h.table.rows.get(admitted.id)!.events.length < 2) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(await h.controller.cancel(admitted.id, { reason: 'stop', caller }), 'requested')
  const cancelled = await running
  assert.equal(cancelled.state.status, 'cancelled')
  assert.deepEqual(cancelled.state.steps.investigate!.partial, { report: id('partial') })
  const done = await h.controller.retry(admitted.id, { caller, reason: 'again' })
  assert.equal(done.state.status, 'succeeded')
  const second = done.events.filter((e) => e.type === 'dispatched')[1]
  assert.equal(second?.type === 'dispatched' && second.inputs.previous, id('partial'))
  assert.deepEqual(reasons, [undefined, 'again'], "the reason of a caller's retry reaches the Worker request (sysfix-8)")
  assert.equal(h.controller.replay(admitted.id).matches, true)
})

test('a succeeded attempt keeps the Artifacts it reports beside its outputs, and replay matches', async () => {
  const h = harness({
    worker: {
      async run(request) {
        const out = id(`${request.attemptId}/done`)
        const extra = id(`${request.attemptId}/evidence`)
        h.specs.stored.add(out)
        h.specs.stored.add(extra)
        return { status: 'succeeded', outputs: Object.fromEntries(request.outputs.map((s) => [s, out])), partial: { evidence: extra } }
      },
    },
  })
  const spec = resolve(parseWorkflow(fixture('research.yaml')), h.capabilities.available(), fixture)
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file' } })
  const done = await h.controller.run(admitted.id)
  assert.equal(done.state.status, 'succeeded')
  const step = done.state.steps.investigate!
  assert.equal(step.state, 'succeeded')
  assert.deepEqual(Object.keys(step.partial ?? {}), ['evidence'])
  const observed = done.events.find((e) => e.type === 'observed')
  assert.ok(observed?.type === 'observed' && observed.partial?.evidence, 'the observation records it')
  assert.equal(h.controller.replay(admitted.id).matches, true)
})

test('a tier is a capability: a step asking for a tier no Worker offers is refused at preflight', () => {
  const capabilities = new Capabilities()
  capabilities.registerWorker({
    ref: 'claude',
    capabilities: ['repo.write', 'tier.standard', 'tier.frontier'],
    run: async () => ({ status: 'failed', outputs: {} }),
  })
  const workflow = (tier: string) =>
    `schema: system.workflow/v1\nid: t\nversion: 1\nsteps:\n  - id: a\n    capabilities: [repo.write, ${tier}]\n    outputs: [x]\n`
  assert.doesNotThrow(() => resolve(parseWorkflow(workflow('tier.frontier')), capabilities.available(), fixture))
  assert.throws(
    () => resolve(parseWorkflow(workflow('tier.economy')), capabilities.available(), fixture),
    /needs Worker capability tier.economy, which no enabled Worker provides/,
  )
  assert.equal(capabilities.routeWorker(['repo.write', 'tier.frontier']).selected?.ref, 'claude')
})

async function verdictOf(h: Harness, verifier: Partial<VerifierPort>) {
  const custom = harness({ ...{ table: h.table, specs: h.specs }, verifier })
  const done = await runFixture(custom, 'develop.yaml')
  const verified = done.events.find((e) => e.type === 'verified')
  return { done, verified: verified?.type === 'verified' ? verified : undefined, specs: custom.specs }
}

test('a verdict about another subject, other criteria, or without stored evidence is an error, never a pass', async () => {
  const cases: [string, Partial<VerifierPort>, RegExp][] = [
    [
      'wrong subject',
      {
        async verify(r) {
          return { verdict: 'pass', reason: 'ok', subject: id('another tree'), criteria: r.criteria, evidence: [r.subject] }
        },
      },
      /it judged .* not the subject/,
    ],
    [
      'other criteria',
      {
        async verify(r) {
          return { verdict: 'pass', reason: 'ok', subject: r.subject, criteria: id('laxer criteria'), evidence: [r.subject] }
        },
      },
      /not the pinned/,
    ],
    [
      'no evidence',
      {
        async verify(r) {
          return { verdict: 'pass', reason: 'ok', subject: r.subject, criteria: r.criteria, evidence: [] }
        },
      },
      /a pass needs evidence/,
    ],
    [
      'unstored evidence',
      {
        async verify(r) {
          return { verdict: 'pass', reason: 'ok', subject: r.subject, criteria: r.criteria, evidence: [id('nowhere')] }
        },
      },
      /is not stored/,
    ],
    ['subject kind not accepted', { accepts: ['git-tree'] }, /judges git-tree, not output/],
  ]
  for (const [name, verifier, reason] of cases) {
    const { done, verified } = await verdictOf(harness(), verifier)
    assert.equal(verified?.verdict, 'error', name)
    assert.match(verified!.reason, reason, name)
    assert.equal(done.state.status, 'failed', name)
  }
})

test('a step whose subject changed after its pass is stale: never published, never accepted', async () => {
  const specs = memorySpecs()
  let published = 0
  const h: Harness = harness({
    specs,
    verifier: {
      async verify(r) {
        const evidence = id(`evidence/${r.attemptId}`)
        specs.stored.add(evidence)
        // The verifier passes the subject it was given; then the implement step's recorded change becomes another one.
        const row = h.table.rows.get([...h.table.rows.keys()][0]!)!
        const observed = row.events.find((e) => e.type === 'observed' && e.stepId === 'implement')
        if (observed?.type === 'observed') observed.outputs = { ...observed.outputs, change: id('a later change') }
        return { verdict: 'pass', reason: 'scripted', subject: r.subject, criteria: r.criteria, evidence: [evidence] }
      },
    },
  })
  h.capabilities.routeEffect('git.publish').selected!.apply = async () => {
    published++
    return { state: 'applied', reason: 'published', detail: {} }
  }
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(published, 0, 'nothing stale is published')
  assert.notEqual(done.state.status, 'succeeded')
  assert.equal(
    done.events.some((e) => e.type === 'terminal' && e.outcome === 'succeeded'),
    false,
  )
  assert.ok(
    done.events.some((e) => e.type === 'verified' && e.verdict === 'pass'),
    'the verdict itself was a pass',
  )
  assert.match(JSON.stringify(done.events.filter((e) => e.type === 'terminal' || e.type === 'effect-observed')), /stale/)
})

test('a verifier that throws gives an error verdict, never a pass, and the Work fails', async () => {
  const { done, verified } = await verdictOf(harness(), {
    async verify() {
      throw new Error('the checker crashed')
    },
  })
  assert.equal(verified?.verdict, 'error')
  assert.match(verified!.reason, /the verifier threw: the checker crashed/)
  assert.equal(done.state.status, 'failed')
  assert.equal(
    done.events.some((e) => e.type === 'verified' && e.verdict === 'pass'),
    false,
  )
})

test('the controller stores the verdict Artifact bound to the exact subject and pinned criteria', async () => {
  const h = harness()
  const done = await runFixture(h, 'develop.yaml')
  const verified = done.events.find((e) => e.type === 'verified')
  assert.ok(verified?.type === 'verified' && verified.verdictId)
  const stored = h.specs.verdicts.get(verified.verdictId!)!
  assert.deepEqual(
    [stored.subject, stored.criteria, stored.verdict, stored.verifier],
    [done.state.steps.implement!.outputs.change, done.state.criteria['integrate.checks'], 'pass', { ref: 'fake-verifier', version: '1' }],
  )
  assert.equal(stored.evidence.length, 1)
})

test('criteria a verifier cannot pin refuse admission, and no Work is created', async () => {
  const h = harness({
    verifier: {
      async criteria() {
        throw new Error('no .system/checks.yaml at the base commit')
      },
    },
  })
  const spec = resolve(parseWorkflow(fixture('develop.yaml')), h.capabilities.available(), fixture)
  const task = await input(h)
  await assert.rejects(
    () => h.controller.admit({ spec, input: task, caller, source: { kind: 'workflow-file' } }),
    /cannot pin criteria satisfied-tests-v1: no .system\/checks.yaml/,
  )
  assert.equal(h.table.rows.size, 0)
})

test('retry --step after failed checks reruns the Worker and re-verifies the new subject; the old verdict never counts', async () => {
  let verdict: VerifyResult['verdict'] = 'fail'
  const specs = memorySpecs()
  const h = harness({
    specs,
    verifier: {
      async verify(r) {
        const evidence = id(`evidence/${r.attemptId}`)
        specs.stored.add(evidence)
        return { verdict, reason: verdict, subject: r.subject, criteria: r.criteria, evidence: [evidence] }
      },
    },
  })
  const failed = await runFixture(h, 'develop.yaml')
  assert.equal(failed.state.status, 'failed')
  // The Workflow's one automatic further attempt failed too: the operator's retry is a third.
  assert.equal(failed.events.filter((e) => e.type === 'reopened' && e.automatic).length, 1)
  const secondChange = failed.state.steps.implement!.outputs.change
  await assert.rejects(() => h.controller.retry(failed.id, { caller, reason: 'x' }), /name one with --step/)
  verdict = 'pass'
  const done = await h.controller.retry(failed.id, { step: 'implement', caller, reason: 'fix the failing checks' })
  assert.equal(done.state.status, 'succeeded')
  const reopened = done.events.findLast((e) => e.type === 'reopened')
  assert.deepEqual(reopened?.type === 'reopened' && reopened.reset, ['implement', 'satisfied-check', 'integrate.checks', 'integrate.publish', 'accept'])
  assert.deepEqual(reopened?.type === 'reopened' && reopened.caller, caller)
  const verifiedSubjects = done.events.filter((e) => e.type === 'verified').map((e) => e.type === 'verified' && e.subject)
  assert.equal(verifiedSubjects.length, 3)
  assert.equal(verifiedSubjects[1], secondChange)
  assert.equal(verifiedSubjects[2], done.state.steps.implement!.outputs.change)
  assert.notEqual(verifiedSubjects[2], secondChange)
  assert.equal(h.controller.replay(failed.id).matches, true)
})

test("retryfail-1: a caller's retry after a failing verdict records it as `failure`, and a conflict verdict's `base`, as an automatic reopen does", async () => {
  let base: string | undefined
  const specs = memorySpecs()
  const h = harness({
    specs,
    verifier: {
      async verify(r) {
        const evidence = id(`evidence/${r.attemptId}`)
        specs.stored.add(evidence)
        return { verdict: 'fail', reason: 'fail', subject: r.subject, criteria: r.criteria, evidence: [evidence], ...(base ? { base } : {}) }
      },
    },
  })
  const failed = await runFixture(h, 'develop.yaml')
  assert.equal(failed.state.status, 'failed')
  const verdictOf = (r: typeof failed) => {
    const v = r.events.findLast((e) => e.type === 'verified')
    return v?.type === 'verified' ? v.verdictId : undefined
  }
  const lastReopen = (r: typeof failed) => {
    const e = r.events.findLast((x) => x.type === 'reopened' && !x.automatic)
    if (e?.type !== 'reopened') throw new Error('no reopened event')
    return e
  }
  const first = verdictOf(failed)
  assert.ok(first)
  base = undefined
  const second = await h.controller.retry(failed.id, { step: 'implement', caller, reason: 'fix the failing checks' })
  assert.equal(lastReopen(second).failure, first)
  assert.equal(lastReopen(second).base, undefined)
  assert.equal(lastReopen(second).reason, 'fix the failing checks')
  const conflict = id('tip')
  base = conflict
  const third = await h.controller.retry(second.id, { step: 'implement', caller, reason: 'again' })
  assert.equal(lastReopen(third).failure, verdictOf(second))
  base = undefined
  const fourth = await h.controller.retry(third.id, { step: 'implement', caller, reason: 'on the tip' })
  assert.equal(lastReopen(fourth).failure, verdictOf(third))
  assert.equal(lastReopen(fourth).base, conflict)
})

test('the controller and Workflow compiler name no domain, Worker or verifier', () => {
  const src = join(repo, 'packages', 'work', 'src')
  for (const file of ['controller.ts', 'workflow.ts', 'record.ts', 'registry.ts']) {
    const code = readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    assert.doesNotMatch(code, /research|software|engineering|citation|claude|codex|required-checks|code-write|git-tree/i, file)
  }
})

test('a Work record written before M4 (no criteria, no new event fields) still parses and replays', async () => {
  const { workRecordSchema } = await import('../src/record.ts')
  const spec = 'sha256:' + 'a'.repeat(64)
  const input = 'sha256:' + 'b'.repeat(64)
  const out = 'sha256:' + 'c'.repeat(64)
  const old = {
    id: 'work:old',
    events: [
      { type: 'admitted', seq: 0, at: 't', caller: { type: 'agent', operatorId: 'tan' }, specId: spec, input, source: { kind: 'direct-task' } },
      {
        type: 'dispatched',
        seq: 1,
        at: 't',
        stepId: 'task',
        attemptId: 'attempt:1',
        executor: 'worker',
        capability: 'code-write',
        selected: 'claude-code/1',
        candidates: [],
        inputs: { input },
      },
      {
        type: 'observed',
        seq: 2,
        at: 't',
        stepId: 'task',
        attemptId: 'attempt:1',
        status: 'succeeded',
        outputs: { result: out },
        usage: { state: 'unknown' },
        worker: { ref: 'claude-code/1', account: '1', command: '/x/claude', version: '2.1.311' },
      },
      { type: 'terminal', seq: 3, at: 't', outcome: 'succeeded', reason: 'every step succeeded', results: { 'task.result': out } },
    ],
    state: {
      status: 'succeeded',
      specId: spec,
      input,
      steps: { task: { state: 'succeeded', attempts: ['attempt:1'], outputs: { result: out } } },
      reason: 'every step succeeded',
      results: { 'task.result': out },
    },
  }
  const parsed = workRecordSchema.parse(old)
  assert.deepEqual(parsed.state.criteria, {})
  assert.deepEqual(fold(['task'], parsed.events), parsed.state)
})

test('a record whose admitted event has a Goal and an orchestrator caller (written before the Goal feature was removed) still opens and replays', async () => {
  const { workRecordSchema } = await import('../src/record.ts')
  const spec = 'sha256:' + 'a'.repeat(64)
  const input = 'sha256:' + 'b'.repeat(64)
  const goal = 'sha256:' + 'd'.repeat(64)
  const out = 'sha256:' + 'c'.repeat(64)
  const old = {
    id: 'work:goal',
    events: [
      {
        type: 'admitted',
        seq: 0,
        at: 't',
        caller: { type: 'orchestrator', operatorId: 'tan', goal },
        specId: spec,
        input,
        goal,
        source: { kind: 'direct-task' },
      },
      {
        type: 'dispatched',
        seq: 1,
        at: 't',
        stepId: 'task',
        attemptId: 'attempt:1',
        executor: 'worker',
        capability: 'code-write',
        selected: 'claude-code/1',
        candidates: [],
        inputs: { input },
      },
      { type: 'observed', seq: 2, at: 't', stepId: 'task', attemptId: 'attempt:1', status: 'succeeded', outputs: { result: out }, usage: { state: 'unknown' } },
      { type: 'terminal', seq: 3, at: 't', outcome: 'succeeded', reason: 'every step succeeded', results: { 'task.result': out } },
    ],
    state: {
      status: 'succeeded',
      specId: spec,
      input,
      steps: { task: { state: 'succeeded', attempts: ['attempt:1'], outputs: { result: out } } },
      reason: 'every step succeeded',
      results: { 'task.result': out },
    },
  }
  const parsed = workRecordSchema.parse(old)
  assert.deepEqual(fold(['task'], parsed.events), parsed.state)
})

test('a host lost during admission, after the spec was pinned and before the Work record, leaves no Work and runs nothing', async () => {
  const h = harness()
  h.table.put = async () => {
    throw new Error('host lost')
  }
  const spec = resolve(parseWorkflow(fixture('research.yaml')), h.capabilities.available(), fixture)
  const task = await input(h)
  await assert.rejects(() => h.controller.admit({ spec, input: task, caller, source: { kind: 'workflow-file' } }), /host lost/)
  assert.equal(h.table.rows.size, 0)
  assert.equal(h.calls.length, 0)
  assert.equal(h.controller.list().length, 0)
})

test('the verifier is pinned at admission with its version: another version at run time is an error verdict', async () => {
  const table = memoryWorkTable()
  const specs = memorySpecs()
  const v1 = harness({ table, specs })
  const spec = resolve(parseWorkflow(fixture('research.yaml')), v1.capabilities.available(), fixture)
  const admitted = await v1.controller.admit({ spec, input: await input(v1), caller, source: { kind: 'workflow-file' } })
  const admittedEvent = admitted.events[0]
  assert.deepEqual(admittedEvent?.type === 'admitted' && admittedEvent.verifiers, { citations: { ref: 'fake-verifier', version: '1' } })
  const v2 = harness({ table, specs, verifier: { version: '2' } })
  const done = await v2.controller.run(admitted.id)
  const verified = done.events.find((e) => e.type === 'verified')
  assert.equal(verified?.type === 'verified' && verified.verdict, 'error')
  assert.match(verified?.type === 'verified' ? verified.reason : '', /pinned fake-verifier@1 at admission; fake-verifier@2 is enabled now/)
  assert.equal(done.state.status, 'failed')
})

test('an attempt that failed on a quota limit is recorded as limited and leaves the step pending; another failure fails the Work', async () => {
  for (const [reason, limited] of [
    ['fake: 429 Too Many Requests', true],
    ['claude usage limit reached; rate limit resets at 5pm', true],
    ['tests red', false],
  ] as const) {
    // The quota is the Runtime's field: a reason that only reads like one, with no field, is a plain failure.
    const h = harness({ worker: { run: async () => ({ status: 'failed', outputs: {}, reason, ...(limited ? { failure: { kind: 'quota' as const } } : {}) }) } })
    const spec = resolve(parseWorkflow(fixture('research.yaml')), h.capabilities.available(), fixture)
    const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: 'research.yaml' } })
    const running = h.controller.run(admitted.id)
    // A limited step waits on quota with its only Account, so the run does not end by itself.
    for (let n = 0; n < 200 && !h.table.rows.get(admitted.id)?.events.some((e) => e.type === 'observed'); n++)
      await new Promise((resolve) => setTimeout(resolve, 5))
    const observed = h.table.rows.get(admitted.id)?.events.find((e) => e.type === 'observed')
    assert.ok(observed?.type === 'observed')
    assert.equal(observed.limited, limited ? true : undefined, reason)
    assert.equal(observed.rateLimited, undefined)
    if (limited) await h.controller.cancel(admitted.id, { reason: 'test over', caller })
    else assert.equal((await running).state.status, 'failed')
    await running.catch(() => undefined)
  }
})

const RETRY = `schema: system.workflow/v1
id: retrying
version: 1
steps:
  - id: implement
    capabilities: [repo.write]
    inputs: { task: $work.input }
    outputs: [change]
    retry: { onFail: [checks, implement], max: 1 }
  - id: checks
    dependsOn: [implement]
    verify: { capability: code.required-checks, subject: $steps.implement.change, criteria: repo-checks-v1 }
  - id: accept
    dependsOn: [checks]
    accept: { requires: [checks] }
`

async function runRetrying(h: Harness) {
  return runWith(RETRY, h)
}

async function runWith(yaml: string, h: Harness) {
  const spec = resolve(parseWorkflow(yaml), h.capabilities.available())
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: 'retrying.yaml' } })
  return h.controller.run(admitted.id)
}

const RETRY_TWO = `schema: system.workflow/v1
id: retry-two
version: 1
steps:
  - id: tests
    capabilities: [repo.write]
    inputs: { task: $work.input }
    outputs: [change]
    retry: { onFail: [red, checks], max: 1 }
  - id: red
    dependsOn: [tests]
    verify: { capability: code.required-checks, subject: $steps.tests.change, criteria: red-v1 }
  - id: implement
    dependsOn: [red]
    capabilities: [repo.write]
    inputs: { task: $work.input }
    outputs: [change]
    retry: { onFail: [frozen, checks], max: 1 }
  - id: frozen
    dependsOn: [implement]
    verify: { capability: code.required-checks, subject: $steps.implement.change, criteria: frozen-v1 }
  - id: checks
    dependsOn: [frozen]
    verify: { capability: code.required-checks, subject: $steps.implement.change, criteria: repo-checks-v1 }
  - id: accept
    dependsOn: [checks]
    accept: { requires: [checks] }
`

/** A verifier whose verdicts are taken from `verdicts` in turn (the last one repeats). */
function scripted(specs: ReturnType<typeof memorySpecs>, verdicts: VerifyResult['verdict'][]): Partial<VerifierPort> {
  let n = 0
  return {
    async verify(r) {
      const evidence = id(`evidence/${r.attemptId}`)
      specs.stored.add(evidence)
      return { verdict: verdicts[Math.min(n++, verdicts.length - 1)]!, reason: 'scripted', subject: r.subject, criteria: r.criteria, evidence: [evidence] }
    },
  }
}

/** The nth and later calls leave the tree unchanged; keep the harness's call history. */
function nthUnchanged(h: () => Harness, n: number): Partial<WorkerPort> {
  let calls = 0
  return {
    async run(request) {
      h().calls.push(request)
      calls++
      return treeWorker(h, () => calls >= n).run!(request)
    },
  }
}

/** Exercise the controller with a declared pinned spec; YAML admission is tested separately. */
async function runRerunUnchanged(h: Harness) {
  const spec = resolve(parseWorkflow(RETRY), h.capabilities.available())
  spec.steps = spec.steps.map((s) => ('retry' in s && s.retry ? { ...s, retry: { ...s.retry, rerunUnchanged: true as const } } : s))
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: 'retrying.yaml' } })
  return h.controller.run(admitted.id)
}

test('a check that fails, then implement changing nothing, runs the check again on the same change; a pass goes on and is noted as flaky', async () => {
  const specs = memorySpecs()
  const verifier = scripted(specs, ['fail', 'pass'])
  const h: Harness = harness({
    specs,
    worker: nthUnchanged(() => h, 2),
    verifier: {
      async verify(request) {
        h.verdicts.push(request.subject)
        return verifier.verify!(request)
      },
    },
  })
  const done = await runRerunUnchanged(h)
  assert.equal(done.state.status, 'succeeded')
  assert.equal(h.calls.length, 2)
  assert.equal(h.verdicts.length, 2)
  const observed = done.events.filter((e) => e.type === 'observed')
  const verified = done.events.filter((e) => e.type === 'verified')
  assert.equal(observed.length, 2)
  assert.equal(verified.length, 2)
  const first = verified[0]!
  const last = verified[1]!
  assert.ok(first.verdictId)
  assert.equal(first.verdict, 'fail')
  assert.equal(observed[1]!.status, 'succeeded')
  assert.equal('unchangedAfter' in observed[1]! && observed[1]!.unchangedAfter, first.verdictId)
  assert.equal(observed[1]!.outputs.change, observed[0]!.outputs.change)
  assert.equal(h.verdicts[1], h.verdicts[0], 'the verifier receives the exact same Artifact ID')
  assert.equal(last.subject, first.subject)
  assert.equal(last.verdict, 'pass')
  assert.equal('rerunOf' in last && last.rerunOf, first.verdictId)
  assert.match(last.reason, /flaky/)
  assert.equal(h.controller.replay(done.id).matches, true)
})

for (const decision of ['approved', 'denied'] as const) {
  test(`a check that fails twice on the same change holds the Work with both runs as evidence; ${decision}`, async () => {
    const specs = memorySpecs()
    const verifier = scripted(specs, ['fail'])
    const evidence: string[][] = []
    const h: Harness = harness({
      specs,
      worker: nthUnchanged(() => h, 2),
      verifier: {
        async verify(request) {
          h.verdicts.push(request.subject)
          const result = await verifier.verify!(request)
          evidence.push(result.evidence ?? [])
          return result
        },
      },
    })
    const held = await runRerunUnchanged(h)
    assert.equal(held.state.status, 'held')
    assert.equal(held.state.awaiting, 'accept')
    assert.equal(h.calls.length, 2)
    assert.equal(h.verdicts.length, 2)
    assert.equal(h.verdicts[1], h.verdicts[0])
    const verified = held.events.filter((e) => e.type === 'verified')
    assert.equal(verified.length, 2)
    const first = verified[0]!
    const last = verified[1]!
    assert.ok(first.verdictId)
    assert.equal(first.verdict, 'fail')
    assert.equal(last.verdict, 'inconclusive')
    assert.equal('rerunOf' in last && last.rerunOf, first.verdictId)
    assert.equal(evidence[0]!.length, 1)
    assert.equal(evidence[1]!.length, 1)
    assert.notEqual(evidence[0]![0], evidence[1]![0])
    assert.deepEqual(first.evidence, evidence[0])
    assert.deepEqual(last.evidence, [...evidence[0]!, ...evidence[1]!])
    assert.equal(specs.verdicts.get(last.verdictId!)?.verdict, 'inconclusive')
    assert.equal(held.events.filter((e) => e.type === 'reopened').length, 1)
    assert.equal(h.controller.replay(held.id).matches, true)
    const done = await h.controller.decide(held.id, { decision, caller, reason: 'operator assessed both check runs' })
    assert.equal(done.state.status, decision === 'approved' ? 'succeeded' : 'failed')
    assert.equal(h.calls.length, 2)
    assert.equal(h.verdicts.length, 2)
    assert.equal(h.controller.replay(done.id).matches, true)
  })
}

test('a no-change implement that no check reopened keeps failing with "no change" even when rerunUnchanged is declared', async () => {
  const h: Harness = harness({
    worker: treeWorker(
      () => h,
      () => true,
    ),
  })
  const done = await runRerunUnchanged(h)
  assert.equal(done.state.status, 'failed')
  const observed = done.events.findLast((e) => e.type === 'observed')
  assert.ok(observed?.type === 'observed')
  assert.match(observed.reason ?? '', /no change:/)
  assert.equal('unchangedAfter' in observed, false)
  assert.equal(h.verdicts.length, 0)
})

test('a manual reopen of implement given a previous change that the Attempt leaves as it is runs the checks on that change (sysfix-9)', async () => {
  const h: Harness = harness({ verdict: 'inconclusive', worker: nthUnchanged(() => h, 2) })
  const held = await runRerunUnchanged(h)
  assert.equal(held.state.status, 'held')
  const first = held.state.steps.implement!.outputs.change
  const done = await h.controller.retry(held.id, { step: 'implement', caller, reason: 'the carried change is complete' })
  const reopened = done.events.findLast((e) => e.type === 'reopened')
  assert.ok(reopened?.type === 'reopened')
  assert.equal(reopened.automatic, undefined)
  assert.equal(reopened.previous, first)
  const observed = done.events.findLast((e) => e.type === 'observed')
  assert.ok(observed?.type === 'observed')
  assert.equal(observed.status, 'succeeded')
  assert.equal(observed.outputs.change, first, 'the carried change is the change')
  assert.match(observed.reason ?? '', /^no change: .*carried change/)
  assert.equal('unchangedAfter' in observed, false, "only a check's rerun settles against the first run")
  assert.equal(h.calls.length, 2)
  assert.equal(h.verdicts.length, 2)
  assert.equal(h.verdicts[1], h.verdicts[0], 'the checks ran on the carried change')
  assert.equal(h.controller.replay(done.id).matches, true)
})

test('without rerunUnchanged a failing check followed by no change runs the checks on the carried change (sysfix-9)', async () => {
  const specs = memorySpecs()
  const verifier = scripted(specs, ['fail', 'pass'])
  const h: Harness = harness({
    specs,
    worker: nthUnchanged(() => h, 2),
    verifier: {
      async verify(request) {
        h.verdicts.push(request.subject)
        return verifier.verify!(request)
      },
    },
  })
  const done = await runRetrying(h)
  assert.equal(done.state.status, 'succeeded')
  const observed = done.events.findLast((e) => e.type === 'observed')
  assert.ok(observed?.type === 'observed')
  assert.match(observed.reason ?? '', /^no change: the carried change is complete/)
  assert.equal('unchangedAfter' in observed, false)
  assert.equal(h.calls.length, 2)
  assert.equal(h.verdicts.length, 2)
})

function byStep(specs: ReturnType<typeof memorySpecs>, verdicts: Record<string, VerifyResult['verdict'][]>): Partial<VerifierPort> {
  const calls = new Map<string, number>()
  return {
    async verify(r) {
      const n = calls.get(r.stepId) ?? 0
      calls.set(r.stepId, n + 1)
      const sequence = verdicts[r.stepId] ?? ['pass']
      const evidence = id(`evidence/${r.attemptId}`)
      specs.stored.add(evidence)
      return { verdict: sequence[Math.min(n, sequence.length - 1)]!, reason: 'scripted', subject: r.subject, criteria: r.criteria, evidence: [evidence] }
    },
  }
}

function autoReopens(w: WorkRecord) {
  return w.events.flatMap((e) => (e.type === 'reopened' && e.automatic ? [e] : []))
}

test('budget is per verify step: frozen then checks each reopen implement once', async () => {
  const specs = memorySpecs()
  const h = harness({ specs, verifier: byStep(specs, { red: ['pass'], frozen: ['fail', 'pass'], checks: ['fail', 'pass'] }) })
  const done = await runWith(RETRY_TWO, h)
  assert.equal(done.state.status, 'succeeded')
  const reopened = autoReopens(done)
  assert.deepEqual(
    reopened.map((e) => e.stepId),
    ['implement', 'implement'],
  )
  const failedVerdicts = done.events.flatMap((e) => (e.type === 'verified' && e.verdict === 'fail' ? [e.verdictId] : []))
  assert.deepEqual(
    reopened.map((e) => e.failure),
    failedVerdicts,
  )
})

test('a failing checks verdict reopens the nearest step that has budget: tests when implement is spent', async () => {
  const specs = memorySpecs()
  const h = harness({ specs, verifier: byStep(specs, { red: ['pass'], frozen: ['fail', 'pass'], checks: ['fail', 'fail', 'pass'] }) })
  const done = await runWith(RETRY_TWO, h)
  assert.equal(done.state.status, 'succeeded')
  const reopened = autoReopens(done)
  assert.deepEqual(
    reopened.map((e) => e.stepId),
    ['implement', 'implement', 'tests'],
  )
  const last = reopened[2]!
  assert.deepEqual(last.reset, ['tests', 'red', 'implement', 'frozen', 'checks', 'accept'])
  const priorTests = done.events.find((e) => e.type === 'observed' && e.stepId === 'tests')
  assert.ok(priorTests?.type === 'observed')
  const firstTestsCall = h.calls.find((c) => c.stepId === 'tests')!
  const testsCalls = h.calls.filter((c) => c.stepId === 'tests')
  assert.equal(testsCalls.length, 2)
  assert.equal(firstTestsCall.inputs.failure, undefined)
  assert.equal(testsCalls[1]!.inputs.failure, last.failure)
  assert.equal(testsCalls[1]!.inputs.previous, priorTests.outputs.change)
  assert.equal(h.controller.replay(done.id).matches, true)
})

test('the nearest step is reopened first: with budget on both, implement and not tests', async () => {
  const specs = memorySpecs()
  const h = harness({ specs, verifier: byStep(specs, { red: ['pass'], frozen: ['pass'], checks: ['fail', 'pass'] }) })
  const done = await runWith(RETRY_TWO, h)
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(
    autoReopens(done).map((e) => e.stepId),
    ['implement'],
  )
  assert.equal(h.calls.filter((c) => c.stepId === 'tests').length, 1)
})

test('when no candidate has budget left, the Work does not succeed', async () => {
  const specs = memorySpecs()
  const h = harness({ specs, verifier: byStep(specs, { red: ['pass'], frozen: ['pass'], checks: ['fail'] }) })
  const done = await runWith(RETRY_TWO, h)
  assert.notEqual(done.state.status, 'succeeded')
  assert.deepEqual(
    autoReopens(done).map((e) => e.stepId),
    ['implement', 'tests'],
  )
})

test('a failing verdict named in retry.onFail reopens the step once, automatically, with the verdict and the change as input', async () => {
  const specs = memorySpecs()
  const requests: Array<{ stepId: string; earlier?: string[] }> = []
  const scriptedVerifier = scripted(specs, ['fail', 'pass'])
  const h = harness({
    specs,
    verifier: {
      ...scriptedVerifier,
      async verify(request) {
        requests.push({ stepId: request.stepId, ...('earlier' in request && Array.isArray(request.earlier) ? { earlier: request.earlier } : {}) })
        return scriptedVerifier.verify!(request)
      },
    },
  })
  const done = await runRetrying(h)
  assert.equal(done.state.status, 'succeeded')
  assert.equal(h.calls.length, 2)
  const reopened = done.events.filter((e) => e.type === 'reopened')
  assert.equal(reopened.length, 1)
  assert.ok(reopened[0]?.type === 'reopened')
  assert.equal(reopened[0].automatic, true)
  assert.equal(reopened[0].caller, undefined)
  const failing = done.events.find((e) => e.type === 'verified')
  assert.ok(failing?.type === 'verified')
  assert.equal(requests[0]!.earlier, undefined)
  assert.deepEqual(requests[1]!.earlier, failing.evidence)
  assert.equal(h.calls[1]!.inputs.failure, failing.verdictId)
  const first = done.events.find((e) => e.type === 'observed')
  assert.ok(first?.type === 'observed')
  assert.equal(h.calls[1]!.inputs.previous, first.outputs.change)
  assert.equal(h.controller.replay(done.id).matches, true)
})

test('the automatic further attempt is made once: a second failure fails the Work', async () => {
  const specs = memorySpecs()
  const h = harness({ specs, verifier: scripted(specs, ['fail']) })
  const done = await runRetrying(h)
  assert.equal(done.state.status, 'failed')
  assert.equal(h.calls.length, 2)
  assert.equal(done.events.filter((e) => e.type === 'reopened').length, 1)
})

test('only a failing verdict qualifies: an error or inconclusive verdict is not tried again', async () => {
  for (const verdict of ['error', 'inconclusive'] as const) {
    const specs = memorySpecs()
    const h = harness({ specs, verifier: scripted(specs, [verdict]) })
    await runRetrying(h)
    assert.equal(h.calls.length, 1, verdict)
  }
})

test('an inconclusive verdict named in retry.onFail does not reopen: the Work is held, and approve finishes it (df-25)', async () => {
  const specs = memorySpecs()
  const h = harness({ specs, verifier: scripted(specs, ['inconclusive']) })
  const spec = resolve(parseWorkflow(RETRY.replace(/    retry:.*\n/, '    retry: { onFail: [checks], max: 1 }\n')), h.capabilities.available())
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: 'retrying.yaml' } })
  const held = await h.controller.run(admitted.id)
  assert.equal(h.calls.length, 1)
  assert.equal(held.events.filter((e) => e.type === 'reopened').length, 0)
  assert.equal(held.state.status, 'held')
  assert.equal(held.state.awaiting, 'accept')
  const done = await h.controller.decide(held.id, { decision: 'approved', caller, reason: 'the base fails it too' })
  assert.equal(done.state.status, 'succeeded')
  assert.equal(h.calls.length, 1)
})

test('a Worker failure is tried afresh only when the Worker says so, and with no previous output or failure input', async () => {
  for (const retryable of [true, false]) {
    let n = 0
    const h = harness({
      worker: {
        async run(r) {
          if (n++ === 0) return { status: 'failed', outputs: {}, reason: 'no output block', ...(retryable ? { retryable: true as const } : {}) }
          const outputs = Object.fromEntries(r.outputs.map((slot) => [slot, id(`${r.attemptId}/${slot}`)]))
          for (const out of Object.values(outputs)) h.specs.stored.add(out)
          return { status: 'succeeded', outputs }
        },
      },
    })
    const done = await runRetrying(h)
    assert.equal(done.state.status, retryable ? 'succeeded' : 'failed', String(retryable))
    assert.equal(n, retryable ? 2 : 1)
    if (retryable) assert.deepEqual(Object.keys(done.events.filter((e) => e.type === 'dispatched')[1]!.inputs), ['task'])
    const observed = done.events.find((e) => e.type === 'observed')
    assert.ok(observed?.type === 'observed')
    assert.equal(observed.retryable, retryable ? true : undefined)
  }
})

test('a missing-output failure marked retryable is tried once more, and the Work fails when the second attempt misses too', async () => {
  const reason = 'web/chatgpt/1 wrote no output block for sources'
  for (const secondMisses of [false, true]) {
    let n = 0
    const h = harness({
      worker: {
        async run(r) {
          if (n++ === 0 || secondMisses) return { status: 'failed', outputs: {}, reason, retryable: true as const }
          const outputs = Object.fromEntries(r.outputs.map((slot) => [slot, id(`${r.attemptId}/${slot}`)]))
          for (const out of Object.values(outputs)) h.specs.stored.add(out)
          return { status: 'succeeded', outputs }
        },
      },
    })
    const done = await runRetrying(h)
    assert.equal(done.state.status, secondMisses ? 'failed' : 'succeeded', String(secondMisses))
    assert.equal(n, 2)
  }
})

test('a step with no retry declared is never tried again by itself', async () => {
  const specs = memorySpecs()
  const h = harness({ specs, verifier: scripted(specs, ['fail']) })
  const spec = resolve(parseWorkflow(RETRY.replace(/    retry:.*\n/, '')), h.capabilities.available())
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: 'x.yaml' } })
  await h.controller.run(admitted.id)
  assert.equal(h.calls.length, 1)
})

/** A Worker that writes the optional output `satisfied` (the tests already holding at the base) when the step declares it, with an unchanged tree. */
function satisfiedWorker(h: () => Harness, write: boolean): Partial<WorkerPort> {
  return {
    async run(request) {
      const outputs = Object.fromEntries(
        [...request.outputs, ...(write ? (request.optionalOutputs ?? []) : [])].map((slot) => {
          const out = id(`${request.attemptId}/${slot}`)
          h().specs.stored.add(out)
          if (slot === 'change') h().specs.unchanged.set(out, 'abcdef0123456789')
          return [slot, out]
        }),
      )
      return { status: 'succeeded', outputs }
    },
  }
}

test('Satisfied: an implement step that writes `satisfied` runs those tests on the base, publishes nothing and ends succeeded with the result "satisfied"', async () => {
  const seen: { stepId: string; subject: string; inputs?: Record<string, string> }[] = []
  const h: Harness = harness({
    worker: satisfiedWorker(() => h, true),
    verifier: {
      async verify(request) {
        seen.push({ stepId: request.stepId, subject: request.subject, inputs: request.inputs })
        const evidence = id(`evidence/${request.attemptId}`)
        h.specs.stored.add(evidence)
        return { verdict: 'pass', reason: 'the named tests passed', subject: request.subject, criteria: request.criteria, evidence: [evidence] }
      },
    },
  })
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.status, 'succeeded')
  assert.equal(done.state.result, 'satisfied')
  const written = done.state.steps.implement!.outputs.satisfied!
  assert.ok(written)
  // The tests run on the Task's base (the Work's input) with the named tests as a further input; the Work's own checks never run.
  assert.deepEqual(seen, [{ stepId: 'satisfied-check', subject: done.state.input!, inputs: { tests: written } }])
  assert.deepEqual(
    ['integrate.checks', 'integrate.publish', 'accept'].map((s) => done.state.steps[s]!.state),
    ['skipped', 'skipped', 'skipped'],
  )
  assert.equal(done.state.steps['satisfied-check']!.verdict, 'pass')
  assert.deepEqual(
    done.events.filter((e) => e.type === 'effect-intended'),
    [],
    'nothing is published',
  )
  const verified = done.events.findLast((e) => e.type === 'verified')
  assert.ok(verified?.type === 'verified' && verified.verdictId)
  assert.equal(done.state.results['satisfied-check.verdict'], verified.verdictId)
  assert.equal(h.controller.replay(done.id).matches, true)
})

/** A Worker that always writes `satisfied` as well; `changed(n)` says whether attempt n (from 1) changes the tree, and a reopened attempt hands back its `previous` change. */
function satisfiedAlways(h: () => Harness, changed: (n: number) => boolean): Partial<WorkerPort> {
  let n = 0
  return {
    async run(request) {
      n++
      h().calls.push(request)
      const outputs: Record<string, string> = {}
      for (const slot of [...request.outputs, ...(request.optionalOutputs ?? [])]) {
        const out = id(`${request.attemptId}/${slot}`)
        h().specs.stored.add(out)
        if (slot === 'change' && !changed(n)) h().specs.unchanged.set(out, 'abcdef0123456789')
        outputs[slot] = out
      }
      return { status: 'succeeded', outputs }
    },
  }
}

test('Satisfied: a reopened attempt that returns the same change and writes `satisfied` has it dropped; the check runs again on that change and the Work publishes it', async () => {
  const specs = memorySpecs()
  const verifier = scripted(specs, ['fail', 'pass'])
  const h: Harness = harness({
    specs,
    worker: satisfiedAlways(
      () => h,
      (n) => n === 1,
    ),
    verifier: {
      async verify(request) {
        h.verdicts.push(`${request.stepId}:${request.subject}`)
        return verifier.verify!(request)
      },
    },
  })
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.status, 'succeeded')
  assert.equal(done.state.result, undefined)
  assert.equal(done.state.steps['satisfied-check']!.state, 'skipped')
  assert.deepEqual(
    h.verdicts.map((v) => v.split(':')[0]),
    ['integrate.checks', 'integrate.checks'],
  )
  const observed = done.events.filter((e) => e.type === 'observed' && e.stepId === 'implement')
  assert.equal(observed.length, 2)
  const second = observed[1]!
  assert.ok(second.type === 'observed')
  assert.equal(second.outputs.satisfied, undefined)
  assert.equal(second.outputs.change, observed[0]!.type === 'observed' ? observed[0]!.outputs.change : undefined)
  assert.ok('unchangedAfter' in second && second.unchangedAfter)
  assert.match(second.reason ?? '', /satisfied.*dropped/)
  assert.equal(done.events.filter((e) => e.type === 'effect-intended').length, 1)
  assert.equal(h.controller.replay(done.id).matches, true)
})

test('Satisfied: a first attempt that changes files and writes `satisfied` has it dropped; the change is checked and published as a normal change', async () => {
  const h: Harness = harness({
    worker: satisfiedAlways(
      () => h,
      () => true,
    ),
  })
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.status, 'succeeded')
  assert.equal(done.state.result, undefined)
  assert.deepEqual(
    ['satisfied-check', 'integrate.checks', 'integrate.publish'].map((s) => done.state.steps[s]!.state),
    ['skipped', 'succeeded', 'succeeded'],
  )
  assert.equal(done.state.steps.implement!.outputs.satisfied, undefined)
  const observed = done.events.findLast((e) => e.type === 'observed')
  assert.ok(observed?.type === 'observed')
  assert.match(observed.reason ?? '', /satisfied.*dropped/)
  assert.equal(done.events.filter((e) => e.type === 'effect-intended').length, 1)
})

test('Satisfied: tests that do not pass on the base fail the Work, and nothing is published', async () => {
  const h: Harness = harness({ worker: satisfiedWorker(() => h, true), verdict: 'fail' })
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.status, 'failed')
  assert.equal(done.state.result, undefined)
  assert.match(done.state.reason!, /satisfied-check=fail/)
  assert.deepEqual(
    done.events.filter((e) => e.type === 'effect-intended'),
    [],
  )
})

test('Satisfied: without the optional output the Work goes on as before: the checks and the publish run, the satisfied check is skipped', async () => {
  const h: Harness = harness({
    worker: treeWorker(
      () => h,
      () => false,
    ),
  })
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.status, 'succeeded')
  assert.equal(done.state.result, undefined)
  assert.deepEqual(
    ['satisfied-check', 'integrate.checks', 'integrate.publish'].map((s) => done.state.steps[s]!.state),
    ['skipped', 'succeeded', 'succeeded'],
  )
  assert.equal(done.state.reason, 'accepted on integrate.checks')
  assert.deepEqual(
    h.verdicts.map((v) => v.split(':')[0]),
    ['integrate.checks'],
  )
  assert.equal(done.events.filter((e) => e.type === 'effect-intended').length, 1)
  // A Worker that does not write it and changes nothing still fails with "no change".
  const none: Harness = harness({ worker: satisfiedWorker(() => none, false) })
  assert.equal((await runFixture(none, 'develop.yaml')).state.steps.implement!.state, 'failed')
})

test('Satisfied: the Worker is told the optional output, and one that is declared but not stored fails the step', async () => {
  const h: Harness = harness({
    worker: {
      async run(request) {
        const out = id(`${request.attemptId}/change`)
        h.specs.stored.add(out)
        return { status: 'succeeded', outputs: { change: out, satisfied: id('never stored') } }
      },
    },
  })
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.steps.implement!.state, 'failed')
  const reason = done.events.findLast((e) => e.type === 'observed')
  assert.ok(reason?.type === 'observed' && /without stored outputs satisfied/.test(reason.reason ?? ''))
})

/** tr-1: a Worker whose change edits the tests in `list`, and says why in its final message. */
function testEditor(h: () => Harness, list: { path: string; change: 'modified' | 'deleted' }[], message: string): Partial<WorkerPort> {
  return {
    async run(request) {
      const outputs = Object.fromEntries(
        request.outputs.map((slot) => {
          const out = id(`${request.attemptId}/${slot}`)
          h().specs.stored.add(out)
          if (slot === 'change') h().specs.tests.set(out, list)
          return [slot, out]
        }),
      )
      return { status: 'succeeded', outputs, message }
    },
  }
}

test('the tests a change modified or deleted are recorded with the Worker\'s reasons, or "no reason given"', async () => {
  const list = [
    { path: 'tests/a.test.ts', change: 'modified' as const },
    { path: 'tests/b.test.ts', change: 'deleted' as const },
  ]
  const h: Harness = harness({ worker: testEditor(() => h, list, 'Done.\n- tests/a.test.ts: the message changed') })
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.status, 'succeeded', 'a changed test never holds, fails or blocks the Work')
  const observed = done.events.find((e) => e.type === 'observed' && e.stepId === 'implement')
  assert.deepEqual(observed?.type === 'observed' && observed.changedTests, [
    { path: 'tests/a.test.ts', change: 'modified', reason: 'the message changed' },
    { path: 'tests/b.test.ts', change: 'deleted', reason: 'no reason given' },
  ])
})

test('a change that touches no test records no list, and the publish intent carries the list of the change it publishes', async () => {
  const intents: (EffectIntent | undefined)[] = []
  const none: Harness = harness({
    worker: treeWorker(
      () => none,
      () => false,
    ),
  })
  const noneDone = await runFixture(none, 'develop.yaml')
  assert.equal(
    noneDone.events.some((e) => e.type === 'observed' && 'changedTests' in e),
    false,
  )
  const list = [{ path: 'tests/a.test.ts', change: 'modified' as const }]
  const h: Harness = harness({ worker: testEditor(() => h, list, 'tests/a.test.ts: pinned the old text') })
  const publisher = h.capabilities.routeEffect('git.publish').selected!
  publisher.apply = async (intent) => {
    intents.push(intent)
    return { state: 'applied', reason: 'published', detail: {} }
  }
  const done = await runFixture(h, 'develop.yaml')
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(
    intents.map((i) => i?.changedTests),
    [[{ path: 'tests/a.test.ts', change: 'modified', reason: 'pinned the old text' }]],
  )
})

test("a failed attempt that only reads like a quota limit is not limited: the Runtime's failure field decides", async () => {
  const h = harness({ worker: { run: async () => ({ status: 'failed', outputs: {}, reason: 'fake: 429 Too Many Requests' }) } })
  const spec = resolve(parseWorkflow(fixture('research.yaml')), h.capabilities.available(), fixture)
  const admitted = await h.controller.admit({ spec, input: await input(h), caller, source: { kind: 'workflow-file', path: 'research.yaml' } })
  const done = await h.controller.run(admitted.id)
  const observed = done.events.find((e) => e.type === 'observed')
  assert.ok(observed?.type === 'observed')
  assert.equal(observed.limited, undefined)
  assert.equal(observed.failure, undefined)
  assert.equal(done.state.status, 'failed')
})

test("a Worker's failure is recorded with its failed attempt, and only a failed one (cause-1)", async () => {
  const h = harness({
    worker: {
      async run() {
        return { status: 'failed', outputs: {}, reason: 'the site did not take the paste', cause: 'attach' }
      },
    },
  })
  const done = await runRetrying(h)
  const observed = done.events.find((e) => e.type === 'observed')
  assert.deepEqual(observed?.type === 'observed' ? observed.failure : undefined, { kind: 'attach' }, 'the port marker is recorded as the failure kind')
  assert.equal(observed?.type === 'observed' ? observed.cause : 'none', undefined, 'no legacy cause is written')
  assert.equal(done.id !== '', true)
})

/** `failing` names the checks to fail once; `producers` maps a check to the step whose sources it must judge to fail: a check wired to another step's answer then passes. */
type LaneWorker = [ref: string, provider: string, capabilities: string[]]
function lanesHarness(failing: Set<string>, producers: Record<string, string> = {}, workers?: LaneWorker[]) {
  const specs = memorySpecs()
  const sourcesOf = new Map<string, Set<string>>()
  const dispatched: { stepId: string; ref: string }[] = []
  const verified: { stepId: string; subject: string; inputs: Record<string, string> }[] = []
  const h = harness({
    specs,
    verifier: {
      async verify(request) {
        verified.push({ stepId: request.stepId, subject: request.subject, inputs: request.inputs ?? {} })
        const evidence = id(`evidence/${request.attemptId}`)
        specs.stored.add(evidence)
        const own = !(request.stepId in producers) || sourcesOf.get(producers[request.stepId]!)?.has(request.subject) === true
        const verdict = own && failing.delete(request.stepId) ? 'fail' : 'pass'
        return { verdict, reason: 'scripted', subject: request.subject, criteria: request.criteria, evidence: [evidence] }
      },
    },
  })
  const worker = (ref: string, provider: string, capabilities: string[]): WorkerPort => ({
    ref,
    provider,
    capabilities,
    async run(request) {
      dispatched.push({ stepId: request.stepId, ref })
      h.calls.push(request)
      const outputs = Object.fromEntries(
        request.outputs.map((slot) => {
          const out = id(`${request.attemptId}/${slot}`)
          specs.stored.add(out)
          if (slot === 'sources') sourcesOf.set(request.stepId, (sourcesOf.get(request.stepId) ?? new Set()).add(out))
          return [slot, out]
        }),
      )
      return { status: 'succeeded', outputs }
    },
  })
  for (const [ref, provider, capabilities] of workers ?? [
    ['web/chatgpt/1', 'openai', ['research.lane', 'web.search', 'tier.standard']],
    ['web/gemini/1', 'google', ['research.lane', 'web.search', 'tier.standard']],
    ['claude-code/1', 'anthropic', ['research.synthesis', 'tier.frontier']],
  ])
    h.capabilities.registerWorker(worker(ref, provider, capabilities))
  const controller = new WorkController(h.table, specs, h.capabilities, undefined, new Slots(h.capabilities))
  return { ...h, controller, dispatched, verified }
}

test('research-lanes: the lanes run on two Providers and the Work is accepted with the three checks', async () => {
  const h = lanesHarness(new Set())
  const done = await runFixture(h, 'research-lanes.yaml')
  assert.equal(done.state.status, 'succeeded')
  const chosen = new Map(h.dispatched.map((d) => [d.stepId, d.ref]))
  assert.notEqual(chosen.get('lane-a'), chosen.get('lane-b'))
  assert.deepEqual(new Set([chosen.get('lane-a'), chosen.get('lane-b')]), new Set(['web/chatgpt/1', 'web/gemini/1']))
  assert.equal(chosen.get('synthesis'), 'claude-code/1')
  assert.equal(h.controller.replay(done.id).matches, true)
})

test('cliweb-1: research-lanes prefers another Provider across CLI and web Accounts and retains same-Provider fallback', async () => {
  const cli = ['research.lane', 'research.synthesis', 'web.search', 'tier.standard', 'tier.frontier']
  const chosenIn = async (workers: LaneWorker[]) => {
    const h = lanesHarness(new Set(), {}, workers)
    const done = await runFixture(h, 'research-lanes.yaml')
    assert.equal(done.state.status, 'succeeded')
    assert.equal(h.controller.replay(done.id).matches, true)
    return { chosen: new Map(h.dispatched.map((d) => [d.stepId, d.ref])), done }
  }
  // A CLI Account and a web Account of another Provider: the lanes use both Providers, and synthesis still needs the frontier grant.
  const mixed = await chosenIn([
    ['claude-code/1', 'anthropic', cli],
    ['web/chatgpt/1', 'openai', ['research.lane', 'web.search', 'tier.standard']],
  ])
  assert.deepEqual(new Set([mixed.chosen.get('lane-a'), mixed.chosen.get('lane-b')]), new Set(['claude-code/1', 'web/chatgpt/1']))
  assert.equal(mixed.chosen.get('synthesis'), 'claude-code/1')
  // Two Accounts of one Provider are the same Provider: with no other Provider the lanes fall back to the same one, and say why.
  const same = await chosenIn([
    ['claude-code/1', 'anthropic', cli],
    ['claude-code/2', 'anthropic', cli],
  ])
  for (const lane of ['lane-a', 'lane-b']) assert.match(same.chosen.get(lane)!, /^claude-code\//, lane)
  // With the CLI Account granted only synthesis, the lanes run on web alone.
  const webOnly = await chosenIn([
    ['claude-code/1', 'anthropic', ['research.synthesis', 'tier.frontier']],
    ['web/chatgpt/1', 'openai', ['research.lane', 'web.search', 'tier.standard']],
    ['web/gemini/1', 'google', ['research.lane', 'web.search', 'tier.standard']],
  ])
  assert.equal(webOnly.chosen.get('synthesis'), 'claude-code/1')
})

test('research-lanes: each citation check judges the sources and the report of the step that produced them', async () => {
  const h = lanesHarness(new Set())
  const done = await runFixture(h, 'research-lanes.yaml')
  assert.equal(done.state.status, 'succeeded')
  const out = (step: string, slot: string) => done.state.steps[step]!.outputs[slot]!
  const verified = (step: string) => h.verified.find((v) => v.stepId === step)
  for (const [check, producer] of [
    ['citations-a', 'lane-a'],
    ['citations-b', 'lane-b'],
    ['citations', 'synthesis'],
  ] as const) {
    assert.equal(verified(check)?.subject, out(producer, 'sources'), `${check} subject`)
    assert.deepEqual(verified(check)?.inputs, { report: out(producer, 'report') }, `${check} report`)
  }
  assert.notEqual(out('lane-a', 'sources'), out('lane-b', 'sources'))
  assert.notEqual(out('lane-a', 'sources'), out('synthesis', 'sources'))
  const synthesis = h.calls.find((c) => c.stepId === 'synthesis')
  assert.deepEqual(synthesis?.inputs['report-a'], out('lane-a', 'report'))
  assert.deepEqual(synthesis?.inputs['sources-a'], out('lane-a', 'sources'))
  assert.deepEqual(synthesis?.inputs['report-b'], out('lane-b', 'report'))
  assert.deepEqual(synthesis?.inputs['sources-b'], out('lane-b', 'sources'))
})

test('research-lanes: a failing citations-a reopens lane-a and not lane-b', async () => {
  const h = lanesHarness(new Set(['citations-a']))
  const done = await runFixture(h, 'research-lanes.yaml')
  assert.equal(done.state.status, 'succeeded')
  const count = (step: string) => h.dispatched.filter((d) => d.stepId === step).length
  assert.equal(count('lane-a'), 2)
  assert.equal(count('lane-b'), 1)
  assert.equal(count('synthesis'), 1)
  const reopened = done.events.filter((e) => e.type === 'reopened')
  assert.equal(reopened.length, 1)
})

test('research-lanes: a failing citations-b reopens lane-b and no other step', async () => {
  const h = lanesHarness(new Set(['citations-b']), { 'citations-b': 'lane-b' })
  const done = await runFixture(h, 'research-lanes.yaml')
  assert.equal(done.state.status, 'succeeded')
  const count = (step: string) => h.dispatched.filter((d) => d.stepId === step).length
  assert.deepEqual({ 'lane-a': count('lane-a'), 'lane-b': count('lane-b'), synthesis: count('synthesis') }, { 'lane-a': 1, 'lane-b': 2, synthesis: 1 })
  const reopened = done.events.filter((e) => e.type === 'reopened')
  assert.equal(reopened.length, 1)
})

test('research-lanes: a failing citations reopens synthesis and no other step', async () => {
  const h = lanesHarness(new Set(['citations']), { citations: 'synthesis' })
  const done = await runFixture(h, 'research-lanes.yaml')
  assert.equal(done.state.status, 'succeeded')
  const count = (step: string) => h.dispatched.filter((d) => d.stepId === step).length
  assert.deepEqual({ 'lane-a': count('lane-a'), 'lane-b': count('lane-b'), synthesis: count('synthesis') }, { 'lane-a': 1, 'lane-b': 1, synthesis: 2 })
  const reopened = done.events.filter((e) => e.type === 'reopened')
  assert.equal(reopened.length, 1)
})

test('review: the four findings run on three Providers and summary is among the Work outputs', async () => {
  const h = lanesHarness(new Set())
  const worker = (ref: string, provider: string, capabilities: string[]): WorkerPort => ({
    ref,
    provider,
    capabilities,
    async run(request) {
      h.dispatched.push({ stepId: request.stepId, ref })
      h.calls.push(request)
      const outputs = Object.fromEntries(
        request.outputs.map((slot) => {
          const out = id(`${request.attemptId}/${slot}`)
          h.specs.stored.add(out)
          return [slot, out]
        }),
      )
      return { status: 'succeeded', outputs }
    },
  })
  h.capabilities.registerWorker(worker('claude-code/9', 'anthropic', ['critique.finding', 'repo.read', 'tier.standard']))
  h.capabilities.registerWorker(worker('codex/9', 'openai', ['critique.finding', 'repo.read', 'tier.standard']))
  h.capabilities.registerWorker(worker('gemini/9', 'google', ['critique.finding', 'repo.read', 'tier.standard']))
  h.capabilities.registerWorker(worker('claude-code/8', 'anthropic', ['critique.synthesis', 'repo.read', 'tier.frontier']))
  const done = await runFixture(h, 'review.yaml')
  assert.equal(done.state.status, 'succeeded')
  const finds = h.dispatched.filter((d) => d.stepId.startsWith('find-'))
  assert.equal(finds.length, 4)
  const providers = new Set(finds.map((d) => (d.ref.startsWith('claude') ? 'a' : d.ref.startsWith('codex') ? 'o' : 'g')))
  assert.equal(providers.size, 3)
  assert.ok(done.state.steps.synthesis!.outputs.summary)
  const received = h.calls.find((c) => c.stepId === 'synthesis')?.inputs ?? {}
  for (const [name, step] of [
    ['findings-correctness', 'find-correctness'],
    ['findings-design', 'find-design'],
    ['findings-tests', 'find-tests'],
    ['findings-risk', 'find-risk'],
  ] as const) {
    assert.equal(received[name], done.state.steps[step]!.outputs.findings, name)
  }
  assert.equal(new Set(['findings-correctness', 'findings-design', 'findings-tests', 'findings-risk'].map((n) => received[n])).size, 4)
  assert.equal(h.controller.replay(done.id).matches, true)
})
