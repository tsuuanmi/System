/** The rules that turn the answers of a Host into what the page shows, on made-up answers that fit `@system/api`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { operations } from '@system/api'
import { lay, type Rows } from '../src/runs.ts'
import { view, type Answers } from '../src/view.ts'
import { detail } from '../src/work.ts'
import { AT, FAILED, hostStatus, questionOf, researchList, RUNNING, SECOND, status, workerList, workList, workShow } from './support/answers.ts'

const answers = (change: Partial<Answers> = {}, statusChange?: (answer: any) => void): Answers => ({
  status: { result: status(statusChange) },
  host: { result: hostStatus() },
  workers: { result: workerList() },
  research: { result: researchList() },
  works: { result: workList() },
  shown: [
    [
      RUNNING,
      {
        result: workShow(RUNNING, [
          [
            'implement',
            'running',
            [
              ['failed', 'codex/1'],
              ['running', 'claude-code/1'],
            ],
          ],
          ['check', 'pending', []],
        ]),
      },
    ],
  ],
  ...change,
})
/** As the server sends it. */
const sent = (value: unknown) => JSON.parse(JSON.stringify(value))
const made = (change?: Partial<Answers>, statusChange?: (answer: any) => void) => sent(view(answers(change, statusChange)))

const listItem = (id: string, more: object = {}) => ({
  id,
  title: id,
  when: 'now',
  state: 'to do' as const,
  because: 'nothing is linked',
  works: [],
  pulls: [],
  ...more,
})
/** The tasks of the Project shop, whose items `todo.list` gives. */
const tasksOf = (items: ReturnType<typeof listItem>[], change?: (answer: any) => void) =>
  made({ lists: [['shop', { result: { project: 'shop', items, doneEarlier: 0 } }]] }, change).tasks

test('a task stands in the column of its state: stalled when the Host says so, whatever its reason, and later when it waits for a when that begins with after-', () => {
  const rows: [column: string, state: string, because: string, more?: object][] = [
    ['waiting', 'waiting', 'one more month?'],
    ['todo', 'to do', 'nothing is linked'],
    ['done', 'done', '#12 is merged', { when: 'after-stable' }],
    ['unknown', 'unknown', 'the pull requests were not read', { when: 'after-stable' }],
    ['later', 'waiting', 'one more month?', { when: 'after-stable' }],
    ['later', 'to do', 'nothing is linked', { when: 'after-stable' }],
    ['todo', 'to do', 'nothing is linked', { when: 'afterwards' }],
    ['progress', 'in progress', `${RUNNING} runs`, { when: 'after-stable', works: [{ id: RUNNING, workflow: 'development', status: 'running' }] }],
    ['stalled', 'in progress', 'a word', { stalled: true }],
    ['progress', 'in progress', `its last Work ${FAILED} failed`],
  ]
  const tasks = tasksOf(rows.map(([, state, because, more], n) => listItem(`t${n}`, { state, because, ...more })))
  assert.deepEqual(
    tasks.map((task: any, n: number) => [task.column, rows[n]![2]]),
    rows.map(([column, , because]) => [column, because]),
  )
})

test('a number of a reason links to the pull request of its task, else to the open one that status lists, and to none where it could be another', () => {
  const own = (number: number, repository = 'example/shop') => ({ repository, number, state: 'open' })
  const url = (number: number, repository = 'example/shop') => `https://github.com/${repository}/pull/${number}`
  const listed = 'https://example.com/shop/pull/41'
  const two = (answer: any) => void answer.pullRequests.items.push({ repository: 'example/garden', open: { items: [], omitted: 0 } })
  const left = (answer: any) => void (answer.pullRequests.omitted = 1)
  const other = 'example/other'
  for (const [because, links, pulls = [], change] of [
    [
      '#306, #298 and 2 more are open',
      [
        ['#306', url(306)],
        ['#298', url(298)],
      ],
      [own(306), own(298), own(290)],
    ],
    ['example/shop#41 is open', [['example/shop#41', listed]]],
    ['see #41', [['#41', listed]], [own(7)]],
    // With a second repository, or one that was left out, a number alone is of none.
    ['#41 and example/shop#41 are open', [['#41'], ['example/shop#41', listed]], [], two],
    ['#41 is open', [['#41']], [], left],
    // Two of the task have the number, or the only one is of another repository.
    ['#41 and example/other#41 are open', [['#41'], ['example/other#41', url(41, other)]], [own(41), own(41, other)]],
    ['#41 is open; example/other#41 is open', [['#41'], ['example/other#41', url(41, other)]], [own(41, other)]],
    // Cut numbers and other words.
    [`${RUNNING} waits for #4…`, []],
    ['item#41 is to do', []],
  ] as [string, [string, string?][], object[]?, ((answer: any) => void)?][])
    assert.deepEqual(
      tasksOf([listItem('a', { because, pulls })], change)[0].pulls.map((pull: any) => (pull.url ? [pull.ref, pull.url] : [pull.ref])),
      links,
      because,
    )
})

