/**
 * H4b: the CLI as a thin client of the Host. A real Host on a throwaway home
 * with the `fakes` row on; a Worker held in it by a file (SYSTEM_FAKE_HOLD_FILE)
 * keeps a Work running while the CLI that followed it goes away.
 */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection, createServer, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { stringify } from 'yaml'
import { connectMcp } from '../support/mcp.ts'
import { entryOf, repo, systemCli, type Running } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { mergedWork } from '../support/records.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-cli-host')
const home = cli.home
const hold = join(home, 'hold')
const held = { SYSTEM_FAKE_HOLD_AT: 'task', SYSTEM_FAKE_HOLD_FILE: hold }
const system = (...args: string[]) => cli.run(args)
const status = (workId: string) => (JSON.parse(system('work', 'show', workId).stdout) as { state: { status: string } }).state.status

/** One MCP tool call through a short-lived `system mcp` on this Host (the client path of a caller session): its JSON result. */
async function tool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'cli-host' })
  try {
    const result = await client.callTool({ name, arguments: args })
    const text = (result.content as { text: string }[])[0]!.text
    assert.notEqual(result.isError, true, text)
    return JSON.parse(text) as Record<string, unknown>
  } finally {
    await client.close()
  }
}

/** `.system/items/<id>.yaml`, anchored on the README `a project`. */
const itemFile = (id: string, title: string, more: Record<string, unknown> = {}): Record<string, string> => ({
  [`.system/items/${id}.yaml`]: stringify({
    id,
    title,
    goal: `Carry out ${id}`,
    anchors: [{ path: 'README.md', excerpt: 'a project' }],
    files: [{ path: 'README.md', why: 'already there' }],
    tests: [],
    entryNone: 'smoke fixture',
    doneWhen: [{ text: 'it runs' }],
    ...more,
  }),
})

/** Commits `files` into the repository `dir`. */
function commitFiles(dir: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  gitIn(dir, ['add', '.'])
  gitIn(dir, ['commit', '-qm', 'items'])
}

const until = async (what: string, ok: () => boolean | Promise<boolean>, ms = 120_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await ok()) return
  assert.fail(`timed out waiting for ${what}`)
}

/** The Work ID a following command printed first, once the Worker holds the attempt. */
async function admitted(run: Running): Promise<string> {
  // A refused submit (no Worker for the capability) exits without an ID: fail with its error, not after `until`'s bound.
  let exited: string | undefined
  void run.done.then((ran) => {
    exited = `work submit exited ${ran.status ?? ran.signal} before printing a Work ID: ${ran.stderr}`
  })
  await until('the Work ID', () => {
    if (exited !== undefined && !run.stdout().includes('\n')) assert.fail(exited)
    return run.stdout().includes('\n')
  })
  const workId = run.stdout().split('\n')[0]!
  await until('the Worker to hold', () =>
    (JSON.parse(system('work', 'show', workId).stdout) as { events: { type: string }[] }).events.some((e) => e.type === 'dispatched'),
  )
  return workId
}

before(async () => {
  assert.equal(system('init').status, 0)
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), withFakes({ workers: ['repo.write'] }))
  await cli.start({ env: held })
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('with no Host, a command prints one line and exits 1', () => {
  const empty = systemCli('system-no-host')
  try {
    const ran = empty.run(['work', 'list'])
    assert.equal(ran.status, 1)
    assert.equal(ran.stdout, '')
    assert.equal(ran.stderr, `system: the System Host is not running for ${empty.home}: systemctl --user start system (or run: system host)\n`)
  } finally {
    rmSync(empty.home, { recursive: true, force: true })
  }
})

test('doctor boots DSH and reports that the Host answers', () => {
  const ran = system('doctor', '--json')
  assert.equal(ran.status, 0, ran.stderr)
  const { host } = JSON.parse(ran.stdout) as { host: { answering: boolean; detail: string } }
  assert.equal(host.answering, true)
  assert.match(host.detail, /^version \S+, pid \d+; operator socket answering$/)
  assert.match(system('doctor').stdout, /host\s+answering: version /)
})

