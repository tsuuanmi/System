/** The MCP server as a child process on stdio, against a fake Host on a real socket in a temporary home. */
import assert from 'node:assert/strict'
import { execFile, fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError, operationNames, operations, perform, readOnlyOperations, readOnlySession, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { until } from '../../host/tests/support/wait.ts'
import type { ServerContext } from '@modelcontextprotocol/server'
import { waits } from '../src/wait.ts'
import { connect, ENTRY, post, type Client } from './support/client.ts'

const SHA = 'a'.repeat(40)
const base = { repository: '/repo', commit: SHA, tree: SHA }
/** Names of operations there are not, which no instruction and no tool may send a client to. */
const NO_TOOL = /evolution|research[._ ](?:findings|insights|record)\b/

const handlers = {
  'work.submit': () => ({ work: 'work:1', status: 'running', base, key: 'k', duplicate: false }),
  'work.list': () => ({ works: [] }),
} as Partial<Handlers> as Handlers

/** The numbered steps of a research in the instructions, each as the tools it names. */
const steps = (instructions: string) => (instructions.match(/^\d\. .+$/gm) ?? []).map((line) => line.match(/\b[a-z]+_[a-z]+\b/g) ?? line)
const RESEARCH = [['research_list'], ['project_list', 'project_add', 'topic_add'], ['work_submit'], ['work_wait'], ['research_show']]
/** The mark is the last step, and the only one behind what the operator is told. */
const MARK = [['research_change']]
const TELL = /^6\. Tell the operator what was concluded and what was not found/
const RESEARCH_FIELDS =
  /research and investigate require title, goal, decides \(what the answer would change\) and evidence \(what counts as an answer: one text, points as \(1\), \(2\)\)/

/** A Host of a temporary home; `reached` takes the name of each operation that gets to it. */
async function withHost(t: TestContext, reached: unknown[] = []): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), 'system-mcp-'))
  const served = await serve(
    socketPath(home),
    (name, params, _signal, machine) => (reached.push(machine === undefined ? name : [name, machine]), perform(handlers, name, params)),
  )
  t.after(async () => {
    await served.close()
    rmSync(home, { recursive: true, force: true })
  })
  return home
}

test('initialize tells the client when to use System, which Workflow takes which work and how to read a Work, and tools/list describes every operation from the table', async (t) => {
  const c = await connect(t, await withHost(t))
  assert.equal(c.initialized.serverInfo.name, 'system')
  for (const phrase of [
    'work_wait',
    'work_show',
    'work_submit',
    'artifact_read',
    'unverified',
    'says "not connected", ask again',
    'system <operation>',
    'asks how System is doing, call status first',
    'no candidate and no Check',
    'result names the Artifact',
    'a criterion verdict (met, not-met, unknown) for each acceptance criterion it names: the reader’s statement, not the Check Verdict; it decides no merge',
    'work_wait may become a task: go on, its end comes. Else give it a limit, or run system work wait --work <id> in the background. Ending a wait stops no Work.',
    'Before the first Work of a session, read the skill named system, with skill_read where you lack it: how to write a Task, prove a result and when to ask the operator',
  ])
    assert.ok(c.initialized.instructions.includes(phrase), phrase)
  assert.match(c.initialized.instructions, /^Use System /, 'a client may show only the start, so the choice comes first')
  for (const workflow of operations['work.submit'].params.shape.workflow.unwrap().options)
    assert.match(c.initialized.instructions, new RegExp(`^- ${workflow}: \\S`, 'm'), `no line says which work goes to ${workflow}`)
  assert.ok(c.initialized.instructions.length <= 4096, `a client cuts instructions after 4096 characters; these have ${c.initialized.instructions.length}`)

  assert.match(
    c.initialized.instructions,
    /^Read the notes with notes_show before work, and when the operator settles something that stays true, keep it with notes_add, in their words, never a secret\.$/m,
  )
  assert.match(c.initialized.instructions, RESEARCH_FIELDS)
  const [tell, ...mark] = steps(c.initialized.instructions).slice(RESEARCH.length)
  assert.deepEqual(steps(c.initialized.instructions).slice(0, RESEARCH.length), RESEARCH)
  assert.match(String(tell), TELL)
  assert.deepEqual(mark, MARK)

  const { tools } = (await c.rpc('tools/list')).result
  assert.equal(tools.length, operationNames.length)
  assert.doesNotMatch(JSON.stringify([c.initialized.instructions, tools]), NO_TOOL)
  for (const name of operationNames) {
    const tool = tools.find((candidate: any) => candidate.name === name.replace('.', '_'))
    assert.equal(tool.description, operations[name].summary)
    assert.equal(tool.annotations.readOnlyHint, operations[name].read, name)
    assert.ok(tool.outputSchema, name)
  }
  assert.match(tools.find((tool: any) => tool.name === 'status').description, /lastAt is before host\.servingSince .*not as repaired/)
  const submit = tools.find((tool: any) => tool.name === 'work_submit')
  assert.deepEqual(Object.keys(submit.inputSchema.properties).sort(), [
    'item',
    'key',
    'project',
    'ref',
    'replay',
    'reports',
    'repository',
    'task',
    'tier',
    'topic',
    'workflow',
  ])
  assert.deepEqual(submit.inputSchema.required.sort(), ['task'])
  assert.match(
    submit.inputSchema.properties.task.description,
    /for research and investigate: [^;]*evidence \(what counts as an answer: one text, points as \(1\), \(2\)\);/,
  )
  for (const workflow of operations['work.submit'].params.shape.workflow.unwrap().options) {
    const file = readFileSync(join(import.meta.dirname, `../../work/workflows/${workflow}.yml`), 'utf8')
    const required = [...file.matchAll(/^ {2}(\w+): \{ kind: \w+, required: true \}$/gm)].map(([, field]) => field)
    const said = submit.inputSchema.properties.task.description.match(new RegExp(`\\b${workflow}(?: and \\w+)?: ([^;.]+)`))?.[1]
    assert.deepEqual(said?.replace(/ \((?:[^()]|\([^()]*\))*\)/g, '').split(', '), required, `the required fields of ${workflow}`)
  }
  const described = (name: string) => tools.find((tool: any) => tool.name === name)
  assert.match(described('research_list').description, /Begin with a project, a topic or a word in text, and keep the default limit of 20: each result is long/)
  assert.equal(described('research_list').inputSchema.properties.limit.default, 20)
  assert.match(described('research_show').description, /^Read the answer of a research Work/)
  const { handled } = described('research_change').inputSchema.properties
  assert.match(handled.description, /findings: .*list of the Topic, were told to the operator or stand on a page; the note says where\. repository: /)
  assert.deepEqual(handled.enum, ['findings', 'repository', 'dropped', 'no'])
  for (const line of c.lines) assert.equal(JSON.parse(line).jsonrpc, '2.0', 'nothing but the protocol is written to stdout')
})

