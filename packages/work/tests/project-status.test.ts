/** ProjectStatus: one read of `.system/items/`; cyclic once per read, release holds only for `released:` dependencies of this repository. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkRecord } from '../src/record.ts'
import { mergedWork } from '../../testing/support/records.ts'
import { projectStatus } from '../src/project-status.ts'
import { cyclic, type Item } from '../src/status-parse.ts'

const REPO = '/repo/a'
const OTHER = '/repo/b'
const merged = (workId: string, item: string, repository: string, mergeCommit: string): WorkRecord =>
  mergedWork(workId, { item: { id: item, repository }, at: '2026-11-30T00:00:00.000Z', mergeCommit })
/** A read of the tip as `.system/items/` gives it: typed Items (`done` is derived from Works, never stored). */
const status = (items: Array<Pick<Item, 'id' | 'title'> & Partial<Pick<Item, 'after' | 'released'>>>) => async () => ({
  repository: REPO,
  commit: 'c0ffee'.repeat(2),
  ref: 'dev',
  note: 'read dev',
  aim: [],
  problems: [],
  items: items.map((i) => ({ ...i, done: false })),
})

test('a read with many blocked Items computes cyclic once', async () => {
  const items = [{ id: 'a-0', title: 'First' }]
  for (let i = 0; i < 30; i++) items.push({ id: `b-${i}`, title: `Blocked ${i}`, after: ['a-0'] } as never)
  let calls = 0
  const result = await projectStatus(REPO, {
    records: [],
    read: status(items),
    cyclic: (items) => {
      calls += 1
      return cyclic(items)
    },
  })
  assert.equal(result.items.filter((i) => i.blocked).length, 30)
  assert.equal(calls, 1)
  assert.equal(result.readyCount, 1)
  assert.deepEqual(result.notes, ['read dev'])
  assert.equal(result.missing, false)
})

test('release holds are asked only for the released: dependencies of this repository, once per read, and a true is remembered', async () => {
  const text = [
    { id: 'a-1', title: 'First' },
    { id: 'a-2', title: 'Second', released: ['a-1'] },
    { id: 'a-3', title: 'Third' },
    { id: 'a-4', title: 'Fourth' },
  ]
  const records = [merged('work:1', 'a-1', REPO, '1'.repeat(40)), merged('work:2', 'a-3', REPO, '3'.repeat(40)), merged('work:3', 'a-1', OTHER, '4'.repeat(40))]
  const asked: string[] = []
  const releaseHolds = async (repository: string, commit: string) => {
    asked.push(`${repository}:${commit[0]}`)
    return true
  }
  const first = await projectStatus(REPO, { records, read: status(text), releaseHolds })
  assert.deepEqual(asked, [`${REPO}:1`], 'not a-3, not the other repository, not a Work no Item waits for')
  assert.equal(first.items.find((i) => i.id === 'a-2')!.blocked, undefined)
  await projectStatus(REPO, { records, read: status(text), releaseHolds })
  assert.equal(asked.length, 1, 'a true answer is remembered by the process')
  const unknown = async (repository: string, commit: string) => {
    asked.push(`u:${repository}:${commit[0]}`)
    return undefined
  }
  await projectStatus(REPO, { records, read: status(text), releaseHolds: unknown })
  await projectStatus(REPO, { records, read: status(text), releaseHolds: unknown })
  assert.equal(asked.filter((a) => a.startsWith('u:')).length, 2, 'an unknown answer is never remembered')
})

test('itemf-6: a Claim with no Work for more than the idle days is flagged, a young one is not, and nothing is ended', async () => {
  const text = [
    { id: 'a-1', title: 'Old claim' },
    { id: 'a-2', title: 'Young claim' },
  ]
  const now = Date.now()
  const claim = (item: string, ageDays: number) => ({ repository: REPO, item, who: 'tan', at: new Date(now - ageDays * 86_400_000).toISOString() })
  const result = await projectStatus(REPO, { records: [], claims: [claim('a-1', 30), claim('a-2', 1)], read: status(text) })
  const [old, young] = result.items
  assert.equal(old!.idleClaim, true)
  assert.match(old!.line, /claim idle/)
  assert.equal(old!.state, 'doing')
  assert.equal(young!.idleClaim, undefined)
})

test('a frozen Work shows its Item as doing with the Work ID and one note, and no new key', async () => {
  const items = [
    { id: 'a-1', title: 'First' },
    { id: 'a-2', title: 'Second' },
  ]
  const newer = [
    { id: 'work:frozen', kind: 'dropped-keys' as const, details: 'x', item: { id: 'a-1', repository: REPO } },
    { id: 'work:blind', kind: 'unreadable' as const, details: 'y' },
  ]
  const before = await projectStatus(REPO, { records: [], read: status(items) })
  const result = await projectStatus(REPO, { records: [], read: status(items), newer })
  const first = result.items.find((i) => i.id === 'a-1')!
  assert.equal(first.state, 'doing')
  assert.equal(first.workId, 'work:frozen')
  assert.match(first.line, /doing: work:frozen needs a newer release$/)
  assert.equal(first.blocked, undefined)
  assert.deepEqual(Object.keys(first).sort(), Object.keys(before.items[0]!).concat('workId').sort())
  assert.equal(result.items.find((i) => i.id === 'a-2')!.state, 'todo')
  assert.deepEqual(result.notes, ['read dev', 'work:frozen needs a newer release', 'work:blind needs a newer release'])
  assert.equal(result.readyCount, 1)
  const doing = await projectStatus(REPO, { records: [], read: status(items), newer, filter: { state: 'doing' } })
  assert.deepEqual(
    doing.items.map((i) => i.id),
    ['a-1'],
  )
})
