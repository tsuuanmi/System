import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as cli from '../src/cli.ts'
import { quotaLine } from '../src/cli.ts'
import { fakeHost } from './fake-host.ts'
import type { QuotaReport } from '../../runtime-cli/src/quota.ts'

const now = new Date(2026, 10, 10, 12).getTime()
const observedAt = new Date(now - 120_000).toISOString()

test('quotaLine formats both windows, a local reset time and the reading age', () => {
  assert.equal(
    quotaLine(
      {
        observedAt,
        windows: {
          five_hour: { percentUsed: 18, resetsAt: new Date(2026, 10, 10, 23, 3).toISOString() },
          seven_day: { percentUsed: 10 },
        },
      },
      now,
    ),
    'quota: 5h 18% (resets 23:03), 7d 10%, read 2 min ago',
  )
})

test('quotaLine omits an unreported five-hour window', () => {
  assert.equal(quotaLine({ observedAt, windows: { seven_day: { percentUsed: 10 } } }, now), 'quota: 7d 10%, read 2 min ago')
})

test('quotaLine shows why a reading is unreadable', () => {
  assert.equal(quotaLine({ unreadable: 'its CLI version 9.9.9 is not one checked' }, now), 'quota: unreadable - its CLI version 9.9.9 is not one checked')
})

test('quotaLine distinguishes a reset on a later local day', () => {
  const line = quotaLine({ observedAt, windows: { five_hour: { percentUsed: 18, resetsAt: new Date(2026, 10, 12, 23, 3).toISOString() } } }, now)
  assert.match(line, /\(resets [^)]*\S[^)]* 23:03\)/)
})

test('workers keeps account lines and prints exactly one quota line per account', async () => {
  const accounts = [
    {
      ref: 'codex/x1',
      runtime: 'codex',
      available: true,
      reason: 'registered',
      version: '0.166.0',
      capabilities: ['research'],
      models: { standard: 'test-model' },
      quota: { observedAt, windows: { five_hour: { percentUsed: 18 } } },
    },
    { ref: 'web/chatgpt/x', runtime: 'web', available: false, reason: 'disabled', quota: { unreadable: 'a web account has no quota reader' } },
  ]
  let output = ''
  let run: cli.Run | undefined
  const program = cli.buildProgram(
    fakeHost({ 'workers.list': () => ({ registered: ['codex/x1'], accounts }) }),
    {
      out: (text: string) => {
        output += text
      },
    } as Parameters<typeof cli.buildProgram>[1],
    (selected) => {
      run = selected
    },
  )
  program.exitOverride()
  await program.parseAsync(['node', 'system', 'workers'])
  assert.equal(await run!(), 0)
  assert.match(output, /^registered: codex\/x1\n/)
  assert.ok(output.includes(`${'codex/x1'.padEnd(22)} available   0.166.0  [provider account: unknown] (codex)\n`))
  assert.ok(output.includes(`${'web/chatgpt/x'.padEnd(22)} unavailable  - disabled (web)\n`))
  assert.match(output, /  capabilities: research\n  models: standard=test-model\n/)
  const blocks = output
    .trimEnd()
    .split(/\n(?=\S)/)
    .slice(1)
  assert.equal(blocks.length, 2)
  for (const block of blocks) assert.equal(block.match(/^  quota:/gm)?.length ?? 0, 1)
  assert.match(blocks[0]!, /  quota: 5h 18%, read /)
  assert.match(blocks[1]!, /  quota: unreadable - a web account has no quota reader/)
})

test('quotaLine names an event reading', () => {
  // Structural assignment permits the planned optional source before the type gains it.
  const reading = {
    observedAt,
    source: 'rate_limit_event' as const,
    windows: {
      five_hour: { percentUsed: 43 },
      seven_day: { percentUsed: 31 },
    },
  }
  assert.equal(quotaLine(reading, now), 'quota: 5h 43%, 7d 31%, read 2 min ago (from the last attempt)')
})

