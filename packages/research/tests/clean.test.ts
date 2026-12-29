/** Over records made here: what cleaning chooses and when the row removes it, when a result is listed as overdue, how marks and findings are written, how kept fields of a result are read again, and which Projects are known. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { ArtifactRecord } from '@system/artifacts'
import type { Facts } from '@system/work'
import { choose } from '../src/clean.ts'
import { apply, type ResearchService } from '../src/index.ts'

type Work = Facts['works'][number]
const ENDED = '2026-12-01T00:00:00.000Z'
const limits = { websiteLogs: 7, logs: 30, reports: 40 }
const after = (days: number) => Date.parse(ENDED) + days * 86_400_000

function work(
  id: string,
  { workflow = 'research', ended = true, publishing = false }: { workflow?: string; ended?: boolean; publishing?: boolean } = {},
): Work {
  const synthesis = [{ id: 'synthesis', status: 'succeeded', worker: 'chatgpt-website/1' }]
  const steps = [
    { id: 'report', kind: 'worker', capability: workflow === 'brainstorm' ? 'brainstorm.idea' : 'research.investigate' },
    { id: 'last', kind: 'worker', capability: 'research.synthesis' },
  ]
  const attempts = [
    { id: 'good', status: 'succeeded', worker: 'gemini-website/1' },
    { id: 'bad', status: 'failed', worker: 'gemini-website/1' },
    { id: 'cli', status: 'succeeded', worker: 'codex/1' },
  ]
  return {
    title: async () => id,
    view: {
      id,
      status: ended ? 'succeeded' : 'running',
      workflow: { id: workflow },
      result: 'final',
      steps: [
        { id: 'report', attempts },
        { id: 'last', attempts: synthesis },
      ],
    },
    events: [{ type: 'admitted', key: id, workflow: { steps } }, ...(ended ? [{ type: 'terminal', at: ENDED }] : [])],
    publishing,
  } as unknown as Work
}
const artifact = (id: string, kind: string, ...made: [work: string, attempt?: string][]): ArtifactRecord => ({
  id,
  kind,
  content: id,
  bytes: 1,
  createdAt: ENDED,
  occurrences: made.map(([work, attempt]) => ({ work, ...(attempt ? { attempt } : {}), at: ENDED })),
})

const works = [
  work('w-1'),
  work('w-2'),
  work('code', { workflow: 'development' }),
  work('ideas', { workflow: 'brainstorm' }),
  work('runs', { ended: false }),
  work('posts', { publishing: true }),
]
const chosen = (records: ArtifactRecord[], days: number) =>
  choose(works, records, (id) => (id === 'w-2' ? undefined : ENDED), limits, after(days)).map(({ artifact }) => artifact.id)

test('raw text goes once the days of its rule have passed, and nothing else ever goes', () => {
  const records = [
    artifact('web-log', 'worker-log', ['w-1', 'good']),
    artifact('web-prompt', 'worker-prompt', ['w-1', 'good']),
    artifact('failed-log', 'worker-log', ['w-1', 'bad']),
    artifact('code-log', 'worker-log', ['code', 'cli']),
    artifact('report', 'worker-output', ['w-1', 'good']),
    // Kept for good.
    artifact('final', 'worker-output', ['w-1', 'good']),
    artifact('not-handled', 'worker-output', ['w-2', 'good']),
    artifact('synthesis', 'worker-output', ['w-1', 'synthesis']),
    artifact('idea', 'worker-output', ['ideas', 'good']),
    artifact('cli-report', 'worker-output', ['w-1', 'cli']),
    artifact('code-prompt', 'worker-prompt', ['code', 'cli']),
    artifact('failed-prompt', 'worker-prompt', ['w-1', 'bad']),
    artifact('task', 'task', ['w-1']),
    artifact('check', 'check-stdout', ['code', 'cli']),
    artifact('evidence', 'review-evidence', ['code']),
    artifact('running', 'worker-log', ['runs', 'good']),
    artifact('publishing', 'worker-log', ['posts', 'good']),
    artifact('stranger', 'worker-log', ['gone', 'good']),
    artifact('no-attempt', 'worker-log', ['w-1', 'other']),
    // Made by an Attempt of a later step than the first.
    artifact('synthesis-log', 'worker-log', ['w-1', 'synthesis']),
  ]
  assert.deepEqual(chosen(records, 6.99), [])
  assert.deepEqual(chosen(records, 7), ['web-log', 'web-prompt', 'synthesis-log'])
  assert.deepEqual(chosen(records, 30), ['web-log', 'web-prompt', 'failed-log', 'code-log', 'synthesis-log'])
  assert.deepEqual(chosen(records, 9999), ['web-log', 'web-prompt', 'failed-log', 'code-log', 'report', 'synthesis-log'])
})

test('the days of a website report count from its mark, not from the end of the Work', () => {
  const marked = (days: number) =>
    choose(works, [artifact('report', 'worker-output', ['w-1', 'good'])], () => new Date(after(50)).toISOString(), limits, after(days)).length
  assert.deepEqual([marked(89.99), marked(90)], [0, 1])
})

test('an Artifact of several Works goes only when each of them lets it go', () => {
  const both = artifact('both', 'worker-log', ['w-1', 'good'], ['code', 'cli'])
  assert.deepEqual([chosen([both], 8), chosen([both], 30)], [[], ['both']])
  assert.equal(choose(works, [both], () => ENDED, limits, after(30))[0]!.rule, 'log of any other Attempt', 'by the rule that kept it longest')
  assert.deepEqual(chosen([artifact('used', 'worker-log', ['w-1', 'good'], ['runs', 'good'])], 9999), [])
})

/** The row on tables in memory and a Host home of its own, with the workspace `garden` and a stand-in `gh` that gives pull request 1 as open, 2 as merged and 5 as closed, and names no other: as the real one, it then exits 1. */
async function row(t: test.TestContext, all: Work[], records: ArtifactRecord[], config: object, before?: object, during = async () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-research-'))
  writeFileSync(
    join(dir, 'gh'),
    `#!/bin/sh\necho '{"data":{"repository":{"p1":{"state":"OPEN","mergedAt":null,"mergeCommit":null},"p2":{"state":"MERGED","mergedAt":"${ENDED}","mergeCommit":null},"p3":null,"p5":{"state":"CLOSED","mergedAt":null,"mergeCommit":null}}}}'\nexit 1\n`,
    { mode: 0o755 },
  )
  const { PATH: path, SYSTEM_HOME: home } = process.env
  Object.assign(process.env, { PATH: `${dir}:${path}`, SYSTEM_HOME: dir })
  t.after(() => {
    process.env.PATH = path
    if (home === undefined) delete process.env.SYSTEM_HOME
    else process.env.SYSTEM_HOME = home
    rmSync(dir, { recursive: true })
  })
  const table = () => {
    const map = new Map<string, unknown>()
    return {
      get: (id: string) => map.get(id),
      entries: () => map.entries(),
      put: async (id: string, value: unknown) => void map.set(id, value),
      delete: async (id: string) => map.delete(id),
    }
  }
  const tables = { results: table(), handled: table(), findings: table(), insights: table(), pending: table() }
  if (before) Object.assign(tables, before)
  const removed: [string[], string][] = []
  let research!: ResearchService
  await apply(
    {
      storageDomain: {
        open: async () => ({ table: (name: 'results' | 'handled' | 'findings' | 'insights' | 'pending') => tables[name], close: async () => {} }),
      },
      artifacts: {
        list: () => records.filter(({ id }) => !removed.some(([ids]) => ids.includes(id))),
        readText: async () => ({ text: 'Yes.' }),
        remove: async (chosen: { artifact: ArtifactRecord; rule: string }[]) => {
          await during()
          const failed = new Map(chosen.flatMap(({ artifact: { id } }) => (id.startsWith('stuck') ? [[id, new Error('no permission')] as const] : [])))
          const gone = chosen.filter(({ artifact }) => !failed.has(artifact.id))
          removed.push([gone.map(({ artifact }) => artifact.id), [...new Set(gone.map(({ rule }) => rule))].join('; ')])
          return { removed: gone.map(({ artifact }) => artifact.id), failed }
        },
      },
      work: { facts: () => ({ works: all, projects: [{ name: 'garden', path: dir }] }) },
      fiber: { uid: 1 },
      effect: () => {},
      provide: (_: string, service: ResearchService) => {
        research = service
      },
    } as unknown as Context,
    config,
  )
  return { research, removed, tables, home: dir }
}

