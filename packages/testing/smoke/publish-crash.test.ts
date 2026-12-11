/**
 * M5 gate on the real profile: a host killed on either side of the remote effect is reconciled without a duplicate. Remote: a real bare git repository
 * (file://) and a fake GitHub API in its own process; Workers run on the fake
 * CLI, in a Host that the tests kill and start again. The publish tests are
 * split over tests/publish*.test.ts so they run in parallel; the shared setup
 * is packages/testing/support/publish.ts.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { entryOf, repo } from '../support/cli.ts'
import { until } from '../support/memory.ts'
import { createPublishEnv, mainOf, type Event } from '../support/publish.ts'

const hasScript = spawnSync('script', ['--version']).status === 0

describe('publish crash recovery', { concurrency: true }, () => {
  test('a host killed once main moved but before it heard back is reconciled as applied: nothing merged twice', async () => {
    const h = createPublishEnv('sys-pub-c1')
    try {
      await h.init()
      const p = h.project()
      // The remote kills the Host as soon as main moves, before the push returns.
      writeFileSync(
        join(p.bare, 'hooks', 'post-receive'),
        `#!/bin/sh\nwhile read old new ref; do [ "$ref" = refs/heads/main ] && kill -9 "$(cat ${h.hostPid})"; done\nexit 0\n`,
        { mode: 0o755 },
      )
      const gh = await h.github('--bare', p.bare)
      h.profile(gh.url, '[main]')
      await h.restart()
      const crashed = await h.systemAsync(['work', 'submit', '--workflow', h.SE_MERGE, '--input', p.task])
      assert.notEqual(crashed.status, 0)
      const workId = crashed.stdout.trim()
      rmSync(join(p.bare, 'hooks', 'post-receive'))
      const moved = mainOf(p.bare)
      await h.restart()
      h.assertRecovered(workId)
      const resumed = await h.systemAsync(['work', 'run', workId])
      assert.equal(resumed.status, 0, resumed.stderr)
      const observed = h.show(workId).events.filter((e) => e.type === 'effect-observed')
      assert.deepEqual(
        observed.map((e) => e.state),
        ['applied'],
      )
      assert.match(observed[0]!.reason!, /main holds/)
      assert.equal(mainOf(p.bare), moved, 'main did not move again')
      assert.equal(moved, h.commitOf(h.show(workId).state.steps.implement!.outputs.change!))
    } finally {
      await h.close()
    }
  })

  test('a host killed after the pull request was created but before it heard back is reconciled: no second pull request', async () => {
    const h = createPublishEnv('sys-pub-c2')
    try {
      await h.init()
      const gh = await h.github('--kill-host-on-create', h.hostPid)
      h.profile(gh.url)
      await h.restart()
      const p = h.project()
      const crashed = await h.systemAsync(['work', 'submit', '--workflow', h.SE, '--input', p.task])
      assert.notEqual(crashed.status, 0)
      const workId = crashed.stdout.trim()
      await h.restart()
      h.assertRecovered(workId)
      const resumed = await h.systemAsync(['work', 'run', workId])
      assert.equal(resumed.status, 0, resumed.stderr)
      const observed = h.show(workId).events.filter((e) => e.type === 'effect-observed')
      assert.deepEqual(
        observed.map((e) => e.state),
        ['applied'],
      )
      assert.match(observed[0]!.reason!, /pull request #1 is open/)
      assert.equal((await gh.state()).pulls.length, 1)
    } finally {
      await h.close()
    }
  })

  test('a host killed during the push, before the remote took it, is reconciled as absent and published once', async () => {
    const h = createPublishEnv('sys-pub-c3')
    try {
      await h.init()
      const gh = await h.github()
      h.profile(gh.url)
      await h.restart()
      const p = h.project()
      const marker = join(h.home, `killed-${Date.now()}`)
      const hook = join(p.bare, 'hooks', 'pre-receive')
      writeFileSync(hook, `#!/bin/sh\nif [ ! -f ${marker} ]; then touch ${marker}; kill -9 "$(cat ${h.hostPid})"; exit 1; fi\nexit 0\n`)
      chmodSync(hook, 0o755)
      const crashed = await h.systemAsync(['work', 'submit', '--workflow', h.SE, '--input', p.task])
      assert.notEqual(crashed.status, 0)
      const workId = crashed.stdout.trim()
      await h.restart()
      h.assertRecovered(workId)
      assert.equal((await gh.state()).pulls.length, 0)
      const resumed = await h.systemAsync(['work', 'run', workId])
      assert.equal(resumed.status, 0, resumed.stderr)
      assert.deepEqual(
        h
          .show(workId)
          .events.filter((e) => e.type === 'effect-observed')
          .map((e) => e.state),
        ['absent', 'applied'],
      )
      assert.equal((await gh.state()).pulls.length, 1)
      assert.equal(p.branchOf(workId), h.commitOf(h.show(workId).state.steps.implement!.outputs.change!))
    } finally {
      await h.close()
    }
  })

  test('apprkill-1: a Host killed after an Approval keeps the decided event and the pinned criteria; the next Host carries the Work on without a second Hold', {
    skip: !hasScript && 'needs script(1) for a pseudo-terminal',
  }, async () => {
    const h = createPublishEnv('sys-pub-c4')
    try {
      await h.init()
      // The kill is timed by the fake GitHub: it SIGKILLs the Host when the pull request is created, which happens only after the Approval was stored.
      const gh = await h.github('--kill-host-on-create', h.hostPid)
      h.profile(gh.url)
      await h.restart()
      const p = h.project()
      writeFileSync(
        join(h.home, 'ship-ready.yaml'),
        readFileSync(join(repo, 'packages', 'workflows', 'integrate.yaml'), 'utf8').replace('params: { merge: true }', 'params: { ready: true }'),
      )
      const ready = join(h.home, 'ready.yaml')
      writeFileSync(ready, readFileSync(h.SE, 'utf8').replace('uses: ship-draft.yaml', 'uses: ship-ready.yaml'))
      const held = h.system(['work', 'submit', '--workflow', ready, '--input', p.task])
      assert.equal(held.status, 3, held.stderr)
      const workId = held.stdout.trim()
      type Pinned = { specId: string; criteria: Record<string, string>; verifiers: Record<string, { ref: string; version: string }> }
      const pinnedOf = (r: { state: unknown }) => {
        const s = r.state as Pinned
        return { specId: s.specId, criteria: s.criteria, verifiers: s.verifiers }
      }
      const before = h.show(workId)
      assert.equal(before.state.status, 'held')
      const pinned = pinnedOf(before)
      assert.ok(pinned.specId)
      assert.equal((await gh.state()).pulls.length, 0)

      // Approve at a terminal; the Host dies under the command, which is not asserted.
      const command = [process.execPath, entryOf(repo), 'approve', workId, '--reason', 'reviewed'].map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(' ')
      spawnSync('script', ['-qec', command, '/dev/null'], {
        env: { ...h.env, SYSTEM_CALLER: '' },
        input: `approved\n${workId.slice(5, 13)}\n`,
        encoding: 'utf8',
        timeout: 180_000,
      })
      assert.equal((await gh.state()).pulls.length, 1, 'the Host was killed at the pull request creation')

      await h.restart()
      const events = () => h.show(workId).events as (Event & { caller?: { type: string }; outcome?: string; decision?: string })[]
      assert.equal(events().filter((e) => e.type === 'decided').length, 1)
      // The new Host itself carries the approved Work on (no `work run` is needed): wait on its status, not on time.
      await until(() => h.show(workId).state.status !== 'running', 'the Work to leave running')

      const record = h.show(workId)
      const all = events()
      const decided = all.filter((e) => e.type === 'decided')
      assert.equal(decided.length, 1)
      assert.deepEqual([decided[0]!.decision, decided[0]!.caller?.type], ['approved', 'human'])
      const terminals = all.filter((e) => e.type === 'terminal')
      const holds = terminals.filter((e) => e.outcome === 'held')
      assert.equal(holds.length, 1, 'no second Hold')
      assert.ok(all.indexOf(holds[0]!) < all.indexOf(decided[0]!), 'the held terminal stands before the decided event')
      assert.deepEqual(
        terminals.map((e) => e.outcome),
        ['held', 'succeeded'],
      )
      assert.deepEqual(pinnedOf(record), pinned)
      const admitted = all.find((e) => e.type === 'admitted') as unknown as Pinned
      assert.deepEqual(
        { specId: admitted.specId, criteria: admitted.criteria ?? {}, verifiers: admitted.verifiers ?? {} },
        { specId: pinned.specId, criteria: pinned.criteria ?? {}, verifiers: pinned.verifiers ?? {} },
      )
      assert.equal(record.state.status, 'succeeded')
      assert.deepEqual(
        (await gh.state()).pulls.map((pr) => pr.draft),
        [false],
      )
    } finally {
      await h.close()
    }
  })
})
