import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { WorkflowError, directTask, isAcceptStep, isWorkerStep, parseWorkflow, resolve, type AvailableCapabilities } from '../src/workflow.ts'
import { retryMove } from '../src/next-move.ts'
import { fold, type WorkEvent } from '../src/record.ts'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const fixture = (name: string) => readFileSync(join(repo, 'packages', 'workflows', name), 'utf8')

const available: AvailableCapabilities = {
  workers: new Set(['repo.read', 'repo.write', 'develop.implement', 'web.search', 'tier.standard']),
  verifiers: new Set(['code.required-checks', 'research.citation-check', 'plan.items-check']),
  effects: new Set(['git.publish']),
}

const base = `schema: system.workflow/v1
id: demo
version: 1
steps:
`

function problems(yaml: string, caps: AvailableCapabilities = available): string[] {
  try {
    resolve(parseWorkflow(yaml), caps, fixture)
  } catch (error) {
    assert.ok(error instanceof WorkflowError, String(error))
    return error.problems
  }
  assert.fail('expected the workflow to be refused')
}

test('both repository Workflow files parse and resolve with the same schema', () => {
  const se = resolve(parseWorkflow(fixture('develop.yaml')), available, fixture)
  const research = resolve(parseWorkflow(fixture('research.yaml')), available, fixture)
  assert.deepEqual(
    se.steps.map((s) => s.id),
    ['implement', 'satisfied-check', 'integrate.checks', 'integrate.publish', 'accept'],
  )
  assert.deepEqual(
    research.steps.map((s) => s.id),
    ['investigate', 'citations', 'accept'],
  )
  assert.equal(se.workflow.id, 'develop')
  assert.ok(se.workflow.version >= 1)
  assert.equal((research.steps.find((s) => s.id === 'investigate') as { prefer?: string }).prefer, undefined, 'webab-1')
})

test('research.yaml: a failing citations verdict reopens investigate once with the verdict as `failure`; a second one is the outcome', () => {
  const research = resolve(parseWorkflow(fixture('research.yaml')), available, fixture)
  const id = (c: string) => `sha256:${c.repeat(64)}`
  const turn = (n: number, verdictId: string): object[] => [
    {
      type: 'dispatched',
      stepId: 'investigate',
      attemptId: `investigate:${n}`,
      executor: 'worker',
      capability: 'web.search',
      selected: 'P',
      candidates: [],
      inputs: {},
    },
    {
      type: 'observed',
      stepId: 'investigate',
      attemptId: `investigate:${n}`,
      status: 'succeeded',
      outputs: { report: id('a'), sources: id('b') },
      usage: { state: 'unknown' },
    },
    {
      type: 'dispatched',
      stepId: 'citations',
      attemptId: `citations:${n}`,
      executor: 'verifier',
      capability: 'research.citation-check',
      selected: 'V',
      candidates: [],
      inputs: {},
    },
    {
      type: 'verified',
      stepId: 'citations',
      attemptId: `citations:${n}`,
      subject: id('b'),
      criteria: 'citations-v3',
      verdict: 'fail',
      reason: 'sources not cited in the report: s2',
      verdictId,
    },
  ]
  const record = (...events: object[]) => {
    const all = [
      { type: 'admitted', caller: { type: 'human', operatorId: 'op' }, specId: id('e'), source: { kind: 'direct-task' }, input: id('f') },
      ...events,
    ].map((e, seq) => ({ ...e, seq, at: '2026-12-07T00:00:00Z' }) as WorkEvent)
    return {
      events: all,
      state: fold(
        research.steps.map((s) => s.id),
        all,
      ),
    }
  }
  const first = retryMove(record(...turn(1, id('c'))), research)
  assert.equal(first?.move, 'reopen')
  assert.equal(first?.event.stepId, 'investigate')
  assert.equal(first?.event.failure, id('c'))
  assert.deepEqual(first?.event.reset, ['investigate', 'citations', 'accept'])
  const again = retryMove(record(...turn(1, id('c')), { ...first!.event }, ...turn(2, id('d'))), research)
  assert.equal(again, undefined)
})

