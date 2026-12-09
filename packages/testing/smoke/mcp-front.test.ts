/** mcp-2: a `system mcp` started on one release serves its next calls with the client of the release `current` points to after an update. */
import assert from 'node:assert/strict'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { connectMcp, type McpClient } from '../support/mcp.ts'
import { codeVersionAt } from '../../host-protocol/src/index.ts'
import { copyRelease, entryOf, repo, systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { gitIn, makeRepo } from '../support/repo.ts'

const FAKES = withFakes({ workers: ['repo.write', 'develop.implement', 'tier.standard'], verifiers: ['code.required-checks'], effects: ['git.publish'] })

test('after the install moves to a second release and the Host restarts, status and work.submit succeed at the first call, served by the new release client', {
  timeout: 240_000,
}, async () => {
  const base = realpathSync(mkdtempSync('/tmp/sm-front-'))
  const home = join(base, 'home')
  const current = join(base, 'current')
  const cli = systemCli(
    'mcp-front',
    { HOME: home, SYSTEM_OPERATOR_ID: 'tester', SYSTEM_NO_SERVICE: '1', SYSTEM_UPGRADE_POLL_MS: '100' },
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
    const connected = await connectMcp({ args: [entryOf(current), 'mcp'], env: cli.env as Record<string, string>, name: 'front-smoke', stderr: 'pipe' })
    client = connected.client
    let log = ''
    connected.transport.stderr!.on('data', (data) => {
      log += data
    })

    const project = mkdtempSync(join(base, 'project-'))
    const git = (...args: string[]) => gitIn(project, args)
    git('init', '-q', '-b', 'dev')
    writeFileSync(join(project, 'STATUS.md'), 'Aim: a project\n- [ ] n-1 Do the thing `STATUS.md`: "Aim:"\n')
    git('add', '.')
    git('commit', '-qm', 'status')

    await tool('status', { repository: project, state: 'todo' })
    assert.match(log, new RegExp(`client code ${v1}`))
    const { task } = await tool('task.new', { instructions: 'Carry out Item n-1', repository: project, ref: 'dev', item: 'n-1' })

    // carrybase-5: an `item` and no `ref`, through the MCP server, starts from the remote's integration tip, not the checkout.
    const seed = makeRepo({ branch: 'dev', remote: true, files: { 'STATUS.md': 'Aim: a project\n- [ ] c-1 Carried `STATUS.md`: "Aim:"\n' } })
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

test('the front of @system/mcp starts from its package path and lists the tools', { timeout: 120_000 }, async () => {
  const base = realpathSync(mkdtempSync('/tmp/sm-front-pkg-'))
  const cli = systemCli('mcp-front-pkg', { HOME: join(base, 'home'), SYSTEM_OPERATOR_ID: 'tester', SYSTEM_NO_SERVICE: '1' }, join(base, 'home', '.dsh'))
  const front = join(repo, 'packages', 'mcp', 'bin', 'mcp-front.mjs')
  const script = `import { front } from ${JSON.stringify(front)}\nprocess.exit(await front({ install: ${JSON.stringify(repo)} }))`
  let client: McpClient | undefined
  try {
    client = (
      await connectMcp({ args: ['--input-type=module', '-e', script], env: cli.env as Record<string, string>, name: 'front-pkg-smoke', stderr: 'pipe' })
    ).client
    const { tools } = await client.listTools()
    assert.ok(
      tools.some((t) => t.name === 'status'),
      `tools: ${tools.map((t) => t.name).join(', ')}`,
    )
  } finally {
    await client?.close()
    rmSync(base, { recursive: true, force: true })
  }
})

// The wrapper stands between the front and each child: it logs what the front sends (`<start> <line>`) and the first child never
// forwards a `tools/call`, so that call is still unanswered when `current` moves.
const WRAPPER = `import { spawn } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const [log, counter, ...args] = process.argv.slice(2)
const n = (existsSync(counter) ? Number(readFileSync(counter, 'utf8')) : 0) + 1
writeFileSync(counter, String(n))
const child = spawn(process.execPath, args, { stdio: ['pipe', 'inherit', 'inherit'] })
process.on('SIGTERM', () => child.kill())
createInterface({ input: process.stdin }).on('line', (line) => {
  appendFileSync(log, n + ' ' + line + '\\n')
  if (n === 1 && line.includes('"tools/call"')) return
  child.stdin.write(line + '\\n')
})
process.stdin.on('end', () => child.stdin.end())
child.on('exit', (code) => process.exit(code ?? 0))
`

test("mcpv2-3: after the install moves to a second release, a 2026 client's open listen hears tools/list_changed, its pending call is answered, and the front sends the new child no initialize", {
  timeout: 240_000,
}, async () => {
  const base = realpathSync(mkdtempSync('/tmp/sm-front-listen-'))
  const home = join(base, 'home')
  const current = join(base, 'current')
  const cli = systemCli('mcp-front-listen', { HOME: home, SYSTEM_OPERATOR_ID: 'tester', SYSTEM_NO_SERVICE: '1' }, join(home, '.dsh'), entryOf(current))
  delete cli.env.SYSTEM_CODE
  let client: McpClient | undefined
  try {
    mkdirSync(join(base, 'releases'), { recursive: true })
    for (const n of [1, 2]) copyRelease(join(base, 'releases', `r${n}`))
    symlinkSync('releases/r1', current)
    assert.equal(cli.run(['init']).status, 0)
    await cli.start()
    const log = join(base, 'sent.log')
    const counter = join(base, 'starts')
    const wrapper = join(base, 'wrapper.mjs')
    writeFileSync(wrapper, WRAPPER)
    // The front starts `<node> <entry> mcp`; this `node` runs the wrapper with the log and the counter before them.
    const launcher = join(base, 'node.sh')
    writeFileSync(
      launcher,
      `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(wrapper)} ${JSON.stringify(log)} ${JSON.stringify(counter)} "$@"\n`,
    )
    chmodSync(launcher, 0o755)
    const front = join(repo, 'packages', 'mcp', 'bin', 'mcp-front.mjs')
    const script = `import { front } from ${JSON.stringify(front)}\nprocess.exit(await front({ install: ${JSON.stringify(current)}, pollMs: 100, node: ${JSON.stringify(launcher)} }))`
    const heard: string[] = []
    const connected = await connectMcp({
      args: ['--input-type=module', '-e', script],
      env: cli.env as Record<string, string>,
      name: 'front-listen',
      notifications: { 'notifications/tools/list_changed': () => heard.push('tools') },
      listen: { toolsListChanged: true },
    })
    client = connected.client
    assert.equal(heard.length, 0)
    const pending = client.callTool({ name: 'status', arguments: { repository: base } })
    for (const end = Date.now() + 30_000; !existsSync(log) || !readFileSync(log, 'utf8').includes('tools/call'); ) {
      assert.ok(Date.now() < end, 'the call reached the front')
      await new Promise((r) => setTimeout(r, 20))
    }
    symlinkSync('releases/r2', join(base, 'current.tmp'))
    renameSync(join(base, 'current.tmp'), current)
    const result = await pending
    assert.ok(result.content, 'the call is answered by the new child')
    for (const end = Date.now() + 30_000; heard.length === 0 && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20))
    assert.equal(heard.length, 1, 'the open listen hears tools/list_changed once')
    const sent = readFileSync(log, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('2 '))
    assert.ok(sent.length > 0)
    for (const line of sent) assert.doesNotMatch(line, /"method":"initialize"|notifications\/initialized/)
  } finally {
    await client?.close()
    await cli.stop()
    rmSync(base, { recursive: true, force: true })
  }
})
