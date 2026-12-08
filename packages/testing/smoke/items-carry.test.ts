/**
 * Smoke test for `system items carry <id> --repo <path>` (Item sch-1) through a real Host with the `fakes` row.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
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
  workers: ['repo.write', 'develop.implement', 'tier.standard'],
  verifiers: ['code.required-checks'],
  effects: ['git.publish'],
})

const system = (args: string[]) => cli.run(args)
const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [])

let project = ''

before(async () => {
  assert.equal(system(['init']).status, 0)
  writeFileSync(patch, FAKES_ON)
  await cli.start({ env: { SYSTEM_FAKE_LOG: log } })
  project = mkdtempSync(join(home, 'repo-'))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(
    join(project, 'STATUS.md'),
    '# Project\n\nAim: smoke test\n\n## Items\n\n- [ ] a-1 Ready item `STATUS.md`: "smoke test"\n- [ ] a-2 Blocked item (after: a-1)\n',
  )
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

test('sch-2: system items carry --repo <path> without an Item ID runs a pass over two Ready Items through a real Host', () => {
  const passRepo = mkdtempSync(join(home, 'pass-repo-'))
  const git = (...args: string[]) => gitIn(passRepo, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(
    join(passRepo, 'STATUS.md'),
    '# Pass\n\nAim: smoke test\n\n## Items\n\n- [ ] p-1 First ready `STATUS.md`: "smoke test"\n- [ ] p-2 Second ready `STATUS.md`: "smoke test"\n- [ ] p-3 Blocked (after: p-1)\n- [ ] p-4 Unanchored\n',
  )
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
  writeFileSync(join(spentRepo, 'STATUS.md'), '# Spent\n\nAim: smoke test\n\n## Items\n\n- [ ] s-1 Already finished `STATUS.md`: "smoke test"\n')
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
                title: 'Already finished `STATUS.md`: "smoke test"',
                state: 'todo',
                line: '[ ] s-1 Already finished `STATUS.md`: "smoke test" - todo: nobody',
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
