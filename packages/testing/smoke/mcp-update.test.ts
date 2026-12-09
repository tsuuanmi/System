/** A session's real `system mcp` outlives two install updates and Host upgrades. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
// The SDK belongs to the app workspace, not to the smoke-test root.
import { Client } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import { StdioClientTransport } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js'
import { codeVersionAt } from '../../host-protocol/src/index.ts'
import { copyRelease, entryOf, systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'

test('a running system mcp calls tools through the current release after two real Host upgrades', { timeout: 240_000 }, async (t) => {
  const base = mkdtempSync('/tmp/sm-update-')
  const home = join(base, 'home')
  const current = join(base, 'current')
  const cli = systemCli(
    'mcp-update',
    { HOME: home, SYSTEM_OPERATOR_ID: 'tester', SYSTEM_NO_SERVICE: '1', SYSTEM_UPGRADE_POLL_MS: '100' },
    join(home, '.dsh'),
    entryOf(current),
  )
  // Let `system` infer SYSTEM_CODE from the install, regardless of the test runner's environment.
  delete cli.env.SYSTEM_CODE
  const client = new Client({ name: 'update-smoke', version: '0' })
  const move = (n: number) => {
    symlinkSync(`releases/r${n}`, join(base, 'current.tmp'))
    renameSync(join(base, 'current.tmp'), current)
  }
  try {
    mkdirSync(join(base, 'releases'), { recursive: true })
    for (const n of [1, 2, 3]) {
      const release = join(base, 'releases', `r${n}`)
      copyRelease(release)
      if (n > 1) {
        const file = join(release, 'packages', 'cli', 'lib', 'client.js')
        const original = readFileSync(file, 'utf8')
        rmSync(file)
        writeFileSync(file, `${original}\n// r${n}\n`)
      }
    }
    const versions = [1, 2, 3].map((n) => codeVersionAt(join(base, 'releases', `r${n}`)))
    assert.equal(new Set(versions).size, 3, 'the install contains three distinct code versions')
    move(1)
    const init = cli.run(['init'])
    assert.equal(init.status, 0, init.stderr)
    let host = await cli.start()
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [entryOf(current), 'mcp'], env: cli.env as Record<string, string> }))
    for (const n of [1, 2, 3]) {
      if (n > 1) {
        move(n)
        // Like update.mjs: switch the link, wait for the old Host to drain, then start current.
        assert.deepEqual(await host.exited, { code: 75, signal: null }, host.stderr())
        host = await cli.start()
        // The first call on the cached connection (fl-7) must reconnect with current's client, without a version refusal.
      }
      const result = await client.callTool({ name: 'work.list', arguments: {} })
      const content = result.content as { type: string; text: string }[]
      const text = content[0]!.text
      assert.doesNotMatch(text, /client is older/, `release r${n}: ${text}`)
      assert.notEqual(result.isError, true, `release r${n}: ${text}`)
      assert.deepEqual(JSON.parse(text), [])
      t.diagnostic(`release r${n}: work.list succeeded through the same MCP session`)
    }
  } finally {
    await client.close()
    await cli.stop()
    rmSync(base, { recursive: true, force: true })
  }
})

test('a running system work wait survives two real Host upgrades and exits with the Work code', { timeout: 240_000 }, async () => {
  const base = mkdtempSync('/tmp/sm-wait-update-')
  const home = join(base, 'home')
  const current = join(base, 'current')
  const cli = systemCli(
    'wait-update',
    { HOME: home, SYSTEM_OPERATOR_ID: 'tester', SYSTEM_NO_SERVICE: '1', SYSTEM_UPGRADE_POLL_MS: '100' },
    join(home, '.dsh'),
    entryOf(current),
  )
  delete cli.env.SYSTEM_CODE
  const move = (n: number) => {
    symlinkSync(`releases/r${n}`, join(base, 'current.tmp'))
    renameSync(join(base, 'current.tmp'), current)
  }
  try {
    mkdirSync(join(base, 'releases'), { recursive: true })
    for (const n of [1, 2, 3]) {
      const release = join(base, 'releases', `r${n}`)
      copyRelease(release)
      if (n > 1) {
        const file = join(release, 'packages', 'cli', 'lib', 'client.js')
        const original = readFileSync(file, 'utf8')
        rmSync(file)
        writeFileSync(file, `${original}\n// r${n}\n`)
      }
    }
    move(1)
    const init = cli.run(['init'])
    assert.equal(init.status, 0, init.stderr)
    writeFileSync(join(cli.home, 'profiles', 'system', 'cordis.patch.yml'), withFakes({ workers: ['repo.write'] }))
    const hold = join(base, 'hold')
    const holdAt = (step: string) => ({ SYSTEM_FAKE_HOLD_AT: step, SYSTEM_FAKE_HOLD_FILE: hold })
    const wf = join(base, 'three.yaml')
    writeFileSync(
      wf,
      [
        'schema: system.workflow/v1',
        'id: three',
        'version: 1',
        'steps:',
        '  - id: a',
        '    capabilities: [repo.write]',
        '    outputs: [out]',
        '  - id: b',
        '    dependsOn: [a]',
        '    capabilities: [repo.write]',
        '    outputs: [out]',
        '  - id: c',
        '    dependsOn: [b]',
        '    capabilities: [repo.write]',
        '    outputs: [out]',
        '',
      ].join('\n'),
    )
    let host = await cli.start({ env: holdAt('a') })
    const submitted = cli.run(['work', 'submit', '--workflow', wf, '--no-run'])
    assert.equal(submitted.status, 0, submitted.stderr)
    const workId = submitted.stdout.trim()
    const waiting = cli.runAsync(['work', 'wait', workId, '--timeout', '2'], {
      env: { SYSTEM_WAIT_RETRY_MS: '100', SYSTEM_CONNECT_RETRY_MS: '100' },
    })
    try {
      await new Promise((r) => setTimeout(r, 500))
      for (const n of [2, 3]) {
        move(n)
        if (n === 3) {
          for (const end = Date.now() + 30_000; Date.now() < end && !host.stderr().includes('upgrading:'); ) await new Promise((r) => setTimeout(r, 50))
          writeFileSync(hold, '')
        }
        assert.deepEqual(await host.exited, { code: 75, signal: null }, host.stderr())
        rmSync(hold, { force: true })
        host = await cli.start({ env: holdAt(n === 2 ? 'a' : 'b') })
      }
      const cancelled = cli.run(['work', 'cancel', workId])
      assert.ok(cancelled.status === 0 || cancelled.status === 5, cancelled.stderr)
      const result = await waiting.done
      assert.equal(result.status, 5, result.stderr)
      assert.doesNotMatch(result.stderr, /client is older/)
    } finally {
      waiting.child.kill()
    }
  } finally {
    await cli.stop()
    rmSync(base, { recursive: true, force: true })
  }
})