test('plan.yaml compiles to a read-only Worker step writing items, verified by plan.items-check and accepted', () => {
  const spec = resolve(parseWorkflow(fixture('plan.yaml')), available)
  assert.deepEqual(
    spec.steps.map((s) => s.id),
    ['propose', 'check', 'accept'],
  )
  const step = spec.steps[0] as { capabilities: string[]; inputs: Record<string, string>; outputs: string[]; instructions?: string }
  assert.ok(step.capabilities.includes('repo.read'))
  assert.ok(!step.capabilities.includes('repo.write'))
  assert.deepEqual(step.inputs, { task: '$work.input' })
  assert.deepEqual(step.outputs, ['items'])
  assert.match(step.instructions ?? '', /\.system\/items\//)
  assert.match(step.instructions ?? '', /itemSchema/)
  assert.match(step.instructions ?? '', /- \[ \] <id> <text> \(intent: <12 hex>\) \(after: /)
  assert.match(step.instructions ?? '', /STATUS\.md/)
  assert.match(step.instructions ?? '', /PLAN\.md/)
  assert.match(step.instructions ?? '', /Done when/)
  const check = spec.steps[1] as { verify: { capability: string; subject: string; criteria: string } }
  assert.deepEqual(check.verify, { capability: 'plan.items-check', subject: '$steps.propose.items', criteria: 'plan-items-v1' })
})

test("the bundled Workflows directory holds exactly the canonical Workflow files, and no subdirectory but the reader's own and the prompts", () => {
  const dir = join(repo, 'packages', 'workflows')
  const entries = readdirSync(dir, { withFileTypes: true })
  assert.deepEqual(
    entries
      .filter((e) => e.name.endsWith('.yaml'))
      .map((e) => e.name)
      .sort(),
    [
      'brainstorm.yaml',
      'canary.yaml',
      'checks.yaml',
      'develop.yaml',
      'integrate.yaml',
      'investigate.yaml',
      'maintain.yaml',
      'merge.yaml',
      'plan.yaml',
      'research-lanes.yaml',
      'research.yaml',
      'review.yaml',
      'synthesise.yaml',
      'verify.yaml',
    ],
  )
  assert.deepEqual(
    entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .filter((n) => !['lib', 'src', 'tests', 'prompts'].includes(n)),
    [],
  )
})

test('i-6: investigate.yaml compiles to one Worker step with no verify and no accept step', () => {
  const spec = resolve(parseWorkflow(fixture('investigate.yaml')), available, fixture)
  assert.deepEqual(
    spec.steps.map((s) => s.id),
    ['investigate'],
  )
  const step = spec.steps[0] as { capabilities: string[]; inputs: Record<string, string>; outputs: string[] }
  assert.ok(isWorkerStep(spec.steps[0]!))
  assert.deepEqual(step.capabilities, ['web.search', 'tier.standard'])
  assert.deepEqual(step.inputs, { question: '$work.input' })
  assert.deepEqual(step.outputs, ['report', 'sources'])
  assert.ok(!spec.steps.some((s) => 'verify' in s || isAcceptStep(s)))
})

test('i-14: synthesise.yaml compiles to a Worker step on research.synthesis and the frontier tier, a citations step and an accept step', () => {
  const roles: AvailableCapabilities = { ...available, workers: new Set(['research.synthesis', 'tier.frontier']) }
  const spec = resolve(parseWorkflow(fixture('synthesise.yaml')), roles, fixture)
  assert.deepEqual(
    spec.steps.map((s) => s.id),
    ['synthesise', 'citations', 'accept'],
  )
  const step = spec.steps[0] as { capabilities: string[]; inputs: Record<string, string>; outputs: string[]; retry?: unknown }
  assert.ok(isWorkerStep(spec.steps[0]!))
  assert.deepEqual(step.capabilities, ['research.synthesis', 'tier.frontier'])
  assert.ok(!step.capabilities.includes('web.search'))
  assert.deepEqual(step.inputs, { question: '$work.input' })
  assert.deepEqual(step.outputs, ['report', 'sources'])
  assert.deepEqual(step.retry, { onFail: ['synthesise', 'citations'], max: 1 })
  const check = spec.steps[1] as { verify: { capability: string; subject: string; criteria: string } }
  assert.deepEqual(check.verify, {
    capability: 'research.citation-check',
    subject: '$steps.synthesise.sources',
    criteria: 'citations-v5',
    inputs: { report: '$steps.synthesise.report' },
  })
  assert.ok(isAcceptStep(spec.steps[2]!))
})

test('the Brainstorm file: two proposals from the brief alone, then a synthesis of both exact proposals', () => {
  const roles: AvailableCapabilities = { ...available, workers: new Set(['brainstorm.idea', 'brainstorm.synthesis']) }
  const spec = resolve(parseWorkflow(fixture('brainstorm.yaml')), roles)
  const step = (id: string) =>
    spec.steps.find((s) => s.id === id) as {
      capabilities: string[]
      inputs: Record<string, string>
      dependsOn?: string[]
      outputs: string[]
      instructions?: string
    }
  assert.deepEqual(
    spec.steps.map((s) => s.id),
    ['idea-a', 'idea-b', 'synthesis'],
  )
  assert.deepEqual([step('idea-a').inputs, step('idea-b').inputs], [{ brief: '$work.input' }, { brief: '$work.input' }])
  assert.deepEqual(step('idea-b').dependsOn ?? [], [])
  assert.deepEqual(step('synthesis').dependsOn, ['idea-a', 'idea-b'])
  assert.deepEqual(step('synthesis').inputs, { brief: '$work.input', 'proposal-a': '$steps.idea-a.proposal', 'proposal-b': '$steps.idea-b.proposal' })
  assert.deepEqual(
    ['idea-a', 'idea-b', 'synthesis'].map((id) => step(id).capabilities),
    [['brainstorm.idea'], ['brainstorm.idea'], ['brainstorm.synthesis']],
  )
  assert.notEqual(step('idea-a').instructions, step('idea-b').instructions, 'a stance per proposal')
  assert.ok(
    spec.steps.every((s) => 'capabilities' in s),
    'no verify, effect or accept step',
  )
  assert.deepEqual(
    ['idea-a', 'idea-b'].map((id) => (step(id) as { preferOtherProvider?: string[] }).preferOtherProvider),
    [['idea-b'], ['idea-a']],
    'each proposal prefers another Provider than the other one',
  )
  const noIdea = { ...roles, workers: new Set(['brainstorm.synthesis']) }
  assert.deepEqual(problems(fixture('brainstorm.yaml'), noIdea), [
    'step idea-a needs Worker capability brainstorm.idea, which no enabled Worker provides',
    'step idea-b needs Worker capability brainstorm.idea, which no enabled Worker provides',
  ])
})

test('steps resolve in dependency order, file order among ready steps, with sorted dependsOn', () => {
  const spec = resolve(
    parseWorkflow(`${base}  - id: c
    dependsOn: [b, a]
    capabilities: [web.search]
    outputs: [x]
  - id: a
    capabilities: [web.search]
    outputs: [x]
  - id: b
    capabilities: [web.search]
    outputs: [x]
`),
    available,
  )
  assert.deepEqual(
    spec.steps.map((s) => s.id),
    ['a', 'b', 'c'],
  )
  assert.deepEqual(spec.steps[2]!.dependsOn, ['a', 'b'])
})

test('a direct Task is one implicit step, with or without an input', () => {
  const withInput = directTask(['repo.write'], true, available)
  assert.equal(withInput.steps.length, 1)
  assert.deepEqual(withInput.steps[0], { id: 'task', capabilities: ['repo.write'], inputs: { input: '$work.input' }, outputs: ['result'] })
  assert.equal('inputs' in directTask(['repo.write'], false, available).steps[0]!, false)
  assert.throws(() => directTask(['flying'], false, available), WorkflowError)
})

test('YAML errors and duplicate keys are refused', () => {
  assert.match(problems('steps: [')[0]!, /not valid YAML/)
  assert.match(problems(`${base}  - id: a\n    capabilities: [web.search]\n    capabilities: [web.search]\n    outputs: [x]\n`)[0]!, /not valid YAML/)
})

test('unknown fields, versions and step forms are refused', () => {
  assert.ok(problems(base.replace('system.workflow/v1', 'system.workflow/v2') + '  - id: a\n    capabilities: [web.search]\n    outputs: [x]\n').length)
  assert.ok(problems(`${base}  - id: a\n    capabilities: [web.search]\n    outputs: [x]\n    retries: 3\n`).length)
  assert.ok(problems(`${base}  - id: a\n    outputs: [x]\n`).length, 'a step needs one form')
  assert.ok(problems(`${base}  - id: Bad_Id\n    capabilities: [web.search]\n    outputs: [x]\n`).length)
  assert.ok(problems(`${base.replace('steps:\n', 'steps: []\n')}`).length, 'no steps')
})

test('duplicate steps, unknown and self dependencies are refused', () => {
  assert.deepEqual(
    problems(`${base}  - id: a\n    capabilities: [web.search]\n    outputs: [x]\n  - id: a\n    capabilities: [web.search]\n    outputs: [x]\n`),
    ['duplicate step a'],
  )
  assert.deepEqual(problems(`${base}  - id: a\n    dependsOn: [ghost]\n    capabilities: [web.search]\n    outputs: [x]\n`), [
    'step a depends on unknown step ghost',
  ])
  assert.deepEqual(problems(`${base}  - id: a\n    dependsOn: [a]\n    capabilities: [web.search]\n    outputs: [x]\n`), ['step a depends on itself'])
})

test('cycles are refused with their path', () => {
  const found = problems(
    `${base}  - id: a\n    dependsOn: [b]\n    capabilities: [web.search]\n    outputs: [x]\n  - id: b\n    dependsOn: [a]\n    capabilities: [web.search]\n    outputs: [x]\n`,
  )
  assert.deepEqual(found, ['cycle: a -> b -> a'])
})

test('a reference must name an output of a step this step depends on', () => {
  const two = (ref: string, dependsOn = '[a]') =>
    `${base}  - id: a\n    capabilities: [web.search]\n    outputs: [x]\n  - id: b\n    dependsOn: ${dependsOn}\n    capabilities: [web.search]\n    inputs:\n      in: ${ref}\n    outputs: [y]\n`
  assert.match(problems(two('$steps.a.missing'))[0]!, /step a has no output missing/)
  assert.match(problems(two('$steps.a.x', '[]'))[0]!, /does not depend on a/)
  assert.match(problems(two('$steps.ghost.x'))[0]!, /no step ghost/)
  assert.ok(problems(two('steps.a.x')).length, 'a reference starts with $')
})

test('capabilities no enabled Worker or verifier provides are refused before any Worker runs', () => {
  const none: AvailableCapabilities = { workers: new Set(), verifiers: new Set(), effects: new Set() }
  const found = problems(fixture('develop.yaml'), none)
  assert.deepEqual(found, [
    'step implement needs Worker capability repo.write, which no enabled Worker provides',
    'step implement needs Worker capability develop.implement, which no enabled Worker provides',
    'step implement needs Worker capability tier.standard, which no enabled Worker provides',
    'step satisfied-check needs verifier code.required-checks, which no enabled verifier provides',
    'step integrate.checks needs verifier code.required-checks, which no enabled verifier provides',
    'step integrate.publish needs effect git.publish, which no enabled effect provider offers',
  ])
})

test('accept must require verify steps it depends on, appear once, and come last', () => {
  const head = `${base}  - id: a\n    capabilities: [web.search]\n    outputs: [x]\n  - id: v\n    dependsOn: [a]\n    verify:\n      capability: research.citation-check\n      subject: $steps.a.x\n      criteria: c1\n`
  assert.match(problems(`${head}  - id: ok\n    dependsOn: [v]\n    accept:\n      requires: [a]\n`)[0]!, /a, which is not a verify step/)
  assert.match(problems(`${head}  - id: ok\n    dependsOn: [a]\n    accept:\n      requires: [v]\n`)[0]!, /does not depend on it/)
  assert.match(
    problems(
      `${head}  - id: ok\n    dependsOn: [v]\n    accept:\n      requires: [v]\n  - id: ok2\n    dependsOn: [v]\n    accept:\n      requires: [v]\n`,
    )[0]!,
    /at most one accept step/,
  )
  assert.match(
    problems(
      `${head}  - id: ok\n    dependsOn: [v]\n    accept:\n      requires: [v]\n  - id: after\n    dependsOn: [ok]\n    capabilities: [web.search]\n    outputs: [z]\n`,
    ).join(';'),
    /must be last/,
  )
})

test("a verify step's inputs are checked like a Worker step's: the slot must exist and its step be depended on", () => {
  const head = `${base}  - id: a\n    capabilities: [web.search]\n    outputs: [x]\n  - id: v\n    dependsOn: [a]\n    verify:\n      capability: research.citation-check\n      subject: $steps.a.x\n      criteria: c1\n`
  assert.doesNotThrow(() => resolve(parseWorkflow(`${head}      inputs:\n        report: $steps.a.x\n`), available))
  assert.match(problems(`${head}      inputs:\n        report: $steps.a.nope\n`).join(';'), /input report uses \$steps\.a\.nope: step a has no output nope/)
})

test('how dependsOn is written never changes the resolved spec', () => {
  const steps = (deps: string) =>
    `${base}  - id: a\n    capabilities: [web.search]\n    outputs: [x]\n  - id: b\n    capabilities: [web.search]\n    outputs: [x]\n  - id: c\n    dependsOn: ${deps}\n    capabilities: [web.search]\n    outputs: [x]\n`
  assert.deepEqual(resolve(parseWorkflow(steps('[b, a]')), available), resolve(parseWorkflow(steps('[a, b, a]')), available))
})

const withEffects = available
const publishing = (effect: string, dependsOn = '[checks]') => `${base}  - id: implement
    capabilities: [repo.write]
    outputs: [change]
  - id: checks
    dependsOn: [implement]
    verify:
      capability: code.required-checks
      subject: $steps.implement.change
      criteria: c1
  - id: publish
    dependsOn: ${dependsOn}
    effect:
${effect}
`

test('an effect step names its capability, exact subject and the verify steps that must pass first', () => {
  const spec = resolve(
    parseWorkflow(
      publishing('      capability: git.publish\n      subject: $steps.implement.change\n      requires: [checks]\n      params:\n        ready: false'),
    ),
    withEffects,
  )
  assert.deepEqual(
    spec.steps.map((s) => s.id),
    ['implement', 'checks', 'publish'],
  )
})

test('an effect step is refused when its provider is missing, its requirements are not verify steps it depends on, or it would publish another subject than was verified', () => {
  const ok = '      capability: git.publish\n      subject: $steps.implement.change\n      requires: [checks]'
  assert.deepEqual(problems(publishing(ok), { ...available, effects: new Set() }), [
    'step publish needs effect git.publish, which no enabled effect provider offers',
  ])
  assert.match(
    problems(publishing(ok.replace('requires: [checks]', 'requires: [implement]')), withEffects).join(';'),
    /publish requires implement, which is not a verify step/,
  )
  assert.match(problems(publishing(ok, '[implement]'), withEffects).join(';'), /publish requires checks, but does not depend on it/)
  assert.match(problems(publishing(ok.replace('requires: [checks]', 'requires: []')), withEffects).join(';'), /requires|too_small|>=1/i)
  const twoOutputs = publishing(ok)
    .replace('outputs: [change]', 'outputs: [change, notes]')
    .replace('subject: $steps.implement.change\n      requires', 'subject: $steps.implement.notes\n      requires')
  assert.match(problems(twoOutputs, withEffects).join(';'), /publish publishes \$steps\.implement\.notes, but checks verified \$steps\.implement\.change/)
})

/** Workflow files by name, as the CLI sends the files a Workflow uses. */
const files = (texts: Record<string, string>) => (name: string) => {
  const text = texts[name]
  if (text === undefined) throw new WorkflowError([`uses ${name}: no such file was given`])
  return text
}

const review = `schema: system.workflow/v1
id: review
version: 1
steps:
  - id: write
    capabilities: [web.search]
    inputs: { task: $work.input }
    outputs: [report]
  - id: check
    dependsOn: [write]
    verify: { capability: research.citation-check, subject: $steps.write.report, criteria: c1 }
`

test('a step that uses another Workflow is expanded in place, with namespaced step IDs, references and dependencies', () => {
  const outer = `${base}  - id: implement
    capabilities: [repo.write]
    inputs: { task: $work.input }
    outputs: [change]
  - id: second
    dependsOn: [implement]
    uses: review.yaml
    inputs: { input: $steps.implement.change }
    outputs: { report: $steps.write.report }
  - id: publish
    dependsOn: [second]
    effect: { capability: git.publish, subject: $steps.second.report, requires: [second.check] }
  - id: accept
    dependsOn: [publish]
    accept: { requires: [second.check] }
`
  const spec = resolve(parseWorkflow(outer), available, files({ 'review.yaml': review }))
  assert.deepEqual(
    spec.steps.map((s) => s.id),
    ['implement', 'second.write', 'second.check', 'publish', 'accept'],
  )
  assert.deepEqual(spec.steps[1], {
    id: 'second.write',
    dependsOn: ['implement'],
    capabilities: ['web.search'],
    inputs: { task: '$steps.implement.change' },
    outputs: ['report'],
  })
  assert.deepEqual(spec.steps[2], {
    id: 'second.check',
    dependsOn: ['second.write'],
    verify: { capability: 'research.citation-check', subject: '$steps.second.write.report', criteria: 'c1' },
  })
  assert.deepEqual(spec.steps[3], {
    id: 'publish',
    dependsOn: ['second.check', 'second.write'],
    effect: { capability: 'git.publish', subject: '$steps.second.write.report', requires: ['second.check'] },
  })
  // The same files give the same spec; a Workflow without `uses` resolves as before.
  assert.deepEqual(resolve(parseWorkflow(outer), available, files({ 'review.yaml': review })), spec)
  assert.deepEqual(resolve(parseWorkflow(review), available), resolve(parseWorkflow(review), available, files({})))
})

test('Sub-workflows: recursion, depth 4, a missing file, a dotted step ID are refused', () => {
  const using = (id: string, name: string) => `schema: system.workflow/v1
id: ${id}
version: 1
steps:
  - id: inner
    uses: ${name}
`
  const refused = (outer: string, texts: Record<string, string>) => {
    try {
      resolve(parseWorkflow(outer), available, files(texts))
    } catch (error) {
      assert.ok(error instanceof WorkflowError, String(error))
      return error.problems.join('; ')
    }
    assert.fail('expected the workflow to be refused')
  }
  assert.match(refused(using('a', 'b.yaml'), { 'b.yaml': using('b', 'a.yaml'), 'a.yaml': using('a', 'b.yaml') }), /recursion: a -> b -> a/)
  assert.match(refused(using('a', 'a.yaml'), { 'a.yaml': using('a', 'a.yaml') }), /recursion: a -> a/)
  // Three levels of uses are allowed; the fourth is refused.
  const chain = { 'l1.yaml': using('l1', 'l2.yaml'), 'l2.yaml': using('l2', 'l3.yaml'), 'l3.yaml': review }
  assert.deepEqual(
    resolve(parseWorkflow(using('top', 'l1.yaml')), available, files(chain)).steps.map((s) => s.id),
    ['inner.inner.inner.write', 'inner.inner.inner.check'],
  )
  assert.match(refused(using('top', 'l1.yaml'), { ...chain, 'l3.yaml': using('l3', 'l4.yaml'), 'l4.yaml': review }), /deeper than 3/)
  assert.match(refused(using('top', 'nope.yaml'), {}), /nope\.yaml/)
  assert.match(refused(`${base}  - id: a.b\n    capabilities: [web.search]\n    outputs: [x]\n`, {}), /a\.b/)
  assert.match(refused(`${base}  - id: s\n    uses: ../escape.yaml\n`, {}), /uses/)
})

test("i-3: a used Workflow's accept step is dropped at the join, at any depth, and one with approval: operator is refused naming it", () => {
  const using = (id: string, name: string, tail = '') => `schema: system.workflow/v1
id: ${id}
version: 1
steps:
  - id: inner
    uses: ${name}
${tail}`
  const acc = (extra = '') => `${review}  - id: accept\n    dependsOn: [check]\n    accept: { requires: [check]${extra} }\n`
  const ids = (outer: string, texts: Record<string, string>) => resolve(parseWorkflow(outer), available, files(texts)).steps.map((s) => s.id)
  assert.deepEqual(ids(using('top', 'acc.yaml'), { 'acc.yaml': acc() }), ['inner.write', 'inner.check'])
  assert.deepEqual(ids(using('top', 'acc.yaml'), { 'acc.yaml': acc(', inconclusive: fail') }), ['inner.write', 'inner.check'])
  // The using Workflow accepts on the joined verify step.
  const own = using('top', 'acc.yaml', '  - id: accept\n    dependsOn: [inner]\n    accept: { requires: [inner.check] }\n')
  assert.deepEqual(ids(own, { 'acc.yaml': acc() }), ['inner.write', 'inner.check', 'accept'])
  // Two levels down.
  assert.deepEqual(ids(using('top', 'l1.yaml'), { 'l1.yaml': using('l1', 'acc.yaml'), 'acc.yaml': acc() }), ['inner.inner.write', 'inner.inner.check'])
  const refusal = (outer: string, texts: Record<string, string>) => {
    try {
      ids(outer, texts)
    } catch (error) {
      assert.ok(error instanceof WorkflowError)
      return error.problems.join('; ')
    }
    return assert.fail('expected a refusal')
  }
  assert.match(refusal(using('top', 'acc.yaml'), { 'acc.yaml': acc(', approval: operator') }), /step inner uses acc\.yaml.*accept.*approval/)
  assert.match(refusal(using('top', 'l1.yaml'), { 'l1.yaml': using('l1', 'acc.yaml'), 'acc.yaml': acc(', approval: operator') }), /acc\.yaml.*accept/)
  // On its own the file keeps its accept step.
  assert.deepEqual(ids(acc(), {}), ['write', 'check', 'accept'])
})

test('retry names steps that fail and are tried again: the step itself or later verify steps; max is a small count', () => {
  const w = (retry: string) => `${base}  - id: a
    capabilities: [repo.write]
    outputs: [out]
    ${retry}
  - id: v
    dependsOn: [a]
    verify: { capability: code.required-checks, subject: $steps.a.out, criteria: c }
  - id: other
    capabilities: [repo.write]
    outputs: [out]
  - id: v2
    dependsOn: [other]
    verify: { capability: code.required-checks, subject: $steps.other.out, criteria: c }
  - id: v3
    dependsOn: [v]
    verify: { capability: code.required-checks, subject: $steps.a.out, criteria: c }
`
  assert.doesNotThrow(() => resolve(parseWorkflow(w('retry: { onFail: [v, a], max: 1 }')), available))
  assert.doesNotThrow(() => resolve(parseWorkflow(w('retry: { onFail: [v3], max: 1 }')), available))
  assert.match(problems(w('retry: { onFail: [nope], max: 1 }')).join(), /step a retry.onFail names nope, which is not a step/)
  assert.match(problems(w('retry: { onFail: [v2], max: 1 }')).join(), /step a retry.onFail names v2, which neither judges nor follows a/)
  assert.match(problems(w('retry: { onFail: [other], max: 1 }')).join(), /step a retry.onFail names other, which neither judges nor follows a/)
  assert.match(problems(w('retry: { onFail: [v], max: 0 }')).join(), /max/)
  assert.match(problems(w('retry: { onFail: [], max: 1 }')).join(), /onFail/)
})

test('retry.rerunUnchanged accepts true and preserves it in the resolved spec', () => {
  const yaml = `${base}  - id: implement
    capabilities: [repo.write]
    outputs: [change]
    retry: { onFail: [checks], max: 1, rerunUnchanged: true }
  - id: checks
    dependsOn: [implement]
    verify: { capability: code.required-checks, subject: $steps.implement.change, criteria: c }
`
  assert.doesNotThrow(() => resolve(parseWorkflow(yaml), available))
  const spec = resolve(parseWorkflow(yaml), available)
  const implement = spec.steps[0]!
  assert.deepEqual('retry' in implement && implement.retry, { onFail: ['checks'], max: 1, rerunUnchanged: true })
})

for (const flag of ['false', '1', '"true"']) {
  test(`retry.rerunUnchanged rejects ${flag}`, () => {
    const yaml = `${base}  - id: implement
    capabilities: [repo.write]
    outputs: [change]
    retry: { onFail: [checks], max: 1, rerunUnchanged: ${flag} }
  - id: checks
    dependsOn: [implement]
    verify: { capability: code.required-checks, subject: $steps.implement.change, criteria: c }
`
    assert.throws(() => parseWorkflow(yaml), WorkflowError)
  })
}

test('develop.yaml declares the retry on the checks of its Sub-workflow', () => {
  const spec = resolve(parseWorkflow(fixture('develop.yaml')), available, fixture)
  const implement = spec.steps.find((s) => s.id === 'implement')
  assert.deepEqual(implement && 'retry' in implement && implement.retry, { onFail: ['integrate.checks', 'integrate.publish'], max: 1, rerunUnchanged: true })
})

test("i-4: canary.yaml resolves to research.yaml's steps under `research` and an accept with inconclusive: fail", () => {
  const canary = parseWorkflow(fixture('canary.yaml'))
  assert.deepEqual(
    canary.steps.filter((s) => !('accept' in s)).map((s) => s.id),
    ['research'],
  )
  const steps = resolve(canary, available, fixture).steps as Record<string, any>[]
  const research = resolve(parseWorkflow(fixture('research.yaml')), available, fixture).steps as Record<string, any>[]
  assert.deepEqual(
    steps.map((s) => s.id),
    ['research.investigate', 'research.citations', 'accept'],
  )
  const investigate = steps.find((s) => s.id === 'research.investigate')
  assert.deepEqual(investigate?.capabilities, research.find((s) => s.id === 'investigate')?.capabilities)
  assert.deepEqual(investigate?.retry, { onFail: ['research.investigate', 'research.citations'], max: 1 })
  assert.equal(steps.find((s) => s.id === 'research.citations')?.verify.criteria, 'citations-v5')
  assert.deepEqual(steps.find((s) => s.id === 'accept')?.accept, { requires: ['research.citations'], inconclusive: 'fail' })
})

test('maintain.yaml declares the retry with rerunUnchanged on its implement step', () => {
  const caps = { ...available, workers: new Set([...available.workers, 'tier.economy']) }
  const spec = resolve(parseWorkflow(fixture('maintain.yaml')), caps, fixture)
  const implement = spec.steps.find((s) => s.id === 'implement')
  assert.deepEqual(implement && 'retry' in implement && implement.retry, { onFail: ['integrate.checks', 'integrate.publish'], max: 1, rerunUnchanged: true })
})

test('every shipped Workflow with a repo.write step judged by checks declares the retry on those checks', () => {
  const caps = { ...available, workers: new Set([...available.workers, 'tier.economy']) }
  let judged = 0
  for (const file of readdirSync(join(repo, 'packages', 'workflows')).filter(
    (f) => f !== 'merge.yaml' && f.endsWith('.yaml') && fixture(f).includes('uses: integrate.yaml'),
  )) {
    const steps = resolve(parseWorkflow(fixture(file)), caps, fixture).steps as Record<string, any>[]
    for (const step of steps.filter((s) => s.capabilities?.includes('repo.write') && s.outputs?.includes('change'))) {
      const checks = steps.filter((s) => s.id.endsWith('integrate.checks') && s.verify?.subject === `$steps.${step.id}.change`).map((s) => s.id)
      if (!checks.length) continue
      judged++
      for (const id of checks) assert.ok(step.retry?.onFail.includes(id), `${file}: ${step.id} must retry on ${id}`)
    }
  }
  assert.ok(judged >= 2, String(judged))
})

test('retry.onFail may name an effect step that follows the Worker', () => {
  const yaml = publishing('      capability: git.publish\n      subject: $steps.implement.change\n      requires: [checks]').replace(
    'outputs: [change]',
    'outputs: [change]\n    retry: { onFail: [publish], max: 1 }',
  )
  assert.doesNotThrow(() => resolve(parseWorkflow(yaml), available))
})

test('retry.onFail refuses an effect that does not follow the Worker', () => {
  const yaml =
    publishing('      capability: git.publish\n      subject: $steps.implement.change\n      requires: [checks]') +
    `  - id: unrelated
    capabilities: [repo.write]
    outputs: [change]
    retry: { onFail: [publish], max: 1 }
`
  assert.match(problems(yaml).join(), /step unrelated retry.onFail names publish, which neither judges nor follows unrelated/)
  assert.match(problems(yaml.replace('onFail: [publish]', 'onFail: [ghost]')).join(), /retry.onFail names ghost, which is not a step/)
})

for (const file of ['develop.yaml', 'maintain.yaml']) {
  test(`${file} declares publish in implement retry.onFail and validates`, () => {
    const caps = { ...available, workers: new Set([...available.workers, 'tier.economy']) }
    const spec = resolve(parseWorkflow(fixture(file)), caps, fixture)
    const implement = spec.steps.find((s) => s.id === 'implement')
    assert.ok(implement && 'retry' in implement && implement.retry?.onFail.includes('integrate.publish'))
  })
}

test('a step with `prefer` is refused at admission naming the field', () => {
  const yaml = `${base}  - id: a
    capabilities: [web.search]
    prefer: research.web
    outputs: [x]
`
  assert.throws(
    () => parseWorkflow(yaml),
    (error: Error) => error instanceof WorkflowError && /prefer/.test(error.message),
  )
})

const OPTIONAL = `${base}  - id: implement
    capabilities: [repo.write]
    outputs: [change]
    optionalOutputs: [satisfied]
  - id: only
    dependsOn: [implement]
    when: $steps.implement.satisfied
    verify: { capability: code.required-checks, subject: $work.input, criteria: repo-checks-v1, inputs: { tests: $steps.implement.satisfied } }
`

test('an optional output is read only by a step that runs only when it exists; `when` and `unless` name one', () => {
  assert.deepEqual(
    resolve(parseWorkflow(OPTIONAL), available).steps.map((s) => s.id),
    ['implement', 'only'],
  )
  assert.deepEqual(problems(OPTIONAL.replace('    when: $steps.implement.satisfied\n', '')), [
    'step only input tests uses $steps.implement.satisfied: an optional output is read only by a step with `when` naming it',
  ])
  assert.deepEqual(problems(OPTIONAL.replace('when: $steps.implement.satisfied', 'when: $steps.implement.change')), [
    'step only when $steps.implement.change: step implement has no optional output change',
    'step only input tests uses $steps.implement.satisfied: an optional output is read only by a step with `when` naming it',
  ])
  assert.deepEqual(
    problems(OPTIONAL.replace('    when: $steps.implement.satisfied\n', '    when: $steps.implement.satisfied\n    unless: $steps.implement.satisfied\n')),
    ['step only has both when and unless'],
  )
  assert.deepEqual(problems(OPTIONAL.replace('    dependsOn: [implement]\n', '')), [
    'step only when $steps.implement.satisfied, but does not depend on implement',
    'step only input tests uses $steps.implement.satisfied, but does not depend on implement',
  ])
  assert.ok(problems(OPTIONAL.replace('optionalOutputs: [satisfied]', 'optionalOutputs: [change]')).includes('step implement names an output twice'))
})

test("a using step's `when` or `unless` applies to every step of its Sub-workflow; develop.yaml names satisfied once", () => {
  const spec = resolve(parseWorkflow(fixture('develop.yaml')), available, fixture)
  const by = (id: string) => spec.steps.find((s) => s.id === id) as { when?: string; unless?: string }
  assert.deepEqual(
    ['satisfied-check', 'integrate.checks', 'integrate.publish', 'accept'].map((id) => [by(id).when, by(id).unless]),
    [
      ['$steps.implement.satisfied', undefined],
      [undefined, '$steps.implement.satisfied'],
      [undefined, '$steps.implement.satisfied'],
      [undefined, '$steps.implement.satisfied'],
    ],
  )
  const implement = spec.steps.find((s) => s.id === 'implement') as { outputs: string[]; optionalOutputs?: string[] }
  assert.deepEqual([implement.outputs, implement.optionalOutputs], [['change'], ['satisfied']])
})

test('checks.yaml pins repo-checks-v2, which the running release (639d336) and later know', () => {
  assert.match(fixture('checks.yaml'), /criteria: repo-checks-v2\s*$/m)
})

test('develop.yaml implement instructions carry the review, bug-fix, risk, refactor and compatibility rules within 8 KiB', () => {
  const spec = resolve(parseWorkflow(fixture('develop.yaml')), available, fixture)
  const implement = spec.steps.find((s) => s.id === 'implement') as { instructions?: string }
  const text = (implement.instructions ?? '').replace(/\s+/g, ' ')
  assert.ok(Buffer.byteLength(text) < 8 * 1024, 'under the 8 KiB limit')
  for (const part of [
    /read the whole diff/i,
    /__pycache__/,
    /bug fix starts with a test that reproduces/i,
    /reopened step.*Host restart.*second repository/is,
    /maintain\.yaml/,
    /compatibility layer only when the Task asks.*removes it/is,
  ]) {
    assert.match(text, part)
  }
  assert.match(text, /tests of the files you change and the tests you write.*build.*typecheck.*checks step/i, 'focused tests, build and typecheck')
  assert.doesNotMatch(text, /run the repository's checks/i, 'no full checks inside implement')
})

test('develop.yaml implement reads the files a context pack names first, widens only when needed and reports a wrong pack (fl-2)', () => {
  const spec = resolve(parseWorkflow(fixture('develop.yaml')), available, fixture)
  const implement = spec.steps.find((s) => s.id === 'implement') as { instructions?: string }
  const text = (implement.instructions ?? '').replace(/\s+/g, ' ')
  assert.match(text, /Files to change and why/)
  assert.match(text, /read the files it names first.*widen only when they are not enough/i)
  assert.match(text, /pack is wrong.*say so in (your|the) result/i)
  assert.match(text, /without (these|the) headings.*as (before|usual)|no headings.*as (before|usual)/i, 'a Task without the headings works as before')
})

for (const file of ['develop.yaml', 'maintain.yaml']) {
  test(`${file} implement tells the Worker to run the Preflight against its base when the repository marks checks \`preflight: true\``, () => {
    const caps = { ...available, workers: new Set([...available.workers, 'tier.economy']) }
    const spec = resolve(parseWorkflow(fixture(file)), caps, fixture)
    const implement = spec.steps.find((s) => s.id === 'implement') as { instructions?: string }
    const text = (implement.instructions ?? '').replace(/\s+/g, ' ')
    assert.match(text, /system checks preflight --base <base>/)
    assert.doesNotMatch(text, /docs\.py/)
    assert.match(text, /Docs-Unchanged: <path>/)
    assert.doesNotMatch(text, /docs-waivers/)
    assert.match(text, /\(`preflight: true`\)/)
    assert.match(text, /working directory starts from commit/)
  })
}

const tail = `schema: system.workflow/v1
id: tail
version: 1
steps:
  - id: checks
    verify: { capability: code.required-checks, subject: $work.input, criteria: "checks on $with.event", event: $with.event }
  - id: publish
    dependsOn: [checks]
    effect: { capability: git.publish, subject: $work.input, requires: [checks], params: { merge: $with.merge, note: x } }
`

const withTail = (using: string) => `${base}  - id: implement
    capabilities: [repo.write]
    inputs: { task: $work.input }
    outputs: [change]
  - id: integrate
    dependsOn: [implement]
    uses: tail.yaml
    inputs: { input: $steps.implement.change }
${using}`

test('a uses step passes `with` values that the Sub-workflow reads as $with.<name>', () => {
  const spec = resolve(parseWorkflow(withTail('    with: { event: merge_group, merge: true }\n')), available, files({ 'tail.yaml': tail }))
  const checks = spec.steps.find((s) => s.id === 'integrate.checks') as { verify: { event: string; criteria: string } }
  assert.equal(checks.verify.event, 'merge_group')
  assert.equal(checks.verify.criteria, 'checks on merge_group')
  const publish = spec.steps.find((s) => s.id === 'integrate.publish') as { effect: { params: unknown } }
  assert.deepEqual(publish.effect.params, { merge: true, note: 'x' })
})

test('an unknown $with name, an unused `with` key and a bad event are refused naming both', () => {
  const run = (using: string, text = tail) => {
    try {
      resolve(parseWorkflow(withTail(using)), available, files({ 'tail.yaml': text }))
    } catch (e) {
      assert.ok(e instanceof WorkflowError)
      return e.problems.join(';')
    }
    return ''
  }
  assert.match(run('    with: { event: merge_group }\n'), /integrate uses tail\.yaml: \$with\.merge is not given by the using step/)
  assert.match(run('    with: { event: merge_group, merge: true, extra: 1 }\n'), /integrate passes with\.extra, which tail\.yaml does not read/)
  assert.match(run('    with: { event: nope, merge: true }\n'), /integrate\.checks|event/)
  assert.match(run('    with: { event: merge_group, merge: true }\n', tail.replace('$with.merge', '$with.other')), /\$with\.other/)
})

test('a top-level Workflow cannot read $with', () => {
  assert.match(
    problems(`${base}  - id: v\n    verify: { capability: code.required-checks, subject: $work.input, criteria: "c on $with.event" }\n`).join(';'),
    /\$with\.event/,
  )
})

const fileInstructions = (instructions: string) => `schema: system.workflow/v1
id: fi
version: 1
steps:
  - id: write
    capabilities: [web.search]
    outputs: [report]
    instructions: ${instructions}
`

test('instructions: { file } is read through the files and pinned in the spec; a missing file or a path out of the directory refuses admission (ADR-0027)', () => {
  const spec = resolve(parseWorkflow(fileInstructions('{ file: prompts/x.md }')), available, files({ 'prompts/x.md': 'Say hi.\n' }))
  assert.equal((spec.steps[0] as { instructions?: string }).instructions, 'Say hi.\n')
  assert.throws(() => resolve(parseWorkflow(fileInstructions('{ file: x.md }')), available, files({})), /x\.md/)
  assert.throws(() => resolve(parseWorkflow(fileInstructions('{ file: x.md }')), available), /x\.md/)
  assert.throws(() => parseWorkflow(fileInstructions('{ file: ../x.md }')), /file/)
  assert.throws(() => resolve(parseWorkflow(fileInstructions('{ file: x.md }')), available, files({ 'x.md': '' })), /x\.md/)
})

test('research-lanes.yaml compiles: the two lanes name each other and accept requires the three checks', () => {
  const lanes = {
    workers: new Set(['research.lane', 'research.synthesis', 'web.search', 'tier.standard', 'tier.frontier']),
    verifiers: new Set(['research.citation-check']),
    effects: new Set<string>(),
  }
  const spec = resolve(parseWorkflow(fixture('research-lanes.yaml')), lanes)
  assert.deepEqual(
    spec.steps.map((s) => s.id),
    ['lane-a', 'citations-a', 'lane-b', 'citations-b', 'synthesis', 'citations', 'accept'],
  )
  const step = (id: string) => spec.steps.find((s) => s.id === id)
  const lane = (id: string) => {
    const s = step(id)
    assert.ok(s && isWorkerStep(s), id)
    return s
  }
  const accept = step('accept')
  assert.ok(accept && isAcceptStep(accept))
  assert.deepEqual(lane('lane-a').preferOtherProvider, ['lane-b'])
  assert.deepEqual(lane('lane-b').preferOtherProvider, ['lane-a'])
  assert.deepEqual([...accept.accept.requires].sort(), ['citations', 'citations-a', 'citations-b'])
})

test('review.yaml compiles: each finding step names the other three and synthesis follows the four on the frontier tier', () => {
  const roles = {
    workers: new Set(['critique.finding', 'critique.synthesis', 'repo.read', 'tier.standard', 'tier.frontier']),
    verifiers: new Set<string>(),
    effects: new Set<string>(),
  }
  const spec = resolve(parseWorkflow(fixture('review.yaml')), roles)
  assert.deepEqual(
    spec.steps.map((s) => s.id),
    ['find-correctness', 'find-design', 'find-tests', 'find-risk', 'synthesis'],
  )
  const step = (id: string) => {
    const s = spec.steps.find((s) => s.id === id)
    assert.ok(s && isWorkerStep(s), id)
    return s
  }
  const finds = ['find-correctness', 'find-design', 'find-tests', 'find-risk']
  for (const id of finds) assert.deepEqual([...(step(id).preferOtherProvider ?? [])].sort(), finds.filter((f) => f !== id).sort(), id)
  const synthesis = step('synthesis')
  assert.deepEqual([...(synthesis.dependsOn ?? [])].sort(), finds.slice().sort())
  assert.ok(synthesis.capabilities.includes('tier.frontier'))
})

test("i-9: develop, maintain and merge resolve to the same steps with integrate.yaml's accept dropped; alone it accepts on its checks", () => {
  const caps = { ...available, workers: new Set([...available.workers, 'tier.economy']) }
  for (const file of ['develop.yaml', 'maintain.yaml', 'merge.yaml']) {
    const steps = resolve(parseWorkflow(fixture(file)), caps, fixture).steps.map((s) => s.id)
    assert.deepEqual(
      steps.filter((id) => id.startsWith('integrate')),
      ['integrate.checks', 'integrate.publish'],
      file,
    )
    assert.equal(steps.filter((id) => id === 'accept').length, 1, file)
    assert.ok(!steps.includes('integrate.accept'), file)
  }
  const alone = resolve(parseWorkflow(fixture('integrate.yaml')), available, fixture).steps as Record<string, any>[]
  assert.deepEqual(
    alone.map((s) => s.id),
    ['checks', 'publish', 'accept'],
  )
  assert.equal(alone[0]!.verify.event, undefined, 'alone, the verifier runs its default event: pull_request')
  assert.deepEqual(alone[2]!.accept.requires, ['checks'])
})