test('a Project has every item of todo.list with its Works, its pull requests and its goal; where that fails, what status gives, what it leaves out and why', () => {
  const run = (id: string, status = 'running') => [{ id, workflow: 'development', status }]
  const items = [
    listItem('runs', {
      byHand: 'doing',
      works: run(RUNNING),
      pulls: [
        { repository: 'example/shop', number: 7, state: 'merged' },
        { number: 9, unknown: 'no destination' },
      ],
    }),
    // The Work that its words name is not its own.
    listItem('asks', { state: 'waiting', because: `Which, before ${RUNNING} ends?` }),
    listItem('done', { doneAt: AT, works: run(FAILED, 'failed'), goal: 'library/books' }),
  ]
  const status = (answer: any) => {
    const list = {
      items: [{ id: 'given', title: 'given', when: 'now', state: 'to do', because: 'nothing is linked' }],
      omitted: 7,
      omittedNotDone: 7,
      doneEarlier: 3,
    }
    answer.todo.items = ['shop', 'library', 'garden'].map((project) => ({ project, list }))
    answer.todo.items.push({ project: 'kitchen', list: { items: [], omitted: 0, omittedNotDone: 0, doneEarlier: 0 } })
  }
  const all = made(
    {
      lists: [
        ['shop', { result: { project: 'shop', items, doneEarlier: 2 } }],
        ['library', { failed: 'gone' }],
        ['garden', { failed: 'late' }],
      ],
    },
    status,
  )
  assert.deepEqual(
    all.tasks.map((task: any) => [task.project, task.id, task.runs, task.doneAt, task.goal]),
    [
      ['shop', 'runs', [RUNNING], undefined, undefined],
      ['shop', 'asks', [], undefined, undefined],
      ['shop', 'done', [], AT, 'library/books'],
      ['library', 'given', [], undefined, undefined],
      ['garden', 'given', [], undefined, undefined],
    ],
  )
  assert.deepEqual(all.tasks[0].prs, [
    { number: 7, state: 'merged', url: 'https://github.com/example/shop/pull/7' },
    { number: 9, unknown: 'no destination' },
  ])
  assert.deepEqual([all.tasksLeft, all.doneEarlier, all.tasksWhole], [{ library: 7, garden: 7 }, { shop: 2, library: 3, garden: 3 }, ['shop', 'kitchen']])
  assert.deepEqual(all.unknown, ['todo.list library: gone', 'todo.list garden: late'])
})

test('a running Work that no item holds is a task with its ID, after those of the lists, also where its list could not be read; one that an item holds is not', () => {
  const held = [listItem('runs', { works: [{ id: RUNNING, workflow: 'development', status: 'running' }] })]
  const all = (list: object, status?: (answer: any) => void) =>
    made({ lists: [['shop', list as never]] }, status).tasks.filter((task: any) => task.runs.includes(RUNNING))
  const alone = {
    unlisted: true,
    project: 'shop',
    id: RUNNING,
    title: 'The export command writes CSV',
    column: 'progress',
    runs: [RUNNING],
  }
  for (const list of [{ result: { project: 'shop', items: [], doneEarlier: 0 } }, { failed: 'gone' }]) {
    const [task, ...more] = all(
      list,
      (answer) => (answer.todo.items = [{ project: 'shop', list: { items: [], omitted: 0, omittedNotDone: 0, doneEarlier: 0 } }]),
    )
    assert.deepEqual([Object.fromEntries(Object.keys(alone).map((key) => [key, task[key]])), more], [alone, []])
    assert.deepEqual(
      task.works.map(({ id, status }: any) => [id, status]),
      [[RUNNING, 'running']],
    )
  }
  assert.deepEqual(
    all({ result: { project: 'shop', items: held, doneEarlier: 0 } }).map(({ id }: any) => id),
    ['runs'],
  )
})

