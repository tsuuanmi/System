/** What the Host allows another machine by the declared steps of a Workflow, for a Workflow no bundled file declares. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Handlers } from '@system/api'
import { parseWorkflow, workflows } from '@system/work/workflows'
import { handlersFor } from '../src/machines.ts'

test('a machine may not submit a Workflow, whatever its name, with a program step that gets a checkout, also in a pool; one whose programs get none goes on to admission', (t) => {
  const program = { id: 'run', kind: 'worker', capability: 'later.run', produces: 'text' }
  const agent = { id: 'report', kind: 'worker', capability: 'later.report', produces: 'text', repository: 'read', instructions: 'Report.' }
  const reads = { ...program, repository: 'read' }
  const shapes = {
    'later-text': [reads, agent],
    'later-pool': [{ id: 'lanes', kind: 'pool', steps: [agent, reads] }],
    'later-change': [{ id: 'run', kind: 'worker', capability: 'later.run' }, { id: 'check', kind: 'check' }],
    'later-harmless': [agent, program],
  }
  const known = workflows as Record<string, unknown>
  t.after(() => { for (const id of Object.keys(shapes)) delete known[id] })
  const outcomes = Object.entries(shapes).map(([id, steps]) => {
    known[id] = parseWorkflow(JSON.stringify({ id, version: 1, task: { title: { kind: 'line', required: true } }, steps }), `${id}.yml`)
    const { 'work.submit': submit } = handlersFor('laptop', 'work.submit', {
      handlers: {} as Handlers, home: '/nowhere', config: () => ({ names: ['laptop'] }), work: { submit: async () => ({ work: 'w-1', status: 'running', key: 'k', duplicate: false }) },
    })
    try {
      void submit({ workflow: id, task: { title: 'T' } } as never)
      return [id, 'admission']
    } catch (error) {
      return [id, /outside every sandbox/.test(String(error)) ? 'refused' : String(error)]
    }
  })
  assert.deepEqual(outcomes, [['later-text', 'refused'], ['later-pool', 'refused'], ['later-change', 'refused'], ['later-harmless', 'admission']])
})
