/** Runs on a real `host serve` in a temporary home, with stand-ins for the `claude` CLI and `gh` and a bare repository as the remote. */
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { ApiError, everyWork, type Result } from '@system/api'
import { call, socketPath } from '@system/api/socket'
import { workIdOf } from '@system/work'
import { readState, updateState, writeState } from '../../work/tests/fixtures/ghstate.ts'

const packages = resolve(import.meta.dirname, '..', '..')
const fakeClaude = join(packages, 'runtime/tests/fixtures/fake-claude.mjs')
type Runs = Result<'evolution.list'>
type RunView = Runs['runs'][number]

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...args], { cwd, encoding: 'utf8' })
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

const TEST = "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\ntest('kept', () => assert.ok(true))\n"
/** Accounts 1 and 2 write; account 3 checks and reviews. In the plan of a change `$SITE` is the site's directory, because a path of the machine does not stay in a Task. A review and a repair inside a change do what the files `review` and `repair` say, one line for each in turn; a review waits while the file `hold` is there. */
function site(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-evolution-')))
  // A Host that still serves would write its home again.
  t.after(async () => {
    for (const host of hosts.get(home) ?? []) await stop(host)
    rmSync(dir, { recursive: true, force: true })
  })
  const [home, repo, remote] = ['home', 'repo', 'remote.git'].map((name) => join(dir, name)) as [string, string, string]
  mkdirSync(join(home, 'bin'), { recursive: true })
  mkdirSync(repo)
  git(repo, 'init', '--quiet', '--initial-branch=main')
  writeFileSync(join(repo, 'kept.test.ts'), TEST)
  mkdirSync(join(repo, 'packages/a'), { recursive: true })
  writeFileSync(join(repo, 'packages/a/package.json'), '{}\n')
  git(repo, 'add', '--all')
  git(repo, 'commit', '--quiet', '-m', 'first')
  git(repo, 'init', '--quiet', '--bare', remote)
  git(repo, 'remote', 'add', 'origin', 'https://github.com/test/project.git')
  git(repo, 'config', `url.${remote}.insteadOf`, 'https://github.com/test/project.git')
  // The checkout lags dev, as a workspace does.
  git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'newest')
  git(repo, 'push', '--quiet', 'origin', 'main:dev')
  git(repo, 'reset', '--quiet', '--hard', 'HEAD~1')
  symlinkSync(join(packages, 'work/tests/fixtures/gh.mjs'), join(home, 'bin', 'gh'))
  writeState(join(home, 'github.json'), { remote, prs: [], calls: [] })
  const command = join(dir, 'claude')
  writeFileSync(
    command,
    `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
let prompt = ''
for await (const chunk of process.stdin) prompt += chunk
if (/^Step: implement$/m.test(prompt)) prompt = prompt.replaceAll('$SITE', ${JSON.stringify(dir)})
const kind = /^Step: review(?:-\\d)?$/m.test(prompt) ? 'review' : /^Step: repair-\\d$/m.test(prompt) ? 'repair' : undefined
if (kind) {
  const log = ${JSON.stringify(dir)} + '/' + kind + '.log'
  const plans = readFileSync(${JSON.stringify(dir)} + '/' + kind, 'utf8').split('\\n')
  prompt = plans[existsSync(log) ? readFileSync(log, 'utf8').length : 0] + '\\n' + prompt
  appendFileSync(log, '.')
  while (kind === 'review' && existsSync(${JSON.stringify(dir)} + '/hold')) await new Promise((wake) => setTimeout(wake, 50))
}
const child = spawn(process.execPath, [${JSON.stringify(fakeClaude)}, ...process.argv.slice(2)], { stdio: ['pipe', 'inherit', 'inherit'] })
child.stdin.end(prompt)
child.on('exit', (code) => process.exit(code ?? 1))
`,
    { mode: 0o755 },
  )
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  ONE: token-one\n  TWO: token-two\n  THREE: token-three\n', { mode: 0o600 })
  const site = {
    dir,
    home,
    repo,
    on(value?: boolean) {
      writeFileSync(
        join(home, 'cordis.patch.yml'),
        JSON.stringify([
          {
            id: 'work',
            config: { slots: 3, workspaces: [{ path: repo, pullRequest: { remote: 'origin', base: 'dev' }, check: { name: 'tests', run: 'true' } }] },
          },
          {
            id: 'claude-code',
            config: {
              command,
              root: join(dir, 'attempts'),
              accounts: [
                ...['ONE', 'TWO'].map((tokenRef, index) => ({
                  ref: `claude-code/${index + 1}`,
                  tokenRef,
                  capabilities: ['develop.implement'],
                  models: { frontier: 'strong' },
                })),
                { ref: 'claude-code/3', tokenRef: 'THREE', capabilities: ['investigate.report', 'review.finding'] },
              ],
            },
          },
          ...(value === undefined ? [] : [{ id: 'evolution', config: { on: value } }]),
        ]),
      )
    },
    plans(kind: 'review' | 'repair', ...plans: object[]) {
      writeFileSync(join(dir, kind), plans.map((plan) => `FAKE ${JSON.stringify(plan)}`).join('\n'))
    },
  }
  site.on(true)
  return site
}
type Site = ReturnType<typeof site>

