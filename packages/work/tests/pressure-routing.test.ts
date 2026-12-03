/** psi-1: under CPU pressure the controller opens no new attempt; the wait is recorded with its reason, and the step goes on when the pressure is gone. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { memoryWorkTable } from '../../testing/support/memory.ts'
import { WorkController, type SpecStore } from '../src/controller.ts'
import { Slots } from '../src/slots.ts'
import { Capabilities, type WorkerPort, type WorkerRequest } from '../src/registry.ts'
import { directTask, type ResolvedSpec } from '../src/workflow.ts'

const caller = { type: 'human', operatorId: 'pressure-test' } as const
const digest = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`

async function setup(read: () => number | undefined) {
  const table = memoryWorkTable()
  const capabilities = new Capabilities()
  const stored = new Set<string>()
  const specs = new Map<string, ResolvedSpec>()
  const specStore: SpecStore = {
    unchangedBase: () => undefined,
    kindOf: (id) => (specs.has(id) ? 'workflow-spec' : stored.has(id) ? 'output' : undefined),
    putSpec: async (spec) => {
      const id = digest(JSON.stringify(spec))
      specs.set(id, structuredClone(spec))
      return id
    },
    getSpec: (id) => structuredClone(specs.get(id)),
    exists: (id) => stored.has(id) || specs.has(id),
    putVerdict: async () => {
      throw new Error('no verifier')
    },
    taskOf: () => undefined,
    withNote: async () => {
      throw new Error('no Item')
    },
  }
  const ran: string[] = []
  capabilities.registerWorker({
    ref: 'W',
    capabilities: ['research'],
    async run(request: WorkerRequest) {
      ran.push(request.attemptId)
      const output = digest(request.attemptId)
      stored.add(output)
      return { status: 'succeeded', outputs: { result: output } }
    },
  } as unknown as WorkerPort)
  const controller = new WorkController(table, specStore, capabilities, undefined, new Slots(capabilities), undefined, 20, { read })
  const { id } = await controller.admit({ spec: directTask(['research'], false, capabilities.available()), caller, source: { kind: 'direct-task' } })
  return { controller, id, ran }
}

test('at 45% a ready step is not dispatched and the wait is recorded; at 10% it is', async () => {
  let percent = 45
  const f = await setup(() => percent)
  const run = f.controller.run(f.id)
  for (const end = Date.now() + 5_000; !f.controller.get(f.id)!.events.some((e) => e.type === 'waiting') && Date.now() < end; )
    await new Promise((r) => setTimeout(r, 5))
  const waiting = f.controller.get(f.id)!.events.filter((e) => e.type === 'waiting')
  assert.equal(waiting.length, 1)
  assert.equal(waiting[0]!.type === 'waiting' && waiting[0]!.reason, 'cpu pressure 45%')
  assert.equal(waiting[0]!.type === 'waiting' && waiting[0]!.cause, 'cpu')
  assert.equal(f.ran.length, 0)
  assert.equal(f.controller.live(f.id)[0]?.waiting, 'cpu pressure')
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(f.ran.length, 0, 'still waiting while the pressure lasts')
  assert.equal(f.controller.get(f.id)!.events.filter((e) => e.type === 'waiting').length, 1, 'recorded once')
  percent = 10
  const done = await run
  assert.equal(done.state.status, 'succeeded')
  assert.equal(f.ran.length, 1)
})
