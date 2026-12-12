import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { after, test } from 'node:test'
import { ANCHORS_REQUIRED, ITEM_FINISHED, NotAnswering, NotRunning, RpcError, UPGRADING } from '@system/host-protocol'
import type { FailureFields } from '@system/work/contract'
import { buildProgram, type Run } from '../src/cli.ts'
import { itemsCommand } from '../src/items-command.ts'
import type { HostClient } from '@system/host-protocol/client'
import { fakeHost as statusHost } from './status-fixture.ts'
import { git, gitIn, makeRepo as makeGitRepo } from '../../testing/support/repo.ts'
import { failedWork, workRecord as records } from '../../testing/support/records.ts'

/** Carry waits for the Work the Host already started (submitrun-2): a test that gives only the flow of its Work's end serves it for `wait` too. */
const fakeHost: typeof statusHost = (answers, flows = {}) => statusHost(answers, flows.run && !flows.wait ? { ...flows, wait: flows.run } : flows)

async function system(args: string[], host: HostClient, home?: string) {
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
    confirmHuman: async () => 'tan',
  } as any
  const program = buildProgram(
    host,
    io,
    (r) => {
      run = r
    },
    home,
    [itemsCommand],
  )
  program.exitOverride()
  await program.parseAsync(['node', 'system', ...args])
  const code = await run!()
  return { code, out, err }
}

function makeRepo(workflows: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-items-test-'))
  // A repository: the Pass reads its tracked files, and a git failure is no longer taken as "no files".
  gitIn(dir, ['init', '-q'])
  if (Object.keys(workflows).length) {
    mkdirSync(join(dir, 'workflows'), { recursive: true })
    for (const [name, content] of Object.entries(workflows)) writeFileSync(join(dir, 'workflows', name), content)
  }
  return dir
}

/** The failure fields a Runtime would have written for a reason these fixtures name: classification reads fields, never the words. */
const fieldsFor = (reason: string) => ({
  failure: reason.includes('credits')
    ? { kind: 'quota' }
    : reason.includes('restart')
      ? { kind: 'restart' }
      : reason.includes('v10')
        ? { kind: 'toolchain' }
        : reason.includes('model selection')
          ? { kind: 'adapter' }
          : { kind: 'check', check: 'unit' },
})
/** Admitted just now, so the 7-day window of the two-failed-Works rule counts it whenever the tests run. */
const RECENT = new Date(Date.now() - 3_600_000).toISOString()
const OLD = new Date(Date.now() - 9 * 86_400_000).toISOString()

const workRecord = (
  id: string,
  repository: string,
  item: string,
  status: string,
  extra: {
    merged?: boolean
    verdictId?: string
    account?: string
    inputTokens?: number
    cacheReadTokens?: number
    outputTokens?: number
    costUsd?: number
    reason?: string
  } = {},
) => {
  const b = records(id, { at: RECENT, item: { id: item, repository } })
  if (extra.account) b.dispatch('implement', { account: extra.account })
  if (extra.inputTokens !== undefined)
    b.observe('implement', {
      usage: {
        input: extra.inputTokens,
        output: extra.outputTokens ?? 0,
        ...(extra.cacheReadTokens !== undefined ? { cacheRead: extra.cacheReadTokens } : {}),
        ...(extra.costUsd !== undefined ? { costUsd: extra.costUsd } : {}),
      },
    })
  if (extra.verdictId) b.verify('checks', { verdict: 'fail', verdictId: extra.verdictId, reason: 'tests failed' })
  if (extra.merged) b.publish('publish', { mergeCommit: 'abc1234' })
  return (status === 'running' ? b : b.finish(status as 'succeeded', { ...(extra.reason ? { reason: extra.reason } : {}) })).build() as any
}

