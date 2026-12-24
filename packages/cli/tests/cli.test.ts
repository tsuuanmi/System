/** The command line as a child process, against a fake Host on a real socket in a temporary home. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError, operationNames, operations, perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { run } from '../src/index.ts'

const ENTRY = join(import.meta.dirname, '..', 'bin', 'system.ts')
const SHA = 'a'.repeat(40)
const base = { repository: '/repo', commit: SHA, tree: SHA }
const receipt = { work: 'work:1', status: 'running', base, key: 'k', duplicate: false }

function handlers(seen: unknown[]): Handlers {
  return {
    status: () => { throw new ApiError('refused', 'not asked here') },
    'host.status': () => ({ ready: true, root: '/r', pid: 1, rows: [], slots: 1, unconfirmed: [], schedules: [], works: { total: 0, running: 0 } }),
    'todo.list': () => { throw new ApiError('refused', 'not asked here') },
    'todo.add': () => { throw new ApiError('refused', 'not asked here') },
    'todo.change': () => { throw new ApiError('refused', 'not asked here') },
    'work.submit': (params) => {
      seen.push(params)
      return { work: 'work:1', status: 'running', base, key: 'k', duplicate: false }
    },
    'work.show': ({ work }) => {
      throw new ApiError('not_found', `no Work ${work}`)
    },
    'work.wait': ({ work }) => ({ id: work, status: 'running' }),
    'work.publish': () => { throw new ApiError('refused', 'no passed candidate') },
    'work.list': () => ({ works: [] }),
    'research.list': () => ({ results: [] }),
    'research.show': () => { throw new ApiError('refused', 'not asked here') },
    'research.change': () => { throw new ApiError('refused', 'not asked here') },
    'research.cleanable': () => { throw new ApiError('refused', 'not asked here') },
    'research.clean': () => { throw new ApiError('refused', 'not asked here') },
    'research.findings': () => { throw new ApiError('refused', 'not asked here') },
    'research.insights': () => { throw new ApiError('refused', 'not asked here') },
    'research.record': () => { throw new ApiError('refused', 'not asked here') },
    'work.report': () => ({ works: { total: 0, byWorkflow: {}, byStatus: { succeeded: 0, failed: 0, running: 0 } }, pullRequests: { recorded: 0, open: 0, merged: 0, closed: 0, mergedWithoutRepair: 0, repairWorks: 0, repairsPerPullRequest: 0, unknown: [] }, acceptedOutcomes: { count: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, durationMs: 0, attempts: 0, attemptsWithoutUsage: 0, attemptsWithoutCost: 0 }, criteria: { declared: 0, met: 0, worksWithoutReport: 0 }, timeToMerge: { count: 0 }, failures: [], workers: [], schedules: [], scheduleDuration: { count: 0 }, replays: [] }),
    'worker.list': () => ({ workers: [] }),
    'account.list': () => ({ accounts: [] }),
    'artifact.read': (params) => {
      seen.push(params)
      return { id: params.artifact, kind: 'text', bytes: 0, offset: params.offset, text: '', more: false }
    },
  }
}

async function withHost(t: TestContext, seen: unknown[] = []): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), 'system-cli-'))
  const served = await serve(socketPath(home), (name, params) => perform(handlers(seen), name, params))
  t.after(async () => {
    await served.close()
    rmSync(home, { recursive: true, force: true })
  })
  return home
}

interface Outcome {
  status: number | null
  stdout: string
  stderr: string
}

function system(home: string, args: string[], stdin = ''): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ENTRY, ...args], { env: { PATH: process.env.PATH, SYSTEM_HOME: home }, stdio: 'pipe' })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
    child.stdin.end(stdin)
  })
}

test('flags reach the Host with the types its parameters have, a value of - comes from standard input, and the result is printed as JSON', async (t) => {
  const seen: unknown[] = []
  const home = await withHost(t, seen)
  const submitted = await system(home, ['work', 'submit', '--repository', '/r', '--task', '-'], 'title: A Task\ngoal: a long task\n')
  assert.deepEqual([submitted.status, submitted.stderr], [0, ''])
  assert.equal(submitted.stdout, JSON.stringify(receipt, null, 2) + '\n')
  const file = join(home, 'task.yml')
  writeFileSync(file, 'title: A Task\ngoal: a long task\n')
  const fromFile = await system(home, ['work', 'submit', '--repository', '/r', '--task', file])
  assert.equal(fromFile.status, 0, fromFile.stderr)
  // None of these is cut: a comment on a line of its own, a block text, and a quoted text with a comment after it.
  writeFileSync(file, '# The Task\ntitle: "PR #252" # quoted\ngoal: |  # a block\n  PR #252 is wrong\ncontext:\n  # above the text\n  See issue#7\n  and C#\nconstraints: # two\n  - one\n  # between\n  - \'two #2\'\n  - !todo three\nknown:\n  # none yet\n# the end\n')
  const whole = await system(home, ['work', 'submit', '--task', file])
  assert.equal(whole.status, 0, whole.stderr)
  assert.match(whole.stderr, /Unresolved tag: !todo/, 'a tag that is dropped is said')
  const read = await system(home, ['artifact.read', '--artifact', 'x', '--offset', '10', '--maxBytes', '20'])
  assert.equal(read.status, 0, read.stderr)
  const piped = await system(home, ['artifact.read', '--artifact', '-'], 'x\n\n')
  assert.equal(piped.status, 0, piped.stderr)
  assert.deepEqual(seen, [
    { repository: '/r', task: { title: 'A Task', goal: 'a long task' }, workflow: 'development' },
    { repository: '/r', task: { title: 'A Task', goal: 'a long task' }, workflow: 'development' },
    { task: { title: 'PR #252', goal: 'PR #252 is wrong\n', context: 'See issue#7 and C#', constraints: ['one', 'two #2', 'three'], known: null }, workflow: 'development' },
    { artifact: 'x', offset: 10, maxBytes: 20 },
    // Only the final newline goes.
    { artifact: 'x\n', offset: 0, maxBytes: 65536 },
  ])
})

test('help lists every operation with its summary, and the help of an operation lists its parameters', async (t) => {
  const home = await withHost(t)
  for (const args of [['help'], []]) {
    const all = await system(home, args)
    assert.equal(all.status, 0)
    for (const name of operationNames) assert.ok(all.stdout.includes(name) && all.stdout.includes(operations[name].summary), name)
  }
  for (const args of [['help', 'work.submit'], ['work', 'submit', '--help']]) {
    const one = await system(home, args)
    assert.equal(one.status, 0, one.stderr)
    assert.match(one.stdout, /--repository <string> {2}\(optional\) {2}Absolute path of a repository/)
    assert.match(one.stdout, /--ref <string> {2}\(optional\)/)
    assert.ok(one.stdout.includes('Object parameters read a YAML map from a file, or from standard input with -.'))
  }
  assert.match((await system(home, ['help', 'work.wait'])).stdout, /--limit <number> {2}\(default 3600\)/)
  assert.match((await system(home, ['help', 'artifact.read'])).stdout, /--maxBytes <integer> {2}\(default 65536\)/)
})

test('what the command line cannot send exits 2, names what is valid, and never reaches the Host', async (t) => {
  const seen: unknown[] = []
  const home = await withHost(t, seen)
  const operation = await system(home, ['work', 'frobnicate'])
  assert.deepEqual([operation.status, operation.stdout], [2, ''])
  for (const name of operationNames) assert.ok(operation.stderr.includes(name), name)
  const flag = await system(home, ['work.submit', '--surprise', '1'])
  assert.deepEqual([flag.status, flag.stdout], [2, ''])
  for (const name of ['--repository', '--task', '--workflow', '--ref', '--key']) assert.ok(flag.stderr.includes(name), name)
  assert.equal((await system(home, ['work.show', '--work'])).status, 2, 'a flag without its value')
  assert.equal((await system(home, ['artifact.read', '--artifact', 'x', '--offset', 'ten'])).status, 2, 'a number that is not one')
  for (const [name, text] of [['bad.yml', 'title: ['], ['scalar.yml', 'a string'], ['list.yml', '- item']]) {
    const file = join(home, name!)
    writeFileSync(file, text!)
    const invalid = await system(home, ['work.submit', '--task', file])
    assert.equal(invalid.status, 2)
    assert.ok(invalid.stderr.includes(file), invalid.stderr)
  }
  // A plain YAML value ends where a space and # begin a comment.
  const cuts: [text: string, field: string, line: number][] = [
    ['title: Repair PR #252\ngoal: g\n', 'title', 1],
    ['title: t\ngoal: The report of\n  PR #252 is wrong\n', 'goal', 3],
    // The next line does not parse; the cut is what the writer has to repair.
    ['title: t\ngoal: The report of PR #252\n  is wrong\ncontext: c\n', 'goal', 2],
    ['constraints:\n  - one\n  - keep PR #252\n', 'constraints[1]', 3],
    ['constraints: [one, # the first\n  two]\n', 'constraints[0]', 1],
    ['acceptance:\n  - id: a\n    requirement: As in\t#252\n', 'acceptance[0].requirement', 3],
  ]
  // Quoted, these would become a text, so the advice is to move the comment.
  const moved: typeof cuts = [
    ['title: t\ngoal: #252 is wrong\n', 'goal', 2],
    ['title: t\nknown: !!str # none yet\n', 'known', 2],
    ['title: t\nknown: 5 # five\n', 'known', 2],
    ['title: t\nknown: true # yes\n', 'known', 2],
  ]
  await Promise.all([...cuts, ...moved].map(async ([text, field, line], index) => {
    const file = join(home, `cut-${index}.yml`)
    writeFileSync(file, text)
    // The first goes through standard input, the others through a file.
    const cut = await system(home, ['work.submit', '--task', index === 0 ? '-' : file], text)
    assert.deepEqual([cut.status, cut.stdout], [2, ''], text)
    assert.ok(cut.stderr.includes(`: ${field} on line ${line} `) && (index < cuts.length ? /Quote the value.*\|/ : /Move the comment to a line of its own/).test(cut.stderr), cut.stderr)
  }))
  for (const [args, named] of [
    [['todo.change', '--project', 'p', '--id', 'x', '--pulls', '12', '--pulls', '15'], '--pulls'],
    [['todo.change', '--project', 'p', '--id', 'x', '--title', '-', '--note', '-'], '--note'],
    [['work.submit', '--task', '-', '--key', '-'], '--key'],
  ] as const) {
    const twice = await system(home, [...args], 'title: t\n')
    assert.deepEqual([twice.status, twice.stdout], [2, ''], twice.stderr)
    assert.ok(twice.stderr.includes(named), twice.stderr)
  }
  assert.deepEqual(seen, [])
})

test('an operation the Host refuses exits 1 with its code on one line of stderr and nothing on stdout', async (t) => {
  const home = await withHost(t)
  const outcome = await system(home, ['work', 'show', '--work', 'work:nope'])
  assert.deepEqual([outcome.status, outcome.stdout, outcome.stderr], [1, '', 'not_found: no Work work:nope\n'])
  const invalid = await system(home, ['work.submit', '--repository', '/r'])
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /^invalid_params: [^\n]+\n$/)
})

test('with no Host running it exits 3 and says not connected', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-cli-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const outcome = await system(home, ['work', 'list'])
  assert.deepEqual([outcome.status, outcome.stdout], [3, ''])
  assert.match(outcome.stderr, /^not connected/)
})

test('a wait ends near its limit when the Host takes the connection and never answers', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-cli-'))
  const silent = createServer((socket) => void socket.resume())
  await new Promise<void>((resolve) => silent.listen(socketPath(home), resolve))
  t.after(() => {
    silent.close()
    rmSync(home, { recursive: true, force: true })
  })
  const started = performance.now()
  const outcome = await system(home, ['work', 'wait', '--work', 'work:1', '--limit', '1'])
  const seconds = (performance.now() - started) / 1000
  assert.deepEqual([outcome.status, outcome.stdout], [1, ''])
  assert.match(outcome.stderr, /^not_answering: the Host did not answer work\.wait within [23](\.\d+)? s;/)
  // The start of the process is in it, and the machine may be busy.
  assert.ok(seconds < 15, `ended after ${seconds} s`)
})

/** `system work wait` in this process, with `answer` as the Host: a late answer takes up to 30 s on a real socket. */
async function waiting(limit: string, answer: (call: number) => string | ApiError) {
  const limits: number[] = []
  const timeouts: (number | undefined)[] = []
  let stdout = ''
  let stderr = ''
  const started = performance.now()
  const status = await run(['work', 'wait', '--work', 'work:1', '--limit', limit], {
    async call(_name, params, timeoutMs) {
      limits.push((params as { limit: number }).limit)
      timeouts.push(timeoutMs)
      await new Promise((resolve) => setTimeout(resolve, 50))
      const next = answer(limits.length)
      if (next instanceof ApiError) throw next
      return { id: 'work:1', status: next }
    },
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    readStdin: async () => '',
  })
  return { status, stdout, stderr, limits, timeouts, seconds: (performance.now() - started) / 1000 }
}

