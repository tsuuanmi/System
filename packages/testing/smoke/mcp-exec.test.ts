/** mcpexec-3: a `system mcp` started on one release replaces itself (execve) with the release `current` points to after an update, in the same process. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { stringify } from 'yaml'
import { connectMcp, type McpClient } from '../support/mcp.ts'
import { codeVersionAt } from '../../host-protocol/src/index.ts'
import { copyRelease, entryOf, repo, systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { gitIn, makeRepo } from '../support/repo.ts'

const itemYaml = (id: string, title: string) =>
  stringify({
    id,
    title,
    goal: `Carry out ${id}`,
    anchors: [{ path: 'README.md', excerpt: 'Aim:' }],
    files: [{ path: 'README.md', why: 'smoke test' }],
    tests: [{ path: `tests/${id}.test.ts`, name: id }],
    entryNone: 'smoke test',
    doneWhen: [{ text: 'it passes' }],
  })

const FAKES = withFakes({ workers: ['repo.write', 'develop.implement', 'tier.standard'], verifiers: ['code.required-checks'], effects: ['git.publish'] })

test('after the install moves to a second release and the Host restarts, status and work.submit succeed at the first call, served by the new release', {
  timeout: 240_000,
}, async () => {
  const base = realpathSync(mkdtempSync('/tmp/sm-exec-'))
  const home = join(base, 'home')
  const current = join(base, 'current')
  const cli = systemCli(
    'mcp-exec',
    { HOME: home, SYSTEM_OPERATOR_ID: 'tester', SYSTEM_NO_SERVICE: '1', SYSTEM_UPGRADE_POLL_MS: '100', SYSTEM_MCP_POLL_MS: '100' },
    join(home, '.dsh'),
    entryOf(current),
  )
  delete cli.env.SYSTEM_CODE
  let client!: McpClient
  const move = (n: number) => {
    symlinkSync(`releases/r${n}`, join(base, 'current.tmp'))
    renameSync(join(base, 'current.tmp'), current)
  }
  const tool = async (name: string, args: Record<string, unknown>): Promise<any> => {
    const result = await client.callTool({ name, arguments: args })
    const text = (result.content as { text: string }[])[0]!.text
    assert.notEqual(result.isError, true, `${name}: ${text}`)
    return JSON.parse(text)
  }
  try {
    mkdirSync(join(base, 'releases'), { recursive: true })
    for (const n of [1, 2]) {
      const release = join(base, 'releases', `r${n}`)
      copyRelease(release)
      if (n > 1) {
        const file = join(release, 'packages', 'cli', 'lib', 'client.js')
        const original = readFileSync(file, 'utf8')
        rmSync(file)
        writeFileSync(file, `${original}\n// r${n}\n`)
      }
    }
    const [v1, v2] = [1, 2].map((n) => codeVersionAt(join(base, 'releases', `r${n}`)))
    assert.notEqual(v1, v2)
    move(1)
    assert.equal(cli.run(['init']).status, 0)
    writeFileSync(join(home, '.dsh', 'profiles', 'system', 'cordis.patch.yml'), FAKES)
    let host = await cli.start()
    const connected = await connectMcp({ args: [entryOf(current), 'mcp'], env: cli.env as Record<string, string>, name: 'exec-smoke', stderr: 'pipe' })
    client = connected.client
    let log = ''
    connected.transport.stderr!.on('data', (data) => {
      log += data
    })

    const project = mkdtempSync(join(base, 'project-'))
    const git = (...args: string[]) => gitIn(project, args)
    git('init', '-q', '-b', 'dev')
    writeFileSync(join(project, 'README.md'), 'Aim: a project\n')
    mkdirSync(join(project, '.system', 'items'), { recursive: true })
    writeFileSync(join(project, '.system', 'items', 'n-1.yaml'), itemYaml('n-1', 'Do the thing'))
    git('add', '.')
    git('commit', '-qm', 'status')

    await tool('status', { repository: project, state: 'todo' })
    assert.match(log, new RegExp(`client code ${v1}`))
    const { task } = await tool('task.new', { instructions: 'Carry out Item n-1', repository: project, ref: 'dev', item: 'n-1' })

    // carrybase-5: an `item` and no `ref`, through the MCP server, starts from the remote's integration tip, not the checkout.
    const seed = makeRepo({ branch: 'dev', remote: true, files: { 'README.md': 'Aim: a project\n', '.system/items/c-1.yaml': itemYaml('c-1', 'Carried') } })
    try {
      const local = seed.clone('local')
      const other = seed.clone('other')
      other.commit('two', { 'two.txt': 'two\n' })
      other.git('push', '-q', 'origin', 'dev')
      const tip = other.git('rev-parse', 'HEAD')
      assert.notEqual(tip, local.git('rev-parse', 'HEAD'))
      const carried = await tool('task.new', { instructions: 'do c-1', repository: local.dir, item: 'c-1' })
      const shown = JSON.parse(cli.run(['artifact', 'show', carried.base]).stdout) as { envelope: { content: { commit: string } } }
      assert.equal(shown.envelope.content.commit, tip)
    } finally {
      seed.cleanup()
    }

    move(2)
    assert.deepEqual(await host.exited, { code: 75, signal: null }, host.stderr())
    host = await cli.start()
    await tool('status', { repository: project, state: 'todo' })
    assert.match(log, new RegExp(`client code ${v2}`), `the new release's client serves the session: ${log}`)
    const submitted = await tool('work.submit', { workflow: join(repo, 'packages', 'workflows', 'develop.yaml'), input: task })
    assert.match(submitted.id, /^work/)
  } finally {
    await client?.close()
    await cli.stop()
    rmSync(base, { recursive: true, force: true })
  }
})

test('mcpexec-3: after the install moves to a second release, system mcp keeps its pid, serves its next call from the new release, and its open toolsListChanged listen hears tools/list_changed', {
  timeout: 240_000,
}, async () => {
  const base = realpathSync(mkdtempSync('/tmp/sm-exec-listen-'))
  const home = join(base, 'home')
  const current = join(base, 'current')
  const cli = systemCli(
    'mcp-exec-listen',
    { HOME: home, SYSTEM_OPERATOR_ID: 'tester', SYSTEM_NO_SERVICE: '1', SYSTEM_MCP_POLL_MS: '100' },
    join(home, '.dsh'),
    entryOf(current),
  )
  delete cli.env.SYSTEM_CODE
  let client: McpClient | undefined
  try {
    mkdirSync(join(base, 'releases'), { recursive: true })
    for (const n of [1, 2]) {
      const release = join(base, 'releases', `r${n}`)
      copyRelease(release)
      if (n > 1) {
        const file = join(release, 'packages', 'cli', 'lib', 'client.js')
        const original = readFileSync(file, 'utf8')
        rmSync(file)
        writeFileSync(file, `${original}\n// r${n}\n`)
      }
    }
    const [v1, v2] = [1, 2].map((n) => codeVersionAt(join(base, 'releases', `r${n}`)))
    assert.notEqual(v1, v2)
    symlinkSync('releases/r1', current)
    assert.equal(cli.run(['init']).status, 0)
    await cli.start()
    const heard: string[] = []
    const connected = await connectMcp({
      args: [entryOf(current), 'mcp'],
      env: cli.env as Record<string, string>,
      name: 'exec-listen',
      stderr: 'pipe',
      notifications: { 'notifications/tools/list_changed': () => heard.push('tools') },
      listen: { toolsListChanged: true },
    })
    client = connected.client
    let log = ''
    connected.transport.stderr!.on('data', (data) => {
      log += data
    })
    const pid = connected.transport.pid
    assert.ok(pid)
    const status = (n: number) => client!.callTool({ name: 'status', arguments: { repository: base, state: String(n) } })
    await status(0)
    assert.match(log, new RegExp(`client code ${v1}`))
    assert.equal(heard.length, 0)
    symlinkSync('releases/r2', join(base, 'current.tmp'))
    // A burst sent while the link moves: every request is answered once.
    const burst = Array.from({ length: 20 }, (_, n) => status(n + 1))
    renameSync(join(base, 'current.tmp'), current)
    const answers = await Promise.all(burst)
    assert.equal(answers.length, 20)
    for (const end = Date.now() + 30_000; heard.length === 0 && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20))
    assert.equal(heard.length, 1, 'the open listen hears tools/list_changed once')
    await status(21)
    assert.match(log, new RegExp(`client code ${v2}`), `the new release serves the session: ${log}`)
    assert.equal(connected.transport.pid, pid)
    assert.doesNotThrow(() => process.kill(pid!, 0), 'the same process is still running')
    // No front: the process the client started serves the session itself, so it has no child.
    const children = spawnSync('ps', ['-o', 'pid=', '--ppid', String(pid)], { encoding: 'utf8' }).stdout.trim()
    assert.equal(children, '', 'system mcp runs no child process')
  } finally {
    await client?.close()
    await cli.stop()
    rmSync(base, { recursive: true, force: true })
  }
})

test('mcplist-1: through a real Host restarted under an open system mcp, a client named claude-code that listed while the Operator socket was down gets tools/list_changed and then the approval tools, with no reconnect', {
  timeout: 240_000,
}, async () => {
  const cli = systemCli('mcp-list-again', { SYSTEM_OPERATOR_ID: 'tester', SYSTEM_NO_SERVICE: '1' })
  let client: McpClient | undefined
  try {
    assert.equal(cli.run(['init']).status, 0)
    await cli.start()
    const heard: string[] = []
    const connected = await connectMcp({
      args: [entryOf(repo), 'mcp'],
      env: cli.env as Record<string, string>,
      name: 'claude-code',
      notifications: { 'notifications/tools/list_changed': () => heard.push('tools') },
      listen: { toolsListChanged: true },
    })
    client = connected.client
    assert.ok(
      (await client.listTools()).tools.some((t) => t.name === 'approval.decide'),
      'listed while the Host answers',
    )
    await cli.stop()
    heard.length = 0
    assert.ok(!(await client.listTools()).tools.some((t) => t.name === 'approval.decide'), 'left out while the Host is down')
    await cli.start()
    for (const end = Date.now() + 60_000; !heard.includes('tools') && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20))
    assert.ok(heard.includes('tools'), 'tools/list_changed arrives once the Operator socket answers')
    assert.ok(
      (await client.listTools()).tools.some((t) => t.name === 'approval.decide'),
      'the next list holds the approval tools',
    )
  } finally {
    await client?.close()
    await cli.stop()
    rmSync(cli.home, { recursive: true, force: true })
  }
})

test('mcprelisten-1: after system mcp execs into a new release, a client that listened hears tools/list_changed once the Host is back, and the approval tools are listed', {
  timeout: 240_000,
}, async () => {
  const base = realpathSync(mkdtempSync('/tmp/sm-exec-relisten-'))
  const home = join(base, 'home')
  const current = join(base, 'current')
  const cli = systemCli(
    'mcp-relisten',
    { HOME: home, SYSTEM_OPERATOR_ID: 'tester', SYSTEM_NO_SERVICE: '1', SYSTEM_MCP_POLL_MS: '100' },
    join(home, '.dsh'),
    entryOf(current),
  )
  delete cli.env.SYSTEM_CODE
  let client: McpClient | undefined
  const hasApproval = async () => (await client!.listTools()).tools.some((t) => t.name === 'approval.decide')
  /** Waits on progress: lists again until the condition holds; each list is the progress, the bound is a backstop. */
  const until = async (what: string, condition: () => boolean | Promise<boolean>) => {
    for (const end = Date.now() + 120_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await condition()) return
    assert.fail(what)
  }
  try {
    mkdirSync(join(base, 'releases'), { recursive: true })
    for (const n of [1, 2]) {
      const release = join(base, 'releases', `r${n}`)
      copyRelease(release)
      if (n > 1) {
        const file = join(release, 'packages', 'cli', 'lib', 'client.js')
        const original = readFileSync(file, 'utf8')
        rmSync(file)
        writeFileSync(file, `${original}\n// r${n}\n`)
      }
    }
    symlinkSync('releases/r1', current)
    assert.equal(cli.run(['init']).status, 0)
    await cli.start()
    const heard: string[] = []
    const connected = await connectMcp({
      args: [entryOf(current), 'mcp'],
      env: cli.env as Record<string, string>,
      name: 'claude-code',
      stderr: 'pipe',
      notifications: { 'notifications/tools/list_changed': () => heard.push('tools') },
      listen: { toolsListChanged: true },
    })
    client = connected.client
    const pid = connected.transport.pid
    assert.ok(await hasApproval(), 'listed while the Host answers')
    await cli.stop()
    symlinkSync('releases/r2', join(base, 'current.tmp'))
    renameSync(join(base, 'current.tmp'), current)
    // The exec announces once at start; the Host is still down.
    await until('the exec announces', () => heard.length === 1)
    assert.equal(connected.transport.pid, pid, 'same process')
    assert.ok(!(await hasApproval()), 'left out while the Host is down')
    heard.length = 0
    await cli.start()
    await until('tools/list_changed after the Host is back', async () => {
      await client!.listTools()
      return heard.length > 0
    })
    assert.ok(await hasApproval(), 'the next list holds the approval tools')
    assert.equal(heard.length, 1, 'one notice for the change')

    // A cancelled listen hears nothing of the next change.
    await connected.subscription!.close()
    heard.length = 0
    await cli.stop()
    await until('the list drops the approval tools', async () => !(await hasApproval()))
    await cli.start()
    await until('the approval tools are back', hasApproval)
    assert.equal(heard.length, 0, 'a cancelled listen hears nothing')
  } finally {
    await client?.close()
    await cli.stop()
    rmSync(base, { recursive: true, force: true })
  }
})
