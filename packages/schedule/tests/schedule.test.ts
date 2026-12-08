import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { git } from '@system/git'
import { ANCHORS_REQUIRED, RpcError } from '@system/host-protocol'
import type { HostClient } from '@system/host-protocol/client'
import { carryPass } from '../src/pass.ts'
import { parseSchedule, readSchedule } from '../src/schedule.ts'

const ok = () => undefined

test('an items Schedule keeps its repositories in order, every `at`, and the optional bounds', () => {
  const s = parseSchedule(
    `kind: items
repositories: [/w/System, /w/DNA]
at:
  - "*-*-* 01:00"
  - "*-*-* 02..07:00"
maxParallel: 2
checkAt: "*-*-* 00:30"
`,
    { calendar: ok },
  )
  assert.deepEqual(s, { kind: 'items', repositories: ['/w/System', '/w/DNA'], at: ['*-*-* 01:00', '*-*-* 02..07:00'], maxParallel: 2, checkAt: '*-*-* 00:30' })
})

test('`at` may be one string; maxParallel and checkAt are optional; ~ in a path is the home', () => {
  const s = parseSchedule('kind: items\nrepositories: [~/w/System]\nat: "daily"\n', { calendar: ok })
  assert.deepEqual(s, { kind: 'items', repositories: [join(homedir(), 'w/System')], at: ['daily'] })
})

test('kind: work parses and is refused as not built yet', () => {
  assert.throws(() => parseSchedule('kind: work\nat: daily\nworkflow: develop\ntask: x\n', { calendar: ok }), /kind: work is not built yet/)
})

test('a malformed Schedule is refused with what is wrong', () => {
  const bad: [string, RegExp][] = [
    ['- a', /mapping/],
    ['at: daily\nrepositories: [/a]', /kind/],
    ['kind: weekly\nat: daily\nrepositories: [/a]', /kind/],
    ['kind: items\nat: daily', /repositories/],
    ['kind: items\nat: daily\nrepositories: []', /repositories/],
    ['kind: items\nat: daily\nrepositories: [relative/path]', /absolute/],
    ['kind: items\nrepositories: [/a]', /at/],
    ['kind: items\nat: []\nrepositories: [/a]', /at/],
    ['kind: items\nat: daily\nrepositories: [/a]\nmaxParallel: 0', /maxParallel/],
    ['kind: items\nat: daily\nrepositories: [/a]\nmaxParallel: 1.5', /maxParallel/],
    ['kind: items\nat: daily\nrepositories: [/a]\ncheckAt: 3', /checkAt/],
    ['kind: items\nat: daily\nrepositories: [/a]\nbogus: 1', /bogus/],
    ['kind: items: [', /./],
  ]
  for (const [text, message] of bad) assert.throws(() => parseSchedule(text, { calendar: ok }), message, text)
})

test('each calendar expression goes to the checker, and its complaint refuses the file', () => {
  const seen: string[] = []
  const calendar = (expr: string) => {
    seen.push(expr)
    return expr === 'nonsense' ? 'Failed to parse calendar specification' : undefined
  }
  parseSchedule('kind: items\nrepositories: [/a]\nat: ["daily", "hourly"]\ncheckAt: weekly\n', { calendar })
  assert.deepEqual(seen, ['daily', 'hourly', 'weekly'])
  assert.throws(() => parseSchedule('kind: items\nrepositories: [/a]\nat: [daily, nonsense]\n', { calendar }), /at: "nonsense": Failed to parse/)
})

test('the default checker uses systemd-analyze when it is on the PATH, and passes when it is not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sched-'))
  const was = process.env.PATH
  try {
    process.env.PATH = dir
    assert.doesNotThrow(() => parseSchedule('kind: items\nrepositories: [/a]\nat: not a calendar\n'))
    writeFileSync(join(dir, 'systemd-analyze'), '#!/bin/sh\necho "bad: $2" >&2\nexit 1\n', { mode: 0o755 })
    assert.throws(() => parseSchedule('kind: items\nrepositories: [/a]\nat: daily\n'), /at: "daily": bad: daily/)
  } finally {
    process.env.PATH = was
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readSchedule names the file in its errors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sched-'))
  try {
    const file = join(dir, 'daily.yaml')
    writeFileSync(file, 'kind: items\nat: daily\n')
    assert.throws(() => readSchedule(file, { calendar: ok }), new RegExp(`${file.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}: .*repositories`))
    assert.throws(() => readSchedule(join(dir, 'missing.yaml'), { calendar: ok }), /missing\.yaml/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('anchorfix-2: carryPass builds the Anchor skip reason from error.data.problems even when the message lacks "needs Anchors:"', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sched-anchorfix2-home-'))
  const repo = mkdtempSync(join(tmpdir(), 'sched-anchorfix2-repo-'))
  await git(repo, ['init', '--quiet'])
  let out = ''
  let err = ''
  const host = {
    async call(method: string) {
      if (method === 'status.items')
        return {
          repository: repo,
          ref: 'HEAD',
          items: [{ id: 'a-1', listed: true, title: 'Item', state: 'todo', line: '[ ] a-1 Item - todo: nobody' }],
          notes: [],
          missing: false,
        }
      if (method === 'work.list') return []
      if (method === 'workers.list') return { registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }
      if (method === 'task.new') {
        throw new RpcError(ANCHORS_REQUIRED, 'refused in other words', { problems: ['no Anchor', 'file missing'] })
      }
      if (method === 'artifact.put') return { id: 'sha256:report' }
      throw new Error(`unexpected method: ${method}`)
    },
  } as unknown as HostClient
  try {
    const code = await carryPass(host, [repo], { home }, { out: (s) => (out += s), err: (s) => (err += s) })
    assert.equal(code, 0, err)
    assert.match(err, /skipping a-1: needs Anchors: no Anchor; file missing/)
    assert.doesNotMatch(err, /a-1 failed:/)
    assert.equal(out.trim(), 'sha256:report')
  } finally {
    rmSync(home, { recursive: true, force: true })
    rmSync(repo, { recursive: true, force: true })
  }
})
