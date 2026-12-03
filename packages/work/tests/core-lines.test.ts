/** ir-9: the active core's lines at a range's start and end, counted from git (a trend, never a gate). */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { makeRepo } from '../../testing/support/repo.ts'
import { activeCoreLines } from '../src/core-lines.ts'
import { rangeReport } from '../src/measures.ts'

function repo() {
  const r = makeRepo({ branch: 'dev' })
  const put = (file: string, lines: number) => r.write(file, 'x\n'.repeat(lines))
  return { dir: r.dir, g: r.gitAt, put, done: r.cleanup }
}

test('activeCoreLines counts the .ts lines of packages/work/src and packages/artifacts/src on dev at the range start and end', async () => {
  const r = repo()
  try {
    r.put('packages/work/src/a.ts', 10)
    r.put('packages/artifacts/src/b.ts', 5)
    r.put('packages/work/src/notes.md', 99)
    r.put('packages/host-protocol/src/c.ts', 50)
    r.g('2026-11-01T00:00:00Z', 'add', '-A')
    r.g('2026-11-01T00:00:00Z', 'commit', '-q', '-m', 'one')
    r.put('packages/work/src/a.ts', 14)
    r.g('2026-11-05T00:00:00Z', 'commit', '-q', '-am', 'two')
    r.put('packages/work/src/a.ts', 20)
    r.g('2026-11-10T00:00:00Z', 'commit', '-q', '-am', 'three')
    assert.deepEqual(await activeCoreLines([r.dir], '2026-11-03T00:00:00Z', '2026-11-08T00:00:00Z'), { start: 15, end: 19 })
    assert.deepEqual(await activeCoreLines([r.dir], '2026-11-03T00:00:00Z'), { start: 15, end: 25 }, 'without `until` the end is now')
    assert.deepEqual(await activeCoreLines([r.dir], '2026-10-01T00:00:00Z'), { start: 'unknown', end: 25 }, 'no commit before the start')
    assert.equal(await activeCoreLines([join(r.dir, 'missing')], '2026-11-03T00:00:00Z'), 'unknown', 'not a repository')
    assert.equal(await activeCoreLines([], '2026-11-03T00:00:00Z'), 'unknown')
  } finally {
    r.done()
  }
})

test('rangeReport shows the active core lines it is given, and unknown when it has none', () => {
  assert.deepEqual(rangeReport([], { since: '2026-11-01', activeCoreLines: { start: 3, end: 4 } }).activeCoreLines, { start: 3, end: 4 })
  assert.equal(rangeReport([], { since: '2026-11-01' }).activeCoreLines, 'unknown')
})