test('an error is one line; SYSTEM_DEBUG=1 adds the stack', () => {
  const ran = system('work', 'show', 'work:nope')
  assert.equal(ran.status, 1)
  assert.equal(ran.stderr, 'system: no Work work:nope\n')
  const debug = cli.run(['work', 'show', 'work:nope'], { env: { SYSTEM_DEBUG: '1' } })
  assert.match(debug.stderr, /^system: .*no Work work:nope\n\s+at /)
})

test('work show --ndjson of an unknown Work is the same one-line error', () => {
  const ran = system('work', 'show', '--ndjson', 'work:nope')
  assert.equal(ran.status, 1)
  assert.equal(ran.stderr, 'system: no Work work:nope\n')
})

test('Ctrl-C detaches: exit 0, and the Work finishes in the Host', { timeout: 120_000 }, async () => {
  rmSync(hold, { force: true })
  const run = cli.runAsync(['work', 'submit', '--capability', 'repo.write'])
  const workId = await admitted(run)
  assert.equal(status(workId), 'running')
  run.child.kill('SIGINT')
  const ran = await run.done
  assert.equal(ran.status, 0, ran.stderr)
  assert.match(ran.stderr, new RegExp(`detached; ${workId} goes on in the Host`))
  assert.equal(status(workId), 'running', 'the Host still runs it')
  writeFileSync(hold, '')
  await until('the Work to finish', () => status(workId) === 'succeeded')
})

test('a submit killed as soon as it printed the Work ID leaves the Work running in the Host, not admitted and never started (Item submitrun-1)', {
  timeout: 120_000,
}, async () => {
  rmSync(hold, { force: true })
  const run = cli.runAsync(['work', 'submit', '--capability', 'repo.write'])
  await until('the Work ID', () => run.stdout().includes('\n'))
  run.child.kill('SIGKILL')
  await run.done
  const workId = run.stdout().split('\n')[0]!
  await until('the Worker to hold', () =>
    (JSON.parse(system('work', 'show', workId).stdout) as { events: { type: string }[] }).events.some((e) => e.type === 'dispatched'),
  )
  writeFileSync(hold, '')
  await until('the Work to finish', () => status(workId) === 'succeeded')
})

test('--cancel-on-interrupt cancels the Work at Ctrl-C and follows it to the end: exit 5', { timeout: 120_000 }, async () => {
  rmSync(hold, { force: true })
  const run = cli.runAsync(['work', 'submit', '--capability', 'repo.write', '--cancel-on-interrupt'])
  const workId = await admitted(run)
  run.child.kill('SIGINT')
  const ran = await run.done
  assert.equal(ran.status, 5, ran.stderr)
  assert.equal(status(workId), 'cancelled')
})

/** A `systemctl` on PATH that answers `show` for this home from the state in `file`; `bin` is put first on PATH. */
function fakeUnit(file: string, bin: string): Record<string, string> {
  mkdirSync(bin, { recursive: true })
  writeFileSync(
    join(bin, 'systemctl'),
    `#!/bin/sh\nprintf 'LoadState=loaded\\nActiveState=%s\\nEnvironment=DSH_HOME=%s PATH=/usr/bin\\n' "$(cat "${file}")" "$DSH_HOME"\n`,
  )
  chmodSync(join(bin, 'systemctl'), 0o755)
  return { PATH: `${bin}:${process.env.PATH}`, SYSTEM_WAIT_RETRY_MS: '50', SYSTEM_CONNECT_RETRY_MS: '50' }
}

test('work submit keeps following its Work across a Host restart and exits with the Work outcome', { timeout: 120_000 }, async () => {
  const state = join(home, 'unit-state')
  writeFileSync(state, 'active')
  rmSync(hold, { force: true })
  const run = cli.runAsync(['work', 'submit', '--capability', 'repo.write'], { env: fakeUnit(state, join(home, 'fake-bin')) })
  const workId = await admitted(run)
  writeFileSync(state, 'activating')
  process.kill(await cli.pid(), 'SIGKILL')
  await new Promise((resolve) => setTimeout(resolve, 1000))
  writeFileSync(hold, '')
  await cli.start({ env: held })
  writeFileSync(state, 'active')
  const ran = await run.done
  assert.equal(ran.status, 0, ran.stderr)
  assert.match(ran.stderr, /the Host is away/)
  assert.equal(status(workId), 'succeeded')
})