test('a running Work has its step and the Workers at work, and what it waits for only where none is; an Attempt not confirmed stopped is none', () => {
  const stuck = (id: string) => `Attempt ${id} of an earlier Host is not confirmed stopped`
  const two: Parameters<typeof workShow>[1] = [
    ['report-0', 'running', [['running', 'codex/1']]],
    ['report-1', 'running', [['running', 'muse-website/1']]],
  ]
  const onStep = 'the Worker codex/1 on step implement'
  for (const [waiting, steps, expected, unconfirmed = []] of [
    ['a free Slot', two, ['report-0', ['codex/1', 'muse-website/1'], undefined]],
    ['a free Slot', [['implement', 'pending', []]], [undefined, [], 'a free Slot']],
    [stuck('report-0-0'), two, ['report-0', ['muse-website/1'], stuck('report-0-0')]],
    ['a free Slot', two, ['report-0', [], 'a free Slot'], ['report-0-0', 'report-1-0']],
    // The step has ended since `status` said so.
    [onStep, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], [undefined, [], undefined]],
    [onStep, [['implement', 'pending', []]], [undefined, [], onStep]],
    // One that was not read one by one.
    [onStep, undefined, ['implement', ['codex/1'], undefined]],
    ['the Check "check" on 1a2b3c4d5e6f', undefined, ['check', [], undefined]],
    ['a Check: 2 of 2 running', undefined, [undefined, [], 'a Check: 2 of 2 running']],
  ] as [string, Parameters<typeof workShow>[1] | undefined, [string | undefined, string[], string | undefined], string[]?][]) {
    const [run] = made({ shown: steps ? [[RUNNING, { result: workShow(RUNNING, steps) }]] : [] }, (answer) => {
      answer.running.items[0].waiting = waiting
      answer.host.unconfirmed = { items: unconfirmed, omitted: 0 }
    }).running
    assert.deepEqual([run.step, run.workers, run.waiting], expected, `${waiting} ${steps?.length}`)
  }
  // The step began with the first of its Attempts that started, which a Work that was not read one by one does not tell.
  const tried = workShow(RUNNING, [
    ['implement', 'succeeded', [['succeeded', 'codex/1']]],
    [
      'review',
      'running',
      [
        ['lost', 'codex/1'],
        ['failed', 'codex/1'],
        ['running', 'codex/1'],
      ],
    ],
  ])
  for (const [step, attempt, startedAt] of [
    [0, 0, '2026-01-15T08:10:00.000Z'],
    [1, 1, '2026-01-15T08:20:00.000Z'],
    [1, 2, '2026-01-15T08:30:00.000Z'],
  ] as const)
    Object.assign(tried.steps[step]!.attempts[attempt]!, { startedAt })
  assert.equal(made({ shown: [[RUNNING, { result: tried }]] }).running[0].stepSince, '2026-01-15T08:20:00.000Z')
  assert.equal(made().running.find((run: any) => run.id !== RUNNING)?.stepSince, undefined)
  const work = { ...workShow(RUNNING, two), waiting: stuck('report-0-0') }
  assert.deepEqual(
    detail(work, undefined, ['report-1-0']).steps.map((step) => step.attempts[0]!.status),
    ['not confirmed stopped', 'not confirmed stopped'],
  )
})

