/** The fields `research.list` and `research.show` read off the records and the final texts, over Works made here, and what the store keeps of them. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { operations } from '@system/api'
import type { Facts } from '@system/work'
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
  ['words', 'Find it, in plain words.'],
  ['task', JSON.stringify({ title: 'Which number first?', goal: 'Find it.', decides: 'The status line.', evidence: 'A document.' })],
])
const artifacts = { readText: async (id: string) => (texts.has(id) ? { id, kind: 'text', bytes: 0, offset: 0, text: texts.get(id)!, more: false } : undefined) }

/** A Work with the parts that are read; `at` is a minute of one hour. */
function work(id: string, at: number, { key = id, workflow = 'research', status = 'succeeded', project = 'garden', result = 'full' }: { key?: string; workflow?: string; status?: string; project?: string; result?: string } = {}): Work {
  const time = `2026-12-01T10:${String(at).padStart(2, '0')}:00.000Z`
  const attempts = (worker: string) => [{ id: 'a', status: 'failed', worker: 'web/9' }, { id: 'b', status: 'succeeded', worker }]
  return {
    view: {
      id, status, project, workflow: { id: workflow, version: 10 }, task: 'task', admittedAt: time, ...(status === 'succeeded' ? { result } : { reason: 'no Worker is left' }),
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
  work('w-3', 3, { workflow: 'brainstorm', key: 'findings-judge-1' }),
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
const list = async (params: object) => operations['research.list'].result.parse(await listResearch(works, artifacts, store, operations['research.list'].params.parse(params), NOW))
const ids = async (params: object) => { const { results, next } = await list(params); return [results.map(({ work }) => work), next] }

test('research.show gives each field of a result, and each passage with its source and what the citation check said of it', async () => {
  const shown = operations['research.show'].result.parse(await showResearch(works, artifacts, store, 'w-2', NOW))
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
  const failed = await showResearch(works, artifacts, store, 'w-4')
  assert.deepEqual([failed.reason, failed.conclusion, failed.findings, failed.citations], ['no Worker is left', undefined, [], []])
  assert.equal((await showResearch([work('w-6', 6, { result: 'short' })], artifacts, store, 'w-6')).conclusion, 'Yes.', 'without a line of evidence the first section ends it')
  const shapes = work('w-7', 7, { result: 'shapes' })
  shapes.view.task = 'words'
  delete (shapes.events[0] as { workflow: { task?: object } }).workflow.task
  const { question, conclusion, evidence, missing, findings, citations } = await showResearch([shapes], artifacts, keeping(), 'w-7')
  assert.deepEqual([question, conclusion, evidence, missing], [{}, 'Take it.', 'partly found', '`cost` is missing.'], 'an old Task is plain text')
  assert.deepEqual(findings, ['Do the first.', 'Do the second It is cheap.'], 'no introduction, no notice of the Host, nothing of the next section')
  assert.deepEqual(citations.map(({ quote, state }) => [quote, state]), [['Words on the page.', 'found'], ['Words nobody has.', 'not found']])
  const section = (text: string) => readResult(`Yes.\n\n## Findings\n\n${text}`).findings
  assert.deepEqual(section('Do A, as the page says:\n\n> Words.\n\nSource: https://example.org/\n\nLeft out: a passage, as no citation check lists it as found ([r:9]).\n\nDo B.'), ['Do A, as the page says:', 'Do B.'], 'a claim that leads into its quotation is no introduction')
  assert.deepEqual(section('- Do A.\n\nLeft out: a quotation no citation check found.\n\n- Do B.'), ['Do A.', 'Do B.'])
  assert.deepEqual(section('Do A.\n\nDo B.\n\n### Large\n\n1. Do C.\n2. Do D.\n\n### Do E\n\nIt is cheap.'), ['Do A.', 'Do B.', 'Do C.', 'Do D.', 'Do E It is cheap.'], 'a heading over a list is no finding')
  assert.deepEqual(section('Do A.\n\nRaise it, as the page\nsays:\n\n> Words.\n\nTwo smaller\nones:\n- Do B:\n  now.\n- Do C.'), ['Do A.', 'Raise it, as the page says:', 'Do B: now.', 'Do C.'], 'only what leads into the list goes')
  assert.deepEqual(section('It suggests:\n\nDo A.\n\nSay it, as the page has it:\n\nLeft out: a passage, as no citation check lists it as found ([r:9]).'), ['It suggests:', 'Do A.', 'Say it, as the page has it:'], 'a colon before a paragraph introduces nothing that is listed')
  assert.deepEqual(section('Run this:\n\n```\nsystem status\n```\n\n---\n\n### Do A\n\n### Do B\n\nIt is cheap.\n\n### Do C'), ['Run this:', '``` system status ```', 'Do A', 'Do B It is cheap.', 'Do C'], 'a heading with nothing below it says it all')
  assert.deepEqual(section('Raise it, as the title says:'), ['Raise it, as the title says:'])
  assert.deepEqual(section('It suggests:\n\n- Left out: a statement, as it rests on a quotation no citation check found.\n\n### Large\n\n#### Do B\n\nIt is short.\n\n- It is safe.'), ['Do B It is short.', 'It is safe.'], 'a heading without words of its own is no finding')
  for (const line of ['Evidence: _not found_', 'Evidence: **not found**', '`Evidence:` `not found`', '**Evidence**: Not found —', '**Evidence:** **not found**.']) {
    const read = readResult(`Use A.\n\n${line}`)
    assert.deepEqual([read.conclusion, read.evidence, read.missing], ['Use A.', 'not found', undefined], line)
  }
  await assert.rejects(showResearch(works, artifacts, store, 'w-3'), /refused|not research/)
  await assert.rejects(showResearch(works, artifacts, store, 'w-9'), /holds no Work w-9/)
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
  assert.deepEqual(await ids({ status: 'succeeded', after: 'w-4' }), [['w-2', 'w-1'], undefined], 'the pages go on after a result that no longer fits')
  assert.deepEqual(await ids({ project: 'garden', after: 'w-1' }), [[], undefined])
  await assert.rejects(ids({ after: 'w-9' }), /holds no Work w-9/)
  const [plain] = (await list({ topic: 'daily' })).results
  assert.equal([...plain!.conclusion!].length, 400)
  assert.ok(plain!.conclusion!.endsWith('…'))
  const [full] = (await list({ topic: 'soil' })).results
  assert.deepEqual([full!.findings, full!.citations, full!.evidence, plain!.findings], [2, { found: 3, total: 6 }, 'partly found', 1])
  const ideas = work('w-6', 6, { workflow: 'brainstorm', key: 'schedule/ideas/1' })
  for (const step of (ideas.events[0] as unknown as { workflow: { steps: { capability: string }[] } }).workflow.steps) step.capability = step.capability.replace('research.investigate', 'brainstorm.idea')
  assert.deepEqual((await listResearch([...works, ideas], artifacts, keeping(), operations['research.list'].params.parse({ topic: 'ideas' }))).results.map(({ work, answeredBy }) => [work, answeredBy]), [['w-6', ['web/1', 'web/2']]], 'a brainstorm that a Schedule asked for is a result too')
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
  const counting = { readText: (id: string) => { read++; return artifacts.readText(id) } }
  const by = async (handled?: string) => (await listResearch(all, counting, own, operations['research.list'].params.parse({ handled }), NOW)).results
  assert.deepEqual((await by('yes')).map(({ work, handled }) => [work, handled]), [['w-5', mark]])
  assert.deepEqual((await by('no')).map(({ work }) => work), ['w-2', 'w-1'], 'a failed or running Work has nothing to handle')
  assert.deepEqual((await by('overdue')).map(({ work, overdue }) => [work, overdue]), [['w-1', true]], 'exactly two days are not yet too long')
  await by()
  read = 0
  await by()
  assert.deepEqual([...own.kept.keys()].sort(), ['w-1', 'w-2', 'w-4', 'w-5', 'w-8'], 'a running Work is not kept')
  assert.equal(read, 1, 'only the Task of the running Work is read again')
})