test('an answer of a newer Host reaches the client with the fields and the texts of fixed values this server does not know, and one that lacks a field or has a wrong type is an error', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-mcp-'))
  const attempt = { id: 'a', status: 'succeeded', later: { a: 1 } }
  const newer = {
    id: 'work:1',
    status: 'succeeded',
    workflow: { id: 'development', version: 1 },
    repository: '/repo',
    base: { ...base, later: 1 },
    task: 'sha256:task',
    steps: [{ id: 'implement', kind: 'worker', state: 'succeeded', attempts: [attempt] }],
    integration: { state: 'pending' },
    acceptance: 'unverified',
    events: 1,
    admittedAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    later: 'new',
  }
  const { task: _task, ...lacking } = newer
  const nested = (fields: object) => ({ ...newer, steps: [{ ...newer.steps[0], attempts: [{ ...attempt, ...fields }] }] })
  const { status: _status, ...unsaid } = attempt
  const answers: Record<string, unknown> = {
    newer,
    lacking,
    wrong: nested({ status: 5 }),
    unsaid: { ...newer, steps: [{ ...newer.steps[0], attempts: [unsaid] }] },
    value: { ...nested({ report: { status: 'done', reason: '', criteria: [{ id: 'one', status: 'later', evidence: 'e' }] } }), acceptance: 'later' },
  }
  const workers = { workers: [{ ref: 'codex/1', runtime: 'codex', capabilities: [], state: 'later' }] }
  const served = await serve(socketPath(home), async (name, params) =>
    name === 'worker.list'
      ? workers
      : name === 'todo.history'
        ? { project: 'p', id: 'x', changes: [{ at: 'now', removed: 'later' }] }
        : answers[(params as { work: string }).work],
  )
  t.after(async () => {
    await served.close()
    rmSync(home, { recursive: true, force: true })
  })
  const c = await connect(t, home)
  const result = await c.call('work_publish', { work: 'newer' })
  assert.equal(result.isError, undefined, JSON.stringify(result.content))
  assert.deepEqual(result.structuredContent, newer)
  assert.deepEqual(JSON.parse(result.content[0].text), newer)
  for (const [tool, args, answer] of [
    ['worker_list', {}, workers],
    ['work_show', { work: 'value' }, answers.value],
  ] as const) {
    const later = await c.rpc('tools/call', { name: tool, arguments: args })
    assert.deepEqual(later.result?.structuredContent, answer, `${tool}: ${JSON.stringify(later)}`)
  }
  for (const [tool, work, field] of [
    ['work_publish', 'lacking', 'task'],
    ['work_publish', 'wrong', 'steps.0.attempts.0.status'],
    ['work_publish', 'unsaid', 'steps.0.attempts.0.status'],
    ['todo_history', 'a text where only `true` fits', 'changes.0.removed'],
  ]) {
    const reply = await c.rpc('tools/call', { name: tool, arguments: { work } })
    assert.ok(reply.error !== undefined || reply.result.isError === true, work)
    assert.ok((reply.error?.message ?? reply.result.content[0].text).includes(`${field}: `), JSON.stringify(reply))
  }
  // The client checks an answer against the schema it was given, so no object in it may be closed and no text held to fixed values.
  for (const { name, outputSchema } of (await c.rpc('tools/list')).result.tools) {
    assert.doesNotMatch(JSON.stringify(outputSchema), /"additionalProperties":false/, name)
    assert.doesNotMatch(JSON.stringify(outputSchema), /"enum":\[|"const":"/, name)
    if (name === 'todo_history') assert.match(JSON.stringify(outputSchema), /"const":true/, 'a field that is only ever true is not opened')
    // Inside a choice between objects the server would refuse a further field as a choice that does not fit.
    assert.doesNotMatch(JSON.stringify(outputSchema), /"(?:anyOf|oneOf)":\[[^\]]*"type":"object"/, name)
    assert.ok(outputSchema.required?.length > 0, `${name} still says which fields an answer has`)
  }
  // The issue of a union does not say that only a value is unknown: fixed texts are one `z.enum` or one `z.literal`, which may be nullable.
  for (const name of operationNames)
    assert.doesNotMatch(
      JSON.stringify(operations[name].result['~standard'].jsonSchema.output({ target: 'draft-2020-12' })),
      /"(?:anyOf|oneOf)":\[(?!\{[^{}]*\},\{"type":"null"\}\])[^\]]*"(?:const|enum)":/,
      name,
    )
})

test('with no Host running, a call says not connected, to ask again before the operator is told and not to submit a new Work', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-mcp-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const c = await connect(t, home)
  const result = await c.call('work_show', { work: 'work:1' })
  assert.equal(result.isError, true)
  assert.match(result.content[0].text, /^not connected/)
  assert.match(result.content[0].text, /submit no new Work/i)
  assert.match(result.content[0].text, /\nAsk again .*still.* tell the operator/)
  assert.doesNotMatch(result.content[0].text, /not running/, 'one that is starting answers the same')
})

