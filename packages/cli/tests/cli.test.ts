import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildProgram, type Run } from '../src/cli.ts'
import type { HostClient } from '@system/host-protocol/client'
import { fakeHost } from './fake-host.ts'

const record = (id: string, status: string, extra: object = {}) => ({ id, events: [], state: { status, ...extra } }) as any

/** Run `system ...args` against a fake Host; returns the exit code, stdout and stderr. */
async function system(args: string[], host: HostClient, confirm: (prompt: string, expected: string) => Promise<string> = async () => 'tan') {
  let out = ''
  let err = ''
  let run: Run | undefined
  const io = {
    out: (t: string) => {
      out += t
    },
    err: (t: string) => {
      err += t
    },
    confirmHuman: confirm,
  } as any
  const program = buildProgram(host, io, (r) => {
    run = r
  })
  program.exitOverride()
  await program.parseAsync(['node', 'system', ...args])
  const code = await run!()
  return { code, out, err }
}

test('cat-1: artifact cat reads in parts to the end, and --offset and --max-bytes read a part', async () => {
  const id = `sha256:${'a'.repeat(64)}`
  const all = Buffer.from(Uint8Array.from({ length: 2 * 1024 * 1024 }, (_, i) => i % 251))
  let calls = 0
  // As the Host: a part over what fits a frame (about 768 KiB) is refused.
  const host = fakeHost({
    'artifact.cat': ({ offset = 0, maxBytes }) => {
      calls += 1
      const part = all.subarray(offset, maxBytes === undefined ? undefined : offset + maxBytes)
      if (part.length > 768 * 1024) throw new Error('too large for one reply')
      return { data: part.toString('base64'), offset, size: all.length }
    },
  })
  const cat = async (args: string[]) => {
    const chunks: Buffer[] = []
    let run: Run | undefined
    const program = buildProgram(
      host,
      {
        out: () => {},
        err: () => {},
        write: (d: Uint8Array) => {
          chunks.push(Buffer.from(d))
        },
      } as any,
      (r) => {
        run = r
      },
    )
    program.exitOverride()
    await program.parseAsync(['node', 'system', 'artifact', 'cat', id, ...args])
    return { code: await run!(), bytes: Buffer.concat(chunks) }
  }
  const whole = await cat([])
  assert.equal(whole.code, 0)
  assert.ok(whole.bytes.equals(all))
  assert.ok(calls > 2)
  assert.ok((await cat(['--offset', '1000', '--max-bytes', '900000'])).bytes.equals(all.subarray(1000, 901_000)))
  assert.ok((await cat(['--offset', String(all.length - 5)])).bytes.equals(all.subarray(all.length - 5)))
  assert.equal((await cat(['--offset', String(all.length + 5)])).bytes.length, 0)
  await assert.rejects(cat(['--max-bytes', '0']), /--max-bytes/)
  await assert.rejects(cat(['--offset', '-1']), /--offset/)
})

test('task new prints the Task ID alone on stdout, and the base commit on stderr', async () => {
  const result = await system(['task', 'new', '--text', 'x', '--repo', '.'], fakeHost({ 'task.new': () => ({ task: 'sha256:task', base: 'sha256:base' }) }))
  assert.equal(result.out, 'sha256:task\n')
  assert.match(result.err, /base sha256:base/)
})

test('rel-2: release approve asks for the 7 hex of the commit, then stores the approval and prints its ID alone', async () => {
  const seen: unknown[] = []
  const prompts: string[] = []
  const result = await system(
    ['release', 'approve', 'ABCDEF1234'],
    fakeHost({
      'release.approve': (params) => {
        seen.push(params)
        return { approval: 'sha256:appr' }
      },
    }),
    async (prompt, expected) => {
      prompts.push(expected)
      return 'tan'
    },
  )
  assert.equal(result.out, 'sha256:appr\n')
  assert.deepEqual(prompts, ['abcdef1'])
  assert.deepEqual(seen, [{ commit: 'ABCDEF1234' }])
  await assert.rejects(system(['release', 'approve', 'main'], fakeHost({})), /7 to 40 hex/)
})

