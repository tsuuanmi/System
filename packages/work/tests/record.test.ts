/** The next-move decision at the points a Host could have stopped: states the controller tests cannot reach without killing it. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  fold,
  laterEvent,
  nextMove,
  nextMoves,
  readySince,
  recordSchema,
  storedRecordSchema,
  storedReport,
  workflowSchema,
  type Admitted,
  type WorkEvent,
  type WorkRecord,
} from '../src/record.ts'
import { expandPools, parseWorkflow, withRounds, workflows } from '../src/workflows.ts'
import { sharedText } from '../src/shared.ts'
import { failureClass } from '../src/report.ts'
import { currentName, currentNames, isProgram } from '../src/names.ts'

const at = '2026-12-19T00:00:00.000Z'
const BASE = 'a'.repeat(40)
const CANDIDATE = 'c'.repeat(40)
const base = { repository: '/repo', commit: BASE, tree: 'b'.repeat(40) }
const change = { repository: '/repo', commit: CANDIDATE, tree: 'd'.repeat(40), parent: BASE }
const check = { name: 'check', run: 'node --test', timeoutSeconds: 60 }

const admitted: Admitted = {
  type: 'admitted',
  at,
  key: 'k',
  request: 'r',
  workflow: expandPools(workflows.development!, () => []),
  repository: '/repo',
  base,
  task: 'sha256:task',
  check,
}
const dispatched = (step: string): Extract<Later, { type: 'dispatched' }> => ({
  type: 'dispatched',
  at,
  step,
  attempt: `w.${step}.1`,
  ...(step === 'implement' ? { worker: 'claude-code/1' } : {}),
})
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

/** A Work that reviews its own change, up to its first repair: the review names one important finding. */
const inRounds: Admitted = { ...admitted, workflow: withRounds(workflows.development!, admitted.workflow), destination: { remote: 'origin', base: 'dev' } }
const onPullRequest = [
  dispatched('implement'),
  observed,
  dispatched('check'),
  verified('pass'),
  integrated,
  {
    type: 'published',
    at,
    step: 'implement',
    outcome: 'opened',
    commit: CANDIDATE,
    number: 7,
    url: 'https://github.com/o/r/pull/7',
    repository: 'o/r',
    evidence: 'sha256:evidence',
    writers: ['claude-code/1'],
  },
] satisfies Later[]
const reviewed = [
  ...onPullRequest,
  dispatched('review'),
  { type: 'observed', at, step: 'review', attempt: 'w.review.1', status: 'succeeded', output: 'sha256:review', findings: { important: 1 } },
  {
    type: 'published',
    at,
    step: 'review',
    outcome: 'found',
    commit: CANDIDATE,
    number: 7,
    url: 'https://github.com/o/r/pull/7',
    repository: 'o/r',
    comment: 'https://github.com/o/r/pull/7#c',
  },
] satisfies Later[]
const roundsRecord = (...events: Later[]): WorkRecord => ({ id: 'w', events: [inRounds, ...events] })

test('each point of a development Work has exactly one next move', () => {
  // The step carries what its Workflow says of it, for the Worker.
  const { instructions, skills } = workflows.development!.steps[0] as { instructions: string; skills: string[] }
  assert.match(instructions, /^Write the test first/m)
  const implement = { kind: 'worker', step: 'implement', capabilities: ['develop.implement'], instructions, skills }
  assert.deepEqual(move(), { ...implement, attempt: 'w.implement.1', tried: [] })
  const { workflow } = admitted
  const earlier: WorkRecord = {
    id: 'w',
    events: [
      {
        ...admitted,
        workflow: {
          ...workflow,
          version: 12,
          steps: workflow.steps.map((step) => (step.id === 'implement' ? { ...step, instructions: 'As version 12 asked.' } : step)),
        },
      },
    ],
  }
  assert.deepEqual(
    nextMove(fold(earlier)),
    { ...implement, instructions: 'As version 12 asked.', attempt: 'w.implement.1', tried: [] },
    'a Work admitted under an earlier version goes on with the text it pinned',
  )
  // A Worker that was out of quota leaves the step open, for another one or for itself once more; any other failure ends the Work.
  const away: Later = { type: 'observed', at, step: 'implement', attempt: 'w.implement.1', status: 'failed', reason: 'out of quota', unavailable: 'quota' }
  assert.deepEqual(move(dispatched('implement'), away), { ...implement, attempt: 'w.implement.2', tried: [] })
  assert.deepEqual(move(dispatched('implement'), { ...away, unavailable: undefined }), {
    kind: 'finish',
    status: 'failed',
    reason: 'step implement failed: out of quota',
  })
  assert.deepEqual(move(dispatched('implement')), { kind: 'wait', step: 'implement' })
  assert.deepEqual(move(dispatched('implement'), observed), { kind: 'check', step: 'check', attempt: 'w.check.1', subject: change })
  assert.deepEqual(move(dispatched('implement'), observed, dispatched('check')), { kind: 'wait', step: 'check' })
  const checked = [dispatched('implement'), observed, dispatched('check'), verified('pass')]
  assert.deepEqual(move(...checked), { kind: 'integrate', candidate: change })
  assert.deepEqual(move(...checked, integrated), { kind: 'finish', status: 'succeeded' })
  assert.deepEqual(move(...checked, integrated, { type: 'terminal', at, status: 'succeeded' }), { kind: 'none' })
  // A Check that a signal ended has an exit status only, which the reason of its Attempt says in words.
  const failedWith = (exitCode: number) =>
    fold(work(dispatched('implement'), observed, dispatched('check'), { ...verified('fail'), exitCode } as Later)).view.steps.at(-1)!.attempts[0]!.reason
  assert.deepEqual([1, 137, 143].map(failedWith), [
    'exit status 1',
    'exit status 137, as of a command ended by SIGKILL',
    'exit status 143, as of a command ended by SIGTERM',
  ])
})

