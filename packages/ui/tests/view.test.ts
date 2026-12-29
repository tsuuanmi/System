/** The rules that turn the answers of a Host into what the page shows, on made-up answers that fit `@system/api`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stateOf, statesOf } from '../../host/src/todo.ts'
import { view, type Answers } from '../src/view.ts'
import { detail } from '../src/work.ts'
import { AT, FAILED, hostStatus, researchList, RUNNING, SECOND, status, workerList, workList, workShow } from './support/answers.ts'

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
/** The line for the one Project of the answers whose notes do not tell. */
/** As the server sends it. */
const sent = (value: unknown) => JSON.parse(JSON.stringify(value))
const made = (change?: Partial<Answers>, statusChange?: (answer: any) => void) => sent(view(answers(change, statusChange)))

test('a task stands in the column of its state, one in progress that has nothing further linked is stalled, and one that waits or is to do is put off by a when that begins with after-', () => {
  const rows = [
    ['waiting', 'one more month?'],
    ['to do', 'nothing is linked'],
    ['done', '#12 is merged'],
    ['unknown', 'the pull requests were not read'],
    ['in progress', `${RUNNING} runs`],
    ['in progress', `${FAILED} succeeded without a pull request; nothing further is linked`],
    ['to do', 'nothing further is linked'],
    ['waiting', 'one more month?', 'after-stable'],
    ['to do', 'nothing is linked', 'after-stable'],
    ['done', '#12 is merged', 'after-stable'],
    ['unknown', 'the pull requests were not read', 'after-stable'],
    ['in progress', `${RUNNING} runs`, 'after-stable'],
    ['in progress', `${FAILED} succeeded without a pull request; nothing further is linked`, 'after-stable'],
    ['waiting', 'one more month?', 'before-01-01'],
    ['to do', 'nothing is linked', 'the-day-after-stable'],
    ['to do', 'nothing is linked', 'afterwards'],
  ]
  const { tasks, tasksLeft, tasksUnknown, projects } = made({}, (answer) => {
    answer.todo.items = [
      {
        project: 'shop',
        list: {
          items: rows.map(([state, because, when = 'now'], n) => ({ id: `t${n}`, title: `Task ${n}`, when, state, because })),
          omitted: 4,
          omittedNotDone: 4,
          doneEarlier: 0,
        },
      },
      { project: 'garden', unknown: 'TODO.yml is not YAML' },
      { project: 'kitchen', none: true },
    ]
  })
  assert.deepEqual(
    tasks.map((task: any) => task.column),
    [
      'waiting',
      'todo',
      'done',
      'unknown',
      'progress',
      'stalled',
      'todo',
      'later',
      'later',
      'done',
      'unknown',
      'progress',
      'stalled',
      'waiting',
      'todo',
      'todo',
    ],
  )
  assert.deepEqual(tasksLeft, { shop: 4 })
  assert.deepEqual(tasksUnknown, { garden: 'TODO.yml is not YAML' })
  assert.deepEqual(projects, ['shop', 'garden', 'kitchen', 'library'])
})

test('a task has the Workers of the running Works its because names, and its pull requests with the address of those status lists as open', () => {
  const { tasks } = made({}, (answer) => {
    answer.todo.items[0].list.items = [
      { id: 'a', title: 'A', when: 'now', state: 'in progress', because: `${RUNNING} runs; #41 is open` },
      { id: 'b', title: 'B', when: 'now', state: 'in progress', because: `${FAILED} failed; #12, other/repo#41 are merged` },
    ]
  })
  assert.deepEqual(
    tasks.map(({ workers, pulls }: any) => ({ workers, pulls })),
    [
      { workers: ['claude-code/1'], pulls: [{ ref: '#41', number: 41, url: 'https://example.com/shop/pull/41' }] },
      // #41 of another repository is not the open one of this repository.
      {
        workers: [],
        pulls: [
          { ref: '#12', number: 12 },
          { ref: 'other/repo#41', number: 41 },
        ],
      },
    ],
  )
})

test('a task that waits for a running Work has no Worker of it, and one whose own Work runs has that of its own', () => {
  const works = [{ id: RUNNING, workflow: 'development', status: 'running' as const }]
  const items = [
    { id: 'waits', state: 'waiting', because: `${RUNNING} runs`, works: [] },
    { id: 'asks', state: 'waiting', because: `Which?; ${RUNNING} runs`, works: [] },
    { id: 'own', state: 'in progress', because: `${RUNNING} runs`, works },
    { id: 'both', state: 'in progress', because: `${RUNNING} runs; the list says it waits for: ${SECOND} runs`, works },
    { id: 'cut', state: 'in progress', because: `${RUNNING} runs; the li…; ${SECOND} runs`, works },
  ].map((one) => ({ title: one.id, when: 'now', pulls: [], ...one }))
  const shown: Answers['shown'] = [
    [RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }],
    [SECOND, { result: workShow(SECOND, [['implement', 'running', [['running', 'codex/1']]]]) }],
  ]
  for (const whole of [true, false]) {
    const { tasks } = made({ shown, ...(whole ? { lists: [['shop', { result: { project: 'shop', doneEarlier: 0, items } as never }]] } : {}) }, (answer) => {
      answer.running.items.push({ ...answer.running.items[0], id: SECOND })
      answer.todo.items[0].list.items = whole ? [] : items.map(({ works: _works, pulls: _pulls, ...one }) => one)
    })
    assert.deepEqual(
      tasks.map(({ id, workers, unsure }: any) => [id, workers, unsure]),
      items.map(({ id, works }) => [id, works.length ? ['claude-code/1'] : [], undefined]),
      whole ? 'todo.list' : 'status alone',
    )
  }
})

test('a number alone is a link only when status lists one repository and left none out, and a cut number or item#41 names no pull request', () => {
  const because = '#41 and example/shop#41 are open'
  const pullsOf = (text: string, change: (answer: any) => void = () => {}) =>
    made({}, (answer) => {
      answer.todo.items[0].list.items = [{ id: 'a', title: 'A', when: 'now', state: 'in progress', because: text }]
      change(answer)
    }).tasks[0].pulls
  const url = 'https://example.com/shop/pull/41'
  const named = { ref: 'example/shop#41', number: 41, url }
  assert.deepEqual(pullsOf(because), [{ ref: '#41', number: 41, url }, named])
  assert.deepEqual(
    pullsOf(because, (answer) => {
      answer.pullRequests.items.push({ repository: 'example/garden', open: { items: [], omitted: 0 } })
    }),
    [{ ref: '#41', number: 41 }, named],
  )
  assert.deepEqual(
    pullsOf(because, (answer) => {
      answer.pullRequests.omitted = 1
    }),
    [{ ref: '#41', number: 41 }, named],
  )
  assert.deepEqual(pullsOf(`${RUNNING} waits for #4…`), [])
  assert.deepEqual(pullsOf('the merge of #41…'), [])
  assert.deepEqual(pullsOf('item#41 is to do'), [])
})

test('a running Work with a running Attempt has its step and Workers, and only one without has what it waits for', () => {
  const { running, runningLeft } = made(
    {
      shown: [
        [
          RUNNING,
          {
            result: workShow(RUNNING, [
              ['report-0', 'succeeded', [['succeeded', 'codex/1']]],
              ['report-1', 'running', [['running', 'muse-website/1']]],
              [
                'report-2',
                'running',
                [
                  ['lost', 'codex/1'],
                  ['running', 'chatgpt-website/1'],
                ],
              ],
            ]),
          },
        ],
        [SECOND, { result: workShow(SECOND, [['implement', 'pending', []]]) }],
      ],
    },
    (answer) => {
      // status says what a Work waits for also while its Attempt runs.
      answer.running = {
        items: [
          { ...answer.running.items[0], waiting: 'the Worker muse-website/1 on step report-1' },
          { id: SECOND, workflow: 'development', admittedAt: AT, waiting: 'a free Slot' },
          { id: FAILED, workflow: 'development', admittedAt: AT, waiting: 'the Worker codex/1 on step implement' },
        ],
        omitted: 3,
      }
    },
  )
  assert.deepEqual(running, [
    {
      id: RUNNING,
      title: 'The export command writes CSV',
      project: 'shop',
      workflow: 'development',
      since: '2026-01-15T08:41:00.000Z',
      step: 'report-1',
      workers: ['muse-website/1', 'chatgpt-website/1'],
    },
    { id: SECOND, workflow: 'development', since: AT, workers: [], waiting: 'a free Slot' },
    // Not read one by one: what it "waits for" is the Worker that runs it.
    { id: FAILED, workflow: 'development', since: AT, step: 'implement', workers: ['codex/1'] },
  ])
  assert.equal(runningLeft, 3)
})

