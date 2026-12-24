/** The Claude Code and Codex Workers under the cases every Worker passes, on the stand-in CLIs. */
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { coversProfile, workerContract, type Answer, type Step, type Subject } from '../../work/tests/support/worker-contract.ts'
import { claudeCodeWorkers } from '../src/claude-code.ts'
import { codexWorkers } from '../src/codex.ts'
import { bootTree, fakeClaude, fakeCodex, here, makeRepo, makeRequest, scratch } from './support/index.ts'

const hangingCodex = join(here, 'fixtures', 'hanging-codex.mjs')

/** What the stand-in does for an answer, as the `FAKE` line of the instructions. */
type Plan = (answer: Answer, step: Step, pids: string) => Record<string, unknown>

const claudePlan: Plan = (answer, step, pids) => ({
  succeeds: step === 'text' ? { mode: 'text', text: 'A proposal.' } : { mode: 'edit' },
  hangs: { mode: 'hang', pids },
  fails: { mode: 'exit3' },
  quota: { mode: 'quota', rate: { rateLimitType: 'five_hour', status: 'rejected', resetsAt: 1_800_000_000 } },
  absent: {},
})[answer]

const codexPlan: Plan = (answer, step, pids) => ({
  succeeds: step === 'text' ? { mode: 'text', text: 'A proposal.' } : { mode: 'edit' },
  hangs: { pids },
  fails: { mode: 'exit3' },
  quota: { mode: 'failed', message: "You've hit your usage limit. Try again later." },
  absent: {},
})[answer]

const rows = {
  'claude-code': {
    workers: claudeCodeWorkers,
    plan: claudePlan,
    config: async (_t: TestContext, _answer: Answer, root: string) => ({ command: fakeClaude, root }),
  },
  codex: {
    workers: codexWorkers,
    plan: codexPlan,
    config: async (t: TestContext, answer: Answer, root: string) => {
      const home = join(scratch(t), 'login')
      mkdirSync(home)
      writeFileSync(join(home, 'auth.json'), '{"stand-in":true}')
      return { command: answer === 'hangs' ? hangingCodex : fakeCodex, root, accounts: [{ ref: 'codex/1', home }] }
    },
  },
}

for (const [row, { workers, plan, config }] of Object.entries(rows)) {
  workerContract(row, {
    produces: ['change', 'text'],
    async make(t, answer, step): Promise<Subject> {
      const repo = makeRepo(t)
      const pids = join(scratch(t), 'pids')
      const given = { ...await config(t, answer, scratch(t)), ...(answer === 'absent' ? { command: join(scratch(t), 'no-such-cli') } : {}) }
      // The stand-in of a text step reads no base; the ID is this run's own, because other test runs share the machine.
      const { base, check, ...request } = await makeRequest(repo, {
        attempt: `contract-${randomUUID()}/a-1`,
        instructions: `Change the README.\nFAKE ${JSON.stringify(plan(answer, step, pids))}`,
      })
      const full = { ...request, ...(step === 'text' ? { produces: 'text' as const } : { base, check }) }
      const { subprocess } = await bootTree(t, 'subprocess.yml')
      const [worker] = workers(given, { subprocess })
      return {
        worker: worker!,
        request: full,
        answering: async () => { while (!existsSync(pids) && !t.signal.aborted) await delay(20) },
        // The new Host's home is the one `bootTree` set.
        host: [join(here, 'support', 'earlier-host.ts'), row, JSON.stringify({ config: given, request: full })],
      }
    },
  })
}

test('a Worker whose root cannot be made gives a failed result with a reason, not a rejection', async t => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const file = join(scratch(t), 'file')
  writeFileSync(file, '')
  const closed = join(scratch(t), 'closed')
  mkdirSync(closed)
  // Permissions do not stop the user root.
  const isRoot = process.getuid?.() === 0
  for (const [row, { workers, config }] of Object.entries(rows)) for (const [parent, error] of [[file, /ENOTDIR/], [closed, /EACCES/]] as const) {
    await t.test(`${row} ${error.source}`, { skip: parent === closed && isRoot }, async t => {
      const [worker] = workers(await config(t, 'succeeds', join(parent, 'root')), { subprocess })
      const request = await makeRequest(makeRepo(t), { attempt: `contract-${randomUUID()}/a-1` })
      if (parent === closed) {
        chmodSync(closed, 0)
        t.after(() => chmodSync(closed, 0o700))
      }
      const result = await worker!.run(request)
      assert.equal(result.status, 'failed', result.reason)
      assert.match(result.reason!, error)
    })
  }
})

test('a root that is a symbolic link to one of mode 755 gives the Attempt its real path', async t => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  for (const [row, { workers, config }] of Object.entries(rows)) await t.test(row, async t => {
    const dir = scratch(t)
    mkdirSync(join(dir, 'real'))
    chmodSync(join(dir, 'real'), 0o755)
    symlinkSync(join(dir, 'real'), join(dir, 'link'))
    const out = join(dir, 'seen.json')
    const [worker] = workers(await config(t, 'succeeds', join(dir, 'link')), { subprocess })
    const result = await worker!.run(await makeRequest(makeRepo(t), { attempt: 'a-1', instructions: `Change the README.\nFAKE ${JSON.stringify({ mode: 'edit', out })}` }))
    assert.equal(result.status, 'succeeded', result.reason)
    // A working directory is always read back resolved; a file named on the command line is as the Worker gave it.
    const files = (JSON.parse(readFileSync(out, 'utf8')).argv as string[]).filter(arg => arg.startsWith(`${dir}/`))
    assert.ok(files.length > 0 && files.every(file => file.startsWith(join(dir, 'real', 'a-1/'))), files.join())
  })
})

test("a root that others may write, or that is another user's, fails the Attempt with the path and what to run, and nothing is written or removed there", async t => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  for (const [row, { workers, config }] of Object.entries(rows)) {
    const run = async (t: TestContext, root: string) => {
      const [worker] = workers(await config(t, 'succeeds', root), { subprocess })
      const result = await worker!.run(await makeRequest(makeRepo(t), { attempt: 'a-1', instructions: 'Change the README.\nFAKE {"mode":"edit"}' }))
      assert.equal(result.status, 'failed')
      return result.reason!
    }
    for (const mode of [0o775, 0o757]) await t.test(`${row} ${mode.toString(8)}`, async t => {
      const dir = scratch(t)
      const real = join(dir, "it's open")
      // What is there under the name of the Attempt is not System's.
      mkdirSync(join(real, 'a-1'), { recursive: true })
      chmodSync(real, mode)
      symlinkSync(real, join(dir, 'link'))
      const reason = await run(t, join(dir, 'link'))
      assert.ok(reason.includes(`the attempt root ${real} `) && reason.includes(`chmod go-w '${dir}/it'\\''s open'`), reason)
      assert.deepEqual(readdirSync(real, { recursive: true }), ['a-1'])
    })
    // A test cannot make a directory of another user; this one is root's, closed to writing.
    await t.test(`${row} of another user`, { skip: process.getuid?.() === 0 && 'root owns it' }, async t => {
      assert.match(await run(t, '/usr'), /the attempt root \/usr belongs to another user: .*mkdir -m 700/)
    })
  }
})

coversProfile('@system/runtime', Object.keys(rows), ['@system/runtime', '@system/website'])