test('nothing is removed unless it is asked for and the settings allow it, and a Work whose pull request is open or unknown waits', async (t) => {
  const published = (id: string, number: number) => {
    const one = work(id, { workflow: 'development' })
    one.view.publication = { attempts: [], number, repository: 'owner/name' }
    return one
  }
  const nowhere = published('nowhere', 4)
  delete nowhere.view.publication!.repository
  const first = work('w-1')
  first.events = first.events.map((event) => (event.type === 'terminal' ? { ...event, at: '2026-11-30T00:00:00.000Z' } : event))
  const repair = work('repair', { workflow: 'development' })
  repair.view.publication = { attempts: [], destination: 'origin', owner: 'open' } as unknown as Work['view']['publication']
  const all = [published('open', 1), published('merged', 2), published('unlisted', 3), nowhere, first, repair, published('closed', 5)]
  const records = [
    ...all.map(({ view }) => artifact(`${view.id}-log`, 'worker-log', [view.id, 'cli'])),
    artifact('web', 'worker-log', ['w-1', 'good']),
    // One text of two Works, of which one has an open pull request: it stays.
    artifact('shared', 'worker-log', ['open', 'cli'], ['merged', 'cli']),
  ]
  const off = await row(t, all, records, { keepDays: { logs: 0.5 } })
  const said = await off.research.clean({ delete: false, limit: 1 })
  assert.deepEqual([said.allowed, said.removed, said.waiting, said.left], [false, false, 4, undefined])
  assert.deepEqual(
    said.rules.map(({ days, artifacts, works, oldest }) => [days, artifacts, works, oldest]),
    [
      [0.5, 3, 3, 'w-1'],
      [7, 1, 1, 'w-1'],
    ],
  )
  await assert.rejects(off.research.clean({ delete: true, limit: 1 }), /may not remove anything/)
  const on = await row(t, all, records, { delete: true, keepDays: { logs: 0.5 } })
  await on.research.clean({ delete: false, limit: 5 })
  assert.deepEqual([off.removed, on.removed], [[], []])
  const done = await on.research.clean({ delete: true, limit: 2 })
  assert.deepEqual([done.removed, done.left], [true, 2])
  assert.deepEqual(on.removed, [[['merged-log', 'w-1-log'], 'log of any other Attempt, kept 0.5 days']])
  const again = await row(t, all, records, { delete: true, keepDays: { logs: 0.5 } })
  const late = again.research.clean({ delete: true, limit: 5 })
  // While the git host is asked.
  all[1]!.publishing = true
  await late
  assert.deepEqual(
    again.removed.flatMap(([ids]) => ids),
    ['w-1-log', 'closed-log', 'web'],
    'what is no longer free stays',
  )
})

