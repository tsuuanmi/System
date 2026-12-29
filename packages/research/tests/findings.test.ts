/** Findings and insights, on tables in memory. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { operations } from '@system/api'
import { listFindings, listInsights, planned, store as storeEntries } from '../src/findings.ts'

const W = 'w-0123456789abcdef'
const finding = {
  finding: 'The queue shows no age.',
  state: 'waiting',
  reason: 'No failure yet.',
  passage: 'src/a.ts:1',
  change: 'Show it.',
  done: 'It is shown.',
  admits: 'A late Work.',
  seen: [W],
  changed: '2026-12-01',
}
const insight = {
  claim: 'Age beats depth.',
  kind: 'act',
  step: 'Show the age.',
  where: 'code',
  changes: 'The status line.',
  done: 'It is shown.',
  size: 'half a day',
  sure: 'high',
  by: W,
  since: '2026-12-01',
}

function store() {
  const table = <T>() => {
    const map = new Map<string, T>()
    return { get: (id: string) => map.get(id), entries: () => map.entries(), put: async (id: string, value: T) => void map.set(id, value) }
  }
  const findings: Parameters<typeof listFindings>[0] = table()
  const insights: Parameters<typeof listInsights>[0] = table()
  return {
    async write(entries: object, project = 'garden') {
      const { write, changed } = planned(findings, insights, operations['research.record'].params.parse({ project, entries }), () => false)
      await storeEntries(findings, insights, write)
      return changed
    },
    findings: (params: object = {}) =>
      operations['research.findings'].result.parse(listFindings(findings, operations['research.findings'].params.parse({ project: 'garden', ...params }))),
    insights: (state?: string) =>
      operations['research.insights'].result.parse(listInsights(insights, operations['research.insights'].params.parse({ project: 'garden', state }))).insights,
  }
}

test('a new entry gets the next number of its Topic and Project, a known one changes only the fields given, and null takes one away', async () => {
  const { write, findings, insights } = store()
  assert.deepEqual(
    await write({
      findings: [
        { ...finding, id: 'soil/F9' },
        { ...finding, topic: 'soil' },
        { ...finding, topic: 'water' },
      ],
      insights: [
        { ...insight, id: null, gaps: ['soil/F10'] },
        { ...insight, gaps: ['water/F1'], check: W },
      ],
    }),
    { findings: ['soil/F9', 'soil/F10', 'water/F1'], insights: ['I1', 'I2'] },
  )
  assert.deepEqual(await write({ findings: [{ ...finding, topic: 'soil' }] }, 'other'), { findings: ['soil/F1'], insights: [] })
  await write({
    findings: [{ id: 'soil/F9', state: 'closed', reason: 'Settled.' }],
    insights: [{ id: 'I2', check: null, found: 'It holds.', state: 'closed' }],
  })
  assert.deepEqual(
    findings().findings.map(({ id }) => id),
    ['soil/F9', 'soil/F10', 'water/F1'],
    'by number, not by letters, and none of another Project',
  )
  assert.deepEqual(findings().findings[0], { ...finding, id: 'soil/F9', state: 'closed', reason: 'Settled.' })
  assert.deepEqual(insights('all')[1], { ...insight, id: 'I2', gaps: ['water/F1'], found: 'It holds.', state: 'closed' })
  await write({
    findings: [
      { id: 'water/F1', state: 'doing' },
      { id: 'water/F1', work: W },
    ],
    insights: [
      { id: 'I1', found: 'Shown.' },
      { id: 'I1', state: 'done' },
      { ...insight, gaps: ['water/F1'] },
    ],
  })
  assert.deepEqual(
    [findings({ topic: 'water' }).findings[0]!.state, insights('done')[0]!.found],
    ['doing', 'Shown.'],
    'the second change of one entry is made on the first',
  )
  assert.deepEqual([insights().map(({ id }) => id), insights('closed').map(({ id }) => id), insights('doing')], [['I3'], ['I2'], []])
  await write({
    insights: [
      { ...insight, gaps: ['water/F1'], rank: 2 },
      { ...insight, gaps: ['water/F1'], rank: 1 },
    ],
  })
  assert.deepEqual(
    insights().map(({ id }) => id),
    ['I5', 'I4', 'I3'],
    'by rank, then by number',
  )
})

test('nothing is written when one entry is refused, and the refusal names it and what is wrong', async () => {
  const { write, findings } = store()
  const good = { ...finding, id: 'soil/F1' }
  await assert.rejects(write({ findings: [good, { id: 'soil/F2', state: 'waiting' }] }), /finding soil\/F2 is new and not whole: finding: /)
  await assert.rejects(write({ findings: [good, { ...finding, topic: 'soil', colour: 'red' }] }), /finding soil\/F2 .*colour/)
  await assert.rejects(write({ findings: [good, finding] }), /without an id names its topic/)
  await assert.rejects(write({ findings: [{ ...good, topic: 'soil' }] }), /leave topic out/)
  await assert.rejects(
    write({ findings: [good], insights: [{ ...insight, gaps: ['soil/F1', 'soil/F7'] }] }),
    /insight I1 rests on findings that are not here: soil\/F7$/,
  )
  await assert.rejects(
    write({
      findings: [
        { ...finding, topic: 'soil' },
        { id: 'soil/F1', state: 'closed' },
      ],
    }),
    /soil\/F1 is the number that an entry without an id gets/,
  )
  await assert.rejects(
    write({
      findings: [good],
      insights: [
        { ...insight, gaps: ['soil/F1'] },
        { id: 'I1', state: 'done' },
      ],
    }),
    /I1 is the number/,
  )
  assert.deepEqual(findings().findings, [])
  await write({ findings: [good] })
  await assert.rejects(write({ findings: [{ id: 'soil/F1', state: 'gone' }] }), /not valid with this change: state/)
  await assert.rejects(write({ findings: [{ id: 'soil/F1', reason: null }] }), /not valid with this change: reason/)
})

test('a seen that leaves out a result of the kept finding is refused, and one that holds them all is kept, also when it is sent again', async () => {
  const { write, findings } = store()
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((end) => `w-000000000000000${end}`)
  const send = (...sent: (string | undefined)[][]) => write({ findings: sent.map((seen) => ({ ...finding, id: 'soil/F1', seen })) })
  const seen = () => findings().findings.map((one) => one.seen)
  // Also within one call, whose entries are made one on the other.
  await assert.rejects(send([a], [b]), { code: 'refused', message: /^the seen of finding soil\/F1 leaves out w-000000000000000a, / })
  assert.deepEqual(seen(), [])
  await send([a])
  // The second sending is that of a caller who lost the answer.
  for (const _ of ['first', 'again']) await send([a, b], [c, b, a])
  assert.deepEqual(seen(), [[c, b, a]])
  await assert.rejects(send([a, d]), {
    code: 'refused',
    message:
      /^the seen of finding soil\/F1 leaves out w-000000000000000c, w-000000000000000b, .*read it again with research\.findings: .*same matter, send the whole seen with yours added; .*another matter, .*an ID that is not used/,
  })
  await assert.rejects(write({ findings: [{ id: 'soil/F1', seen: [], state: 'closed' }] }), /leaves out/)
  assert.deepEqual(findings().findings, [{ ...finding, id: 'soil/F1', seen: [c, b, a] }])
  await write({ findings: [{ id: 'soil/F1', state: 'closed' }] })
  assert.deepEqual(findings().findings, [{ ...finding, id: 'soil/F1', seen: [c, b, a], state: 'closed' }])
})

test('findings are listed by Topic, state and words, in pages that go on after a finding whose state has changed', async () => {
  const { write, findings } = store()
  await write({ findings: [...Array.from({ length: 4 }, () => ({ ...finding, topic: 'soil' })), { ...finding, topic: 'air', passage: 'Docs/Wind.md' }] })
  const ids = (params: object) => {
    const { findings: found, next } = findings(params)
    return [found.map(({ id }) => id), next]
  }
  assert.deepEqual(ids({ limit: 2 }), [['air/F1', 'soil/F1'], 'soil/F1'])
  assert.deepEqual(ids({ text: 'docs/wind' }), [['air/F1'], undefined])
  assert.deepEqual(ids({ topic: 'soil', state: 'waiting', limit: 2 }), [['soil/F1', 'soil/F2'], 'soil/F2'])
  await write({ findings: [{ id: 'soil/F2', state: 'closed' }] })
  assert.deepEqual(ids({ topic: 'soil', state: 'waiting', limit: 2, after: 'soil/F2' }), [['soil/F3', 'soil/F4'], undefined])
})