test('a Schedule has the title and Project of its last Work in work.list, and without them only its name', () => {
  assert.deepEqual(made().schedules, [
    {
      name: 'shop-formats',
      title: 'Which CSV dialects do spreadsheets read?',
      project: 'shop',
      nextAt: '2026-01-15T12:00:00.000Z',
      last: 'running',
      troubles: [],
    },
    { name: 'library-search', reason: 'calendar', last: 'failed', troubles: ['2 questions in a row ended without an answer'] },
  ])
})

test('only Accounts are listed, with their quota windows and since when one is signed out', () => {
  assert.deepEqual(made().accounts, [
    { ref: 'claude-code/1', state: 'headroom', windows: [{ name: 'five_hour', used: 35, resetsAt: '2026-01-15T11:00:00.000Z', readAt: AT }] },
    { ref: 'codex/1', state: 'over', until: '2026-01-16T02:00:00.000Z', windows: [] },
    { ref: 'gemini-website/2', state: 'signed-out', signedOutSince: '2026-01-15T03:00:00.000Z', windows: [] },
  ])
})

test('an Account status reports as signed out since a time needs a sign-in, whatever state its Worker has', () => {
  const { accounts } = made({}, (answer) => {
    answer.accounts.items = [{ account: 'claude-code/1', state: 'headroom', signedOutSince: AT, used: {} }]
  })
  assert.equal(accounts[0].state, 'signed-out')
})

test('the page gets the Host, the ended Works, the asked, the results and the open pull requests', () => {
  const all = made()
  assert.equal(all.at, AT)
  assert.deepEqual(all.host, { ready: true, release: 'aaaaaaa', problems: [] })
  assert.deepEqual(all.asked, [{ project: 'shop', note: 'keep the old import command?', changedAt: '2026-01-15T08:40:00.000Z' }])
  assert.deepEqual(all.signedOut, [{ account: 'gemini-website/2', since: '2026-01-15T03:00:00.000Z' }])
  assert.deepEqual(all.ended, {
    since: '2026-01-14T09:00:00.000Z',
    succeeded: 37,
    failed: 2,
    notPublished: 1,
    reasons: [{ reason: 'the Check failed on a commit', count: 2 }],
    done: [{ id: 'w-0000000000000006', workflow: 'development', at: '2026-01-15T05:00:00.000Z' }],
    // The Works of Schedules that no answer tells apart.
    scheduled: 34,
    latest: [
      {
        id: FAILED,
        title: 'The import skips empty lines',
        project: 'shop',
        at: '2026-01-15T06:00:00.000Z',
        status: 'failed',
        reason: 'the Check "check" failed on 1a2b3c4',
      },
    ],
  })
  // Off that count go the three that another answer says published no change: 21, 22 and the result. As many as `latest`
  // left out may be among these, and are not of a Schedule.
  const told = (id: number, more: object = {}) => ({
    id: `w-00000000000000${String(id).padStart(2, '0')}`,
    workflow: 'review',
    status: 'succeeded',
    admittedAt: AT,
    ...more,
  })
  const works = [
    told(21),
    told(22),
    told(6),
    told(23, { workflow: 'development' }),
    told(24, { workflow: undefined }),
    told(25, { status: 'failed' }),
    told(26, { admittedAt: '2026-01-14T08:00:00.000Z' }),
  ]
  const dated = researchList()
  dated.results[0]!.endedAt = AT
  for (const [omitted, scheduled] of [
    [0, 31],
    [1, 32],
    [9, 34],
  ]) {
    assert.equal(
      made({ works: { result: { works } as any }, research: { result: dated } }, (answer) => {
        answer.ended.latest.omitted = omitted
      }).ended.scheduled,
      scheduled,
    )
  }
  assert.deepEqual(all.results, [
    {
      id: 'w-0000000000000005',
      title: 'How do shops round tax?',
      project: 'shop',
      at: '2026-01-15T05:00:00.000Z',
      status: 'succeeded',
      evidence: 'found',
      conclusion: 'Once, on the total.',
    },
  ])
  const research = researchList()
  const { evidence: _evidence, ...asked } = research.results[0]!
  research.results = [{ ...asked, outcome: 'no change needed', points: { found: 2, asked: 3, missing: ['the cost'] } }]
  const [{ outcome, points, evidence }] = made({ research: { result: research } }).results
  assert.deepEqual([outcome, points, evidence], ['no change needed', { found: 2, asked: 3 }, undefined], 'a result of a Workflow that counts its points')
  assert.deepEqual(all.pulls, [
    { repository: 'example/shop', number: 41, title: 'A receipt shows the tax', url: 'https://example.com/shop/pull/41', draft: false, checks: 'passed' },
  ])
  assert.deepEqual(all.unknown, [])
})

test('what the Host cannot tell is shown: its problems, a cut note, and pull requests or notes it did not read', () => {
  const all = made({}, (answer) => {
    answer.host = {
      ...answer.host,
      ready: false,
      release: '/made/up',
      unconfirmed: { items: ['a', 'b'], omitted: 1 },
      notMounted: { items: ['verifiers'], omitted: 0 },
      sandbox: { codex: 'off', checks: 'unknown' },
      settings: { pendingRestart: { items: ['schedule'], omitted: 0 }, reason: 'the settings file is not YAML' },
    }
    answer.operator.asked = { items: [{ project: 'shop', text: 'keep it?', omitted: 7 }], omitted: 0, unknown: 'projects could not be listed' }
    answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }]
    answer.todo.unknown = 'the lists could not be found'
  })
  assert.equal(all.host.release, '/made/up')
  assert.deepEqual(all.host.problems, [
    '3 Attempts are not confirmed stopped',
    'not mounted: verifiers',
    'the sandbox of codex is off',
    'whether the sandbox of checks is on is not known',
    'settings wait for a restart: schedule',
    'an edit of the settings was refused: the settings file is not YAML',
  ])
  assert.deepEqual(all.asked, [{ project: 'shop', note: 'keep it? …', cut: true, unsure: true }])
  assert.equal(all.askedUnknown, 'projects could not be listed')
  assert.deepEqual(all.unknown, [
    'pull requests of example/shop: gh is not signed in',
    'work lists: the lists could not be found',
    'notes: projects could not be listed',
  ])
})

/** What is asked, without `unsure`, which has its own test. */
const askedOf = (...texts: (string | [string, number])[]) =>
  made({}, (answer) => {
    answer.operator.asked.items = texts.map((one, n) => ({
      project: `p${n}`,
      changedAt: '2026-01-15T08:00:00.000Z',
      text: typeof one === 'string' ? one : one[0],
      omitted: typeof one === 'string' ? 0 : one[1],
    }))
  }).asked.map(({ unsure, ...one }: any) => one)

test('an item in the form of a question is its question, recommendation and time, the newest first over all Projects, and notes follow', () => {
  const at = '2026-01-15T08:00:00.000Z'
  assert.deepEqual(
    askedOf(
      'Two answers are needed:\n\n- an old note.\n- 2026-01-13 07:30 UTC: Keep the old\n  `import` command? Recommend: **no**, drop it.',
      '- 2026-01-14 23:59 UTC: Raise the limit?\n- 2026-01-12 00:00 UTC: Why? And when? Recommend: now.\n\n  A longer note below.',
    ),
    [
      { project: 'p1', at: '2026-01-14T23:59:00.000Z', question: 'Raise the limit?' },
      { project: 'p0', at: '2026-01-13T07:30:00.000Z', question: 'Keep the old import command?', recommend: 'no, drop it.' },
      { project: 'p1', at: '2026-01-12T00:00:00.000Z', question: 'Why? And when?', recommend: 'now.', rest: 'A longer note below.' },
      { project: 'p0', note: 'an old note.', changedAt: at },
    ],
  )
})

test('an item in another form is its first sentence of at most 160 characters, with the rest apart', () => {
  const [sentence, lower, long, word, listed] = askedOf(
    'HANDOFF.md of `w-1` has **no** heading. Run scripts/a.sh, e.g. tonight.\n  - then ask',
    'Merge it, e.g. by hand. Then tell.',
    `${'word '.repeat(50)}end. After.`,
    'é'.repeat(300),
    'Three things wait\n  - one\n  - two',
  )
  assert.deepEqual([sentence.note, sentence.rest], ['HANDOFF.md of w-1 has no heading.', 'Run scripts/a.sh, e.g. tonight.\n  - then ask'])
  assert.deepEqual([lower.note, lower.rest], ['Merge it, e.g. by hand.', 'Then tell.'])
  assert.equal(long.note, `${'word '.repeat(31)}word…`)
  assert.equal(long.rest, `${'word '.repeat(18)}end. After.`)
  assert.deepEqual([[...word.note].length, word.note.at(-1), [...word.rest].length], [160, '…', 141])
  assert.deepEqual([listed.note, listed.rest], ['Three things wait', '- one\n  - two'])
  const [titled] = askedOf('A title without a stop\n\n  and its text.')
  assert.deepEqual([titled.note, titled.rest], ['A title without a stop', 'and its text.'])
})