test('with --read-only, tools/list holds the operations that change nothing, without account.list, the notes and the directions of research, and the instructions say the session cannot submit; a call of a tool that is left out is refused and does not reach the Host', async (t) => {
  const reached: unknown[] = []
  const c = await connect(t, await withHost(t, reached), ['--read-only'])
  assert.match(c.initialized.instructions, /^This session can read System but cannot submit/)
  assert.doesNotMatch(c.initialized.instructions, /work_submit|work_publish|work_cancel|account_list/, 'no line sends the session to a tool it does not have')
  assert.match(c.initialized.instructions, /asks how System is doing, call status first/)
  for (const phrase of [
    'says "not connected", ask again',
    'what waits for them first',
    'unless they ask for more',
    'lastAt is before host.servingSince',
    'not as a present fault',
    'and not as repaired, which status cannot know',
    'follows from its Works, its pull requests and whether the list says that a merge does not finish it (more), except where because rests on those written words',
    'a note that the live state can contradict',
    'operator.asked is always empty here',
    'Before you read the first Work, read the skill named system, with skill_read where you lack it',
    'if your client makes the call a task, go on, and the end comes by itself; else give it a limit in seconds',
    'Ending the wait does not stop the Work',
  ])
    assert.ok(c.initialized.instructions.includes(phrase), phrase)
  assert.ok(c.initialized.instructions.length <= 4096, `a client cuts instructions after 4096 characters; these have ${c.initialized.instructions.length}`)
  const { tools } = (await c.rpc('tools/list')).result
  assert.deepEqual(
    tools.map((tool: any) => tool.name).sort(),
    operationNames
      .filter((name) => operations[name].read && !['account.list', 'direction.list', 'topic.show', 'notes.show'].includes(name))
      .map((name) => name.replace('.', '_'))
      .sort(),
  )
  assert.doesNotMatch(JSON.stringify([c.initialized.instructions, tools]), NO_TOOL)

  for (const name of [
    'work_submit',
    'work_publish',
    'work_cancel',
    'account_list',
    'direction_list',
    'topic_show',
    'research_say',
    'notes_show',
    'notes_add',
    'notes_change',
  ]) {
    const reply = await c.rpc('tools/call', { name, arguments: { work: 'work:1', task: {} } })
    assert.ok(reply.error !== undefined || reply.result.isError === true, name)
    assert.match(reply.error?.message ?? reply.result.content[0].text, /not found/, name)
  }
  assert.deepEqual(reached, [])
  await c.call('work_list', {})
  assert.deepEqual(reached, [['work.list', readOnlySession]], 'a tool that is served does reach the Host, which is told that the session only reads')
})

test('with --submit, tools/list holds the read-only operations, work.submit, the two of the work list, those that add a Project and a topic and research.change, each call carries the machine, and the instructions say how to begin, which key to give and what is done elsewhere', async (t) => {
  const reached: unknown[] = []
  const c = await connect(t, await withHost(t, reached), ['--submit', 'laptop-1'])
  const { tools } = (await c.rpc('tools/list')).result
  assert.deepEqual(tools.map((tool: any) => tool.name).sort(), [
    'artifact_read',
    'event_list',
    'host_status',
    'project_add',
    'project_list',
    'research_change',
    'research_cleanable',
    'research_list',
    'research_show',
    'schedule_list',
    'skill_read',
    'status',
    'todo_add',
    'todo_change',
    'todo_history',
    'todo_list',
    'topic_add',
    'work_list',
    'work_report',
    'work_show',
    'work_submit',
    'work_wait',
    'worker_list',
  ])
  assert.doesNotMatch(JSON.stringify([c.initialized.instructions, tools]), NO_TOOL)
  await c.call('work_submit', { task: {}, machine: 'another' })
  await c.call('work_list', {})
  assert.deepEqual(
    reached,
    [
      ['work.submit', 'laptop-1'],
      ['work.list', 'laptop-1'],
    ],
    'the name is the one of the command, whatever the client sends',
  )
  const { instructions } = c.initialized
  for (const phrase of [
    'Call status first',
    'only of the Projects that the settings give this device: an empty list does not mean that nothing waits',
    'as item the id',
    'todo_add',
    'project_list',
    'project_add',
    'topic_add',
    'You cannot',
    "Merging and releasing are done on the Host's machine",
    "a criterion verdict (met, not-met, unknown) for each acceptance criterion it names: the reader's statement, not the Check Verdict; it decides no merge",
    'send exactly the same request again, key included: it returns the same Work.',
    'Before the first Work, read the skill named system, with skill_read where you lack it',
    'work_wait may become a task: go on, its end comes. Else give it a limit. Ending a wait stops no Work.',
    'lastAt is before host.servingSince',
    'and not as repaired, which status cannot know',
  ])
    assert.ok(instructions.includes(phrase), phrase)
  assert.match(instructions, RESEARCH_FIELDS)
  assert.deepEqual(steps(instructions).slice(0, RESEARCH.length), RESEARCH)
  const [tell, ...mark] = steps(instructions).slice(RESEARCH.length)
  assert.match(String(tell), TELL)
  assert.deepEqual(mark, MARK)
  assert.doesNotMatch(instructions, /cannot mark/)
  assert.doesNotMatch(instructions, /laptop-1/)
  const served = tools.map((tool: any) => tool.name)
  const absent = operationNames.map((name) => name.replace('.', '_')).filter((name) => !served.includes(name) && instructions.includes(name))
  assert.deepEqual(absent, [], 'no line sends the session to a tool it does not have')
  assert.ok(instructions.length <= 4096, `a client cuts instructions after 4096 characters; these have ${instructions.length}`)
})

test('an argument the entry does not know ends it with a usage error instead of serving', async () => {
  await Promise.all(
    [
      ['--readonly'],
      ['--read-only', 'extra'],
      ['--'],
      ['--submit'],
      ['--submit='],
      ['--submit', 'My Laptop'],
      ['--submit', 'x'.repeat(41)],
      ['--submit', 'laptop', '--read-only'],
    ].map(async (args) => {
      const run = await new Promise<{ status: unknown; stdout: string; stderr: string }>((resolve) => {
        const child = execFile(process.execPath, [ENTRY, ...args], { encoding: 'utf8', timeout: 60_000 }, (error, stdout, stderr) =>
          resolve({ status: error ? error.code : 0, stdout, stderr }),
        )
        child.stdin!.end()
      })
      assert.equal(run.status, 2, `${args.join(' ')}: ${run.stderr}`)
      assert.match(run.stderr, /usage: system mcp \[--read-only \| --submit <machine>\]/, args.join(' '))
      assert.equal(run.stdout, '')
    }),
  )
})

