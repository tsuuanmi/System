import assert from 'node:assert/strict'
import type { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { completePendingInstallCheck } from '../src/pending-install-check.ts'

const dir = mkdtempSync(join(tmpdir(), 'system-pic-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const SHA = 'b'.repeat(40)
const OLD = 'a'.repeat(40)

test('inst-3: the Host runs --finish-pending only for an Install record of its own commit whose install check is pending', () => {
  const cases: [string, object | undefined, boolean][] = [
    ['pending', { commit: SHA, previous: `releases/${OLD}`, installCheck: 'pending' }, true],
    ['upd-1 record', { commit: SHA, previous: `releases/${OLD}`, task: 't', workflow: 'w' }, true],
    ['steps only, before the switch', { commit: SHA, built: true }, false],
    ['a failed check, switched back', { commit: SHA, installCheck: { work: 'work:x', verdict: 'failed' } }, false],
    ['another commit', { commit: OLD, previous: `releases/${SHA}`, installCheck: 'pending' }, false],
    ['no record', undefined, false],
  ]
  for (const [label, record, started] of cases) {
    const install = join(dir, label.replace(/\W+/g, '-'))
    mkdirSync(join(install, 'releases', SHA, 'packages', 'cli', 'lib'), { recursive: true })
    writeFileSync(join(install, 'releases', SHA, 'packages', 'cli', 'package.json'), '{"bin":{"system":"./lib/bin.js"}}')
    writeFileSync(join(install, 'releases', SHA, 'packages', 'cli', 'lib', 'bin.js'), '')
    symlinkSync(`releases/${SHA}`, join(install, 'current'))
    if (record) writeFileSync(join(install, 'pending-install-check.json'), JSON.stringify(record))
    let spawned = false
    const start = (() => {
      spawned = true
      const child = new EventEmitter() as EventEmitter & { unref(): void }
      child.unref = () => {}
      return child
    }) as unknown as typeof spawn
    assert.equal(
      completePendingInstallCheck(join(install, 'current'), () => {}, start),
      started,
      label,
    )
    assert.equal(spawned, started, label)
  }
})

test('ADR-0024 release B: a pending release without a bin entry is not run, and the Host says why', () => {
  const install = join(dir, 'no-bin')
  mkdirSync(join(install, 'releases', SHA), { recursive: true })
  symlinkSync(`releases/${SHA}`, join(install, 'current'))
  writeFileSync(join(install, 'pending-install-check.json'), JSON.stringify({ commit: SHA, previous: `releases/${OLD}`, installCheck: 'pending' }))
  const lines: string[] = []
  const start = (() => {
    throw new Error('must not start')
  }) as unknown as typeof spawn
  assert.equal(
    completePendingInstallCheck(join(install, 'current'), (line) => lines.push(line), start),
    false,
  )
  assert.ok(
    lines.some((line) => line.includes(`releases/${SHA}`) && line.includes('declares no `bin`')),
    lines.join('\n'),
  )
})

test('an unreadable Install record is logged, not taken for an absent one, and starts nothing', () => {
  const install = join(dir, 'unreadable')
  mkdirSync(join(install, 'releases', SHA), { recursive: true })
  symlinkSync(`releases/${SHA}`, join(install, 'current'))
  writeFileSync(join(install, 'pending-install-check.json'), '{not json')
  const log: string[] = []
  const start = (() => {
    throw new Error('must not start')
  }) as unknown as typeof spawn
  assert.equal(
    completePendingInstallCheck(
      join(install, 'current'),
      (line) => {
        log.push(line)
      },
      start,
    ),
    false,
  )
  assert.ok(
    log.some((line) => line.includes('pending-install-check.json')),
    'says which record',
  )
})