test('a stop of the Host opens each step once, keeps the Check subject, and leaves no Verdict', async (t) => {
  for (const step of ['implement', 'check']) {
    const prefix = step === 'check' ? [dispatched('implement'), observed] : []
    const { instructions, skills } = workflows.development!.steps[0] as { instructions: string; skills: string[] }
    const expected =
      step === 'check'
        ? { kind: 'check', step, attempt: 'w.check.2', subject: change }
        : { kind: 'worker', step, capabilities: ['develop.implement'], instructions, skills, attempt: 'w.implement.2', tried: ['claude-code/1'] }
    const ended = (status: 'lost' | 'cancelled', number: number): Later =>
      status === 'lost'
        ? { type: 'attempt-lost', at, step, attempt: `w.${step}.${number}` }
        : { type: 'observed', at, step, attempt: `w.${step}.${number}`, status, reason: 'the Worker was stopped' }
    for (const first of ['lost', 'cancelled'] as const)
      await t.test(`${step}: ${first}`, () => {
        const events = [...prefix, dispatched(step), ended(first, 1)]
        const state = fold(work(...events))
        assert.equal(state.view.status, 'running')
        assert.equal(state.view.steps.find((one) => one.id === step)!.state, 'pending')
        assert.equal(state.view.steps.find((one) => one.id === step)!.attempts[0]!.status, first)
        assert.equal(state.view.check, undefined)
        assert.deepEqual(nextMove(state), expected)
        if (step === 'implement') {
          const { candidate, steps } = fold(work(dispatched(step), { ...ended(first, 1), change, reason: 'why' } as Later)).view
          const { change: kept, reason } = steps[0]!.attempts[0]!
          assert.deepEqual(
            [candidate, kept, reason],
            [undefined, change, first === 'lost' ? 'the Host stopped while the Attempt was running; why' : 'why'],
            'a kept change is on its Attempt and never the candidate',
          )
        }
        // A terminal event on a stored Work still decides, even if its step could reopen.
        assert.deepEqual(move(...events, { type: 'terminal', at, status: 'failed', reason: 'recorded failure' }), { kind: 'none' })
        const second: Later = { ...dispatched(step), attempt: `w.${step}.2`, ...(step === 'implement' ? { worker: 'claude-code/2' } : {}) }
        for (const status of ['lost', 'cancelled'] as const) {
          const why = status === 'lost' ? 'the Host stopped while the Attempt was running' : 'the Worker was stopped'
          const reason = step === 'check' ? `the Check gave no Verdict: ${why}` : status === 'lost' ? why : `step implement failed: ${why}`
          assert.deepEqual(move(...events, second, ended(status, 2)), { kind: 'finish', status: 'failed', reason })
        }
        const failed: Later = { type: 'observed', at, step, attempt: `w.${step}.2`, status: 'failed', reason: 'ordinary failure' }
        const reason = step === 'check' ? 'the Check gave no Verdict: ordinary failure' : 'step implement failed: ordinary failure'
        assert.deepEqual(move(...events, second, failed), { kind: 'finish', status: 'failed', reason })
        assert.deepEqual(move(...prefix, dispatched(step), { ...failed, attempt: `w.${step}.1` }), { kind: 'finish', status: 'failed', reason })
      })
  }
})

test('only the names that the Workflow `operations` had are former names, alone and in a text, where a path stays', () => {
  const former = ['engineering', ...['.measure', '.faults', '.report', '.verdict', '/measure', '/faults', '/verdict'].map((step) => `engineering${step}`)]
  for (const name of former) {
    const now = name.replace('engineering', 'operations')
    assert.equal(currentName(name), now)
    if (name !== 'engineering') assert.equal(currentNames(`to ${name}, (${name}) and ${name}.`), `to ${now}, (${now}) and ${now}.`)
  }
  const others = ['engineering/archive', 'engineering.archive', 'engineering/report', 'engineering.reports', 'engineering.report.md', 'reengineering.report']
  for (const name of [...others, 'engineering-2', 'develop.implement']) assert.deepEqual([currentName(name), currentNames(name)], [name, name])
  // What makes it a part of a path or of a longer name: before it, then after it.
  for (const path of ['docs/engineering.report', 'my-engineering.report', 'a.engineering.report', 'engineering/measure/out', 'engineering.report-2'])
    assert.equal(currentNames(`see ${path} there`), `see ${path} there`)
  assert.deepEqual(['engineering/measure', 'operations/measure', 'engineering/archive'].map(isProgram), [true, true, false])
})

test('a Work stored under the former name of `operations` goes to the programs of now: at its beginning, once more after a stop in `measure` or `faults`, and no third time', () => {
  const workflow = JSON.parse(JSON.stringify(workflows.operations).replaceAll('"operations', '"engineering'))
  const next = (...events: Later[]) => nextMove(fold({ id: 'w', events: [{ ...admitted, workflow }, ...events] }))
  const goes = (step: string, number: number, inputs: object[] = []) => ({
    kind: 'worker',
    step,
    capabilities: [`operations.${step}`],
    produces: 'text',
    repository: 'read',
    inputs,
    attempt: `w.${step}.${number}`,
    tried: [],
  })
  const began = (step: string, number: number, name: string): Later => ({
    type: 'dispatched',
    at,
    step,
    attempt: `w.${step}.${number}`,
    worker: `${name}/${step}`,
  })
  const cut = (step: string, number: number): Later => ({ type: 'attempt-lost', at, step, attempt: `w.${step}.${number}` })
  assert.deepEqual(next(), goes('measure', 1))
  const first = [began('measure', 1, 'engineering'), cut('measure', 1)]
  assert.deepEqual(next(...first), goes('measure', 2))
  const stopped = 'the Host stopped while the Attempt was running'
  assert.deepEqual(next(...first, began('measure', 2, 'operations'), cut('measure', 2)), { kind: 'finish', status: 'failed', reason: stopped })
  // The program of now is asked, and what it answers of a command that is not repeated ends the Work.
  const faults: Later[] = [
    began('measure', 1, 'engineering'),
    { type: 'observed', at, step: 'measure', attempt: 'w.measure.1', status: 'succeeded', output: 'sha256:measured' },
    began('faults', 1, 'engineering'),
    cut('faults', 1),
  ]
  assert.deepEqual(next(...faults), goes('faults', 2, [{ step: 'measure', output: 'sha256:measured' }]))
  const refused: Later = { type: 'observed', at, step: 'faults', attempt: 'w.faults.2', status: 'failed', reason: 'faults is not run again' }
  assert.deepEqual(next(...faults, began('faults', 2, 'operations'), refused), {
    kind: 'finish',
    status: 'failed',
    reason: 'step faults failed: faults is not run again',
  })
})