test('a dated note keeps its time, and a date that is none, or has no time, is kept apart from the words', () => {
  const rows = askedOf(
    '2026-01-13 07:30 UTC: The release is ready. Say when.',
    '2026-02-30 07:30 UTC: Is this a day?',
    '2026-01-14 07:30 UTC: Ready? I will wait.',
    '2026-01-12: Raise it? Recommend: no.',
    '2026-01-14 07:4x UTC: Say when.',
  )
  assert.deepEqual(
    rows.map(({ project, at, said, changedAt, question, note, rest }: any) => ({ project, at: at ?? said, changed: !!changedAt, question, note, rest })),
    [
      { project: 'p1', at: '2026-02-30 07:30 UTC', changed: true, question: 'Is this a day?', note: undefined, rest: undefined },
      { project: 'p2', at: '2026-01-14T07:30:00.000Z', changed: false, question: undefined, note: 'Ready?', rest: 'I will wait.' },
      { project: 'p4', at: '2026-01-14 07:4x UTC', changed: true, question: undefined, note: 'Say when.', rest: undefined },
      { project: 'p0', at: '2026-01-13T07:30:00.000Z', changed: false, question: undefined, note: 'The release is ready.', rest: 'Say when.' },
      { project: 'p3', at: '2026-01-12', changed: true, question: 'Raise it?', note: undefined, rest: undefined },
    ],
  )
})

test('a note in brackets after the date is no part of the time or the question, in each form of an item', () => {
  for (const [dated, plain] of [
    ['2026-01-02 03:04 UTC (some note): May it go? Recommend: yes.\n\n  It is old.', '2026-01-02 03:04 UTC: May it go? Recommend: yes.\n\n  It is old.'],
    // A note may wrap, and hold a colon, a question and brackets of its own.
    ['2026-01-02 03:04 UTC (asked again: is it\n  late (or not)?): May it go? Recommend: yes.', '2026-01-02 03:04 UTC: May it go? Recommend: yes.'],
    ['2026-01-02 (some note): May it go?', '2026-01-02: May it go?'],
    ['2026-01-02 03:04 UTC (some note): It is ready. Say when.', '2026-01-02 03:04 UTC: It is ready. Say when.'],
    ['2026-01-02 03:04 UTC (some note): Which?\n\n1. Delete it.', '2026-01-02 03:04 UTC: Which?\n\n1. Delete it.'],
  ] as const)
    assert.deepEqual(askedOf(dated), askedOf(plain), dated)
  assert.deepEqual(askedOf('2026-01-02 03:04 UTC (some note): May it go? Recommend: yes.'), [
    { project: 'p0', at: '2026-01-02T03:04:00.000Z', question: 'May it go?', recommend: 'yes.' },
  ])
  // Brackets of the question, and ones that do not close, are its words.
  assert.deepEqual(
    askedOf('2026-01-02 03:04 UTC: (May it) go?', '2026-01-02 03:04 UTC (some note: May it go?').map(({ at, question, note }: any) => [at, question ?? note]),
    [
      ['2026-01-02T03:04:00.000Z', '(May it) go?'],
      [undefined, '2026-01-02 03:04 UTC (some note: May it go?'],
    ],
  )
})

test('a question tells the pull requests it names that may be open and those that are not any more, and when it may name another', () => {
  const pull = (number: number) => ({ number, title: 'x', url: `https://github.com/example/shop/pull/${number}`, draft: false, checks: 'passed' })
  const told = (question: string, { others = [] as object[], open = {} as object, omitted = 0 } = {}) => {
    const { asked } = made({}, (answer) => {
      answer.pullRequests.items = [{ repository: 'example/shop', open: { items: [pull(41)], omitted: 0, ...open } }, ...others]
      answer.operator.asked.items = [{ project: 'shop', text: `- 2026-01-15 07:00 UTC: ${question}`, omitted }]
    })
    const numbers = (list: any[] | undefined) => (list ?? []).map(({ repository, number }) => `${repository}#${number}`)
    return [numbers(asked[0].linked), numbers(asked[0].gone), asked[0].unsure]
  }
  const other = { others: [{ repository: 'example/other', open: { items: [], omitted: 0 } }] }
  const [o, g] = ['example/shop#41', 'example/shop#39']
  for (const [question, linked, gone, unsure, more] of [
    ['Merge PRs 41 and 39?', [o], [g]],
    ['Merge PR 39?', [], [g]],
    ['Merge #39?', [], [g]],
    ['Merge example/shop#39, that is https://github.com/example/shop/pull/39?', [], [g]],
    ['Raise it?', [], []],
    // A list that is not whole, or was not read, does not tell that one is over.
    ['Merge PR 39?', [g], [], undefined, { open: { omitted: 2 } }],
    ['Merge #39?', [], [], true, { open: { omitted: 2 } }],
    ['Merge PR 39?', [g], [], undefined, { open: { atLeast: true } }],
    // With several repositories a number alone is of none, and one said to be of another is not of this one.
    ['Merge PR 39?', [], [], true, other],
    ['Merge example/other#39?', [], ['example/other#39'], undefined, other],
    ['Merge PR 39 of example/far?', [], [], true],
    ['Merge https://github.com/example/far/pull/39?', ['example/far#39'], []],
    // Any other number may be one, in whatever form and meaning, and so may what the notes were cut before.
    ['Merge PR 41 and #370?', [o], [], true, { open: { omitted: 2 } }],
    ['Merge example/shop#41 and #7?', [o], [], true, { open: { omitted: 2 } }],
    ['Merge PR 41 and 365?', [o], [], true],
    ['Merge PR 41 within 30 minutes?', [o], [], true],
    ['Merge PR 41, (365)?', [o], [], true],
    ['Merge PRs 41-43?', [o], [], true],
    ['Merge PR 41 and PR-370?', [o], [], true],
    ['Merge https://github.com/example/shop/pull/41,370?', [o], [], true],
    ['Merge PR 39? Recommend: ye', [], [g], true, { omitted: 9 }],
    ['Raise it? Recommend: ye', [], [], true, { omitted: 9 }],
    // So may a digit of a word or an address, and an address with more than one mark behind it.
    ['May PR 41 go in, with the new rule?', [o], []],
    ['Merge PR 41 with utf8?', [o], [], true],
    ['Merge PR 41, see https://example.com/a-8?', [o], [], true],
    ['Merge example/shop#39 (https://github.com/example/shop/pull/39)?', [], [g], true],
  ] as [string, string[], string[], true?, object?][])
    assert.deepEqual(told(question, more), [linked, gone, unsure], question)
})

test('only the last item of a cut text is marked as cut, and a glob keeps its stars', () => {
  assert.deepEqual(
    askedOf(['- Read src/**/*.ts first.\n- 2026-01-14 07:30 UTC: Raise it? Recommend: ye', 40]).map(({ question, note, cut }: any) => [question ?? note, cut]),
    [
      ['Raise it?', true],
      ['Read src/**/*.ts first.', undefined],
    ],
  )
})

test('a text that says only that nothing is asked is not asked, and its Project stays', () => {
  const texts = ['- Nothing.', 'Nothing.', 'None.', 'Nothing. But may the old command go?', '- Nothing.\n- Raise the limit?', '', ' \n\t ', '- ']
  const { asked, projects } = made({}, (answer) => {
    answer.operator.asked.items = texts.map((text, n) => ({ project: `p${n}`, text, omitted: 0 }))
  })
  // An item that says nothing is asked is none, also beside another.
  assert.deepEqual(
    asked.map((one: any) => [one.project, one.note]),
    [
      ['p3', 'Nothing.'],
      ['p4', 'Raise the limit?'],
    ],
  )
  assert.deepEqual(projects, ['shop', 'p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'])
})

test('a cut text that begins by saying nothing is asked is still asked', () => {
  const { asked } = made({}, (answer) => {
    answer.operator.asked.items = [{ project: 'shop', text: 'Nothing.', omitted: 40 }]
  })
  assert.deepEqual(asked, [{ project: 'shop', note: 'Nothing. …', cut: true, unsure: true }])
})

