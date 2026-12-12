/** Capture of `out/<slot>` files against a Worker that plants links and special files (i-31), on real temporary files. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { capture, readSafe, type Workspace } from '../src/index.ts'

const base = mkdtempSync(join(tmpdir(), 'system-capture-'))
after(() => rmSync(base, { recursive: true, force: true }))
let n = 0
const fdCount = () => readdirSync('/proc/self/fd').length

function setup() {
  const root = join(base, `a${n++}`)
  const outside = join(base, `outside${n}`)
  mkdirSync(join(root, 'out'), { recursive: true })
  mkdirSync(outside)
  writeFileSync(join(outside, 'secret'), 'HOST-ONLY-MARKER')
  const ws = { root, outputs: join(root, 'out'), work: join(root, 'work') } as Workspace
  return { root, outside, ws, out: ws.outputs }
}
const request = (outputs: string[], optionalOutputs: string[] = []): WorkerRequest => ({
  workId: 'work:t',
  attemptId: 'attempt:t',
  stepId: 's',
  capabilities: [],
  inputs: {},
  outputs,
  optionalOutputs,
  signal: new AbortController().signal,
})

test('i-31: capture refuses symlinks, escaping parents, hard links, FIFOs and directories and preserves safe outputs', async () => {
  const { root, outside, ws, out } = setup()
  writeFileSync(join(out, 'safe'), 'fine')
  symlinkSync(join(outside, 'secret'), join(out, 'leaf'))
  symlinkSync(join(outside, 'secret'), join(out, 'optleaf'))
  mkdirSync(join(out, 'sub'))
  symlinkSync(outside, join(out, 'sub', 'up'))
  symlinkSync(outside, join(out, 'linked'))
  writeFileSync(join(root, 'own'), 'inside the attempt')
  linkSync(join(root, 'own'), join(out, 'hard'))
  assert.equal(spawnSync('mkfifo', [join(out, 'fifo')]).status, 0)
  mkdirSync(join(out, 'dir'))

  const before = fdCount()
  const { artifacts, blobs } = memoryArtifacts()
  const captured = await capture(artifacts, ws, request(['safe', 'leaf', 'linked/secret', 'sub/up/secret', 'hard', 'fifo', 'dir', 'gone'], ['optleaf']), 'x/y')
  assert.equal(fdCount(), before, 'no descriptor stays open')
  assert.deepEqual(Object.keys(captured.outputs), ['safe'])
  assert.deepEqual(captured.missing, ['leaf', 'linked/secret', 'sub/up/secret', 'hard', 'fifo', 'dir', 'gone'])
  assert.deepEqual(captured.refused, [
    { slot: 'leaf', cause: 'symlink' },
    { slot: 'linked/secret', cause: 'symlink' },
    { slot: 'sub/up/secret', cause: 'symlink' },
    { slot: 'hard', cause: 'hard-link' },
    { slot: 'fifo', cause: 'not-regular' },
    { slot: 'dir', cause: 'not-regular' },
  ])
  for (const bytes of blobs.objects.values()) assert.equal(Buffer.from(bytes).includes('HOST-ONLY-MARKER'), false)
})

test('i-31: an out directory replaced with an outside symlink is refused, not trusted at its target', () => {
  const { root, outside, out } = setup()
  rmSync(out, { recursive: true })
  symlinkSync(outside, out)
  assert.deepEqual(readSafe(out, 'secret'), { state: 'refused', cause: 'symlink' })
  assert.deepEqual(readSafe(join(root, 'out'), '../x'), { state: 'refused', cause: 'symlink' })
})

test('i-31: absence is not refusal, and a relative path cannot leave the root', () => {
  const { out } = setup()
  assert.deepEqual(readSafe(out, 'nope'), { state: 'absent' })
  assert.deepEqual(readSafe(out, 'a/b'), { state: 'absent' })
  assert.deepEqual(readSafe(out, '../x'), { state: 'refused', cause: 'escapes-root' })
  writeFileSync(join(out, 'f'), 'x')
  const read = readSafe(out, 'f')
  assert.equal(read.state === 'read' && read.data.toString(), 'x')
})