test('a step goes on from the change of its latest earlier Attempt that kept one, and the view says so', () => {
  const kept = (letter: string) => ({ ...change, commit: letter.repeat(40) })
  const cutOff = (number: number, change?: typeof base): Later[] => [
    { ...dispatched('implement'), attempt: `w.implement.${number}`, worker: `fake/${number}` },
    {
      type: 'observed',
      at,
      step: 'implement',
      attempt: `w.implement.${number}`,
      status: 'failed',
      reason: 'signed out',
      unavailable: 'signed-out',
      ...(change === undefined ? {} : { change }),
    },
  ]
  for (const [ends, commits] of [
    [
      [undefined, undefined],
      [undefined, undefined, undefined],
    ],
    [
      [kept('1'), kept('2')],
      [undefined, '1', '2'],
    ],
    [
      [kept('1'), undefined],
      [undefined, '1', '1'],
    ],
  ] as const) {
    const events = ends.flatMap((end, index) => cutOff(index + 1, end))
    const next = move(...events)
    assert.equal(next.kind === 'worker' ? next.kept : 'no Worker', commits[2]?.repeat(40))
    const { view } = fold(work(...events, { ...dispatched('implement'), attempt: 'w.implement.3' }))
    assert.deepEqual(
      view.steps[0]!.attempts.map((attempt) => attempt.startedFrom),
      commits.map((letter) => letter?.repeat(40)),
    )
  }
})

test('each Attempt, also of a Check, says when it began and ended, a lost one when that was found, and one that runs has no end', () => {
  const time = (minute: number) => `2026-12-19T00:${String(minute).padStart(2, '0')}:00.000Z`
  const events: Later[] = [
    dispatched('implement'),
    { type: 'attempt-lost', at, step: 'implement', attempt: 'w.implement.1' },
    { ...dispatched('implement'), attempt: 'w.implement.2' },
    { ...observed, attempt: 'w.implement.2' },
    dispatched('check'),
    { type: 'observed', at, step: 'check', attempt: 'w.check.1', status: 'cancelled' },
    { ...dispatched('check'), attempt: 'w.check.2' },
    { ...verified('pass'), attempt: 'w.check.2' } as Later,
  ]
  const times = (count: number) =>
    fold(work(...events.slice(0, count).map((event, n) => ({ ...event, at: time(n) })))).view.steps.flatMap(({ attempts }) =>
      attempts.map(({ startedAt, endedAt }) => [startedAt, endedAt]),
    )
  assert.deepEqual(times(8), [
    [time(0), time(1)],
    [time(2), time(3)],
    [time(4), time(5)],
    [time(6), time(7)],
  ])
  assert.deepEqual(times(7).at(-1), [time(6), undefined])
})

test('a change step that reached the time limit goes on once from the change it kept', () => {
  const early = { ...change, commit: '1'.repeat(40) }
  const cut = (number: number, over: Partial<Extract<Later, { type: 'observed' }>> = {}): Later[] => [
    { ...dispatched('implement'), attempt: `w.implement.${number}` },
    {
      type: 'observed',
      at,
      step: 'implement',
      attempt: `w.implement.${number}`,
      status: 'failed',
      reason: 'attempt timed out after 60 minutes',
      timedOut: true,
      change: early,
      ...over,
    },
  ]
  const { instructions, skills } = workflows.development!.steps[0] as { instructions: string; skills: string[] }
  assert.deepEqual(
    move(...cut(1)),
    { kind: 'worker', step: 'implement', capabilities: ['develop.implement'], instructions, skills, kept: early.commit, attempt: 'w.implement.2', tried: [] },
    'the Worker that timed out may go on itself',
  )
  const ends = (reason: string) => ({ kind: 'finish', status: 'failed', reason: `step implement failed: attempt timed out after 60 minutes${reason}` })
  for (const kept of [undefined, base]) assert.deepEqual(move(...cut(1, { change: kept })), ends(''), 'without a change there is nothing to go on from')

  const second = '; an earlier Attempt of the step had already reached the time limit with a change'
  assert.deepEqual(move(...cut(1), ...cut(2, { change })), ends(second))
  assert.deepEqual(
    fold(work(...cut(1), ...cut(2, { change }))).view.steps[0]!.attempts.map((attempt) => [attempt.timedOut, attempt.change?.commit]),
    [
      [true, early.commit],
      [true, CANDIDATE],
    ],
  )
  assert.deepEqual(move(...cut(1), ...cut(2, { status: 'cancelled', change: undefined })), ends(second), 'also when the Host stopped as it ended')
  const both = work(...cut(1), ...cut(2, { change, unavailable: 'overloaded' }))
  assert.deepEqual(nextMove(fold(both)), ends(second), 'also when its Worker was unavailable')
  assert.equal(fold(both).view.steps[0]!.attempts[1]!.unavailable, 'overloaded', 'which the Attempt still says')
  // One that the stop of the Host left without a change was gone on from by the rule of a stop, and used up nothing.
  const empty = cut(1, { status: 'cancelled', change: undefined })
  const after = move(...empty, ...cut(2))
  assert.deepEqual(after.kind === 'worker' && [after.attempt, after.kept], ['w.implement.3', early.commit])
  assert.deepEqual(move(...empty, ...cut(2), ...cut(3, { change })), ends(second))
  // Attempts that ended for want of a Worker or with the Host are counted by their own rules.
  const stopped: Later[] = [
    { ...dispatched('implement'), attempt: 'w.implement.2' },
    { type: 'attempt-lost', at, step: 'implement', attempt: 'w.implement.2' },
  ]
  const third = move(...cut(1), ...stopped)
  assert.deepEqual(third.kind === 'worker' && [third.attempt, third.kept], ['w.implement.3', early.commit])
  assert.deepEqual(move(...cut(1), ...stopped, ...cut(3)), ends(second))
})

