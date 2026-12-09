/** `system mcp` follows the install's `current` link (ADR-0035): a release with no `bin` leaves the running server serving, and stderr names the release once. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

test('a current release without a bin field leaves the running server serving and names the release on stderr', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-follow-'))
  try {
    const old = join(dir, 'releases', 'old')
    const bare = join(dir, 'releases', 'bare')
    for (const release of [old, bare]) mkdirSync(join(release, 'packages', 'cli'), { recursive: true })
    writeFileSync(join(bare, 'packages', 'cli', 'package.json'), '{"name":"@system/cli"}')
    const current = join(dir, 'current')
    symlinkSync(old, current)
    const lib = pathToFileURL(join(import.meta.dirname, '..', 'lib', 'mcp.js')).href
    const script = `import { runMcp } from ${JSON.stringify(lib)}\nprocess.exit(await runMcp([], '/nowhere', async () => { throw new Error('no host') }, { install: ${JSON.stringify(current)}, pollMs: 50 }))`
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['pipe', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => (stderr += chunk))
    const answers = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const ask = async (id: number) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list' })}\n`)
      const { value } = await answers.next()
      return JSON.parse(value as string) as { id: number; error?: { code: number } }
    }
    assert.equal((await ask(1)).id, 1)
    symlinkSync(bare, join(dir, 'current.tmp'))
    renameSync(join(dir, 'current.tmp'), current)
    for (let n = 2; !stderr.includes('declares no `bin`'); n++) {
      assert.equal((await ask(n)).id, n, 'the running server still answers')
      await new Promise((r) => setTimeout(r, 20))
    }
    assert.ok(stderr.includes(`the release ${realpathSync(bare)} declares no \`bin\``), stderr)
    await new Promise((r) => setTimeout(r, 200))
    assert.equal((await ask(100)).id, 100)
    assert.equal(stderr.split('declares no `bin`').length - 1, 1, `named once: ${stderr}`)
    child.stdin.end()
    await new Promise((r) => child.on('exit', r))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
