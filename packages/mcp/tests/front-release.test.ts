/** The front of `system mcp` (mcp-front.mjs) refuses a current release that declares no `bin` entry, naming it (ADR-0024, release B). */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { front } from '../bin/mcp-front.mjs'

test('a current release without a bin field ends the session with a message that names it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-front-'))
  try {
    const release = join(dir, 'releases', 'old')
    mkdirSync(join(release, 'packages', 'cli'), { recursive: true })
    writeFileSync(join(release, 'packages', 'cli', 'package.json'), '{"name":"@system/cli"}')
    const current = join(dir, 'current')
    symlinkSync(release, current)
    const lines: string[] = []
    const stderr = new PassThrough()
    stderr.on('data', (chunk: Buffer) => lines.push(String(chunk)))
    const code = await front({ install: current, stdin: new PassThrough(), stdout: new PassThrough(), stderr, pollMs: 60_000 })
    assert.equal(code, 1)
    assert.ok(lines.join('').includes(`the release ${realpathSync(release)} declares no \`bin\``), lines.join(''))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
