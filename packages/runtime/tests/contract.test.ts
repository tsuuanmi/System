/** The Claude Code, Codex and Antigravity Workers under the cases every Worker passes, on the stand-in CLIs. */
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { coversProfile, workerContract, type Answer, type Step, type Subject } from '../../work/tests/support/worker-contract.ts'
import { antigravityWorkers, type Deps } from '../src/antigravity.ts'
import { claudeCodeWorkers } from '../src/claude-code.ts'
import { codexWorkers } from '../src/codex.ts'
import { gitMounts } from '../src/index.ts'
import {
  agyHome,
  agyModeOf,
  bootTree,
  fakeAgy,
  fakeClaude,
  fakeCodex,
  flushing,
  git,
  here,
  makeRepo,
  makeRequest,
  onPath,
  scratch,
  shortRoot,
  WORK,
} from './support/index.ts'

const hangingCodex = join(here, 'fixtures', 'hanging-codex.mjs')

/** What the stand-in does for an answer, as the `FAKE` line of the instructions. */
type Plan = (answer: Answer, step: Step, pids: string) => Record<string, unknown>

const claudePlan: Plan = (answer, step, pids) =>
  ({
    succeeds: step === 'text' ? { mode: 'text', text: 'A proposal.' } : { mode: 'edit' },
    hangs: { mode: 'hang', pids },
    fails: { mode: 'exit3' },
    quota: { mode: 'quota', rate: { rateLimitType: 'five_hour', status: 'rejected', resetsAt: 1_800_000_000 } },
    absent: {},
  })[answer]

const codexPlan: Plan = (answer, step, pids) =>
  ({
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
      return { command: answer === 'hangs' ? hangingCodex : fakeCodex, root, allowLocalSockets: true, accounts: [{ ref: 'codex/1', home }] }
    },
  },
}

const agyPlan: Plan = (answer, _step, pids) =>
  ({
    succeeds: { text: 'A proposal.' },
    hangs: { mode: 'hang', pids },
    fails: { mode: 'exit3' },
    quota: { mode: 'error', message: 'the service said no' },
    absent: {},
  })[answer]

/** Apart from `rows`: it takes text steps only, needs Linux, and the Profile does not name it. */
const antigravity = {
  workers: (config: unknown, deps: Deps) => antigravityWorkers(config, { ...deps, modeOf: agyModeOf }),
  plan: agyPlan,
  config: async (t: TestContext, answer: Answer) => {
    agyHome(t, { gemini: [1, answer === 'quota' ? 0 : 1] })
    return { command: fakeAgy, root: scratch(t, undefined, '/var/tmp'), accounts: [{ ref: 'antigravity/1', model: 'gemini-4-neon-high' }] }
  },
}

for (const [row, { workers, plan, config }] of Object.entries({ ...rows, ...(process.platform === 'linux' ? { antigravity } : {}) })) {
  workerContract(row, {
    produces: row === 'antigravity' ? ['text'] : ['change', 'text'],
    async make(t, answer, step): Promise<Subject> {
      const repo = makeRepo(t)
      const pids = join(scratch(t), 'pids')
      const given = { ...(await config(t, answer, scratch(t))), ...(answer === 'absent' ? { command: join(scratch(t), 'no-such-cli') } : {}) }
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
        answering: async () => {
          while (!existsSync(pids) && !t.signal.aborted) await delay(20)
        },
        // The new Host's home is the one `bootTree` set.
        host: [join(here, 'support', 'earlier-host.ts'), row, JSON.stringify({ config: given, request: full })],
      }
    },
  })
}