test('sch-1: Ready Item claims, stores Task with status line, picks develop.yaml from install, submits, waits, prints JSON and exits 0 on merged', async () => {
  const repo = makeRepo()
  try {
    const calls: { method: string; params: unknown }[] = []
    const statusLine = '[ ] a-1 Build feature (intent: abc123def456) - todo: nobody'
    const host = fakeHost(
      {
        'status.items': (p) => {
          calls.push({ method: 'status', params: p })
          return {
            items: [{ id: 'a-1', listed: true, title: 'Build feature', line: statusLine, state: 'todo' as const }],
            notes: ['read dev'],
          }
        },
        'work.list': (p) => {
          calls.push({ method: 'work.list', params: p })
          return []
        },
        'item.claim': (p) => {
          calls.push({ method: 'item.claim', params: p })
          return { who: 'tan', at: '2026-11-28T00:00:00.000Z' }
        },
        'task.new': (p) => {
          calls.push({ method: 'task.new', params: p })
          return { task: 'sha256:task1' }
        },
        'work.submit': (p) => {
          calls.push({ method: 'work.submit', params: p })
          return { id: 'work:1' }
        },
      },
      {
        run: async (workId) =>
          workRecord(workId, repo, 'a-1', 'succeeded', { merged: true, account: 'claude/main', inputTokens: 100, outputTokens: 25, costUsd: 0.42 }),
      },
    )
    const res = await system(['items', 'carry', 'a-1', '--repo', repo], host)
    assert.equal(res.code, 0, res.err)
    assert.deepEqual(
      calls.map((c) => c.method),
      ['status', 'work.list', 'item.claim', 'task.new', 'work.submit'],
    )
    assert.deepEqual(calls[2]!.params, { repository: repo, item: 'a-1' })
    assert.deepEqual(calls[3]!.params, { instructions: `Carry out Item a-1 of .system/items/: ${statusLine}`, repository: repo, item: 'a-1' })
    const submitted = calls[4]!.params as { workflow: string; input: string; run: boolean }
    assert.match(submitted.workflow, /id:\s*develop/)
    assert.equal(submitted.input, 'sha256:task1')
    assert.equal(submitted.run, true)
    assert.deepEqual(JSON.parse(res.out), {
      item: 'a-1',
      works: ['work:1'],
      outcome: 'merged',
      account: 'claude/main',
      tokens: 125,
      cost: 0.42,
    })
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('sch-1: picks <name>.yaml from <repo>/workflows/ when present, else from install workflows/', async () => {
  const customWf = 'apiVersion: system.workflow/v1\nkind: Workflow\nname: custom-repo\nsteps:\n  - id: s\n    worker:\n      capabilities: [repo.write]\n'
  const repo = makeRepo({ 'research.yaml': customWf })
  try {
    const workflows: string[] = []
    const host = fakeHost(
      {
        status: () => ['[ ] a-1 Investigate (workflow: research) - todo: nobody'],
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t' }),
        'work.submit': (p) => {
          workflows.push(p.workflow!)
          return { id: 'work:1' }
        },
      },
      {
        run: async (id) => workRecord(id, repo, 'a-1', 'succeeded', { merged: true }),
      },
    )
    const fromRepo = await system(['items', 'carry', 'a-1', '--repo', repo], host)
    assert.equal(fromRepo.code, 0)
    assert.equal(workflows[0], customWf)

    // Without repo override, maintain.yaml comes from the install's workflows/
    const host2 = fakeHost(
      {
        status: () => ['[ ] a-2 Clean (workflow: maintain) - todo: nobody'],
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t' }),
        'work.submit': (p) => {
          workflows.push(p.workflow!)
          return { id: 'work:2' }
        },
      },
      {
        run: async (id) => workRecord(id, repo, 'a-2', 'succeeded', { merged: true }),
      },
    )
    const fromInstall = await system(['items', 'carry', 'a-2', '--repo', repo], host2)
    assert.equal(fromInstall.code, 0)
    assert.match(workflows[1]!, /id:\s*maintain/)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('sch-1: when first Work fails, submits one more Work with verdict Artifact in context; exits 0 if second merges, 1 if second fails', async () => {
  const repo = makeRepo()
  try {
    const tasks: unknown[] = []
    let n = 0
    const host = fakeHost(
      {
        status: () => ['[ ] a-1 Fix bug - todo: nobody'],
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': (p) => {
          tasks.push(p)
          return { task: `sha256:task${tasks.length}` }
        },
        'work.submit': () => ({ id: `work:${++n}` }),
      },
      {
        run: async (id) =>
          id === 'work:1'
            ? workRecord(id, repo, 'a-1', 'failed', { verdictId: 'sha256:verdict1', account: 'claude/a', inputTokens: 50, outputTokens: 10, costUsd: 0.1 })
            : workRecord(id, repo, 'a-1', 'succeeded', { merged: true, account: 'codex/b', inputTokens: 80, outputTokens: 20, costUsd: 0.2 }),
      },
    )
    const res = await system(['items', 'carry', 'a-1', '--repo', repo], host)
    assert.equal(res.code, 0)
    assert.equal(tasks.length, 2)
    assert.deepEqual((tasks[1] as { context?: string[] }).context, ['sha256:verdict1'])
    assert.deepEqual(JSON.parse(res.out), {
      item: 'a-1',
      works: ['work:1', 'work:2'],
      outcome: 'merged',
      account: 'codex/b',
      tokens: 160,
      cost: 0.30000000000000004,
    })

    // Both fail -> stops after 2, exits 1
    let m = 0
    const hostFail = fakeHost(
      {
        status: () => ['[ ] a-1 Fix bug - todo: nobody'],
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t' }),
        'work.submit': () => ({ id: `work:${++m}` }),
      },
      {
        run: async (id) => workRecord(id, repo, 'a-1', 'failed', { verdictId: `sha256:v${id}`, reason: 'still broken' }),
      },
    )
    const resFail = await system(['items', 'carry', 'a-1', '--repo', repo], hostFail)
    assert.equal(resFail.code, 1)
    assert.equal(m, 2)
    assert.equal(JSON.parse(resFail.out).outcome, 'failed')
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('sch-1: held Work exits 0 with outcome held', async () => {
  const repo = makeRepo()
  try {
    const host = fakeHost(
      {
        status: () => ['[ ] a-1 Gate change - todo: nobody'],
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t' }),
        'work.submit': () => ({ id: 'work:1' }),
      },
      {
        run: async (id) => workRecord(id, repo, 'a-1', 'held', { account: 'claude/a', reason: 'gate approval' }),
      },
    )
    const res = await system(['items', 'carry', 'a-1', '--repo', repo], host)
    assert.equal(res.code, 0)
    assert.equal(JSON.parse(res.out).outcome, 'held')
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('sch-1: skips Blocked, running/held Work, or >= 2 failed Works without claiming or submitting, saying why', async () => {
  const repo = makeRepo()
  try {
    const neverClaim = () => {
      throw new Error('must not claim')
    }
    const neverSubmit = () => {
      throw new Error('must not submit')
    }

    // Blocked
    const blocked = await system(
      ['items', 'carry', 'a-2', '--repo', repo],
      fakeHost({
        status: () => ['[ ] a-2 Two - todo (blocked by a-1)'],
        'work.list': () => [],
        'item.claim': neverClaim,
        'work.submit': neverSubmit,
      }),
    )
    assert.equal(blocked.code, 1)
    assert.match(blocked.err, /blocked by a-1/i)
    assert.equal(JSON.parse(blocked.out).outcome, 'skipped')

    // Running or held Work
    for (const status of ['running', 'held'] as const) {
      const busy = await system(
        ['items', 'carry', 'a-2', '--repo', repo],
        fakeHost({
          status: () => [`[ ] a-2 Two - doing: work:busy step implement on claude since T`],
          'work.list': () => [{ id: 'work:busy', status, specId: 'sha256:s', item: 'a-2' }],
          'work.show': () => workRecord('work:busy', repo, 'a-2', status),
          'item.claim': neverClaim,
          'work.submit': neverSubmit,
        }),
      )
      assert.equal(busy.code, 1)
      assert.match(busy.err, new RegExp(status))
      assert.equal(JSON.parse(busy.out).outcome, 'skipped')
    }

    // Two failed Works
    const twoFailed = await system(
      ['items', 'carry', 'a-2', '--repo', repo],
      fakeHost({
        status: () => ['[ ] a-2 Two - todo: nobody'],
        'work.list': () => [
          { id: 'work:f1', status: 'failed', specId: 'sha256:s', item: 'a-2' },
          { id: 'work:f2', status: 'failed', specId: 'sha256:s', item: 'a-2' },
        ],
        'work.show': ({ workId }) => workRecord(workId, repo, 'a-2', 'failed'),
        'item.claim': neverClaim,
        'work.submit': neverSubmit,
      }),
    )
    assert.equal(twoFailed.code, 1)
    assert.match(twoFailed.err, /two failed|2 failed/i)
    assert.equal(JSON.parse(twoFailed.out).outcome, 'skipped')
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('agyf-1: toolchain and adapter failed Works do not count toward the two-failed-Works rule', async () => {
  const repo = makeRepo()
  try {
    const failedOutsideWork = (id: string, reason: string) =>
      failedWork(id, {
        at: RECENT,
        item: { id: 'a-2', repository: repo },
        reason,
        failure: fieldsFor(reason).failure as FailureFields,
        account: 'antigravity/a1',
      })

    let submitted = 0
    const res = await system(
      ['items', 'carry', 'a-2', '--repo', repo],
      fakeHost(
        {
          status: () => ['[ ] a-2 Two - todo: nobody'],
          'work.list': () => [
            { id: 'work:t1', status: 'failed', specId: 'sha256:s', item: 'a-2' },
            { id: 'work:a1', status: 'failed', specId: 'sha256:s', item: 'a-2' },
          ],
          'work.show': ({ workId }) =>
            workId === 'work:t1'
              ? failedOutsideWork('work:t1', 'only /usr/bin/node v10.19.0 is present')
              : failedOutsideWork('work:a1', 'invalid model selection'),
          'item.claim': () => ({ who: 'tan', at: '2026-11-28T00:00:00.000Z' }),
          'task.new': () => ({ task: 'sha256:task1' }),
          'work.submit': () => {
            submitted += 1
            return { id: 'work:new' }
          },
        },
        {
          run: async (workId) => workRecord(workId, repo, 'a-2', 'succeeded', { merged: true, account: 'claude/main' }),
        },
      ),
    )
    assert.equal(res.code, 0, res.err)
    assert.equal(submitted, 1)
    assert.equal(JSON.parse(res.out).outcome, 'merged')
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('sch-2: pass reads repos in order, carries Ready Items, and picks up Items unblocked by a merge', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repoA = makeRepo()
  const repoB = makeRepo()
  try {
    const merged = new Set<string>()
    const started: string[] = []
    const statusOrder: string[] = []
    let workSeq = 0
    const workMeta = new Map<string, { repo: string; item: string }>()
    const stored: { mediaType?: string; body: string }[] = []
    const host = fakeHost(
      {
        status: ({ repository }) => {
          statusOrder.push(repository)
          if (repository === repoA) {
            return [
              merged.has('a-1') ? '[x] a-1 First A - done; last work:1' : '[ ] a-1 First A - todo: nobody',
              merged.has('a-2')
                ? '[x] a-2 Second A - done; last work:2'
                : merged.has('a-1')
                  ? '[ ] a-2 Second A - todo: nobody'
                  : '[ ] a-2 Second A - todo (blocked by a-1)',
            ]
          }
          return [merged.has('b-1') ? '[x] b-1 First B - done; last work:3' : '[ ] b-1 First B - todo: nobody']
        },
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': (p) => {
          started.push(`${p.repository === repoA ? 'A' : 'B'}:${p.item}`)
          return { task: `sha256:t${started.length}` }
        },
        'work.submit': () => {
          const id = `work:${++workSeq}`
          const last = started.at(-1)!
          const [tag, item] = last.split(':') as [string, string]
          workMeta.set(id, { repo: tag === 'A' ? repoA : repoB, item })
          return { id }
        },
        'artifact.put': (p) => {
          stored.push({ mediaType: p.mediaType, body: Buffer.from(p.data, 'base64').toString('utf8') })
          return { id: 'sha256:report-pass' }
        },
      },
      {
        run: async (id) => {
          const meta = workMeta.get(id)!
          merged.add(meta.item)
          return workRecord(id, meta.repo, meta.item, 'succeeded', { merged: true, account: 'claude/a' })
        },
      },
    )

    const res = await system(['items', 'carry', '--repo', repoA, '--repo', repoB], host, home)
    assert.equal(res.code, 0, res.err)
    // First cycle reads repoA then repoB in order
    assert.deepEqual(statusOrder.slice(0, 2), [repoA, repoB])
    // With 1 free Account: a-1 runs and merges -> unblocks a-2 in repoA, which precedes repoB's b-1
    assert.deepEqual(started, ['A:a-1', 'A:a-2', 'B:b-1'])
    assert.equal(res.out.trim(), 'sha256:report-pass')
    assert.equal(stored.length, 1)
    assert.match(stored[0]!.body, /\| a-1 \|.*\| merged \|/)
    assert.match(stored[0]!.body, /\| a-2 \|.*\| merged \|/)
    assert.match(stored[0]!.body, /\| b-1 \|.*\| merged \|/)
  } finally {
    rmSync(repoA, { recursive: true, force: true })
    rmSync(repoB, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test("perf-1: a terminal Work of an Item that stays a candidate is shown once across the Pass's iterations", async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  try {
    const merged = new Set<string>()
    const started: string[] = []
    const shown: string[] = []
    let workSeq = 0
    const workMeta = new Map<string, string>()
    const host = fakeHost(
      {
        status: () => ['a-1', 'a-2'].map((id) => (merged.has(id) ? `[x] ${id} Item - done; last work:9` : `[ ] ${id} Item - todo: nobody`)),
        // One Account at a time: a-2 stays a candidate while a-1 runs, so the second iteration reads it again.
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [
          { id: 'work:old', status: 'failed', specId: 'sha256:spec', events: workRecord('work:old', repo, 'a-2', 'failed').events.length, item: 'a-2' },
        ],
        'work.show': ({ workId }) => {
          shown.push(workId)
          return workRecord(workId, repo, 'a-2', 'failed')
        },
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': (p) => {
          started.push(p.item!)
          return { task: `sha256:t${started.length}` }
        },
        'work.submit': () => {
          const id = `work:${++workSeq}`
          workMeta.set(id, started.at(-1)!)
          return { id }
        },
        'artifact.put': () => ({ id: 'sha256:report-pass' }),
      },
      {
        run: async (id) => {
          const item = workMeta.get(id)!
          merged.add(item)
          return workRecord(id, repo, item, 'succeeded', { merged: true, account: 'claude/a' })
        },
      },
    )
    const res = await system(['items', 'carry', '--repo', repo], host, home)
    assert.equal(res.code, 0, res.err)
    assert.deepEqual(started, ['a-1', 'a-2'])
    assert.deepEqual(shown, ['work:old'])
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('perf-2: a Work retried and failed again between two iterations, with the same status, is shown again (its log grew)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  try {
    const merged = new Set<string>()
    const started: string[] = []
    const shown: string[] = []
    let workSeq = 0
    let retried = false
    let lists = 0
    const workMeta = new Map<string, string>()
    const failedOnce = () => workRecord('work:old', repo, 'a-2', 'failed')
    const failedTwice = () => {
      const r = failedOnce()
      r.events.push({ type: 'retried', seq: 1, at: RECENT })
      return r
    }
    const host = fakeHost(
      {
        status: () => ['a-1', 'a-2'].map((id) => (merged.has(id) ? `[x] ${id} Item - done; last work:9` : `[ ] ${id} Item - todo: nobody`)),
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        // The second listing comes after work:old was retried elsewhere and failed again: same status, one more event.
        'work.list': () => {
          retried = ++lists > 1
          return [
            {
              id: 'work:old',
              status: 'failed',
              specId: 'sha256:spec',
              events: workRecord('work:old', repo, 'a-2', 'failed').events.length + (retried ? 1 : 0),
              item: 'a-2',
            },
          ]
        },
        'work.show': ({ workId }) => {
          shown.push(workId)
          return retried ? failedTwice() : failedOnce()
        },
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': (p) => {
          started.push(p.item!)
          return { task: `sha256:t${started.length}` }
        },
        'work.submit': () => {
          const id = `work:${++workSeq}`
          workMeta.set(id, started.at(-1)!)
          return { id }
        },
        'artifact.put': () => ({ id: 'sha256:report-pass' }),
      },
      {
        run: async (id) => {
          const item = workMeta.get(id)!
          merged.add(item)
          return workRecord(id, repo, item, 'succeeded', { merged: true, account: 'claude/a' })
        },
      },
    )
    const res = await system(['items', 'carry', '--repo', repo], host, home)
    assert.equal(res.code, 0, res.err)
    assert.deepEqual(started, ['a-1', 'a-2'])
    assert.deepEqual(shown, ['work:old', 'work:old'])
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test("pass-2: an Item whose Workflow file does not exist is that Item's failure; it leaves no Claim and the Pass goes on", async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  try {
    // The marker is written here only: on an Item's line it is read as that Item's Workflow.
    const marker = '(workflow:' + ' no-such-flow)'
    const claimed: string[] = []
    const submitted: string[] = []
    const stored: string[] = []
    const notes: string[] = []
    const host = fakeHost(
      {
        status: () => [`[ ] bad-1 Names a missing Workflow ${marker} - todo: nobody`, '[ ] ok-2 Fine - todo: nobody'],
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': ({ item }) => {
          claimed.push(item)
          return { who: 'tan', at: 'T' }
        },
        'task.new': ({ item }) => {
          submitted.push(item!)
          return { task: 'sha256:t' }
        },
        'work.submit': () => ({ id: 'work:ok' }),
        'artifact.put': (p) => {
          stored.push(Buffer.from(p.data, 'base64').toString('utf8'))
          return { id: 'sha256:rep' }
        },
      },
      {
        run: async (id) => workRecord(id, repo, 'ok-2', 'succeeded', { merged: true, account: 'claude/a' }),
      },
    )
    const savedCommand = process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND
    process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND = 'printf "%s" "$1" > ' + join(home, 'notified')
    try {
      const res = await system(['items', 'carry', '--repo', repo], host, home)
      assert.equal(res.code, 1)
      notes.push(readFileSync(join(home, 'notified'), 'utf8'))
    } finally {
      if (savedCommand === undefined) delete process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND
      else process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND = savedCommand
    }
    assert.deepEqual(claimed, ['ok-2'])
    assert.deepEqual(submitted, ['ok-2'])
    assert.match(stored[0]!, /\| bad-1 \|.*\| failed \|/)
    assert.match(stored[0]!, /\| ok-2 \|.*\| merged \|/)
    assert.match(stored[0]!, /bad-1: .*no-such-flow/)
    assert.match(notes[0]!, /merged 1, held 0, failed 1/)
    assert.match(notes[0]!, /no-such-flow/)
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-2: pass bounds parallel Works by workers.list room and --max-parallel', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  try {
    async function runWith(freeAccounts: number, extraArgs: string[]) {
      const done = new Set<string>()
      let running = 0
      let peak = 0
      let seq = 0
      const workItem = new Map<string, string>()
      let lastItem = ''
      const reports: string[] = []
      const host = fakeHost(
        {
          status: () => ['i-1', 'i-2', 'i-3', 'i-4'].map((id) => (done.has(id) ? `[x] ${id} Item - done` : `[ ] ${id} Item - todo: nobody`)),
          'workers.list': () => ({
            registered: ['a', 'b', 'c'],
            accounts: [],
            room: { accounts: freeAccounts, free: Math.max(0, freeAccounts - running), unknown: [], ready: [] },
          }),
          'work.list': () => [],
          'item.claim': () => ({ who: 'tan', at: 'T' }),
          'task.new': (p) => {
            lastItem = p.item!
            return { task: `sha256:t${++seq}` }
          },
          'work.submit': () => {
            const id = `work:${seq}`
            workItem.set(id, lastItem)
            return { id }
          },
          'artifact.put': (p) => {
            reports.push(Buffer.from(p.data, 'base64').toString('utf8'))
            return { id: 'sha256:report-par' }
          },
        },
        {
          run: async (id) => {
            running += 1
            peak = Math.max(peak, running)
            await new Promise((r) => setTimeout(r, 25))
            running -= 1
            const item = workItem.get(id)!
            done.add(item)
            return workRecord(id, repo, item, 'succeeded', { merged: true, account: 'claude/a' })
          },
        },
      )
      const res = await system(['items', 'carry', '--repo', repo, ...extraArgs], host, home)
      assert.equal(res.code, 0, res.err)
      assert.equal(res.out.trim(), 'sha256:report-par')
      assert.equal(reports.length, 1)
      for (const id of ['i-1', 'i-2', 'i-3', 'i-4']) assert.match(reports[0]!, new RegExp(`\\| ${id} \\|`))
      return peak
    }

    assert.equal(await runWith(2, []), 2, 'bounded by room.free = 2')
    assert.equal(await runWith(3, ['--max-parallel', '2']), 2, 'bounded by --max-parallel 2 when room.free = 3')
    assert.equal(await runWith(2, ['--max-parallel', '4']), 2, 'bounded by room.free = 2 when --max-parallel 4')
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('pass-5: a pass starts at most as many Works as there are capable free Accounts', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  try {
    const done = new Set<string>()
    let running = 0
    let peak = 0
    let seq = 0
    const workItem = new Map<string, string>()
    let lastItem = ''
    const develop = ['repo.write', 'develop.implement', 'tier.standard']
    const accounts = Array.from({ length: 10 }, (_, n) => ({
      ref: `x/${n}`,
      runtime: 'claude',
      available: true,
      reason: 'ready',
      capabilities: n < 2 ? develop : ['research.web'],
    }))
    const host = fakeHost(
      {
        status: () => ['i-1', 'i-2', 'i-3', 'i-4'].map((id) => (done.has(id) ? `[x] ${id} Item - done` : `[ ] ${id} Item - todo: nobody`)),
        'workers.list': () => ({ registered: accounts.map((a) => a.ref), accounts, room: { accounts: 10, free: 10 - running, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': (p) => {
          lastItem = p.item!
          return { task: `sha256:t${++seq}` }
        },
        'work.submit': () => {
          const id = `work:${seq}`
          workItem.set(id, lastItem)
          return { id }
        },
        'artifact.put': () => ({ id: 'sha256:report-cap' }),
      },
      {
        run: async (id) => {
          running += 1
          peak = Math.max(peak, running)
          await new Promise((r) => setTimeout(r, 25))
          running -= 1
          const item = workItem.get(id)!
          done.add(item)
          return workRecord(id, repo, item, 'succeeded', { merged: true, account: 'claude/a' })
        },
      },
    )
    const res = await system(['items', 'carry', '--repo', repo], host, home)
    assert.equal(res.code, 0, res.err)
    assert.equal(peak, 2)
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('pass-8: Ready Items whose lines name the same tracked path run one after the other, others run together', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  try {
    git(repo, 'init', '-q')
    mkdirSync(join(repo, 'packages/host-protocol/src'), { recursive: true })
    mkdirSync(join(repo, 'packages/app/src'), { recursive: true })
    writeFileSync(join(repo, 'packages/host-protocol/src/operations.ts'), '')
    writeFileSync(join(repo, 'packages/app/src/items.ts'), '')
    git(repo, 'add', '.')
    async function peakFor(lines: Record<string, string>) {
      const done = new Set<string>()
      let running = 0
      let peak = 0
      let seq = 0
      const workItem = new Map<string, string>()
      let lastItem = ''
      const host = fakeHost(
        {
          status: () => Object.entries(lines).map(([id, text]) => (done.has(id) ? `[x] ${id} Item - done` : `[ ] ${id} ${text} - todo: nobody`)),
          'workers.list': () => ({
            registered: ['a', 'b', 'c', 'd'],
            accounts: [],
            room: { accounts: 4, free: Math.max(0, 4 - running), unknown: [], ready: [] },
          }),
          'work.list': () => [],
          'item.claim': () => ({ who: 'tan', at: 'T' }),
          'task.new': (p) => {
            lastItem = p.item!
            return { task: `sha256:t${++seq}` }
          },
          'work.submit': () => {
            const id = `work:${seq}`
            workItem.set(id, lastItem)
            return { id }
          },
          'artifact.put': () => ({ id: 'sha256:report-p8' }),
        },
        {
          run: async (id) => {
            running += 1
            peak = Math.max(peak, running)
            await new Promise((r) => setTimeout(r, 25))
            running -= 1
            const item = workItem.get(id)!
            done.add(item)
            return workRecord(id, repo, item, 'succeeded', { merged: true, account: 'claude/a' })
          },
        },
      )
      const res = await system(['items', 'carry', '--repo', repo], host, home)
      assert.equal(res.code, 0, res.err)
      assert.equal(done.size, Object.keys(lines).length, 'every Item is taken in the same Pass')
      return peak
    }
    assert.equal(await peakFor({ 'i-1': 'Change packages/host-protocol/src/operations.ts;', 'i-2': 'Also (packages/host-protocol/src/operations.ts)' }), 1)
    assert.equal(await peakFor({ 'i-1': 'Change packages/host-protocol/src/operations.ts', 'i-2': 'Change packages/app/src/items.ts' }), 2)
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-2: pass lock rejects a second concurrent pass for the same repositories and releases when the first ends', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repoA = makeRepo()
  const repoB = makeRepo()
  try {
    let releaseWork!: () => void
    let workStarted!: () => void
    const started = new Promise<void>((r) => {
      workStarted = r
    })
    const gate = new Promise<void>((r) => {
      releaseWork = r
    })
    let done = false

    const host1 = fakeHost(
      {
        status: ({ repository }) => (repository === repoA ? [done ? '[x] a-1 One - done' : '[ ] a-1 One - todo: nobody'] : []),
        'workers.list': () => ({ registered: ['a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t1' }),
        'work.submit': () => ({ id: 'work:1' }),
        'artifact.put': () => ({ id: 'sha256:report-lock' }),
      },
      {
        run: async (id) => {
          workStarted()
          await gate
          done = true
          return workRecord(id, repoA, 'a-1', 'succeeded', { merged: true })
        },
      },
    )

    const pass1 = system(['items', 'carry', '--repo', repoA, '--repo', repoB], host1, home)
    await started

    // Second pass for the same repositories (even in reversed order) exits 0 at once without calling the Host or notifying
    const neverCall = () => {
      throw new Error('must not call Host while locked')
    }
    const listener = await startNotifyListener()
    try {
      const pass2 = await withNotifyEnv({ url: listener.url }, () =>
        system(['items', 'carry', '--repo', repoB, '--repo', repoA], fakeHost({ status: neverCall }), home),
      )
      assert.equal(pass2.code, 0)
      assert.match(pass2.err, /already running/i)
      assert.equal(listener.received.length, 0)
    } finally {
      await listener.close()
    }

    // Once pass1 ends, the lock is gone and a new pass can enter
    releaseWork()
    assert.equal((await pass1).code, 0)

    const pass3 = await system(
      ['items', 'carry', '--repo', repoA],
      fakeHost({
        status: () => ['[x] a-1 One - done'],
        'work.list': () => [],
      }),
      home,
    )
    assert.equal(pass3.code, 0, pass3.err)
  } finally {
    rmSync(repoA, { recursive: true, force: true })
    rmSync(repoB, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-2: pass lock is gone when a process holding it is SIGKILLed', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const itemsUrl = new URL('../../schedule/src/lock.ts', import.meta.url).href
  const child = spawn(
    process.execPath,
    [
      '-e',
      `import(${JSON.stringify(itemsUrl)}).then(async ({ acquirePassLock }) => { const l = await acquirePassLock(${JSON.stringify(home)}, [${JSON.stringify(repo)}]); if ('busy' in l) process.exit(2); process.stdout.write('locked\\n'); setInterval(() => {}, 60000); })`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  try {
    await new Promise<void>((resolve, reject) => {
      let out = ''
      child.stdout.on('data', (chunk) => {
        out += chunk.toString()
        if (out.includes('locked')) resolve()
      })
      child.once('exit', (code) => reject(new Error(`child exited early: ${code}`)))
    })
    const blocked = await system(
      ['items', 'carry', '--repo', repo],
      fakeHost({
        status: () => {
          throw new Error('must not call Host')
        },
      }),
      home,
    )
    assert.equal(blocked.code, 0)
    assert.match(blocked.err, /already running/i)

    child.kill('SIGKILL')
    await new Promise<void>((resolve) => child.once('exit', () => resolve()))

    const afterKill = await system(['items', 'carry', '--repo', repo], fakeHost({ status: () => [], 'work.list': () => [] }), home)
    assert.equal(afterKill.code, 0, afterKill.err)
  } finally {
    child.kill('SIGKILL')
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-2: re-entry after a killed pass reads Claims and Works from status and submits nothing twice', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const prevOp = process.env.SYSTEM_OPERATOR_ID
  process.env.SYSTEM_OPERATOR_ID = 'tan'
  try {
    const merged = new Set<string>()
    const submittedItems: string[] = []
    const waitedWorks: string[] = []
    const ranWorks: string[] = []
    let seq = 0
    const workItem = new Map<string, string>()

    const host = fakeHost(
      {
        status: () => [
          // Claimed by killed pass before work.submit -> should submit once
          merged.has('a-1') ? '[x] a-1 Claimed - done' : '[ ] a-1 Claimed - doing: claimed by scheduled/pass since T; idle since T',
          // Already running Work from killed pass -> should wait, NOT submit again
          merged.has('a-2') ? '[x] a-2 Running - done' : '[ ] a-2 Running - doing: work:prev step implement on claude/a since T',
          // Blocked by a-2 -> becomes Ready once work:prev merges!
          merged.has('a-3')
            ? '[x] a-3 After running - done'
            : merged.has('a-2')
              ? '[ ] a-3 After running - todo: nobody'
              : '[ ] a-3 After running - todo (blocked by a-2)',
          // Held Work from killed pass -> skip, do not submit or wait
          '[ ] a-4 Held - doing: work:held step publish on claude/a since T; held: gate approval',
          // Admitted, not running Work from killed pass -> run it, do NOT submit again
          merged.has('a-5') ? '[x] a-5 Admitted - done' : '[ ] a-5 Admitted - doing: work:adm admitted, not running since T',
        ],
        'workers.list': () => ({ registered: ['a', 'b', 'c'], accounts: [], room: { accounts: 3, free: 3, unknown: [], ready: [] } }),
        'work.list': () => [
          { id: 'work:prev', status: merged.has('a-2') ? 'succeeded' : 'running', specId: 'sha256:s', item: 'a-2' },
          { id: 'work:held', status: 'held', specId: 'sha256:s', item: 'a-4' },
          { id: 'work:adm', status: merged.has('a-5') ? 'succeeded' : 'running', specId: 'sha256:s', item: 'a-5' },
        ],
        'work.show': ({ workId }) => {
          if (workId === 'work:prev')
            return workRecord('work:prev', repo, 'a-2', merged.has('a-2') ? 'succeeded' : 'running', { merged: merged.has('a-2'), account: 'claude/a' })
          if (workId === 'work:held') return workRecord('work:held', repo, 'a-4', 'held', { account: 'claude/a', reason: 'gate approval' })
          if (workId === 'work:adm') {
            const rec = workRecord('work:adm', repo, 'a-5', merged.has('a-5') ? 'succeeded' : 'running', { merged: merged.has('a-5') })
            if (!merged.has('a-5')) rec.events = [rec.events[0]]
            return rec
          }
          throw new Error(`unexpected work.show ${workId}`)
        },
        'item.claim': ({ item }) => {
          assert.notEqual(item, 'a-2', 'must not re-claim item with running Work')
          assert.notEqual(item, 'a-4', 'must not claim held item')
          assert.notEqual(item, 'a-5', 'must not re-claim item with admitted Work')
          return { who: 'scheduled/pass', at: 'T' }
        },
        'task.new': ({ item }) => {
          submittedItems.push(item!)
          return { task: `sha256:t${++seq}` }
        },
        'work.submit': () => {
          const id = `work:new-${seq}`
          workItem.set(id, submittedItems.at(-1)!)
          return { id }
        },
        'artifact.put': () => ({ id: 'sha256:report-reentry' }),
      },
      {
        wait: async (id) => {
          waitedWorks.push(id)
          if (id === 'work:prev') {
            merged.add('a-2')
            return workRecord(id, repo, 'a-2', 'succeeded', { merged: true, account: 'claude/a' })
          }
          // A Work the Pass submitted just now: the Host started it in the submit call (submitrun-2), so the Pass waits.
          const item = workItem.get(id)
          if (!item) throw new Error(`unexpected wait ${id}`)
          merged.add(item)
          return workRecord(id, repo, item, 'succeeded', { merged: true, account: 'claude/a' })
        },
        run: async (id) => {
          ranWorks.push(id)
          if (id === 'work:adm') {
            merged.add('a-5')
            return workRecord(id, repo, 'a-5', 'succeeded', { merged: true, account: 'claude/a' })
          }
          const item = workItem.get(id)!
          merged.add(item)
          return workRecord(id, repo, item, 'succeeded', { merged: true, account: 'claude/a' })
        },
      },
    )

    const res = await system(['items', 'carry', '--repo', repo], host, home)
    assert.equal(res.code, 0, res.err)
    assert.deepEqual(waitedWorks.sort(), ['work:new-1', 'work:new-2', 'work:prev'].sort())
    assert.deepEqual(ranWorks, ['work:adm'], 'a leftover admitted Work is started with run; submitted Works are only waited for')
    assert.deepEqual(submittedItems.sort(), ['a-1', 'a-3'])
  } finally {
    if (prevOp === undefined) delete process.env.SYSTEM_OPERATOR_ID
    else process.env.SYSTEM_OPERATOR_ID = prevOp
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test("pass-6: a Pass adopts only its own Claims: scheduled/daily is adopted, the operator's is skipped, saying so", async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const prevOp = process.env.SYSTEM_OPERATOR_ID
  process.env.SYSTEM_OPERATOR_ID = 'tan'
  try {
    const claims: Array<Record<string, unknown>> = []
    const submitted: string[] = []
    const merged = new Set<string>()
    const host = fakeHost(
      {
        status: () => [
          merged.has('a-1') ? '[x] a-1 Mine - done' : '[ ] a-1 Mine - doing: claimed by scheduled/daily since T; idle since T',
          '[ ] a-2 Theirs - doing: claimed by tan since T; idle since T',
          merged.has('a-3') ? '[x] a-3 Free - done' : '[ ] a-3 Free - todo: nobody',
        ],
        'workers.list': () => ({ registered: ['a'], accounts: [], room: { accounts: 3, free: 3, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': (p) => {
          claims.push(p as any)
          return { who: (p as any).who, at: 'T' }
        },
        'task.new': ({ item }) => {
          submitted.push(item!)
          return { task: 'sha256:t' }
        },
        'work.submit': () => ({ id: `work:${submitted.length}` }),
        'artifact.put': () => ({ id: 'sha256:report' }),
      },
      {
        run: async (id) => {
          const item = submitted[Number(id.slice(5)) - 1]!
          merged.add(item)
          return workRecord(id, repo, item, 'succeeded', { merged: true, account: 'claude/a' })
        },
      },
    )
    const file = join(home, 'daily.yaml')
    writeFileSync(file, `kind: items\nrepositories:\n  - ${repo}\nat: daily\n`)
    const res = await system(['items', 'carry', '--schedule', file], host, home)
    assert.deepEqual(submitted.sort(), ['a-1', 'a-3'], res.err)
    assert.ok(
      claims.every((c) => c.who === 'scheduled/daily'),
      JSON.stringify(claims),
    )
    assert.match(res.err, /skipping a-2: Item a-2 is claimed by tan; a Pass takes only its own Claims \(scheduled\/daily\)/)
  } finally {
    if (prevOp === undefined) delete process.env.SYSTEM_OPERATOR_ID
    else process.env.SYSTEM_OPERATOR_ID = prevOp
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

async function startNotifyListener(statusCode = 200) {
  const received: { method: string; body: string }[] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
    })
    req.on('end', () => {
      received.push({ method: req.method ?? '', body: Buffer.concat(chunks).toString('utf8') })
      res.writeHead(statusCode, { 'content-type': 'text/plain' })
      res.end(statusCode >= 400 ? 'error' : 'ok')
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('expected TCP address')
  const url = `http://127.0.0.1:${addr.port}/notify`
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  return { url, received, close }
}

async function withNotifyEnv<T>(env: { url?: string; command?: string }, fn: () => Promise<T>): Promise<T> {
  const prevUrl = process.env.SYSTEM_SCHEDULE_NOTIFY_URL
  const prevCmd = process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND
  if (env.url === undefined) delete process.env.SYSTEM_SCHEDULE_NOTIFY_URL
  else process.env.SYSTEM_SCHEDULE_NOTIFY_URL = env.url
  if (env.command === undefined) delete process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND
  else process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND = env.command
  try {
    return await fn()
  } finally {
    if (prevUrl === undefined) delete process.env.SYSTEM_SCHEDULE_NOTIFY_URL
    else process.env.SYSTEM_SCHEDULE_NOTIFY_URL = prevUrl
    if (prevCmd === undefined) delete process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND
    else process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND = prevCmd
  }
}

test('sch-3: pass stores Markdown report Artifact (Works, outcome, Account, tokens, cache-read share, cost, skipped with reason), prints its ID, and POSTs one line to SYSTEM_SCHEDULE_NOTIFY_URL', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const listener = await startNotifyListener()
  try {
    const done = new Set<string>()
    let seq = 0
    const workItem = new Map<string, string>()
    let lastItem = ''
    const stored: { mediaType?: string; body: string }[] = []

    const host = fakeHost(
      {
        status: () => [
          done.has('a-1') ? '[x] a-1 Merged item - done' : '[ ] a-1 Merged item - todo: nobody',
          done.has('a-2') ? '[ ] a-2 Held item - doing: work:2 step publish on codex/b since T; held: gate approval' : '[ ] a-2 Held item - todo: nobody',
          '[ ] a-3 Two fails - todo: nobody',
        ],
        'workers.list': () => ({ registered: ['claude/a', 'codex/b'], accounts: [], room: { accounts: 2, free: 2, unknown: [], ready: [] } }),
        'work.list': () => [
          { id: 'work:old1', status: 'failed', specId: 'sha256:s', item: 'a-3' },
          { id: 'work:old2', status: 'failed', specId: 'sha256:s', item: 'a-3' },
        ],
        'work.show': ({ workId }) => workRecord(workId, repo, 'a-3', 'failed'),
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': (p) => {
          lastItem = p.item!
          return { task: `sha256:t${++seq}` }
        },
        'work.submit': () => {
          const id = `work:${seq}`
          workItem.set(id, lastItem)
          return { id }
        },
        'artifact.put': (p) => {
          stored.push({ mediaType: p.mediaType, body: Buffer.from(p.data, 'base64').toString('utf8') })
          return { id: 'sha256:report-sch3-ok' }
        },
      },
      {
        run: async (id) => {
          const item = workItem.get(id)!
          done.add(item)
          if (item === 'a-1') {
            return workRecord(id, repo, item, 'succeeded', {
              merged: true,
              account: 'claude/a',
              inputTokens: 100,
              cacheReadTokens: 80,
              outputTokens: 25,
              costUsd: 0.42,
            })
          }
          return workRecord(id, repo, item, 'held', {
            account: 'codex/b',
            inputTokens: 50,
            outputTokens: 10,
            reason: 'gate approval',
          })
        },
      },
    )

    const res = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--repo', repo], host, home))
    assert.equal(res.code, 0, res.err)
    assert.equal(res.out.trim(), 'sha256:report-sch3-ok')

    assert.equal(stored.length, 1)
    assert.equal(stored[0]!.mediaType, 'text/markdown')
    const md = stored[0]!.body
    assert.match(md, /## Items/)
    assert.match(md, /\| a-1 \|.*\| work:1 \| merged \| claude\/a \| 125 \| 80% \| \$0\.42 \|/)
    assert.match(md, /\| a-2 \|.*\| work:2 \| held \| codex\/b \| 60 \| unknown \| unknown \|/)
    assert.match(md, /## Items skipped/)
    assert.match(md, /a-3.*already has 2 failed Works/)

    assert.equal(listener.received.length, 1)
    assert.equal(listener.received[0]!.method, 'POST')
    const line = listener.received[0]!.body
    assert.ok(!line.includes('\n'), 'notifier payload is one line')
    assert.match(line, /^\d{4}-\d{2}-\d{2} /)
    assert.ok(line.includes(basename(repo)), `line names repo: ${line}`)
    assert.match(line, /merged 1, held 1, failed 0, skipped 1/)
    assert.ok(line.includes('sha256:report-sch3-ok'), `line names report ID: ${line}`)
  } finally {
    await listener.close()
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-3: pass exits 1 and notifies with counts and report ID when an Item it took ended failed', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const listener = await startNotifyListener()
  try {
    let seq = 0
    const host = fakeHost(
      {
        status: () => ['[ ] f-1 Broken item - todo: nobody'],
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: `sha256:t${++seq}` }),
        'work.submit': () => ({ id: `work:${seq}` }),
        'artifact.put': () => ({ id: 'sha256:report-fail' }),
      },
      {
        run: async (id) => workRecord(id, repo, 'f-1', 'failed', { account: 'claude/a', verdictId: `sha256:v-${id}`, reason: 'checks failed' }),
      },
    )

    const res = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--repo', repo], host, home))
    assert.equal(res.code, 1)
    assert.equal(res.out.trim(), 'sha256:report-fail')
    assert.equal(listener.received.length, 1)
    const line = listener.received[0]!.body
    assert.ok(!line.includes('\n'))
    assert.match(line, /merged 0, held 0, failed 1, skipped 0/)
    assert.ok(line.includes('sha256:report-fail'))
  } finally {
    await listener.close()
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-3: pass exits 1 and notifies with cause when the Host does not answer', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const listener = await startNotifyListener()
  try {
    const neverPut = () => {
      throw new Error('must not call artifact.put when Host is down')
    }

    const notRunningHost = fakeHost({
      status: () => {
        throw new NotRunning('socket missing')
      },
      'artifact.put': neverPut,
    })
    const res1 = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--repo', repo], notRunningHost, home))
    assert.equal(res1.code, 1)
    assert.equal(res1.out, '')
    assert.match(res1.err, /not running/i)
    assert.equal(listener.received.length, 1)
    assert.ok(!listener.received[0]!.body.includes('\n'))
    assert.match(listener.received[0]!.body, /cause:.*not running/i)

    const notAnsweringHost = fakeHost({
      status: () => {
        throw new NotAnswering('status timed out after 10000 ms')
      },
      'artifact.put': neverPut,
    })
    const res2 = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--repo', repo], notAnsweringHost, home))
    assert.equal(res2.code, 1)
    assert.equal(res2.out, '')
    assert.match(res2.err, /not answering/i)
    assert.equal(listener.received.length, 2)
    assert.match(listener.received[1]!.body, /cause:.*not answering/i)
  } finally {
    await listener.close()
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-3: pass exits 1 and notifies with cause when a repository status cannot be read', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const listener = await startNotifyListener()
  try {
    const hostThrow = fakeHost({
      status: () => {
        throw new Error('not a git repository')
      },
      'artifact.put': () => ({ id: 'sha256:report-err1' }),
    })
    const res1 = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--repo', repo], hostThrow, home))
    assert.equal(res1.code, 1)
    assert.equal(res1.out.trim(), 'sha256:report-err1')
    assert.match(res1.err, /not a git repository/)
    assert.equal(listener.received.length, 1)
    assert.match(listener.received[0]!.body, /cause:.*not a git repository/)

    const hostMissing = fakeHost({
      'status.items': () => ({ items: [], notes: [`no .system/items/ on dev (abc123456789) in ${repo}`], missing: true as const }),
      'artifact.put': () => ({ id: 'sha256:report-err2' }),
    })
    const res2 = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--repo', repo], hostMissing, home))
    assert.equal(res2.code, 1)
    assert.equal(res2.out.trim(), 'sha256:report-err2')
    assert.match(res2.err, /no \.system\/items\//)
    assert.equal(listener.received.length, 2)
    assert.match(listener.received[1]!.body, /cause:.*no \.system\/items\//)
  } finally {
    await listener.close()
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-3: pass that finds nothing Ready exits 0, stores no report, and never notifies', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const listener = await startNotifyListener()
  try {
    const host = fakeHost({
      status: () => ['[x] a-1 Already done - done', '[ ] a-2 Blocked - todo (blocked by a-3)'],
      'work.list': () => [],
      'artifact.put': () => {
        throw new Error('must not store report when nothing Ready')
      },
    })
    const res = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--repo', repo], host, home))
    assert.equal(res.code, 0, res.err)
    assert.equal(res.out, '')
    assert.equal(listener.received.length, 0)
  } finally {
    await listener.close()
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-3: SYSTEM_SCHEDULE_NOTIFY_COMMAND receives the one-line verdict as $1', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const outFile = join(home, 'notified.txt')
  try {
    let done = false
    const host = fakeHost(
      {
        status: () => [done ? '[x] c-1 One - done' : '[ ] c-1 One - todo: nobody'],
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t1' }),
        'work.submit': () => ({ id: 'work:1' }),
        'artifact.put': () => ({ id: 'sha256:report-cmd' }),
      },
      {
        run: async (id) => {
          done = true
          return workRecord(id, repo, 'c-1', 'succeeded', { merged: true, account: 'claude/a' })
        },
      },
    )
    const cmd = `printf '%s' "$1" > ${JSON.stringify(outFile)}`
    const res = await withNotifyEnv({ command: cmd }, () => system(['items', 'carry', '--repo', repo], host, home))
    assert.equal(res.code, 0, res.err)
    const line = readFileSync(outFile, 'utf8')
    assert.ok(!line.includes('\n'))
    assert.match(line, /^\d{4}-\d{2}-\d{2} /)
    assert.ok(line.includes(basename(repo)))
    assert.match(line, /merged 1, held 0, failed 0, skipped 0/)
    assert.ok(line.includes('sha256:report-cmd'))
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-3: a failing notifier is said on stderr and does not change the exit code', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  const repo = makeRepo()
  const listener = await startNotifyListener(500)
  try {
    let done = false
    const okHost = fakeHost(
      {
        status: () => [done ? '[x] n-1 One - done' : '[ ] n-1 One - todo: nobody'],
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t1' }),
        'work.submit': () => ({ id: 'work:1' }),
        'artifact.put': () => ({ id: 'sha256:report-n1' }),
      },
      {
        run: async (id) => {
          done = true
          return workRecord(id, repo, 'n-1', 'succeeded', { merged: true, account: 'claude/a' })
        },
      },
    )
    const okRes = await withNotifyEnv({ url: listener.url, command: 'echo boom >&2; exit 7' }, () => system(['items', 'carry', '--repo', repo], okHost, home))
    assert.equal(okRes.code, 0, 'failing notifier must not turn exit 0 into non-zero')
    assert.match(okRes.err, /notifier URL failed/i)
    assert.match(okRes.err, /notifier command failed/i)
    assert.equal(listener.received.length, 1)

    let seq = 0
    const failHost = fakeHost(
      {
        status: () => ['[ ] n-2 Fail - todo: nobody'],
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: `sha256:t${++seq}` }),
        'work.submit': () => ({ id: `work:${seq}` }),
        'artifact.put': () => ({ id: 'sha256:report-n2' }),
      },
      {
        run: async (id) => workRecord(id, repo, 'n-2', 'failed', { account: 'claude/a' }),
      },
    )
    const failRes = await withNotifyEnv({ url: listener.url, command: 'exit 3' }, () => system(['items', 'carry', '--repo', repo], failHost, home))
    assert.equal(failRes.code, 1, 'failing notifier must keep exit 1')
    assert.match(failRes.err, /notifier URL failed/i)
    assert.match(failRes.err, /notifier command failed/i)
  } finally {
    await listener.close()
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('sch-4: --schedule reads the Schedule file: its repositories in order and maxParallel; it refuses other selectors and kind: work', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'system-items-sched-'))
  const home = mkdtempSync(join(tmpdir(), 'system-items-home-'))
  try {
    const a = join(dir, 'a')
    const b = join(dir, 'b')
    mkdirSync(a)
    mkdirSync(b)
    const file = join(dir, 'daily.yaml')
    writeFileSync(file, `kind: items\nrepositories: [${a}, ${b}]\nat: [daily]\nmaxParallel: 1\n`)
    const asked: unknown[] = []
    const host = fakeHost({
      status: (p) => {
        asked.push(p)
        return []
      },
      'work.list': () => [],
      'workers.list': () => [],
    })
    const res = await system(['items', 'carry', '--schedule', file], host, home)
    assert.equal(res.code, 0, res.err)
    assert.deepEqual(asked, [{ repository: a }, { repository: b }])
    for (const extra of [['--repo', a], ['--max-parallel', '2'], ['a-1']]) {
      await assert.rejects(system(['items', 'carry', '--schedule', file, ...extra], host, home), /--schedule is a pass of its own/)
    }
    writeFileSync(file, 'kind: work\nat: daily\n')
    const refused = await system(['items', 'carry', '--schedule', file], host, home)
    assert.equal(refused.code, 1)
    assert.match(refused.err, /kind: work is not built yet/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('pass-1: Schedule file with a bad `at` sends one notifier line with cause and exits 1', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'system-pass1-bad-at-'))
  const home = mkdtempSync(join(tmpdir(), 'system-pass1-home-'))
  const listener = await startNotifyListener()
  try {
    const file = join(dir, 'daily.yaml')
    writeFileSync(file, `kind: items\nrepositories: [${dir}]\nat: "not-a-valid-calendar-expression"\n`)
    const res = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--schedule', file], fakeHost({}), home))
    assert.equal(res.code, 1)
    assert.match(res.err, /at:/)
    assert.equal(listener.received.length, 1)
    assert.equal(listener.received[0]!.method, 'POST')
    const line = listener.received[0]!.body
    assert.ok(!line.includes('\n'), 'notifier payload is one line')
    assert.match(line, /daily/)
    assert.match(line, /at:/)
  } finally {
    await listener.close()
    rmSync(dir, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('pass-1: --schedule waits for the Host before giving up, then sends one notifier line with cause and exits 1', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'system-pass1-wait-'))
  const home = mkdtempSync(join(tmpdir(), 'system-pass1-home-'))
  const listener = await startNotifyListener()
  const prevWait = process.env.SYSTEM_SCHEDULE_HOST_WAIT_MS
  const prevInterval = process.env.SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS
  process.env.SYSTEM_SCHEDULE_HOST_WAIT_MS = '80'
  process.env.SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS = '20'
  try {
    const file = join(dir, 'daily.yaml')
    writeFileSync(file, `kind: items\nrepositories: [${dir}]\nat: daily\n`)
    let attempts = 0
    const deadHost = fakeHost({
      status: () => {
        attempts += 1
        throw new NotRunning('socket missing')
      },
    })
    const res = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--schedule', file], deadHost, home))
    assert.equal(res.code, 1)
    assert.ok(attempts >= 2, `expected --schedule to wait and retry the Host, got ${attempts} attempt(s)`)
    assert.match(res.err, /not running/i)
    assert.equal(listener.received.length, 1)
    const line = listener.received[0]!.body
    assert.ok(!line.includes('\n'))
    assert.match(line, /cause:.*not running/i)

    // When the Host answers before the wait expires, the pass proceeds normally and exits 0.
    let recoveringAttempts = 0
    const recoveringHost = fakeHost({
      status: () => {
        recoveringAttempts += 1
        if (recoveringAttempts < 3) throw new NotRunning('starting')
        return []
      },
      'work.list': () => [],
    })
    const ok = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--schedule', file], recoveringHost, home))
    assert.equal(ok.code, 0, ok.err)
    assert.equal(recoveringAttempts, 3)
    assert.equal(listener.received.length, 1, 'no notification when nothing Ready')
  } finally {
    if (prevWait === undefined) delete process.env.SYSTEM_SCHEDULE_HOST_WAIT_MS
    else process.env.SYSTEM_SCHEDULE_HOST_WAIT_MS = prevWait
    if (prevInterval === undefined) delete process.env.SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS
    else process.env.SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS = prevInterval
    await listener.close()
    rmSync(dir, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('pass-1: uncaught error on --schedule sends one notifier line with cause and exits 1', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'system-pass1-err-'))
  const home = mkdtempSync(join(tmpdir(), 'system-pass1-home-'))
  const listener = await startNotifyListener()
  try {
    const file = join(dir, 'daily.yaml')
    writeFileSync(file, `kind: items\nrepositories: [${dir}]\nat: daily\n`)
    // A Host whose `status` throws an unexpected non-Host error inside a failing io.err, or a missing Schedule file
    const missing = join(dir, 'missing.yaml')
    const res = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--schedule', missing], fakeHost({}), home))
    assert.equal(res.code, 1)
    assert.match(res.err, /missing\.yaml/)
    assert.equal(listener.received.length, 1)
    assert.match(listener.received[0]!.body, /missing\.yaml/)
  } finally {
    await listener.close()
    rmSync(dir, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('pass-1: --schedule pass that finds an earlier pass still running exits 0 and sends nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'system-pass1-lock-'))
  gitIn(dir, ['init', '-q'])
  const home = mkdtempSync(join(tmpdir(), 'system-pass1-home-'))
  const listener = await startNotifyListener()
  try {
    const file = join(dir, 'daily.yaml')
    writeFileSync(file, `kind: items\nrepositories: [${dir}]\nat: daily\n`)
    let releaseWork!: () => void
    let workStarted!: () => void
    const started = new Promise<void>((r) => {
      workStarted = r
    })
    const gate = new Promise<void>((r) => {
      releaseWork = r
    })
    let done = false
    const host1 = fakeHost(
      {
        status: () => [done ? '[x] a-1 One - done' : '[ ] a-1 One - todo: nobody'],
        'workers.list': () => ({ registered: ['a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t1' }),
        'work.submit': () => ({ id: 'work:1' }),
        'artifact.put': () => ({ id: 'sha256:report-lock' }),
      },
      {
        run: async (id) => {
          workStarted()
          await gate
          done = true
          return workRecord(id, dir, 'a-1', 'succeeded', { merged: true })
        },
      },
    )
    const pass1 = system(['items', 'carry', '--schedule', file], host1, home)
    await started

    const pass2 = await withNotifyEnv({ url: listener.url }, () => system(['items', 'carry', '--schedule', file], fakeHost({}), home))
    assert.equal(pass2.code, 0)
    assert.match(pass2.err, /already running/i)
    assert.equal(listener.received.length, 0)

    releaseWork()
    assert.equal((await pass1).code, 0)
  } finally {
    await listener.close()
    rmSync(dir, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

/** A failed Work admitted at `at`, its one attempt failing with `reason`. */
const failedWorkAt = (id: string, repo: string, at: string, reason: string) =>
  failedWork(id, { at, item: { id: 'p-3', repository: repo }, reason, failure: fieldsFor(reason).failure as FailureFields, account: 'claude/a' })

async function carryWith(reasons: [string, string][]) {
  const repo = makeRepo()
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  try {
    let submitted = 0
    let report = ''
    const host = fakeHost(
      {
        status: () => ['[ ] p-3 Item - todo: nobody'],
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => reasons.map((_, i) => ({ id: `work:f${i}`, status: 'failed', specId: 'sha256:s', item: 'p-3' })),
        'work.show': ({ workId }) => {
          const i = Number(workId.slice(6))
          return failedWorkAt(workId, repo, reasons[i]![0], reasons[i]![1])
        },
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t' }),
        'work.submit': () => {
          submitted += 1
          return { id: 'work:new' }
        },
        'artifact.put': (p) => {
          report = Buffer.from(p.data, 'base64').toString('utf8')
          return { id: 'sha256:rep' }
        },
      },
      { run: async (id) => workRecord(id, repo, 'p-3', 'succeeded', { merged: true, account: 'claude/a' }) },
    )
    const res = await system(['items', 'carry', '--repo', repo], host, home)
    return { res, submitted, report }
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
}

test('pass-3: two failed Works older than 7 days are carried, not skipped', async () => {
  const { res, submitted } = await carryWith([
    [OLD, 'checks failed'],
    [OLD, 'checks failed'],
  ])
  assert.equal(res.code, 0, res.err)
  assert.equal(submitted, 1)
})

test('pass-3: two Outside failures are carried, not skipped', async () => {
  const { res, submitted } = await carryWith([
    [RECENT, 'host restart'],
    [RECENT, 'timed out after 600s'],
  ])
  assert.equal(res.code, 0, res.err)
  assert.equal(submitted, 1)
})

test('pass-3: two recent failures of the change are skipped and the report names their Works', async () => {
  const { res, submitted, report } = await carryWith([
    [RECENT, 'checks failed'],
    [RECENT, 'checks failed'],
  ])
  assert.equal(submitted, 0)
  assert.match(report, /p-3.*already has 2 failed Works.*work:f0, work:f1/)
  assert.equal(res.code, 0, 'a Pass that only skipped is not a failure')
})

test('pass-3: a Pass does not spend its retry when the first Work failed for an Outside cause', async () => {
  const repo = makeRepo()
  const home = mkdtempSync(join(tmpdir(), 'system-pass-home-'))
  try {
    let submitted = 0
    const host = fakeHost(
      {
        status: () => ['[ ] p-3 Item - todo: nobody'],
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: 'sha256:t' }),
        'work.submit': () => {
          submitted += 1
          return { id: `work:${submitted}` }
        },
        'artifact.put': () => ({ id: 'sha256:rep' }),
      },
      { run: async (id) => failedWorkAt(id, repo, RECENT, 'host restart') },
    )
    await system(['items', 'carry', '--repo', repo], host, home)
    assert.equal(submitted, 1)
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

const gitRoots: string[] = []
after(() => {
  for (const root of gitRoots) rmSync(root, { recursive: true, force: true })
})

function gitRepoWith(files: Record<string, string>) {
  const repo = makeGitRepo({ files })
  gitRoots.push(repo.root)
  return repo.dir
}

async function taskInstructions(repo: string, line: string): Promise<string> {
  let instructions = ''
  const host = fakeHost(
    {
      status: () => [line],
      'work.list': () => [],
      'item.claim': () => ({ who: 'tan', at: 'T' }),
      'task.new': (p) => {
        instructions = p.instructions
        return { task: 'sha256:t' }
      },
      'work.submit': () => ({ id: 'work:1' }),
    },
    { run: async (workId) => workRecord(workId, repo, 'b-1', 'succeeded', { merged: true }) },
  )
  const res = await system(['items', 'carry', 'b-1', '--repo', repo], host)
  assert.equal(res.code, 0, res.err)
  return instructions
}

const DOCS_STUB = `import sys\nprint({'packages/app/src/cli.ts': 'docs/operations/recovery.md [X]\\ndocs/a.md'}.get(sys.argv[2], ''))\n`

test('brief-1: an Item naming a tracked path gets the docs covering it in its Task, and not for untracked words', async () => {
  const repo = gitRepoWith({ 'scripts/docs.py': DOCS_STUB, 'packages/app/src/cli.ts': 'x', 'packages/app/src/other.ts': 'y' })
  try {
    const line = '[ ] b-1 Change `packages/app/src/cli.ts`, not packages/app/src/missing.ts (intent: abc) - todo: nobody'
    const instructions = await taskInstructions(repo, line)
    assert.ok(instructions.startsWith(`Carry out Item b-1 of .system/items/: ${line}`))
    assert.match(instructions, /docs\/operations\/recovery\.md/)
    assert.match(instructions, /docs\/a\.md/)
    assert.equal(instructions.split('\n').filter((l) => l.includes('recovery.md')).length, 1)
    const plain = await taskInstructions(repo, '[ ] b-1 Change packages/app/src/other.ts - todo: nobody')
    assert.equal(plain, 'Carry out Item b-1 of .system/items/: [ ] b-1 Change packages/app/src/other.ts - todo: nobody')
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('brief-1: a repository that still has tools/docs.py (N-1) gets the docs covering the path too', async () => {
  const repo = gitRepoWith({ 'tools/docs.py': DOCS_STUB, 'packages/app/src/cli.ts': 'x' })
  try {
    assert.match(await taskInstructions(repo, '[ ] b-1 Change packages/app/src/cli.ts - todo: nobody'), /docs\/operations\/recovery\.md/)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('brief-1: a repository without scripts/docs.py, or a failing tool, adds nothing', async () => {
  const noTool = gitRepoWith({ 'packages/app/src/cli.ts': 'x' })
  const failing = gitRepoWith({ 'scripts/docs.py': 'import sys\nsys.exit(1)\n', 'packages/app/src/cli.ts': 'x' })
  try {
    const line = '[ ] b-1 Change packages/app/src/cli.ts - todo: nobody'
    assert.equal(await taskInstructions(noTool, line), `Carry out Item b-1 of .system/items/: ${line}`)
    assert.equal(await taskInstructions(failing, line), `Carry out Item b-1 of .system/items/: ${line}`)
  } finally {
    rmSync(noTool, { recursive: true, force: true })
    rmSync(failing, { recursive: true, force: true })
  }
})

test('tmo-3: a path scripts/docs.py does not know adds nothing for that path only, keeping the lines of other paths', async () => {
  const stub =
    [
      'import sys',
      'p = sys.argv[2]',
      'if p == "packages/verifiers/src/checks.ts":',
      '  print(f"Unknown document or ID: {p}", file=sys.stderr)',
      '  sys.exit(3)',
      'if p == "packages/app/src/cli.ts":',
      '  print("docs/operations/recovery.md [X]")',
    ].join('\n') + '\n'
  const repo = gitRepoWith({
    'scripts/docs.py': stub,
    'packages/verifiers/src/checks.ts': 'x',
    'packages/app/src/cli.ts': 'y',
  })
  try {
    const line = '[ ] b-1 Change packages/verifiers/src/checks.ts and packages/app/src/cli.ts - todo: nobody'
    const instructions = await taskInstructions(repo, line)
    assert.match(instructions, /Keep docs\/operations\/recovery\.md in step: it covers packages\/app\/src\/cli\.ts/)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('tmo-3: scripts/docs.py trace runs in parallel for each path and keeps lines in path order', async () => {
  const stub =
    [
      'import os, sys, time',
      'p = sys.argv[2]',
      '# each run marks that it started, then waits until both runs have: they overlap only when run in parallel',
      'here = os.path.dirname(os.path.abspath(__file__))',
      'open(os.path.join(here, "started-" + os.path.basename(p)), "w").close()',
      'deadline = time.time() + 10',
      'while time.time() < deadline and not all(os.path.exists(os.path.join(here, "started-" + n)) for n in ("a.ts", "b.ts")):',
      '    time.sleep(0.02)',
      'both = all(os.path.exists(os.path.join(here, "started-" + n)) for n in ("a.ts", "b.ts"))',
      'print({"packages/a.ts": "docs/a.md", "packages/b.ts": "docs/b.md"}.get(p, "") if both else "")',
    ].join('\n') + '\n'
  const repo = gitRepoWith({
    'scripts/docs.py': stub,
    'packages/a.ts': 'x',
    'packages/b.ts': 'y',
  })
  try {
    const line = '[ ] b-1 Change packages/a.ts and packages/b.ts - todo: nobody'
    const instructions = await taskInstructions(repo, line)
    assert.deepEqual(instructions.split('\n').slice(1), ['Keep docs/a.md in step: it covers packages/a.ts', 'Keep docs/b.md in step: it covers packages/b.ts'])
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('relmark-1: a Pass skips an Item whose (released: a-1) is done but not in the running release, and carries it once released', async () => {
  const { itemLines, parseStatus } = await import('@system/work/contract')
  const home = mkdtempSync(join(tmpdir(), 'system-relmark-home-'))
  const repo = makeRepo()
  try {
    const parsed = parseStatus('Aim: relmark\n- [ ] a-1 First\n- [ ] a-2 Second (released: a-1)\n')
    const mergeCommit = 'c'.repeat(40)
    const mergedA1: any = {
      ...workRecord('work:a1', repo, 'a-1', 'succeeded', { merged: true }),
      state: {
        ...workRecord('work:a1', repo, 'a-1', 'succeeded', { merged: true }).state,
        effects: { publish: { stepId: 'publish', state: 'applied' as const, detail: { merged: 'true', mergeCommit } } },
      },
    }
    const records: any[] = [mergedA1]
    let inRelease = false
    const claimed: string[] = []
    const submitted: string[] = []
    const host = fakeHost(
      {
        status: () => itemLines(parsed, repo, records, undefined, {}, [], (c) => c === mergeCommit && inRelease),
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => records.map((r) => ({ id: r.id, status: r.state.status, specId: 'sha256:s', item: r.events[0]?.item?.id })),
        'work.show': (p) => records.find((r) => r.id === p.workId) ?? workRecord(p.workId, repo, 'a-2', 'succeeded', { merged: true }),
        'item.claim': (p) => {
          claimed.push(p.item)
          return { who: p.who ?? 'tan', at: 'T' }
        },
        'task.new': () => ({ task: 'sha256:t' }),
        'work.submit': () => {
          submitted.push('a-2')
          return { id: 'work:a2' }
        },
        'artifact.put': () => ({ id: 'sha256:report' }),
      },
      {
        run: async (workId) => {
          const done = workRecord(workId, repo, 'a-2', 'succeeded', { merged: true, account: 'claude/a' })
          records.push(done)
          return done
        },
      },
    )

    // Not yet released: a-2 is Blocked, so Pass skips it (claims nothing, submits nothing).
    const skipped = await system(['items', 'carry', '--repo', repo], host, home)
    assert.equal(skipped.code, 0, skipped.err)
    assert.deepEqual(claimed, [])
    assert.deepEqual(submitted, [])

    // Released: a-2 is Ready, so Pass claims and carries it.
    inRelease = true
    const carried = await system(['items', 'carry', '--repo', repo], host, home)
    assert.equal(carried.code, 0, carried.err)
    assert.deepEqual(claimed, ['a-2'])
    assert.deepEqual(submitted, ['a-2'])
  } finally {
    rmSync(home, { recursive: true, force: true })
    rmSync(repo, { recursive: true, force: true })
  }
})

test('w1: a Pass and carry decide from the structured status, whatever wording the human line has', async () => {
  const repo = makeRepo()
  try {
    const entry = (id: string, extra: Record<string, unknown>) => ({ id, listed: true, title: '', line: `[ ] ${id} words nobody parses`, ...extra })
    const answer = (items: unknown[]) => ({
      'status.items': () => ({ items, notes: [] }),
      'work.list': () => [],
      'item.claim': () => {
        throw new Error('must not claim')
      },
    })
    const blocked = await system(
      ['items', 'carry', 'a-2', '--repo', repo],
      fakeHost(answer([entry('a-2', { state: 'todo', blocked: 'blocked by a-1' })]) as any),
    )
    assert.equal(blocked.code, 1)
    assert.match(blocked.err, /Item a-2 is blocked by a-1/)
    const done = await system(['items', 'carry', 'a-3', '--repo', repo], fakeHost(answer([entry('a-3', { state: 'done' })]) as any))
    assert.match(done.err, /already done/)
    const busy = await system(
      ['items', 'carry', 'a-4', '--repo', repo],
      fakeHost(answer([entry('a-4', { state: 'doing', workId: 'work:x', since: 'T' })]) as any),
    )
    assert.match(busy.err, /running or held Work/)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('w1: scripts/docs.py exit code 3 means an unknown path (silent); another failure is said, whatever its wording', async () => {
  const stub =
    [
      'import sys',
      'p = sys.argv[2]',
      'if p == "packages/a.ts":',
      '  print("nothing here under another wording", file=sys.stderr)',
      '  sys.exit(3)',
      'print("Unknown document or ID: " + p, file=sys.stderr)',
      'sys.exit(1)',
    ].join('\n') + '\n'
  const repo = gitRepoWith({ 'scripts/docs.py': stub, 'packages/a.ts': 'x', 'packages/b.ts': 'y' })
  const written: string[] = []
  const original = process.stderr.write
  process.stderr.write = ((chunk: string) => {
    written.push(String(chunk))
    return true
  }) as typeof process.stderr.write
  try {
    await taskInstructions(repo, '[ ] b-1 Change packages/a.ts and packages/b.ts - todo: nobody')
  } finally {
    process.stderr.write = original
    rmSync(repo, { recursive: true, force: true })
  }
  assert.ok(!written.join('').includes('packages/a.ts'), 'exit 3 is not reported')
  assert.match(written.join(''), /\(packages\/b\.ts\)/)
})

test('pass-1: --schedule keeps waiting while the Host answers that it is upgrading, however long that takes; only a Host that gives no sign of life uses up the wait', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'system-pass1-upgrading-'))
  const home = mkdtempSync(join(tmpdir(), 'system-pass1-home-'))
  const prevWait = process.env.SYSTEM_SCHEDULE_HOST_WAIT_MS
  const prevInterval = process.env.SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS
  process.env.SYSTEM_SCHEDULE_HOST_WAIT_MS = '80'
  process.env.SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS = '20'
  try {
    const file = join(dir, 'daily.yaml')
    writeFileSync(file, `kind: items\nrepositories: [${dir}]\nat: daily\n`)
    let attempts = 0
    const upgrading = fakeHost({
      status: () => {
        attempts += 1
        // 40 answers, 20 ms apart, are 800 ms: ten times the wait.
        if (attempts <= 40) throw new RpcError(UPGRADING, 'the Host is upgrading')
        return []
      },
      'work.list': () => [],
    })
    const res = await system(['items', 'carry', '--schedule', file], upgrading, home)
    assert.equal(res.code, 0, res.err)
    assert.equal(attempts, 41)
  } finally {
    if (prevWait === undefined) delete process.env.SYSTEM_SCHEDULE_HOST_WAIT_MS
    else process.env.SYSTEM_SCHEDULE_HOST_WAIT_MS = prevWait
    if (prevInterval === undefined) delete process.env.SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS
    else process.env.SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS = prevInterval
    rmSync(dir, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('submitrun-2: items carry admits and starts in one call (run: true) and follows with wait, calling no run flow', async () => {
  const repo = makeRepo()
  const home = mkdtempSync(join(tmpdir(), 'system-submitrun2-home-'))
  try {
    // Single-item carry, including retry after a failed first Work
    const singleRuns: Array<boolean | undefined> = []
    const singleWaited: string[] = []
    let n = 0
    const singleHost = fakeHost(
      {
        status: () => ['[ ] s-1 Fix bug - todo: nobody'],
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': () => ({ task: `sha256:t${n + 1}` }),
        'work.submit': (p) => {
          singleRuns.push(p.run)
          return { id: `work:${++n}` }
        },
      },
      {
        // No `run` flow: calling host.run fails the test.
        wait: async (workId) => {
          singleWaited.push(workId)
          return workId === 'work:1'
            ? workRecord(workId, repo, 's-1', 'failed', { verdictId: 'sha256:v1' })
            : workRecord(workId, repo, 's-1', 'succeeded', { merged: true })
        },
      },
    )
    const singleRes = await system(['items', 'carry', 's-1', '--repo', repo], singleHost)
    assert.equal(singleRes.code, 0, singleRes.err)
    assert.deepEqual(singleRuns, [true, true])
    assert.deepEqual(singleWaited, ['work:1', 'work:2'])

    // Pass carry
    const passRuns: Array<boolean | undefined> = []
    const passWaited: string[] = []
    let done = false
    const passHost = fakeHost(
      {
        status: () => [done ? '[x] s-2 Pass item - done' : '[ ] s-2 Pass item - todo: nobody'],
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'scheduled/pass', at: 'T' }),
        'task.new': () => ({ task: 'sha256:tp' }),
        'work.submit': (p) => {
          passRuns.push(p.run)
          return { id: 'work:p1' }
        },
        'artifact.put': () => ({ id: 'sha256:report-sr2' }),
      },
      {
        // No `run` flow: calling host.run fails the test.
        wait: async (workId) => {
          passWaited.push(workId)
          done = true
          return workRecord(workId, repo, 's-2', 'succeeded', { merged: true })
        },
      },
    )
    const passRes = await system(['items', 'carry', '--repo', repo], passHost, home)
    assert.equal(passRes.code, 0, passRes.err)
    assert.deepEqual(passRuns, [true])
    assert.deepEqual(passWaited, ['work:p1'])
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('anchorfix-2: a pass skips an Item by the code of the refusal and its data, not by its text, and counts neither as failed', async () => {
  const home = mkdtempSync(join(tmpdir(), 'system-anchorfix2-home-'))
  const repo = makeRepo()
  try {
    const refusal = (code: number, data?: unknown) => () => {
      throw new RpcError(code, 'refused in other words', data)
    }
    for (const [name, throws, expected] of [
      ['anchors', refusal(ANCHORS_REQUIRED, { problems: ['no Anchor', 'file missing'] }), /skipping f-1: needs Anchors: no Anchor; file missing/],
      ['spent', refusal(ITEM_FINISHED, { work: 'work:m1' }), /skipping f-1: Item f-1 already finished in Work work:m1/],
    ] as const) {
      const host = fakeHost({
        status: () => ['[ ] f-1 Item - todo: nobody'],
        'workers.list': () => ({ registered: ['claude/a'], accounts: [], room: { accounts: 1, free: 1, unknown: [], ready: [] } }),
        'work.list': () => [],
        'item.claim': () => ({ who: 'tan', at: 'T' }),
        'task.new': throws,
        'artifact.put': () => ({ id: 'sha256:report-skip' }),
      })
      const res = await system(['items', 'carry', '--repo', repo], host, home)
      assert.equal(res.code, 0, `${name}: ${res.err}`)
      assert.match(res.err, expected, name)
      assert.doesNotMatch(res.err, /f-1 failed:/, name)
    }
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})