const titleTask = { title: { kind: 'line', required: true } }
const fileText = (id: string, steps: unknown[], task: unknown = titleTask) => JSON.stringify({ id, version: 1, task, steps })
test('a Workflow file is refused for a field the schema lacks, a key written twice, a name that is not its id, or a skill the release lacks', async () => {
  const text =
    'id: one\nversion: 1\ntask:\n  title: { kind: line, required: true }\nsteps:\n  - id: a\n    kind: worker\n    capability: x.y\n    instructions: |\n      Do it.\n'
  assert.deepEqual(parseWorkflow(text, '/w/one.yml'), {
    id: 'one',
    version: 1,
    task: { title: { kind: 'line', required: true } },
    steps: [{ id: 'a', kind: 'worker', capability: 'x.y', instructions: 'Do it.\n' }],
  })
  assert.throws(() => parseWorkflow(`${text}colour: red\n`, '/w/one.yml'), /\/w\/one\.yml[^]*colour/)
  assert.throws(() => parseWorkflow(`${text}version: 2\n`, '/w/one.yml'), /\/w\/one\.yml[^]*unique/)
  assert.throws(() => parseWorkflow(text, '/w/two.yml'), /\/w\/two\.yml holds the id one/)
  assert.equal(workflowSchema.safeParse({ ...workflows.development, steps: [workflows.development!.steps[0], workflows.development!.steps[0]] }).success, false)
  assert.throws(() => parseWorkflow(text + '  - id: a\n    kind: check\n', '/w/one.yml'), /one\.yml[^]*distinct/)
  assert.throws(() => parseWorkflow(`${text}    skills: [test, gone]\n`, '/w/one.yml'), /\/w\/one\.yml names the skill gone, which this release does not have/)
  assert.throws(
    () =>
      parseWorkflow(
        fileText('one', [{ id: 'lane', kind: 'workflow', uses: 'investigate' }], { ...titleTask, goal: { kind: 'text', required: true } }),
        '/w/one.yml',
      ),
    /one\.yml[^]*kind/,
  )
  assert.equal(
    await sharedText(['gone'], undefined),
    await sharedText([], undefined),
    'the pinned Workflow of another release can name one: the Attempt goes on without it',
  )
  assert.deepEqual(
    Object.keys(workflows),
    ['attest', 'brainstorm', 'development', 'investigate', 'operations', 'research', 'review', 'sort'],
    'the Workflows distributed with the Host are the files of the package',
  )
  assert.deepEqual([workflows.investigate!.version, workflows.research!.version, workflows.review!.version, workflows.operations!.version], [4, 13, 10, 3])
  for (const [workflow, step] of [
    ['development', 'implement'],
    ['research', 'synthesis'],
  ] as const) {
    const instructions = workflows[workflow]!.steps.flatMap((one) => (one.kind === 'worker' && one.id === step ? [one.instructions] : []))[0]
    assert.match(
      instructions ?? '',
      /can be published: [^.]*nothing of the Memory/,
      `${workflow}: the Worker knows that its words are published, because the Host takes out only whole lines of the Memory`,
    )
  }
})

test('a pool becomes lanes at admission, one per provider but at least `min`, or as many as asked for, and a read of the pool reads every lane', () => {
  const pool = {
    id: 'lanes',
    kind: 'pool',
    min: 2,
    steps: [
      { id: 'report', kind: 'worker', capability: 'x.report', produces: 'text' },
      { id: 'note', kind: 'worker', capability: 'x.note', produces: 'text', reads: ['report'] },
    ],
  }
  const end = { id: 'end', kind: 'worker', capability: 'x.end', produces: 'text', reads: ['lanes'] }
  const file = parseWorkflow(fileText('one', [pool, end]), '/w/one.yml')
  const asked: string[] = []
  const able = (...refs: string[]) => refs.map((ref) => ({ account: ref, provider: ref.split('/')[0]! }))
  const lane = (n: number) => [
    { id: `lanes-${n}.report`, kind: 'worker', capability: 'x.report', produces: 'text' },
    { id: `lanes-${n}.note`, kind: 'worker', capability: 'x.note', produces: 'text', reads: [`lanes-${n}.report`] },
  ]
  assert.deepEqual(expandPools(file, (capability) => (asked.push(capability), able('q/1', 'p/1'))).steps, [
    ...lane(1),
    ...lane(2),
    { ...end, reads: ['lanes-1.note', 'lanes-2.note'] },
  ])
  assert.deepEqual(expandPools(file, () => able('q/1', 'p/1'), 3).steps, [
    ...lane(1),
    ...lane(2),
    ...lane(3),
    { ...end, reads: ['lanes-1.note', 'lanes-2.note', 'lanes-3.note'] },
  ])
  assert.deepEqual(asked, ['x.report'])
  assert.equal(expandPools(file, () => able('p/1', 'p/2', 'p/3')).pools![0]!.members.length, 2, 'one provider gets the fewest lanes the pool needs')
  assert.equal(
    expandPools(parseWorkflow(fileText('one', [{ ...pool, lanes: 1 }, end]), '/w/one.yml'), () => able('p/1', 'p/2')).pools![0]!.members.length,
    2,
    '`lanes` lower than `min` counts as `min`',
  )
  assert.throws(
    () => expandPools(file, () => able('p/1')),
    /needs 2 Accounts with x\.report; this Host has 1: p\/1$/,
    'a pool that needs two reports does not name `reports: 1`',
  )
  assert.throws(() => parseWorkflow(fileText('one', [pool, { ...end, reads: ['report'] }]), '/w/one.yml'), /one\.yml[^]*reads/)
})

