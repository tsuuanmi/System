import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkView } from '@system/api'
import { asksOf } from '../src/judge.ts'
import { answeredIn, forbidden, next, providerOfWork, stepOf, type Run, type Step } from '../src/run.ts'

const run: Run = {
  id: 'e-1',
  finding: 'loops/F3',
  project: 'repo',
  task: { title: 'Look', goal: 'Look at it.', constraints: ['Be brief.'] },
  proposedBy: 'w-0000000000000001',
  began: '2026-12-24T00:00:00.000Z',
}
const go = {
  verdict: 'go',
  reason: 'a Work failed',
  passage: 'a.ts:3',
  files: ['./packages/a/src/a.ts', 'packages/a/tests/a.test.ts'],
  task: {
    title: 'Mend a',
    goal: 'Mend it.',
    context: 'It breaks.',
    constraints: ['Keep b.'],
    acceptance: [
      { id: 'mended', requirement: 'It holds.' },
      { id: 'reproduced', requirement: 'Its own words.' },
    ],
  },
}
const block = (value: unknown) => `Findings\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`
const checked = (value: unknown, provider = 'codex'): Step => ({ work: 'w-check', status: 'succeeded', provider, text: block(value) })
const made = (evidence: string, more: Partial<Step> = {}): Step => ({
  work: 'w-c1',
  status: 'succeeded',
  candidate: 'c1',
  text: `Findings here.\n\nMerge evidence: ${evidence}`,
  ...more,
})
const clean = 'important=0; tests-weakened=0; always-asked=none'
const unserved: Step = { work: 'w-lost', status: 'failed', unserved: true, reason: 'no Worker is left' }
const running: Step = { work: 'w-now', status: 'running' }
const check = { 'check-1': checked(go) }
const change = { ...check, 'change-1': made(clean) }

/** As the redaction does it, a path becomes a marker that is longer. */
const redacted = (_work: string, text: string) => text.replaceAll('/a ', '[path outside repository] ')

