/** The next-move decision at the points a Host could have stopped: states the controller tests cannot reach without killing it. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fold, nextMove, recordSchema, type Admitted, type WorkEvent, type WorkRecord } from '../src/record.ts'
import { parseWorkflow, workflows } from '../src/workflows.ts'

const at = '2026-12-19T00:00:00.000Z'
const BASE = 'a'.repeat(40)
const CANDIDATE = 'c'.repeat(40)
const base = { repository: '/repo', commit: BASE, tree: 'b'.repeat(40) }
const change = { repository: '/repo', commit: CANDIDATE, tree: 'd'.repeat(40), parent: BASE }
const check = { name: 'check', run: 'node --test', timeoutSeconds: 60 }

const admitted: Admitted = { type: 'admitted', at, key: 'k', request: 'r', workflow: workflows.development!, repository: '/repo', base, task: 'sha256:task', check }
const dispatched = (step: string): Later => ({ type: 'dispatched', at, step, attempt: `w.${step}.1`, ...(step === 'implement' ? { worker: 'claude-code/1' } : {}) })
const observed: Later = { type: 'observed', at, step: 'implement', attempt: 'w.implement.1', status: 'succeeded', change }
const verified = (verdict: 'pass' | 'fail'): Later => ({
  type: 'verified',
  at,
  step: 'check',
  attempt: 'w.check.1',
  verdict,
  subject: CANDIDATE,
  name: 'check',
  run: 'node --test',
  exitCode: verdict === 'pass' ? 0 : 1,
  signal: null,
  timedOut: false,
  durationMs: 10,
})
const integrated: Later = { type: 'integrated', at, branch: 'system/w', commit: CANDIDATE }

type Later = Exclude<WorkEvent, Admitted>
const work = (...events: Later[]): WorkRecord => ({ id: 'w', events: [admitted, ...events] })
const move = (...events: Later[]) => nextMove(fold(work(...events)))

test('each point of a development Work has exactly one next move', () => {
  // The step carries what its Workflow says of it, for the Worker.
  const instructions = workflows.development!.steps[0]!.kind === 'worker' ? workflows.development!.steps[0]!.instructions : undefined
  assert.match(instructions ?? '', /^Write the test first/)
  const implement = { kind: 'worker', step: 'implement', capabilities: ['develop.implement'], instructions }
  assert.deepEqual(move(), { ...implement, attempt: 'w.implement.1', tried: [] })
  // A Worker that was out of quota leaves the step open for another one; any other failure ends the Work.
  const away: Later = { type: 'observed', at, step: 'implement', attempt: 'w.implement.1', status: 'failed', reason: 'out of quota', unavailable: 'quota' }
  assert.deepEqual(move(dispatched('implement'), away), { ...implement, attempt: 'w.implement.2', tried: ['claude-code/1'] })
  assert.deepEqual(move(dispatched('implement'), { ...away, unavailable: undefined }), { kind: 'finish', status: 'failed', reason: 'step implement failed: out of quota' })
  assert.deepEqual(move(dispatched('implement')), { kind: 'wait', step: 'implement' })
  assert.deepEqual(move(dispatched('implement'), observed), { kind: 'check', step: 'check', attempt: 'w.check.1', subject: change })
  assert.deepEqual(move(dispatched('implement'), observed, dispatched('check')), { kind: 'wait', step: 'check' })
  const checked = [dispatched('implement'), observed, dispatched('check'), verified('pass')]
  assert.deepEqual(move(...checked), { kind: 'integrate', candidate: change })
  assert.deepEqual(move(...checked, integrated), { kind: 'finish', status: 'succeeded' })
  assert.deepEqual(move(...checked, integrated, { type: 'terminal', at, status: 'succeeded' }), { kind: 'none' })
})

test('an Attempt the Host stopped under ends the Work, whichever step it was in, and a lost Check leaves no Verdict', () => {
  assert.deepEqual(move(dispatched('implement'), { type: 'attempt-lost', at, step: 'implement', attempt: 'w.implement.1' }), {
    kind: 'finish',
    status: 'failed',
    reason: 'the Host stopped while the Attempt was running',
  })
  const lost = work(dispatched('implement'), observed, dispatched('check'), { type: 'attempt-lost', at, step: 'check', attempt: 'w.check.1' })
  assert.deepEqual(nextMove(fold(lost)), { kind: 'finish', status: 'failed', reason: 'the Check gave no Verdict: the Host stopped while the Attempt was running' })
  assert.equal(fold(lost).view.check, undefined)
  assert.equal(fold(lost).view.steps[1]!.attempts[0]!.status, 'lost')
})

test('a Workflow file is refused for a field the schema lacks, a key written twice, or a name that is not its id', () => {
  const text = 'id: one\nversion: 1\ntask:\n  title: { kind: line, required: true }\nsteps:\n  - id: a\n    kind: worker\n    capability: x.y\n    instructions: |\n      Do it.\n'
  assert.deepEqual(parseWorkflow(text, '/w/one.yml'), { id: 'one', version: 1, task: { title: { kind: 'line', required: true } }, steps: [{ id: 'a', kind: 'worker', capability: 'x.y', instructions: 'Do it.\n' }] })
  assert.throws(() => parseWorkflow(`${text}colour: red\n`, '/w/one.yml'), /\/w\/one\.yml[^]*colour/)
  assert.throws(() => parseWorkflow(`${text}version: 2\n`, '/w/one.yml'), /\/w\/one\.yml[^]*unique/)
  assert.throws(() => parseWorkflow(text, '/w/two.yml'), /\/w\/two\.yml holds the id one/)
  assert.deepEqual(Object.keys(workflows), ['brainstorm', 'development', 'review'], 'the Workflows distributed with the Host are the files of the package')
})

test('a prose record carries outputs and ordered reads, then finishes without integration', () => {
  const first = { type: 'admitted', at, key: 'p', request: 'p', workflow: workflows.brainstorm, task: 'task' }
  const record = recordSchema.parse({ id: 'w', events: [first] })
  for (const step of ['idea-a', 'idea-b', 'synthesis']) {
    const state = fold(record)
    const move = nextMove(state)
    assert.equal(move.kind, 'worker')
    if (move.kind !== 'worker') throw new Error('expected Worker move')
    assert.equal(move.produces, 'text')
    assert.deepEqual(move.inputs, step === 'synthesis' ? [{ step: 'idea-a', output: 'output-idea-a' }, { step: 'idea-b', output: 'output-idea-b' }] : [])
    assert.equal(state.view.result, undefined)
    record.events.push(dispatched(step), { type: 'observed', at, step, attempt: `w.${step}.1`, status: 'succeeded', output: `output-${step}` })
  }
  const state = fold(record)
  for (const field of ['repository', 'base', 'candidate', 'check']) assert.equal(field in state.view, false)
  assert.deepEqual(state.view.integration, { state: 'none' })
  assert.equal(state.view.result, 'output-synthesis')
  assert.deepEqual(state.view.steps.map((step) => step.attempts[0]!.output), ['output-idea-a', 'output-idea-b', 'output-synthesis'])
  assert.deepEqual(nextMove(state), { kind: 'finish', status: 'succeeded' })
  assert.equal(fold(recordSchema.parse({ id: 'w', events: [admitted] })).view.project, undefined, 'records without a Project still read')
})

test('admission records require repository, base and Check together', () => {
  for (const fields of [[], ['repository'], ['base'], ['check'], ['repository', 'base'], ['repository', 'check'], ['base', 'check'], ['repository', 'base', 'check']]) {
    const { repository, base, check, ...rest } = admitted
    const parsed = recordSchema.safeParse({ id: 'w', events: [{ ...rest, ...Object.fromEntries(fields.map((field) => [field, admitted[field as keyof Admitted]])) }] })
    assert.equal(parsed.success, fields.length === 0 || fields.length === 3, fields.join(', '))
  }
})

test('prose Workflows refuse mixed steps and reads that are not unique earlier texts', () => {
  const a = { id: 'a', kind: 'worker', capability: 'idea', produces: 'text' }
  const b = { ...a, id: 'b', reads: ['a'] }
  const parse = (steps: unknown[]) => parseWorkflow(JSON.stringify({ id: 'prose', version: 1, task: { title: { kind: 'line', required: true } }, steps }), 'prose.yml')
  assert.deepEqual(parse([a, b]).steps, [a, b])
  assert.equal(parse([{ ...a, produces: 'change' }]).steps.length, 1, 'produces: change is explicit development behaviour')
  for (const steps of [[a, { id: 'check', kind: 'check' }], [a, { ...b, produces: 'change' }], [{ ...a, produces: 'change', reads: [] }]]) {
    assert.throws(() => parse(steps), /mix/i)
  }
  for (const reads of [['b'], ['missing'], ['a', 'a']]) assert.throws(() => parse([a, { ...b, reads }]), /reads/i)
  assert.throws(() => parse([{ ...a, reads: ['b'] }, b]), /reads/i)
  assert.throws(() => parse([a, { ...a, reads: ['a'] }]), /reads/i, 'a step cannot read itself even if its id also appeared earlier')
})

test('only a step that produces a text reads a repository', () => {
  const parse = (step: unknown) => parseWorkflow(JSON.stringify({ id: 'read', version: 1, task: { title: { kind: 'line', required: true } }, steps: [step] }), 'read.yml')
  assert.equal(parse({ id: 'a', kind: 'worker', capability: 'x', produces: 'text', repository: 'read' }).steps.length, 1)
  for (const produces of [{ produces: 'change' }, {}]) assert.throws(() => parse({ id: 'a', kind: 'worker', capability: 'x', ...produces, repository: 'read' }), /read\.yml[^]*produces a text[^]*steps\[0\]\.repository/)
})

test('Workflow Task declarations are required and refuse unknown kinds, duplicate criteria and prose criteria by filename', () => {
  const task = { title: { kind: 'line', required: true }, acceptance: { kind: 'criteria', required: true } }
  const parse = (task: unknown, text = false) => parseWorkflow(JSON.stringify({ id: 'task', version: 1, task, steps: [{ id: 'a', kind: 'worker', capability: 'a', ...(text ? { produces: 'text' } : {}) }] }), '/w/task.yml')
  for (const bad of [undefined, {}, { title: { kind: 'text', required: true } }, { title: { kind: 'line' } }, { ...task, extra: { kind: 'unknown' } }, { ...task, other: { kind: 'criteria' } }]) {
    assert.throws(() => parse(bad), /\/w\/task.yml/)
  }
  assert.throws(() => parse(task, true), /\/w\/task.yml/)
  assert.deepEqual(parse(task).task, task)
})