test('a result without a mark is overdue only after more than the days the row gives it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: after(2) })
  const { research } = await row(t, [work('w-1')], [], { overdueDays: 2 })
  const overdue = async () => (await research.list({ handled: 'overdue', limit: 20 })).results.map((one) => one.work)
  assert.deepEqual(await overdue(), [])
  t.mock.timers.tick(1)
  assert.deepEqual(await overdue(), ['w-1'])
})

test('a long removal goes in parts, so that others are answered meanwhile, and ends in time to answer', async (t) => {
  const records = Array.from({ length: 401 }, (_, i) => artifact(`log-${i}`, 'worker-log', ['w-1', 'cli']))
  t.mock.timers.enable({ apis: ['Date'], now: after(365) })
  const { promise: said, resolve: goOn } = Promise.withResolvers<void>()
  const { research, removed } = await row(t, works, records, { delete: true }, undefined, async () => {
    t.mock.timers.tick(10_000)
    await said
  })
  const cleaning = research.clean({ delete: true, limit: 1000 })
  assert.equal((await research.clean({ delete: false, limit: 1000 })).rules[0]!.artifacts, 401)
  let marked = false
  const marking = research.change({ works: ['w-1'], handled: 'dropped' }).then(() => {
    marked = true
  })
  await new Promise(setImmediate)
  assert.equal(marked, false, 'no mark changes while it decides a removal')
  goOn()
  await marking
  const { rules, left } = await cleaning
  assert.deepEqual([removed.map(([ids]) => ids.length), rules[0]!.artifacts, left], [[200, 200], 400, 1])
})

