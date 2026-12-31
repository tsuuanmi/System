/** Over records made here: what cleaning chooses and when the row removes it, when a result is listed as overdue, how marks are written, how kept fields of a result are read again, and which Projects are known. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
async function row(t: test.TestContext, all: Work[], records: ArtifactRecord[], config: object, during = async () => {}) {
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
  const tables = { results: table(), handled: table() }
  const removed: [string[], string][] = []
  let research!: ResearchService
  await apply(
    {
      storageDomain: {
        open: async () => ({ table: (name: 'results' | 'handled') => tables[name], close: async () => {} }),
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
  const { research, removed } = await row(t, works, records, { delete: true }, async () => {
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

test('a mark is written on every result named or on none, a later one replaces it, no takes it away, and one that is refused holds up none behind it', async (t) => {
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
  // The store is still writing the first mark when a refused one and then a valid one of the same result are asked for.
  const { put } = tables.handled
  const { promise: written, resolve: write } = Promise.withResolvers<void>()
  tables.handled.put = async (id, value) => {
    tables.handled.put = put
    await written
    await put(id, value)
  }
  const queued = Promise.allSettled([
    research.change({ works: ['w-1'], handled: 'findings' }),
    research.change({ works: ['w-1', 'runs'], handled: 'no' }),
    research.change({ works: ['w-1'], handled: 'dropped' }),
  ])
  await new Promise(setImmediate)
  write()
  assert.deepEqual(
    (await queued).map(({ status }) => status),
    ['fulfilled', 'rejected', 'fulfilled'],
  )
  assert.equal((tables.handled.get('w-1') as { to: string }).to, 'dropped')
})

test('fields that another reader kept are read again, each form by its own reader, and the mark stays', async (t) => {
  const { research, tables } = await row(t, works, [], {})
  const mark = { at: ENDED, to: 'dropped' }
  await tables.handled.put('w-1', mark)
  for (const reader of [1, 3, 4, 6, 8, 10, 12]) {
    await tables.results.put('w-1', { reader, fields: { conclusion: 'As once read.' } })
    const { conclusion, handled } = await research.show('w-1')
    assert.deepEqual([conclusion, handled], ['Yes.', mark])
  }
  assert.equal((tables.results.get('w-1') as { reader: number }).reader, 14)
  await tables.results.put('w-2', { reader: 14, fields: { conclusion: 'As once read.' } })
  assert.equal((await research.show('w-2')).conclusion, 'As once read.')
  // An earlier release that went on with a Work of version 11 read it in the form it knew.
  const counted = work('w-3')
  counted.view.workflow.version = 11
  const { research: later, tables: kept } = await row(t, [counted], [], {})
  for (const reader of [1, 2, 4, 5, 7, 9, 11, 13]) {
    await kept.results.put('w-3', { reader, fields: { conclusion: 'As once read.' } })
    assert.equal((await later.show('w-3')).conclusion, 'Yes.')
  }
  assert.equal((kept.results.get('w-3') as { reader: number }).reader, 15, 'and does not take these fields for its own')
})

test('a Project that nothing tells of is not found, and one that is a workspace, has notes or has a Work is known', async (t) => {
  const asked = work('w-1')
  asked.view.project = 'orchard'
  const { research, home } = await row(t, [asked], [], {})
  mkdirSync(join(home, 'projects', 'notes'), { recursive: true })
  await assert.rejects(research.list({ project: 'gardn', limit: 20 }), { code: 'not_found', message: 'project: this Host knows no Project gardn' })
  for (const project of ['garden', 'notes', 'orchard']) await research.list({ project, limit: 20 })
  assert.equal((await research.list({ limit: 20 })).results.length, 1)
})

test('a Topic that only a result of the Host names takes what the operator said of it', async (t) => {
  const named = work('schedule/tides/1')
  Object.assign(named.view, { project: 'garden' })
  const { research, home } = await row(t, [named], [], {})
  mkdirSync(join(home, 'projects/garden/research'), { recursive: true })
  const said = (topic: string) => research.say({ project: 'garden', kind: 'feedback', topic, text: 'Good.' }, [])
  await assert.rejects(said('waves'), /^ApiError: topic: /)
  assert.ok(existsSync(join(home, (await said('tides')).file)))
})
