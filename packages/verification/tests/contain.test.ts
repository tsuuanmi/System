import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { toolchainRoots } from '../src/contain.ts'

test('a PATH entry under a hidden root is readable again: a bin directory with the lib and libexec beside it and nothing else there, others as they are', (t) => {
  // Resolved, because the temporary directory of macOS is behind a link and the paths would come back in both forms.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'system-contain-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const dir of ['node/bin', 'node/lib', 'node/libexec', 'node/etc', 'tools', 'bin', 'lib']) mkdirSync(join(root, dir), { recursive: true })
  symlinkSync(join(root, 'node', 'bin'), join(root, 'link'))
  const node = ['bin', 'lib', 'libexec'].map((name) => join(root, 'node', name))
  const path = [node[0], join(root, 'tools'), join(root, 'bin'), '/usr/bin', join(root, 'missing'), '', 'relative'].join(':')
  assert.deepEqual(toolchainRoots(path, [root]), [...node, join(root, 'tools'), join(root, 'bin')], 'a bin directly in a hidden root comes back alone')
  assert.deepEqual(toolchainRoots(join(root, 'link'), [root]), [join(root, 'link'), ...node], 'a symlinked entry comes back under both its names')
  assert.deepEqual(toolchainRoots(path, ['/nonexistent-root']), [])
})
