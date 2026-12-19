import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { toolchainRoots } from '../src/contain.ts'

test('a PATH entry under a hidden root is readable again: a bin directory by its parent, ~/.local/bin without the data beside it, others as they are', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'system-contain-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const dir of ['node/bin', 'tools', '.local/bin', '.local/lib', '.local/share']) mkdirSync(join(root, dir), { recursive: true })
  symlinkSync(join(root, 'node', 'bin'), join(root, 'link'))
  const path = [join(root, 'node', 'bin'), join(root, 'tools'), join(root, '.local', 'bin'), '/usr/bin', join(root, 'missing'), '', 'relative'].join(':')
  assert.deepEqual(toolchainRoots(path, [root]), [join(root, 'node'), join(root, 'tools'), join(root, '.local', 'bin'), join(root, '.local', 'lib')])
  assert.deepEqual(toolchainRoots(join(root, 'link'), [root]), [join(root, 'link'), join(root, 'node')], 'a symlinked entry comes back under both its names')
  assert.deepEqual(toolchainRoots(path, ['/nonexistent-root']), [])
})