test('system status waits past the connect retry while the unit is activating and answers once the Host is back', { timeout: 120_000 }, async () => {
  const state = join(home, 'unit-state')
  writeFileSync(state, 'activating')
  process.kill(await cli.pid(), 'SIGKILL')
  const run = cli.runAsync(['status'], { env: fakeUnit(state, join(home, 'fake-bin')) })
  await new Promise((resolve) => setTimeout(resolve, 1000))
  await cli.start({ env: held })
  writeFileSync(state, 'active')
  const ran = await run.done
  assert.equal(ran.status, 0, ran.stderr)
  assert.doesNotMatch(ran.stderr, /not running/)
})

test('work submit exits 6 when the unit is inactive', { timeout: 120_000 }, async () => {
  const state = join(home, 'unit-state')
  writeFileSync(state, 'active')
  rmSync(hold, { force: true })
  const run = cli.runAsync(['work', 'submit', '--capability', 'repo.write'], { env: fakeUnit(state, join(home, 'fake-bin')) })
  const workId = await admitted(run)
  writeFileSync(state, 'inactive')
  process.kill(await cli.pid(), 'SIGKILL')
  const ran = await run.done
  assert.equal(ran.status, 6, ran.stderr)
  assert.match(ran.stderr, /systemctl --user start system/)
  assert.ok(ran.stderr.includes(`system work wait ${workId}`), ran.stderr)
  writeFileSync(hold, '')
  await cli.start({ env: held })
  await until('the Work to finish', () => status(workId) === 'succeeded')
})