test('a step is ready since the last text it reads was there, whatever its own Attempts and other steps did, or since its Attempt that reached the time limit ended', () => {
  const first: Admitted = { type: 'admitted', at: '1', key: 'p', request: 'p', workflow: expandPools(workflows.brainstorm!, () => []), task: 'task' }
  const ran = (step: string, number: number, times: [string, string], over: object = { status: 'succeeded', output: 'text' }): Later[] => [
    { type: 'dispatched', at: times[0], step, attempt: `w.${step}.${number}`, worker: 'a/1' },
    { type: 'observed', at: times[1], step, attempt: `w.${step}.${number}`, ...over } as Later,
  ]
  const away = { status: 'failed', unavailable: 'overloaded' }
  const events = [...ran('idea-b', 1, ['2', '3'], away), ...ran('idea-a', 1, ['4', '5'])]
  assert.equal(readySince({ id: 'w', events: [first, ...events] }, 'idea-b'), '1')
  assert.equal(readySince({ id: 'w', events: [first, ...events, ...ran('idea-b', 2, ['6', '7']), ...ran('synthesis', 1, ['8', '9'], away)] }, 'synthesis'), '7')

  const since = (...events: Later[]) => readySince({ id: 'w', events: [{ ...admitted, at: '1' }, ...events] }, 'implement')
  const stopped = { status: 'cancelled', change }
  const limited = { status: 'failed', timedOut: true, change }
  assert.equal(since(...ran('implement', 1, ['2', '3'], stopped)), '1')
  assert.equal(since(...ran('implement', 1, ['2', '3'], stopped), ...ran('implement', 2, ['4', '5'], limited)), '5')
  assert.equal(
    since(...ran('implement', 1, ['2', '3'], limited), ...ran('implement', 2, ['4', '5'], away)),
    '3',
    'an unavailable Worker after it starts no new hour',
  )
})