const late = new ApiError('not_answering', 'the Host did not answer')

test('a wait asks again after a late answer, each time for what is left of its limit', async () => {
  const done = await waiting('3600', (call) => (call === 4 ? 'succeeded' : call === 2 ? 'running' : late))
  assert.deepEqual([done.status, done.stderr, JSON.parse(done.stdout || 'null')], [0, '', { id: 'work:1', status: 'succeeded' }])
  assert.equal(done.limits.length, 4)
  assert.deepEqual(done.timeouts, Array(4).fill(30_000), 'no call waits longer than any other call of a client')
  // Each call took 50 ms, so what is left shrinks from call to call.
  for (let call = 1; call < done.limits.length; call++) assert.ok(done.limits[call]! < done.limits[call - 1]! - 0.04, done.limits.join(' '))

  const silent = await waiting('1', () => late)
  assert.deepEqual([silent.status, silent.stdout, silent.stderr], [1, '', 'not_answering: the Host did not answer\n'])
  assert.ok(silent.limits.length > 1 && silent.seconds >= 1, `${silent.limits.length} calls in ${silent.seconds} s`)

  // The Host answers `running` when the limit it was given passes, so each call has a margin after that.
  silent.timeouts.forEach((timeout, call) => assert.ok(Math.abs(timeout! - silent.limits[call]! * 1000 - 2000) <= 1, `${timeout} ms for ${silent.limits[call]} s`))

  const answeredOnce = await waiting('1', (call) => (call === 1 ? 'running' : late))
  assert.deepEqual([answeredOnce.status, JSON.parse(answeredOnce.stdout || 'null')], [5, { id: 'work:1', status: 'running' }])

  const stopped = await waiting('3600', (call) => (call === 1 ? 'running' : new ApiError('not_connected', 'no Host')))
  assert.deepEqual([stopped.status, stopped.limits.length], [3, 2])
})
