/** The fields `research.list` and `research.show` read off the records and the final texts, over Works made here, and what the store keeps of them. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { operations } from '@system/api'
import type { Facts } from '@system/work'
import { checkCitations } from '../../verification/src/citations.ts'
import { listResearch, readResult, showResearch, type Fields, type Handled, type Store } from '../src/results.ts'

type Work = Facts['works'][number]

const FULL = `# Title

Use the oldest waiting age first.
It beats depth.

> Monitor the queue latency.
> Not the backlog.
>
> Second passage.

Source: https://example.org/wiki/A_(b).

Evidence: partly found — no measurements.

## Differences

> No address of its own.

Both agree.

> Words nobody has.

Source: https://example.org/other

> On a closed page.

Source: https://closed.example/x

## Findings

- Show the age,
  then the count.
  > Monitor the queue latency.

  Source: https://example.org/wiki/A_(b)
- Keep the limit.

---
Citation check (citations, version 6) of step quotations, sha256 ab: fail
5 quotations: 2 found, 1 not found, 1 not opened, 1 without a source.
- found: [quotations:1] "Monitor the queue latency. Not the backlog."
- found: [quotations:2] "Second passage."
- not found: [quotations:4] "Words nobody has." at https://example.org/other
- not opened: https://closed.example/x (HTTP 403)
- not opened: https://closed.example/x (quotation limit)
- found: [quotations:6] "Monitor the queue latency."
This check shows the words are on the page, not that the report's claim follows from them.`

const texts = new Map([
  ['full', FULL],
  ['plain', `${'Ký tự '.repeat(100)}\n\n## Findings\n\nThe answer suggests no change.`],
  ['short', 'Yes.\n\n## Why\n\nIt fits.'],
  [
    'shapes',
    `Take it.

**Evidence: partly found.** \`cost\` is missing.

>

A stray mark is numbered too.

> Words on the page.

> Words nobody has.

## 3. Findings

Two changes follow:

1. Do the first.
2. Left out: a statement, as no citation check lists its passage as found ([r:9]).

### Do the second

It is cheap.

## Annex

- Not a finding.

---
Citation check (citations, version 6) of step quotations, sha256 ab: fail
- found: [quotations:2] "Words on the page."
- not found: [quotations:3] "Words nobody has."`,
  ],
  [
    'counted',
    'Decision: no change needed\n\nThe age is shown already.\n\nEvidence: 1 of 3 found; missing: the cost in `ms`; a measurement\n\n## Findings\n\nThe answer suggests no change.',
  ],
  ['words', 'Find it, in plain words.'],
  ['task', JSON.stringify({ title: 'Which number first?', goal: 'Find it.', decides: 'The status line.', evidence: 'A document.' })],
])
const artifacts = { readText: async (id: string) => (texts.has(id) ? { id, kind: 'text', bytes: 0, offset: 0, text: texts.get(id)!, more: false } : undefined) }

/** A Work with the parts that are read; `at` is a minute of one hour. */
function work(
  id: string,
  at: number,
  {
    key = id,
    workflow = 'research',
    status = 'succeeded',
    project = 'garden',
    result = 'full',
    version = 10,
    replay,
  }: { key?: string; workflow?: string; status?: string; project?: string; result?: string; version?: number; replay?: string } = {},
): Work {
  const time = `2026-12-01T10:${String(at).padStart(2, '0')}:00.000Z`
  const attempts = (worker: string) => [
    { id: 'a', status: 'failed', worker: 'web/9' },
    { id: 'b', status: 'succeeded', worker },
  ]
  return {
    view: {
      id,
      status,
      project,
      workflow: { id: workflow, version },
      task: 'task',
      admittedAt: time,
      ...(replay === undefined ? {} : { replay }),
      ...(status === 'succeeded' ? { result } : { reason: 'no Worker is left' }),
      steps: [
        { id: 'reports-1.report', attempts: attempts('web/1') },
        { id: 'reports-2.report', attempts: attempts('web/2') },
        { id: 'synthesis', attempts: attempts('web/3') },
      ],
    },
    events: [
      {
        type: 'admitted',
        key,
        ...(replay === undefined ? {} : { replay }),
        workflow: {
          task: {},
          steps: [
            { id: 'reports-1.report', kind: 'worker', capability: 'research.investigate' },
            { id: 'reports-2.report', kind: 'worker', capability: 'research.investigate' },
            { id: 'synthesis', kind: 'worker', capability: 'research.synthesis' },
          ],
        },
      },
      { type: 'terminal', at: time, status },
    ],
    publishing: false,
    title: async () => `Title of ${id}`,
  } as unknown as Work
}

const works = [
  work('w-1', 1, { key: 'schedule/daily/7/retry', result: 'plain' }),
  work('w-2', 2, { key: 'reports/garden/soil--which-lime.yml/ab' }),
  // Asked for by hand, as the first Work of a list item with the ID `schedule`.
  work('w-3', 3, { workflow: 'brainstorm', key: 'schedule/1' }),
  work('w-4', 4, { status: 'failed', project: 'other' }),
  work('w-5', 5),
]
const DAY = 86_400_000
/** Two days after the Work of minute 2 ended, to the millisecond. */
const NOW = Date.parse('2026-12-03T10:02:00.000Z')
function keeping(marks: Record<string, Handled> = {}): Store & { kept: Map<string, Fields> } {
  const kept = new Map<string, Fields>()
  return { kept, fields: (id) => kept.get(id), keep: async (fields) => void kept.set(fields.work, fields), handled: (id) => marks[id], overdueMs: 2 * DAY }
}
const store = keeping()
const list = async (params: object) =>
  operations['research.list'].result.parse(await listResearch(works, artifacts, store, operations['research.list'].params.parse(params), NOW))