test('work submit with no unit and no Host fails at once with exit 1', () => {
  const empty = systemCli('system-no-unit')
  try {
    // systemd knows no unit `system`.
    const bin = join(empty.home, 'fake-bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'systemctl'), "#!/bin/sh\nprintf 'LoadState=not-found\\nActiveState=inactive\\nEnvironment=\\n'\n")
    chmodSync(join(bin, 'systemctl'), 0o755)
    const ran = empty.run(['work', 'submit', '--capability', 'repo.write'], { env: { PATH: `${bin}:${process.env.PATH}`, DSH_HOME: empty.home } })
    assert.equal(ran.status, 1, ran.stderr)
    assert.match(ran.stderr, /the System Host is not running for/)
  } finally {
    rmSync(empty.home, { recursive: true, force: true })
  }
})

test('a write that is not a Work (MCP intent.new) reaches a real Host through the client and is stored', async () => {
  const id = (await tool('intent.new', { title: 'Through the client', body: 'Outcome.' })).intent as string
  assert.match(id, /^sha256:[0-9a-f]{64}$/)
  const shown = JSON.parse(system('artifact', 'show', id).stdout) as { envelope: { kind: string; content: { title: string } } }
  assert.equal(shown.envelope.kind, 'intent')
  assert.equal(shown.envelope.content.title, 'Through the client')
})

test('a timeout retries once with the same commandId: one Work', { timeout: 120_000 }, async () => {
  const proxyHome = join(home, 'proxy')
  mkdirSync(join(proxyHome, 'system'), { recursive: true })
  const seen: string[] = []
  let dropped = false
  const proxy = createServer((client) => {
    const host = createConnection(cli.socket)
    let upstream = ''
    let downstream = ''
    let lost: number | undefined
    client.on('data', (chunk) => {
      upstream += chunk
      for (let at = upstream.indexOf('\n'); at >= 0; at = upstream.indexOf('\n')) {
        const request = JSON.parse(upstream.slice(0, at)) as { id: number; method: string; params?: { commandId?: string } }
        upstream = upstream.slice(at + 1)
        // The Host also stays silent to the client's keepalive: a Host that shows a sign of life is never timed out.
        if (request.method === 'host.alive') continue
        if (request.method === 'work.submit') {
          seen.push(request.params!.commandId!)
          // The first submit reaches the Host, but its answer never comes back.
          if (!dropped) {
            dropped = true
            lost = request.id
          }
        }
        host.write(`${JSON.stringify(request)}\n`)
      }
    })
    host.on('data', (chunk) => {
      downstream += chunk
      for (let at = downstream.indexOf('\n'); at >= 0; at = downstream.indexOf('\n')) {
        const line = downstream.slice(0, at)
        downstream = downstream.slice(at + 1)
        if ((JSON.parse(line) as { id: number }).id !== lost) client.write(`${line}\n`)
      }
    })
    client.on('close', () => host.destroy())
    client.on('error', () => host.destroy())
    host.on('error', () => client.destroy())
  })
  await new Promise<void>((resolve) => proxy.listen(join(proxyHome, 'system', 'host.sock'), resolve))
  try {
    const before = system('work', 'list').stdout.split('\n').filter(Boolean).length
    // Asynchronously: the proxy lives in this process.
    const ran = await cli.runAsync(['work', 'submit', '--capability', 'repo.write', '--no-run'], {
      env: { DSH_HOME: proxyHome, SYSTEM_CALL_TIMEOUT_MS: '500' },
    }).done
    assert.equal(ran.status, 0, ran.stderr)
    assert.match(ran.stdout, /^work:[0-9a-f-]+\n$/)
    assert.equal(seen.length, 2)
    assert.equal(seen[0], seen[1], 'the retry reuses the commandId')
    assert.equal(system('work', 'list').stdout.split('\n').filter(Boolean).length, before + 1, 'one Work was admitted')
  } finally {
    proxy.close()
  }
})

test('a Host that does not answer is named, with the runbook', { timeout: 120_000 }, async () => {
  const silentHome = join(home, 'silent')
  mkdirSync(join(silentHome, 'system'), { recursive: true })
  const sockets: Socket[] = []
  const silent = createServer((socket) => {
    sockets.push(socket)
  })
  await new Promise<void>((resolve) => silent.listen(join(silentHome, 'system', 'host.sock'), resolve))
  try {
    const ran = cli.run(['work', 'list'], { env: { DSH_HOME: silentHome, SYSTEM_CALL_TIMEOUT_MS: '500' } })
    assert.equal(ran.status, 1)
    assert.match(ran.stderr, /^system: the System Host for \S+ is not answering .*docs\/operations\/recovery\.md.*\n$/)
  } finally {
    for (const socket of sockets) socket.destroy()
    silent.close()
  }
})

test('work wait on a silent Host exits 6 after the bound', { timeout: 120_000 }, async () => {
  const silentHome = join(home, 'silent-wait')
  mkdirSync(join(silentHome, 'system'), { recursive: true })
  const sockets: Socket[] = []
  const silent = createServer((socket) => {
    sockets.push(socket)
  })
  await new Promise<void>((resolve) => silent.listen(join(silentHome, 'system', 'host.sock'), resolve))
  const waiting = cli.runAsync(['work', 'wait', 'work:x'], {
    // Test-only outage and call-timeout bounds so the silent-Host path runs in under a second.
    env: { DSH_HOME: silentHome, SYSTEM_WAIT_RECONNECT_MS: '300', SYSTEM_CALL_TIMEOUT_MS: '500' },
  })
  try {
    const ran = await waiting.done
    assert.equal(ran.status, 6, ran.stderr)
    assert.match(ran.stderr, /did not answer/)
  } finally {
    waiting.child.kill('SIGTERM')
    await waiting.done
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => silent.close(() => resolve()))
  }
})

