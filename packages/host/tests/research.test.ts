/** The fields `research.list` and `research.show` read off the records and the final texts, over Works made here. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { operations } from '@system/api'
import type { Facts } from '@system/work'
import { listResearch, readResult, showResearch } from '../src/research.ts'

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
Citation check (citations, version 5) of step quotations, sha256 ab: fail
5 quotations: 2 found, 1 not found, 1 not opened, 1 without a source.
- found: [quotations:1] "Monitor the queue latency. Not the backlog."
- found: [quotations:2] "Second passage."
- not found: [quotations:4] "Words nobody has." at https://example.org/other
- not opened: https://closed.example/x (HTTP 403)
- found: [quotations:6] "Monitor the queue latency."
This check shows the words are on the page, not that the report's claim follows from them.`

const texts = new Map([
  ['full', FULL],
  ['plain', `${'Ký tự '.repeat(100)}\n\n## Findings\n\nThe answer suggests no change.`],
  ['short', 'Yes.\n\n## Why\n\nIt fits.'],
  ['shapes', `Take it.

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
Citation check (citations, version 5) of step quotations, sha256 ab: fail
- found: [quotations:2] "Words on the page."
- not found: [quotations:3] "Words nobody has."`],
  ['counted', 'Decision: no change needed\n\nThe age is shown already.\n\nEvidence: 1 of 3 found; missing: the cost in `ms`; a measurement.\n\n## Findings\n\nThe answer suggests no change.'],
  ['words', 'Find it, in plain words.'],
  ['task', JSON.stringify({ title: 'Which number first?', goal: 'Find it.', decides: 'The status line.', evidence: 'A document.' })],
])
const artifacts = { readText: async (id: string) => (texts.has(id) ? { id, kind: 'text', bytes: 0, offset: 0, text: texts.get(id)!, more: false } : undefined) }

/** A Work with the parts that are read; `at` is a minute of one hour. */
function work(id: string, at: number, { key = id, workflow = 'research', status = 'succeeded', project = 'garden', result = 'full', version = 10 }: { key?: string; workflow?: string; status?: string; project?: string; result?: string; version?: number } = {}): Work {
  const time = `2026-12-01T10:${String(at).padStart(2, '0')}:00.000Z`
  const attempts = (worker: string) => [{ id: 'a', status: 'failed', worker: 'web/9' }, { id: 'b', status: 'succeeded', worker }]
  return {
    view: {
      id, status, project, workflow: { id: workflow, version }, task: 'task', admittedAt: time, ...(status === 'succeeded' ? { result } : { reason: 'no Worker is left' }),
      steps: [{ id: 'reports-1.report', attempts: attempts('web/1') }, { id: 'reports-2.report', attempts: attempts('web/2') }, { id: 'synthesis', attempts: attempts('web/3') }],
    },
    events: [
      { type: 'admitted', key, workflow: { task: {}, steps: [{ id: 'reports-1.report', kind: 'worker', capability: 'research.investigate' }, { id: 'reports-2.report', kind: 'worker', capability: 'research.investigate' }, { id: 'synthesis', kind: 'worker', capability: 'research.synthesis' }] } },
      { type: 'terminal', at: time, status },
    ],
    publishing: false,
    title: async () => `Title of ${id}`,
  } as unknown as Work
}

const works = [
  work('w-1', 1, { key: 'schedule/daily/7/retry', result: 'plain' }),
  work('w-2', 2, { key: 'reports/garden/soil--which-lime.yml/ab' }),
  work('w-3', 3, { workflow: 'brainstorm' }),
  work('w-4', 4, { status: 'failed', project: 'other' }),
  work('w-5', 5),
]
const list = async (params: object) => operations['research.list'].result.parse(await listResearch(works, artifacts, operations['research.list'].params.parse(params)))
const ids = async (params: object) => { const { results, next } = await list(params); return [results.map(({ work }) => work), next] }