const ids = async (params: object) => {
  const { results, next } = await list(params)
  return [results.map(({ work }) => work), next]
}

test('research.show gives each field of a result, and each passage with its source and what the citation check said of it', async () => {
  const shown = operations['research.show'].result.parse(await showResearch(works, artifacts, store, 'w-2', NOW))
  const latency = { source: 'https://example.org/wiki/A_(b)', state: 'found' }
  assert.deepEqual(shown, {
    work: 'w-2',
    status: 'succeeded',
    project: 'garden',
    topic: 'soil',
    title: 'Title of w-2',
    admittedAt: works[1]!.view.admittedAt,
    endedAt: works[1]!.view.admittedAt,
    answeredBy: ['web/1', 'web/2'],
    question: { goal: 'Find it.', decides: 'The status line.', evidence: 'A document.' },
    conclusion: 'Use the oldest waiting age first.\nIt beats depth.',
    evidence: 'partly found',
    missing: 'no measurements.',
    findings: ['Show the age, then the count.', 'Keep the limit.'],
    citations: [
      { quote: 'Monitor the queue latency.\nNot the backlog.', ...latency },
      { quote: 'Second passage.', ...latency },
      { quote: 'No address of its own.', state: 'unchecked' },
      { quote: 'Words nobody has.', source: 'https://example.org/other', state: 'not found' },
      { quote: 'On a closed page.', source: 'https://closed.example/x', state: 'not opened', reason: 'HTTP 403' },
      { quote: 'Monitor the queue latency.', ...latency },
    ],
    task: 'task',
    result: 'full',
  })
  const failed = await showResearch(works, artifacts, store, 'w-4')
  assert.deepEqual([failed.reason, failed.conclusion, failed.findings, failed.citations], ['no Worker is left', undefined, [], []])
  assert.equal(
    (await showResearch([work('w-6', 6, { result: 'short' })], artifacts, store, 'w-6')).conclusion,
    'Yes.',
    'without a line of evidence the first section ends it',
  )
  const shapes = work('w-7', 7, { result: 'shapes' })
  shapes.view.task = 'words'
  delete (shapes.events[0] as { workflow: { task?: object } }).workflow.task
  const { question, conclusion, evidence, missing, findings, citations } = await showResearch([shapes], artifacts, keeping(), 'w-7')
  assert.deepEqual([question, conclusion, evidence, missing], [{}, 'Take it.', 'partly found', '`cost` is missing.'], 'an old Task is plain text')
  assert.deepEqual(findings, ['Do the first.', 'Do the second It is cheap.'], 'no introduction, no notice of the Host, nothing of the next section')
  assert.deepEqual(
    citations.map(({ quote, state }) => [quote, state]),
    [
      ['Words on the page.', 'found'],
      ['Words nobody has.', 'not found'],
    ],
  )
  const section = (text: string) => readResult(`Yes.\n\n## Findings\n\n${text}`, false).findings
  assert.deepEqual(
    section(
      'Do A, as the page says:\n\n> Words.\n\nSource: https://example.org/\n\nLeft out: a passage, as no citation check lists it as found ([r:9]).\n\nDo B.',
    ),
    ['Do A, as the page says:', 'Do B.'],
    'a claim that leads into its quotation is no introduction',
  )
  assert.deepEqual(section('- Do A.\n\nLeft out: a quotation no citation check found.\n\n- Do B.'), ['Do A.', 'Do B.'])
  for (const [text, findings, why] of [
    ['1. Do A.\n2. Do B.\n\nAlso remove C.', ['Do A.', 'Do B.', 'Also remove C.'], 'a paragraph below a list is one of its own'],
    ['- Do A.\n\nDo B.\n\nDo C.', ['Do A.', 'Do B.', 'Do C.'], 'and so is each one after it'],
    [
      '1. Do A.\n\n> Words.\n>\n> More words.\n\nSource: https://example.org/\n\n2. Do B.\n> Words.\nSource: https://example.org/',
      ['Do A.', 'Do B.'],
      'a quotation and its source below an item are none',
    ],
    [
      '- Do A.\n\n> Words.\n\nSource: https://example.org/\n \t\nDo B.\n\n- Do C.',
      ['Do A.', 'Do B.', 'Do C.'],
      'below them, below a line of spaces and between two lists too',
    ],
    [
      '- Do A,\nand do it now.\n\n  It is cheap.\n\n\tIt is safe.\n\nDo B.\n\n  It is short.',
      ['Do A, and do it now. It is cheap. It is safe.', 'Do B.', 'It is short.'],
      'what is indented under an item stays with it',
    ],
    ['### Do A\n\nIt is cheap.\n\n- Do B.\n\nDo C.', ['Do A It is cheap.', 'Do B.', 'Do C.'], 'also below a heading'],
    [
      '- Do A:\n\n~~~\na\n\nb\n~~~\n\nDo B.\n\n- Do C.\n\n```a``` is a word.',
      ['Do A: ~~~ a b ~~~', 'Do B.', 'Do C.', '```a``` is a word.'],
      'a code fence below an item stays with it',
    ],
  ] as const)
    assert.deepEqual(section(text), findings, why)
  assert.deepEqual(
    section('Do A.\n\nDo B.\n\n### Large\n\n1. Do C.\n2. Do D.\n\n### Do E\n\nIt is cheap.'),
    ['Do A.', 'Do B.', 'Do C.', 'Do D.', 'Do E It is cheap.'],
    'a heading over a list is no finding',
  )
  assert.deepEqual(
    section('Do A.\n\nRaise it, as the page\nsays:\n\n> Words.\n\nTwo smaller\nones:\n- Do B:\n  now.\n- Do C.'),
    ['Do A.', 'Raise it, as the page says:', 'Do B: now.', 'Do C.'],
    'only what leads into the list goes',
  )
  assert.deepEqual(
    section('It suggests:\n\nDo A.\n\nSay it, as the page has it:\n\nLeft out: a passage, as no citation check lists it as found ([r:9]).'),
    ['It suggests:', 'Do A.', 'Say it, as the page has it:'],
    'a colon before a paragraph introduces nothing that is listed',
  )
  assert.deepEqual(
    section('Run this:\n\n```\nsystem status\n```\n\n---\n\n### Do A\n\n### Do B\n\nIt is cheap.\n\n### Do C'),
    ['Run this:', '``` system status ```', 'Do A', 'Do B It is cheap.', 'Do C'],
    'a heading with nothing below it says it all',
  )
  assert.deepEqual(section('Raise it, as the title says:'), ['Raise it, as the title says:'])
  assert.deepEqual(
    section(
      '### Raise the limit\n\n> The limit is 10.\n\nSource: https://example.org/\n\n### Keep the log\n\nSource: https://example.org/\n\n### Drop the cache\n\nIt is unused.',
    ),
    ['Raise the limit', 'Keep the log', 'Drop the cache It is unused.'],
    'a heading over only a quotation or a source line says it all too',
  )
  assert.deepEqual(
    section(
      '### Do A\n\n> Words.\n\n#### Do B\n\n> Words.\n\n- It is safe.\n\n### Do C\n\nLeft out: a quotation no citation check found.\n\n### Do D\n\n> Words.\n\nLeft out: a statement, as no citation check lists its passage as found ([r:9]).',
    ),
    ['It is safe.'],
    'but not over a deeper heading, a list or what the Host left out',
  )
  assert.deepEqual(
    section(
      'It suggests:\n\n- Left out: a statement, as it rests on a quotation no citation check found.\n\n### Large\n\n#### Do B\n\nIt is short.\n\n- It is safe.',
    ),
    ['Do B It is short.', 'It is safe.'],
    'a heading without words of its own is no finding',
  )
  for (const line of [
    'Evidence: _not found_',
    'Evidence: **not found**',
    '`Evidence:` `not found`',
    '**Evidence**: Not found —',
    '**Evidence:** **not found**.',
  ]) {
    const read = readResult(`Use A.\n\n${line}`, false)
    assert.deepEqual([read.conclusion, read.evidence, read.missing], ['Use A.', 'not found', undefined], line)
  }
  assert.deepEqual(
    section('Do A:\n\n```sh\n# a comment\n\n- a\n```\n\nDo B.\n\n- Do C:\n  ~~~\n## not a heading\n```\n  ~~~\n- Do D.'),
    ['Do A:', '```sh # a comment - a ```', 'Do B.', 'Do C: ~~~ ## not a heading ``` ~~~', 'Do D.'],
    'a code fence holds no heading, item or paragraph of its own',
  )
  assert.deepEqual(
    section('- ```sh\n  # a comment\n  ```\n- Do B.\n\n## Annex\n\n```\nNo proposal.\n```'),
    ['```sh # a comment ```', 'Do B.'],
    'a fence that opens in an item',
  )
  assert.deepEqual(section('- Do A.\n\n```\n\n- Do B.\n\n## Annex\n\nNo proposal.'), ['Do A. ```', 'Do B.'], 'a fence that nothing closes hides no heading')
  assert.deepEqual(
    section('```\n- a\n````\n\nDo B.\n\n````\n```\n- b\n````'),
    ['``` - a ````', 'Do B.', '```` ``` - b ````'],
    'only a line of as many marks closes a fence',
  )
  assert.deepEqual(section('```a``` is a word.\n\n- Do A.\n\n```\n- b\n```'), ['```a``` is a word.', 'Do A. ``` - b ```'], 'code within a line opens none')
  assert.deepEqual(
    section(
      'Three changes.\n\n## 1. Do A\n\nIt is cheap.\n\n## **3) Do B**\n\n- It is safe.\n\n## 4. Do C\n\nLeft out: a statement, as no citation check lists its passage as found ([r:9]).\n\n## Annex\n\n## 1. No proposal',
    ),
    ['Three changes.', '1. Do A It is cheap.', '**3) Do B**', 'It is safe.'],
    'numbered headings of the same level are proposals, also over a list',
  )
  assert.deepEqual(
    section('## 1. Do A\n\n- Left out: a statement, as it rests on a quotation no citation check found.\n- It is safe.\n\n# 2. Annex\n\n- No proposal.'),
    ['1. Do A', 'It is safe.'],
    'but none above that level',
  )
  assert.deepEqual(
    readResult('Yes.\n\n## 1. Findings\n\n- Do A.\n\n## 2. Annex\n\n- No proposal.', false).findings,
    ['Do A.'],
    'the next of numbered sections is no proposal',
  )
  assert.deepEqual(
    section('- Do A.\n\n### Findings left out\n\n- Do B.\n\n## Findings again\n\n- Do C.'),
    ['Do A.', 'Do B.'],
    'the first of the shallowest level is the section',
  )
  assert.deepEqual(
    readResult('Yes.\n\n### Findings of one report\n\n- No proposal.\n\n## Findings on the queue\n\n- Do A.\n\n### Findings\n\n- Do B.', false).findings,
    ['Do A.', 'Do B.'],
    'also when a deeper one stands above it',
  )
  assert.deepEqual(readResult('# Findings\n\n- Do A.\n\n## Findings\n\n- Do B.', false).findings, ['Do A.', 'Do B.'])
  for (const title of ['# Findings on the queue', '# Findings: which number first?'])
    assert.deepEqual(readResult(`${title}\n\nYes.\n\n## Findings\n\n- Do A.`, false).findings, ['Do A.'], 'the title is no section')
  assert.deepEqual(
    readResult('Yes.\n\n## Findings from the reports\n\n- No proposal.\n\n## Findings\n\n- Do A.\n\n## Findings left out\n\n- No proposal.', false).findings,
    ['Do A.'],
    'of one level, the heading with no further words is the section',
  )
  assert.deepEqual(
    readResult('# Findings of the day\n\n- Do A.\n\n## Findings left out\n\n- Do B.', false).findings,
    ['Do A.', 'Do B.'],
    'unless no other heading says it',
  )
  assert.equal(
    readResult('Yes:\n\n```\n# a comment\nEvidence: found\n```\n\nSo it is.\n\n## Why', false).conclusion,
    'Yes:\n\n```\n# a comment\nEvidence: found\n```\n\nSo it is.',
    'nor does a fence end the conclusion',
  )
  await assert.rejects(showResearch(works, artifacts, store, 'w-3'), /refused|not research/)
  await assert.rejects(showResearch(works, artifacts, store, 'w-9'), /holds no Work w-9/)
})