test('status shows an Item as todo, then doing while its Work runs; a second Work is refused unless forced', { timeout: 120_000 }, async () => {
  const project = realpathSync(mkdtempSync(join(home, 'project-')))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '-q', '-b', 'dev')
  writeFileSync(join(project, 'README.md'), 'a project\n')
  commitFiles(project, {
    ...itemFile('p-1', 'First'),
    ...itemFile('p-2', 'Second'),
    ...itemFile('p-3', 'Third', { after: ['p-2'] }),
  })
  // p-1 is done by a recorded Work that merged: the Host is stopped while the record is written, as the other smoke tests do.
  await cli.stop()
  const db = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  const merged = mergedWork('work:p1', { item: { id: 'p-1', repository: project } })
  db.prepare('INSERT OR REPLACE INTO u_system_work_work (key, value) VALUES (?, ?)').run(merged.id, JSON.stringify(merged))
  db.close()
  // The Host carries every unfinished Work on at start: release the held ones of earlier tests, and let them end before this test's own Work takes a slot.
  writeFileSync(hold, '')
  await cli.start({ env: held })
  await until('the Works of earlier tests to end', () =>
    system('work', 'list')
      .stdout.split('\n')
      .filter(Boolean)
      .every((line) => ['succeeded', 'failed', 'cancelled'].includes(line.trim().split(/\s+/)[1]!)),
  )
  const first = system('status', '--repo', project).stdout.split('\n')
  assert.match(first[0]!, /^\[x\] p-1 First - done; last work:p1, sha256:/, 'p-1 is done by the merged Work recorded for it')
  assert.deepEqual(first.slice(1, 3), ['[ ] p-2 Second - todo: nobody', '[ ] p-3 Third - todo (blocked by p-2)'])
  assert.match(first[3]!, /^note: read dev \(\w{12}\), no origin\/dev here$/)
  assert.match(system('status', '--repo', project, '--state', 'bogus').stderr, /--state is todo, doing or done/)
  const noLine = system('task', 'new', '--text', 'do p-9', '--repo', project, '--ref', 'dev', '--item', 'p-9')
  assert.equal(noLine.status, 1)
  assert.match(noLine.stderr, /Item p-9 has no file \.system\/items\/p-9\.yaml/)
  assert.equal(system('task', 'new', '--text', 'no repo', '--item', 'p-2').status, 1)
  const blocked = system('task', 'new', '--text', 'do p-3', '--repo', project, '--ref', 'dev', '--item', 'p-3')
  assert.equal(blocked.status, 1)
  assert.match(blocked.stderr, /Item p-3 is blocked by p-2/)
  assert.equal(system('task', 'new', '--text', 'do p-3', '--repo', project, '--ref', 'dev', '--item', 'p-3', '--force').status, 0)
  const made = system('task', 'new', '--text', 'do p-2', '--repo', project, '--ref', 'dev', '--item', 'p-2')
  assert.match(made.stdout, /^sha256:[0-9a-f]{64}\n$/, 'the Task ID alone on stdout')
  assert.match(made.stderr, /^base sha256:/)
  const task = made.stdout.trim()
  rmSync(hold, { force: true })
  const run = cli.runAsync(['work', 'submit', '--capability', 'repo.write', '--input', task])
  const workId = await admitted(run)
  const line = system('status', '--repo', project, '--item', 'p-2')
    .stdout.split('\n')
    .find((l) => !l.startsWith('note:'))!
  assert.match(line, new RegExp(`^\\[ \\] p-2 Second - doing: ${workId} step task on fake-worker since \\S+Z`))
  assert.equal(system('status', '--repo', project, '--state', 'doing').stdout.split('\n')[0], line)
  const data = JSON.parse(system('status', '--repo', project, '--item', 'p-2', '--json').stdout) as {
    items: { id: string; state: string; workId?: string; line: string }[]
  }
  assert.deepEqual(
    data.items.map((i) => [i.id, i.state, i.workId, i.line]),
    [['p-2', 'doing', workId, line]],
  )
  const refused = system('work', 'submit', '--capability', 'repo.write', '--input', task, '--no-run')
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, new RegExp(`^system: Item p-2 already has Work ${workId} \\(running, fake-worker\\)`))
  const forced = system('work', 'submit', '--capability', 'repo.write', '--input', task, '--no-run', '--force')
  assert.equal(forced.status, 0, forced.stderr)
  run.child.kill('SIGINT')
  await run.done
  writeFileSync(hold, '')
  await until('the Work to finish', () => status(workId) === 'succeeded')
})

test('item.claim through the client is accepted by the Host and status shows it', async () => {
  const project = realpathSync(mkdtempSync(join(home, 'claim-project-')))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '-q', '-b', 'dev')
  writeFileSync(join(project, 'README.md'), 'a project\n')
  commitFiles(project, itemFile('p-2', 'Second'))
  const claimed = await tool('item.claim', { repository: project, item: 'p-2' })
  assert.equal(claimed.who, 'tester')
  assert.match(system('status', '--repo', project, '--item', 'p-2').stdout, /doing: claimed by tester since/)
  const claimedItem = (JSON.parse(system('status', '--repo', project, '--item', 'p-2', '--json').stdout) as { items: { state: string; claimedBy?: string }[] })
    .items[0]!
  assert.deepEqual([claimedItem.state, claimedItem.claimedBy], ['doing', 'tester'])
  const workersJson = JSON.parse(system('workers', '--json').stdout) as { registered: string[]; accounts: unknown[] }
  assert.ok(Array.isArray(workersJson.registered) && Array.isArray(workersJson.accounts))
})