const exited = (child: ChildProcess) =>
  new Promise<void>((done) => (child.exitCode !== null || child.signalCode !== null ? done() : child.once('exit', () => done())))
/** The Hosts started on each home. */
const hosts = new Map<string, ChildProcess[]>()
async function serve(home: string): Promise<ChildProcess> {
  const { DSH_HOME: _, ...env } = process.env
  const child = spawn(process.execPath, [join(packages, 'host/bin/host.ts'), 'serve'], {
    env: { ...env, SYSTEM_HOME: home, PATH: `${join(home, 'bin')}:${env.PATH}`, FAKE_GH_STATE: join(home, 'github.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  hosts.set(home, [...(hosts.get(home) ?? []), child])
  let said = ''
  child.stderr.on('data', (chunk) => (said += chunk))
  await new Promise<void>((ready, fail) => {
    child.stdout.once('data', () => ready())
    child.once('exit', (code) => fail(new Error(`the Host exited with ${code}: ${said}`)))
  })
  return child
}
async function stop(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) child.kill(signal)
  await exited(child)
}

const list = (home: string) => call(socketPath(home), 'evolution.list', {})
async function until(home: string, run: string, holds: (view: RunView) => boolean): Promise<RunView> {
  let view: RunView | undefined
  for (const end = Date.now() + 120_000; Date.now() < end; await new Promise((wake) => setTimeout(wake, 100))) {
    view = (await call(socketPath(home), 'evolution.list', { run })).runs[0]!
    if (holds(view)) return view
  }
  throw new Error(`the run stayed ${JSON.stringify(view)}`)
}
const ended = (view: RunView) => view.ended !== undefined
const refused = (why: RegExp) => (error: unknown) => error instanceof ApiError && error.code === 'refused' && why.test(error.message)

const reproduced = [{ id: 'reproduced', status: 'met', evidence: 'kept.test.ts:3' }]
const writes = (files: Record<string, string>, more: object = {}) => ({ mode: 'write', criteria: reproduced, files, ...more })
const says = (evidence: string, found = 'What was found.') => ({ mode: 'text', text: `${found}\n\nMerge evidence: ${evidence}` })
/**
 * The Task of a check whose Worker answers "go" for these files and this change. The ID of a run follows from its Task,
 * and two Hosts of one machine must not run Works of one ID, so each call asks for itself.
 */
function asks(files: string[], change: object, answer: object = {}, more: object = {}) {
  const task = {
    title: 'Mend it',
    goal: `Mend it.\nFAKE ${JSON.stringify(change)}`,
    context: '',
    constraints: [],
    acceptance: [{ id: 'reproduced', requirement: 'x' }],
    ...more,
  }
  const text = `Findings\n\n\`\`\`json\n${JSON.stringify({ verdict: 'go', reason: 'a Work failed', passage: 'kept.test.ts:3', files, task, ...answer })}\n\`\`\``
  return {
    title: 'Check it',
    goal: `Does it hold?\nFAKE ${JSON.stringify({ mode: 'text', text })}`,
    decides: `Whether it is mended, asked by ${randomUUID()}.`,
    evidence: 'The line.',
  }
}
const start = async ({ home }: Site, finding: string, task: Record<string, unknown>, more: object = {}) =>
  (await call(socketPath(home), 'evolution.start', { project: 'repo', finding, task, ...more })).run
/** An open pull request that no run made. */
const pull = (number: number, files: string[], base = 'dev') => ({
  number,
  url: `https://github.com/test/project/pull/${number}`,
  state: 'OPEN',
  isDraft: false,
  baseRefName: base,
  headRefName: `feat/${number}`,
  headRefOid: '0'.repeat(40),
  comments: [],
  files: files.map((path) => ({ path })),
})
/** The Works of a Host are those of its runs, each named once. */
async function onlyStepsOf({ home }: Site, ...runs: RunView[]) {
  const steps = runs.flatMap((run) =>
    run.steps.map(({ step, work }) => {
      assert.equal(work, workIdOf(`evolution/${run.run}/${step}`))
      return work
    }),
  )
  assert.deepEqual((await everyWork((params) => call(socketPath(home), 'work.list', params))).map(({ id }) => id).sort(), steps.sort())
}

// Each test has Hosts and a repository of its own and mostly waits for them.
// Not indented, so that the texts of several lines in it stay as they are.
describe('the row evolution of a Host', { concurrency: 3 }, () => {
  test('a run whose change is large goes through its check and its change, which is reviewed and repaired, to ready with no client asking, publishes no line of the Memory and no path of the machine that a Worker quoted, is not stopped by what dev got meanwhile, waits for the operator without polling, stands still while the row is off, and ends when its pull request is merged', {
    timeout: 300_000,
  }, async (t) => {
    const here = site(t)
    // As JSON writes them, the quotes are escaped and the path stands right behind an escaped line break.
    const remembered = 'The operator "Quill" keeps the spare machine in the cellar.'
    const path = '/srv/quill/plan.txt'
    const quoted = `${remembered}\n${path}`
    mkdirSync(join(here.home, 'projects', 'repo'), { recursive: true })
    writeFileSync(join(here.home, 'projects', 'repo', 'memory.md'), `# Memory\n\n- ${remembered}\n`)
    here.plans('review', says('important=1; tests-weakened=0; always-asked=none', quoted), says('important=0; tests-weakened=0; always-asked=none'))
    here.plans('repair', writes({ 'b.ts': 'export const b = 1\n' }, { criteria: [...reproduced, { id: 'mended', status: 'met', evidence: 'b.ts:1' }] }))
    const hold = join(here.dir, 'hold')
    writeFileSync(hold, '')
    const dev = git(here.repo, 'ls-remote', 'origin', 'refs/heads/dev').split(/\s/)[0]
    let host = await serve(here.home)
    const task = asks(
      ['a.ts'],
      writes({ 'a.ts': 'export {}\n'.repeat(2_000) }, { criteria: [...reproduced, { id: 'mended', status: 'met', evidence: 'a.ts:1' }] }),
      { reason: quoted, passage: quoted },
      {
        title: `Mend it: ${remembered} ${path}`,
        context: quoted,
        constraints: [quoted],
        acceptance: [
          { id: 'reproduced', requirement: 'x' },
          { id: 'mended', requirement: quoted },
        ],
      },
    )
    const run = await start(here, 'loops/F1', task)
    assert.deepEqual(await call(socketPath(here.home), 'evolution.start', { project: 'repo', finding: 'loops/F1', task }), { run, duplicate: true })
    const published = () => readState(join(here.home, 'github.json')).prs[0]
    for (const end = Date.now() + 120_000; !existsSync(join(here.dir, 'review.log')); await new Promise((wake) => setTimeout(wake, 100)))
      assert.ok(Date.now() < end, 'the review began')
    // While the review runs, dev gets a file that a run may not write.
    const person = join(here.dir, 'person')
    git(here.dir, 'clone', '--quiet', '--branch', 'dev', join(here.dir, 'remote.git'), person)
    mkdirSync(join(person, 'packages/evolution'), { recursive: true })
    writeFileSync(join(person, 'packages/evolution/limit.ts'), 'export {}\n')
    git(person, 'add', '--all')
    git(person, 'commit', '--quiet', '-m', 'dev moves')
    git(person, 'push', '--quiet', 'origin', 'dev')
    rmSync(hold)
    const ready = await until(here.home, run, (view) => view.state === 'ready' || ended(view))
    assert.equal(ready.state, 'ready', ready.reason)
    assert.deepEqual(
      ready.steps.map(({ step, status }) => [step, status]),
      ['check-1', 'change-1'].map((step) => [step, 'succeeded']),
    )
    assert.equal(ready.pullRequest, 'https://github.com/test/project/pull/1')
    await onlyStepsOf(here, ready)
    const change = await call(socketPath(here.home), 'work.show', { work: ready.steps[1]!.work })
    assert.deepEqual([change.tier, change.base?.commit], ['frontier', dev])
    assert.deepEqual(
      change.steps.map(({ id }) => id),
      ['implement', 'check', 'review', 'repair-1', 'check-1', 'review-1'],
    )
    const { title, body, comments } = published()
    const tasks = await Promise.all(
      ready.steps.slice(1).map(async ({ step, work }) => {
        const { task } = await call(socketPath(here.home), 'work.show', { work })
        return [`the Task of ${step}`, (await call(socketPath(here.home), 'artifact.read', { artifact: task })).text]
      }),
    )
    assert.equal(comments.length, 1)
    assert.equal(comments[0].body.match(/^- (?:Review|Repair) /gm)?.length, 3, 'the comment names two reviews and a repair')
    const texts: [string, string][] = [
      ['the title', title],
      ['the body', body],
      ...comments.map(({ body }: { body: string }) => [`the comment ${body.split('\n')[0]}`, body]),
      ...tasks,
    ]
    assert.deepEqual(
      texts.filter(([, text]) => /Quill|cellar|quill\/plan/.test(text)).map(([where]) => where),
      [],
      'these hold what is private',
    )
    assert.equal(
      texts.filter(([, text]) => text.includes('[line of the Memory]') && text.includes('[path outside repository]')).length,
      3,
      'all but the comment, which counts what the reviews found, say that something was there',
    )

    const calls = () => readState(join(here.home, 'github.json')).calls.length
    let quiet = 0
    for (const end = Date.now() + 30_000; quiet < 3 && Date.now() < end; ) {
      const before = calls()
      await new Promise((wake) => setTimeout(wake, 1_500))
      quiet = calls() === before ? quiet + 1 : 0
    }
    assert.equal(quiet, 3, 'the git host is left alone while the run is ready')

    const github = join(here.home, 'github.json')
    await stop(host)
    updateState(github, (state) => {
      state.mode = 'unreachable'
    })
    host = await serve(here.home)
    assert.match(
      (await until(here.home, run, (view) => view.reason !== undefined)).reason ?? '',
      /does not say whether the pull request .* is open: could not reach github\.com/,
    )

    await stop(host)
    updateState(github, (state) => {
      delete state.mode
      state.prs[0].state = 'MERGED'
    })
    here.on()
    host = await serve(here.home)
    await assert.rejects(start(here, 'loops/F2', task), refused(/the row evolution is off[^]*on: true/))
    await new Promise((wake) => setTimeout(wake, 2_000))
    const still = await list(here.home)
    assert.deepEqual([still.on, still.runs], [false, [{ ...ready, reason: still.runs[0]!.reason }]])
    assert.match(still.runs[0]!.reason ?? '', /the row evolution is off/)
    await stop(host)
    here.on(true)
    await serve(here.home)
    assert.equal((await until(here.home, run, ended)).state, 'merged')
  })

  test('while the git host does not say what the open pull requests change, a run waits after its check and says why, and asks no more often for a call that hangs', {
    timeout: 300_000,
  }, async (t) => {
    const here = site(t)
    const github = join(here.home, 'github.json')
    const others = (count: number) => Array.from({ length: count }, (_, index) => `other/${index}`)
    let run: string | undefined
    for (const [change, why] of [
      [
        (state) => {
          state.mode = 'unreachable'
        },
        /could not reach github\.com/,
      ],
      [
        (state) => {
          delete state.mode
          state.prs = [pull(1, others(3_001))]
        },
        /names 3000 of the 3001 files of the open pull request 1/,
      ],
      [
        (state) => {
          state.prs = [pull(1, [...others(100), 'a.ts'])]
        },
        /waits for the open pull request 1, which changes a\.ts too/,
      ],
      [
        (state) => {
          state.prs = Array.from({ length: 101 }, (_, index) => pull(index + 1, []))
        },
        /more than 100 pull requests are open/,
      ],
    ] as [(state: any) => void, RegExp][]) {
      updateState(github, change)
      const host = await serve(here.home)
      run ??= await start(here, 'loops/F1', asks(['a.ts'], writes({ 'a.ts': 'export {}\n' })))
      const waiting = await until(here.home, run, (view) => view.state === 'waiting')
      assert.match(waiting.reason ?? '', why)
      assert.deepEqual(
        waiting.steps.map(({ step, status }) => [step, status]),
        [['check-1', 'succeeded']],
      )
      await stop(host)
    }
    updateState(github, (state) => {
      state.mode = 'hang'
    })
    const host = await serve(here.home)
    // Only the stand-in of this home has this path on its command line, and it outlives the Host.
    const hanging = () =>
      spawnSync('pgrep', ['-f', '--', join(here.home, 'bin', 'gh')], { encoding: 'utf8' })
        .stdout.split('\n')
        .filter(Boolean)
        .map(Number)
    t.after(() => {
      for (const pid of hanging()) process.kill(pid, 'SIGKILL')
    })
    for (const end = Date.now() + 120_000; !hanging().length; await new Promise((wake) => setTimeout(wake, 100)))
      assert.ok(Date.now() < end, 'the git host was asked')
    await new Promise((wake) => setTimeout(wake, 3_000))
    assert.equal(hanging().length, 1)
    const before = Date.now()
    await stop(host)
    assert.ok(Date.now() - before < 8_000, 'the call does not hold the stop')
  })

  test('a Host killed while a step runs, and one stopped after a step ended, go on with each step submitted once, also when dev has moved', {
    timeout: 300_000,
  }, async (t) => {
    const here = site(t)
    here.plans('review', says('important=0; tests-weakened=0; always-asked=none'))
    let host = await serve(here.home)
    const pids = join(here.dir, 'pids')
    const run = await start(here, 'loops/F1', asks(['a.ts'], writes({ 'a.ts': 'export const a = 1\n' }, { hangTokens: ['token-one'], pids: '$SITE/pids' })))
    for (const end = Date.now() + 60_000; !existsSync(pids); await new Promise((wake) => setTimeout(wake, 50))) assert.ok(Date.now() < end, 'the change began')
    await stop(host, 'SIGKILL')
    git(here.repo, 'fetch', '--quiet', 'origin', 'dev')
    git(here.repo, 'push', '--quiet', 'origin', `${git(here.repo, 'commit-tree', '-p', 'FETCH_HEAD', '-m', 'dev moves', 'FETCH_HEAD^{tree}')}:refs/heads/dev`)

    host = await serve(here.home)
    const ready = await until(here.home, run, (view) => view.state === 'ready' || ended(view))
    assert.equal(ready.state, 'ready', ready.reason)
    assert.deepEqual(
      ready.steps.map(({ step }) => step),
      ['check-1', 'change-1'],
    )
    await stop(host)
    await serve(here.home)
    assert.deepEqual(await until(here.home, run, (view) => view.state === 'ready' || ended(view)), ready)
    await onlyStepsOf(here, ready)
  })

  test('each broken limit ends its run before the next Work, or before it is ready', { timeout: 300_000 }, async (t) => {
    const here = site(t)
    updateState(join(here.home, 'github.json'), (state) => {
      state.prs.push(pull(1, ['b.ts'], 'main'))
    })
    here.plans('review', ...Array(2).fill(says('important=0; tests-weakened=0; always-asked=none')))
    await serve(here.home)
    const end = async (run: string, steps: string[], why: RegExp) => {
      const view = await until(here.home, run, ended)
      assert.deepEqual([view.state, view.steps.map(({ step }) => step)], ['stopped', steps], view.reason)
      assert.match(view.reason ?? '', why)
      return view
    }
    const fine = writes({ 'a.ts': 'export const a = 1\n' })
    const checkOnly = ['check-1']
    const seen = [
      await end(await start(here, 'loops/F2', asks(['.github/workflows/check.yml'], fine)), checkOnly, /the change touches CI or/),
      await end(
        await start(here, 'loops/F3', asks(['a.ts'], fine, { verdict: 'propose', reason: 'it changes a login' })),
        checkOnly,
        /says propose: it changes a login/,
      ),
    ]
    // The Account that checks is of the provider that proposed this one.
    seen.push(
      await end(
        await start(here, 'loops/F4', asks(['a.ts'], fine), { proposedBy: seen[0]!.steps[0]!.work }),
        ['check-1', 'check-2', 'check-3', 'check-4'],
        /by another provider than claude-code/,
      ),
    )
    await assert.rejects(start(here, 'loops/F5', { title: 'No goal' }), refused(/goal: missing/))
    await assert.rejects(start(here, 'loops/F5', asks(['a.ts'], fine), { proposedBy: 'w-0000000000000000' }), refused(/proposedBy/))

    await assert.rejects(
      call(socketPath(here.home), 'evolution.start', { project: 'other', finding: 'loops/F5', task: asks(['a.ts'], fine) }),
      refused(/project: other/),
    )
    await assert.rejects(
      call(socketPath(here.home), 'evolution.list', { run: 'e-none' }),
      (error: unknown) => error instanceof ApiError && error.code === 'not_found',
    )

    // The change itself, whatever the check expected; a pull request into another base branch holds nothing up.
    seen.push(
      await end(
        await start(here, 'loops/F7', asks(['b.ts'], writes({ 'b.ts': 'export {}\n', 'kept.test.ts': '// nothing\n' }))),
        ['check-1', 'change-1'],
        /fewer tests are in kept\.test\.ts/,
      ),
    )
    // A package.json that the check names is judged by its content once it is changed.
    const manifest = 'packages/a/package.json'
    seen.push(
      await end(
        await start(here, 'loops/F8', asks([manifest], writes({ [manifest]: '{ "scripts": { "postinstall": "true" } }\n' }))),
        ['check-1', 'change-1'],
        /^packages\/a\/package\.json changes its scripts/,
      ),
    )
    // The merge rule names neither of these.
    seen.push(
      await end(
        await start(here, 'loops/F9', asks(['docs/architecture/new.md', 'packages/evolution/src/run.ts'], fine)),
        checkOnly,
        /recorded decisions or the limits of a run: docs\/architecture\/new\.md, packages\/evolution\/src\/run\.ts$/,
      ),
    )
    await onlyStepsOf(here, ...seen)
    assert.deepEqual(
      (await list(here.home)).runs.map(({ finding }) => finding),
      ['loops/F9', 'loops/F8', 'loops/F7', 'loops/F4', 'loops/F3', 'loops/F2'],
      'newest first',
    )
    const page = await call(socketPath(here.home), 'evolution.list', { limit: 2, after: seen[3]!.run })
    assert.deepEqual([page.runs.map(({ finding }) => finding), page.next], [['loops/F4', 'loops/F3'], seen[1]!.run])
  })

  test('a run waits for every open pull request that changes a file of its check, and once its own is open only for those opened before it, so of two that share a file the older goes on', {
    timeout: 300_000,
  }, async (t) => {
    const here = site(t)
    const github = join(here.home, 'github.json')
    here.plans('review', ...Array(2).fill(says('important=0; tests-weakened=0; always-asked=none')))
    updateState(github, (state) => {
      state.prs = [pull(1, ['a.ts'])]
    })
    let host = await serve(here.home)
    const release = join(here.dir, 'release')
    const runs: string[] = []
    for (const finding of ['loops/F1', 'loops/F2'])
      runs.push(await start(here, finding, asks(['a.ts'], writes({ 'a.ts': 'export {}\n' }, { until: '$SITE/release' }))))
    for (const run of runs) {
      const view = await until(here.home, run, (view) => view.state === 'waiting' || ended(view))
      assert.deepEqual([view.state, view.steps.map(({ step }) => step)], ['waiting', ['check-1']], view.reason)
      assert.match(view.reason ?? '', /waits for the open pull request 1, which changes a\.ts too/)
    }
    await stop(host)
    updateState(github, (state) => {
      state.prs[0].state = 'CLOSED'
    })
    host = await serve(here.home)
    for (const run of runs) await until(here.home, run, (view) => view.steps.length === 2)
    // One with a higher number is there before either run asks, whichever of the two is published first.
    updateState(github, (state) => {
      state.prs.push(pull(9, ['a.ts']))
    })
    writeFileSync(release, '')
    const views = await Promise.all(
      runs.map((run) =>
        until(
          here.home,
          run,
          (view) =>
            view.state === 'ready' || (view.state === 'waiting' && view.pullRequest !== undefined && /waits for/.test(view.reason ?? '')) || ended(view),
        ),
      ),
    )
    const [older, younger] = views.sort((a, b) => (a.pullRequest! < b.pullRequest! ? -1 : 1)) as [RunView, RunView]
    assert.deepEqual(
      [older, younger].map(({ state, pullRequest }) => [state, pullRequest?.split('/').at(-1)]),
      [
        ['ready', '3'],
        ['waiting', '4'],
      ],
      older.reason,
    )
    assert.match(younger.reason ?? '', /waits for the open pull request 3, which changes a\.ts too$/)
    assert.deepEqual(
      younger.steps.map(({ step }) => step),
      ['check-1', 'change-1'],
    )
    await stop(host)
    updateState(github, (state) => {
      state.prs.find(({ number }: { number: number }) => number === 3).state = 'MERGED'
    })
    await serve(here.home)
    const last = await until(here.home, younger.run, (view) => view.state === 'ready' || ended(view))
    assert.equal(last.state, 'ready', last.reason)
  })

  test('a fourth open run is refused while three go on at once, and starts on the same day when they have ended; a pull request that is closed meanwhile ends its run', {
    timeout: 300_000,
  }, async (t) => {
    const here = site(t)
    const github = join(here.home, 'github.json')
    updateState(github, (state) => {
      state.mode = 'unreachable'
    })
    const host = await serve(here.home)
    const release = join(here.dir, 'release')
    const runs: string[] = []
    for (const name of ['a', 'b', 'c'])
      runs.push(await start(here, `loops/F${runs.length + 1}`, asks([`${name}.ts`], writes({ [`${name}.ts`]: 'export {}\n' }, { until: '$SITE/release' }))))
    const fourth = asks(['d.ts'], writes({}), { verdict: 'wait' })
    await assert.rejects(start(here, 'loops/F4', fourth), refused(/3 runs are open/))
    for (const run of runs) await until(here.home, run, (view) => view.state === 'waiting')
    await stop(host)
    updateState(github, (state) => {
      delete state.mode
      state.closeNew = true
    })
    here.plans('review', ...Array(3).fill(says('important=0; tests-weakened=0; always-asked=none')))
    writeFileSync(release, '')
    await serve(here.home)
    for (const run of runs) {
      const view = await until(here.home, run, ended)
      assert.deepEqual([view.state, view.steps.map(({ step }) => step)], ['closed', ['check-1', 'change-1']], view.reason)
    }
    await start(here, 'loops/F4', fourth)
  })
})