test('a text that cannot be removed holds up none of another rule or part and is reported, and one that broke off is taken up also when nothing is chosen', async (t) => {
  const records = [
    ...Array.from({ length: 200 }, (_, i) => artifact(`stuck-${i}`, 'worker-log', ['w-1', 'good'])),
    artifact('log', 'worker-log', ['w-1', 'cli']),
  ]
  const { research, removed } = await row(t, works, records, { delete: true, keepDays: { logs: 0 } })
  const { rules, left, failed } = await research.clean({ delete: true, limit: 1000 })
  assert.deepEqual([rules.map(({ artifacts }) => artifacts), left, failed], [[1], undefined, { artifacts: 200, error: 'no permission' }])
  assert.deepEqual(
    removed.flatMap(([ids]) => ids),
    ['log'],
  )
  const empty = await row(t, works, [], { delete: true })
  await empty.research.clean({ delete: true, limit: 1000 })
  assert.deepEqual(empty.removed, [[[], '']])
})

test('a mark is written on every result named or on none, a later one replaces it, and no takes it away', async (t) => {
  const { research, tables } = await row(t, works, [], {})
  await assert.rejects(research.change({ works: ['w-1', 'ideas'], handled: 'dropped' }), /not research/)
  await assert.rejects(research.change({ works: ['w-1', 'lost'], handled: 'dropped' }), /holds no Work lost/)
  await assert.rejects(research.change({ works: ['w-1', 'runs'], handled: 'dropped' }), /still running/)
  assert.equal(tables.handled.get('w-1'), undefined)
  await research.change({ works: ['w-1', 'w-2'], handled: 'dropped' })
  await research.change({ works: ['w-1'], handled: 'repository', note: 'pull request 7' })
  await research.change({ works: ['w-2'], handled: 'no' })
  const { at: _at, ...mark } = tables.handled.get('w-1') as { at: string }
  assert.deepEqual([mark, tables.handled.get('w-2')], [{ to: 'repository', note: 'pull request 7' }, undefined])
})

test('fields that another reader kept are read again, each form by its own reader, and the mark stays', async (t) => {
  const { research, tables } = await row(t, works, [], {})
  const mark = { at: ENDED, to: 'dropped' }
  await tables.handled.put('w-1', mark)
  for (const reader of [1, 3, 4, 6, 8, 10]) {
    await tables.results.put('w-1', { reader, fields: { conclusion: 'As once read.' } })
    const { conclusion, handled } = await research.show('w-1')
    assert.deepEqual([conclusion, handled], ['Yes.', mark])
  }
  assert.equal((tables.results.get('w-1') as { reader: number }).reader, 12)
  await tables.results.put('w-2', { reader: 12, fields: { conclusion: 'As once read.' } })
  assert.equal((await research.show('w-2')).conclusion, 'As once read.')
  // An earlier release that went on with a Work of version 11 read it in the form it knew.
  const counted = work('w-3')
  counted.view.workflow.version = 11
  const { research: later, tables: kept } = await row(t, [counted], [], {})
  for (const reader of [1, 2, 4, 5, 7, 9, 11]) {
    await kept.results.put('w-3', { reader, fields: { conclusion: 'As once read.' } })
    assert.equal((await later.show('w-3')).conclusion, 'Yes.')
  }
  assert.equal((kept.results.get('w-3') as { reader: number }).reader, 13, 'and does not take these fields for its own')
})