test('research.show gives each field of a result, and each passage with its source and what the citation check said of it', async () => {
  const shown = operations['research.show'].result.parse(await showResearch(works, artifacts, 'w-2'))
  const latency = { source: 'https://example.org/wiki/A_(b)', state: 'found' }
  assert.deepEqual(shown, {
    work: 'w-2', status: 'succeeded', project: 'garden', topic: 'soil', title: 'Title of w-2', admittedAt: works[1]!.view.admittedAt, endedAt: works[1]!.view.admittedAt,
    answeredBy: ['web/1', 'web/2'],
    question: { goal: 'Find it.', decides: 'The status line.', evidence: 'A document.' },
    conclusion: 'Use the oldest waiting age first.\nIt beats depth.', evidence: 'partly found', missing: 'no measurements.',
    findings: ['Show the age, then the count.', 'Keep the limit.'],
    citations: [
      { quote: 'Monitor the queue latency.\nNot the backlog.', ...latency },
      { quote: 'Second passage.', ...latency },
      { quote: 'No address of its own.', state: 'unchecked' },
      { quote: 'Words nobody has.', source: 'https://example.org/other', state: 'not found' },
      { quote: 'On a closed page.', source: 'https://closed.example/x', state: 'not opened', reason: 'HTTP 403' },
      { quote: 'Monitor the queue latency.', ...latency },
    ],
    task: 'task', result: 'full',
  })
  const failed = await showResearch(works, artifacts, 'w-4')
  assert.deepEqual([failed.reason, failed.conclusion, failed.findings, failed.citations], ['no Worker is left', undefined, [], []])
  assert.equal((await showResearch([work('w-6', 6, { result: 'short' })], artifacts, 'w-6')).conclusion, 'Yes.', 'without a line of evidence the first section ends it')
  const shapes = work('w-7', 7, { result: 'shapes' })
  shapes.view.task = 'words'
  delete (shapes.events[0] as { workflow: { task?: object } }).workflow.task
  const { question, conclusion, evidence, missing, findings, citations } = await showResearch([shapes], artifacts, 'w-7')
  assert.deepEqual([question, conclusion, evidence, missing], [{}, 'Take it.', 'partly found', '`cost` is missing.'], 'an old Task is plain text')
  assert.deepEqual(findings, ['Do the first.', 'Do the second It is cheap.'], 'no introduction, no notice of the Host, nothing of the next section')
  assert.deepEqual(citations.map(({ quote, state }) => [quote, state]), [['Words on the page.', 'found'], ['Words nobody has.', 'not found']])
  const section = (text: string) => readResult(`Yes.\n\n## Findings\n\n${text}`, 10).findings
  assert.deepEqual(section('Do A, as the page says:\n\n> Words.\n\nSource: https://example.org/\n\nLeft out: a passage, as no citation check lists it as found ([r:9]).\n\nDo B.'), ['Do A, as the page says:', 'Do B.'], 'a claim that leads into its quotation is no introduction')
  assert.deepEqual(section('- Do A.\n\nLeft out: a quotation no citation check found.\n\n- Do B.'), ['Do A.', 'Do B.'])
  assert.deepEqual(section('Do A.\n\nDo B.\n\n### Large\n\n1. Do C.\n2. Do D.\n\n### Do E\n\nIt is cheap.'), ['Do A.', 'Do B.', 'Do C.', 'Do D.', 'Do E It is cheap.'], 'a heading over a list is no finding')
  for (const line of ['Evidence: _not found_', 'Evidence: **not found**', '`Evidence:` `not found`', '**Evidence**: Not found —', '**Evidence:** **not found**.']) {
    const read = readResult(`Use A.\n\n${line}`, 10)
    assert.deepEqual([read.conclusion, read.evidence, read.missing], ['Use A.', 'not found', undefined], line)
  }
  await assert.rejects(showResearch(works, artifacts, 'w-3'), /refused|not research/)
  await assert.rejects(showResearch(works, artifacts, 'w-9'), /holds no Work w-9/)
})

