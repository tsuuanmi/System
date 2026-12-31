/** The fields `research.list` and `research.show` read off the records and the final texts, over Works made here, and what the store keeps of them. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { operations } from '@system/api'
import type { Facts } from '@system/work'
import { checkCitations } from '../../verification/src/citations.ts'
import { listResearch, readResult, rowsOf, showResearch, type Fields, type Handled, type Store } from '../src/results.ts'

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
    findings: '- Show the age,\n  then the count.\n  > Monitor the queue latency.\n\n  Source: https://example.org/wiki/A_(b)\n- Keep the limit.',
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
  assert.deepEqual([failed.reason, failed.conclusion, failed.findings, failed.citations], ['no Worker is left', undefined, undefined, []])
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
  assert.equal(
    findings,
    'Two changes follow:\n\n1. Do the first.\n2. Left out: a statement, as no citation check lists its passage as found ([r:9]).\n\n### Do the second\n\nIt is cheap.',
    'the whole section, and nothing of the next',
  )
  assert.deepEqual(
    citations.map(({ quote, state }) => [quote, state]),
    [
      ['Words on the page.', 'found'],
      ['Words nobody has.', 'not found'],
    ],
  )
  const fenced = '    indented first\n\n~~~\n# a\n\n- b\n> c\nSource: https://example.org/\n~~~\n\n---\n\nDo  B.'
  assert.equal(readResult(`Yes.\n\n## Findings\n\n${fenced}\n\n## Annex`, false).findings, fenced, 'a code fence holds no heading, and no space is changed')
  const numbered = '## 1. Do A\n\nIt is cheap.\n\n## 2. Do B'
  assert.equal(readResult(`Yes.\n\n## Findings\n\n${numbered}\n\n## Annex`, false).findings, numbered, 'headings numbered from 1 belong to the section')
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
  const read = (tail: string) => [
    readResult(`Use A.\n\nEvidence: found${tail}`, false).evidence,
    readResult(`Use A.\n\nEvidence: 2 of 2 found${tail}`, true).points?.found,
  ]
  assert.deepEqual(
    [read(''), read(' for A, not found for B')],
    [
      ['found', 2],
      [undefined, undefined],
    ],
  )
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

  for (const line of [
    'Evidence: 3 of 2 found',
    'Evidence: 1 of 3 found; missing: the cost',
    'Evidence: 0 of 1 found; missing: **the cost**',
    `${good}\nby one report`,
    `Evidence: 1 of 2 found\n\n${good}`,
  ])
    assert.deepEqual(read(`Use A.\n\n${line}`), { outcome: undefined, points: undefined, conclusion: `Use A.\n\n${line}` }, line)
  assert.equal(read(`Use A.\n\n## Details\n\n${good}`).points, undefined, 'a later section')
  for (const long of [
    `Use A.\n\nEvidence: 1 of 2 found; missing: ${'*'.repeat(200_000)}x`,
    `Use A.\n\n> Words.\n\nSource: https://a.example/${';'.repeat(200_000)}x${')'.repeat(200_000)}`,
    `Yes.\n\n## Findings\n\n${'a:\n\n'.repeat(60_000)}`,
    `Yes.\n\n## Findings\n\n${'a\n'.repeat(200_000)}`,
    `Yes.\n\n## Findings\n\n${'```a\n\n'.repeat(20_000)}${'~~~\n\n'.repeat(20_001)}`,
  ]) {
    const started = process.cpuUsage()
    readResult(long, true)
    assert.ok(process.cpuUsage(started).user < 1_000_000, `read in linear time: ${long.slice(0, 50)}`)
  }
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
  assert.deepEqual([full!.citations, full!.evidence, 'findings' in full!], [{ found: 3, total: 6 }, 'partly found', false])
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

test('the notes of one answer are cut where the answer could not carry them, and what is stored stays whole', async () => {
  const note = `${'é'.repeat(300_000)} ann@example.com`
  const mark = { at: '2026-12-02T00:00:00.000Z', to: 'findings' as const, note }
  const own = keeping({ 'w-1': mark, 'w-2': mark })
  const shown = (await showResearch(works, artifacts, own, 'w-1', NOW)).handled!.note!
  // 100 KiB of a character of two bytes.
  assert.equal(shown, `${'é'.repeat(51_200)}…`)
  const { results } = await listResearch(works, artifacts, own, operations['research.list'].params.parse({ handled: 'yes' }), NOW)
  assert.deepEqual(
    results.map(({ handled }) => handled!.note),
    Array(2).fill(`${'é'.repeat(25_600)}…`),
    'the notes of a page share them',
  )
  assert.equal(own.handled('w-1')!.note, note)
})

test('a result that succeeded without a section Findings, or with an empty one, says so in research.show and in the list', async () => {
  texts.set('empty', 'Yes.\n\n## Findings\n\n## Annex\n\nMore.')
  texts.set('lead', 'Yes.\n\n## Findings\n\n**Two changes follow:**')
  const all = [
    work('none', 4, { result: 'short' }),
    work('empty', 3, { result: 'empty' }),
    work('lead', 2, { result: 'lead' }),
    work('some', 1),
    work('failed', 0, { status: 'failed' }),
  ]
  const own = keeping()
  const { results } = operations['research.list'].result.parse(await listResearch(all, artifacts, own, operations['research.list'].params.parse({})))
  const notes = ['the final text has no section Findings', 'the section Findings of the final text is empty', undefined, undefined, undefined]
  assert.deepEqual(
    results.map(({ note }) => note),
    notes,
  )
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
  assert.deepEqual(
    [kept!.conclusion, kept!.note],
    ['Use the oldest waiting age first.\nIt beats depth.', 'the final text could not be searched: the bytes are missing'],
  )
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
    [shown.conclusion, said],
    ['Use the oldest waiting age first.\nIt beats depth.', ['research: what the result w-5 says could not be kept: disk full\n']],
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
  // Each read as the check reads it: a fence with a sourced quotation, a `Source:` line too far below, and a line that opens no fence.
  const adults = { quote: 'It helps adults.', source, state: 'found' }
  for (const [written, first] of [
    [`~~~\n> It helps children.\nSource: ${source}\n~~~`, { quote: 'It helps children.', source, state: 'not found' }],
    [`> It helps children.\n\n\nSource: ${source}`, { quote: 'It helps children.', state: 'unchecked' }],
    ['~~~ a\u2028b\n> It helps children.\n~~~', { quote: 'It helps children.', state: 'unchecked' }],
  ] as const) {
    const report = `Use it.\n\n${written}\n\n> It helps adults.\nSource: ${source}`
    const { text } = await checkCitations({ step: 'report', text: report }, new AbortController().signal, async () => '127.0.0.1')
    assert.deepEqual(readResult(text, false).citations, [first, adults], text)
  }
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

test('the rounds of a Topic get the results of a Project newest first, each with its key, its topic and whether a Schedule asked, and the title only of those', async () => {
  const works = [
    work('hand', 1, { key: 'mine' }),
    work('asked', 2, { key: 'reports/garden/soil--which-lime.yml/ab', status: 'running' }),
    work('due', 3, { key: 'schedule/daily/7/retry', status: 'failed' }),
    work('ideas', 4, { workflow: 'brainstorm', key: 'schedule/ideas/1' }),
    work('idea', 5, { workflow: 'brainstorm' }),
    work('again', 6, { replay: 'cheap' }),
    work('there', 7, { project: 'shop' }),
  ]
  const at = (minute: number) => `2026-12-01T10:0${minute}:00.000Z`
  assert.deepEqual(await rowsOf(works, 'garden', async ({ view }) => `Title of ${view.id}`), [
    { work: 'ideas', key: 'schedule/ideas/1', topic: 'ideas', scheduled: true, status: 'succeeded', admittedAt: at(4), title: 'Title of ideas' },
    { work: 'due', key: 'schedule/daily/7/retry', topic: 'daily', scheduled: true, status: 'failed', admittedAt: at(3), title: 'Title of due' },
    { work: 'asked', key: 'reports/garden/soil--which-lime.yml/ab', topic: 'soil', scheduled: false, status: 'running', admittedAt: at(2) },
    { work: 'hand', key: 'mine', scheduled: false, status: 'succeeded', admittedAt: at(1) },
  ])
})