const finding = { topic: 'soil', finding: 'No age.', state: 'new', reason: '', passage: '', change: '', done: '', admits: '', seen: [], changed: '2026-12-01' }

test('findings written at the same time each get their own number, two under one new ID do not replace each other, and a refused write holds up none', async (t) => {
  const [one, two] = ['w-0000000000000001', 'w-0000000000000002'] as const
  const { research, tables } = await row(t, [work(one), work(two)], [], {})
  const write = (...findings: Record<string, unknown>[]) => research.record({ project: 'garden', entries: { findings } })
  const [first, refused, second] = await Promise.allSettled([write(finding, finding), write({ ...finding, state: 'gone' }), write(finding, finding)])
  assert.deepEqual(
    [first, refused.status, second].map((one) => (typeof one === 'string' ? one : one.status === 'fulfilled' && one.value.findings)),
    [['soil/F1', 'soil/F2'], 'rejected', ['soil/F3', 'soil/F4']],
  )
  const { topic: _topic, ...whole } = { ...finding, id: 'soil/F5' }
  const send = (said: string, from: string) =>
    research.record({ project: 'garden', entries: { findings: [{ ...whole, finding: said, seen: [from] }], handled: [from] } })
  const both = await Promise.allSettled([send('No age.', one), send('No owner.', two)])
  assert.deepEqual(
    both.map(({ status }) => status),
    ['fulfilled', 'rejected'],
  )
  assert.match(String((both[1] as PromiseRejectedResult).reason), /soil\/F5 leaves out w-0000000000000001,/)
  assert.deepEqual(research.findings({ project: 'garden', limit: 50 }).findings.slice(4), [{ ...whole, seen: [one] }])
  assert.deepEqual([(tables.handled.get(one) as { to: string }).to, tables.handled.get(two)], ['findings', undefined])
})

test('findings and the marks of the results they came from are written together: a write that broke off is finished by the next one, by a mark or by the next start', async (t) => {
  for (const then of ['write', 'mark', 'start']) {
    const { research, tables } = await row(t, works, [], {})
    const entries = { findings: [finding], handled: ['w-1', 'w-2'] }
    await assert.rejects(research.record({ project: 'garden', entries: { ...entries, handled: ['w-1', 'runs'] } }), /still running/)
    const { put } = tables.handled
    tables.handled.put = async () => {
      throw new Error('disk full')
    }
    await assert.rejects(research.record({ project: 'garden', entries }), /was accepted \(soil\/F1\).*do not send it again: disk full/)
    const refused = { code: 'refused', message: /^this request was not accepted and changed nothing: an earlier write is unfinished .*: disk full$/ }
    await assert.rejects(research.record({ project: 'garden', entries: { findings: [finding] } }), refused)
    await assert.rejects(research.change({ works: ['w-1'], handled: 'dropped' }), refused)
    // A start that cannot finish it either still mounts the row, and what is stored can be read.
    if (then === 'start')
      assert.deepEqual(
        (await row(t, works, [], {}, tables)).research.findings({ project: 'garden', limit: 50 }).findings.map(({ id }) => id),
        ['soil/F1'],
      )
    tables.handled.put = put
    const { research: next } = then === 'start' ? await row(t, works, [], {}, tables) : { research }
    if (then === 'mark') await next.change({ works: ['w-1'], handled: 'dropped' })
    if (then === 'write') await next.record({ project: 'garden', entries: { findings: [finding] } })
    assert.deepEqual(
      ['w-1', 'w-2'].map((id) => (tables.handled.get(id) as { to: string } | undefined)?.to),
      [then === 'mark' ? 'dropped' : 'findings', 'findings'],
    )
    assert.deepEqual(
      next.findings({ project: 'garden', limit: 50 }).findings.map(({ id }) => id),
      then === 'write' ? ['soil/F1', 'soil/F2'] : ['soil/F1'],
      'and nothing twice',
    )
    assert.equal(tables.pending.get('record'), undefined)
  }
})

