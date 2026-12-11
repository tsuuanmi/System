/**
 * Smoke test for `system items carry <id> --repo <path>` (Item sch-1) through a real Host with the `fakes` row.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { stringify } from 'yaml'
import { hostClient, openCurrent, type HostClient } from '@system/host-protocol/client'
import { carryPass } from '@system/schedule'
import { systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { mergedWork } from '../support/records.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-items-carry', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
const log = join(home, 'fake-calls.log')
const FAKES_ON = withFakes({
  workers: ['repo.write', 'develop.implement', 'web.search', 'tier.standard'],
  verifiers: ['code.required-checks'],
  effects: ['git.publish'],
})

const system = (args: string[]) => cli.run(args)
const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [])

let project = ''

function writeItem(dir: string, id: string, title: string, opts: { anchor?: string; after?: string[]; workflow?: string } = {}): void {
  mkdirSync(join(dir, '.system', 'items'), { recursive: true })
  writeFileSync(
    join(dir, '.system', 'items', `${id}.yaml`),
    stringify({
      id,
      title,
      goal: `Carry out ${id}`,
      anchors: opts.anchor === undefined ? [] : [{ path: 'README.md', excerpt: opts.anchor }],
      files: [{ path: 'README.md', why: 'smoke test' }],
      tests: [{ path: `tests/${id}.test.ts`, name: id }],
      entryNone: 'smoke test',
      doneWhen: [{ text: 'it passes' }],
      ...(opts.after ? { after: opts.after } : {}),
      ...(opts.workflow ? { workflow: opts.workflow } : {}),
    }),
  )
}

before(async () => {
  assert.equal(system(['init']).status, 0)
  writeFileSync(patch, FAKES_ON)
  await cli.start({ env: { SYSTEM_FAKE_LOG: log } })
  project = mkdtempSync(join(home, 'repo-'))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(project, 'README.md'), 'smoke test\n')
  writeItem(project, 'a-1', 'Ready item', { anchor: 'smoke test' })
  writeItem(project, 'a-2', 'Blocked item', { anchor: 'smoke test', after: ['a-1'] })
  mkdirSync(join(project, 'workflows'), { recursive: true })
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('sch-1: system items carry carries a Ready Item through a real Host and skips a Blocked Item', () => {
  rmSync(log, { force: true })
  const blocked = system(['items', 'carry', 'a-2', '--repo', project])
  assert.equal(blocked.status, 1)
  assert.match(blocked.stderr, /blocked by a-1/i)
  assert.equal(JSON.parse(blocked.stdout).outcome, 'skipped')
  assert.deepEqual(calls(), [])

  const carried = system(['items', 'carry', 'a-1', '--repo', project])
  const record = JSON.parse(carried.stdout) as { item: string; works: string[]; outcome: string; account: string | null; tokens: number; cost: number | null }
  assert.equal(record.item, 'a-1')
  assert.equal(record.works.length, 1)
  assert.equal(record.outcome, 'succeeded')
  assert.equal(record.account, 'fake-worker')
  assert.equal(carried.status, 1, 'exits 0 only when merged or held')
  assert.deepEqual(
    calls().map((l) => l.split(' ')[1]),
    ['implement'],
  )
})

test('itemf-3: a Pass over a file Item gives the Worker a Task whose context holds the item@1 Artifact of that file, at the commit it was read at', async () => {
  const fileRepo = mkdtempSync(join(home, 'file-repo-'))
  const git = (...args: string[]) => gitIn(fileRepo, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(fileRepo, 'README.md'), 'hello world\n')
  const yaml = [
    'id: f-1',
    'title: File item',
    'goal: Carry out f-1',
    'anchors:',
    '  - path: README.md',
    '    excerpt: hello world',
    'files:',
    '  - path: README.md',
    '    why: already there',
    'tests:',
    '  - path: tests/f-1.test.ts',
    '    name: f-1',
    'entryNone: smoke test',
    'doneWhen:',
    '  - text: it passes',
    '',
  ].join('\n')
  mkdirSync(join(fileRepo, '.system', 'items'), { recursive: true })
  writeFileSync(join(fileRepo, '.system', 'items', 'f-1.yaml'), yaml)
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
  const commit = git('rev-parse', 'HEAD').trim()

  rmSync(log, { force: true })
  const res = system(['items', 'carry', '--repo', fileRepo])
  const reportId = res.stdout.trim()
  assert.match(reportId, /^sha256:[0-9a-f]{64}$/, `expected report Artifact ID, got: ${res.stdout}\n${res.stderr}`)
  const realHost = hostClient({
    open: (who, opts) => openCurrent(home, who, opts),
    err: () => undefined,
  })
  const works = (await realHost.call('work.list', {})).filter((w) => w.item === 'f-1')
  assert.equal(works.length, 1)
  const work = await realHost.call('work.show', { workId: works[0]!.id })
  const taskId = (work.events[0] as { input?: string }).input
  assert.ok(taskId, 'expected admitted event to have input Task ID')
  const taskShown = (await realHost.call('artifact.show', { id: taskId })) as {
    state: string
    envelope: { content: { item?: string; instructions: string; context?: string[] } }
  }
  assert.equal(taskShown.state, 'stored')
  const task = taskShown.envelope.content
  assert.equal(task.item, 'f-1')
  assert.match(task.instructions, /f-1/)
  assert.match(task.instructions, /goal: Carry out f-1/)
  assert.ok(task.context?.length, 'expected Task context to hold the item@1 Artifact')
  const contextEnvelopes = await Promise.all(
    task.context!.map(
      (id) =>
        realHost.call('artifact.show', { id }) as Promise<{
          state: string
          envelope: { kind: string; schemaVersion: number; subject?: { type: string; ref: string }; content: Record<string, unknown> }
        }>,
    ),
  )
  const itemEnv = contextEnvelopes.find((e) => e.state === 'stored' && e.envelope.kind === 'item' && e.envelope.schemaVersion === 1)?.envelope
  assert.ok(itemEnv, 'expected an item@1 Artifact in Task context')
  assert.deepEqual(itemEnv.subject, { type: 'git-commit', ref: commit })
  assert.equal(itemEnv.content.id, 'f-1')
  assert.equal(itemEnv.content.goal, 'Carry out f-1')
})

test('sch-2: system items carry --repo <path> without an Item ID runs a pass over two Ready Items through a real Host', () => {
  const passRepo = mkdtempSync(join(home, 'pass-repo-'))
  const git = (...args: string[]) => gitIn(passRepo, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(passRepo, 'README.md'), 'smoke test\n')
  writeItem(passRepo, 'p-1', 'First ready', { anchor: 'smoke test' })
  writeItem(passRepo, 'p-2', 'Second ready', { anchor: 'smoke test' })
  writeItem(passRepo, 'p-3', 'Blocked', { anchor: 'smoke test', after: ['p-1'] })
  writeItem(passRepo, 'p-4', 'Unanchored')
  mkdirSync(join(passRepo, 'workflows'), { recursive: true })
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')

  rmSync(log, { force: true })
  const res = system(['items', 'carry', '--repo', passRepo])
  const reportId = res.stdout.trim()
  assert.match(reportId, /^sha256:[0-9a-f]{64}$/, `expected report Artifact ID, got: ${res.stdout}`)
  const cat = system(['artifact', 'cat', reportId])
  assert.equal(cat.status, 0, cat.stderr)
  assert.match(cat.stdout, /\| p-1 \|.*\| succeeded \| fake-worker \|/)
  assert.match(cat.stdout, /\| p-2 \|.*\| succeeded \| fake-worker \|/)
  assert.match(cat.stdout, /- p-4 \([^)]*\): needs Anchors: no Anchor/)
  assert.doesNotMatch(cat.stdout, /\| p-4 \|/, 'a skipped Item is not a row of the table, so it is not counted failed')
  assert.deepEqual(
    calls().map((l) => l.split(' ')[1]),
    ['implement', 'implement'],
  )
})

test('anchorfix-2: an Item whose earlier Work merged is reported skipped with exit 0 through a real Host', async () => {
  const spentRepo = mkdtempSync(join(home, 'spent-repo-'))
  const git = (...args: string[]) => gitIn(spentRepo, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(spentRepo, 'README.md'), 'smoke test\n')
  writeItem(spentRepo, 's-1', 'Already finished', { anchor: 'smoke test' })
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')

  await cli.stop()
  const db = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  const work = mergedWork('work:merged-s1', { item: { id: 's-1', repository: realpathSync(spentRepo) } })
  db.prepare('INSERT OR REPLACE INTO u_system_work_work (key, value) VALUES (?, ?)').run(work.id, JSON.stringify(work))
  db.close()
  await cli.start({ env: { SYSTEM_FAKE_LOG: log } })

  rmSync(log, { force: true })
  const realHost = hostClient({
    open: (who, opts) => openCurrent(home, who, opts),
    err: () => undefined,
  })
  // Simulate the Pass having read s-1 as todo just before its earlier Work merged; every other RPC (including task.new and artifact.put) hits the real Host.
  const host = {
    ...realHost,
    call: (method: string, params: unknown) =>
      method === 'status.items'
        ? Promise.resolve({
            repository: realpathSync(spentRepo),
            ref: 'HEAD',
            items: [
              {
                id: 's-1',
                listed: true,
                title: 'Already finished',
                state: 'todo',
                line: '[ ] s-1 Already finished - todo: nobody',
              },
            ],
            notes: [],
            missing: false,
          })
        : realHost.call(method as never, params as never),
  } as unknown as HostClient
  let out = ''
  let err = ''
  const code = await carryPass(host, [spentRepo], { home }, { out: (s) => (out += s), err: (s) => (err += s) })
  assert.equal(code, 0, err)
  assert.match(err, /skipping s-1: Item s-1 already finished in Work work:merged-s1/)
  assert.doesNotMatch(err, /s-1 failed:/)
  const reportId = out.trim()
  assert.match(reportId, /^sha256:[0-9a-f]{64}$/, `expected report Artifact ID, got: ${out}`)
  const cat = system(['artifact', 'cat', reportId])
  assert.equal(cat.status, 0, cat.stderr)
  assert.match(cat.stdout, /- s-1 \([^)]*\): Item s-1 already finished in Work work:merged-s1/)
  assert.doesNotMatch(cat.stdout, /\| s-1 \|/)
  assert.deepEqual(calls(), [])
})

test('i-12: an Item with workflow: investigate is done after its Work succeeded, the Item after it is Ready, and a second Pass does not carry it out again', () => {
  const dir = mkdtempSync(join(home, 'investigate-repo-'))
  const git = (...args: string[]) => gitIn(dir, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(dir, 'README.md'), 'smoke test\n')
  writeItem(dir, 'v-1', 'Look into it', { anchor: 'smoke test', workflow: 'investigate' })
  writeItem(dir, 'v-2', 'Act on it', { anchor: 'smoke test', after: ['v-1'] })
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
  const states = () => {
    const read = system(['status', '--repo', dir])
    assert.equal(read.status, 0, read.stderr)
    return read.stdout
  }
  assert.match(states(), /\[ \] v-2 .*blocked by v-1/)

  rmSync(log, { force: true })
  const carried = system(['items', 'carry', 'v-1', '--repo', dir])
  assert.equal(JSON.parse(carried.stdout).outcome, 'succeeded', carried.stdout + carried.stderr)
  assert.deepEqual(
    calls().map((l) => l.split(' ')[1]),
    ['investigate'],
  )
  const after = states()
  assert.match(after, /\[x\] v-1 .*- done; last work:\S+, sha256:[0-9a-f]{64}/)
  assert.doesNotMatch(after, /\[ \] v-2 .*blocked/)
  assert.match(after, /\[ \] v-2 .*todo: nobody/)

  rmSync(log, { force: true })
  system(['items', 'carry', '--repo', dir])
  assert.deepEqual(
    calls().map((l) => l.split(' ')[1]),
    ['implement'],
    'only v-2 is carried out',
  )
})

test('sch-5: system items carry --schedule <file> --check starts nothing and names a repository whose status cannot be read', () => {
  const schedule = join(home, 'check.yaml')
  writeFileSync(schedule, `kind: items\nrepositories: [${project}, ${join(home, 'no-such-repo')}]\nat: daily\n`)
  rmSync(log, { force: true })
  const res = system(['items', 'carry', '--schedule', schedule, '--check'])
  assert.equal(res.status, 1)
  assert.match(res.stderr, /no-such-repo: status cannot be read/)
  assert.equal(res.stdout, '')
  assert.deepEqual(calls(), [])
})

test('pass-1: bad `at` in Schedule and a Host that never answers each notify a local HTTP listener and exit 1', async () => {
  const received: string[] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
    })
    req.on('end', () => {
      received.push(Buffer.concat(chunks).toString('utf8'))
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('ok')
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('expected TCP address')
  const url = `http://127.0.0.1:${addr.port}/notify`
  const emptyHome = mkdtempSync(join(home, 'no-host-'))
  try {
    const badAt = join(home, 'bad-at.yaml')
    writeFileSync(badAt, `kind: items\nrepositories: [${project}]\nat: "not-a-valid-calendar-expression"\n`)
    const bad = await cli.runAsync(['items', 'carry', '--schedule', badAt], { env: { SYSTEM_SCHEDULE_NOTIFY_URL: url } }).done
    assert.equal(bad.status, 1)
    assert.match(bad.stderr, /at:/)
    assert.equal(received.length, 1)
    assert.ok(!received[0]!.includes('\n'))
    assert.match(received[0]!, /at:/)

    const good = join(home, 'good.yaml')
    writeFileSync(good, `kind: items\nrepositories: [${project}]\nat: daily\n`)
    const dead = await cli.runAsync(['items', 'carry', '--schedule', good], {
      env: {
        DSH_HOME: emptyHome,
        SYSTEM_SCHEDULE_NOTIFY_URL: url,
        SYSTEM_CONNECT_RETRY_MS: '50',
        SYSTEM_SCHEDULE_HOST_WAIT_MS: '150',
        SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS: '50',
      },
    }).done
    assert.equal(dead.status, 1)
    assert.match(dead.stderr, /Host/i)
    assert.equal(received.length, 2)
    assert.ok(!received[1]!.includes('\n'))
    assert.match(received[1]!, /cause:.*Host/i)
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
    rmSync(emptyHome, { recursive: true, force: true })
  }
})

test('i-13: the Task of an Item after two investigate Items holds their report and sources Artifacts in after order and names them by Item; an Item with no after gets the same Task as before', async () => {
  const dir = mkdtempSync(join(home, 'results-repo-'))
  const git = (...args: string[]) => gitIn(dir, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(dir, 'README.md'), 'smoke test\n')
  writeItem(dir, 'w-1', 'First question', { anchor: 'smoke test', workflow: 'investigate' })
  writeItem(dir, 'w-2', 'Second question', { anchor: 'smoke test', workflow: 'investigate' })
  writeItem(dir, 'w-3', 'Merge them', { anchor: 'smoke test', after: ['w-2', 'w-1'] })
  writeItem(dir, 'w-4', 'Alone', { anchor: 'smoke test' })
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
  const realHost = hostClient({ open: (who, opts) => openCurrent(home, who, opts), err: () => undefined })
  const resultsOf = async (item: string) => {
    const works = (await realHost.call('work.list', {})).filter((w) => w.item === item)
    assert.equal(works.length, 1)
    const work = await realHost.call('work.show', { workId: works[0]!.id })
    const terminal = work.events.findLast((e) => e.type === 'terminal') as { results: Record<string, string> }
    return Object.entries(terminal.results)
  }
  const taskOf = async (stdout: string) => {
    const shown = (await realHost.call('artifact.show', { id: stdout.trim() })) as {
      envelope: { content: { instructions: string; context?: string[] } }
    }
    return shown.envelope.content
  }
  assert.equal(JSON.parse(system(['items', 'carry', 'w-1', '--repo', dir]).stdout).outcome, 'succeeded')
  assert.equal(JSON.parse(system(['items', 'carry', 'w-2', '--repo', dir]).stdout).outcome, 'succeeded')
  const first = await resultsOf('w-1')
  const second = await resultsOf('w-2')
  assert.deepEqual(
    first.map(([name]) => name),
    ['investigate.report', 'investigate.sources'],
  )

  const made = system(['task', 'new', '--text', 'merge', '--repo', dir, '--item', 'w-3'])
  assert.equal(made.status, 0, made.stderr)
  const task = await taskOf(made.stdout)
  // `after` order: w-2 first, then w-1 (after the Item's own item@1 Artifact); each result by Item, step and output.
  assert.equal(task.context?.length, 5)
  assert.deepEqual(
    task.context!.slice(1),
    [...second, ...first].map(([, id]) => id),
  )
  const lines = task.instructions.split('\n').filter((l) => l.startsWith('Item w-'))
  assert.deepEqual(
    lines.map((l) => l.slice(0, 11)),
    ['Item w-2 (S', 'Item w-1 (F'],
  )
  for (const [item, results] of [
    ['w-2', second],
    ['w-1', first],
  ] as const)
    for (const [name, id] of results)
      assert.ok(
        task.instructions.split('\n').some((l) => l.startsWith(`Item ${item} `) && l.includes(`${name}: ${id}`)),
        `${item} ${name}`,
      )

  // An Item with no after: its Task has no result lines and only its own item@1 Artifact in context.
  const alone = await taskOf(system(['task', 'new', '--text', 'alone', '--repo', dir, '--item', 'w-4']).stdout)
  assert.doesNotMatch(alone.instructions, /Results of the Items this one comes after:/)
  assert.equal(alone.context?.length, 1)
})