test('an Account that status reports as signed out needs a sign-in, whatever state its Worker has', () => {
  const [first] = workerList().workers
  const { accounts } = made({}, (answer) => {
    answer.accounts.items = [{ account: 'claude-code/1', state: 'headroom', signedOutSince: AT, used: {} }]
  })
  assert.equal(accounts[0].state, 'signed-out')
  // One that only the sign-ins it asks for name, and one that nothing names.
  const named = made(
    { workers: { result: { workers: ['headroom', 'blind', 'blind'].map((state, n) => ({ ...first!, ref: `muse-website/${n + 1}`, state })) } as any } },
    (answer) => {
      answer.accounts.items = []
      answer.operator.signedOut.items = [{ account: 'muse-website/1', since: AT }, { account: 'muse-website/2' }]
    },
  )
  assert.deepEqual(
    named.accounts.map(({ ref, state }: any) => [ref, state]),
    [
      ['muse-website/1', 'signed-out'],
      ['muse-website/2', 'signed-out'],
      ['muse-website/3', 'blind'],
    ],
  )
})

test('only the key of an Account of System gives a label', () => {
  const names = {
    result: new Map([
      ['claude-code/1', { label: 'Night work' }],
      ['feat/ui', { label: 'Nobody' }],
      ['codex/7', { label: 'Gone' }],
    ]),
  }
  assert.deepEqual(made({ names }).labels, { 'claude-code/1': 'Night work' })
  // Without worker.list, the Workers of running Works and the Accounts status names are still Accounts.
  assert.deepEqual(made({ names, workers: { failed: 'no' } }).labels, { 'claude-code/1': 'Night work' })
})

test('a failed status means System could not be read', () => {
  assert.throws(() => view(answers({ status: { failed: 'not connected: no Host' } })), /not connected: no Host/)
})

test('any other operation that fails leaves its part empty and adds one line to unknown', () => {
  const parts = { host: ['host.status', 'schedules'], workers: ['worker.list', 'accounts'], research: ['research.list', 'results'] } as const
  for (const [answer, [operation, part]] of Object.entries(parts)) {
    const all = made({ [answer]: { failed: 'refused: not here' } })
    assert.deepEqual(all[part], [], part)
    assert.deepEqual(all.unknown, [`${operation}: refused: not here`])
    assert.equal(all.running.length, 1)
  }
  const unlisted = made({ works: { failed: 'no' } })
  assert.deepEqual(
    unlisted.schedules.map((one: any) => [one.name, one.project]),
    [
      ['shop-formats', undefined],
      ['library-search', undefined],
    ],
  )
  assert.deepEqual(unlisted.unknown, ['work.list: no'])
  const unshown = made({ shown: [[RUNNING, { failed: 'no Work' }]] })
  assert.deepEqual([unshown.running[0].workers, unshown.running[0].step, unshown.unknown], [[], undefined, [`work.show ${RUNNING}: no Work`]])
})

test('a question is whole where the list of its Project has the same one, and as status cut it else; its pull requests have their address; an item that is asked about while its Work runs has that Work', () => {
  const pulls = [
    { repository: 'example/shop', number: 41, state: 'open' },
    { repository: 'example/shop', number: 9, state: 'merged' },
    { number: 7, unknown: 'no' },
  ]
  const { question, recommend, askedAt } = questionOf('Merge?')
  const row = { id: 'csv', title: 'T', when: 'now', state: 'waiting', because: `${RUNNING} runs; the operator is asked: Merge ${SECOND}?` }
  const change = (answer: any) => {
    answer.operator.asked.items = [questionOf('Merge?', { detail: 'It is…', pulls })]
    answer.todo.items[0].list.items = [row]
  }
  const list = (asked: object): any => ({
    lists: [['shop', { result: { project: 'shop', doneEarlier: 0, items: [{ ...row, works: [], pulls: [], asked }] } }]],
  })
  const whole = { question, recommend, askedAt, detail: 'It is long.', pulls }
  const seen = (more: object) => made(more, change).asked.map(({ detail, at }: any) => [detail, at])
  assert.deepEqual(seen({}), [['It is…', askedAt]])
  assert.deepEqual(seen(list(whole)), [['It is long.', askedAt]])
  // Another question was asked between the two reads.
  assert.deepEqual(seen(list({ ...whole, askedAt: AT })), [['It is…', askedAt]])
  const { asked, tasks } = made({}, change)
  assert.deepEqual(
    asked[0].pulls.map(({ number, url }: any) => [number, url]),
    [
      [41, 'https://example.com/shop/pull/41'],
      [9, 'https://github.com/example/shop/pull/9'],
      [7, undefined],
    ],
  )
  assert.deepEqual(tasks[0].runs, [RUNNING], 'not the one that the question names')
})