test("workers shows an Account's capabilities on one line", async () => {
  const accounts = [
    { ref: 'codex/x1', runtime: 'codex', available: true, reason: 'registered', capabilities: ['repo.read', 'repo.write', 'research', 'tier.standard'] },
  ]
  let output = ''
  let run: cli.Run | undefined
  const program = cli.buildProgram(
    fakeHost({ 'workers.list': () => ({ registered: ['codex/x1'], accounts }) }),
    {
      out: (text: string) => {
        output += text
      },
    } as Parameters<typeof cli.buildProgram>[1],
    (selected) => {
      run = selected
    },
  )
  program.exitOverride()
  await program.parseAsync(['node', 'system', 'workers'])
  assert.equal(await run!(), 0)
  assert.match(output, /\n  capabilities: repo\.read, repo\.write, research, tier\.standard\n/)
  assert.doesNotMatch(output, /^  abilities:/m)
})

test('workers ends with the room line, after every account line, and passes --repo through', async () => {
  const seen: unknown[] = []
  const room = {
    accounts: 8,
    free: 3,
    unknown: ['web/chatgpt/x'],
    ready: [
      { repository: '/w/System', count: 5 },
      { repository: '/w/Other', error: 'repository unreadable' },
    ],
  }
  let output = ''
  let run: cli.Run | undefined
  const program = cli.buildProgram(
    fakeHost({
      'workers.list': (params) => {
        seen.push(params)
        return { registered: ['codex/x1'], accounts: [{ ref: 'codex/x1', runtime: 'codex', available: true, reason: 'registered' }], room }
      },
    }),
    {
      out: (text: string) => {
        output += text
      },
    } as Parameters<typeof cli.buildProgram>[1],
    (selected) => {
      run = selected
    },
  )
  program.exitOverride()
  await program.parseAsync(['node', 'system', 'workers', '--repo', '/w/System', '--repo', '/w/Other'])
  assert.equal(await run!(), 0)
  assert.deepEqual(seen, [{ repository: ['/w/System', '/w/Other'] }])
  assert.ok(
    output.endsWith('room: 3 of 8 Accounts free (slot and Headroom under Ceiling); quota unknown: web/chatgpt/x; Ready Items: System 5, Other unknown\n'),
    output,
  )
  assert.ok(output.indexOf('codex/x1') < output.indexOf('room:'))
})

test('workers prints busy entries under busy Accounts and free under idle ones', async () => {
  const accounts = [
    { ref: 'codex/x1', runtime: 'codex', available: true, reason: 'registered' },
    { ref: 'claude-code/x2', runtime: 'claude-code', available: true, reason: 'registered' },
    { ref: 'codex/x3', runtime: 'codex', available: true, reason: 'registered' },
  ]
  const busy = [
    { account: 'codex/x1', work: 'work:1', repository: '/w/System', item: 'busy-1', step: 'implement', since: '2026-11-28T05:00:00.000Z' },
    { account: 'claude-code/x2', work: 'work:2', step: 'task', since: '2026-11-28T05:01:00.000Z', uncertain: true as const },
  ]
  let output = ''
  let run: cli.Run | undefined
  const program = cli.buildProgram(
    fakeHost({ 'workers.list': () => ({ registered: accounts.map((a) => a.ref), accounts, busy }) }),
    {
      out: (text: string) => {
        output += text
      },
    } as Parameters<typeof cli.buildProgram>[1],
    (selected) => {
      run = selected
    },
  )
  program.exitOverride()
  await program.parseAsync(['node', 'system', 'workers'])
  assert.equal(await run!(), 0)
  const blocks = output
    .trimEnd()
    .split(/\n(?=\S)/)
    .slice(1)
  assert.equal(blocks.length, 3)
  assert.match(blocks[0]!, /^codex\/x1[\s\S]*\n  busy: work:1 busy-1 \(\/w\/System\) step implement since 2026-11-28T05:00:00\.000Z$/)
  assert.match(blocks[1]!, /^claude-code\/x2[\s\S]*\n  busy: work:2 - \(-\) step task since 2026-11-28T05:01:00\.000Z uncertain$/)
  assert.match(blocks[2]!, /^codex\/x3[\s\S]*\n  free$/)
})