const cases: [name: string, works: Record<string, Step>, expected: string | RegExp, judged?: string][] = [
  ['a new run asks its check', {}, 'submit check-1'],
  ['a running step is waited for', { 'check-1': running }, 'wait'],
  ['a check that says go is followed by the change', check, 'submit change-1'],
  [
    'a verdict other than go ends the run',
    { 'check-1': checked({ verdict: 'wait', reason: 'one failure only' }) },
    /^stop the check w-check says wait: one failure only$/,
  ],
  ['an answer without its block is unreadable', { 'check-1': { ...checked(go), text: 'go' } }, /^stop .*cannot be read: it does not end with a fenced block/],
  [
    'a block that does not end the text is unreadable',
    { 'check-1': { ...checked(go), text: block(go).replace(/```\n$/, 'and more') } },
    /^stop .*cannot be read/,
  ],
  ['a go without its files is unreadable', { 'check-1': checked({ ...go, files: undefined }) }, /^stop .*cannot be read: [^]*files/],
  ['a go without a reason is unreadable', { 'check-1': checked({ ...go, reason: '' }) }, /^stop .*cannot be read: [^]*reason/],
  ['a go without a passage is unreadable', { 'check-1': checked({ ...go, passage: ' \n' }) }, /^stop .*cannot be read: [^]*passage/],
  [
    'an answer that is too long is not read',
    { 'check-1': checked({ ...go, passage: 'x'.repeat(30_000) }) },
    /^stop the answer of the check w-check cannot be read: it has 30\d{3} characters, and at most 30000 are read$/,
  ],
  [
    'an answer whose redaction makes the Task of the change too long stops the run before the change',
    { 'check-1': checked({ ...go, passage: '/a '.repeat(1_800) }) },
    /^stop the Task of the change that the check w-check wrote has 4\d{4} characters once it is fit to publish, and at most 40000 are submitted$/,
  ],
  ['and stops no run whose change is made', { ...change, 'check-1': checked({ ...go, passage: '/a '.repeat(1_800) }) }, 'judge c1'],
  [
    'a file outside the repository is unreadable',
    { 'check-1': checked({ ...go, files: ['a/../../b.ts'] }) },
    /^stop .*cannot be read: [^]*not a path in the repository/,
  ],
  [
    'a Task that does not fit development is unreadable',
    { 'check-1': checked({ ...go, task: { ...go.task, title: 'two\nlines' } }) },
    /^stop .*does not fit development: title: not one line/,
  ],
  ['a go by the provider that proposed the finding is asked again', { 'check-1': checked(go, 'claude-code') }, 'submit check-2'],
  ['another provider then goes on', { 'check-1': checked(go, 'claude-code'), 'check-2': checked(go) }, 'submit change-1'],
  ['there is no fifth check', Object.fromEntries([1, 2, 3, 4].map((n) => [`check-${n}`, checked(go, 'claude-code')])), /^stop 4 checks were asked/],
  [
    'a fourth check that finds no Worker says so',
    { ...Object.fromEntries([1, 2, 3].map((n) => [`check-${n}`, checked(go, 'claude-code')])), 'check-4': unserved },
    /^stop 4 checks were asked, and the Work w-lost of check-4 failed: no Worker is left$/,
  ],
  ['a step without a Worker is asked once more', { 'check-1': unserved }, 'submit check-2'],
  ['and not twice', { 'check-1': unserved, 'check-2': unserved }, /^stop the Work w-lost of check-2 failed: no Worker is left$/],
  [
    'any other failure stops at once',
    { ...check, 'change-1': { work: 'w-c', status: 'failed', reason: 'the Check failed' } },
    /^stop the Work w-c of change-1 failed: the Check failed$/,
  ],
  [
    'a cancelled step ends the run and is not asked again',
    { 'check-1': { work: 'w-x', status: 'cancelled', reason: 'a client cancelled the Work' } },
    /^stop the Work w-x of check-1 was cancelled: a client cancelled the Work$/,
  ],
  ['a change whose last review is clean is judged', change, 'judge c1'],
  ['and is ready once that commit was found within every limit', change, 'ready', 'c1'],
  ['not by the judgement of another commit', change, 'judge c1', 'c0'],
  [
    'a change with a review that is not clean after its last repair stops it',
    { ...check, 'change-1': { work: 'w-c1', status: 'failed', reason: '2 important findings are open on pull request #1' } },
    /^stop the Work w-c1 of change-1 failed: 2 important findings are open/,
  ],
  [
    'another head than the one that was read stops it',
    { ...check, 'change-1': made(clean, { reason: 'the head of pull request #1 is d1, and the review read c1' }) },
    /^stop something else changed the branch of the change w-c1: the head .* is d1, and the review read c1$/,
    'c1',
  ],
  ['a review without its line stops it', { ...check, 'change-1': made(clean, { text: 'Fine.' }) }, /^stop .*what it found is not known$/],
  [
    'a change of an earlier release, which has no review of its own, stops it for that reason, also once it was judged',
    { ...check, 'change-1': made(clean, { text: undefined }) },
    /^stop the change w-c1 was made by an earlier release and has no review of its own, so the run does not go on; its pull request can still be reviewed and merged by a Coordinator$/,
    'c1',
  ],
  ['an important finding stops it', { ...check, 'change-1': made('important=2; tests-weakened=0; always-asked=none') }, /^stop .*names 2 important finding/],
  [
    'and so does one that only the short part names',
    { ...check, 'change-1': made(clean, { text: `Short findings:\n- important: a.ts:3: b\nMerge evidence: ${clean}` }) },
    /^stop .*names 1 important finding/,
  ],
  ['a weakened test stops it', { ...check, 'change-1': made('important=0; tests-weakened=1; always-asked=none') }, /^stop .*names 1 test/],
  ...['credentials', 'permissions', 'merge-rule', 'check', 'ci', 'dependency', 'check, dependency'].map((kinds): (typeof cases)[number] => [
    `a review that names ${kinds} stops it`,
    { ...check, 'change-1': made(`important=0; tests-weakened=0; always-asked=${kinds}`) },
    new RegExp(`^stop .*names what a run may not touch: ${kinds}$`),
  ]),
]

test('the next move of a run follows from its Works', async (t) => {
  for (const [name, works, expected, judged] of cases) {
    await t.test(name, () => {
      const move = next({ ...run, judged }, (step) => works[step], redacted, 'claude-code')
      const told =
        move.kind === 'submit' ? `submit ${move.step}` : move.kind === 'judge' ? `judge ${move.made}` : move.kind === 'stop' ? `stop ${move.reason}` : move.kind
      if (typeof expected === 'string') assert.equal(told, expected)
      else assert.match(told, expected)
    })
  }
})

test('each Task says where it comes from and what holds it', () => {
  const requestOf = (works: Record<string, Step>) => {
    const move = next(run, (step) => works[step], redacted)
    assert.equal(move.kind, 'submit')
    return move as Extract<typeof move, { kind: 'submit' }>
  }
  const { constraints } = requestOf({}).request.task as { constraints: string[] }
  assert.deepEqual([constraints.length, constraints[0]], [2, 'Be brief.'])
  assert.match(constraints[1]!, /fenced block marked json/)
  assert.match(
    constraints[1]!,
    /"go" only when you show the gap in this checkout with its file and line, and [^]*one failed Work of the Host's record, [^]*by hand, or [^]*research Work/,
  )
  assert.match(constraints[1]!, /parts that are each useful: [^]*reason says what is left/)

  const first = requestOf(check)
  const task = first.request.task as { context: string; constraints: string[]; acceptance: { id: string }[] }
  assert.deepEqual(
    [first.request.workflow, first.request.tier, first.expected],
    ['development', 'frontier', ['packages/a/src/a.ts', 'packages/a/tests/a.test.ts']],
  )
  for (const text of ['loops/F3', 'e-1', 'w-check', 'w-0000000000000001', 'a Work failed', 'a.ts:3', 'It breaks.']) assert.ok(task.context.includes(text), text)
  assert.deepEqual(
    task.acceptance.map(({ id }) => id),
    ['reproduced', 'mended'],
  )
  assert.deepEqual(task.constraints, [
    'Keep b.',
    'Write only these files, and a document that has to follow the change: packages/a/src/a.ts, packages/a/tests/a.test.ts.',
  ])
})

test('a view says whether a Worker was wanting, who answered and where the answer is', () => {
  const view = (status: string, state: string, attempts: object[]) =>
    ({ id: 'w-1', status, integration: { state: 'none' }, steps: [{ id: 'report', kind: 'worker', state, attempts }] }) as unknown as WorkView
  const wanting = (state: string, ...attempts: object[]) => stepOf(view('failed', state, attempts)).unserved
  assert.deepEqual(
    [
      wanting('pending', { status: 'failed', unavailable: 'quota' }),
      wanting('failed', { status: 'lost' }, { status: 'lost' }),
      wanting('failed', { status: 'cancelled' }, { status: 'cancelled' }),
      wanting('failed', { status: 'failed' }),
    ],
    [true, true, true, false],
  )
  const opened = { ...view('failed', 'failed', [{ status: 'cancelled' }, { status: 'cancelled' }]), publication: { number: 1, attempts: [] } }
  assert.equal(stepOf(opened).unserved, false, 'a change with a pull request is not made a second time')
  const unmade = {
    ...view('failed', 'succeeded', []),
    steps: [
      ['implement', 'worker', 'succeeded'],
      ['check', 'check', 'succeeded'],
      ['review', 'worker', 'pending'],
    ].map(([id, kind, state]) => ({ id, kind, state, attempts: [] })),
  } as unknown as WorkView
  assert.equal(stepOf(unmade).unserved, false, 'nor is one whose branch or pull request could not be made')
  assert.equal(
    answeredIn(view('succeeded', 'succeeded', [{ status: 'failed', output: 'o1' }, { status: 'succeeded', output: 'o2' }, { status: 'succeeded' }])),
    'o2',
  )
  assert.equal(
    providerOfWork(
      view('succeeded', 'succeeded', [
        { status: 'succeeded', worker: 'codex/2' },
        { status: 'succeeded', worker: 'citations/note' },
      ]),
    ),
    'codex',
  )
  assert.equal(
    providerOfWork({
      ...view('succeeded', 'succeeded', [
        { status: 'succeeded', worker: 'codex/2' },
        { status: 'succeeded', worker: 'claude-code/1', output: 'o1' },
      ]),
      base: {},
    } as unknown as WorkView),
    'codex',
    'who wrote the change, not who read it',
  )
})

test('a change is stopped by a recorded decision and by the limits themselves', () => {
  for (const path of ['docs/architecture/findings-loop.md', 'docs/requirements/philosophy.md', 'packages/evolution/src/run.ts'])
    assert.match(forbidden(['c.ts', path]) ?? '', /recorded decisions or the limits/)
  assert.equal(forbidden(['c.ts']), undefined)
})

test('a run stops at what the merge rule asks about, two Accounts review or a weakened test may hide in, and not at what only needs its one review', async () => {
  const code = 'packages/work/src/index.ts'
  const files = [
    '.claude/settings.json',
    '.github/workflows/check.yml',
    'CLAUDE.md',
    'packages/git/src/index.ts',
    'packages/host/cordis.yml',
    'packages/work/src/accounts.ts',
    'scripts/analysis-check.py',
    'scripts/docs.py',
    'packages/work/workflows/development.yml',
  ]
  for (const path of files) assert.match((await asksOf([{ path, added: 1, deleted: 1 }])).join('; '), new RegExp(`^the change touches .*: ${path}$`))
  assert.match(
    (await asksOf([{ path: code, added: 1, deleted: 1, before: 'const runCheck = 1\n', after: 'const runCheck = 2\n' }])).join('; '),
    /\(runCheck\)$/,
  )
  const judging = [
    '.agents/skills/test/lean.md',
    'packages/schedule/cases/schedules.yml',
    'packages/verification/src/citations.ts',
    'packages/work/workflows/research.yml',
  ]
  assert.deepEqual(await asksOf(judging.map((path) => ({ path, added: 1, deleted: 1 }))), [])
  const tests = async (before: string, after: string) =>
    (await asksOf([{ path: 'packages/a/tests/a.test.ts', added: 1, deleted: 1, before, after }])).join('; ')
  assert.match(await tests("test('a', b)\ntest('b', b)\n", "test('a', b)\n"), /^fewer tests are in /)
  const guard = "const mac = platform === 'darwin'\n"
  const words = [
    [`${guard}test('a', { skip: mac }, b)`, `${guard}test('b', { skip: mac }, b)`],
    ['', "const data = 'test.skip()'"],
    ['', 'answer.todo.items = []'],
  ] as const
  for (const [before, after] of words) assert.match(await tests(before, after), /^a new line names a skip/, after)
})

test('a text the merge rule cannot read in time ends the reading, and holds nothing else up meanwhile', async () => {
  const path = 'packages/a/tests/a.test.ts'
  assert.deepEqual(await asksOf([{ path, added: 1, deleted: 1, before: "test('a', b)", after: "test('a', b)" }]), [])
  let turns = 0
  const timer = setInterval(() => turns++, 10)
  const answer = await asksOf([{ path, added: 1, deleted: 0, before: '', after: '/*\n'.repeat(200_000) }], 1_000)
  clearInterval(timer)
  assert.deepEqual(answer, ['the change could not be read in 1 s'])
  assert.ok(turns > 20, `${turns} turns`)
})