test('a result of the Workflow from version 11 on gives its outcome and the points that were found, and one before gives its label', async () => {
  const counted = work('w-1', 1, { result: 'counted', version: 11 })
  const points = { found: 1, asked: 3, missing: ['the cost in `ms`', 'a measurement'] }
  const shown = operations['research.show'].result.parse(await showResearch([counted], artifacts, 'w-1'))
  assert.deepEqual([shown.outcome, shown.points, shown.conclusion, shown.evidence, shown.missing], ['no change needed', points, 'The age is shown already.', undefined, undefined])
  const [listed] = operations['research.list'].result.parse(await listResearch([counted], artifacts, operations['research.list'].params.parse({}))).results
  assert.deepEqual([listed!.outcome, listed!.points, listed!.conclusion], ['no change needed', points, 'The age is shown already.'])
  texts.set('long', `Decision: cannot tell\n\nEvidence: 0 of 1 found; missing: ${'x'.repeat(500)}`)
  const [long] = (await listResearch([work('w-2', 2, { result: 'long', version: 11 })], artifacts, operations['research.list'].params.parse({}))).results
  assert.equal(long!.points!.missing[0], `${'x'.repeat(399)}…`)

  const read = (first: string, evidence: string, version = 11) => {
    const { outcome, points, evidence: label, missing, conclusion } = readResult(`# Title\n\n${first}\n\nUse A.\n\n${evidence}`, version)
    return { outcome, points, label, missing, conclusion }
  }
  const whole = { found: 2, asked: 2, missing: [] }
  const old = { label: undefined, missing: undefined }
  for (const [first, evidence, outcome, points] of [
    ['Decision: change needed', 'Evidence: 2 of 2 found', 'change needed', whole],
    ['**Decision:** `Cannot tell`.', '**Evidence:** 2 of 2 found; missing: none.', 'cannot tell', whole],
    ['**Decision: no change needed**', '**Evidence: 0 of 1 points found — missing: the cost.**', 'no change needed', { found: 0, asked: 1, missing: ['the cost'] }],
  ] as const) assert.deepEqual(read(first, evidence), { outcome, points, ...old, conclusion: 'Use A.' }, first)

  for (const line of ['Evidence: partly found, no cost', 'Evidence: found 2 of 3', 'Evidence: 3 of 2 found', 'Evidence: 0 of 0 found', 'Evidence: 1 of 3 found; missing: the cost', 'Evidence: 1 of 2 found', 'Evidence: 1 of 2 found, mostly', 'Evidence:']) {
    assert.deepEqual(read('Decision: cannot tell', line), { outcome: 'cannot tell', points: undefined, ...old, conclusion: `Use A.\n\n${line}`.trim() }, line)
  }
  for (const line of ['Decision: maybe', 'Decision: no change needed unless it is slow', 'No change needed']) {
    assert.deepEqual(read(line, 'Evidence: 2 of 2 found'), { outcome: undefined, points: whole, ...old, conclusion: `${line}\n\nUse A.` }, line)
  }
  assert.equal(readResult('Use A.\n\nDecision: change needed', 11).outcome, undefined, 'only the first line says it')
  for (const label of ['found', 'partly found', 'not found']) {
    assert.deepEqual(read('Decision: change needed', `Evidence: ${label}; 1 of 2 found`, 10), { outcome: undefined, points: undefined, label, missing: '1 of 2 found', conclusion: 'Decision: change needed\n\nUse A.' }, label)
  }
  const started = performance.now()
  for (const mark of ['*', ' ', ';', 'a;', '** ']) for (const start of ['Decision:', 'Evidence:', 'Evidence: 1 of 2 found', 'Evidence: 1 of 2 found; missing:']) readResult(`${start}${mark.repeat(200_000)}x`, 11)
  assert.ok(performance.now() - started < 5_000, 'a very long line is read in linear time')
})

test('research.list gives the research Works alone, newest first, by every filter and in pages', async () => {
  assert.deepEqual(await ids({}), [['w-5', 'w-4', 'w-2', 'w-1'], undefined])
  assert.deepEqual(await ids({ project: 'other' }), [['w-4'], undefined])
  assert.deepEqual(await ids({ topic: 'daily' }), [['w-1'], undefined])
  assert.deepEqual(await ids({ status: 'succeeded' }), [['w-5', 'w-2', 'w-1'], undefined])
  assert.deepEqual(await ids({ since: '2026-12-01T10:02:00Z', until: '2026-12-01T10:05:00Z' }), [['w-4', 'w-2'], undefined])
  assert.deepEqual(await ids({ text: 'WORDS nobody' }), [['w-5', 'w-2'], undefined], 'the final text is searched')
  assert.deepEqual(await ids({ text: 'title of w-4' }), [['w-4'], undefined], 'and the title')
  assert.deepEqual(await ids({ status: 'succeeded', limit: 2 }), [['w-5', 'w-2'], 'w-2'])
  assert.deepEqual(await ids({ status: 'succeeded', limit: 2, after: 'w-2' }), [['w-1'], undefined])
  await assert.rejects(ids({ status: 'succeeded', after: 'w-4' }), /no result that fits these filters has the ID w-4/)
  const [plain] = (await list({ topic: 'daily' })).results
  assert.equal([...plain!.conclusion!].length, 400)
  assert.ok(plain!.conclusion!.endsWith('…'))
  const [full] = (await list({ topic: 'soil' })).results
  assert.deepEqual([full!.findings, full!.citations, full!.evidence, plain!.findings], [2, { found: 3, total: 6 }, 'partly found', 1])
  // As many as the page holds are read at once: that another follows is still seen.
  const many = Array.from({ length: 33 }, (_, i) => work(`m-${i}`, i))
  assert.equal((await listResearch(many, artifacts, operations['research.list'].params.parse({ limit: 32 }))).next, 'm-1')
})
