/** The MCP server as a child process on stdio, against a fake Host on a real socket in a temporary home; and the text of the skills beside it. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { operationNames, operations, perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { connect, ENTRY } from './support/client.ts'

const SHA = 'a'.repeat(40)
const base = { repository: '/repo', commit: SHA, tree: SHA }
/** Names of operations there are not, which no instruction and no tool may send a client to. */
const NO_TOOL = /evolution|research[._ ](?:findings|insights|record)\b/

const handlers = {
  'work.submit': () => ({ work: 'work:1', status: 'running', base, key: 'k', duplicate: false }),
  'work.list': () => ({ works: [] }),
} as Partial<Handlers> as Handlers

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
  ])
    assert.ok(c.initialized.instructions.includes(phrase), phrase)
  assert.match(c.initialized.instructions, /^Use System /, 'a client may show only the start, so the choice comes first')
  for (const workflow of operations['work.submit'].params.shape.workflow.unwrap().options)
    assert.match(c.initialized.instructions, new RegExp(`^- ${workflow}: \\S`, 'm'), `no line says which work goes to ${workflow}`)
  assert.ok(c.initialized.instructions.length <= 4096, `a client cuts instructions after 4096 characters; these have ${c.initialized.instructions.length}`)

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
    name === 'worker.list' ? workers : name === 'todo.list' ? { none: 'later' } : answers[(params as { work: string }).work],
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
    ['todo_list', 'a text where only `true` fits', 'none'],
  ]) {
    const reply = await c.rpc('tools/call', { name: tool, arguments: { work } })
    assert.ok(reply.error !== undefined || reply.result.isError === true, work)
    assert.ok((reply.error?.message ?? reply.result.content[0].text).includes(`${field}: `), JSON.stringify(reply))
  }
  // The client checks an answer against the schema it was given, so no object in it may be closed and no text held to fixed values.
  for (const { name, outputSchema } of (await c.rpc('tools/list')).result.tools) {
    assert.doesNotMatch(JSON.stringify(outputSchema), /"additionalProperties":false/, name)
    assert.doesNotMatch(JSON.stringify(outputSchema), /"enum":\[|"const":"/, name)
    if (name === 'todo_list') assert.match(JSON.stringify(outputSchema), /"const":true/, 'a field that is only ever true is not opened')
    // Inside a choice between objects the server would refuse a further field as a choice that does not fit.
    assert.doesNotMatch(JSON.stringify(outputSchema), /"(?:anyOf|oneOf)":\[[^\]]*"type":"object"/, name)
    assert.ok(outputSchema.required?.length > 0 || name.startsWith('todo_'), `${name} still says which fields an answer has`)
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

test('with --read-only, tools/list holds the operations that change nothing, without account.list, and the instructions say the session cannot submit; a call of a tool that is left out is refused and does not reach the Host', async (t) => {
  const reached: string[] = []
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
  ])
    assert.ok(c.initialized.instructions.includes(phrase), phrase)
  assert.ok(c.initialized.instructions.length <= 4096, `a client cuts instructions after 4096 characters; these have ${c.initialized.instructions.length}`)
  const { tools } = (await c.rpc('tools/list')).result
  assert.deepEqual(
    tools.map((tool: any) => tool.name).sort(),
    operationNames
      .filter((name) => operations[name].read && name !== 'account.list')
      .map((name) => name.replace('.', '_'))
      .sort(),
  )
  assert.doesNotMatch(JSON.stringify([c.initialized.instructions, tools]), NO_TOOL)

  for (const name of ['work_submit', 'work_publish', 'work_cancel', 'account_list']) {
    const reply = await c.rpc('tools/call', { name, arguments: { work: 'work:1', task: {} } })
    assert.ok(reply.error !== undefined || reply.result.isError === true, name)
    assert.match(reply.error?.message ?? reply.result.content[0].text, /not found/, name)
  }
  assert.deepEqual(reached, [])
  await c.call('work_list', {})
  assert.deepEqual(reached, ['work.list'], 'a tool that is served does reach the Host')
})

test('with --submit, tools/list holds the read-only operations, work.submit, the two of the work list and those that add a Project and a topic, each call carries the machine, and the instructions say how to begin, which key to give and what is done elsewhere', async (t) => {
  const reached: unknown[] = []
  const c = await connect(t, await withHost(t, reached), ['--submit', 'laptop-1'])
  const { tools } = (await c.rpc('tools/list')).result
  assert.deepEqual(tools.map((tool: any) => tool.name).sort(), [
    'artifact_read',
    'host_status',
    'project_add',
    'project_list',
    'research_cleanable',
    'research_list',
    'research_show',
    'schedule_list',
    'status',
    'todo_add',
    'todo_change',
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
    'the key <item>/<n>',
    'todo_add',
    'project_list',
    'project_add',
    'topic_add',
    'You cannot',
    "Merging and releasing are done on the Host's machine",
    'exactly the same request again',
    'lastAt is before host.servingSince',
    'and not as repaired, which status cannot know',
  ])
    assert.ok(instructions.includes(phrase), phrase)
  assert.doesNotMatch(instructions, /work_publish|account_list|laptop-1/)
  assert.ok(instructions.length <= 4096, `a client cuts instructions after 4096 characters; these have ${instructions.length}`)
})

test('the skill system says on submitting which tier a Work names, and what leaving it out gives', () => {
  const skill = readFileSync(new URL('../skills/system/SKILL.md', import.meta.url), 'utf8')
  const section = skill
    .split('\n## ')
    .find((part) => part.startsWith('Submit once'))!
    .replace(/\s+/g, ' ')
  for (const rule of [
    'For the rest, also in doubt, name none or `frontier`: without one the Host gives `frontier` where a Worker offers it',
    'For a `development` Work name the `tier` `standard` only for a small change, about 20 lines of code or fewer expected, or one of only documents and tests',
    'For a `repairs` Work name none: it gets the tier of the change it repairs',
    'Name none for another Workflow',
  ])
    assert.ok(section.includes(rule), rule)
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

test('each place that a skill of a Coordinator names is there, and `intent` plans a feature before it asks and compares every Task with the repository', () => {
  const read = (path: string) => readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')
  const headings = (text: string) => [...text.matchAll(/^#+ (.+)$/gm)].map(([, heading]) => heading!)
  const [intent, system] = [read('packages/mcp/skills/intent/SKILL.md'), read('packages/mcp/skills/system/SKILL.md')]
  // An installed skill is a link to its directory, so it names a document by its path in the release and the heading there.
  for (const skill of [intent, system]) {
    const named = [...skill.matchAll(/`([^`\s]+\.md)`,\s+("[^"]+"(?:(?:,|\s+and)\s+"[^"]+")*)/g)]
    assert.ok(named.length > 0)
    for (const [, path, places] of named) {
      for (const [, place] of places!.matchAll(/"([^"]+)"/g))
        assert.ok(headings(read(path!)).includes(place!.replace(/\s+/g, ' ')), `${path} has no heading "${place}"`)
    }
    const anchors = headings(skill).map((heading) =>
      heading
        .toLowerCase()
        .replace(/[^\w\- ]/g, '')
        .replaceAll(' ', '-'),
    )
    for (const [, anchor] of skill.matchAll(/\]\(#([^)]+)\)/g)) assert.ok(anchors.includes(anchor!), `no heading for #${anchor}`)
  }

  const section = (name: RegExp) =>
    intent
      .split(/^## /m)
      .find((part) => name.test(part))!
      .replace(/\s+/g, ' ')
  // A deletion that the plan finds is asked of the operator, so the plan comes before the questions.
  assert.match(section(/^2\. /), /For a feature, go through .*"The order of the steps".* asked in step 3/)
  const step = section(/^6\. /)
  const third =
    /3\. \*\*From the Task to the repository\.\*\*.*?(?= Change the Task until )/.exec(step)?.[0] ??
    assert.fail('step 6 has no way from the Task to the repository')
  for (const rule of [
    /statement about what the program does as `docs\/operations\/write-a-task\.md`, "Write a Task", says/,
    /whose rights and which files each command in the Task uses/,
    /run it, or say there that it was not run/,
    /No constraint keeps the Worker from a file that a criterion needs/,
    /the change makes a fact untrue/,
    /cannot reach by itself, .* stands in the `context`/,
  ])
    assert.match(third, rule)
  assert.match(step, /go three ways; a Task that did not begin with the operator's words goes only the third/)
  assert.match(step, /until each way holds/)
  assert.match(
    section(/^Before a Task is submitted/),
    /third way of \[step 6\]/,
    "the other documents send a Task without the operator's words to this section",
  )
})