const PACKAGES = join(import.meta.dirname, '..', '..')
/** The table with one operation more, which every mode would serve, and one field more. */
const LATER = (api: string) =>
  api
    .replace(
      'export const operations = {',
      "$&\n  'later.list': operation({ summary: 'Later.', read: true, params: z.object({}).strict(), result: z.object({ later: z.string() }).strict() }),",
    )
    .replace(/'work\.list': operation\(\{[^]*?\.object\(\{/, "$& later: z.string().optional().describe('A later field.'),")

const ROOT = join(PACKAGES, '..')
/** The common skills by their names, each with its directory in a release. */
const COMMON = {
  intent: 'packages/mcp/skills/intent',
  system: 'packages/mcp/skills/system',
  test: '.agents/skills/test',
  verify: '.agents/skills/verify',
}

/** A release `name` in `home`, laid out as an update does, with the text of its table changed by `edit`. */
function lay(home: string, name: string, edit = (api: string) => api): void {
  const packages = join(home, 'releases', name, 'packages')
  for (const part of [...Object.values(COMMON), 'packages/work/workflows/development.yml'])
    cpSync(join(ROOT, part), join(packages, '..', part), { recursive: true })
  for (const part of ['api/src', 'mcp/src', 'mcp/bin']) cpSync(join(PACKAGES, part), join(packages, part), { recursive: true })
  for (const part of ['api', 'mcp']) cpSync(join(PACKAGES, part, 'package.json'), join(packages, part, 'package.json'))
  for (const dependency of ['api/node_modules/zod', 'mcp/node_modules/zod', 'mcp/node_modules/@modelcontextprotocol/server']) {
    mkdirSync(join(packages, dependency, '..'), { recursive: true })
    symlinkSync(realpathSync(join(PACKAGES, dependency)), join(packages, dependency))
  }
  mkdirSync(join(packages, 'mcp/node_modules/@system'))
  symlinkSync(join(packages, 'api'), join(packages, 'mcp/node_modules/@system/api'))
  symlinkSync(join(PACKAGES, 'beside'), join(packages, 'mcp/node_modules/@system/beside'))
  const table = join(packages, 'api/src/index.ts')
  writeFileSync(table, edit(readFileSync(table, 'utf8')))
}

/** Move `current` of `home` to the release `name`, as an update does. */
function move(home: string, name: string): void {
  symlinkSync(join('releases', name), join(home, '.current'))
  renameSync(join(home, '.current'), join(home, 'current'))
}

/** A session that the release `one` of a new home started, and what reached its Host, which answers each operation. */
async function session(t: TestContext, args: string[] = []) {
  const home = mkdtempSync(join(tmpdir(), 'system-mcp-'))
  const reached: unknown[] = []
  const served = await serve(socketPath(home), async (name, params) => {
    reached.push([name, params])
    return name === 'work.list'
      ? { works: [] }
      : name === 'worker.list'
        ? { workers: [] }
        : name === 'work.wait'
          ? { id: 'w-1', status: 'running' }
          : { later: 'yes' }
  })
  t.after(async () => {
    await served.close()
    rmSync(home, { recursive: true, force: true })
  })
  lay(home, 'one')
  move(home, 'one')
  const c = await connect(t, home, args, [], join(home, 'current/packages/mcp/bin/mcp.ts'))
  return { home, c, reached }
}

const toolsOf = async (c: Client): Promise<any[]> => (await c.rpc('tools/list')).result.tools
const names = (tools: any[]) => tools.map((tool) => tool.name).sort()
const notices = (c: Client) => c.lines.filter((line) => JSON.parse(line).method === 'notifications/tools/list_changed').length
const noticed = (c: Client, count: number) => until(() => notices(c) >= count, `${count} notices of changed tools`, 20_000)

test('when current moves to another release, the next call of an open session is followed by one notice, and the session lists and can use the operation and the field of that release, and after the way back those of its own', async (t) => {
  const { home, c, reached } = await session(t)
  const checkout = await connect(t, home)
  const before = await toolsOf(c)
  lay(home, 'two', LATER)
  move(home, 'two')
  await checkout.call('work_list', {})
  // Calls at the same time look at `current` together: the client is still told once.
  for (const answer of await Promise.all([c.call('work_list', {}), c.call('work_list', {}), c.call('work_list', {})]))
    assert.deepEqual(answer.structuredContent, { works: [] })
  await noticed(c, 1)
  const after = await toolsOf(c)
  assert.deepEqual(names(after), [...names(before), 'later_list'].sort())
  assert.equal(after.find((tool) => tool.name === 'work_list').inputSchema.properties.later.description, 'A later field.')
  assert.deepEqual((await c.call('later_list', {})).structuredContent, { later: 'yes' })
  assert.deepEqual((await c.call('work_list', { later: 'x' })).structuredContent, { works: [] })
  assert.deepEqual(reached.slice(-2), [
    ['later.list', {}],
    ['work.list', { later: 'x' }],
  ])
  assert.equal(notices(c), 1, 'one notice for all the tools, and none while current stays')

  move(home, 'one')
  await c.call('work_list', {})
  await noticed(c, 2)
  assert.deepEqual(await toolsOf(c), before)
  assert.equal(notices(c), 2)
  assert.equal(c.errors(), '')
  assert.deepEqual([await toolsOf(checkout), notices(checkout), checkout.errors()], [before, 0, ''], 'a server of a checkout keeps its own tools')
})

test('a release that lacks the table, cannot be imported, has an operation no tool can be made of or is not there leaves an open session its tools and its answers, and the reason is told once', async (t) => {
  const { home, c } = await session(t)
  const before = await toolsOf(c)
  lay(home, 'lacking', (api) => api.replace('export const operations =', 'const operations ='))
  lay(home, 'broken', () => 'export const operations = {')
  lay(home, 'shapeless', (api) => api.replace('export const operations = {', "$&\n  'later.list': { summary: 'Later.', read: true },"))
  let told = 0
  for (const name of ['lacking', 'broken', 'shapeless', 'absent']) {
    move(home, name)
    for (let call = 0; call < 3; call++) assert.deepEqual((await c.call('work_list', {})).structuredContent, { works: [] }, name)
    told++
    await until(() => c.errors().split('\n').length > told, `the reason for ${name}`, 20_000)
    assert.deepEqual((await c.call('work_list', {})).structuredContent, { works: [] }, name)
    assert.deepEqual(await toolsOf(c), before, name)
  }
  assert.equal(c.errors().match(/^mcp: .*keeps its tools/gm)?.length, 4, c.errors())
  assert.equal(c.errors().trimEnd().split('\n').length, 4, c.errors())
  assert.equal(notices(c), 0)

  lay(home, 'two', LATER)
  move(home, 'two')
  await c.call('work_list', {})
  await noticed(c, 1)
  assert.ok(names(await toolsOf(c)).includes('later_list'), 'a release after them is followed')
})

test('a session with --read-only or --submit has no operation more after current moved, loses one that the release withholds from its mode, and gets the new field', async (t) => {
  for (const args of [['--read-only'], ['--submit', 'laptop-1']]) {
    const { home, c, reached } = await session(t, args)
    const before = names(await toolsOf(c))
    lay(home, 'two', (api) => LATER(api).replace("'worker.list': operation({", '$& local: true,'))
    move(home, 'two')
    await c.call('work_list', {})
    await noticed(c, 1)
    const after = await toolsOf(c)
    assert.deepEqual(
      names(after),
      before.filter((name) => name !== 'worker_list'),
      args[0],
    )
    assert.ok(after.find((tool) => tool.name === 'work_list').inputSchema.properties.later, args[0])
    for (const name of ['later_list', 'worker_list', 'work_publish']) {
      const reply = await c.rpc('tools/call', { name, arguments: {} })
      assert.match(reply.error?.message ?? reply.result.content[0].text, /not found/, name)
    }
    assert.deepEqual(reached, [['work.list', {}]], args[0])
  }
})

/** What `skills/list` and `resources/read` give of each common skill: its text by its name. The digest and the size that are listed are held to that text. */
async function skillsOf(c: Pick<Client, 'rpc'>): Promise<Record<string, string>> {
  const listed = await c.rpc('skills/list')
  assert.ok(listed.result, JSON.stringify(listed))
  const texts: Record<string, string> = {}
  for (const { uri, frontmatter, resources } of listed.result.skills) {
    assert.equal(uri, `skill://${frontmatter.name}/SKILL.md`)
    const { contents } = (await c.rpc('resources/read', { uri })).result
    assert.deepEqual([contents.length, contents[0].uri, contents[0].mimeType], [1, uri, 'text/markdown'])
    const bytes = Buffer.from(contents[0].text)
    assert.deepEqual(resources, [{ uri, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, size: bytes.length }])
    texts[frontmatter.name] = contents[0].text
  }
  return texts
}
/** The same texts as the files under `root` have them. */
const inFiles = (root: string) => Object.fromEntries(Object.entries(COMMON).map(([name, dir]) => [name, readFileSync(join(root, dir, 'SKILL.md'), 'utf8')]))

test('a client of 2026-07-28 on stdio gets the four common skills from skills/list, skills/get and resources/read in each mode, with the bytes of the files and their digests, and no other file', async (t) => {
  const home = await withHost(t)
  for (const args of [[], ['--read-only'], ['--submit', 'laptop-1']]) {
    const c = await connect(t, home, args, [], ENTRY, '2026-07-28')
    assert.ok(c.initialized.capabilities.extensions['io.modelcontextprotocol/skills'], JSON.stringify(c.initialized))
    assert.deepEqual(await skillsOf(c), inFiles(ROOT), args[0])
    assert.equal(c.errors(), '', 'no common skill of this repository is left out')
    const one = (await c.rpc('skills/get', { uri: 'skill://verify/SKILL.md' })).result.skill
    assert.match(one.frontmatter.description, /^Use before claiming work is done/)
    for (const uri of ['skill://docs/SKILL.md', 'skill://system/../../README.md', 'skill://system/%2E%2E/%2E%2E/README.md'])
      for (const method of ['skills/get', 'resources/read']) assert.ok((await c.rpc(method, { uri })).error, `${method} ${uri}`)
  }
})

test('after current moved, an open session gives the skills of that release, also of an earlier one and once its directory is gone, and tells the client once; a release without the skills or without the extension changes its tools alone, and is named once', async (t) => {
  const { home, c } = await session(t)
  const own = inFiles(ROOT)
  const told = () => c.lines.filter((line) => JSON.parse(line).method === 'notifications/resources/list_changed').length
  const file = (release: string, path: string) => join(home, 'releases', release, path)
  const change = (release: string, text: string) => writeFileSync(file(release, `${COMMON.system}/SKILL.md`), `${own.system}${text}`)
  const modern = await connect(t, home, [], [], join(home, 'current/packages/mcp/bin/mcp.ts'), 'tasks')
  for (const client of [c, modern]) assert.deepEqual(await skillsOf(client), own)

  lay(home, 'two', LATER)
  change('two', 'Two.\n')
  // Of two calls at the same time, the later one has the skills only once the session took those of the first.
  const extension = file('two', 'packages/mcp/src/extension.ts')
  const load = 'export async function loadSkills(): Promise<Skills> {\n'
  const text = readFileSync(extension, 'utf8')
  assert.ok(text.includes(load))
  const slower = `let loads = 0\n${load}  if (loads++ > 0) await new Promise((done) => setTimeout(done, 300))\n  process.stderr.write('loaded\\n')\n`
  writeFileSync(extension, text.replace(load, slower))
  move(home, 'two')
  await Promise.all([c.call('work_list', {}), c.call('work_list', {})])
  await until(() => c.errors() === 'loaded\nloaded\n', 'both calls have the skills', 20_000)
  await until(() => told() > 0, 'the notice of the skills', 20_000)
  const two = { ...own, system: `${own.system}Two.\n` }
  assert.deepEqual(await skillsOf(c), two)
  assert.equal(notices(c), 1, 'one notice of the tools')
  await modern.call('work_list', {})
  await until(async () => (await skillsOf(modern)).system === two.system, 'a session of 2026-07-28 has the skills', 20_000)
  assert.equal((await modern.call('work_wait', { work: 'w-1' })).resultType, 'task', 'the tool of that release still waits as a task')

  // Each lacks one thing that the skills need, and has the tools.
  lay(home, 'skillless')
  rmSync(file('skillless', COMMON.verify), { recursive: true })
  lay(home, 'unserved')
  change('unserved', 'Not served.\n')
  rmSync(file('unserved', 'packages/mcp/src/extension.ts'))
  let count = 1
  for (const [at, release] of ['skillless', 'unserved'].entries()) {
    move(home, release)
    if (at === 0) rmSync(join(home, 'releases', 'two'), { recursive: true })
    await Promise.all([c.call('work_list', {}), c.call('work_list', {})])
    await noticed(c, ++count)
    await c.call('work_list', {})
    assert.ok(!names(await toolsOf(c)).includes('later_list'), `${release}: its tools`)
    assert.deepEqual(await skillsOf(c), two, release)
    assert.equal(c.errors().match(/^mcp: this session keeps its skills, /gm)?.length, at + 1, c.errors())
  }
  assert.match(c.errors(), /skillless gives none: the skill verify: ENOENT/, 'which skill, and why')
  assert.equal(c.errors().replaceAll('loaded\n', '').trimEnd().split('\n').length, 2, c.errors())
  assert.equal(told(), 1)

  move(home, 'one')
  await c.call('work_list', {})
  await until(() => told() > 1, 'the notice of the skills after the way back', 20_000)
  assert.deepEqual(await skillsOf(c), own)
  assert.equal(told(), 2)
})

/** The server over HTTP of the release at `root`, for one device that reads, as the row starts it: its address, and what it wrote to stderr so far. */
async function overHttp(t: TestContext, home: string, root: string, token: string) {
  const device = { name: 'phone', mode: 'read-only', token: `sha256:${createHash('sha256').update(token).digest('hex')}`, until: '2999-12-31' }
  const env = { SYSTEM_HOME: home, SYSTEM_MCP_PATH: 'p', SYSTEM_MCP_DEVICES: JSON.stringify([device]) }
  const child = fork(join(root, 'packages/mcp/bin/http.ts'), [], { env, execArgv: [], silent: true })
  t.after(() => void child.kill())
  let [out, errors] = ['', '']
  child.stdout!.setEncoding('utf8').on('data', (text) => (out += text))
  child.stderr!.setEncoding('utf8').on('data', (text) => (errors += text))
  await until(() => out.includes('\n') || child.exitCode !== null, 'the server over HTTP listens or ends', 20_000)
  assert.match(out, /^mcp: http/, `it ended before it served: ${errors}`)
  return { url: `${out.slice('mcp: '.length).trim()}p`, errors: () => errors }
}

test('with a common skill that is missing or malformed, the server on stdio and the one over HTTP serve every tool and the other common skills, and each says once which skill it does not serve and why', async (t) => {
  const home = await withHost(t)
  const own = inFiles(ROOT)
  const tool = (name: string) => name.replaceAll('.', '_')
  for (const [name, release, harm, why] of [
    ['verify', 'no-directory', (dir) => rmSync(dir, { recursive: true }), 'ENOENT: '],
    ['intent', 'no-file', (dir) => rmSync(join(dir, 'SKILL.md')), 'SKILL.md is missing'],
    ['system', 'no-header', (dir) => writeFileSync(join(dir, 'SKILL.md'), '# Use System\n'), 'SKILL.md frontmatter'],
  ] as [keyof typeof COMMON, string, (dir: string) => void, string][]) {
    const root = join(home, 'releases', release)
    lay(home, release)
    harm(join(root, COMMON[name]))
    move(home, release)
    const { [name]: _, ...others } = own
    const once = (errors: string) => {
      assert.ok(errors.startsWith(`mcp: the skill ${name} is not served: ${why}`), errors)
      assert.equal(errors.trimEnd().split('\n').length, 1, errors)
    }

    const c = await connect(t, home, [], [], join(root, 'packages/mcp/bin/mcp.ts'), '2026-07-28')
    assert.deepEqual(names(await toolsOf(c)), operationNames.map(tool).sort(), release)
    assert.deepEqual(await skillsOf(c), others, release)
    assert.deepEqual((await c.call('work_list', {})).structuredContent, { works: [] })
    once(c.errors())

    const http = await overHttp(t, home, root, 'an-invented-token')
    const ask = async (method: string, params?: object) => (await post(http.url, 'an-invented-token', method, params, undefined, '2026-07-28')).message!
    assert.deepEqual(names((await ask('tools/list')).result.tools), readOnlyOperations.map(tool).sort(), release)
    assert.deepEqual(await skillsOf({ rpc: ask }), others, release)
    once(http.errors())
  }
})

/** A Host of its own home that holds one Work, `w-1`, whose end a test sets, and that can stop and start anew. A wait takes `slow` ms at most. */
async function workSite(t: TestContext, slow = 50) {
  const home = mkdtempSync(join(tmpdir(), 'system-mcp-'))
  const reached: { name: string; params: any; machine?: string }[] = []
  const state = {
    end: undefined as { status: string; reason?: string } | undefined,
    refusal: undefined as ApiError | undefined,
    /** What gets no answer: every question, or only one that waits, so that the wait has begun. */
    hangs: undefined as 'all' | 'waits' | undefined,
    waiting: 'the Worker codex/1 on step implement',
  }
  const start = () =>
    serve(socketPath(home), async (name, params: any, _signal, machine) => {
      reached.push({ name, params, ...(machine === undefined ? {} : { machine }) })
      if (state.refusal) throw state.refusal
      if (state.hangs === 'all' || (state.hangs === 'waits' && params.limit > 0.001)) return new Promise(() => {})
      if (params.work !== 'w-1') throw new ApiError('not_found', `this Host holds no Work ${params.work} in ${home}`)
      if (name === 'work.show') return { id: 'w-1', status: 'running', waiting: state.waiting, updatedAt: '2026-12-19T00:00:00.000Z', ...state.end }
      assert.equal(name, 'work.wait')
      for (const until = Date.now() + Math.min(slow, (params.limit ?? 20) * 1000); !state.end && Date.now() < until; )
        await new Promise((done) => setTimeout(done, 10))
      return { id: 'w-1', status: 'running', ...state.end }
    })
  let served: Awaited<ReturnType<typeof serve>> | undefined = await start()
  const stop = async () => {
    await served?.close()
    served = undefined
  }
  t.after(async () => {
    await stop()
    rmSync(home, { recursive: true, force: true })
  })
  return { home, reached, state, stop, start: async () => void (served = await start()) }
}
const ENDS = [{ status: 'succeeded' }, { status: 'failed', reason: 'the Check failed' }, { status: 'cancelled', reason: 'a client cancelled the Work' }]
const TOKEN = 'an-invented-token'
type Ask = Client['rpc']
/** The two ways to a server, each as a client that declares the Tasks extension: every call gives a new server process on stdio, or another connection. */
const ways = async (t: TestContext, home: string): Promise<[string, () => Promise<Ask>][]> => {
  const { url } = await overHttp(t, home, ROOT, TOKEN)
  return [
    ['stdio', async () => (await connect(t, home, [], [], ENTRY, 'tasks')).rpc],
    ['HTTP', async () => async (method, params) => (await post(url, TOKEN, method, params, undefined, 'tasks')).message!],
  ]
}
const waitCall = (args: object = {}) => ({ name: 'work_wait', arguments: { work: 'w-1', ...args } })

test('a client with the Tasks extension gets a task for a Work that runs, which another server process answers too, also while no Host answers, and which completes with what work_wait gives for the ended Work', async (t) => {
  const { home, state, stop, start } = await workSite(t)
  for (const [way, open] of await ways(t, home))
    for (const end of ENDS) {
      const what = `${way}, ${end.status}`
      state.end = undefined
      const first = await open()
      const { result: task } = await first('tools/call', waitCall())
      assert.deepEqual([task.resultType, task.status, task.ttlMs], ['task', 'working', null], `${what}: ${JSON.stringify(task)}`)
      assert.ok(task.pollIntervalMs >= 10_000 && task.pollIntervalMs <= 30_000, `asked for every ${task.pollIntervalMs} ms`)
      assert.ok(task.taskId.length <= 128, 'an older client keeps no longer ID')
      const other = await open()
      for (const ask of [first, other]) {
        const { result: now } = await ask('tasks/get', { taskId: task.taskId })
        assert.deepEqual(
          [now.taskId, now.status, now.statusMessage, now.createdAt],
          [task.taskId, 'working', 'Work w-1 runs, waiting for the Worker codex/1 on step implement', task.createdAt],
          what,
        )
        assert.equal(now.pollIntervalMs, task.pollIntervalMs)
        assert.equal(now.lastUpdatedAt, task.createdAt, 'the last event of the Work is older than the task')
      }
      await stop()
      const silent = await other('tasks/get', { taskId: task.taskId })
      assert.equal(silent.result?.status, 'working', `${what}, no Host: ${JSON.stringify(silent)}`)
      assert.match(silent.result.statusMessage, /^No Host answers now/)
      assert.equal(silent.result.createdAt, task.createdAt)
      state.end = end
      await start()

      const { result: ended } = await (await open())('tasks/get', { taskId: task.taskId })
      assert.equal(ended.status, 'completed', what)
      const expected = { id: 'w-1', ...end }
      assert.deepEqual(ended.result.structuredContent, expected, what)
      assert.deepEqual(JSON.parse(ended.result.content[0].text), expected, what)
      // The ordinary answer, to this client and to one without the extension.
      const { result: again } = await other('tools/call', waitCall())
      // The SDK puts the name of the server on each answer, and so not on the result inside one.
      const { _meta, ...given } = again
      assert.deepEqual(given, ended.result, what)
      assert.deepEqual((await (await connect(t, home)).call('work_wait', { work: 'w-1' })).structuredContent, expected, what)
    }
})

test('a task ID that names no Work of the Host is refused as not found, without a word of the Host, and a malformed one does not reach it; each question of a task is asked under the name of the device', async (t) => {
  const { home, reached, state, stop } = await workSite(t)
  const c = await connect(t, home, ['--submit', 'laptop-1'], [], ENTRY, 'tasks')
  const { taskId } = (await c.rpc('tools/call', waitCall())).result
  const time = taskId.slice('w-1.'.length)
  reached.length = 0
  const notFound = { code: -32602, message: 'Task not found' }
  const malformed = [
    '',
    'w-1',
    `w-1.${time}0`,
    'w-1.',
    `.${time}`,
    `../w-1.${time}`,
    `w-1.${time}\n`,
    `w 1.${time}`,
    `w-1.${time.toUpperCase()}`,
    'x'.repeat(5000),
  ]
  const methods = [
    ['tasks/get', {}],
    ['tasks/cancel', {}],
    ['tasks/update', { inputResponses: {} }],
  ] as const
  for (const [method, more] of methods) {
    for (const bad of malformed)
      assert.deepEqual((await c.rpc(method, { taskId: bad, ...more })).error, notFound, `${method} ${JSON.stringify(bad.slice(0, 40))}`)
    assert.deepEqual(reached, [], method)
    assert.deepEqual((await c.rpc(method, { taskId: `w-2.${time}`, ...more })).error, notFound, method)
    assert.deepEqual(reached.splice(0), [{ name: 'work.show', params: { work: 'w-2' }, machine: 'laptop-1' }], method)
  }
  assert.equal((await c.rpc('tasks/cancel', { taskId })).error, undefined)
  assert.equal((await c.rpc('tasks/get', { taskId })).result.status, 'working', 'the end of a wait is the client’s alone')
  assert.deepEqual([...new Set(reached.map(({ name, machine }) => `${name} ${machine}`))], ['work.show laptop-1'], 'it only reads')

  state.waiting = 'x'.repeat(5000)
  assert.equal((await c.rpc('tasks/get', { taskId })).result.statusMessage, `Work w-1 runs, waiting for ${'x'.repeat(200)}…`)
  // A device that the settings no longer name learns nothing of the Work, and no text of the Host.
  state.refusal = new ApiError('refused', `the settings in ${home} do not list laptop-1`)
  const refused = (await c.rpc('tasks/get', { taskId })).error
  assert.deepEqual(refused, { code: -32603, message: 'The Host did not tell how the Work is (refused); ask with work_show' })
  await stop()
  assert.deepEqual((await c.rpc('tasks/get', { taskId: '../w-1' })).error, notFound, 'also while no Host answers')
})

test('work_wait with a limit waits in one call until the Work ends, over a new start of the Host, or until the limit, and sends progress only when it was asked for; without a limit it is one call of the Host', async (t) => {
  const { home, reached, state, stop, start } = await workSite(t)
  const { url } = await overHttp(t, home, ROOT, TOKEN)
  const told = (lines: string[]) => lines.map((line) => JSON.parse(line)).filter(({ method }) => method === 'notifications/progress')
  const c = await connect(t, home)

  // Without a limit, and with one that does not fit, the Host gets what the client sent and its answer is told.
  for (const args of [{}, { limit: -1 }]) {
    reached.length = 0
    assert.equal((await c.call('work_wait', { work: 'w-1', ...args })).structuredContent.status, 'running')
    assert.deepEqual(reached.splice(0), [{ name: 'work.wait', params: { work: 'w-1', ...args } }])
  }

  let from = performance.now()
  assert.equal((await c.call('work_wait', { work: 'w-1', limit: 2 })).structuredContent.status, 'running')
  const took = performance.now() - from
  assert.ok(took >= 1990 && took < 10_000, `${took} ms for a limit of 2 s`)
  const asked = reached.splice(0)
  assert.ok(asked.length >= 3 && asked.length <= 5, `${asked.length} questions in 2 s: a Host that answers at once is not asked without a pause`)
  assert.ok(
    asked.every(({ params }) => params.limit <= 2),
    JSON.stringify(asked),
  )
  assert.deepEqual(told(c.lines), [], 'no progress that nobody asked for')

  const overPost: Ask = async (method, params) => {
    const { text, message } = await post(url, TOKEN, method, params)
    lines.push(...text.split('\n').flatMap((line) => (line.startsWith('data: {') ? [line.slice(6)] : [])))
    return lines.length > 0 ? JSON.parse(lines.at(-1)!) : message!
  }
  const lines: string[] = []
  for (const [way, ask, heard] of [
    ['stdio', c.rpc, c.lines],
    ['HTTP', overPost, lines],
  ] as const) {
    state.end = undefined
    from = performance.now()
    reached.length = 0
    const waiting = ask('tools/call', { ...waitCall({ limit: 3600 }), _meta: { progressToken: 'p' } })
    await until(() => reached.length >= 2, 'the wait has begun')
    assert.ok(
      reached.every(({ params }) => params.limit <= 20),
      'no question is longer than the Host lets one be',
    )
    // The server over HTTP ends with its Host, so only the one on stdio is there when the next Host starts.
    if (way === 'stdio') await stop()
    // Longer than the time between two messages of progress.
    await new Promise((done) => setTimeout(done, 6000))
    if (way === 'stdio') await start()
    state.end = ENDS[1]
    const { result } = await waiting
    assert.deepEqual(result?.structuredContent, { id: 'w-1', ...ENDS[1] }, way)
    const progress = told([...heard])
    assert.ok(progress.length >= 2, `${way}: ${JSON.stringify(progress)}`)
    assert.deepEqual([progress[0].params.progressToken, progress[0].params.total, progress[0].params.message], ['p', 3600, 'Work w-1 runs'], way)
    for (let n = 1; n < progress.length; n++) assert.ok(progress[n].params.progress > progress[n - 1].params.progress, 'progress only grows')
  }

  // At the limit without a Host the last answer is not told as the state of the Work; an error of the Host ends the wait.
  state.end = undefined
  reached.length = 0
  const lost = c.call('work_wait', { work: 'w-1', limit: 3 })
  await until(() => reached.length >= 2, 'the wait has begun')
  await stop()
  assert.match((await lost).content[0].text, /^not connected/)
  from = performance.now()
  assert.match((await c.call('work_wait', { work: 'w-1', limit: 3600 })).content[0].text, /^not connected/)
  assert.ok(performance.now() - from < 10_000, 'a call that begins without a Host does not wait for one')
  await start()

  // A Host that is there and answers nothing does not hold the call much longer than its limit.
  for (const hangs of ['all', 'waits'] as const) {
    state.hangs = hangs
    from = performance.now()
    assert.match((await c.call('work_wait', { work: 'w-1', limit: 1 })).content[0].text, /^not_answering/, hangs)
    assert.ok(performance.now() - from < 10_000, `${hangs}: ${performance.now() - from} ms for a limit of 1 s`)
  }
  state.hangs = undefined
  assert.match((await c.call('work_wait', { work: 'w-2', limit: 3600 })).content[0].text, /^not_found/)
})

test('a wait with a limit asks again after a Host that did not answer in time, and no question outlasts what is left of the limit by more than 2 seconds', async () => {
  const asked = async (limit: number) => {
    const answers = ['running', new ApiError('not_answering', 'late'), 'succeeded']
    const questions: { limit: number; timeoutMs: number }[] = []
    const { wait } = waits(async (_name, params, timeoutMs) => {
      questions.push({ limit: (params as { limit: number }).limit, timeoutMs: timeoutMs! })
      // The first answer is slow: its time counts too.
      if (questions.length === 1) await new Promise((done) => setTimeout(done, 300))
      const next = answers.shift()
      if (next instanceof ApiError) throw next
      return { id: 'w-1', status: next }
    })
    const ctx = { mcpReq: { signal: new AbortController().signal } } as unknown as ServerContext
    const { structuredContent } = await wait(operations['work.wait'].params, { work: 'w-1', limit }, ctx)
    assert.deepEqual([structuredContent, answers], [{ id: 'w-1', status: 'succeeded' }, []])
    return questions
  }
  const [long, short] = await Promise.all([asked(3600), asked(10)])
  assert.deepEqual(
    long.map(({ timeoutMs }) => timeoutMs),
    [30_000, 22_000, 22_000],
    'the first question only asks how the Work is, and a busy Host has the usual time for it',
  )
  assert.equal(short[0]!.timeoutMs, 12_000)
  assert.ok(short[1]!.limit <= 9.71 && short[1]!.timeoutMs <= 11_710, JSON.stringify(short))
  assert.ok(short[2]!.limit <= 8.72 && short[2]!.timeoutMs <= 10_720, JSON.stringify(short))
})

test('a client that goes away ends its wait over HTTP and a closed session that on stdio', async (t) => {
  const { home, reached } = await workSite(t)
  const { url } = await overHttp(t, home, ROOT, TOKEN)
  const quiet = async (what: string) => {
    let before = -1
    // A wait that goes on asks at least once in this time.
    await until(async () => before === (before = reached.length) || void (await new Promise((done) => setTimeout(done, 2500))), what, 30_000)
  }
  for (const form of ['2025', '2026-07-28'] as const) {
    reached.length = 0
    const gone = new AbortController()
    const waiting = post(url, TOKEN, 'tools/call', waitCall({ limit: 3600 }), gone.signal, form)
    await until(() => reached.length >= 3, 'the wait goes on')
    gone.abort()
    await assert.rejects(waiting)
    await quiet(`the wait of ${form} ends`)
  }
  reached.length = 0
  const c = await connect(t, home)
  void c.call('work_wait', { work: 'w-1', limit: 3600 }).catch(() => {})
  await until(() => reached.length >= 3, 'the wait goes on')
  c.end()
  await c.ended
  await quiet('the wait of the session ends')
})
