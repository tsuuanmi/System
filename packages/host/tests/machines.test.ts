/** What the Host allows another machine: by the declared steps of a Workflow, for a Workflow no bundled file declares, and how many Works by its settings. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Handlers } from '@system/api'
import { parseWorkflow, workflows } from '@system/work/workflows'
import { handlersFor } from '../src/machines.ts'
import { memoryTasks } from './fixtures/tasks.ts'

test('a machine may not submit a Workflow, whatever its name, with a program step that gets a checkout, also in a pool; one whose programs get none goes on to admission', (t) => {
  const program = { id: 'run', kind: 'worker', capability: 'later.run', produces: 'text' }
  const agent = { id: 'report', kind: 'worker', capability: 'later.report', produces: 'text', repository: 'read', instructions: 'Report.' }
  const reads = { ...program, repository: 'read' }
  const shapes = {
    'later-text': [reads, agent],
    'later-pool': [{ id: 'lanes', kind: 'pool', steps: [agent, reads] }],
    'later-change': [
      { id: 'run', kind: 'worker', capability: 'later.run' },
      { id: 'check', kind: 'check' },
    ],
    'later-harmless': [agent, program],
  }
  const known = workflows as Record<string, unknown>
  t.after(() => {
    for (const id of Object.keys(shapes)) delete known[id]
  })
  const outcomes = Object.entries(shapes).map(([id, steps]) => {
    known[id] = parseWorkflow(JSON.stringify({ id, version: 1, task: { title: { kind: 'line', required: true } }, steps }), `${id}.yml`)
    const { 'work.submit': submit } = handlersFor('laptop', 'work.submit', {
      handlers: {} as Handlers,
      lists: () => ({}) as ReturnType<Parameters<typeof handlersFor>[2]['lists']>,
      home: '/nowhere',
      root: '/nowhere',
      tasks: memoryTasks,
      requireGoal: async () => {},
      config: () => ({ machines: { names: ['laptop'] }, mcp: undefined }),
      work: { facts: () => ({ works: [], accounts: [], projects: [] }), submit: async () => ({ work: 'w-1', status: 'running', key: 'k', duplicate: false }) },
    })
    try {
      void submit({ workflow: id, task: { title: 'T' } } as never)
      return [id, 'admission']
    } catch (error) {
      return [id, /outside every sandbox/.test(String(error)) ? 'refused' : String(error)]
    }
  })
  assert.deepEqual(outcomes, [
    ['later-text', 'refused'],
    ['later-pool', 'refused'],
    ['later-change', 'refused'],
    ['later-harmless', 'admission'],
  ])
})

test('the limit of a device is `works` of its entry, else that of the `machines` row, and the smaller one for a name on both rows; an entry holds on its last day', (t) => {
  // A zone whose day is not that of UTC now.
  const zone = process.env.TZ
  process.env.TZ = new Date().getUTCHours() >= 12 ? 'Pacific/Kiritimati' : 'Etc/GMT+12'
  t.after(() => void (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)))
  const day = (days: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: process.env.TZ }).format(Date.now() + days * 86_400_000)
  /** The limit that admission is given, or the refusal. */
  const limit = (machines: object, entry: object) => {
    let given: number | string | undefined
    const mcp = { serve: { https: 8444 }, devices: [{ name: 'laptop', mode: 'submit', token: `sha256:${'a'.repeat(64)}`, until: day(0), ...entry }] }
    try {
      void handlersFor('laptop', 'work.submit', {
        handlers: {} as Handlers,
        lists: () => ({}) as ReturnType<Parameters<typeof handlersFor>[2]['lists']>,
        home: '/nowhere',
        root: '/nowhere',
        tasks: memoryTasks,
        requireGoal: async () => {},
        config: () => ({ machines, mcp }),
        work: {
          facts: () => ({ works: [], accounts: [], projects: [] }),
          submit: async (_params, client) => ((given = client!.machine!.works), { work: 'w-1', status: 'running', key: 'k', duplicate: false }),
        },
      })['work.submit']({ workflow: 'research', task: { title: 'T' } } as never)
    } catch (error) {
      given = String(error)
    }
    return given
  }
  const names = ['laptop']
  for (const [what, machines, entry, expected] of [
    ['its own', {}, { works: 7 }, 7],
    ['none', {}, {}, 3],
    ['none, with one on the machines row', { works: 5 }, {}, 5],
    ['both rows, the entry smaller', { names, works: 5 }, { works: 2 }, 2],
    ['both rows, the machines row smaller', { names, works: 2 }, { works: 5 }, 2],
    ['both rows, none on the entry', { names, works: 5 }, {}, 5],
    ['an entry without a right takes nothing from the machines row', { names, works: 5 }, { works: 2, mode: 'read-only' }, 5],
  ] as const)
    assert.equal(limit(machines, entry), expected, what)
  assert.match(String(limit({}, { until: day(-1) })), /do not list the machine laptop/)
})