test('work wait survives a Host restart', { timeout: 120_000 }, async () => {
  rmSync(hold, { force: true })
  // The Host carries every unfinished Work on at start, so the ones earlier tests left would take the slots: settle them first.
  for (const line of system('work', 'list').stdout.split('\n')) {
    const [id, state] = line.trim().split(/\s+/)
    if (id && state && !['succeeded', 'failed', 'cancelled'].includes(state)) system('work', 'cancel', id)
  }
  const run = cli.runAsync(['work', 'submit', '--capability', 'repo.write'])
  const workId = await admitted(run)
  run.child.kill('SIGINT')
  await run.done
  const waiting = cli.runAsync(['work', 'wait', workId, '--timeout', '2'], {
    env: { SYSTEM_WAIT_RETRY_MS: '100', SYSTEM_CONNECT_RETRY_MS: '100' },
  })
  // End the Host immediately (SIGTERM would wait for the held fake-worker until stop()'s 10 s SIGKILL, letting backoff climb to 10 s).
  process.kill(await cli.pid(), 'SIGKILL')
  await cli.stop()
  rmSync(cli.socket, { force: true })
  // Hold the socket path with a server that drops connections until `work wait` has retried at least twice across the outage.
  let reconnects = 0
  const drop = createServer((socket) => {
    reconnects++
    socket.destroy()
  })
  await new Promise<void>((resolve) => drop.listen(cli.socket, resolve))
  try {
    await until('work wait to retry across the outage', () => reconnects >= 2)
  } finally {
    await new Promise<void>((resolve) => drop.close(() => resolve()))
    rmSync(cli.socket, { force: true })
  }
  await cli.start({ env: held })
  assert.equal(waiting.child.exitCode, null, waiting.stderr())
  const cancelled = system('work', 'cancel', workId)
  assert.ok(cancelled.status === 0 || cancelled.status === 5, cancelled.stderr)
  const result = await waiting.done
  assert.equal(result.status, 5, result.stderr)
  assert.doesNotMatch(result.stderr, /not running/)
})

test('work wait --json through a real Host exits with distinct codes and prints one object per Work', { timeout: 120_000 }, async () => {
  writeFileSync(hold, '')
  const doneRun = system('work', 'submit', '--capability', 'repo.write', '--no-run')
  assert.equal(doneRun.status, 0, doneRun.stderr)
  const doneId = doneRun.stdout.trim()
  assert.equal(system('work', 'run', doneId).status, 0)
  const waitedDone = system('work', 'wait', doneId, '--json')
  assert.equal(waitedDone.status, 0, waitedDone.stderr)
  assert.deepEqual(JSON.parse(waitedDone.stdout.trim()), { id: doneId, status: 'succeeded', outcome: 'succeeded', exitCode: 0, reason: 'every step succeeded' })

  rmSync(hold, { force: true })
  const run = cli.runAsync(['work', 'submit', '--capability', 'repo.write'])
  const runId = await admitted(run)
  run.child.kill('SIGINT')
  await run.done

  const waitedTimeout = system('work', 'wait', doneId, runId, '--timeout', '0.01', '--json')
  assert.equal(waitedTimeout.status, 4, waitedTimeout.stderr)
  const timeoutRows = waitedTimeout.stdout
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  assert.deepEqual(timeoutRows, [
    { id: doneId, status: 'succeeded', outcome: 'succeeded', exitCode: 0, reason: 'every step succeeded' },
    { id: runId, status: 'running', outcome: 'timeout', exitCode: 4 },
  ])

  const cancelled = system('work', 'cancel', runId)
  assert.ok(cancelled.status === 0 || cancelled.status === 5, cancelled.stderr)
  const waitedCancelled = system('work', 'wait', runId, '--json')
  assert.equal(waitedCancelled.status, 5, waitedCancelled.stderr)
  const cancelledJson = JSON.parse(waitedCancelled.stdout.trim())
  assert.equal(cancelledJson.id, runId)
  assert.equal(cancelledJson.outcome, 'cancelled')
  assert.equal(cancelledJson.exitCode, 5)
})