test('a Work not read one by one that names the Check is at the Check, and one that waits for a place for it waits', () => {
  const { running } = made({ shown: [] }, (answer) => {
    answer.running.items = [
      { id: RUNNING, workflow: 'development', admittedAt: AT, waiting: 'the Check "check" on 1a2b3c4d5e6f' },
      { id: SECOND, workflow: 'development', admittedAt: AT, waiting: 'a Check: 2 of 2 running' },
    ]
  })
  assert.deepEqual(running, [
    { id: RUNNING, workflow: 'development', since: AT, step: 'check', workers: [], atCheck: true },
    { id: SECOND, workflow: 'development', since: AT, workers: [], waiting: 'a Check: 2 of 2 running' },
  ])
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
    unlisted.schedules.map((one: any) => [one.name, one.title, one.project]),
    [
      ['shop-formats', undefined, undefined],
      ['library-search', undefined, undefined],
    ],
  )
  assert.deepEqual(unlisted.unknown, ['work.list: no'])
  const unshown = made({ shown: [[RUNNING, { failed: 'no Work' }]] })
  assert.deepEqual([unshown.running[0].workers, unshown.running[0].step, unshown.unknown], [[], undefined, [`work.show ${RUNNING}: no Work`]])
})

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
const statusItem = (id: string) => ({ id, title: id, when: 'now', state: 'to do', because: 'nothing is linked' })
const twoProjects = (answer: any) => {
  const list = (id: string) => ({ items: [statusItem(id)], omitted: 7, omittedNotDone: 7, doneEarlier: 3 })
  answer.todo.items = [
    { project: 'shop', list: list('s1') },
    { project: 'library', list: list('l1') },
  ]
}

test('a Project has every item of todo.list with what it was made of; where that fails, what status gives and what it leaves out', () => {
  const whole = {
    project: 'shop',
    doneEarlier: 2,
    items: [
      listItem('a', {
        state: 'in progress',
        because: `${FAILED} runs`,
        byHand: 'doing',
        works: [{ id: FAILED, workflow: 'development', status: 'running' }],
        pulls: [
          { repository: 'example/shop', number: 41, state: 'open' },
          { repository: 'example/shop', number: 7, state: 'merged' },
          { number: 9, unknown: 'no destination' },
        ],
      }),
      listItem('b', { found: '2026-01-14', doneAt: AT }),
    ],
    foundEarlier: 1,
  }
  const { tasks, tasksLeft, doneEarlier, unknown, foundUnknown } = made(
    {
      lists: [
        ['shop', { result: whole }],
        ['library', { failed: 'unknown operation todo.list' }],
      ],
    },
    twoProjects,
  )
  assert.deepEqual(
    tasks.map((task: any) => [task.project, task.id]),
    [
      ['shop', 'a'],
      ['shop', 'b'],
      ['library', 'l1'],
    ],
  )
  assert.equal(tasks[0].byHand, true)
  assert.deepEqual(tasks[0].prs, [
    { number: 41, state: 'open', url: 'https://example.com/shop/pull/41' },
    { number: 7, state: 'merged', url: 'https://github.com/example/shop/pull/7' },
    { number: 9, unknown: 'no destination' },
  ])
  assert.equal(tasks[0].works[0].title, 'The import skips empty lines')
  assert.equal(tasks[2].works, undefined)
  assert.deepEqual(
    tasks.map(({ found, doneAt }: any) => [found, doneAt]),
    [
      [undefined, undefined],
      ['2026-01-14', AT],
      [undefined, undefined],
    ],
  )
  assert.equal(foundUnknown, true)
  assert.deepEqual(tasksLeft, { library: 7 })
  assert.deepEqual(doneEarlier, { shop: 2, library: 3 })
  assert.ok(unknown.includes('todo.list library: unknown operation todo.list'), unknown.join())
  // A file that went bad between the two reads: what status gave stays, and System says why.
  const bad = made({ lists: [['shop', { result: { project: 'shop', unknown: 'TODO.yml is not YAML' } }]] }, twoProjects)
  assert.deepEqual([bad.tasks.map((task: any) => task.id), bad.tasksLeft], [['s1', 'l1'], { shop: 7, library: 7 }])
  assert.ok(bad.unknown.includes('todo.list shop: TODO.yml is not YAML'), bad.unknown.join())
  // What a program found in System is known only when every list was read whole; that one was, also when it is only counted now, stays known.
  const both = (more: object = {}, change: (answer: any) => void = () => {}) => {
    const { foundUnknown, foundEarlier } = made(
      {
        lists: [
          ['shop', { result: whole }],
          ['library', { result: { project: 'library', items: [], ...more } }],
        ],
      },
      (answer) => {
        twoProjects(answer)
        change(answer)
      },
    )
    return [foundUnknown, foundEarlier]
  }
  assert.deepEqual(both(), [undefined, true])
  for (const change of [
    (answer: any) => {
      answer.todo.omitted = 1
    },
    (answer: any) => {
      answer.todo.unknown = 'EACCES'
    },
    (answer: any) => {
      answer.todo.items.push({ project: 'garden', unknown: 'TODO.yml is not YAML' })
    },
  ])
    assert.deepEqual(both({}, change), [true, true], String(change))
  assert.equal(bad.foundUnknown, true)
  // A Host that does not know the operation refuses a list with the field, so nothing is hidden there.
  const older = made({ lists: [['shop', { failed: 'unknown operation', missing: true }]] }, twoProjects)
  assert.deepEqual([older.foundUnknown, older.foundEarlier], [undefined, undefined])
})

test('a task whose running Work has a Worker the page does not know is not without one', () => {
  const work = (id: string) => [{ id, workflow: 'development', status: 'running' as const }]
  const { tasks } = made(
    {
      shown: [],
      lists: [
        [
          'shop',
          {
            result: {
              project: 'shop',
              items: [
                listItem('unread', { works: work(RUNNING) }),
                listItem('left-out', { works: work(SECOND) }),
                listItem('waits', { works: work(FAILED) }),
                listItem('named', { works: work('w-0000000000000009') }),
                listItem('none'),
              ],
            },
          },
        ],
      ],
    },
    (answer) => {
      const run = answer.running.items[0]
      answer.running = {
        items: [run, { ...run, id: FAILED, waiting: 'a free Slot' }, { ...run, id: 'w-0000000000000009', waiting: 'the Worker codex/1 on step implement' }],
        omitted: 1,
      }
    },
  )
  assert.deepEqual(
    tasks.map((task: any) => [task.id, task.unsure ?? false, task.workers]),
    [
      ['unread', true, []],
      ['left-out', true, []],
      ['waits', false, []],
      ['named', false, ['codex/1']],
      ['none', false, []],
    ],
  )
})