test('a result of research from version 11 on gives its outcome and points, one before gives its label, and one of another Workflow neither', async () => {
  const points = { found: 1, asked: 3, missing: ['the cost in `ms`', 'a measurement'] }
  const all = [
    work('new', 3, { result: 'counted', version: 11 }),
    work('old', 2, { result: 'counted' }),
    work('ideas', 1, { result: 'counted', version: 11, workflow: 'brainstorm', key: 'schedule/ideas/1' }),
    work('label', 0),
  ]
  const own = keeping()
  const { results } = operations['research.list'].result.parse(await listResearch(all, artifacts, own, operations['research.list'].params.parse({})))
  assert.deepEqual(
    results.map(({ outcome, points, evidence }) => [outcome, points, evidence]),
    [
      ['no change needed', points, undefined],
      [undefined, undefined, undefined],
      [undefined, undefined, undefined],
      [undefined, undefined, 'partly found'],
    ],
  )
  const { outcome, points: shown, conclusion, evidence, missing } = operations['research.show'].result.parse(await showResearch(all, artifacts, own, 'new'))
  assert.deepEqual([outcome, shown, conclusion, evidence, missing], ['no change needed', points, 'The age is shown already.', undefined, undefined])
  texts.set('whole', 'Decision: change needed\n\nUse A.\n\nEvidence: 1 of 1 found')
  assert.deepEqual(
    (await listResearch([work('w-7', 7, { result: 'whole', version: 11 })], artifacts, own, operations['research.list'].params.parse({}))).results[0]!.points,
    { found: 1, asked: 1, missing: [] },
  )
  texts.set('long', `Decision: cannot tell\n\nUse A.\n\nEvidence: 0 of 3 found; missing: ${'x'.repeat(300)}; ${'y'.repeat(300)}; z`)
  const long = [work('w-6', 6, { result: 'long', version: 11 })]
  assert.deepEqual(
    (await listResearch(long, artifacts, own, operations['research.list'].params.parse({}))).results[0]!.points,
    { found: 0, asked: 3, missing: ['x'.repeat(300), `${'y'.repeat(98)}…`] },
    'the names together are cut as a conclusion is',
  )
  assert.equal((await showResearch(long, artifacts, own, 'w-6')).points!.missing[1]!.length, 300)
  texts.set('edge', `Decision: cannot tell\n\nUse A.\n\nEvidence: 0 of 2 found; missing: ${'x'.repeat(398)}; the cost`)
  assert.deepEqual(
    (await listResearch([work('w-8', 8, { result: 'edge', version: 11 })], artifacts, own, operations['research.list'].params.parse({}))).results[0]!.points,
    { found: 0, asked: 2, missing: ['x'.repeat(398)] },
    'no name is only the mark of the cut',
  )
  texts.set('mark', 'Decision: cannot tell\n\nUse A.\n\nEvidence: 0 of 1 found; missing: …')
  assert.deepEqual(
    (await listResearch([work('w-9', 9, { result: 'mark', version: 11 })], artifacts, own, operations['research.list'].params.parse({}))).results[0]!.points!
      .missing,
    ['…'],
    'a name that was written so stays',
  )
})