test('a Work of a dialog has its steps and Attempts with long texts cut, and no time the answer does not give', () => {
  const work = workShow(RUNNING, [['implement', 'succeeded', [['succeeded', 'codex/1']]]])
  Object.assign(work, { status: 'succeeded', updatedAt: '2026-01-15T09:10:00.000Z', reason: 'r'.repeat(5000) })
  Object.assign(work.steps[0]!.attempts[0]!, {
    model: 'gpt',
    summary: 's'.repeat(9000),
    usage: { durationMs: 1000, inputTokens: 10, outputTokens: 2 },
    report: { status: 'done', reason: '', criteria: [{ id: 'one', status: 'unmet', evidence: 'e'.repeat(9000) }] },
  })
  const one = sent(detail(work, 'T'.repeat(900)))
  assert.equal(one.took, 600_000)
  assert.ok(one.title.length <= 301 && one.reason.length <= 601)
  const { said, ...tried } = one.steps[0].attempts[0]
  assert.deepEqual([said.length, tried.criteria[0].evidence.length], [4001, 4001])
  assert.deepEqual(
    { ...tried, criteria: undefined },
    { status: 'succeeded', worker: 'codex/1', model: 'gpt', ms: 1000, inputTokens: 10, outputTokens: 2, criteria: undefined },
  )
  assert.deepEqual([one.steps[0].ms, one.steps[0].uncosted, one.steps[0].untimed], [1000, 1, undefined])
  // The Verdict is of the Check that gave it: one that was lost after it has no time.
  const checks = workShow(RUNNING, [
    ['check', 'failed', [['failed', 'host']]],
    [
      'check-1',
      'failed',
      [
        ['lost', 'host'],
        ['lost', 'host'],
      ],
    ],
  ])
  checks.check = { verdict: 'fail', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 1, timedOut: false, durationMs: 600_000 }
  const figures = () => sent(detail(checks)).steps.map((step: any) => [step.ms, step.untimed])
  const timed = [
    [600_000, undefined],
    [undefined, 2],
  ]
  assert.deepEqual(figures(), timed)
  for (const one of checks.steps.flatMap(({ attempts }) => attempts))
    Object.assign(one, { startedAt: '2026-01-15T08:00:00.000Z', endedAt: '2026-01-15T08:10:00.000Z' })
  assert.deepEqual(figures(), timed)
  const many = workShow(RUNNING, [['implement', 'running', Array.from({ length: 23 }, (): [string, string] => ['lost', 'codex/1'])]])
  Object.assign(many.steps[0]!.attempts.at(-1)!, {
    report: {
      status: 'done',
      reason: '',
      criteria: Array.from({ length: 52 }, (_, n) => ({ id: `c${n}`, status: n === 51 ? 'unmet' : 'met', evidence: 'x' })),
    },
  })
  Object.assign(many.steps[0]!.attempts[0]!, { startedAt: '2026-01-15T07:00:00.000Z' })
  const [step] = sent(detail(many)).steps
  // The first try is not among those that are sent, but when it began is.
  assert.equal(step.began, '2026-01-15T07:00:00.000Z')
  assert.deepEqual([step.attempts.length, step.earlier, step.attempts.at(-1).criteria.length, step.attempts.at(-1).criteriaLeft], [20, 3, 50, 2])
  // Of the criteria those that are not met are kept first.
  assert.deepEqual([step.attempts.at(-1).criteria[0].id, step.attempts.at(-1).criteria.at(-1).id], ['c51', 'c48'])
  // The verdicts of a reader are bounded as the criteria are: first those that are not met, last those that say nothing.
  const read = workShow(RUNNING, [['review', 'succeeded', [['succeeded', 'codex/1']]]])
  const reading = (count: number, more: object = {}) => {
    const verdicts = Array.from({ length: count }, (_, n) => ({
      label: `0123abcd/c${n}`,
      word: n === 51 ? 'not-met' : n === 50 ? 'met' : 'unknown',
      evidence: 'e'.repeat(9000),
    }))
    Object.assign(read.steps[0]!.attempts[0]!, { reading: { commit: 'a'.repeat(40), verdicts, ...more } })
    return sent(detail(read)).steps[0].attempts[0].reading
  }
  const kept = reading(52, { omitted: 3 })
  assert.deepEqual(
    [kept.commit, kept.verdicts.length, kept.left, kept.verdicts.slice(0, 3).map(({ label, word, evidence }: any) => [label, word, evidence.length])],
    [
      'a'.repeat(40),
      50,
      5,
      [
        ['0123abcd/c51', 'not-met', 4001],
        ['0123abcd/c50', 'met', 4001],
        ['0123abcd/c0', 'unknown', 4001],
      ],
    ],
  )
  assert.equal(reading(50).left, undefined)
  assert.equal(reading(1, { important: 2 }).important, 2)
  // A review whose text could not be read is not one without verdicts.
  assert.deepEqual([reading(0), reading(0, { verdicts: undefined })], [{ commit: 'a'.repeat(40), verdicts: [] }, { commit: 'a'.repeat(40) }])
  // A publication that was tried again moved the time of the last event: the end is not known.
  Object.assign(work, {
    publication: {
      attempts: [
        { at: AT, outcome: 'failed', reason: 'no network' },
        { at: AT, outcome: 'opened', number: 3, url: 'https://example.com/pull/3' },
      ],
      number: 3,
      url: 'https://example.com/pull/3',
    },
  })
  assert.equal(sent(detail(work)).took, undefined)
  assert.deepEqual(sent(detail(work)).published, { number: 3, url: 'https://example.com/pull/3' })
  // What a Work published for its steps came before its end, also what was tried again, unless it is the last event.
  const [first, again, review] = [
    { at: AT, outcome: 'failed', step: 'implement' },
    { at: AT, outcome: 'opened', step: 'implement' },
    { at: AT, outcome: 'opened', step: 'review' },
  ]
  const tookAfter = (...attempts: object[]) => sent(detail(Object.assign(work, { publication: { attempts } }))).took
  assert.deepEqual(
    [
      tookAfter(again!, review!),
      tookAfter(first!, again!, review!),
      tookAfter(again!, { ...review!, outcome: 'failed' }, { ...review!, at: '2026-01-15T09:10:00.000Z' }),
    ],
    [600_000, 600_000, undefined],
  )
  assert.equal(sent(detail(Object.assign(work, { status: 'running', publication: undefined }))).took, undefined)
})