for (const verb of ['approve', 'deny'] as const) {
  test(`${verb} several Works asks for one typed confirmation and decides each`, async () => {
    const decided: string[] = []
    const asked: { prompt: string; expected: string }[] = []
    const host = fakeHost(
      { 'work.show': ({ workId }) => record(workId, 'held', { reason: 'awaiting', awaiting: 'publish' }) },
      {
        decide: async ({ workId, decision }, who) => {
          decided.push(`${workId} ${decision} ${who}`)
          return record(workId, decision === 'approved' ? 'succeeded' : 'failed')
        },
      },
    )
    const result = await system([verb, 'work:aaaaaaaa1', 'work:bbbbbbbb2', 'work:cccccccc3', '--reason', 'tidy'], host, async (prompt, expected) => {
      asked.push({ prompt, expected })
      return 'tan'
    })
    assert.equal(asked.length, 1, 'one confirmation for all')
    assert.equal(asked[0]!.expected, `${verb} 3`)
    for (const id of ['work:aaaaaaaa1', 'work:bbbbbbbb2', 'work:cccccccc3']) assert.ok(asked[0]!.prompt.includes(id) || result.out.includes(id), id)
    const decision = verb === 'approve' ? 'approved' : 'denied'
    assert.deepEqual(
      decided,
      ['work:aaaaaaaa1', 'work:bbbbbbbb2', 'work:cccccccc3'].map((id) => `${id} ${decision} tan`),
    )
    assert.equal(result.code, verb === 'approve' ? 0 : 1)
  })
}

test('deciding several Works refuses them all, deciding none, when one does not exist', async () => {
  const decided: string[] = []
  const host = fakeHost(
    { 'work.show': ({ workId }) => (workId === 'work:missing' ? undefined : record(workId, 'held')) },
    {
      decide: async ({ workId }) => {
        decided.push(workId)
        return record(workId, 'failed')
      },
    },
  )
  await assert.rejects(system(['deny', 'work:a', 'work:missing', '--reason', 'x'], host), /no Work work:missing/)
  assert.deepEqual(decided, [])
})

const specOf = (verifyId: string) => ({
  state: 'stored',
  envelope: {
    content: {
      steps: [
        { id: 'implement', worker: {} },
        { id: verifyId, verify: { capability: 'checks' } },
      ],
    },
  },
})

/** A fake Host for `work retry`: the spec has a verify step `checks`; `retried` collects the steps run again. */
function retryHost(retried: string[]): HostClient {
  return fakeHost(
    {
      'work.show': ({ workId }) => record(workId, 'failed', { specId: 'sha256:spec' }),
      'artifact.show': () => specOf('checks'),
      'work.verifyAgain': ({ step }) => {
        retried.push(`verifyAgain:${String(step)}`)
        return {}
      },
    },
    {
      retry: async ({ step }) => {
        retried.push(`retry:${String(step)}`)
        return 'detached'
      },
      wait: async () => 'detached',
    },
  )
}

async function retry(args: string[], terminal: boolean) {
  const retried: string[] = []
  let confirmed = 0
  const io = {
    out() {},
    err() {},
    confirmHuman: async (_p: string, _e: string) => {
      if (!terminal) throw new Error('this decision needs a human at a terminal')
      confirmed++
      return 'tan'
    },
  } as any
  let run: Run | undefined
  const program = buildProgram(retryHost(retried), io, (r) => {
    run = r
  })
  program.exitOverride()
  await program.parseAsync(['node', 'system', 'work', 'retry', 'work:a', ...args])
  return { run: run!, retried, confirmed: () => confirmed }
}

test('retry of a verify step without a terminal is refused, and run nothing', async () => {
  const { run, retried } = await retry(['--step', 'checks'], false)
  await assert.rejects(run(), /needs a human at a terminal/)
  assert.deepEqual(retried, [])
})

