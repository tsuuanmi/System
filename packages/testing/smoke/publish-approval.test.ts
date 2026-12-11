/**
 * M5 gate on the real profile: marking the pull request ready needs a human at a real terminal. Remote: a real bare git repository
 * (file://) and a fake GitHub API in its own process; Workers run on the fake
 * CLI, in a Host that the tests kill and start again. The publish tests are
 * split over tests/publish*.test.ts so they run in parallel; the shared setup
 * is packages/testing/support/publish.ts.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { NOT_ALLOWED, VERSION, connect } from '../../host-protocol/src/index.ts'
import { operatorSocketPath, socketPath } from '../../host-protocol/src/socket.ts'
import { entryOf, repo } from '../support/cli.ts'
import { publishHarness, type Event } from '../support/publish.ts'

const { home, env, SE, system, restart, github, profile, project, show } = publishHarness('system-publish-approval')

const hasScript = spawnSync('script', ['--version']).status === 0

/** Run `system` on a real pseudo-terminal, typing `input`. */
function onTerminal(args: string[], input: string) {
  const command = [process.execPath, entryOf(repo), ...args].map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(' ')
  return spawnSync('script', ['-qec', command, '/dev/null'], { env: { ...env, SYSTEM_CALLER: '' }, input, encoding: 'utf8', timeout: 180_000 })
}

test('marking the pull request ready waits for a human at a terminal; an agent or a pipe cannot approve', {
  skip: !hasScript && 'needs script(1) for a pseudo-terminal',
}, async () => {
  const gh = await github()
  profile(gh.url)
  await restart()
  const p = project()
  const ready = join(home, 'ready.yaml')
  writeFileSync(
    join(home, 'ship-ready.yaml'),
    readFileSync(join(repo, 'packages', 'workflows', 'integrate.yaml'), 'utf8').replace('params: { merge: true }', 'params: { ready: true }'),
  )
  writeFileSync(ready, readFileSync(SE, 'utf8').replace('uses: ship-draft.yaml', 'uses: ship-ready.yaml'))
  const held = system(['work', 'submit', '--workflow', ready, '--input', p.task])
  assert.equal(held.status, 3, held.stderr)
  const workId = held.stdout.trim()
  assert.match(show(workId).state.reason!, /publish awaits operator approval: marking the pull request ready for review/)
  assert.equal((await gh.state()).pulls.length, 0)

  // ADR-0016 decision 4: the operator socket's directory is the Host's own, mode 0700; a raw client claiming to be a human is refused on the caller socket, whatever it says about itself.
  const raw = await connect(socketPath(home))
  try {
    await raw.call('host.hello', { version: VERSION, caller: { type: 'human', operatorId: 'tester' } })
    await assert.rejects(raw.call('approval.decide', { workId, decision: 'approved', reason: 'ok' }), (error: { code: number }) => error.code === NOT_ALLOWED)
  } finally {
    raw.close()
  }
  assert.equal(show(workId).state.status, 'held')
  assert.equal(statSync(dirname(operatorSocketPath(home))).mode & 0o777, 0o700)

  const piped = system(['approve', workId, '--reason', 'ok'])
  assert.equal(piped.status, 1)
  assert.match(piped.stderr, /needs a human at a terminal/)
  const wrong = onTerminal(['approve', workId, '--reason', 'ok'], 'not-the-id\nnot-the-id\nnot-the-id\n')
  assert.notEqual(wrong.status, 0)
  assert.match(wrong.stdout, /type the Work's short ID and press Enter, exactly: [0-9a-f]{8}\r?\n/)
  assert.match(wrong.stdout, /you typed "not-the-id"; type [0-9a-f]{8} to confirm, or Ctrl-C to cancel/)
  assert.match(wrong.stdout, /system: the confirmation did not match; nothing was decided\r?\n/)
  assert.doesNotMatch(wrong.stdout, /\n\s+at /, 'a mistyped confirmation prints one line, not a stack')
  assert.equal(show(workId).state.status, 'held')

  const approved = onTerminal(['approve', workId, '--reason', 'reviewed'], `approved\n${workId.slice(5, 13)}\n`)
  assert.equal(approved.status, 0, approved.stdout)
  assert.equal(show(workId).state.status, 'succeeded')
  assert.deepEqual(
    (await gh.state()).pulls.map((pr) => pr.draft),
    [false],
  )
  const decided = show(workId).events.find((e) => e.type === 'decided') as Event & { caller: { type: string; operatorId: string } }
  assert.deepEqual([decided.caller.type, decided.caller.operatorId], ['human', 'tester'])
})

test('a human can deny instead; the Work fails and nothing is published', { skip: !hasScript && 'needs script(1) for a pseudo-terminal' }, async () => {
  const gh = await github()
  profile(gh.url)
  await restart()
  const p = project()
  const ready = join(home, 'ready-deny.yaml')
  writeFileSync(
    join(home, 'ship-ready.yaml'),
    readFileSync(join(repo, 'packages', 'workflows', 'integrate.yaml'), 'utf8').replace('params: { merge: true }', 'params: { ready: true }'),
  )
  writeFileSync(ready, readFileSync(SE, 'utf8').replace('uses: ship-draft.yaml', 'uses: ship-ready.yaml'))
  const workId = system(['work', 'submit', '--workflow', ready, '--input', p.task]).stdout.trim()
  const denied = onTerminal(['deny', workId, '--reason', 'not now'], `${workId.slice(5, 13)}\n`)
  assert.equal(denied.status, 1, denied.stdout)
  assert.match(show(workId).state.reason!, /publish denied by tester: not now/)
  assert.equal((await gh.state()).pulls.length, 0)
})

test('a caller may cancel a held Work it no longer needs; nothing is published', async () => {
  const gh = await github()
  profile(gh.url)
  await restart()
  const p = project()
  const ready = join(home, 'ready-cancel.yaml')
  writeFileSync(
    join(home, 'ship-ready.yaml'),
    readFileSync(join(repo, 'packages', 'workflows', 'integrate.yaml'), 'utf8').replace('params: { merge: true }', 'params: { ready: true }'),
  )
  writeFileSync(ready, readFileSync(SE, 'utf8').replace('uses: ship-draft.yaml', 'uses: ship-ready.yaml'))
  const held = system(['work', 'submit', '--workflow', ready, '--input', p.task])
  assert.equal(held.status, 3, held.stderr)
  const workId = held.stdout.trim()
  assert.equal(show(workId).state.status, 'held')
  const cancelled = system(['work', 'cancel', workId, '--reason', 'superseded'])
  assert.equal(cancelled.status, 5, cancelled.stderr + cancelled.stdout)
  assert.equal(show(workId).state.status, 'cancelled')
  assert.match(show(workId).state.reason!, /superseded/)
  assert.equal((await gh.state()).pulls.length, 0)
  const again = system(['work', 'cancel', workId])
  assert.notEqual(again.status, 0)
  assert.match(again.stderr, /already cancelled/)
})