test('a Work of a dialog names the pull request it published to or reviews', () => {
  const work = workShow(RUNNING, [])
  assert.equal(detail(work).pr, undefined)
  assert.equal(
    detail({ ...work, reviews: { work: SECOND, number: 290, url: 'https://example.com/pull/290', head: 'a'.repeat(40), mergeBase: 'a'.repeat(40) } }).pr,
    290,
  )
  assert.equal(detail({ ...work, publication: { attempts: [], number: 291 } }).pr, 291)
})

/** The rows of a short read: each Work with what its row has of its own. */
const rowsOf = (rows: Record<string, object>): Rows =>
  new Map(
    operations['work.list'].result
      .parse({
        works: Object.entries(rows).map(([id, more]) => ({ id, status: 'running', workflow: 'development', project: 'shop', admittedAt: AT, ...more })),
      })
      .works.map((row) => [row.id, row]),
  )
const since = '2026-01-15T09:05:00.000Z'

test('what runs now says the step of each Work; where a row does not, as of an older Host, or there is none, the step of the whole read stays', () => {
  const whole = view(answers({}, (answer) => (answer.running.items[0].waiting = 'a free Slot')))
  const [was] = whole.running
  assert.deepEqual([was!.step, was!.workers, was!.waiting], ['implement', ['claude-code/1'], undefined])
  const waits = view(
    answers(
      { shown: [[RUNNING, { result: workShow(RUNNING, [['implement', 'pending', []]]) }]] },
      (answer) => (answer.running.items[0].waiting = 'a free Slot'),
    ),
  )
  const now = (rows: Record<string, object>, from = whole) =>
    lay(from, rowsOf(rows)).running.map(({ id, step, stepSince, workers, waiting }) => [id, step, stepSince, workers, waiting])
  for (const rows of [{}, { [RUNNING]: {} }] as Record<string, object>[])
    assert.deepEqual(now(rows), [[RUNNING, 'implement', undefined, ['claude-code/1'], undefined]])
  assert.deepEqual(now({ [RUNNING]: { runs: { step: 'implement', check: false, since } } }), [[RUNNING, 'implement', since, ['claude-code/1'], undefined]])
  // Whose Worker runs another step is not known.
  assert.deepEqual(now({ [RUNNING]: { runs: { step: 'check', check: true, since } } }), [[RUNNING, 'check', since, [], undefined]])
  // A Work of which nothing runs waits, also where what for is not known.
  const unsaid = 'what the next whole read says'
  assert.deepEqual(now({ [RUNNING]: { runs: {} }, [SECOND]: { runs: {} } }), [
    [RUNNING, undefined, undefined, [], unsaid],
    [SECOND, undefined, undefined, [], unsaid],
  ])
  assert.deepEqual(now({ [RUNNING]: { runs: {} } }, waits), [[RUNNING, undefined, undefined, [], 'a free Slot']])
  assert.deepEqual(now({ [RUNNING]: { runs: { step: 'implement', check: false, since } } }, waits), [[RUNNING, 'implement', since, [], undefined]])
  assert.deepEqual(now({ [SECOND]: {} })[1], [SECOND, undefined, undefined, [], undefined], 'a new one of an older Host')
})