test('evidence is found only where nothing qualifies it: a line of either form that says more gives none', () => {
  const plain = (tail: string) => readResult(`Use A.\n\nEvidence: found${tail}`, false)
  const form = (tail: string) => readResult(`Use A.\n\nEvidence: 2 of 2 found${tail}`, true)
  for (const tail of ['', '\n\nMore.']) assert.deepEqual([plain(tail).evidence, form(tail).points?.missing], ['found', []], tail)
  for (const line of ['**Evidence:** `found`.', '_Evidence: found_ —']) assert.equal(readResult(`Use A.\n\n${line}`, false).evidence, 'found', line)
  for (const tail of [' for A, not found for B', ' in part; the cost is missing', ' no measurements', ' (mostly)', '?', '\nfor A alone', ': 不足']) {
    assert.deepEqual([plain(tail).evidence, plain(tail).missing, form(tail).points], [undefined, undefined, undefined], tail)
    assert.equal(plain(tail).conclusion, `Use A.\n\nEvidence: found${tail}`, 'where a reader sees it')
  }
  assert.equal(plain(' in part\n\n## Cost\n\nEvidence: found').evidence, undefined, 'no other line is taken in its place')
})

test('only the first line and the one summary line of the opening, each whole and in the plain form, give an outcome and points', () => {
  const read = (text: string) => {
    const { outcome, points, conclusion } = readResult(text, true)
    return { outcome, points, conclusion }
  }
  const good = 'Evidence: 2 of 2 found'
  const whole = { found: 2, asked: 2, missing: [] }
  for (const outcome of ['change needed', 'no change needed', 'cannot tell']) {
    for (const text of [`Decision: ${outcome}\n\n# Evidence: which?\n\nUse A.\n\n${good}`, `# Title\n\nDecision: ${outcome}\n\nUse A.\n\n${good}\n\nMore.`])
      assert.deepEqual(read(text), { outcome, points: whole, conclusion: 'Use A.' }, text)
  }
  // A line that gives nothing stays in the conclusion, where a reader sees it.
  for (const line of [
    'Decision: maybe',
    '**Decision: change needed**',
    'So Decision: change needed',
    'Decision: no change needed unless it is slow',
    'Decision: no change needed\nunless it is slow',
  ]) {
    assert.deepEqual(read(`${line}\n\nUse A.\n\n${good}`), { outcome: undefined, points: whole, conclusion: `${line}\n\nUse A.` }, line)
  }
  assert.equal(read('Use A.\n\nDecision: change needed').outcome, undefined, 'only the first line says it')

  for (const support of ['Use A. Evidence: one report.', 'Evidence for this is thin.'])
    assert.deepEqual(read(`${support}\n\n${good}`).points, whole, `no summary: ${support}`)
  assert.deepEqual(
    read(`Decision: cannot tell\n \t\nUse A.\n\n${good}\n  \nMore.`),
    { outcome: 'cannot tell', points: whole, conclusion: 'Use A.' },
    'a line of spaces is empty',
  )
  assert.deepEqual(read(`Use A.\n\n---\n\n${good}\n\n---`).points, whole, 'a line drawn below an empty one is no heading')
  assert.deepEqual(read(`Use A.\n\n    # a comment\n    ---\n\n${good}`).points, whole, 'four spaces make code, not a heading')

  const refused = (opening: string, why = opening) =>
    assert.deepEqual(
      read(`Decision: cannot tell\n\n${opening}`),
      { outcome: 'cannot tell', points: undefined, conclusion: opening.split('\n\n## ')[0]!.trim() },
      why,
    )
  for (const line of [
    'Evidence: partly found, no cost',
    '- Evidence: 2 of 2 found',
    'Evidence: 2 of 2 found, mostly',
    '**Evidence: 1 of 2 found; missing: the cost**',
    `Evidence: ${'9'.repeat(400)} of ${'9'.repeat(400)} found`,
    'Evidence: 0 of 0 found',
    'Evidence: 3 of 2 found',
    'Evidence: 1 of 3 found; missing: the cost',
    'Evidence: 1 of 3 found; missing: the cost;',
    'Evidence: 1 of 2 found; missing: the cost of a\nlong wait',
    'Evidence: 2 of 2 found\nby one report',
  ])
    refused(`Use A.\n\n${line}`)
  refused(good, 'a count before the support')
  refused(`Use A.\n\nEvidence: 1 of 2 found\n\n## Details\n\nIt fits.\n\n${good}`, 'a later section')
  refused(`Use A.\n\n## Details\n\nIt fits.\n\n${good}`, 'a later section alone')
  for (const heading of [' # Details', '   ## Details', 'Details\n=======', 'Details\n---', 'Details\n   -  ']) {
    for (const before of ['Use A.\n\n', '']) refused(`${before}${heading}\n\nIt fits.\n\n${good}`)
  }
  for (const other of ['Evidence: 1 of 2 found', '**Evidence:** none', '_EVIDENCE_: none', '- Evidence: none']) {
    refused(`Use A.\n\n${other}\n\n${good}`)
    refused(`Use A.\n\n${good}\n\n${other}`)
  }
})