test('retry of a verify step asks the typed confirmation of a human, then retries', async () => {
  const { run, retried, confirmed } = await retry(['--step', 'checks'], true)
  await run()
  assert.equal(confirmed(), 1)
  assert.deepEqual(retried, ['verifyAgain:checks'])
})

test('retry of a Worker step needs no confirmation', async () => {
  const { run, retried, confirmed } = await retry(['--step', 'implement'], false)
  await run()
  assert.equal(confirmed(), 0)
  assert.deepEqual(retried, ['retry:implement'])
})

const heldRow = (id: string, repository: string, awaiting = 'integrate.checks') => ({ id, status: 'held', repository, hold: 'inconclusive', awaiting })

function heldHost(rows: object[], verified: { workId: unknown; step: unknown }[]) {
  return fakeHost({
    'work.list': () => rows,
    'work.verifyAgain': (p) => {
      verified.push({ workId: p.workId, step: p.step })
      return {}
    },
  })
}

test('retry --held verifies again every Work of the repository held on the step, after one confirmation', async () => {
  const verified: { workId: unknown; step: unknown }[] = []
  const rows = [
    heldRow('work:1', '/r'),
    heldRow('work:2', '/r'),
    heldRow('work:3', '/other'),
    heldRow('work:4', '/r', 'integrate.publish'),
    { id: 'work:5', status: 'failed', repository: '/r' },
  ]
  const prompts: string[] = []
  const res = await system(['work', 'retry', '--held', '--repo', '/r', '--step', 'integrate.checks'], heldHost(rows, verified), async (_p, expected) => {
    prompts.push(expected)
    return 'tan'
  })
  assert.equal(res.code, 0, res.err)
  assert.deepEqual(prompts, ['2'])
  assert.deepEqual(
    verified.map((v) => [v.workId, v.step]),
    [
      ['work:1', 'integrate.checks'],
      ['work:2', 'integrate.checks'],
    ],
  )
  assert.match(res.out, /work:1/)
})

test('retry --held with none held says so and asks nothing', async () => {
  const verified: { workId: unknown; step: unknown }[] = []
  const res = await system(
    ['work', 'retry', '--held', '--repo', '/r', '--step', 'integrate.checks'],
    heldHost([heldRow('w', '/other')], verified),
    async () => {
      throw new Error('asked')
    },
  )
  assert.equal(res.code, 0, res.err)
  assert.match(res.out, /no Work/i)
  assert.deepEqual(verified, [])
})

test('retry --held is refused with a Work ID, and without --repo or --step', async () => {
  const host = heldHost([], [])
  await assert.rejects(system(['work', 'retry', 'work:a', '--held', '--repo', '/r', '--step', 's'], host), /--held/)
  await assert.rejects(system(['work', 'retry', '--held', '--step', 's'], host), /--repo/)
  await assert.rejects(system(['work', 'retry', '--held', '--repo', '/r'], host), /--step/)
})

test('work report --since with a date that has no zone says the UTC instant it uses, in the JSON and on stderr', async () => {
  const seen: unknown[] = []
  const host = fakeHost({
    'work.report': (params) => {
      seen.push(params)
      return { works: 0 }
    },
  })
  const day = await system(['work', 'report', '--since', '2026-11-18'], host)
  assert.equal(JSON.parse(day.out).sinceUtc, '2026-11-18T00:00:00.000Z')
  assert.match(day.err, /2026-11-18T00:00:00\.000Z/)
  assert.match(day.err, /UTC/)
  const time = await system(['work', 'report', '--since', '2026-11-18T10:30'], host)
  assert.equal(JSON.parse(time.out).sinceUtc, '2026-11-18T10:30:00.000Z')
  const zoned = await system(['work', 'report', '--since', '2026-11-18T10:30:00+02:00'], host)
  assert.equal(JSON.parse(zoned.out).sinceUtc, undefined)
  assert.equal(zoned.err, '')
  assert.deepEqual(seen[0], { since: '2026-11-18' })
})

