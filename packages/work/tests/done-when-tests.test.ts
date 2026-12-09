import assert from 'node:assert/strict'
import { test } from 'node:test'
import { doneWhenFileTests, doneWhenTests } from '../src/anchors.ts'

const DIRS = ['packages/testing/smoke/']

test('doneWhenTests: the backticked paths under entryTests after "Done when:", `new` read as its path', () => {
  const line =
    'Do `packages/a/src/x.ts`: "x" Done when: a test `new packages/testing/smoke/a.test.ts` and `packages/testing/smoke/b.test.ts` go red; see `packages/testing/smoke/c.test.ts`'
  assert.deepEqual(doneWhenTests(line, DIRS), ['packages/testing/smoke/a.test.ts', 'packages/testing/smoke/b.test.ts', 'packages/testing/smoke/c.test.ts'])
})

test('doneWhenTests: a path before "Done when:", an entry-none marker, a directory and a path outside entryTests are not named', () => {
  assert.deepEqual(doneWhenTests('Edit `packages/testing/smoke/a.test.ts` Done when: `packages/work/tests/u.test.ts` and `packages/testing/smoke/`', DIRS), [])
  assert.deepEqual(doneWhenTests('Done when: `packages/testing/smoke/a.test.ts` (entry: none — a doc)', DIRS), [])
  assert.deepEqual(doneWhenTests('no done clause `packages/testing/smoke/a.test.ts`', DIRS), [])
})

test('doneWhenFileTests: the test of each doneWhen entry under entryTests, none with entryNone', () => {
  const doneWhen = [{ test: { path: 'packages/testing/smoke/a.test.ts' } }, { test: { path: 'packages/work/tests/u.test.ts' } }, {}]
  assert.deepEqual(doneWhenFileTests({ doneWhen }, DIRS), ['packages/testing/smoke/a.test.ts'])
  assert.deepEqual(doneWhenFileTests({ doneWhen, entryNone: 'doc' }, DIRS), [])
})