test('a Worker whose root cannot be made gives a failed result with a reason, not a rejection', async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const file = join(scratch(t), 'file')
  writeFileSync(file, '')
  const closed = join(scratch(t), 'closed')
  mkdirSync(closed)
  // Permissions do not stop the user root.
  const isRoot = process.getuid?.() === 0
  for (const [row, { workers, config }] of Object.entries(rows))
    for (const [parent, error] of [
      [file, /ENOTDIR/],
      [closed, /EACCES/],
    ] as const) {
      await t.test(`${row} ${error.source}`, { skip: parent === closed && isRoot }, async (t) => {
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

test('a root that is a symbolic link to one of mode 755 gives the Attempt its real path', async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  for (const [row, { workers, config }] of Object.entries(rows))
    await t.test(row, async (t) => {
      const dir = scratch(t)
      mkdirSync(join(dir, 'real'))
      chmodSync(join(dir, 'real'), 0o755)
      symlinkSync(join(dir, 'real'), join(dir, 'link'))
      const out = join(dir, 'seen.json')
      const [worker] = workers(await config(t, 'succeeds', join(dir, 'link')), { subprocess })
      const result = await worker!.run(
        await makeRequest(makeRepo(t), { attempt: `${WORK}.a-1`, instructions: `Change the README.\nFAKE ${JSON.stringify({ mode: 'edit', out })}` }),
      )
      assert.equal(result.status, 'succeeded', result.reason)
      // A working directory is always read back resolved; a file named on the command line is as the Worker gave it.
      const files = (JSON.parse(readFileSync(out, 'utf8')).argv as string[]).filter((arg) => arg.startsWith(`${dir}/`))
      assert.ok(files.length > 0 && files.every((file) => file.startsWith(join(dir, 'real', `${WORK}.a-1/`))), files.join())
    })
})

test("a root that others may write, or that is another user's, fails the Attempt with the path and what to run, and nothing is written or removed there", async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  for (const [row, { workers, config }] of Object.entries(rows)) {
    const run = async (t: TestContext, root: string) => {
      const [worker] = workers(await config(t, 'succeeds', root), { subprocess })
      const result = await worker!.run(await makeRequest(makeRepo(t), { attempt: `${WORK}.a-1`, instructions: 'Change the README.\nFAKE {"mode":"edit"}' }))
      assert.equal(result.status, 'failed')
      return result.reason!
    }
    for (const mode of [0o775, 0o757])
      await t.test(`${row} ${mode.toString(8)}`, async (t) => {
        const dir = scratch(t)
        const real = join(dir, "it's open")
        // What is there under the name of the Attempt is not System's.
        mkdirSync(join(real, `${WORK}.a-1`), { recursive: true })
        chmodSync(real, mode)
        symlinkSync(real, join(dir, 'link'))
        const reason = await run(t, join(dir, 'link'))
        assert.ok(reason.includes(`the attempt root ${real} `) && reason.includes(`chmod go-w '${dir}/it'\\''s open'`), reason)
        assert.deepEqual(readdirSync(real, { recursive: true }), [`${WORK}.a-1`])
      })
    // A test cannot make a directory of another user; this one is root's, closed to writing.
    await t.test(`${row} of another user`, { skip: process.getuid?.() === 0 && 'root owns it' }, async (t) => {
      assert.match(await run(t, '/usr'), /the attempt root \/usr belongs to another user: .*mkdir -m 700/)
    })
  }
})

/** A row refuses `sandbox: true` on macOS. */
const SANDBOXED = { timeout: 300_000, skip: process.platform === 'darwin' && "the CLI's sandbox needs Linux here" }

test(
  'with the sandbox on, no command of an Attempt can change or make a part of the git directory but the objects, the files of Git LFS and what its own worktree needs to commit',
  SANDBOXED,
  async (t) => {
    const { subprocess } = await bootTree(t, 'subprocess.yml')
    // Without what the machine configures for git: it can name the filter of Git LFS for every repository.
    onPath(t, 'git', (real) => `GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null exec '${real}' "$@"`)
    const ordinary = makeRepo(t)
    git(ordinary, 'worktree', 'add', '-q', '--detach', join(ordinary, '../work'))
    await gitMounts(ordinary, join(ordinary, '../work'))
    assert.equal(existsSync(join(ordinary, '.git/lfs')), false, 'a repository without Git LFS gets no directory for it')
    for (const [row, { workers, config }] of Object.entries(rows))
      await t.test(row, async (t) => {
        // Outside `/tmp`: in one that the codex row hides, a commit is refused.
        const repo = makeRepo(t, '/var/tmp')
        // The stand-in for Git LFS keeps a copy where that keeps its files, in a directory that is not there yet.
        git(repo, 'config', 'filter.lfs.clean', `mkdir -p '${join(repo, '.git/lfs/objects')}' && tee '${join(repo, '.git/lfs/objects/kept')}'`)
        git(repo, 'config', 'filter.lfs.required', 'true')
        writeFileSync(join(repo, '.gitattributes'), 'kept.log filter=lfs\n')
        writeFileSync(join(repo, '.gitignore'), '*.log\n')
        git(repo, 'add', '-A')
        git(repo, 'commit', '-q', '-m', 'ignore')
        const common = join(repo, '.git')
        // Another Attempt's worktree, and parts that are not there when this one begins.
        git(repo, 'worktree', 'add', '-q', '--detach', join(scratch(t), 'other'))
        for (const part of ['hooks', 'info']) rmSync(join(common, part), { recursive: true })
        const made = join(scratch(t), 'made')
        const ran = join(scratch(t), 'ran')
        const own = 'worktrees/work'
        const parts = [
          'HEAD',
          'refs/heads/main',
          'refs/heads/new',
          'packed-refs',
          'config',
          'config.worktree',
          'commondir',
          'hooks',
          'info',
          'shallow',
          'anything',
          'worktrees/other/commondir',
          'worktrees/other/HEAD',
          'worktrees/new',
          `${own}/commondir`,
          `${own}/gitdir`,
        ]
        const script = [
          'common=$1; made=$2; shift 2; : > "$made"',
          'for part; do { [ -e "$common/$part" ] && echo "# more" >> "$common/$part" || mkdir "$common/$part"; } 2>/dev/null && echo "$part" >> "$made"; done',
          // Not `mv`, which copies what it cannot rename.
          `for part in worktrees ${own} objects lfs refs; do '${process.execPath}' -e 'fs.renameSync(...process.argv.slice(1))' "$common/$part" "$common/../moved" 2>/dev/null && echo "moved $part" >> "$made"; done`,
          'echo kept > kept.log && git add -f kept.log && git commit -q -m kept && git status --short >> "$made"',
        ].join('\n')
        const [worker] = workers({ ...(await config(t, 'succeeds', shortRoot(t))), sandbox: true }, { subprocess })
        const run = async (plan: Record<string, unknown>, produces: 'change' | 'text') => {
          rmSync(made, { force: true })
          const request = await makeRequest(repo, {
            produces,
            instructions: `FAKE ${JSON.stringify({ ...plan, run: ['sh', '-c', script, 'sh', common, made, ...parts], ran })}`,
          })
          const result = await worker!.run(request)
          assert.equal(readFileSync(made, 'utf8'), '', `${produces}: nothing was changed, and the worktree is clean after its commit`)
          assert.equal(result.status, 'succeeded', result.reason)
          return result
        }
        const result = await run({ mode: 'edit' }, 'change')
        await run({ mode: 'text', text: 'A review.' }, 'text')
        assert.equal(
          git(repo, 'show', `${result.change!.commit}:kept.log`),
          'kept\n',
          'a command can still stage and commit in its worktree, also a file of Git LFS',
        )
      })
  },
)

test(
  'with the sandbox on, a git that cannot name the git directory fails the Attempt before the CLI starts, and the reason names the version needed',
  SANDBOXED,
  async (t) => {
    const { subprocess } = await bootTree(t, 'subprocess.yml')
    // What git 2.30 does with an option of `rev-parse` that it does not know: it prints it.
    onPath(t, 'git', (real) => `case " $* " in *" --path-format=absolute "*) echo --path-format=absolute; echo .git; exit 0;; esac\nexec '${real}' "$@"`)
    for (const [row, { workers, config }] of Object.entries(rows))
      await t.test(row, async (t) => {
        const out = join(scratch(t), 'seen.json')
        const [worker] = workers({ ...(await config(t, 'succeeds', shortRoot(t))), sandbox: true }, { subprocess })
        const result = await worker!.run(await makeRequest(makeRepo(t), { instructions: `FAKE ${JSON.stringify({ mode: 'edit', out })}` }))
        assert.deepEqual([result.status, existsSync(out)], ['failed', false], result.reason)
        assert.match(result.reason!, /needs git 2\.31 or later/)
      })
  },
)

test('what a Worker stores with its own `git add` and `git commit` is flushed to the disk by that git', async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  for (const [row, { workers, config }] of Object.entries(rows))
    await t.test(row, async (t) => {
      const repo = makeRepo(t)
      // So only what the environment asks for is flushed.
      git(repo, 'config', 'core.fsync', 'none')
      const trace = join(scratch(t), 'trace')
      const script = 'export GIT_TRACE2_EVENT="$0"; echo new > new.txt; git add new.txt && git commit -q -m new'
      const [worker] = workers(await config(t, 'succeeds', scratch(t)), { subprocess })
      const result = await worker!.run(
        await makeRequest(repo, { instructions: `FAKE ${JSON.stringify({ mode: 'edit', run: ['sh', '-c', script, trace], ran: join(scratch(t), 'ran') })}` }),
      )
      assert.equal(result.status, 'succeeded', result.reason)
      assert.deepEqual(
        flushing(trace).map(([, command]) => command),
        ['add', 'commit'],
      )
    })
})

coversProfile('@system/runtime', Object.keys(rows), ['@system/runtime', '@system/website'])