const heldRecord = (id: string) =>
  record(id, 'held', { awaiting: 'ship', reason: 'ship awaits operator approval: gate', steps: { ship: { outputs: {} } }, effects: {} })

test('work show of a held Work states the decision on stderr and keeps stdout the record JSON', async () => {
  const result = await system(['work', 'show', 'work:h'], fakeHost({ 'work.show': ({ workId }) => heldRecord(workId) }))
  assert.match(result.err, /^Decision needed\n/)
  assert.match(result.err, /system approve work:h/)
  assert.match(result.err, /system work retry work:h --step ship/)
  assert.doesNotMatch(result.out, /Decision needed/)
  assert.doesNotThrow(() => JSON.parse(result.out))
})

test('work show of a Work that is not held prints only the record JSON', async () => {
  const result = await system(['work', 'show', 'work:r'], fakeHost({ 'work.show': ({ workId }) => record(workId, 'running') }))
  assert.doesNotMatch(result.out, /Decision needed/)
  assert.doesNotThrow(() => JSON.parse(result.out))
})

test('work show --ndjson reads several Works in one call: one compact record per line, in the order given', async () => {
  const result = await system(['work', 'show', '--ndjson', 'work:a', 'work:b'], fakeHost({ 'work.show': ({ workId }) => record(workId, 'running') }))
  const lines = result.out.split('\n').filter(Boolean)
  assert.deepEqual(
    lines.map((l) => JSON.parse(l).id),
    ['work:a', 'work:b'],
  )
  assert.equal(result.out.split('\n').length, 3)
})

test('approve prints the decision before asking for the typed confirmation', async () => {
  let printedBeforePrompt = ''
  let out = ''
  const host = fakeHost({ 'work.show': ({ workId }) => heldRecord(workId) }, { decide: async () => ({ state: { status: 'succeeded' } }) as any })
  const io = {
    out: (t: string) => {
      out += t
    },
    err() {},
    confirmHuman: async () => {
      printedBeforePrompt = out
      return 'tan'
    },
  } as any
  let run: Run | undefined
  const program = buildProgram(host, io, (r) => {
    run = r
  })
  program.exitOverride()
  await program.parseAsync(['node', 'system', 'approve', 'work:h'])
  await run!()
  assert.match(printedBeforePrompt, /Decision needed[\s\S]*system deny work:h/)
})

