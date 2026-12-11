import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { stringify as stringifyYaml } from 'yaml'
import { memoryWorkTable } from '../../testing/support/memory.ts'
import { git, makeRepo } from '../../testing/support/repo.ts'
import { WorkController, type SpecStore } from '../src/controller.ts'
import type { Task } from '../src/kinds.ts'
import { fold, type WorkEvent, type WorkRecord } from '../src/record.ts'
import { Capabilities, type WorkerRequest } from '../src/registry.ts'
import { ItemGate, readStatus } from '../src/gate.ts'
import { isChangeFailure } from '../src/failures.ts'
import { countedFailedWorks, itemLines, itemStates, parseStatus, readyCount, workStatus, type Item } from '../src/status.ts'
import type { ItemFile } from '../src/item.ts'
import type { LiveAttempt } from '../src/live.ts'
import { directTask, type ResolvedSpec } from '../src/workflow.ts'
import { mergedWork, workRecord } from '../../testing/support/records.ts'

const caller = { type: 'human', operatorId: 'tan' } as const
const id = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`

/** A typed Item as `readStatus` returns it for an `.system/items/<id>.yaml` file: never `done` by itself, its state comes from recorded Works. */
const item = (id: string, title: string, extra: Partial<Item> = {}): Item => ({ id, title, done: false, ...extra })

const ITEMS: Item[] = [item('df-1', 'Drop Goals'), item('df-3', 'The status of a project'), item('df-4', 'The MCP instructions')]

/** The `item@1` file of an Item: the schema's required fields filled with placeholders, the fields the status reads as given. */
const itemFile = ({ done: _done, ...i }: Item): ItemFile => ({
  ...i,
  goal: 'a fixture Item',
  anchors: [],
  files: [],
  tests: [],
  entryNone: 'a fixture',
  doneWhen: [],
})

/** A repository whose `dev` tip holds one `.system/items/<id>.yaml` for each of `items`. */
function repository(items: Item[] = ITEMS): string {
  const files = Object.fromEntries(items.map((i) => [`.system/items/${i.id}.yaml`, stringifyYaml(itemFile(i))]))
  return makeRepo({ branch: 'dev', files }).dir
}

/** The Artifact `mergedWork` publishes: the last result its done line names. */
const DONE_ARTIFACT = `sha256:${'b'.repeat(64)}`

/** A Work merged into dev for `id` in `repository`: what makes an Item done now that no checkbox does. */
const doneWork = (id: string, repository: string): WorkRecord => mergedWork(`work:done-${id}`, { item: { id, repository }, at: '2026-11-01T00:00:00.000Z' })

// RETIRING (i-27, i-30): the STATUS.md grammar and the STATUS.md read path. Everything that uses `LEGACY_STATUS`,
// `legacyRepository` or `AFTER` below tests the parser or the fallback read while they exist; delete it with them.
const LEGACY_STATUS = [
  '# Status',
  '',
  'Aim: A durable work control plane.',
  'It runs Works.',
  '',
  '- [x] df-1 Drop Goals',
  '- [ ] df-3 The status of a project',
  '- [ ] df-4 The MCP instructions',
  '',
].join('\n')
const LEGACY_TICKED = LEGACY_STATUS.replace('- [ ] df-3', '- [x] df-3')

/** A repository whose `dev` tip says `onDev` as STATUS.md, with a working tree that says `workingTree`. */
function legacyRepository(onDev: string, workingTree = onDev): string {
  const repo = makeRepo({ branch: 'dev', files: { 'STATUS.md': onDev } })
  repo.write('STATUS.md', workingTree)
  return repo.dir
}

// RETIRING (i-27, i-30): parser grammar.
test('STATUS.md is parsed leniently: the aim, the Items, and a one-line reason per malformed line', () => {
  const parsed = parseStatus(LEGACY_STATUS)
  assert.deepEqual(parsed.aim, ['A durable work control plane.', 'It runs Works.'])
  assert.deepEqual(parsed.items, [
    { id: 'df-1', title: 'Drop Goals', done: true },
    { id: 'df-3', title: 'The status of a project', done: false },
    { id: 'df-4', title: 'The MCP instructions', done: false },
  ])
  assert.deepEqual(parsed.problems, [])

  const bad = parseStatus(
    [
      '# S',
      'Aim: x',
      '- [ ] Df-3 upper case',
      '- [ ] df-3 ok',
      '- [ ] df-3 twice',
      '- [?] df-5 odd box',
      '- just a bullet',
      '- [x] nonumber title',
      '- [ ] df-9',
      'prose is fine',
    ].join('\n'),
  )
  assert.deepEqual(
    bad.items.map((i) => i.id),
    ['df-3', 'df-9'],
  )
  assert.equal(bad.problems.length, 6)
  assert.ok(bad.problems.every((p) => !p.includes('\n')))
  assert.match(bad.problems[0]!, /^line 3: .*Df-3/)
  assert.match(bad.problems[1]!, /^line 5: .*df-3/)
  assert.match(bad.problems[2]!, /^line 6:/)
  assert.match(bad.problems[3]!, /^line 7:/)
  assert.match(bad.problems[4]!, /^line 8: .*nonumber/)
  assert.match(bad.problems[5]!, /^line 9: .*title/)

  assert.deepEqual(parseStatus('').problems, ['no Aim: line'])
  assert.match(parseStatus(`Aim: x\n${'\n'.repeat(120)}`).problems.join(), /lines/)
})

test('.system/items is read from the dev tip, not the working tree', async () => {
  const dir = repository()
  writeFileSync(join(dir, '.system/items/df-5.yaml'), stringifyYaml(itemFile(item('df-5', 'Only in the working tree'))))
  const read = await readStatus(dir)
  assert.equal(read.repository, dir)
  assert.deepEqual(
    read.items.map((i) => i.id),
    ['df-1', 'df-3', 'df-4'],
  )
  assert.deepEqual(read.problems, [])
})

// RETIRING (i-30): the STATUS.md fallback and the missing-directory policy.
test('STATUS.md is read from the dev tip, not the working tree; a repository without one says so', async () => {
  const dir = legacyRepository(LEGACY_STATUS, LEGACY_TICKED)
  const read = await readStatus(dir)
  assert.equal(read.repository, dir)
  assert.equal(read.items.find((i) => i.id === 'df-3')!.done, false)

  const none = makeRepo({ branch: 'dev' })
  none.commit('x')
  const absent = await readStatus(none.dir)
  assert.deepEqual(absent.items, [])
  assert.match(absent.problems[0]!, /no STATUS\.md on dev/)
})

test('.system/items is read from origin/dev when it exists, though the local dev lacks it; the note says which and does not fetch', async () => {
  const dir = repository()
  const remote = git(dir, 'rev-parse', 'HEAD')
  git(dir, 'rm', '-rq', '--cached', '.system/items')
  git(dir, 'commit', '-qm', 'local dev without Items')
  git(dir, 'update-ref', 'refs/remotes/origin/dev', remote)
  const read = await readStatus(dir)
  assert.equal(read.ref, 'origin/dev')
  assert.equal(read.commit, remote)
  assert.deepEqual(
    read.items.map((i) => i.id),
    ['df-1', 'df-3', 'df-4'],
  )
  assert.match(read.note, /^read origin\/dev \(.*not fetched/)

  git(dir, 'update-ref', '-d', 'refs/remotes/origin/dev')
  const local = await readStatus(dir)
  assert.equal(local.ref, 'dev')
  assert.match(local.problems[0]!, /no STATUS\.md on dev/)
  assert.match(local.note, /^read dev \(/)
})

const CHANGE = id('a change')
const COMMIT = 'c'.repeat(40)
interface Stored {
  task: Task
  repository?: string
  note?: string
}

function memory(): SpecStore & { stored: Set<string>; tasks: Map<string, Stored> } {
  const specs = new Map<string, ResolvedSpec>()
  const stored = new Set<string>()
  const tasks = new Map<string, Stored>()
  return {
    stored,
    tasks,
    unchangedBase: () => undefined,
    commitOf: (artifactId) => (artifactId === CHANGE ? COMMIT : undefined),
    kindOf: (artifactId) => (tasks.has(artifactId) ? 'task' : specs.has(artifactId) ? 'workflow-spec' : stored.has(artifactId) ? 'output' : undefined),
    async putVerdict(verdict) {
      const v = id(JSON.stringify(verdict))
      stored.add(v)
      return v
    },
    async putSpec(spec) {
      const s = id(JSON.stringify(spec))
      specs.set(s, structuredClone(spec))
      stored.add(s)
      return s
    },
    getSpec: (specId) => structuredClone(specs.get(specId)),
    exists: (artifactId) => stored.has(artifactId),
    taskOf: (taskId) => tasks.get(taskId),
    async withNote(taskId, note) {
      const old = tasks.get(taskId)!
      const noted = id(`note ${note}`)
      stored.add(noted)
      const next = id(`${taskId} ${note}`)
      tasks.set(next, { ...old, task: { ...old.task, context: [...(old.task.context ?? []), noted] }, note })
      stored.add(next)
      return next
    },
  }
}

function setup() {
  const table = memoryWorkTable()
  const specs = memory()
  const capabilities = new Capabilities()
  const requests: WorkerRequest[] = []
  let gate: Promise<void> | undefined
  capabilities.registerWorker({
    ref: 'fake/claude',
    capabilities: ['code-write'],
    async run(request) {
      requests.push(request)
      request.progress?.({ turns: 3, lastTool: 'Edit', tokens: 1200 })
      await gate
      const outputs = Object.fromEntries(
        request.outputs.map((slot) => {
          const out = id(`${request.attemptId}/${slot}`)
          specs.stored.add(out)
          return [slot, out]
        }),
      )
      return { status: 'succeeded', outputs }
    },
  })
  const controller = new WorkController(table, specs, capabilities)
  const itemGate = new ItemGate({ records: () => controller.list(), commitOf: specs.commitOf })
  /** A stored Task over `repository`, naming `item` when given: the Tasks stored before Items have none. */
  const task = (repository: string, item?: string, instructions = 'do it'): string => {
    const base = id(`base ${repository}`)
    specs.stored.add(base)
    const taskId = id(`task ${instructions} ${repository} ${item}`)
    specs.tasks.set(taskId, { task: { instructions, base, ...(item ? { item } : {}) }, repository })
    specs.stored.add(taskId)
    return taskId
  }
  // As Host.submit does: the gate reads STATUS.md first, then the controller admits with its decision.
  const admit = async (input: string, force?: boolean) => {
    const admission = {
      spec: directTask(['code-write'], true, capabilities.available()),
      input,
      caller,
      source: { kind: 'direct-task' as const },
      ...(force ? { force } : {}),
    }
    return controller.admit(admission, { decide: await itemGate.deciding(controller.itemOf(admission), force) })
  }
  /**
   * A Work whose Workflow has an effect step, run to its end with the effect applied and nothing merged: the fixture's direct Task
   * has no effect step, so the record is rewritten to hold one. Such a Work finishes its Item only by a merge (i-12).
   */
  const ranWithEffect = async (input: string) => {
    const ran = await controller.run((await admit(input)).id)
    const terminal = ran.events.at(-1)!
    const at = terminal.at
    const events: WorkEvent[] = [
      ...ran.events.slice(0, -1),
      {
        type: 'effect-intended',
        seq: terminal.seq,
        at,
        stepId: 'publish',
        operationId: 'op:1',
        capability: 'git.publish',
        subject: CHANGE,
        params: { merge: false },
        provider: { ref: 'github', version: '1' },
      },
      {
        type: 'effect-observed',
        seq: terminal.seq + 1,
        at,
        stepId: 'publish',
        operationId: 'op:1',
        state: 'applied',
        reason: 'r',
        detail: { merged: 'false' },
      },
      { ...terminal, seq: terminal.seq + 2 },
    ]
    const record = {
      ...ran,
      events,
      state: { ...ran.state, effects: { 'op:1': { stepId: 'publish', state: 'applied' as const, detail: { merged: 'false' } } } },
    }
    await table.put(ran.id, record)
    return record
  }
  const hold = () => {
    let open!: () => void
    gate = new Promise<void>((resolve) => {
      open = resolve
    })
    return () => {
      gate = undefined
      open()
    }
  }
  return { controller, table, specs, requests, task, admit, ranWithEffect, hold, itemGate }
}

/** Wait until the Work's live progress shows (up to 5 s), not a fixed time: a loaded machine is slower than 20 ms. */
const settle = async (live?: () => unknown[]) => {
  for (let waited = 0; waited < 5000 && live && live().length === 0; waited += 10) await new Promise((resolve) => setTimeout(resolve, 10))
  await new Promise((resolve) => setTimeout(resolve, 20))
}

test('each state: done from dev, doing from a running Work with its live progress, todo is nobody', async () => {
  const dir = repository()
  const { controller, task, admit, hold } = setup()
  const status = await readStatus(dir)
  const dropGoals = doneWork('df-1', dir)
  const DROPPED = `[x] df-1 Drop Goals - done; last ${dropGoals.id}, ${DONE_ARTIFACT}`
  const lines = (filter?: { state?: 'todo' | 'doing' | 'done'; item?: string }) =>
    itemLines(status, dir, [dropGoals, ...controller.list()], (workId) => controller.live(workId), filter)
  assert.deepEqual(lines(), [DROPPED, '[ ] df-3 The status of a project - todo: nobody', '[ ] df-4 The MCP instructions - todo: nobody'])

  const release = hold()
  const work = await admit(task(dir, 'df-3'))
  // Admitted and never run: still doing (it blocks the Item), but said not to be running.
  assert.equal(
    lines()[1],
    `[ ] df-3 The status of a project - doing: ${work.id} admitted, not running since ${work.events[0]!.at}; idle since ${work.events.at(-1)!.at}`,
  )
  assert.equal(workStatus(controller.get(work.id)!), 'admitted, not running')
  const running = controller.run(work.id)
  await settle(() => controller.live(work.id))
  assert.equal(
    lines()[1],
    `[ ] df-3 The status of a project - doing: ${work.id} step task on fake/claude since ${work.events[0]!.at}; turns 3, last tool Edit, 1200 tokens`,
  )
  assert.equal(lines().join('\n'), lines().join('\n'), 'the same records give the same text')
  assert.equal(lines({ state: 'doing' }).length, 1)
  assert.deepEqual(lines({ state: 'done' }), [DROPPED])
  assert.equal(lines({ state: 'todo' }).length, 1)
  assert.match(lines({ item: 'df-3' })[0]!, /doing/)
  assert.match(lines({ item: 'df-9' })[0]!, /^df-9 .*not in STATUS\.md/)
  release()
  const done = await running
  assert.equal(done.state.status, 'succeeded')

  // Finished and merged: the Work is recorded merged; the last Work and its Artifact are named.
  const merged = status
  const mergedRecord = {
    ...done,
    state: { ...done.state, effects: { publish: { stepId: 'publish', state: 'applied' as const, detail: { merged: 'true', mergeCommit: 'd'.repeat(40) } } } },
  }
  assert.equal(
    itemLines(merged, dir, controller.list(), () => [], { item: 'df-3' })[0],
    `[x] df-3 The status of a project - done; last ${work.id}, ${Object.values(done.state.results).join(', ')}`,
  )
  assert.equal(
    itemLines(
      merged,
      dir,
      [mergedRecord],
      () => [],
      { item: 'df-3' },
      [],
      () => false,
    )[0],
    `[x] df-3 The status of a project - done, not yet released; last ${work.id}, ${Object.values(done.state.results).join(', ')}`,
  )
  assert.equal(
    itemLines(
      merged,
      dir,
      [mergedRecord],
      () => [],
      { item: 'df-3' },
      [],
      () => true,
    )[0],
    `[x] df-3 The status of a project - done; last ${work.id}, ${Object.values(done.state.results).join(', ')}`,
  )
  assert.equal(
    itemLines(
      merged,
      dir,
      [mergedRecord],
      () => [],
      { item: 'df-3' },
      [],
      () => undefined,
    )[0],
    `[x] df-3 The status of a project - done; last ${work.id}, ${Object.values(done.state.results).join(', ')}`,
  )
})

test('a done Item reports the Outside failures recorded by its merged Work', () => {
  const dir = '/project'
  const at = '2026-11-11T00:00:00.000Z'
  const mergedRecord = workRecord('work:merged', { at, item: { id: 'df-3', repository: dir } })
    .dispatch('task')
    .observe('task', { status: 'failed', usage: 'unknown', reason: 'Your workspace is out of credits', extra: { failure: { kind: 'quota' } } })
    .publish('publish', { mergeCommit: 'd'.repeat(40) })
    .finish('succeeded', { reason: 'ok' })
    .build()
  const lines = itemLines({ items: ITEMS }, dir, [doneWork('df-1', dir), mergedRecord], () => [], { state: 'done' })
  assert.match(lines.find((line) => line.startsWith('[x] df-3 '))!, /; outside failures: 1/)
  assert.match(lines[0]!, /^\[x\] df-1 Drop Goals - done/)
})

test('a held Work is doing, with why it is held, and its Account', async () => {
  const dir = repository()
  const { controller, table, task, admit } = setup()
  const work = await admit(task(dir, 'df-3'))
  const events: WorkEvent[] = [
    ...work.events,
    {
      type: 'dispatched',
      seq: 1,
      at: '2026-11-09T01:00:00.000Z',
      stepId: 'task',
      attemptId: 'attempt:1',
      executor: 'worker',
      capability: 'code-write',
      selected: 'fake/claude',
      candidates: [],
      inputs: {},
    },
    {
      type: 'terminal',
      seq: 2,
      at: '2026-11-09T01:05:00.000Z',
      outcome: 'held',
      reason: 'step publish awaits an operator decision',
      results: {},
      awaiting: 'publish',
    },
  ]
  const held: WorkRecord = { ...work, events, state: fold(['task'], events) }
  await table.put(work.id, held)
  const status = await readStatus(dir)
  assert.equal(
    itemLines(status, dir, controller.list(), () => [], { item: 'df-3' })[0],
    `[ ] df-3 The status of a project - doing: ${work.id} step task on fake/claude since ${work.events[0]!.at}; held: step publish awaits an operator decision`,
  )
  await assert.rejects(
    admit(task(dir, 'df-3', 'again')),
    (error: Error) => error.message.includes(work.id) && error.message.includes('held') && error.message.includes('fake/claude'),
  )
})

test('a second Work for an Item with a running Work is refused, naming it and its Account; force allows it', async () => {
  const dir = repository()
  const { controller, task, admit, hold } = setup()
  const release = hold()
  const first = await admit(task(dir, 'df-3'))
  const running = controller.run(first.id)
  await settle(() => controller.live(first.id))
  await assert.rejects(
    admit(task(dir, 'df-3', 'again')),
    (error: Error) =>
      error.message.includes(first.id) && error.message.includes('fake/claude') && error.message.includes('force') && !error.message.includes('\n'),
  )
  // Another Item, another repository, and a Task that names no Item are not affected.
  await admit(task(dir, 'df-4'))
  await admit(task(dir))
  await admit(task(repository(), 'df-3'))
  const forced = await admit(task(dir, 'df-3', 'again'), true)
  assert.equal(forced.state.status, 'running')
  release()
  await running
  assert.equal((await controller.run(forced.id)).state.status, 'succeeded')
  // Both are over: the Item is free again.
  assert.equal((await admit(task(dir, 'df-3', 'third'))).state.status, 'running')
})

test("the Worker of a step that reads the Task also gets the Item's line and the earlier Works of the Item", async () => {
  const dir = repository()
  const { controller, specs, requests, task, admit, ranWithEffect } = setup()
  const first = await ranWithEffect(task(dir, 'df-3'))
  assert.equal(first.state.status, 'succeeded')
  const input = task(dir, 'df-3', 'carry on')
  const second = await admit(input)
  assert.notEqual(second.state.input, input, 'the Work reads the Task with the context added')
  // No key of its own says the spec has no effect step: the previous release would refuse the record after a revert (revertstore-1).
  assert.deepEqual(Object.keys(second.events[0]!).sort(), ['at', 'caller', 'criteria', 'input', 'item', 'seq', 'source', 'specId', 'type', 'verifiers'])
  const read = specs.tasks.get(second.state.input!)!
  assert.equal(read.task.item, 'df-3')
  assert.equal(read.task.instructions, 'carry on')
  assert.equal(read.task.context!.length, 1)
  assert.match(read.note!, /^\[ \] df-3 The status of a project - todo: nobody$/m)
  assert.ok(read.note!.includes(`${first.id} succeeded: ${Object.values(first.state.results).join(', ')}`), read.note)
  assert.ok(!read.note!.includes(second.id))
  await controller.run(second.id)
  assert.equal(requests.at(-1)!.inputs.input, second.state.input, 'the step is dispatched with that Task')
})

test('a failed earlier Work is named with its reason', async () => {
  const dir = repository()
  const { controller, table, specs, task, admit } = setup()
  const first = await admit(task(dir, 'df-3'))
  const events: WorkEvent[] = [
    ...first.events,
    { type: 'terminal', seq: 1, at: '2026-11-09T01:05:00.000Z', outcome: 'failed', reason: 'step task failed', results: {} },
  ]
  await table.put(first.id, { ...first, events, state: fold(['task'], events) })
  const second = await admit(task(dir, 'df-3', 'again'))
  assert.match(specs.tasks.get(second.state.input!)!.note!, new RegExp(`${first.id} failed: step task failed`))
  void controller
})

test("an earlier failed Work gives its Task, change and commit, and the failing check's reason and evidence", async () => {
  const dir = repository()
  const { table, specs, task, admit } = setup()
  const first = await admit(task(dir, 'df-3', 'make it'))
  const evidence = id('evidence')
  const reason = 'publish needs a passing verdict on its subject: integrate.checks=fail (unit: 2 tests failed: a, b)'
  const events: WorkEvent[] = [
    ...first.events,
    {
      type: 'dispatched',
      seq: 1,
      at: '2026-11-09T01:00:00.000Z',
      stepId: 'task',
      attemptId: 'a:1',
      executor: 'worker',
      capability: 'code-write',
      selected: 'fake/claude',
      candidates: [],
      inputs: {},
    },
    {
      type: 'observed',
      seq: 2,
      at: '2026-11-09T01:01:00.000Z',
      stepId: 'task',
      attemptId: 'a:1',
      status: 'succeeded',
      outputs: { change: CHANGE },
      usage: { state: 'unknown' },
    },
    {
      type: 'verified',
      seq: 3,
      at: '2026-11-09T01:02:00.000Z',
      stepId: 'checks',
      attemptId: 'a:2',
      subject: CHANGE,
      criteria: 'c',
      verdict: 'fail',
      reason: 'unit: 2 tests failed: a, b',
      evidence: [evidence],
    },
    { type: 'terminal', seq: 4, at: '2026-11-09T01:05:00.000Z', outcome: 'failed', reason, results: {} },
  ]
  await table.put(first.id, { ...first, events, state: fold(['task', 'checks'], events) })
  const second = await admit(task(dir, 'df-3', 'again'))
  const note = specs.tasks.get(second.state.input!)!.note!
  assert.ok(note.includes(`${first.id} failed: ${reason}`), note)
  assert.ok(note.includes(`Task (read its instructions by this ID): ${first.state.input}`), note)
  assert.ok(note.includes(`change: Artifact ${CHANGE}, commit ${COMMIT}`), note)
  assert.ok(note.includes('verify step checks fail'), note)
  assert.ok(note.includes('unit: 2 tests failed: a, b'), note)
  assert.ok(note.includes(`evidence: ${evidence}`), note)
  assert.match(note, /start from its commit/)
})

test('a Task from before Items, and one naming an Item without a readable STATUS.md (with force), are admitted as they are', async () => {
  const dir = repository()
  const { specs, task, admit } = setup()
  const plain = task(dir)
  assert.equal((await admit(plain)).state.input, plain)
  assert.equal(specs.tasks.get(plain)!.task.item, undefined)
  const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'system-status-nogit-')))
  const lone = task(elsewhere, 'df-3')
  const admitted = await admit(lone, true)
  assert.match(specs.tasks.get(admitted.state.input!)!.note!, /not in STATUS\.md/)
})

const merged = (work: WorkRecord, merge: boolean, state: 'applied' | 'failed' = 'applied'): WorkRecord => {
  const events: WorkEvent[] = [
    ...work.events,
    {
      type: 'effect-intended',
      seq: 1,
      at: '2026-11-09T01:00:00.000Z',
      stepId: 'publish',
      operationId: 'op:1',
      capability: 'git.publish',
      subject: CHANGE,
      params: { merge },
      provider: { ref: 'github', version: '1' },
    },
    {
      type: 'effect-observed',
      seq: 2,
      at: '2026-11-09T01:01:00.000Z',
      stepId: 'publish',
      operationId: 'op:1',
      state,
      reason: 'r',
      detail: merge ? { merged: 'true', mergeCommit: COMMIT } : { merged: 'false' },
    },
    { type: 'terminal', seq: 3, at: '2026-11-09T01:02:00.000Z', outcome: 'succeeded', reason: 'ok', results: { change: CHANGE } },
  ]
  return { ...work, events, state: fold(['task', 'publish'], events) }
}

test("a done Item names only the Work's final Artifact, the merged change", () => {
  const dir = '/project'
  const admitted: WorkEvent[] = [
    {
      type: 'admitted',
      seq: 0,
      at: '2026-11-09T00:00:00.000Z',
      caller,
      specId: id('spec'),
      source: { kind: 'workflow-file' },
      item: { id: 'df-3', repository: dir },
    },
  ]
  const work: WorkRecord = { id: 'work:merged', events: admitted, state: fold(['task', 'publish'], admitted) }
  const A = id('implementation change')
  const V1 = id('checks verdict')
  const events: WorkEvent[] = merged(work, true).events.map((event) =>
    event.type === 'terminal' ? { ...event, results: { 'implement.change': A, 'docs.change': CHANGE, 'integrate.checks': V1, 'plan.plan': A } } : event,
  )
  const record: WorkRecord = { ...work, events, state: fold(['task', 'publish'], events) }

  assert.equal(itemLines({ items: ITEMS }, dir, [record], () => [], { item: 'df-3' })[0], `[x] df-3 The status of a project - done; last ${work.id}, ${CHANGE}`)
})

test('a done Item with a report names the report', () => {
  const dir = '/project'
  const workId = 'work:research'
  const R = id('research report')
  const S = id('research sources')
  const at = '2026-11-09T01:00:00.000Z'
  const events: WorkEvent[] = [
    { type: 'admitted', seq: 0, at, caller, specId: id('research spec'), source: { kind: 'workflow-file' }, item: { id: 'df-3', repository: dir } },
    {
      type: 'dispatched',
      seq: 1,
      at,
      stepId: 'investigate',
      attemptId: 'a:1',
      executor: 'worker',
      capability: 'research',
      selected: 'fake/research',
      candidates: [],
      inputs: {},
    },
    {
      type: 'observed',
      seq: 2,
      at,
      stepId: 'investigate',
      attemptId: 'a:1',
      status: 'succeeded',
      outputs: { report: R, sources: S },
      usage: { state: 'unknown' },
    },
    {
      type: 'dispatched',
      seq: 3,
      at,
      stepId: 'citations',
      attemptId: 'a:2',
      executor: 'verifier',
      capability: 'citations',
      selected: 'fake/citations',
      candidates: [],
      inputs: { subject: S },
    },
    { type: 'verified', seq: 4, at, stepId: 'citations', attemptId: 'a:2', subject: S, criteria: 'citations', verdict: 'pass', reason: 'sources checked' },
    { type: 'terminal', seq: 5, at, outcome: 'succeeded', reason: 'accepted', results: { 'investigate.report': R, 'investigate.sources': S } },
  ]
  const record: WorkRecord = { id: workId, events, state: fold(['investigate', 'citations', 'accept'], events) }
  const line = itemLines({ items: ITEMS }, dir, [record], () => [], { item: 'df-3' })[0]!

  assert.equal(line, `[x] df-3 The status of a project - done; last ${workId}, ${R}`)
  assert.ok(!line.includes(S), 'the done line omits the sources Artifact')
})

test('a done Item falls back to the last result when the merge has no intended event', () => {
  const dir = '/project'
  const admitted: WorkEvent[] = [
    {
      type: 'admitted',
      seq: 0,
      at: '2026-11-09T00:00:00.000Z',
      caller,
      specId: id('spec'),
      source: { kind: 'workflow-file' },
      item: { id: 'df-3', repository: dir },
    },
  ]
  const work: WorkRecord = { id: 'work:merged', events: admitted, state: fold(['task', 'publish'], admitted) }
  const A = id('earlier result')
  const B = id('last result')
  const published = merged(work, true)
  // Older records can retain the applied effect without its intended event.
  const events: WorkEvent[] = published.events
    .filter((event) => event.type !== 'effect-intended')
    .map((event) => (event.type === 'terminal' ? { ...event, results: { 'x.change': A, 'y.change': B } } : event))
  const record: WorkRecord = { ...published, events, state: { ...published.state, results: { 'x.change': A, 'y.change': B } } }

  assert.equal(itemLines({ items: ITEMS }, dir, [record], () => [], { item: 'df-3' })[0], `[x] df-3 The status of a project - done; last ${work.id}, ${B}`)
})

test('an Item is done when a Work naming it was merged into dev; an unmerged or failed publish does not', async () => {
  const dir = repository()
  const { controller, table, task, admit } = setup()
  const status = await readStatus(dir)
  const dropGoals = doneWork('df-1', dir)
  const line = () => itemLines(status, dir, controller.list(), () => [], { item: 'df-3' })[0]
  const work = await admit(task(dir, 'df-3'))
  await table.put(work.id, merged(work, false))
  assert.match(line()!, /^\[ \] df-3 .* - todo: nobody$/)
  await table.put(work.id, merged(work, true, 'failed'))
  assert.match(line()!, /^\[ \] df-3 /)
  await table.put(work.id, merged(work, true))
  assert.equal(line(), `[x] df-3 The status of a project - done; last ${work.id}, ${CHANGE}`)
  assert.deepEqual(
    itemLines(status, dir, [dropGoals, ...controller.list()], () => [], { state: 'done' }).map((l) => l.slice(0, 8)),
    ['[x] df-1', '[x] df-3'],
  )
  // Merged for another Item or repository: not done.
  assert.match(itemLines(status, dir, controller.list(), () => [], { item: 'df-4' })[0]!, /todo: nobody/)
})

test("the takeover context opens with the Item's line and marks an earlier Work that changed nothing", async () => {
  const dir = repository()
  const { table, specs, task, admit } = setup()
  const first = await admit(task(dir, 'df-3', 'make it'))
  const events: WorkEvent[] = [
    ...first.events,
    {
      type: 'dispatched',
      seq: 1,
      at: '2026-11-09T01:00:00.000Z',
      stepId: 'task',
      attemptId: 'a:1',
      executor: 'worker',
      capability: 'code-write',
      selected: 'fake/claude',
      candidates: [],
      inputs: {},
    },
    {
      type: 'observed',
      seq: 2,
      at: '2026-11-09T01:01:00.000Z',
      stepId: 'task',
      attemptId: 'a:1',
      status: 'failed',
      outputs: {},
      reason: 'the working tree is the same as the base commit abcdef0',
      usage: { state: 'unknown' },
      failure: { kind: 'no-change' },
    },
    { type: 'terminal', seq: 3, at: '2026-11-09T01:05:00.000Z', outcome: 'failed', reason: 'step task failed', results: {} },
  ]
  await table.put(first.id, { ...first, events, state: fold(['task'], events) })
  const second = await admit(task(dir, 'df-3', 'again'))
  const note = specs.tasks.get(second.state.input!)!.note!
  assert.match(note, /^\[ \] df-3 The status of a project - todo: nobody\n/, "opens with the Item's line")
  assert.match(note, new RegExp(`- ${first.id} failed[^\\n]*\\n(  Task[^\\n]*\\n)?  changed nothing`))
})

test('a session can claim an Item before it submits a Work: status shows who and since when, and a Work for the Item takes the claim over', async () => {
  const dir = repository()
  const { controller, task, admit, itemGate } = setup()
  const status = await readStatus(dir)
  const line = () => itemLines(status, dir, controller.list(), () => [], { item: 'df-3' }, itemGate.claims())[0]
  const claimed = await itemGate.claim(dir, 'df-3', { type: 'agent', operatorId: 'session-a' })
  assert.equal(claimed.who, 'session-a')
  assert.equal(line(), `[ ] df-3 The status of a project - doing: claimed by session-a since ${claimed.at}; idle since ${claimed.at}`)
  assert.deepEqual(itemLines(status, dir, controller.list(), () => [], { state: 'doing' }, itemGate.claims()).length, 1)
  assert.match(itemLines(status, dir, controller.list(), () => [], { item: 'df-4' }, itemGate.claims())[0]!, /todo: nobody/)

  // The same session claims again; another one is refused, naming the first, unless it forces.
  await itemGate.claim(dir, 'df-3', { type: 'agent', operatorId: 'session-a' })
  await assert.rejects(
    itemGate.claim(dir, 'df-3', { type: 'agent', operatorId: 'session-b' }),
    (error: Error) => error.message.includes('session-a') && error.message.includes('force'),
  )
  assert.equal((await itemGate.claim(dir, 'df-3', { type: 'agent', operatorId: 'session-b' }, true)).who, 'session-b')

  // A Work submitted for the Item takes the claim over: the line shows the Work, not the claim.
  const work = await admit(task(dir, 'df-3'))
  assert.deepEqual(itemGate.claims(), [])
  assert.equal(
    line(),
    `[ ] df-3 The status of a project - doing: ${work.id} admitted, not running since ${work.events[0]!.at}; idle since ${work.events.at(-1)!.at}`,
  )
  // An Item with a running Work cannot be claimed.
  await assert.rejects(itemGate.claim(dir, 'df-3', { type: 'agent', operatorId: 'session-a' }), (error: Error) => error.message.includes(work.id))
})

test('an Item whose Work ended Satisfied is done, says "satisfied" and names the evidence', () => {
  const dir = '/project'
  const at = '2026-11-14T01:00:00.000Z'
  const V = id('satisfied verdict')
  const T = id('the tests')
  const events: WorkEvent[] = [
    { type: 'admitted', seq: 0, at, caller, specId: id('develop spec'), source: { kind: 'workflow-file' }, item: { id: 'df-3', repository: dir } },
    {
      type: 'dispatched',
      seq: 1,
      at,
      stepId: 'implement',
      attemptId: 'a:1',
      executor: 'worker',
      capability: 'code-write',
      selected: 'fake/claude',
      candidates: [],
      inputs: {},
    },
    {
      type: 'observed',
      seq: 2,
      at,
      stepId: 'implement',
      attemptId: 'a:1',
      status: 'succeeded',
      outputs: { change: CHANGE, satisfied: T },
      usage: { state: 'unknown' },
    },
    { type: 'skipped', seq: 3, at, stepId: 'publish', reason: 'implement wrote satisfied' },
    {
      type: 'verified',
      seq: 4,
      at,
      stepId: 'satisfied-check',
      attemptId: 'a:2',
      subject: id('task'),
      criteria: 'satisfied-tests-v1',
      verdict: 'pass',
      reason: 'the tests passed',
      verdictId: V,
      evidence: [id('run')],
    },
    {
      type: 'terminal',
      seq: 5,
      at,
      outcome: 'succeeded',
      reason: 'satisfied',
      result: 'satisfied',
      results: { 'implement.change': CHANGE, 'implement.satisfied': T, 'satisfied-check.verdict': V },
    },
  ]
  const record: WorkRecord = { id: 'work:satisfied', events, state: fold(['implement', 'satisfied-check', 'publish'], events) }
  assert.equal(record.state.result, 'satisfied')
  assert.equal(record.state.steps.publish!.state, 'skipped')
  const line = () => itemLines({ items: ITEMS }, dir, [record], () => [], { item: 'df-3' })[0]
  assert.equal(line(), `[x] df-3 The status of a project - done, satisfied; last work:satisfied, ${V}`)
  assert.deepEqual(itemLines({ items: ITEMS }, dir, [record], () => [], { state: 'done', item: 'df-3' }).length, 1)
  // A Work that succeeded without the result is not done by itself.
  const plain: WorkRecord = { ...record, state: { ...record.state, result: undefined } }
  assert.match(itemLines({ items: ITEMS }, dir, [plain], () => [], { item: 'df-3' })[0]!, /^\[ \] df-3 .* - todo: nobody$/)
})

test('i-12: done by a succeeded Work with no effect and no skipped step; not by a failed one, nor by a succeeded Work with an effect that merged nothing', () => {
  const dir = '/project'
  const ref = { id: 'df-3', repository: dir }
  const answer = (id: string) => workRecord(id, { item: ref }).dispatch('investigate').observe('investigate')
  const line = (...records: WorkRecord[]) => itemLines({ items: ITEMS }, dir, records, () => [], { item: 'df-3' })[0]!

  // (4) done, with its last succeeded Work and that Work's result Artifacts; (3) nothing to release.
  const ok = answer('work:ok')
    .finish('succeeded', { results: { 'investigate.report': CHANGE } })
    .build()
  assert.equal(line(ok), `[x] df-3 The status of a project - done; last work:ok, ${CHANGE}`)
  const chain = { items: [item('a-1', 'First'), item('a-2', 'Second', { after: ['a-1'] }), item('a-3', 'Third', { released: ['a-1'] })] }
  const a1 = workRecord('work:a1', { item: { id: 'a-1', repository: dir } })
    .dispatch('investigate')
    .observe('investigate')
    .finish()
    .build()
  assert.deepEqual(
    itemStates(chain, dir, [a1], undefined, {}, [], () => false).map((s) => [s.id, s.state, s.blocked]),
    [
      ['a-1', 'done', undefined],
      ['a-2', 'todo', undefined],
      ['a-3', 'todo', undefined],
    ],
    'no not-yet-released text, and a released: Item waits for nothing',
  )
  assert.doesNotMatch(itemLines(chain, dir, [a1], undefined, {}, [], () => false)[0]!, /not yet released/)

  // (2) failed, cancelled or held does not finish it.
  const failed = answer('work:failed').finish('failed').build()
  const cancelled = answer('work:cancelled').finish('cancelled').build()
  const held = workRecord('work:held', { item: ref })
    .finish('held', { extra: { hold: 'approval' } })
    .build()
  for (const r of [failed, cancelled, held]) assert.doesNotMatch(line(r), /^\[x\]/, r.id)

  // (1) a Work with an effect that merged nothing: merge and Satisfied decide.
  const withEffect = workRecord('work:effect', { item: ref })
    .dispatch('implement')
    .observe('implement')
    .publish('publish', { merged: false })
    .finish('succeeded')
    .build()
  assert.match(line(withEffect), /^\[ \] df-3 .*todo: nobody$/)
})

// RETIRING (i-27, i-30): the grammar of an Item line in STATUS.md.
const AFTER = (...lines: string[]) => ['Aim: x', ...lines, ''].join('\n')

test('(after: id, id) at the end of an Item line is parsed and stripped from the title; prose without the colon stays title', () => {
  const parsed = parseStatus(
    AFTER(
      '- [ ] cm-1 First',
      '- [ ] cm-2 Second (after: cm-1)',
      '- [ ] cm-3 Third, with (after: cm-1) inside and more (after:cm-1,cm-2)',
      '- [ ] cm-4 Prose (after cm-1)',
      '- [x] cm-5 Early (after: cm-1) text after',
    ),
  )
  assert.deepEqual(parsed.items, [
    { id: 'cm-1', title: 'First', done: false },
    { id: 'cm-2', title: 'Second', done: false, after: ['cm-1'] },
    { id: 'cm-3', title: 'Third, with (after: cm-1) inside and more', done: false, after: ['cm-1', 'cm-2'] },
    { id: 'cm-4', title: 'Prose (after cm-1)', done: false },
    { id: 'cm-5', title: 'Early (after: cm-1) text after', done: true },
  ])
  assert.deepEqual(parsed.problems, [])
})

test('an unknown id, a deleted id, a self-dependency and a cycle are problems naming them; strict mode throws on any problem', () => {
  const unknown = parseStatus(AFTER('- [ ] cm-1 One (after: cm-9, cm-2)', '- [ ] cm-2 Two'))
  assert.equal(unknown.problems.length, 1)
  assert.match(unknown.problems[0]!, /^line 2: .*cm-1.*unknown id cm-9/)
  const two = parseStatus(AFTER('- [ ] cm-2 Two (after: cm-3)', '- [ ] cm-3 Three (after: cm-2)'))
  assert.deepEqual(two.problems, ['cycle: cm-2 -> cm-3 -> cm-2'])
  const three = parseStatus(AFTER('- [ ] cm-1 A (after: cm-3)', '- [ ] cm-2 B (after: cm-1)', '- [ ] cm-3 C (after: cm-2)', '- [ ] cm-4 D (after: cm-3)'))
  assert.deepEqual(three.problems, ['cycle: cm-1 -> cm-3 -> cm-2 -> cm-1'])
  assert.deepEqual(parseStatus(AFTER('- [ ] cm-1 A (after: cm-1)')).problems, ['cycle: cm-1 -> cm-1'])
  assert.deepEqual(parseStatus(AFTER('- [ ] cm-1 A (after: )')).problems.length, 1)

  assert.deepEqual(parseStatus(AFTER('- [ ] cm-1 A', '- [ ] cm-2 B (after: cm-1)'), { strict: true }).items.length, 2)
  assert.throws(() => parseStatus(AFTER('- [ ] cm-1 A (after: cm-9)'), { strict: true }), /unknown id cm-9/)
  assert.throws(() => parseStatus(AFTER('- [ ] cm-2 B (after: cm-3)', '- [ ] cm-3 C (after: cm-2)'), { strict: true }), /cycle: cm-2 -> cm-3 -> cm-2/)
  assert.throws(() => parseStatus(AFTER('- [ ] cm-1 A', '- bad line'), { strict: true }), /line 3/)
  assert.throws(() => parseStatus('- [ ] cm-1 A', { strict: true }), /no Aim/)
})

test('a Blocked Item is shown as todo (blocked by ...), derived from what is done; a cycle shows blocked: cycle', () => {
  const dir = '/p'
  const lines = (status: { items: Item[] }, records: WorkRecord[] = [], filter: { state?: 'todo' | 'doing' | 'done'; item?: string } = {}) =>
    itemLines(status, dir, records, () => [], filter)
  const status = {
    items: [
      item('cm-1', 'Done'),
      item('cm-2', 'Open'),
      item('cm-3', 'Ready', { after: ['cm-1'] }),
      item('cm-4', 'Blocked', { after: ['cm-1', 'cm-2'] }),
      item('cm-5', 'Two', { after: ['cm-2', 'cm-4'] }),
      item('cm-6', 'Unknown', { after: ['cm-99'] }),
      item('cm-7', 'Loop a', { after: ['cm-8'] }),
      item('cm-8', 'Loop b', { after: ['cm-7'] }),
      item('cm-9', 'Behind', { after: ['cm-7'] }),
    ],
  }
  const first = doneWork('cm-1', dir)
  assert.deepEqual(lines(status, [first]), [
    `[x] cm-1 Done - done; last ${first.id}, ${DONE_ARTIFACT}`,
    '[ ] cm-2 Open - todo: nobody',
    '[ ] cm-3 Ready - todo: nobody',
    '[ ] cm-4 Blocked - todo (blocked by cm-2)',
    '[ ] cm-5 Two - todo (blocked by cm-2, cm-4)',
    '[ ] cm-6 Unknown - todo (blocked by cm-99)',
    '[ ] cm-7 Loop a - todo (blocked: cycle)',
    '[ ] cm-8 Loop b - todo (blocked: cycle)',
    '[ ] cm-9 Behind - todo (blocked by cm-7)',
  ])
  assert.equal(lines(status, [first], { state: 'todo' }).length, 8, 'no fourth state: Blocked Items are todo')
  // Done as status defines it: a merged Work unblocks, being in the running release is not required.
  const merged = mergedWork('work:m', { at: '2026-11-11T00:00:00.000Z', item: { id: 'cm-2', repository: dir }, mergeCommit: 'd'.repeat(40) })
  const after = lines(status, [first, merged])
  assert.match(after[1]!, /^\[x\] cm-2 Open - done/)
  assert.equal(after[3], '[ ] cm-4 Blocked - todo: nobody')
  assert.equal(after[4], '[ ] cm-5 Two - todo (blocked by cm-4)')
  // A deleted Item is never done: its dependants stay Blocked.
  assert.equal(lines({ items: [item('cm-4', 'Blocked', { after: ['cm-2'] })] })[0], '[ ] cm-4 Blocked - todo (blocked by cm-2)')
  // Title text that looks like a marker is only title text.
  assert.equal(lines({ items: [item('df-13', 'Routing (after df-14)')] })[0], '[ ] df-13 Routing (after df-14) - todo: nobody')
})

test('admitting a Work for a Blocked Item is refused naming what blocks it, unless force; a Ready Item is not affected', async () => {
  const dir = repository([
    item('cm-1', 'First'),
    item('cm-2', 'Second', { after: ['cm-1'] }),
    item('cm-3', 'Loop', { after: ['cm-4'] }),
    item('cm-4', 'Loop', { after: ['cm-3'] }),
    item('cm-5', 'Third', { after: ['cm-6'] }),
  ])
  const { task, admit } = setup()
  await assert.rejects(
    admit(task(dir, 'cm-2')),
    (error: Error) => /blocked by cm-1/.test(error.message) && error.message.includes('force') && !error.message.includes('\n'),
  )
  await assert.rejects(admit(task(dir, 'cm-3')), /blocked: cycle/)
  await assert.rejects(admit(task(dir, 'cm-5')), /blocked by cm-6/)
  assert.equal((await admit(task(dir, 'cm-2'), true)).state.status, 'running')
  assert.equal((await admit(task(dir, 'cm-1'))).state.status, 'running')
})

// RETIRING (i-27, i-30): the grammar of an Item line in STATUS.md.
test('in-2: an Item line may end with (intent: <12 hex>) beside (after: ...), in either order, once each', () => {
  const hex = 'abc123def456'
  const parsed = parseStatus(
    AFTER(
      '- [ ] a-1 One',
      `- [ ] a-2 Two (intent: ${hex})`,
      `- [ ] a-3 Three (after: a-1) (intent: ${hex})`,
      `- [ ] a-4 Four (intent: ${hex}) (after: a-1, a-2)`,
    ),
  )
  assert.deepEqual(parsed.problems, [])
  assert.deepEqual(parsed.items, [
    { id: 'a-1', title: 'One', done: false },
    { id: 'a-2', title: 'Two', done: false, intent: hex },
    { id: 'a-3', title: 'Three', done: false, after: ['a-1'], intent: hex },
    { id: 'a-4', title: 'Four', done: false, after: ['a-1', 'a-2'], intent: hex },
  ])
  for (const bad of ['ABC123DEF456', 'abc123', 'abc123def4567', 'sha256:abc123def456', '']) {
    assert.ok(
      parseStatus(AFTER(`- [ ] a-1 One (intent: ${bad})`)).problems.some((p) => /^line 2: .*intent/.test(p)),
      bad,
    )
  }
  assert.ok(parseStatus(AFTER(`- [ ] a-1 One (intent: ${hex}) (intent: ${hex})`)).problems.some((p) => /intent/.test(p)))
  assert.ok(parseStatus(AFTER('- [ ] a-1 One', '- [ ] a-2 Two (after: a-1) (after: a-1)', '')).problems.some((p) => /after/.test(p)))
  // Without the colon it is title text, as for after.
  assert.equal(parseStatus(AFTER('- [ ] a-1 One (intent 123)')).items[0]!.title, 'One (intent 123)')
})

test('in-2: status shows `intent: <prefix>` for an Item that has one, and nothing for an Item without', () => {
  const status = { items: [item('a-1', 'One'), item('a-2', 'Two', { after: ['a-1'], intent: 'abc123def456' })] }
  assert.deepEqual(itemLines(status, undefined, []), ['[ ] a-1 One - todo: nobody', '[ ] a-2 Two (intent: abc123def456) - todo (blocked by a-1)'])
})

test('admitting a Work whose Task names an Item needs a readable STATUS.md with a line for it, unless force; no Item, no check', async () => {
  const dir = repository()
  const { task, admit } = setup()
  const gone = realpathSync(mkdtempSync(join(tmpdir(), 'system-nogit-')))
  await assert.rejects(
    admit(task(gone, 'df-3')),
    (error: Error) => error.message.includes(`STATUS.md of ${gone} could not be read`) && error.message.includes('force') && !error.message.includes('\n'),
  )
  assert.equal((await admit(task(gone, 'df-3'), true)).state.status, 'running')
  await assert.rejects(
    admit(task(dir, 'df-9')),
    (error: Error) => /df-9 has no line in STATUS\.md on dev/.test(error.message) && error.message.includes('force'),
  )
  assert.equal((await admit(task(dir, 'df-9'), true)).state.status, 'running')
  assert.equal((await admit(task(gone))).state.status, 'running')
  assert.equal((await admit(task(dir, 'df-4'))).state.status, 'running')
})

test('a Work waiting on quota shows the wait and its reset from the record alone', async () => {
  const dir = repository()
  const { controller, task, admit } = setup()
  const status = await readStatus(dir)
  const work = await admit(task(dir, 'df-3'))
  const waiting = (resetsAt?: string) => {
    const record = controller.get(work.id)!
    const events = [
      ...record.events,
      { type: 'waiting', seq: 1, at: '2026-11-10T00:00:05.000Z', stepId: 'task', cause: 'quota', ...(resetsAt ? { resetsAt } : {}) } as WorkEvent,
    ]
    return [{ ...record, events, state: fold(Object.keys(record.state.steps), events) }]
  }
  const line = (records: WorkRecord[]) => itemLines(status, dir, records, () => [], { item: 'df-3' })[0]
  assert.match(line(waiting('2026-11-10T05:00:00.000Z'))!, /doing: .* step task since .*; quota wait until 2026-11-10T05:00:00\.000Z$/)
  assert.match(line(waiting())!, /; quota wait, reset unknown$/)
  assert.doesNotMatch(line(waiting())!, /idle/, 'a quota wait is a wait')
  const cpu = () => {
    const record = controller.get(work.id)!
    const events = [
      ...record.events,
      { type: 'waiting', seq: 1, at: '2026-11-10T00:00:05.000Z', stepId: 'task', cause: 'cpu', reason: 'cpu pressure 45%' } as WorkEvent,
    ]
    return [{ ...record, events, state: fold(Object.keys(record.state.steps), events) }]
  }
  assert.match(line(cpu())!, /; cpu pressure 45%$/)
  assert.doesNotMatch(line(cpu())!, /idle/, 'a wait on CPU pressure is a wait')
})

test('idle: a claimed Item with no Work, or a Work that neither runs nor waits, says idle since; a running, waiting or held Work does not', async () => {
  const dir = repository()
  const { controller, task, admit, hold, itemGate } = setup()
  const status = await readStatus(dir)
  const line = (live: (id: string) => LiveAttempt[]) => itemLines(status, dir, controller.list(), live, { item: 'df-3' }, itemGate.claims())[0]!
  const claimed = await itemGate.claim(dir, 'df-3', { type: 'agent', operatorId: 'session-a' })
  assert.match(
    line(() => []),
    new RegExp(`claimed by session-a since ${claimed.at}; idle since ${claimed.at}$`),
  )
  assert.equal(itemGate.claims().length, 1, 'report only: the Claim is kept')

  const release = hold()
  const work = await admit(task(dir, 'df-3'))
  const attempt = (extra: Partial<LiveAttempt>): LiveAttempt => ({
    stepId: 'task',
    attemptId: 'a1',
    worker: 'fake/claude',
    startedAt: work.events[0]!.at,
    lastActivityAt: work.events[0]!.at,
    elapsedSeconds: 0,
    quietSeconds: 0,
    stalled: false,
    ...extra,
  })
  assert.match(
    line(() => []),
    /idle since /,
  )
  assert.doesNotMatch(
    line(() => [attempt({})]),
    /idle/,
  )
  assert.doesNotMatch(
    line(() => [attempt({ attemptId: '', waiting: 'quota' })]),
    /idle/,
  )
  assert.doesNotMatch(
    line(() => [attempt({ attemptId: '', waiting: 'a check slot' })]),
    /idle/,
  )
  assert.doesNotMatch(
    itemLines(status, dir, controller.list(), undefined, { item: 'df-3' }, itemGate.claims())[0]!,
    /idle/,
    'without live data nothing is known',
  )
  release()
  await controller.run(work.id)
})

test('idle: a held Work awaits a human and is not reported idle', async () => {
  const dir = repository()
  const { controller, task, admit } = setup()
  const status = await readStatus(dir)
  const work = await admit(task(dir, 'df-3'))
  const record = controller.get(work.id)!
  const held = { ...record, state: { ...record.state, status: 'held' as const, reason: 'needs a human' } }
  const text = itemLines(status, dir, [held], () => [], { item: 'df-3' })[0]!
  assert.match(text, /held: needs a human/)
  assert.doesNotMatch(text, /idle/)
})

test('readyCount counts todo Items that are not Blocked, not done and not doing', () => {
  const status = {
    items: [
      item('a-1', 'Ready one'),
      item('a-2', 'Ready two'),
      item('a-3', 'Blocked', { after: ['a-1'] }),
      item('a-4', 'Done'),
      item('a-5', 'Cycle x', { after: ['a-6'] }),
      item('a-6', 'Cycle y', { after: ['a-5'] }),
    ],
  }
  assert.equal(readyCount(status, '/r', [doneWork('a-4', '/r')]), 2)
})

test('readyCount does not count an Item a session has claimed', () => {
  const status = { items: [item('a-1', 'One'), item('a-2', 'Two')] }
  assert.equal(readyCount(status, '/r', [], [{ repository: '/r', item: 'a-1', who: 'tan', at: '2026-01-01T00:00:00.000Z' }]), 1)
})

test("pass-7: readyCount leaves out an Item with two recent failed Works of its own, but not old or Outside failures, and counts a Scheduled session's claim", async () => {
  const dir = repository()
  const { table, task, admit } = setup()
  const status = await readStatus(dir)
  const dropGoals = doneWork('df-1', dir)
  const fail = async (reason: string, at: string) => {
    const w = await admit(task(dir, 'df-3', reason))
    const events: WorkEvent[] = [
      ...w.events.map((e, i) => (i === 0 ? { ...e, at } : e)),
      {
        type: 'dispatched',
        seq: 1,
        at,
        stepId: 'task',
        attemptId: `a:${reason}`,
        executor: 'worker',
        capability: 'code-write',
        selected: 'fake/claude',
        candidates: [],
        inputs: {},
      },
      {
        type: 'observed',
        seq: 2,
        at,
        stepId: 'task',
        attemptId: `a:${reason}`,
        status: 'failed',
        outputs: {},
        reason,
        usage: { state: 'unknown' },
        ...(reason.includes('credits')
          ? { failure: { kind: 'quota' } }
          : reason.includes('timed out')
            ? { failure: { kind: 'timeout' } }
            : { failure: { kind: 'check', check: 'unit' } }),
      },
      { type: 'terminal', seq: 3, at, outcome: 'failed', reason: 'step task failed', results: {} },
    ] as WorkEvent[]
    const record = { ...w, events, state: fold(['task'], events) }
    await table.put(w.id, record)
    return record
  }
  const now = new Date().toISOString()
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString()
  const recent = [await fail('the change is wrong', now), await fail('still wrong', now)]
  assert.equal(readyCount(status, dir, [dropGoals, ...recent]), 1, 'df-4 only: df-3 has two recent failures')
  assert.equal(readyCount(status, dir, [dropGoals, await fail('wrong before', old), await fail('wrong earlier', old)]), 2, 'old failures do not count')
  assert.equal(
    readyCount(status, dir, [dropGoals, await fail('Your workspace is out of credits', now), await fail('timed out after 600s', now)]),
    2,
    'Outside failures do not count',
  )
  assert.equal(
    readyCount(status, dir, [dropGoals, ...recent], [{ repository: dir, item: 'df-4', who: 'scheduled/daily', at: now }]),
    1,
    'a Scheduled claim is Ready (df-4 counted), df-3 stays skipped',
  )
  assert.equal(readyCount(status, dir, [dropGoals], [{ repository: dir, item: 'df-4', who: 'tan', at: now }]), 1)
})

// RETIRING (i-27, i-30): the grammar of an Item line in STATUS.md.
test('sch-1: an Item line may end with (workflow: <name>) beside (after: ...) and (intent: ...), once each, and status shows it', () => {
  const hex = 'abc123def456'
  const parsed = parseStatus(
    AFTER(
      '- [ ] a-1 One (workflow: research)',
      `- [ ] a-2 Two (after: a-1) (workflow: maintain) (intent: ${hex})`,
      `- [ ] a-3 Three (intent: ${hex}) (workflow: plan)`,
    ),
  )
  assert.deepEqual(parsed.problems, [])
  assert.deepEqual(parsed.items, [
    { id: 'a-1', title: 'One', done: false, workflow: 'research' },
    { id: 'a-2', title: 'Two', done: false, after: ['a-1'], intent: hex, workflow: 'maintain' },
    { id: 'a-3', title: 'Three', done: false, intent: hex, workflow: 'plan' },
  ])
  for (const bad of ['', 'bad/name', 'develop.yaml', 'has space']) {
    assert.ok(
      parseStatus(AFTER(`- [ ] a-1 One (workflow: ${bad})`)).problems.some((p) => /^line 2: .*workflow/.test(p)),
      bad,
    )
  }
  assert.ok(parseStatus(AFTER('- [ ] a-1 One (workflow: research) (workflow: maintain)')).problems.some((p) => /workflow/.test(p)))
})

test('sch-1: status shows the intent and the workflow of an Item beside what blocks it', () => {
  const hex = 'abc123def456'
  const status = { items: [item('a-1', 'One', { workflow: 'research' }), item('a-2', 'Two', { after: ['a-1'], workflow: 'maintain', intent: hex })] }
  assert.deepEqual(itemLines(status, undefined, [], undefined, { item: 'a-2' }), [`[ ] a-2 Two (intent: ${hex}) (workflow: maintain) - todo (blocked by a-1)`])
})

// RETIRING (i-27, i-30): the grammar of an Item line in STATUS.md.
test('ckt-7: an Item line may end with (branch: m/<name>); any other branch name is a problem, and status shows the branch', () => {
  const parsed = parseStatus(AFTER('- [ ] a-1 One (branch: m/demo)', '- [ ] a-2 Two (after: a-1) (workflow: maintain) (branch: m/v-2)'))
  assert.deepEqual(parsed.problems, [])
  assert.deepEqual(parsed.items, [
    { id: 'a-1', title: 'One', done: false, branch: 'm/demo' },
    { id: 'a-2', title: 'Two', done: false, after: ['a-1'], workflow: 'maintain', branch: 'm/v-2' },
  ])
  for (const bad of ['', 'dev', 'main', 'm/', 'm/a/b', 'x/demo', 'm/Has Space', 'm/-x']) {
    assert.ok(
      parseStatus(AFTER(`- [ ] a-1 One (branch: ${bad})`)).problems.some((p) => /^line 2: .*branch/.test(p)),
      bad,
    )
  }
  assert.ok(parseStatus(AFTER('- [ ] a-1 One (branch: m/a) (branch: m/b)')).problems.some((p) => /branch/.test(p)))
})

test('ckt-7: status shows the branch of an Item beside what blocks it', () => {
  const status = { items: [item('a-1', 'One', { branch: 'm/demo' }), item('a-2', 'Two', { after: ['a-1'], workflow: 'maintain', branch: 'm/v-2' })] }
  assert.deepEqual(itemLines(status, undefined, [], undefined, { item: 'a-2' }), ['[ ] a-2 Two (workflow: maintain) (branch: m/v-2) - todo (blocked by a-1)'])
})

// RETIRING (i-27, i-30): the grammar of an Item line in STATUS.md.
test('relmark-1: (released: id, ...) parses beside (after: ...), checks unknown ids and cycles, and blocks until done and in the running release', () => {
  const dir = '/project'
  const hex = 'abc123def456'
  const parsed = parseStatus(AFTER('- [ ] a-1 First', `- [ ] a-2 Second (released: a-1) (intent: ${hex})`, '- [ ] a-3 Third (after: a-1) (released: a-2)'))
  assert.deepEqual(parsed.problems, [])
  assert.deepEqual(parsed.items, [
    { id: 'a-1', title: 'First', done: false },
    { id: 'a-2', title: 'Second', done: false, released: ['a-1'], intent: hex },
    { id: 'a-3', title: 'Third', done: false, after: ['a-1'], released: ['a-2'] },
  ])
  assert.ok(parseStatus(AFTER('- [ ] a-1 One (released: a-9)')).problems.some((p) => /unknown id a-9/.test(p)))
  assert.ok(parseStatus(AFTER('- [ ] a-1 One (released: )')).problems.some((p) => /released/.test(p)))
  assert.ok(parseStatus(AFTER('- [ ] a-1 One', '- [ ] a-2 Two (released: a-1) (released: a-1)')).problems.some((p) => /released/.test(p)))
  assert.deepEqual(parseStatus(AFTER('- [ ] a-1 One (released: a-2)', '- [ ] a-2 Two (after: a-1)')).problems, ['cycle: a-1 -> a-2 -> a-1'])
})

test('relmark-1: an Item with (released: id, ...) waits until that Item is done and in the running release', () => {
  const dir = '/project'
  const hex = 'abc123def456'
  const parsed = {
    items: [item('a-1', 'First'), item('a-2', 'Second', { released: ['a-1'], intent: hex }), item('a-3', 'Third', { after: ['a-1'], released: ['a-2'] })],
  }
  const mergeCommit = 'a'.repeat(40)
  const mergedA1 = mergedWork('work:a1', { at: '2026-11-30T00:00:00.000Z', item: { id: 'a-1', repository: dir }, mergeCommit })

  // While a-1 is open, a-2 is blocked until released: a-1
  assert.deepEqual(
    itemLines(parsed, dir, [], undefined, { item: 'a-2' }, [], () => false),
    [`[ ] a-2 Second (intent: ${hex}) - todo (blocked until released: a-1)`],
  )
  // Both after and released open on a-3
  assert.deepEqual(
    itemLines(parsed, dir, [], undefined, { item: 'a-3' }, [], () => false),
    ['[ ] a-3 Third - todo (blocked by a-1; until released: a-2)'],
  )
  // Once a-1 is merged into dev, but NOT yet in the running release: a-2 stays Blocked and readyCount is 0
  assert.deepEqual(
    itemLines(parsed, dir, [mergedA1], undefined, { item: 'a-2' }, [], (c) => c !== mergeCommit),
    [`[ ] a-2 Second (intent: ${hex}) - todo (blocked until released: a-1)`],
  )
  assert.equal(
    readyCount(parsed, dir, [mergedA1], [], (c) => c !== mergeCommit),
    0,
  )
  // Once the running release holds a-1's merge commit: a-2 is Ready and readyCount is 1
  assert.deepEqual(
    itemLines(parsed, dir, [mergedA1], undefined, { item: 'a-2' }, [], (c) => c === mergeCommit),
    [`[ ] a-2 Second (intent: ${hex}) - todo: nobody`],
  )
  assert.equal(
    readyCount(parsed, dir, [mergedA1], [], (c) => c === mergeCommit),
    1,
  )
})

// RETIRING (i-27): an Item ticked by hand is `done` of the parsed line only; an Item file has no such field.
test('relmark-1: an Item ticked by hand with no merged Work is not taken as released (wf-4 ran on 2026-12-02 while wf-1 was only on m/plugins)', () => {
  const dir = '/project'
  const parsed = { items: [item('a-1', 'First', { done: true }), item('a-2', 'Second', { released: ['a-1'] })] }
  assert.deepEqual(
    itemLines(parsed, dir, [], undefined, { item: 'a-2' }, [], () => true),
    ['[ ] a-2 Second - todo (blocked until released: a-1)'],
  )
  assert.equal(
    readyCount(parsed, dir, [], [], () => true),
    0,
  )
})

test('itemStates gives each Item as data: state, blocked reason, claim, and the same line as itemLines', () => {
  const parsed = { items: [item('a-1', 'One'), item('a-2', 'Two', { after: ['a-3'] }), item('a-3', 'Three'), item('a-4', 'Four')] }
  const claims = [{ repository: '/r', item: 'a-4', who: 'scheduled/pass', at: '2026-12-02T00:00:00.000Z' }]
  const records = [doneWork('a-1', '/r')]
  const states = itemStates(parsed, '/r', records, undefined, {}, claims)
  assert.deepEqual(
    states.map((s) => ({ id: s.id, state: s.state, blocked: s.blocked, claimedBy: s.claimedBy, since: s.since, listed: s.listed })),
    [
      { id: 'a-1', state: 'done', blocked: undefined, claimedBy: undefined, since: undefined, listed: true },
      { id: 'a-2', state: 'todo', blocked: 'blocked by a-3', claimedBy: undefined, since: undefined, listed: true },
      { id: 'a-3', state: 'todo', blocked: undefined, claimedBy: undefined, since: undefined, listed: true },
      { id: 'a-4', state: 'doing', blocked: undefined, claimedBy: 'scheduled/pass', since: '2026-12-02T00:00:00.000Z', listed: true },
    ],
  )
  assert.deepEqual(
    states.map((s) => s.line),
    itemLines(parsed, '/r', records, undefined, {}, claims),
  )
  assert.equal(readyCount(parsed, '/r', records), 2)
})

test('the two-failed-Works rule is one rule: a Work with a failure of the change counts even when its last failure is Outside', async () => {
  const dir = repository()
  const { table, task, admit } = setup()
  const status = await readStatus(dir)
  const now = new Date().toISOString()
  const fail = async (label: string, failures: { kind: string; check?: string }[]) => {
    const w = await admit(task(dir, 'df-3', label))
    const events = [
      ...w.events.map((e, i) => (i === 0 ? { ...e, at: now } : e)),
      ...failures.map((failure, i) => ({
        type: 'observed',
        seq: i + 1,
        at: now,
        stepId: 'task',
        attemptId: `a:${label}:${i}`,
        status: 'failed',
        outputs: {},
        reason: label,
        usage: { state: 'unknown' },
        failure,
      })),
      { type: 'terminal', seq: failures.length + 1, at: now, outcome: 'failed', reason: 'step task failed', results: {} },
    ] as WorkEvent[]
    const record = { ...w, events, state: fold(['task'], events) }
    await table.put(w.id, record)
    return record
  }
  const mixed = [
    await fail('one', [{ kind: 'check', check: 'unit' }, { kind: 'quota' }]),
    await fail('two', [{ kind: 'check', check: 'unit' }, { kind: 'quota' }]),
  ]
  assert.equal(isChangeFailure(mixed[0]!), true)
  assert.equal(countedFailedWorks(mixed, Date.now()).length, 2)
  assert.equal(readyCount(status, dir, [doneWork('df-1', dir), ...mixed]), 1, 'df-4 only: both Works failed for the change at least once')
})