test('a synthesis whose quotations step fails is asked once more, and only once', () => {
  const first: Admitted = {
    type: 'admitted',
    at,
    key: 'q',
    request: 'q',
    workflow: expandPools(workflows.research!, () => ['a/1', 'b/1'].map((account) => ({ account, provider: account.split('/')[0]! }))),
    task: 'task',
  }
  const ran = (step: string, number: number, worker: string, status: 'succeeded' | 'failed' = 'succeeded'): Later[] => [
    { type: 'dispatched', at, step, attempt: `w.${step}.${number}`, worker },
    {
      type: 'observed',
      at,
      step,
      attempt: `w.${step}.${number}`,
      status,
      ...(status === 'succeeded' ? { output: `${step}-${number}` } : { reason: `${step} ${number} failed` }),
    },
  ]
  const state = (...events: Later[]) => fold(recordSchema.parse({ id: 'w', events: [first, ...events] }))
  const asked = (...events: Later[]) => {
    const move = nextMove(state(...events))
    return move.kind === 'worker' ? { step: move.step, attempt: move.attempt, tried: move.tried, inputs: move.inputs?.[0]?.output } : move
  }
  const failedWith = (step: string, number: number) => ({ kind: 'finish', status: 'failed', reason: `step ${step} failed: ${step} ${number} failed` })
  const reports = ['reports-1.report', 'reports-1.citations', 'reports-2.report', 'reports-2.citations'].flatMap((step) => ran(step, 1, `${step}/1`))
  const once = [...reports, ...ran('synthesis', 1, 'claude-code/1'), ...ran('quotations', 1, 'citations/quote', 'failed')]

  // The same Workers may answer again: there is one `citations/quote` Worker.
  assert.deepEqual(asked(...once), { step: 'synthesis', attempt: 'w.synthesis.2', tried: [], inputs: 'reports-1.citations-1' })
  assert.deepEqual(asked(...once, { type: 'dispatched', at, step: 'synthesis', attempt: 'w.synthesis.2' }), { kind: 'wait', step: 'synthesis' })
  const again = [...once, ...ran('synthesis', 2, 'claude-code/1')]
  assert.deepEqual(asked(...again), { step: 'quotations', attempt: 'w.quotations.2', tried: [], inputs: 'synthesis-2' })
  const done = [...again, ...ran('quotations', 2, 'citations/quote')]
  assert.deepEqual(asked(...done, ...ran('citations', 1, 'citations/note')), { kind: 'finish', status: 'succeeded' })

  assert.deepEqual(asked(...again, ...ran('quotations', 2, 'citations/quote', 'failed')), failedWith('quotations', 2))
  assert.deepEqual(asked(...once, ...ran('synthesis', 2, 'claude-code/1', 'failed')), failedWith('synthesis', 2))
  assert.deepEqual(asked(...done, ...ran('citations', 1, 'citations/note', 'failed')), failedWith('citations', 1))

  // A Worker that was out of quota says nothing about the text: the failure after it is the first one.
  const away: Later[] = [
    { type: 'dispatched', at, step: 'quotations', attempt: 'w.quotations.1', worker: 'citations/quote' },
    { type: 'observed', at, step: 'quotations', attempt: 'w.quotations.1', status: 'failed', reason: 'out of quota', unavailable: 'quota' },
  ]
  assert.deepEqual(asked(...reports, ...ran('synthesis', 1, 'claude-code/1'), ...away, ...ran('quotations', 2, 'citations/quote', 'failed')), {
    step: 'synthesis',
    attempt: 'w.synthesis.2',
    tried: [],
    inputs: 'reports-1.citations-1',
  })
  // Attempts lost to stops of the Host after the second text end the Work under the bound for stops.
  const lost = [2, 3].flatMap((number): Later[] => [
    { type: 'dispatched', at, step: 'quotations', attempt: `w.quotations.${number}`, worker: 'citations/quote' },
    { type: 'attempt-lost', at, step: 'quotations', attempt: `w.quotations.${number}` },
  ])
  assert.deepEqual(asked(...again, ...lost), { kind: 'finish', status: 'failed', reason: 'the Host stopped while the Attempt was running' })

  // In a pool, a step abandoned for want of a Worker after that first failure stays failed, and no Worker is asked again.
  const pooled = (min: number): Admitted => ({
    ...first,
    workflow: expandPools(
      parseWorkflow(
        fileText('pooled', [
          {
            id: 'lanes',
            kind: 'pool',
            min,
            steps: [
              { id: 'report', kind: 'worker', capability: 'x.report', produces: 'text' },
              { id: 'quotes', kind: 'worker', capability: 'citations.quote', produces: 'text', reads: ['report'] },
            ],
          },
          { id: 'end', kind: 'worker', capability: 'x.end', produces: 'text', reads: ['lanes'] },
        ]),
        '/w/pooled.yml',
      ),
      () => ['a/1', 'b/1'].map((account) => ({ account, provider: account.split('/')[0]! })),
      2,
    ),
  })
  const resting: Later[] = [
    { type: 'dispatched', at, step: 'lanes-1.quotes', attempt: 'w.lanes-1.quotes.2', worker: 'q/1' },
    { type: 'observed', at, step: 'lanes-1.quotes', attempt: 'w.lanes-1.quotes.2', status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' },
  ]
  const failedOnce = [
    ...['lanes-1.report', 'lanes-2.report', 'lanes-2.quotes'].flatMap((step) => ran(step, 1, `${step}/1`)),
    ...ran('lanes-1.quotes', 1, 'q/1', 'failed'),
    ...ran('lanes-1.report', 2, 'a/1'),
    ...resting,
  ]
  const movesOf = (min: number, events: Later[]) =>
    nextMoves(fold({ id: 'w', events: [pooled(min), ...events] })).map((move) => (move.kind === 'worker' ? { step: move.step, tried: move.tried } : move))
  const moves = (min: number, ...events: Later[]) => movesOf(min, [...failedOnce, ...events])
  assert.deepEqual(moves(1), [{ step: 'lanes-1.quotes', tried: ['q/1'] }])
  const abandoned: Later = { type: 'abandoned', at, step: 'lanes-1.quotes', reason: 'no Worker is left' }
  assert.deepEqual(moves(1, abandoned), [{ step: 'end', tried: [] }])
  assert.deepEqual(movesOf(1, [...ran('lanes-1.report', 1, 'a/1', 'failed'), ...ran('lanes-2.report', 1, 'b/1', 'failed')]), [
    { kind: 'finish', status: 'failed', reason: `${failedWith('lanes-1.report', 1).reason}; the pool lanes needs 1 report and has 0` },
  ])
  assert.deepEqual(moves(2, abandoned), [
    { kind: 'finish', status: 'failed', reason: 'step lanes-1.quotes failed: no Worker is left; the pool lanes needs 2 reports and has 1' },
  ])
  // The Attempt of another lane that still runs is waited for before the Work ends.
  const runs: Later = { type: 'dispatched', at, step: 'lanes-2.report', attempt: 'w.lanes-2.report.1', worker: 'b/1' }
  assert.deepEqual(movesOf(2, [...ran('lanes-1.report', 1, 'a/1', 'failed'), runs]), [{ kind: 'wait', step: 'lanes-2.report' }])
  // A report whose check has not run is not one the pool has.
  assert.deepEqual(movesOf(2, [...ran('lanes-1.report', 1, 'a/1', 'failed'), ...ran('lanes-2.report', 1, 'b/1')]), [
    { kind: 'finish', status: 'failed', reason: `${failedWith('lanes-1.report', 1).reason}; the pool lanes needs 2 reports and has 0` },
  ])

  // A step that reads nothing has no text to ask for again.
  const alone = workflowSchema.parse({
    id: 'quote',
    version: 1,
    steps: [{ id: 'quotations', kind: 'worker', capability: 'citations.quote', produces: 'text' }],
  })
  assert.deepEqual(
    nextMove(fold({ id: 'w', events: [{ ...first, workflow: alone }, ...ran('quotations', 1, 'citations/quote', 'failed')] })),
    failedWith('quotations', 1),
  )

  // A Work that ended on the first failure reads as it did.
  const ended = state(...once, { type: 'terminal', at, status: 'failed', reason: 'recorded failure' }).view
  assert.deepEqual(
    ended.steps.slice(-3).map((step) => step.state),
    ['succeeded', 'failed', 'pending'],
  )
  assert.equal(failureClass(ended), 'other')
})

test('admission records require repository, base and Check together', () => {
  for (const fields of [
    [],
    ['repository'],
    ['base'],
    ['check'],
    ['repository', 'base'],
    ['repository', 'check'],
    ['base', 'check'],
    ['repository', 'base', 'check'],
  ]) {
    const { repository, base, check, ...rest } = admitted
    const parsed = recordSchema.safeParse({
      id: 'w',
      events: [{ ...rest, ...Object.fromEntries(fields.map((field) => [field, admitted[field as keyof Admitted]])) }],
    })
    assert.equal(parsed.success, fields.length === 0 || fields.length === 3, fields.join(', '))
  }
})

test('the store reads an unknown field and a limit of the Check that the settings refuse, and refuses what else does not fit', () => {
  assert.equal(storedRecordSchema.safeParse({ id: 'w', events: [{ ...admitted, check: { ...check, timeoutSeconds: 2_200_000 } }] }).success, true)
  const stored = (event: object) =>
    storedRecordSchema.safeParse({
      id: 'w',
      events: [
        { ...admitted, later: 1 },
        { ...observed, later: 1, ...event },
      ],
    }).success
  assert.equal(stored({}), true)
  // A blocked Account is a signed-out one with a field more, so a release that does not know the field reads a sign-out.
  const block = { status: 'failed', change: undefined, reason: 'as told', unavailable: 'signed-out' } as const
  assert.deepEqual(
    [laterEvent.safeParse({ ...observed, ...block, blocked: true }).success, laterEvent.safeParse({ ...observed, ...block }).success],
    [true, true],
  )
  assert.deepEqual(
    fold(work(dispatched('implement'), { ...observed, ...block, blocked: true } as Later)).view,
    fold(work(dispatched('implement'), { ...observed, ...block } as Later)).view,
    'nor is a client given it',
  )
  for (const [what, event] of Object.entries({
    'unknown event type': { type: 'later' },
    'unknown value': { status: 'later' },
    'missing field': { attempt: undefined },
  }))
    assert.equal(stored(event), false, what)
  // The events of a Work that reviews its change: a value that does not fit is named by its place in the record.
  const misfits = (index: number, over: object) =>
    storedRecordSchema
      .safeParse(roundsRecord(...reviewed.map((event, n): Later => (n === index ? Object.assign({ ...event, later: 1 }, over) : event))))
      .error?.issues.map(({ path }) => path.join('.'))
  assert.deepEqual(
    [misfits(5, {}), misfits(7, { findings: { important: -1 } }), misfits(8, { ends: { status: 'later', reason: 'r' } })],
    [undefined, ['events.8.findings.important'], ['events.9.ends.status']],
  )
})

test('a start checks each stored record once: what the store checked is folded without another check', () => {
  /** How often a use of a record reads a field that only the schema reads. */
  const reads = ([{ request, ...rest }, ...events]: WorkRecord['events'], use: (record: WorkRecord) => void) => {
    let count = 0
    const first = Object.defineProperty({ ...rest }, 'request', {
      enumerable: true,
      get: () => {
        count++
        return request
      },
    }) as Admitted
    use({ id: 'w', events: [first, ...events] })
    return count
  }
  for (const { events } of [work(dispatched('implement'), observed), roundsRecord(...reviewed)]) {
    const once = reads(events, (record) => assert.ok(recordSchema.safeParse(record).success))
    assert.ok(once > 0)
    assert.equal(
      reads(events, (record) => fold(storedRecordSchema.parse(record))),
      once,
    )
  }
})

test('a Work that ended on an Attempt the Host stopped reads as failed there, and one that ended for want of a Worker does not', () => {
  const lost = (step: string): Later => ({ type: 'attempt-lost', at, step, attempt: `w.${step}.1` })
  const cancelled: Later = { type: 'observed', at, step: 'implement', attempt: 'w.implement.1', status: 'cancelled', reason: 'the Worker was stopped' }
  const stopped = 'the Host stopped while the Attempt was running'
  const ended = (reason: string, ...events: Later[]) => {
    const { view } = fold(work(...events, { type: 'terminal', at, status: 'failed', reason }))
    return [view.steps.map((step) => step.state), failureClass(view)]
  }
  const candidate = [dispatched('implement'), observed, dispatched('check')]
  assert.deepEqual(ended(stopped, dispatched('implement'), lost('implement')), [['failed', 'pending'], 'attempt-lost'])
  assert.deepEqual(ended(`the Check gave no Verdict: ${stopped}`, ...candidate, lost('check')), [['succeeded', 'failed'], 'attempt-lost'])
  assert.deepEqual(ended('step implement failed: the Worker was stopped', dispatched('implement'), cancelled), [['failed', 'pending'], 'other'])
  assert.deepEqual(
    ended('step implement failed: no Worker is left for develop.implement: a/1 (stopped with the Host)', dispatched('implement'), lost('implement')),
    [['pending', 'pending'], 'no-worker'],
  )

  // A review and a repair inside a Work: stopped twice, the step failed there, whatever is said behind the reason of what is open. Open after
  // one stop, it waits for a Worker, or for the pull request when that lacks the result before it.
  const inside = (before: Later[], step: string, stops: number, reason?: string) => {
    const events = [
      ...before,
      ...Array.from({ length: stops }, (_, n) => n + 1).flatMap((n): Later[] => [
        { ...dispatched(step), attempt: `w.${step}.${n}` },
        { type: 'attempt-lost', at, step, attempt: `w.${step}.${n}` },
      ]),
    ]
    const next = nextMove(fold(roundsRecord(...events)))
    const said = reason ?? (next.kind === 'finish' ? next.reason! : assert.fail(next.kind))
    const { view } = fold(roundsRecord(...events, { type: 'terminal', at, status: 'failed', reason: said }))
    return [said, view.steps.find(({ id }) => id === step)!.state, failureClass(view)]
  }
  const findings = `; 1 important finding is open on pull request #7, in the review of ${CANDIDATE.slice(0, 12)}; the comment on it is https://github.com/o/r/pull/7#c`
  assert.deepEqual(inside(onPullRequest, 'review', 2), [stopped, 'failed', 'attempt-lost'])
  assert.deepEqual(inside(reviewed, 'repair-1', 2), [`${stopped}${findings}`, 'failed', 'attempt-lost'])
  const none = 'step review failed: no Worker is left for review.finding: a/1 (stopped with the Host)'
  assert.deepEqual(inside(onPullRequest, 'review', 1, none), [none, 'pending', 'no-worker'])
  const unpublished: Later = { type: 'published', at, step: 'implement', outcome: 'failed', reason: 'could not reach github.com' }
  const refused = 'the result of step implement could not be put on the pull request in 3 tries: could not reach github.com'
  assert.deepEqual(inside([...onPullRequest.slice(0, 5), unpublished], 'review', 0, refused), [refused, 'pending', 'other'])

  // Of two steps that ran at once, the one stopped twice ended the Work: the other was still open.
  const prose: Admitted = { type: 'admitted', at, key: 'p', request: 'p', workflow: expandPools(workflows.brainstorm!, () => []), task: 'task' }
  const twice = [
    ['idea-a', 1],
    ['idea-b', 1],
    ['idea-b', 2],
  ].flatMap(([step, n]): Later[] => [
    { type: 'dispatched', at, step: `${step}`, attempt: `w.${step}.${n}`, worker: 'a/1' },
    { type: 'attempt-lost', at, step: `${step}`, attempt: `w.${step}.${n}` },
  ])
  const { view } = fold({ id: 'w', events: [prose, ...twice, { type: 'terminal', at, status: 'failed', reason: stopped }] })
  assert.deepEqual(
    ['idea-a', 'idea-b'].map((id) => view.steps.find((step) => step.id === id)!.state),
    ['pending', 'failed'],
  )
})

test('a criterion left to the Check is stored as one that is blocked, with a field a release that does not know the status passes over', () => {
  const criteria = [
    { id: 'a', status: 'met' as const, evidence: 'a.ts:1' },
    { id: 'b', status: 'check' as const, evidence: 'ran b alone' },
    { id: 'c', status: 'blocked' as const, evidence: 'no network' },
  ]
  const report = { status: 'done' as const, reason: 'done', criteria }
  const stored = storedReport(report)
  assert.deepEqual(stored.criteria, [criteria[0], { ...criteria[1], status: 'blocked', answeredBy: 'check' }, criteria[2]])
  assert.equal(laterEvent.safeParse({ ...observed, report }).success, false, 'the status itself is never written')
  const record = work(dispatched('implement'), { ...observed, report: stored } as Later)
  assert.equal(recordSchema.safeParse(record).success, true)
  assert.deepEqual(fold(record).view.steps[0]!.attempts[0]!.report, report)
})

test('prose Workflows refuse mixed steps and reads that are not unique earlier texts', () => {
  const a = { id: 'a', kind: 'worker', capability: 'idea', produces: 'text' }
  const b = { ...a, id: 'b', reads: ['a'] }
  const parse = (steps: unknown[]) =>
    parseWorkflow(JSON.stringify({ id: 'prose', version: 1, task: { title: { kind: 'line', required: true } }, steps }), 'prose.yml')
  assert.deepEqual(parse([a, b]).steps, [a, b])
  assert.equal(parse([{ ...a, produces: 'change' }]).steps.length, 1, 'produces: change is explicit development behaviour')
  for (const steps of [
    [a, { id: 'check', kind: 'check' }],
    [a, { ...b, produces: 'change' }],
    [{ ...a, produces: 'change', reads: [] }],
    [
      { ...a, produces: 'change' },
      { ...a, id: 'b', repository: 'read' },
      { id: 'check', kind: 'check' },
    ],
  ]) {
    assert.throws(() => parse(steps), /mix/i)
  }
  for (const reads of [['b'], ['missing'], ['a', 'a']]) assert.throws(() => parse([a, { ...b, reads }]), /reads/i)
  assert.throws(() => parse([{ ...a, reads: ['b'] }, b]), /reads/i)
})

test('only a step that produces a text reads a repository', () => {
  const parse = (step: unknown) =>
    parseWorkflow(JSON.stringify({ id: 'read', version: 1, task: { title: { kind: 'line', required: true } }, steps: [step] }), 'read.yml')
  assert.equal(parse({ id: 'a', kind: 'worker', capability: 'x', produces: 'text', repository: 'read' }).steps.length, 1)
  for (const produces of [{ produces: 'change' }, {}])
    assert.throws(
      () => parse({ id: 'a', kind: 'worker', capability: 'x', ...produces, repository: 'read' }),
      /read\.yml[^]*produces a text[^]*steps\[0\]\.repository/,
    )
})

test('Workflow Task declarations are required and refuse unknown kinds, duplicate criteria and prose criteria by filename', () => {
  const task = { title: { kind: 'line', required: true }, acceptance: { kind: 'criteria', required: true } }
  const parse = (task: unknown, text = false) =>
    parseWorkflow(
      JSON.stringify({ id: 'task', version: 1, task, steps: [{ id: 'a', kind: 'worker', capability: 'a', ...(text ? { produces: 'text' } : {}) }] }),
      '/w/task.yml',
    )
  for (const bad of [
    undefined,
    {},
    { title: { kind: 'text', required: true } },
    { title: { kind: 'line' } },
    { ...task, extra: { kind: 'unknown' } },
    { ...task, other: { kind: 'criteria' } },
  ]) {
    assert.throws(() => parse(bad), /\/w\/task.yml/)
  }
  assert.throws(() => parse(task, true), /\/w\/task.yml/)
  assert.deepEqual(parse(task).task, task)
})
