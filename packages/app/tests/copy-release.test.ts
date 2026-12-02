/** copyRelease (test-support/cli.ts), which three smoke tests use to lay out releases: it must work where /tmp is another device. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { copyRelease, repo } from '../../test-support/cli.ts'

const from = join(repo, 'packages', 'test-support')

test('copyRelease copies a tree to a directory on another device than the checkout (a Sandbox /tmp is a tmpfs)', (t) => {
  const other = [tmpdir(), '/dev/shm'].find((dir) => existsSync(dir) && statSync(dir).dev !== statSync(from).dev)
  if (!other) return t.skip('no directory on another device than the checkout')
  const dest = mkdtempSync(join(other, 'copy-release-'))
  try {
    copyRelease(join(dest, 'r1'), from, ['README.md', 'node_modules'])
    assert.equal(readFileSync(join(dest, 'r1', 'README.md'), 'utf8'), readFileSync(join(from, 'README.md'), 'utf8'))
    assert.equal(readlinkSync(join(dest, 'r1', 'node_modules', '@system', 'work')), readlinkSync(join(from, 'node_modules', '@system', 'work')))
  } finally {
    rmSync(dest, { recursive: true, force: true })
  }
})
