import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { UPGRADE_HOLD, upgradeHoldFollower } from '../src/upgrade-hold.ts'

const dir = mkdtempSync(join(tmpdir(), 'system-hold-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const OLD = 'a'.repeat(40)
const NEW = 'b'.repeat(40)

function install(name: string) {
  const base = join(dir, name)
  mkdirSync(join(base, 'releases', OLD), { recursive: true })
  mkdirSync(join(base, 'releases', NEW), { recursive: true })
  symlinkSync(`releases/${OLD}`, join(base, 'current'))
  return base
}

test('inst-2: the Host of an install holds Worker attempts while a live update installs another commit, and lifts the hold when the file goes, logging how long it lasted', () => {
  const base = install('live')
  const held: boolean[] = []
  const log: string[] = []
  let clock = Date.parse('2026-12-02T10:00:00Z')
  const step = upgradeHoldFollower(join(base, 'current'), {
    hold: (on) => {
      held.push(on)
    },
    log: (line) => {
      log.push(line)
    },
    alive: () => true,
    now: () => clock,
  })
  step()
  assert.deepEqual(held, [], 'no file: nothing to change')
  writeFileSync(join(base, UPGRADE_HOLD), JSON.stringify({ commit: NEW, pid: 4242, since: '2026-12-02T09:59:00.000Z' }))
  step()
  step()
  assert.deepEqual(held, [true], 'held once')
  assert.match(log[0]!, /no new Worker attempt starts.*pid 4242.*bbbbbbbbbbbb.*2026-12-02T09:59:00.000Z/)
  clock += 90_000
  rmSync(join(base, UPGRADE_HOLD))
  step()
  assert.deepEqual(held, [true, false])
  assert.match(log[1]!, /lifted after 150 s/)
})

test('inst-2: a hold whose update is gone, or one for the commit this Host already runs, holds nothing', () => {
  const gone = install('gone')
  writeFileSync(join(gone, UPGRADE_HOLD), JSON.stringify({ commit: NEW, pid: 4242, since: '2026-12-02T09:59:00.000Z' }))
  const held: boolean[] = []
  upgradeHoldFollower(join(gone, 'current'), {
    hold: (on) => {
      held.push(on)
    },
    log: () => {},
    alive: () => false,
    now: Date.now,
  })()
  assert.equal(held.length, 0)
  const same = install('same')
  writeFileSync(join(same, UPGRADE_HOLD), JSON.stringify({ commit: OLD, pid: 4242, since: '2026-12-02T09:59:00.000Z' }))
  upgradeHoldFollower(join(same, 'current'), {
    hold: (on) => {
      held.push(on)
    },
    log: () => {},
    alive: () => true,
    now: Date.now,
  })()
  assert.equal(held.length, 0)
  // A Host not run from an install's `current` (a checkout) never reads a hold.
  upgradeHoldFollower(join(gone, 'releases', OLD), {
    hold: (on) => {
      held.push(on)
    },
    log: () => {},
    alive: () => true,
    now: Date.now,
  })()
  assert.equal(held.length, 0)
})

test('an unreadable hold is logged once, not taken for an absent one, and holds nothing', () => {
  const base = install('broken')
  const held: boolean[] = []
  const log: string[] = []
  const step = upgradeHoldFollower(join(base, 'current'), {
    hold: (on) => {
      held.push(on)
    },
    log: (line) => {
      log.push(line)
    },
    alive: () => true,
    now: Date.now,
  })
  writeFileSync(join(base, UPGRADE_HOLD), '{"commit": 7}')
  step()
  step()
  assert.deepEqual(held, [])
  assert.equal(log.length, 1)
  assert.ok(log[0]!.includes(UPGRADE_HOLD), 'names the record')
})