test('a missing point is named as it was written, and a line with a mark of emphasis gives no points', () => {
  const missing = (...names: string[]) =>
    readResult(`Decision: cannot tell\n\nUse A.\n\nEvidence: 0 of ${names.length} found; missing: ${names.join('; ')}`, true).points?.missing
  for (const names of [
    ['src/**', '**/*.ts'],
    ['a/*/b', 'src/*'],
    ['*.ts', '2 * 3'],
    ['waiting_age', 'the cost in `ms`.'],
  ])
    assert.deepEqual(missing(...names), names)
  for (const names of [
    ['**the cost**'],
    ['**the cost', 'the age**'],
    ['the *cost* of it'],
    ['the cost**'],
    ['**/etc/passwd**'],
    ['**/etc/**'],
    ['see */etc/* too'],
    ['*/etc/*.'],
    ['**/etc', '/usr/**'],
    ['_the cost_'],
    ['the cost_'],
    ['_the cost'],
    ['`the cost', 'the age`'],
  ])
    assert.equal(missing(...names), undefined, names.join('; '))
  const started = process.cpuUsage()
  for (const part of ['*', '/*', '*/', ' *', '_', '`', '~', ' ', ';', 'a;', 'Evidence:']) {
    for (const start of ['Decision: ', 'Evidence: ', 'Evidence: 1 of 2 found; missing: ']) readResult(`Use A.\n\n${start}${part.repeat(200_000)}x`, true)
    readResult(`${part.repeat(200_000)}x`, true)
    for (const start of ['', 'Evidence:', 'Evidence: found', '## Findings']) readResult(`Use A.\n\n${start}${part.repeat(100_000)}\u2028x`, false)
  }
  // The time of this process alone, which other processes on the machine do not lengthen.
  const { user, system } = process.cpuUsage(started)
  assert.ok(user + system < 5_000_000, `a very long line is read in linear time, not in ${user + system} microseconds`)
  const sourceOf = (address: string) => readResult(`Use A.\n\n> Words.\n\nSource: ${address}`, true).citations[0]!.source
  assert.equal(sourceOf('https://a.example/b;c.,;:!?'), 'https://a.example/b;c', 'only the marks at the end go')
  for (const [written, address] of [
    ['[T](https://a.example/x)', 'https://a.example/x'],
    ['(https://a.example/b_(c).).', 'https://a.example/b_(c)'],
    ['https://a.example/b_(c)', 'https://a.example/b_(c)'],
  ] as const)
    assert.equal(sourceOf(written), address, 'a bracket that the address does not open is none of it')
  const quick = (what: string, run: () => void) => {
    const before = process.cpuUsage()
    run()
    const { user, system } = process.cpuUsage(before)
    assert.ok(user + system < 1_000_000, `${what} took ${user + system} microseconds`)
  }
  const address = `https://a.example/${';'.repeat(200_000)}x`
  quick('a long address', () => assert.equal(sourceOf(`${address}.`), address))
  quick('an address with many brackets', () => assert.equal(sourceOf(`https://a.example/x${')'.repeat(200_000)}`), 'https://a.example/x'))
  const count = (text: string) => readResult(`Yes.\n\n## Findings\n\n${text}`, false).findings.length
  quick('many leads', () => assert.equal(count('a:\n\n'.repeat(60_000)), 60_000))
  quick('a paragraph of many lines', () => assert.equal(count('a\n'.repeat(200_000)), 1))
  quick('many fences that nothing closes', () => assert.equal(count(`${'```a\n\n'.repeat(20_000)}${'~~~\n\n'.repeat(20_001)}`), 30_001))
})

test('research.list gives the research Works alone, newest first, by every filter and in pages', async () => {
  assert.deepEqual(await ids({}), [['w-5', 'w-4', 'w-2', 'w-1'], undefined])
  assert.deepEqual(await ids({ project: 'other' }), [['w-4'], undefined])
  assert.deepEqual(await ids({ topic: 'daily' }), [['w-1'], undefined])
  assert.deepEqual(await ids({ status: 'succeeded' }), [['w-5', 'w-2', 'w-1'], undefined])
  assert.deepEqual(await ids({ since: '2026-12-01T10:02:00Z', until: '2026-12-01T10:05:00Z' }), [['w-4', 'w-2'], undefined])
  assert.deepEqual(await ids({ text: 'WORDS nobody' }), [['w-5', 'w-2'], undefined], 'the final text is searched')
  assert.deepEqual(await ids({ text: 'title of w-4' }), [['w-4'], undefined], 'and the title')
  texts.set('forms', `Tiếng Việt ${'한글'.normalize('NFD')}, ${'Đất'.normalize('NFD')}.`)
  const forms = work('w-7', 7, { result: 'forms' })
  const holds = async (text: string) => (await listResearch([forms], artifacts, keeping(), operations['research.list'].params.parse({ text }))).results.length
  for (const form of ['NFC', 'NFD'])
    for (const word of ['tiếng việt', '한글', 'ĐẤT'])
      assert.equal(await holds(word.normalize(form)), 1, `${word} in the form ${form}, whatever the form of the text`)
  assert.equal(await holds('tieng viet'), 0, 'a letter without its marks is another')
  texts.set('forms', `${'\u0301\u0323'.repeat(60_000)} ${'Đất'.normalize('NFD')}`)
  const before = process.cpuUsage()
  assert.equal(await holds('đất'), 1)
  const { user, system } = process.cpuUsage(before)
  assert.ok(user + system < 1_000_000, `a text of many marks in a row took ${user + system} microseconds`)
  assert.deepEqual(await ids({ status: 'succeeded', limit: 2 }), [['w-5', 'w-2'], 'w-2'])
  assert.deepEqual(await ids({ status: 'succeeded', limit: 2, after: 'w-2' }), [['w-1'], undefined])
  assert.deepEqual(await ids({ status: 'succeeded', after: 'w-4' }), [['w-2', 'w-1'], undefined], 'the pages go on after a result that no longer fits')
  assert.deepEqual(await ids({ project: 'garden', after: 'w-1' }), [[], undefined])
  await assert.rejects(ids({ after: 'w-9' }), /holds no Work w-9/)
  const [plain] = (await list({ topic: 'daily' })).results
  assert.equal([...plain!.conclusion!].length, 400)
  assert.ok(plain!.conclusion!.endsWith('…'))
  const [full] = (await list({ topic: 'soil' })).results
  assert.deepEqual([full!.findings, full!.citations, full!.evidence, plain!.findings], [2, { found: 3, total: 6 }, 'partly found', 1])
  const ideas = work('w-6', 6, { workflow: 'brainstorm', key: 'schedule/ideas/1' })
  for (const step of (ideas.events[0] as unknown as { workflow: { steps: { capability: string }[] } }).workflow.steps)
    step.capability = step.capability.replace('research.investigate', 'brainstorm.idea')
  assert.deepEqual(
    (await listResearch([...works, ideas], artifacts, keeping(), operations['research.list'].params.parse({ topic: 'ideas' }))).results.map(
      ({ work, answeredBy }) => [work, answeredBy],
    ),
    [['w-6', ['web/1', 'web/2']]],
    'a brainstorm that a Schedule asked for is a result too',
  )
  // As many as the page holds are read at once: that another follows is still seen.
  const many = Array.from({ length: 33 }, (_, i) => work(`m-${i}`, i))
  assert.equal((await listResearch(many, artifacts, keeping(), operations['research.list'].params.parse({ limit: 32 }))).next, 'm-1')
})

test('a result waits until it is marked, is overdue once it waited longer than the days allow, and an ended one is read once', async () => {
  const mark = { at: '2026-12-02T00:00:00.000Z', to: 'findings' as const }
  const own = keeping({ 'w-5': mark })
  const running = work('w-7', 0, { status: 'running' })
  running.events = running.events.slice(0, 1)
  const all = [...works, running, work('w-8', 0, { status: 'failed' })]
  let read = 0
  const counting = {
    readText: (id: string) => {
      read++
      return artifacts.readText(id)
    },
  }
  const by = async (handled?: string) => (await listResearch(all, counting, own, operations['research.list'].params.parse({ handled }), NOW)).results
  assert.deepEqual(
    (await by('yes')).map(({ work, handled }) => [work, handled]),
    [['w-5', mark]],
  )
  assert.deepEqual(
    (await by('no')).map(({ work }) => work),
    ['w-2', 'w-1'],
    'a failed or running Work has nothing to handle',
  )
  assert.deepEqual(
    (await by('overdue')).map(({ work, overdue }) => [work, overdue]),
    [['w-1', true]],
    'exactly two days are not yet too long',
  )
  await by()
  read = 0
  await by()
  assert.deepEqual([...own.kept.keys()].sort(), ['w-1', 'w-2', 'w-4', 'w-5', 'w-8'], 'a running Work is not kept')
  assert.equal(read, 1, 'only the Task of the running Work is read again')
})

test('a result that succeeded without a proposal that can be read says so in research.show and in the list', async () => {
  texts.set('empty', 'Yes.\n\n## Findings\n\n- Left out: a statement, as no citation check lists its passage as found ([r:9]).')
  texts.set('lead', 'Yes.\n\n## Findings\n\n**Two changes follow:**\n\n> Words on the page.\n\nSource: https://example.org/other')
  texts.set('item', 'Yes.\n\n## Findings\n\n- Change this line:\n  > Words on the page.')
  texts.set('titled', 'Yes.\n\n## Findings\n\n### Change this line\n\nIt says:\n\n> Words on the page.')
  const all = [
    work('none', 6, { result: 'short' }),
    work('empty', 5, { result: 'empty' }),
    work('lead', 4, { result: 'lead' }),
    work('item', 3, { result: 'item' }),
    work('titled', 2, { result: 'titled' }),
    work('some', 1),
    work('failed', 0, { status: 'failed' }),
  ]
  const own = keeping()
  const { results } = operations['research.list'].result.parse(await listResearch(all, artifacts, own, operations['research.list'].params.parse({})))
  const notes = [
    'the final text has no section Findings',
    'the section Findings of the final text gives no proposal',
    'the section Findings of the final text gives only a line that leads into something else',
    undefined,
    undefined,
    undefined,
    undefined,
  ]
  assert.deepEqual(
    results.map(({ note }) => note),
    notes,
  )
  assert.equal(results[2]!.findings, 1, 'the line itself stays, for a reader to see')
  assert.deepEqual(
    await Promise.all(all.map(async ({ view }) => operations['research.show'].result.parse(await showResearch(all, artifacts, own, view.id)).note)),
    notes,
  )
})

test('a Work whose text cannot be read is listed with what its record says and a note, beside the others, and nothing of it is kept', async (t) => {
  const broken = {
    readText: async (id: string) => {
      if (id === 'gone') throw new Error('the bytes are missing')
      return artifacts.readText(id)
    },
  }
  const task = work('task', 1)
  task.view.task = 'gone'
  const all = [work('w-5', 5), work('gone', 4, { result: 'gone' }), work('unknown', 3, { result: 'nowhere' }), task]
  const own = keeping()
  const listed = async (params: object) =>
    operations['research.list'].result.parse(await listResearch(all, broken, own, operations['research.list'].params.parse(params), NOW + DAY)).results
  const results = await listed({})
  assert.deepEqual(
    results.map(({ work, note }) => [work, note]),
    [
      ['w-5', undefined],
      ['gone', 'a text of this Work could not be read: the bytes are missing'],
      ['unknown', 'a text of this Work could not be read: this Host holds no Artifact nowhere'],
      ['task', 'a text of this Work could not be read: the bytes are missing'],
    ],
  )
  assert.deepEqual(results[1], {
    work: 'gone',
    status: 'succeeded',
    title: 'Title of gone',
    project: 'garden',
    admittedAt: all[1]!.view.admittedAt,
    endedAt: all[1]!.view.admittedAt,
    answeredBy: ['web/1', 'web/2'],
    findings: 0,
    citations: { found: 0, total: 0 },
    overdue: true,
    note: results[1]!.note,
  })
  assert.equal(operations['research.show'].result.parse(await showResearch(all, broken, own, 'gone')).note, results[1]!.note)
  assert.deepEqual([...own.kept.keys()], ['w-5'])
  assert.deepEqual(
    (await listed({ text: 'nobody has' })).map(({ work }) => work),
    ['w-5', 'gone', 'unknown', 'task'],
    'a text that cannot be searched is no text without the words',
  )
  // Kept while it could be read.
  own.kept.set('gone', { ...(await showResearch(works, artifacts, keeping(), 'w-5')), work: 'gone', result: 'gone' })
  const [, kept] = await listed({ text: 'nobody has' })
  assert.deepEqual([kept!.findings, kept!.note], [2, 'the final text could not be searched: the bytes are missing'])
  assert.equal(own.kept.get('gone')!.note, undefined)

  const said: string[] = []
  t.mock.method(process.stderr, 'write', (text: string) => {
    said.push(text)
    return true
  })
  let full = true
  const disk = keeping()
  const store = {
    ...disk,
    keep: async (fields: Fields, reader: number) => {
      if (full) throw new Error('disk full')
      return disk.keep(fields, reader)
    },
  }
  const shown = await showResearch(works, artifacts, store, 'w-5')
  assert.deepEqual(
    [shown.findings.length, said],
    [2, ['research: what the result w-5 says could not be kept: disk full\n']],
    'a store that cannot write refuses no read',
  )
  full = false
  await showResearch(works, artifacts, store, 'w-5')
  assert.ok(disk.kept.has('w-5'), 'the next read tries again')
})

test('a replay of a research, or of a brainstorm of a Schedule, is neither listed nor overdue, and can be read', async () => {
  const all = [work('w-1', 1, { replay: 'cheap' }), work('w-2', 0), work('w-3', 2, { replay: 'cheap', workflow: 'brainstorm', key: 'schedule/daily/7' })]
  for (const handled of [undefined, 'no', 'overdue'])
    assert.deepEqual(
      (await listResearch(all, artifacts, keeping(), operations['research.list'].params.parse({ handled }), NOW + DAY)).results.map(({ work }) => work),
      ['w-2'],
    )
  for (const id of ['w-1', 'w-3']) {
    const { conclusion, overdue } = await showResearch(all, artifacts, keeping(), id, NOW + DAY)
    assert.deepEqual([conclusion, overdue], ['Use the oldest waiting age first.\nIt beats depth.', undefined], id)
  }
})

test('a passage has in the result the state that the citation check gave it, whatever a code fence holds', async (t) => {
  const server = createServer((_, res) => {
    res.setHeader('content-type', 'text/plain')
    res.end('It helps adults.')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const source = `http://page.test:${(server.address() as AddressInfo).port}/`
  const text = `Use it.\n\n\`\`\`sh\n> out.txt\n\`\`\`\n\n> It helps adults.\nSource: ${source}\n\n- ~~~\n  > b\n  ~~~\n\n> It helps children.\nSource: ${source}\n\n\`\`\`\n> It helps\nSource: ${source}`
  const checked = await checkCitations({ step: 'report', text }, new AbortController().signal, async () => '127.0.0.1')
  assert.match(checked.text, /^3 quotations: 2 found, 1 not found/m)
  assert.deepEqual(readResult(checked.text, false).citations, [
    { quote: 'It helps adults.', source, state: 'found' },
    { quote: 'It helps children.', source, state: 'not found' },
    { quote: 'It helps', source, state: 'found' },
  ])
  // A fence that holds a quotation with its address is no code, and a fence around the whole text is none.
  for (const [written, count] of [
    [
      `Use it.\n\n~~~\n> a\n~~~\n\n~~~\n> b\n\n- > c\nwords\n\nSource: ${source}\n~~~\n\n~~~\n> d\n\nIt ends.\nSource: ${source}\n> e\n\n\nSource: ${source}\n~~~\n\n> It helps adults.\nSource: ${source}`,
      2,
    ],
    [`\n\`\`\`markdown\nUse it.\n\n> b\n\n~~~\n> c\n~~~\n\n> It helps adults.\nSource: ${source}\n\`\`\`\n`, 2],
    [`~~~\n> a\n~~~\n\n~~~\n> b\nSource: none\n~~~\n\n> It helps adults.\nSource: ${source}`, 1],
    [`> It helps adults.\nSource: ${source}\n\n~~~\n> a\n~~~`, 1],
  ] as const) {
    const { text } = await checkCitations({ step: 'report', text: written }, new AbortController().signal, async () => '127.0.0.1')
    assert.match(text, new RegExp(`^${count} quotations: 1 found`, 'm'))
    const { citations } = readResult(text, false)
    assert.deepEqual([citations.length, citations.at(-1)], [count, { quote: 'It helps adults.', source, state: 'found' }], text)
  }
  // Fences in fences: a mark longer than 20 counts as 20 in both, so that not each one is a walk over the text.
  const marks = Array.from({ length: 1_400 }, (_, i) => '`'.repeat(i + 3))
  const nested = await checkCitations({ step: 'report', text: [...marks.toReversed(), '> a', ...marks].join('\n') }, new AbortController().signal)
  assert.match(nested.text, /^0 quotations:/m)
  const before = process.cpuUsage()
  assert.deepEqual(readResult(nested.text, false).citations, [])
  const { user, system } = process.cpuUsage(before)
  assert.ok(user + system < 1_000_000, `1,400 fences in one another took ${user + system} microseconds`)
  // A block of a version below 6 numbers what a code fence holds too.
  const older = `${text}\n\n---\nCitation check (citations, version 5) of step report, sha256 ab: fail\n- found: [report:2] "It helps adults."\n- not found: [report:4] "It helps children." at ${source}\n- found: [report:5] "It helps"\n`
  assert.deepEqual(readResult(older, false).citations, [
    { quote: 'out.txt', state: 'unchecked' },
    { quote: 'It helps adults.', source, state: 'found' },
    { quote: 'b', state: 'unchecked' },
    { quote: 'It helps children.', source, state: 'not found' },
    { quote: 'It helps', source, state: 'found' },
  ])
})