for (const verb of ['approve', 'deny'] as const) {
  test(`gate-3: ${verb} prints what was recorded at once after the confirmation, then one line per event, never silent`, async () => {
    let out = ''
    const held = {
      ...heldRecord('work:h'),
      state: {
        ...heldRecord('work:h').state,
        effects: { op: { stepId: 'ship', state: 'failed', held: 'sha256:m', detail: { mergeCommit: '1c2e7cda5f3b9a8d7e6f' } } },
      },
    }
    const host = fakeHost(
      { 'work.show': () => held },
      {
        decide: async (_params, _who, hooks) => {
          assert.equal(out.includes('following it'), false, 'nothing is said before the Host recorded the decision')
          hooks?.recorded?.()
          hooks?.onEvent?.({ seq: 9, type: 'decided', stepId: 'ship' })
          return { state: { status: 'succeeded' } } as any
        },
      },
    )
    const io = {
      out: (t: string) => {
        out += t
      },
      err() {},
      confirmHuman: async () => 'tan',
    } as any
    let run: Run | undefined
    const program = buildProgram(host, io, (r) => {
      run = r
    })
    program.exitOverride()
    await program.parseAsync(['node', 'system', verb, 'work:h', '--reason', 'r'])
    await run!()
    const decision = verb === 'approve' ? 'approved' : 'denied'
    assert.match(out, new RegExp(`${decision} ship of work:h \\(commit 1c2e7cda5f3b\\); following it \\(Ctrl-C only detaches`))
    assert.match(out, /work:h #9 decided ship\n$/)
  })
}

test('the approve and deny prompt ends with the token alone, not the decision word', async () => {
  let prompt = ''
  const host = fakeHost({ 'work.show': ({ workId }) => heldRecord(workId) }, { decide: async () => ({ state: { status: 'failed' } }) as any })
  const io = {
    out() {},
    err() {},
    confirmHuman: async (p: string) => {
      prompt = p
      return 'tan'
    },
  } as any
  let run: Run | undefined
  const program = buildProgram(host, io, (r) => {
    run = r
  })
  program.exitOverride()
  await program.parseAsync(['node', 'system', 'deny', 'work:abcdef0123', '--reason', 'no'])
  await run!()
  assert.match(prompt, /^To deny ship of work:abcdef0123, type the Work's short ID and press Enter, exactly: [0-9a-f]+\n> $/)
})

test('work trace prints the trace in order and --json prints the same as data; an empty log prints ID and size only', async () => {
  const sampleTrace = {
    id: 'work:t1',
    status: 'succeeded',
    specId: 'sha256:spec',
    admittedAt: '2026-11-28T00:00:00.000Z',
    timeline: [
      {
        kind: 'attempt',
        stepId: 'implement',
        attemptId: 'a1',
        account: 'claude-code/1',
        model: 'sonnet',
        startedAt: '2026-11-28T00:00:01.000Z',
        durationMs: 1200,
        status: 'succeeded',
        usage: { state: 'observed', inputTokens: 10, cacheReadTokens: 4, outputTokens: 2, source: 's' },
        log: { id: 'sha256:log1', size: 42 },
      },
      {
        kind: 'verdict',
        stepId: 'checks',
        attemptId: 'v1',
        at: '2026-11-28T00:00:03.000Z',
        verdict: 'fail',
        reason: 'unit failed',
        subject: 'sha256:sub1',
        failedChecks: [
          {
            id: 'sha256:cr1',
            name: 'unit',
            run: 'pnpm test',
            commit: 'abc',
            exitCode: 1,
            signal: null,
            timedOut: false,
            stdoutTail: 'fail out',
            stderrTail: 'fail err',
          },
        ],
      },
      { kind: 'terminal', at: '2026-11-28T00:00:04.000Z', outcome: 'failed', reason: 'unit failed', results: {} },
    ],
  }
  const host = fakeHost({ 'work.trace': () => sampleTrace })
  const text = await system(['work', 'trace', 'work:t1'], host)
  assert.match(text.out, /attempt implement \(a1\)/)
  assert.match(text.out, /log: sha256:log1 \(42 bytes\)/)
  assert.doesNotMatch(text.out, /commands:|files read:|files written:|final:/)
  assert.match(text.out, /failed check: unit \(sha256:cr1\)/)
  assert.match(text.out, /fail err/)
  assert.match(text.out, /outcome: failed/)
  const json = await system(['work', 'trace', 'work:t1', '--json'], host)
  assert.deepEqual(JSON.parse(json.out), sampleTrace)
})

test('work trace prints, under a citation verdict, the sources confirmed, not confirmed and unreadable and the ratio against the minimum', async () => {
  const trace = {
    id: 'work:t2',
    status: 'succeeded',
    specId: 'sha256:spec',
    admittedAt: '2026-11-28T00:00:00.000Z',
    timeline: [
      {
        kind: 'verdict',
        stepId: 'citations',
        attemptId: 'v1',
        at: '2026-11-28T00:00:03.000Z',
        verdict: 'pass',
        reason: '20 of 33 readable confirmed',
        subject: 'sha256:sub1',
        failedChecks: [],
        citations: { evidence: 'sha256:cc1', confirmed: 20, notConfirmed: 13, unreadable: 1, confirmedRatio: 20 / 33, minConfirmedRatio: 0.5 },
      },
    ],
  }
  const text = await system(['work', 'trace', 'work:t2'], fakeHost({ 'work.trace': () => trace }))
  assert.match(text.out, /sources: 20 confirmed, 13 not confirmed, 1 unreadable {2}confirmed ratio: 0\.61 \(minimum 0\.5\)/)
})

test('rm-1: work report has no --classify option', async () => {
  const program = buildProgram(fakeHost({ 'work.report': () => ({}) }), { out: () => {}, err: () => {} } as any, () => {})
  const refuse = (command: typeof program) => {
    command.exitOverride().configureOutput({ writeErr: () => {} })
    command.commands.forEach(refuse)
  }
  refuse(program)
  await assert.rejects(program.parseAsync(['node', 'system', 'work', 'report', 'w-1', '--classify']), /unknown option '--classify'/)
})

test('w1: status --json and workers --json print the Host data as JSON and nothing else', async () => {
  const view = {
    registered: ['fake'],
    accounts: [{ ref: 'fake/a', available: true, runtime: 'cli', capabilities: ['repo.write'] }],
    room: { accounts: 1, free: 1, unknown: [], ready: [] },
  }
  const workers = await system(['workers', '--json'], fakeHost({ 'workers.list': () => view }))
  assert.equal(workers.code, 0)
  assert.deepEqual(JSON.parse(workers.out), view)
  const data = { items: [{ id: 'a-1', listed: true, title: 'One', state: 'todo', line: '[ ] a-1 One - todo: nobody' }], notes: ['read dev (abc)'] }
  const calls: unknown[] = []
  const status = await system(
    ['status', '--repo', '/r', '--item', 'a-1', '--json'],
    fakeHost({
      'status.items': (p) => {
        calls.push(p)
        return data
      },
    }),
  )
  assert.equal(status.code, 0)
  assert.deepEqual(JSON.parse(status.out), data)
  assert.deepEqual(calls, [{ repository: '/r', item: 'a-1' }])
})

test('speed-1: work report --since prints duration median, p90, parts and reopened share on stderr', async () => {
  const report = {
    works: 3,
    duration: {
      works: 3,
      medianMinutes: 12,
      p90Minutes: 30,
      parts: {
        firstDispatchWaitMinutes: 2,
        workerAttemptsMinutes: 5,
        verifyAttemptsMinutes: 4,
        effectMinutes: 2,
      },
      reopenedShare: 1 / 3,
    },
  }
  const res = await system(['work', 'report', '--since', '2026-11-18T00:00:00Z'], fakeHost({ 'work.report': () => report }))
  assert.equal(res.code, 0)
  assert.deepEqual(JSON.parse(res.out), report)
  assert.match(res.err, /duration \(3 succeeded\): median 12\.0m, p90 30\.0m \(wait 2\.0m, worker 5\.0m, verify 4\.0m, effect 2\.0m\); reopened 33%/)
})

test('reportoper-1: work report --since prints one stderr line per needsOperator entry before its other lines, and none when the list is empty', async () => {
  const needsOperator = [
    { cause: 'toolchain', count: 2, example: 'work:b', last: '2026-11-18T00:00:00.000Z' },
    { cause: 'signed-out', count: 1, example: 'work:a', last: '2026-11-15T00:00:00.000Z' },
  ]
  const report = { works: 3, needsOperator, costPerVerifiedWork: { usd: 1, accepted: 1, acceptedWithKnownCost: 1 } }
  const res = await system(['work', 'report', '--since', '2026-11-18T00:00:00Z'], fakeHost({ 'work.report': () => report }))
  assert.equal(res.code, 0)
  assert.deepEqual(JSON.parse(res.out), report)
  const lines = res.err.split('\n').filter(Boolean)
  assert.match(lines[0]!, /needs operator: toolchain × 2, latest work:b at 2026-11-18T00:00:00\.000Z/)
  assert.match(lines[1]!, /needs operator: signed-out × 1, latest work:a at 2026-11-15T00:00:00\.000Z/)
  assert.match(lines[2]!, /cost per verified Work/)
  const none = await system(['work', 'report', '--since', '2026-11-18T00:00:00Z'], fakeHost({ 'work.report': () => ({ works: 0, needsOperator: [] }) }))
  assert.doesNotMatch(none.err, /needs operator/)
})