test('a Work of a dialog has its steps and Attempts with long texts cut, and no time the answer does not give', () => {
  const work = workShow(RUNNING, [['implement', 'succeeded', [['succeeded', 'codex/1']]]])
  Object.assign(work, { status: 'succeeded', updatedAt: '2026-01-15T09:10:00.000Z', reason: 'r'.repeat(5000) })
  Object.assign(work.steps[0]!.attempts[0]!, {
    model: 'gpt',
    usage: { durationMs: 1000, inputTokens: 10, outputTokens: 2 },
    report: { status: 'done', reason: '', criteria: [{ id: 'one', status: 'unmet', evidence: 'e'.repeat(9000) }] },
  })
  const one = sent(detail(work, 'T'.repeat(900)))
  assert.equal(one.took, 600_000)
  assert.ok(one.title.length <= 301 && one.reason.length <= 601 && one.steps[0].attempts[0].criteria[0].evidence.length <= 1501)
  assert.deepEqual(
    { ...one.steps[0].attempts[0], criteria: undefined },
    { status: 'succeeded', worker: 'codex/1', model: 'gpt', ms: 1000, inputTokens: 10, outputTokens: 2, criteria: undefined },
  )
  assert.deepEqual([one.total, one.steps[0].uncosted, one.steps[0].untimed], [{ ms: 1000 }, 1, undefined])
  // The Verdict is of the Check that gave it: one that was lost after it has no time, and the total has that time once.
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
  const figures = () => {
    const { steps, total } = sent(detail(checks))
    return [total.ms, ...steps.map((step: any) => [step.ms, step.untimed])]
  }
  const timed = [600_000, [600_000, undefined], [undefined, 2]]
  assert.deepEqual(figures(), timed)
  for (const one of checks.steps.flatMap(({ attempts }) => attempts))
    Object.assign(one, { startedAt: '2026-01-15T08:00:00.000Z', endedAt: '2026-01-15T08:10:00.000Z' })
  assert.deepEqual(figures(), timed)
  const many = workShow(RUNNING, [['implement', 'running', Array.from({ length: 23 }, (): [string, string] => ['lost', 'codex/1'])]])
  Object.assign(many.steps[0]!.attempts.at(-1)!, {
    report: { status: 'done', reason: '', criteria: Array.from({ length: 52 }, (_, n) => ({ id: `c${n}`, status: 'met', evidence: 'x' })) },
  })
  const [step] = sent(detail(many)).steps
  assert.deepEqual([step.attempts.length, step.earlier, step.attempts.at(-1).criteria.length, step.attempts.at(-1).criteriaLeft], [20, 3, 50, 2])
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

test('the last item of a text that status cut ends with "…" where the cut is, and a cut recommendation is not one', () => {
  const rows = askedOf(
    ...[
      'Keep the old import comm',
      'Keep it?',
      'Keep it? Recomm',
      'Keep it? Recommend:',
      'Keep it? Recommend: do',
      'Why? And wh',
      'Keep it? Recommend: yes.\n\n  It is ol',
      'Keep it? Recommend: yes.\n  It is ol',
    ].map((one): [string, number] => [`- 2026-01-14 07:30 UTC: ${one}`, 9]),
    ['- The release waits. It needs a lo', 9],
    ['- The release waits.\n\n  It needs a lo', 9],
    ['- 2026-01-14 07:3', 9],
  )
  const seen = Object.fromEntries(
    rows.map(({ project, question, note, recommend, recommendCut, rest }: any) => [
      project,
      [question ?? note, recommendCut ? 'recommendation cut' : recommend, rest],
    ]),
  )
  assert.deepEqual(Object.values(seen), [
    ['Keep the old import comm…', undefined, undefined],
    ['Keep it? …', undefined, undefined],
    ['Keep it?', 'recommendation cut', 'Recomm…'],
    ['Keep it?', 'recommendation cut', 'Recommend: …'],
    ['Keep it?', 'recommendation cut', 'Recommend: do…'],
    ['Why? And wh…', undefined, undefined],
    ['Keep it?', 'yes.', 'It is ol…'],
    ['Keep it?', 'yes.', 'It is ol…'],
    ['The release waits. …', undefined, 'It needs a lo…'],
    ['The release waits.', undefined, 'It needs a lo…'],
    ['2026-01-14 07:3…', undefined, undefined],
  ])
})

test('numbered items and items with * are each their own, and a dot after a number or "no." ends no sentence', () => {
  assert.deepEqual(
    askedOf('Two:\n1. First thing.\n2) Second thing.\n* Third thing.\n10. Fourth thing.').map(({ note }: any) => note),
    ['First thing.', 'Second thing.', 'Third thing.', 'Fourth thing.'],
  )
  const notes = askedOf(
    'Merge PR no. 5 today. Then tell.',
    'Raise it to 3. Or not.',
    'Ask Dr. Who first. Then.',
    'The answer is no. Merge it.',
    'Wait\n  1. one\n  2. two',
  ).map(({ note }: any) => note)
  assert.deepEqual(notes, ['Merge PR no. 5 today.', 'Raise it to 3. Or not.', 'Ask Dr. Who first.', 'The answer is no.', 'Wait'])
})

test('indented lines right below an item are its detail, and headings and boxes of Markdown are not shown as such', () => {
  const rows = askedOf(
    '- 2026-01-14 07:30 UTC: Keep it? Recommend: yes.\n  It is old.\n  Very old.',
    '- 2026-01-14 07:30 UTC: Keep it?\n  It is old.',
    '- 2026-01-14 07:30 UTC: Keep it? Recommend: no\n  - it is old',
    '- 2026-01-14 07:30 UTC: We moved it.\n  Keep it?\n  Recommend: wait for no.\n  5 of them.',
    '- 2026-01-14 07:30 UTC: Why?\n  And when? Recommend: at\n  once.',
    '- [ ] 2026-01-14 07:30 UTC: Keep it? Recommend: yes.\n### Later\n  - [x] done',
    '- ### Heading\n\n  Text.',
    '- [ ] Nothing.',
    '- 2026-01-14 07:30 UTC: We moved it.\n  Keep it?',
    '- 2026-01-14 07:30 UTC: Keep it? Recommend: yes.\nOnly then.',
    '- 2026-01-14 07:30 UTC: Keep it? Recommend: say "no."\n  It is old.',
  )
  assert.deepEqual(
    rows.map(({ question, note, recommend, rest }: any) => [question ?? note, recommend, rest]),
    [
      ['Keep it?', 'yes.', 'It is old.\n  Very old.'],
      ['Keep it?', undefined, 'It is old.'],
      ['Keep it?', 'no', '- it is old'],
      ['We moved it. Keep it?', 'wait for no. 5 of them.', undefined],
      ['Why? And when?', 'at once.', undefined],
      ['Keep it?', 'yes.', 'Later\n  - done'],
      ['We moved it. Keep it?', undefined, undefined],
      ['Keep it?', 'yes. Only then.', undefined],
      ['Keep it?', 'say "no."', 'It is old.'],
      ['Heading', undefined, 'Text.'],
    ],
  )
})

test('a line that goes on with an unfinished sentence is no detail, and a recommendation is shown whole', () => {
  const rows = askedOf(
    ...[
      'Recommend: keep a, b, etc.\n  and delete c.',
      'Recommend: keep a, etc.\n  (and b.)',
      'Recommend: yes, until version\n  2. Then delete it.',
      'Recommend: yes, until version\n  1. Then delete it.',
      'Recommend: do these:\n  2. the second',
      'Recommend: yes.\n  2. the second',
      'Recommend: yes, until version\n  3. Or\n  2. Then delete it.',
    ].map((one) => `- 2026-01-14 07:30 UTC: Keep them? ${one}`),
  )
  const seen = Object.fromEntries(rows.map(({ project, recommend, rest }: any) => [project, [recommend, rest]]))
  assert.deepEqual(Object.values(seen), [
    ['keep a, b, etc. and delete c.', undefined],
    ['keep a, etc. (and b.)', undefined],
    ['yes, until version 2. Then delete it.', undefined],
    ['yes, until version 1. Then delete it.', undefined],
    ['do these:', '2. the second'],
    ['yes.', '2. the second'],
    ['yes, until version 3. Or 2. Then delete it.', undefined],
  ])
  // After a sentence a numbered line is detail, also with the question still to come.
  assert.deepEqual(
    askedOf('- Moved in 5.\n  2. Old.\n  Keep it?').map(({ note, rest }: any) => [note, rest]),
    [['Moved in 5.', '2. Old.\n  Keep it?']],
  )
  // A number of four digits, such as a year, begins no item.
  assert.deepEqual(
    askedOf('- Wait for the release of\n2026. Then ask.').map(({ note, rest }: any) => [note, rest]),
    [['Wait for the release of 2026. Then ask.', undefined]],
  )
})

test('a question in prose before numbered options is the question, with the options as its detail', () => {
  const changedAt = '2026-01-15T08:00:00.000Z'
  // What else stands before a list is asked where it holds a question, and else its Project is told to hold more.
  const more = (text: string) =>
    made({}, (answer) => {
      answer.operator.asked.items = [{ project: 'shop', text, omitted: 0 }]
    }).askedMore
  assert.deepEqual(
    [
      '- Nothing.',
      'Nothing.\n- Say when.',
      'Which?\n1. This.',
      'May it go?\n- Nothing.',
      'Say when.',
      'Two things.\n- Say when.',
      'Two things.\n\nWhich?\n1. This.',
      'Two things.\n## Which?\n1. This.',
      'See https://example.com/?a=1\n- Say when.',
    ].map(more),
    [[], [], [], [], [], ['shop'], ['shop'], ['shop'], ['shop']],
  )
  assert.deepEqual(
    askedOf('The export is old. (May it go?)\n\nWhich?\n1. This.', '**May it\ngo?**\n- Nothing.', 'It is old. May it go?\n## Which?\n1. This.').map(
      ({ question, note, rest }: any) => [question ?? note, rest],
    ),
    [
      ['(May it go?)', 'The export is old. (May it go?)'],
      ['Which?', undefined],
      ['May it go?', undefined],
      ['May it go?', 'It is old. May it go?'],
      ['Which?', undefined],
    ],
  )
  assert.deepEqual(
    askedOf(
      '2026-01-14 07:30 UTC: It is old. May it go? Say when.\n- Nothing.',
      'See https://example.com/?a=1 first. May\nit go?\n- Nothing.',
      'May it go? It is old.\n- Nothing.',
    ).map(({ at, question, note, rest }: any) => [at, question ?? note, rest]),
    [
      ['2026-01-14T07:30:00.000Z', 'May it go?', 'It is old. May it go? Say when.'],
      [undefined, 'May it go?', 'See https://example.com/?a=1 first. May\nit go?'],
      [undefined, 'May it go?', 'It is old.'],
    ],
  )
  assert.deepEqual(
    askedOf('2026-01-14 07:30 UTC: It is old. May it go? Recommend: yes.\n- Nothing.', '2026-01-14 07:30 UTC: May it go? Or not?\n- Nothing.').map(
      ({ at, question, recommend, rest }: any) => [at, question, recommend, rest],
    ),
    [
      ['2026-01-14T07:30:00.000Z', 'May it go?', 'yes.', 'It is old. May it go? Recommend: yes.'],
      ['2026-01-14T07:30:00.000Z', 'May it go? Or not?', undefined, undefined],
    ],
  )
  assert.deepEqual(askedOf('Two things.\n\n**Which of\nthese?**\n1. Delete it.\n2) Keep it,\n   for now.\n- Say when.'), [
    { project: 'p0', question: 'Which of these?', options: '1. Delete it.\n2) Keep it,\n   for now.', changedAt },
    { project: 'p0', note: 'Say when.', changedAt },
  ])
  assert.deepEqual(askedOf('2026-01-14 07:30 UTC: Which?\n\n1. Delete it.'), [
    { project: 'p0', at: '2026-01-14T07:30:00.000Z', question: 'Which?', options: '1. Delete it.' },
  ])
  // Numbered items that are dated questions are each asked beside the question before them, and so are items with - and what follows prose that asks nothing.
  assert.deepEqual(
    askedOf('Can you answer?\n1. 2026-01-14 07:30 UTC: Keep it?', 'Can you answer?\n- Delete it.', 'Two:\n1. Delete it.').map(
      ({ question, note, options }: any) => [question ?? note, options],
    ),
    [
      ['Keep it?', undefined],
      ['Can you answer?', undefined],
      ['Can you answer?', undefined],
      ['Delete it.', undefined],
      ['Delete it.', undefined],
    ],
  )
  assert.deepEqual(askedOf(['Which?\n1. Delete it.\n2. Keep i', 9]), [
    { project: 'p0', question: 'Which?', options: '1. Delete it.\n2. Keep i…', changedAt, cut: true },
  ])
  // A cut further on is not said at the question.
  assert.deepEqual(
    askedOf(['Which?\n1. Delete it.\n- Say wh', 9]).map(({ options, cut }: any) => [options, cut]),
    [
      ['1. Delete it.', undefined],
      [undefined, true],
    ],
  )
})

test('a cut just after a marker adds no item, and the one before says that there is more', () => {
  const changedAt = '2026-01-15T08:00:00.000Z'
  const before = { project: 'p0', note: 'Say when.', changedAt, cut: true }
  for (const end of ['- ', '-', '2.', '- [ ] ']) assert.deepEqual(askedOf([`- Say when.\n${end}`, 9]), [before], end)
  assert.deepEqual(askedOf(['Which?\n1. Delete it.\n2. ', 9]), [{ project: 'p0', question: 'Which?', options: '1. Delete it.', changedAt, cut: true }])
  // With nothing before it, something still says that there is more.
  assert.deepEqual(askedOf(['- ', 9]), [{ project: 'p0', note: '…', changedAt, cut: true }])
})

test('a marker alone on its line begins an item, and a cut text that ends in "…" gets no second one', () => {
  assert.deepEqual(
    askedOf('- Say when.\n-\n  Then tell').map(({ note }: any) => note),
    ['Say when.', 'Then tell'],
  )
  assert.deepEqual(
    askedOf(['- The release waits…', 9]).map(({ note }: any) => note),
    ['The release waits…'],
  )
})

test('the Projects whose notes could not be read are listed, not those without the file or the heading', () => {
  const { askedUnread, unknown } = made({}, (answer) => {
    answer.operator.asked.items = [
      { project: 'a', unknown: 'the notes do not tell: there is no HANDOFF.md' },
      { project: 'b', unknown: 'the notes do not tell: HANDOFF.md has no heading "## Asked of the operator"' },
      { project: 'c', unknown: 'the notes do not tell: HANDOFF.md could not be read (EACCES)' },
    ]
  })
  assert.deepEqual(askedUnread, ['c'])
  assert.deepEqual(unknown, ['notes of c: the notes do not tell: HANDOFF.md could not be read (EACCES)'])
})

test('a task whose last Work stopped is stalled when nothing runs, no pull request is open and nobody wrote doing', () => {
  const stop = `its last Work ${FAILED} failed`
  const rows = (made_: boolean) =>
    [
      ['merged', `${stop}; #12 is merged`, {}],
      ['unpublished', `the result of its last Work ${FAILED} was not published; #12, #13 are merged`, {}],
      ['bare', `${stop}; the Host holds no Work ${SECOND}`, {}],
      ['cancelled', `its last Work ${FAILED} was cancelled`, {}],
      ['doing', `${stop}; ask the operator`, { byHand: 'doing' }],
      ['runs', `${stop}; ${RUNNING} runs`, { works: [{ id: RUNNING, workflow: 'development', status: 'running' }] }],
      ['open', `${stop}; #41 is open`, { pulls: [{ repository: 'example/shop', number: 41, state: 'open' }] }],
      ['unread', `${stop}; gh is not signed in`, { pulls: [{ repository: 'example/shop', number: 3, unknown: 'gh is not signed in' }] }],
    ].map(([id, because, more]) => listItem(id as string, { state: 'in progress', because, ...(made_ ? (more as object) : {}) }))
  const expected = ['stalled', 'stalled', 'stalled', 'stalled', 'progress', 'progress', 'progress', 'progress']
  const whole = made({ lists: [['shop', { result: { project: 'shop', items: rows(true) } }]] })
  assert.deepEqual(
    whole.tasks.map((task: any) => task.column),
    expected,
    'from todo.list',
  )
  // The Works and pull requests themselves count, also where the words say nothing of them.
  const facts = made({
    lists: [
      [
        'shop',
        {
          result: {
            project: 'shop',
            items: [
              listItem('runs', { state: 'in progress', because: stop, works: [{ id: RUNNING, workflow: 'development', status: 'running' }] }),
              listItem('open', { state: 'in progress', because: stop, pulls: [{ number: 41, state: 'open' }] }),
              listItem('doing', { state: 'in progress', because: `${stop}; #1 is merged`, byHand: 'doing' }),
            ],
          },
        },
      ],
    ],
  })
  assert.deepEqual(
    facts.tasks.map((task: any) => task.column),
    ['progress', 'progress', 'progress'],
  )
  const older = made({}, (answer) => {
    answer.todo.items[0].list.items = rows(false).map(({ works: _, pulls: __, ...one }) => one)
  })
  assert.deepEqual(
    older.tasks.map((task: any) => task.column),
    expected,
    'from status',
  )
})

test('an Attempt of an earlier Host or of a cancelled Work keeps what the Work waits for and is no Worker at work, and a step that has ended takes its waiting text along', () => {
  const stuck = 'Attempt implement-1 of an earlier Host is not confirmed stopped'
  const run = (waiting: string, steps: Parameters<typeof workShow>[1]) =>
    made({ shown: [[RUNNING, { result: workShow(RUNNING, steps) }]] }, (answer) => {
      answer.running.items[0].waiting = waiting
    }).running[0]
  const earlier = run(stuck, [
    [
      'implement',
      'running',
      [
        ['failed', 'codex/1'],
        ['running', 'claude-code/1'],
      ],
    ],
  ])
  assert.deepEqual([earlier.waiting, earlier.workers], [stuck, []])
  const beside = run(`a free Slot; Attempt report-0-0 of a cancelled Work is not confirmed stopped`, [
    ['report-0', 'running', [['running', 'codex/1']]],
    ['report-1', 'running', [['running', 'muse-website/1']]],
  ])
  assert.deepEqual(beside.workers, ['muse-website/1'])
  assert.equal(
    run('the Worker codex/1 on step implement', [
      ['implement', 'succeeded', [['succeeded', 'codex/1']]],
      ['check', 'pending', []],
    ]).waiting,
    undefined,
  )
  assert.equal(run('the Worker codex/1 on step implement', [['implement', 'pending', []]]).waiting, 'the Worker codex/1 on step implement')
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

test('a pull request is named as the Host says it, and the reason of a Schedule is cut', () => {
  const one = { repository: 'example/other', number: 41, state: 'open' }
  const [task] = made({
    lists: [['shop', { result: { project: 'shop', items: [listItem('a', { because: 'example/other#41 is open', pulls: [one] })] } }]],
  }).tasks
  assert.equal(task.because, 'example/other#41 is open')
  assert.deepEqual(task.pulls, [{ ref: 'example/other#41', number: 41, url: 'https://github.com/example/other/pull/41' }])
  const long = { ...hostStatus(), schedules: [{ name: 'a', reason: 'r'.repeat(5000) }] }
  assert.equal(made({ host: { result: long } }).schedules[0].reason.length, 601)
})

test('each number of a reason that is a pull request of the task links to it, also when status does not list it', () => {
  const own = (number: number, repository = 'example/shop') => ({ repository, number, state: 'open' })
  const pullsOf = (because: string, pulls: object[]) =>
    made({ lists: [['shop', { result: { project: 'shop', items: [listItem('a', { because, pulls })] } }]] }).tasks[0].pulls
  const url = (number: number, repository = 'example/shop') => `https://github.com/${repository}/pull/${number}`
  assert.deepEqual(
    pullsOf('#306, #298, #293 and 2 more are open', [own(306), own(298), own(293), own(290), own(289)]).map((pull: any) => pull.url),
    [url(306), url(298), url(293)],
  )
  // Two pull requests of the task have the number: which is the Project's own is not known, though status lists a #41.
  assert.deepEqual(pullsOf('#41 and example/other#41 are open', [own(41), own(41, 'example/other')]), [
    { ref: '#41', number: 41 },
    { ref: 'example/other#41', number: 41, url: url(41, 'example/other') },
  ])
  // Where the Host names the only one as of another repository, `#41` is not it: no link, also not that of `status`.
  const other = 'example/other'
  assert.deepEqual(pullsOf('#41 is open; example/other#41 is open', [own(41, other)]), [
    { ref: '#41', number: 41 },
    { ref: 'example/other#41', number: 41, url: url(41, other) },
  ])
  const elsewhere = made(
    {
      lists: [
        [
          'shop',
          {
            result: {
              project: 'shop',
              items: [
                listItem('a', { because: '#41 is open', pulls: [own(41, other)] }),
                listItem('b', { because: 'example/other#7 is open', pulls: [own(7, other)] }),
                listItem('c', { because: '#41 is open', pulls: [] }),
              ],
            },
          },
        ],
      ],
    },
    (answer) => {
      answer.pullRequests.items[0].repository = other
    },
  ).tasks
  assert.deepEqual([elsewhere[0].pulls, elsewhere[2].pulls], [[{ ref: '#41', number: 41 }], [{ ref: '#41', number: 41 }]])
  // A number that the task does not have is that of status.
  assert.deepEqual(pullsOf('see #41', [own(7)]), [{ ref: '#41', number: 41, url: 'https://example.com/shop/pull/41' }])
})

test('no Attempt that the Host does not confirm stopped is a Worker at work, also where the Work names only one or the list is cut', () => {
  const [first, second] = [`${RUNNING}.report-0.1`, `${RUNNING}.report-1.1`]
  const work = workShow(RUNNING, [
    ['report-0', 'running', [['running', 'codex/1']]],
    ['report-1', 'running', [['running', 'muse-website/1']]],
  ])
  work.steps[0]!.attempts[0]!.id = first
  work.steps[1]!.attempts[0]!.id = second
  const waiting = `Attempt ${first} of an earlier Host is not confirmed stopped`
  const run = (items: string[], omitted: number, says: string | undefined) =>
    made({ shown: [[RUNNING, { result: work }]] }, (answer) => {
      answer.host.unconfirmed = { items, omitted }
      answer.running.items[0].waiting = says
    })
  const both = run([first, second], 0, waiting)
  assert.deepEqual([both.running[0].workers, both.running[0].waiting, both.tasks[0].workers, both.unconfirmed], [[], waiting, [], [first, second]])
  // Cut off the list, the one the Work names still counts.
  assert.deepEqual(run([second], 1, waiting).running[0].workers, [])
  // With no Attempt at work, what the Work waits for is said.
  assert.equal(run([first, second], 0, 'a free Slot').running[0].waiting, 'a free Slot')
  const shown = sent(detail({ ...work, waiting }, undefined, [second]))
  assert.deepEqual(
    shown.steps.map((step: any) => step.attempts[0].status),
    ['not confirmed stopped', 'not confirmed stopped'],
  )
})

test('a task that todo.list says stopped is stalled though its reason is cut in the merged pull requests, and a closed one keeps it no more', () => {
  const stop = `its last Work ${FAILED} failed`
  const merged = (number: number, repository = 'example/shop') => ({ repository, number, state: 'merged' })
  const pulls = [merged(12), merged(13, 'example/other'), merged(14), merged(15)]
  const rows = [
    ...[
      '#12, example/other#13, #14 and 1 more are mer…',
      '#12, example/oth…',
      '#12, example/other#13, #14 and 1…',
      '#12, example/other#13, #14 and 1 more are merged',
    ].map((part) => [`${stop}; ${part}`, pulls]),
    [`${stop}; #12 is merged`, [merged(12), { repository: 'example/shop', number: 3, state: 'closed' }]],
    // Words of the list, also cut, say that something goes on.
    [`${stop}; #12 is being tried by ha…`, pulls],
    [`${stop}; #12 is merged by hand, and tried`, [merged(12)]],
    [`${stop}; #12, example/other#13, #14 and 1 more are tried`, pulls],
    [`${stop}; ask the oper…`, pulls],
  ]
  const { tasks } = made({
    lists: [
      ['shop', { result: { project: 'shop', items: rows.map(([because, own], n) => listItem(`t${n}`, { state: 'in progress', because, pulls: own })) } }],
    ],
  })
  assert.deepEqual(
    tasks.map((task: any) => task.column),
    ['stalled', 'stalled', 'stalled', 'stalled', 'stalled', 'progress', 'progress', 'progress', 'progress'],
  )
})

test('a Project is whole from todo.list, without a list file, or from a status list that left nothing out', () => {
  const { tasksWhole } = made({ lists: [['listed', { result: { project: 'listed', items: [] } }]] }, (answer) => {
    const list = (omitted: number) => ({ items: [], omitted, omittedNotDone: omitted, doneEarlier: 0 })
    answer.todo.items = [
      { project: 'listed', list: list(3) },
      { project: 'bare', none: true },
      { project: 'all', list: list(0) },
      { project: 'cut', list: list(1) },
      { project: 'bad', unknown: 'no' },
    ]
  })
  assert.deepEqual(tasksWhole, ['listed', 'bare', 'all'])
})

/**
 * What the page says became of a failed or unpublished Work whose task is done on `done`: `because` is what the Host's
 * own `stateOf` says of an item whose last Work it is, and `endedAt` is absent where `status` does not name the Work.
 * `failedAt` is when its publication failed, else when it ended; `mergedAt` is that of a pull request of the item. With
 * `later` the item has a later Work, which succeeded: another change, or a review of that Work.
 */
function settledBy(
  done: string,
  how: 'failed' | 'not-published',
  endedAt?: string,
  { failedAt, mergedAt, later }: { failedAt?: string; mergedAt?: string; later?: 'change' | 'review' } = {},
): string | undefined {
  const status = how === 'failed' ? ('failed' as const) : ('succeeded' as const)
  const at = endedAt ?? '2026-01-13T05:00:00.000Z'
  const work = {
    view: { id: FAILED, status, ...(how === 'failed' ? {} : { publication: { attempts: [{ outcome: 'failed', at: failedAt ?? at }] } }) },
    events: [
      { type: 'admitted', key: 'by-hand', at },
      { type: 'terminal', at },
    ],
    publishing: false,
  }
  const item = { id: 'a', title: 'A', when: 'now', works: [FAILED], done }
  const after = later ? [{ view: { id: SECOND, status: 'succeeded' }, events: [], publishing: false }] : []
  const pulls = mergedAt === undefined ? [] : [{ repository: 'example/shop', number: 12 }]
  const stated = stateOf(item, { works: [work, ...after] as never, pulls }, 'example/shop', () => ({ state: 'merged', mergedAt }) as never)
  const { failures } = made(
    {
      works: {
        result: { works: [{ id: FAILED, status, title: 'A', workflow: 'development', project: 'shop', admittedAt: '2026-01-13T05:00:00.000Z' }] } as never,
      },
      lists: [
        [
          'shop',
          {
            result: {
              project: 'shop',
              items: [
                listItem('a', {
                  state: stated.state,
                  because: stated.because,
                  byHand: stated.byHand,
                  pulls: pulls.map((pull) => ({ ...pull, state: 'merged' })),
                  works: [
                    ...after.map(({ view }) => ({
                      id: view.id,
                      status: 'succeeded' as const,
                      ...(later === 'review' ? { workflow: 'review', reviews: FAILED } : { workflow: 'development' }),
                    })),
                    { id: FAILED, workflow: 'development', status },
                  ],
                }),
              ],
            },
          },
        ],
      ],
    },
    (answer) => {
      answer.ended.since = '2026-01-12T00:00:00.000Z'
      answer.ended.failures.items = []
      answer.ended.latest.items = endedAt === undefined ? [] : [{ id: FAILED, workflow: 'development', project: 'shop', status: how, endedAt }]
    },
  )
  assert.equal(failures.rows.length, 1)
  return failures.rows[0].later
}

test('with only the status, the words of a waiting task are by hand where they do not end in what the Host says of `until`', () => {
  const [ran, failed, cancelled, gone] = [1, 2, 3, 4].map((n) => `w-${String(n).padStart(16, '0')}`) as [string, string, string, string]
  const works = Object.entries({ [ran]: 'running', [failed]: 'failed', [cancelled]: 'cancelled' }).map(([id, status]) => ({
    view: { id, status },
    events: [{ type: 'terminal', at: AT }],
    publishing: false,
  }))
  // What an item has beside its `id`, each waiting; the Works and pull requests it names are linked to it as the Host does.
  const items = [
    { waiting: 'Which?' },
    { waiting: 'Ask; #7 is open; then tell' },
    { waiting: 'the item in the window is not there' },
    { waiting: 'Merge once #7 is open' },
    { waiting: 'Which?', works: [failed] },
    { waiting: 'Which?', works: [gone] },
    { waiting: `Which? ${'And why? '.repeat(40)}`, works: [gone] },
    { until: ['2999-01-08'] },
    { until: ['2999-01-08'], waiting: 'Which?', works: [failed] },
    { until: ['#7'], waiting: 'Which?' },
    { until: ['#8'] },
    { until: ['#9'] },
    { until: ['#9', '#7'], waiting: 'Which? '.repeat(60) },
    { until: [ran] },
    { until: [failed] },
    { until: [cancelled] },
    { until: [gone], waiting: 'Which?', works: [gone] },
    { until: ['nowhere'] },
    { until: ['t7'] },
    { until: ['t20'] },
    { until: ['t19'] },
    { until: ['t10', 't19'] },
    { until: ['#7', '2999-01-08', ran, 't7'] },
    { until: ['t7', 'item-with-a-long-id-of-many-words-in-it', 'item-with-another-long-id-of-many-words-in-it', 't10'] },
    // The third is cut before its words tell its form.
    { until: [gone, `item${'-of-many-words'.repeat(9)}`, 't7'] },
    // The second is cut inside the "w-" or the "the " it begins with: after "w", "t", "th" and "the".
    { until: ['x'.repeat(193), ran] },
    ...[193, 192, 191].map((long) => ({ until: ['x'.repeat(long), 't7'] })),
  ].map((more, n) => ({ id: `t${n}`, title: `T${n}`, when: 'now', ...more }))
  const rows = items.map((item) => ({ item, linked: { works: works.filter(({ view }) => 'works' in item && item.works?.includes(view.id)), pulls: [] } }))
  const pull = (number: number) => (number === 9 ? { unknown: 'gh is not signed in; try again' } : { state: number === 7 ? 'open' : 'closed' })
  const stated = statesOf(rows as never, works as never, 'example/shop', ({ number }) => pull(number) as never)
  // `status` cuts a long text, with 3 bytes for the mark: the wait keeps half of its bytes, and what stands before it the rest.
  const cut = (all: string, most: number) => (all.length <= most ? all : `${all.slice(0, most - 3)}…`)
  const said = ({ because, waits = because }: { because: string; waits?: string }) => {
    if (because.length <= 220 || waits === because) return cut(because, 220)
    const last = cut(waits, 110)
    return `${cut(because.slice(0, -waits.length - 2), 218 - Buffer.byteLength(last))}; ${last}`
  }
  const { tasks } = made({}, (answer) => {
    answer.todo.items = [
      {
        project: 'shop',
        list: {
          ...{ omitted: 0, omittedNotDone: 0, doneEarlier: 0 },
          items: items.map(({ id, title, when }) => ({ id, title, when, state: stated.get(id)!.state, because: said(stated.get(id)!) })),
        },
      },
    ]
  })
  assert.ok([...stated.values()].every(({ state }) => state === 'waiting'))
  assert.deepEqual(
    tasks.slice(-4).map(({ because }: any) => because.split('; ')[1]),
    ['w…', 't…', 'th…', 'the…'],
  )
  assert.deepEqual(
    tasks.map(({ because, byHand }: any) => [because, byHand]),
    tasks.map(({ id, because }: any) => [because, stated.get(id)!.byHand === 'waiting']),
  )
})

test('a cancelled Work is no failed one and no success of its title', () => {
  const works = [
    { id: SECOND, status: 'cancelled' },
    { id: FAILED, status: 'failed' },
  ].map((one, n) => ({ ...one, title: 'A', workflow: 'development', project: 'shop', admittedAt: `2026-01-15T0${7 - n}:00:00.000Z` }))
  const { failures } = made({ works: { result: { works } as never } }, (answer) => {
    answer.ended.latest.items = works.map(({ id, status }) => ({ id, status, workflow: 'development', project: 'shop', endedAt: AT }))
  })
  assert.deepEqual(
    failures.rows.map(({ id, status, later }: any) => [id, status, later]),
    [[FAILED, 'failed', undefined]],
  )
})

/** Runs `run` with the process in the time zone `zone`. */
function inZone(zone: string, run: () => void): void {
  const before = process.env.TZ
  process.env.TZ = zone
  try {
    run()
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
}

test('a done task does not settle the last Work of its item that ended on that very day, failed or not published, as the Host words it', () => {
  inZone('UTC', () => {
    for (const how of ['failed', 'not-published'] as const) {
      assert.equal(settledBy('2026-01-15', how, '2026-01-15T06:00:00.000Z'), undefined, how)
    }
    assert.equal(settledBy('2026-01-16', 'failed', '2026-01-15T06:00:00.000Z'), 'done')
  })
})

test('a day of the list settles no unpublished Work, whose publication may have failed after it; a merged pull request does for the last Work of its item', () => {
  inZone('UTC', () => {
    // Ended on the 13th, its task done on the 14th, the publication failed on the 15th: the Host does not tell the last.
    const failedAt = '2026-01-15T06:00:00.000Z'
    assert.equal(settledBy('2026-01-14', 'not-published', '2026-01-13T06:00:00.000Z', { failedAt }), undefined)
    assert.equal(settledBy('2026-01-14', 'not-published', '2026-01-13T06:00:00.000Z', { failedAt, mergedAt: '2026-01-16T06:00:00.000Z' }), 'done')
    // The Host compares only the last Work of the item with the merge. Of an earlier one it does not say which came first.
    assert.equal(
      settledBy('2026-01-14', 'not-published', '2026-01-13T06:00:00.000Z', { failedAt, mergedAt: '2026-01-14T06:00:00.000Z', later: 'change' }),
      undefined,
    )
    // A review of it is no later Work of the item.
    assert.equal(
      settledBy('2026-01-14', 'not-published', '2026-01-13T06:00:00.000Z', { failedAt, mergedAt: '2026-01-16T06:00:00.000Z', later: 'review' }),
      'done',
    )
  })
})

test('a done task with a day settles no Work whose end time the Host did not give', () => {
  assert.equal(settledBy('2026-01-15', 'failed'), undefined)
})

test('the day a Work ended is the day in the time zone of the Host', () => {
  // 01:00 on the 15th there.
  inZone('Asia/Ho_Chi_Minh', () => assert.equal(settledBy('2026-01-15', 'failed', '2026-01-14T18:00:00.000Z'), undefined))
  // 18:00 on the 14th there.
  inZone('America/Los_Angeles', () => assert.equal(settledBy('2026-01-15', 'failed', '2026-01-15T02:00:00.000Z'), 'done'))
})

test('a Work under the former name of its Workflow stands in the view as one of now, wherever an answer names it', () => {
  const under = (workflow: string) => {
    const reason = `step report failed: no Worker is left for ${workflow}.report: codex/1 (out of quota)`
    const works = [FAILED, SECOND].map((id) => ({ id, workflow, title: 'Judge', project: 'shop', status: 'failed', admittedAt: AT, reason }))
    return made(
      {
        works: { result: { works: works as any } },
        lists: [
          ['shop', { result: { project: 'shop', items: [{ ...works[0], when: 'now', state: 'to do', because: 'b', works: [works[0]], pulls: [] }] } as any }],
        ],
      },
      (answer) => {
        answer.running.items[0].workflow = workflow
        for (const one of answer.ended.latest.items) one.workflow = workflow
        answer.ended.latest.items[0].reason = reason
        answer.ended.failures.items[0].reason = reason
      },
    )
  }
  const now = under('operations')
  assert.deepEqual(
    [now.running[0].workflow, now.failures.rows[0].works[0].workflow, now.ended.done[0].workflow, now.tasks[0].works[0].workflow],
    Array(4).fill('operations'),
  )
  assert.deepEqual(under('engineering'), now)
})