test('a Work that has ended runs nowhere in the view, and one that began is a task of its own; what the lists know to have ended does not run again', () => {
  const research = { ...researchList().results[0]!, work: SECOND, status: 'running' as const }
  const item = listItem('two', {
    state: 'in progress',
    because: `#12 is open; ${RUNNING}, ${SECOND} run`,
    works: [
      { id: RUNNING, workflow: 'development', status: 'running' },
      { id: SECOND, workflow: 'research', status: 'running' },
      { id: FAILED, workflow: 'development', status: 'succeeded' },
    ],
  })
  const whole = view(
    answers(
      {
        shown: [],
        research: { result: { results: [research] } },
        lists: [['shop', { result: { project: 'shop', items: [item], doneEarlier: 0 } } as never]],
      },
      (answer) => {
        answer.running.items.push({ id: SECOND, workflow: 'research', project: 'shop', admittedAt: AT })
        answer.running.omitted = 1
      },
    ),
  )
  const began = 'w-00000000000000aa'
  const review = { project: 'library', reviews: { number: 41, url: 'https://example.com/shop/pull/41' }, admittedAt: since }
  const laid = lay(whole, rowsOf({ [began]: review, [SECOND]: { status: 'failed' }, [FAILED]: {}, [RUNNING]: {} }))
  assert.deepEqual([laid.running.map(({ id }) => id), laid.runningLeft, laid.results[0]!.status], [[RUNNING, began], 0, 'failed'])
  const [two, alone, ...more] = laid.tasks
  assert.deepEqual(
    [two!.because, two!.runs, two!.works!.map(({ status }) => status), two!.column],
    [`#12 is open; ${RUNNING} runs`, [RUNNING], ['running', 'failed', 'succeeded'], 'progress'],
  )
  assert.deepEqual([alone!.id, alone!.title, alone!.project, alone!.runs, more], [began, 'A receipt shows the tax', 'library', [began], []])
  assert.ok(laid.projects.includes('library'))
  const none = lay(whole, rowsOf({ [SECOND]: { status: 'failed' }, [RUNNING]: { status: 'succeeded' } }))
  assert.deepEqual([none.running, none.tasks.map(({ because, runs }) => [because, runs])], [[], [[`#12 is open; ${RUNNING}, ${SECOND} ended`, []]]])
  // A task that a Work was by itself goes with it.
  const sole = view(answers({}, (answer) => (answer.todo.items = [])))
  assert.deepEqual([sole.tasks.length, lay(sole, rowsOf({ [RUNNING]: { status: 'succeeded' } })).tasks], [1, []])
})