test('a new finding without an ID is refused from a result that is marked, so that of two sessions that sort one result the second is told', async (t) => {
  const [one, two, other] = ['w-0000000000000001', 'w-0000000000000002', 'w-0000000000000009'] as const
  const { research, tables } = await row(t, [work(one), work(two)], [], {})
  const record = (entries: object) => research.record({ project: 'garden', entries })
  const named = { ...finding, seen: [one] }
  const [first, second] = await Promise.allSettled([record({ findings: [named], handled: [one] }), record({ findings: [named], handled: [one] })])
  assert.deepEqual([first.status, second.status], ['fulfilled', 'rejected'])
  const refused = {
    code: 'refused',
    message:
      /^a new finding of soil comes from w-0000000000000001, .*already marked as handled.*research\.findings: .* there, send its id with .*seen.* not, .*with an id of its own/,
  }
  // Whether the result stands in the finding, in the call or in both, and beside one that is not marked, in the call or in the finding; nothing of the call is written.
  for (const entries of [
    { findings: [named], handled: [one] },
    { findings: [named] },
    { findings: [finding], handled: [one, two] },
    { findings: [{ ...finding, seen: [two, one] }], handled: [two] },
    { findings: [{ ...finding, seen: [other] }], handled: [one] },
  ])
    await assert.rejects(record(entries), refused)
  const ids = () => research.findings({ project: 'garden', limit: 50 }).findings.map(({ id }) => id)
  assert.deepEqual([ids(), tables.handled.get(two)], [['soil/F1'], undefined])
  // A finding of the result that is not marked, a repeat without a new finding, and an ID that the call gives itself, are written.
  await record({ findings: [{ ...finding, seen: [two] }], handled: [one, two] })
  await record({ findings: [{ id: 'soil/F1', state: 'closed' }], handled: [one] })
  const { topic: _topic, ...whole } = named
  await record({ findings: [{ ...whole, id: 'soil/F3' }], handled: [one] })
  assert.deepEqual(ids(), ['soil/F1', 'soil/F2', 'soil/F3'])
})

test('a Project that nothing tells of is not found, and one that is a workspace, has notes, or has a Work, a finding or an insight is known', async (t) => {
  const asked = work('w-1')
  asked.view.project = 'orchard'
  const { research, tables, home } = await row(t, [asked], [], {})
  mkdirSync(join(home, 'projects', 'notes'), { recursive: true })
  await tables.findings.put('kept/soil/F1', { project: 'kept', entry: { ...finding, id: 'soil/F1' } })
  await tables.insights.put('told/I1', { project: 'told', entry: { id: 'I1' } })
  const calls = (project: string) => [
    async () => research.list({ project, limit: 20 }),
    async () => research.findings({ project, limit: 50 }),
    async () => research.insights({ project, state: 'open' }),
    async () => research.record({ project, entries: { findings: [finding] } }),
  ]
  for (const call of calls('gardn')) await assert.rejects(call, { code: 'not_found', message: 'project: this Host knows no Project gardn' })
  assert.equal([...tables.findings.entries()].length, 1)
  for (const project of ['garden', 'notes', 'orchard', 'kept', 'told']) for (const call of calls(project)) await call()
  assert.equal((await research.list({ limit: 20 })).results.length, 1)
})
