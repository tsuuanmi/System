/**
 * land-1 through a real Host with a fake Worker: the bundled `integrate` Workflow, run on its own, merges a change that already exists (made by another
 * Work, here one that published a draft pull request) into its base with no Worker attempt, and merges nothing when a check fails.
 * Remote: a real bare git repository (file://) and the fake GitHub API.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mainOf, publishHarness } from '../support/publish.ts'
import { git } from '../support/repo.ts'

const { SE, system, restart, github, profile, project, show } = publishHarness('system-land')

const changeOf = (workId: string) => show(workId).state.steps.implement!.outputs.change!

test('i-9: `--workflow integrate` on a change merges it with no Worker attempt, a failing check merges nothing, and `--workflow land` is refused naming integrate', async () => {
  const gh = await github()
  profile(gh.url, '[main]')
  await restart()
  const p = project()
  // The change comes from a Work that published a draft pull request only (ship-draft.yaml has no `merge: true`).
  const made = system(['work', 'submit', '--workflow', SE, '--input', p.task])
  assert.equal(made.status, 0, made.stderr)
  const change = changeOf(made.stdout.trim())
  const main = mainOf(p.bare)

  const landed = system(['work', 'submit', '--workflow', 'integrate', '--input', change])
  assert.equal(landed.status, 0, landed.stdout + landed.stderr)
  const record = show(landed.stdout.trim())
  assert.equal(record.state.status, 'succeeded')
  assert.equal(record.events.filter((e) => e.type === 'attempt-started').length, 0, 'no Worker attempt')
  const published = record.events.find((e) => e.type === 'effect-observed')!
  assert.equal(published.state, 'applied', published.reason)
  assert.equal(published.detail!.merged, 'true')
  assert.notEqual(mainOf(p.bare), main)
  assert.ok(git(p.bare, 'ls-tree', '-r', '--name-only', 'main').split('\n').includes('NOTE.md'))

  // A change that fails a check (the repository requires that NOTE.md is absent): its Work fails, and landing it merges nothing.
  const q = project('checks:\n  - name: no-note\n    run: test ! -f NOTE.md\n')
  const failed = system(['work', 'submit', '--workflow', SE, '--input', q.task])
  assert.notEqual(failed.status, 0)
  const lacking = changeOf(failed.stdout.trim().split('\n')[0]!)
  const before = mainOf(q.bare)
  const refused = system(['work', 'submit', '--workflow', 'integrate', '--input', lacking])
  assert.equal(refused.status, 1, refused.stdout + refused.stderr)
  const none = show(refused.stdout.trim().split('\n')[0]!)
  assert.equal(none.state.status, 'failed')
  assert.match(String(none.events.find((e) => e.type === 'verified')!.reason), /no-note/)
  assert.equal(none.events.filter((e) => e.type === 'attempt-started').length, 0)
  assert.equal(mainOf(q.bare), before)

  const old = system(['work', 'submit', '--workflow', 'land', '--input', lacking])
  assert.notEqual(old.status, 0)
  assert.match(old.stdout + old.stderr, /workflow "land" is now "integrate"/)
})
