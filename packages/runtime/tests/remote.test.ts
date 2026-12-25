/**
 * An Account whose Attempts run on another machine: the row on one side, the real program (`bin/worker-machine.ts`) in
 * another home of this machine on the other, called through the stand-in for `ssh`, with the stand-in for the CLI, real git
 * repositories and real processes.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { after, before, describe, mock, test, type TestContext } from 'node:test'
import { captureTree } from '@system/git'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { WorkerRequest, WorkerResult } from '@system/work'
import { claudeCodeWorkers, type Deps } from '../src/claude-code.ts'
import { bootTree, fakeClaude, git, holding, makeRepo, makeRequest, marked, scratch, shortRoot, told, until } from './support/index.ts'

const checkout = resolve(import.meta.dirname, '..', '..', '..')
const LINUX = { timeout: 500_000, concurrency: 4, skip: process.platform !== 'linux' && 'Attempts on another machine need Linux' }
/** Of this run of the tests alone: the end of an Attempt ends every process of the user that carries its ID. */
const RUN = randomInt(1e6, 1e7)
let count = 0
const here = "this Attempt ran on the Host's machine, because the machine other did not take it: "

describe('an Account that names a machine', LINUX, () => {
  /** What the tests share goes after the last of them. */
  const ends: (() => unknown)[] = []
  const suite = { after: (end: () => unknown) => void ends.unshift(end) } as unknown as TestContext
  const bin = scratch(suite, 'system-ssh-', '/var/tmp')
  let subprocess: SubprocessRuntime
  let hostHome: string
  let stderr = ''
  before(async () => {
    ({ subprocess } = await bootTree(suite, 'subprocess.yml'))
    hostHome = process.env.DSH_HOME!
    symlinkSync(join(checkout, 'packages', 'work', 'tests', 'fixtures', 'ssh.mjs'), join(bin, 'ssh'))
    process.env.PATH = `${bin}:${process.env.PATH}`
    mock.method(process.stderr, 'write', (text: string) => { stderr += text; return true })
  })
  after(async () => { for (const end of ends) await end() })

  /** The other machine, a repository whose Attempts go there, and the Worker of the Account. */
  async function site(t: TestContext, over: { entry?: object; row?: object; clocks?: Deps['clocks'] } = {}) {
    const host = `host-${++count}`
    const dir = scratch(t, 'system-elsewhere-', '/var/tmp')
    const [home, out, hostRoot] = ['home', 'out', 'host'].map((name) => join(dir, name)) as [string, string, string]
    for (const made of [home, out]) mkdirSync(made)
    const root = shortRoot(t)
    const repo = makeRepo(t)
    const link = join(dir, 'link')
    symlinkSync(repo, link)
    const token = `token-${randomBytes(16).toString('hex')}`
    const log = join(bin, `${host}.log`)
    /** What goes wrong from now on; the calls are counted anew. */
    const faults = (planned: object = {}) => {
      rmSync(log, { force: true })
      writeFileSync(join(bin, `${host}.json`), JSON.stringify({ home, faults: planned }))
    }
    faults()
    const entry = { name: 'other', ssh: `checks@${host}`, checkout, node: process.execPath, repositories: [link], command: fakeClaude, root, ...over.entry }
    const deps = { subprocess, credentials: { resolve: async () => ({ value: token }) }, clocks: { askMs: 50, askMostMs: 200, lookMostMs: 200, removeMs: 60_000, ...over.clocks } }
    const workerOf = (row: object = {}, account: object = {}) => claudeCodeWorkers({ command: fakeClaude, root: hostRoot, accounts: [{ ref: 'claude-code/1', tokenRef: 'TOKEN', configDir: join(dir, 'login'), machine: entry.name, ...account }], machines: [entry], ...over.row, ...row }, deps)[0]!
    const attempts: string[] = []
    t.after(() => {
      for (const attempt of attempts) for (const pid of marked(attempt)) try { process.kill(pid, 'SIGKILL') } catch { /* The end of one ends others. */ }
    })
    const ran = join(out, 'ran')
    const kept = join(home, '.system-workers')
    const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as { request: string; config?: object }) : [])
    return {
      dir, out, repo, token, entry, faults, workerOf, kept, calls, worker: workerOf(),
      /** A request whose CLI leaves a line with its `HOME` for each run. */
      async request(plan: object, more: Partial<WorkerRequest> = {}) {
        const attempt = `w-${RUN}.implement.${++count}`
        attempts.push(attempt)
        return { ...await makeRequest(repo), ...told({ says: ['sh', '-c', `echo $HOME >> ${ran}`], ...plan }), attempt, ...more } as WorkerRequest & { base: NonNullable<WorkerRequest['base']> }
      },
      /** Where the CLI ran, an entry for each run. */
      ran: () => (existsSync(ran) ? readFileSync(ran, 'utf8').trim().split('\n').map((line) => (line === home ? 'there' : 'here')) : []),
      asked: (name: string) => calls().filter(({ request }) => request === name).length,
      /** What is kept there of Attempts. */
      left: () => [...['attempts', 'tmp'].map((name) => join(kept, name)), root].flatMap((place) => (existsSync(place) ? readdirSync(place) : [])),
      kill: (attempt: string) => process.kill(Number(readFileSync(join(kept, 'attempts', attempt, 'runner'), 'utf8')), 'SIGKILL'),
      leaks: () => spawnSync('grep', ['-rlaF', '-e', token, dir, repo, hostHome, bin, root], { encoding: 'utf8' }).stdout,
    }
  }
  const file = (attempt: string) => join(hostHome, 'elsewhere', `${attempt}.json`)
  const show = (repo: string, result: { change?: WorkerResult['change'] }, name: string) => git(repo, 'show', `${result.change?.commit}:${name}`)
  const ref = (repo: string, name: string) => spawnSync('git', ['rev-parse', '--verify', '--quiet', name], { cwd: repo, encoding: 'utf8' }).stdout.trim()
  const firstLine = (result: WorkerResult) => result.log?.split('\n')[0]

  test('runs a step of a listed repository there, with the settings of the machine and no path of the Host, and pins its change here before anything is removed there', async (t) => {
    const hostPath = join(scratch(t), 'only-on-the-host')
    const s = await site(t, { row: { denyRead: [hostPath], allowWrite: [hostPath], model: 'a-model', timeoutMinutes: 7 }, entry: { denyRead: ['/only/there'], allowedDomains: ['example.com'] } })
    const release = join(s.out, 'release')
    const request = await s.request({ mode: 'write', until: release, files: { 'new.txt': 'new\n' } })
    s.faults({ remove: 'hang' })
    let ended = false
    const run = s.worker.run(request).finally(() => (ended = true))
    await until(() => s.ran().length === 1, 'the start of the CLI')
    assert.deepEqual(s.ran(), ['there'])
    assert.ok(existsSync(file(request.attempt)), 'the Host keeps where the Attempt is')
    assert.deepEqual([s.leaks(), holding('cmdline', s.token)], ['', []], 'the token is in a file or a command line while the Attempt runs')
    writeFileSync(release, '')
    await until(() => s.asked('remove') === 1, 'the removal')
    const commit = ref(s.repo, `refs/system/attempts/${request.attempt}`)
    assert.deepEqual([ended, commit !== '', ref(s.repo, `refs/system/artifacts/${commit}`)], [false, true, commit])
    // The call that hangs is ended, as one that fails: the result stands.
    for (const pid of holding('cmdline', s.entry.ssh)) process.kill(pid, 'SIGKILL')
    const result = await run
    assert.equal(result.status, 'succeeded', result.reason)
    assert.deepEqual(result.change, { repository: s.repo, commit, tree: git(s.repo, 'rev-parse', `${commit}^{tree}`).trim(), parent: request.base.commit })
    assert.equal(show(s.repo, result, 'new.txt'), 'new\n')
    assert.equal(firstLine(result), '[this Attempt ran on the machine other]')
    assert.ok(!existsSync(file(request.attempt)))
    const { config } = s.calls().find((call) => call.request === 'start')! as { config: Record<string, unknown> }
    assert.deepEqual([config.command, config.denyRead, config.allowedDomains, config.allowWrite, config.model, config.timeoutMinutes, config.sandbox], [fakeClaude, ['/only/there'], ['example.com'], undefined, 'a-model', 7, false])
    for (const own of [hostPath, s.dir, s.repo]) assert.ok(!JSON.stringify(config).includes(own), `${own} was sent`)

    // The commit of an earlier Attempt that only the Host has, and a text step that reads the repository.
    s.faults()
    const files = join(scratch(t), 'files')
    git(s.repo, 'worktree', 'add', '--quiet', '--detach', files)
    writeFileSync(join(files, 'half.txt'), 'half\n')
    const { commit: half } = await captureTree(s.repo, files, request.base.commit, 'earlier')
    const further = await s.request({ mode: 'write', files: { 'rest.txt': 'rest\n' } }, { kept: half })
    // An Attempt of a store that was restored had the same ID.
    git(s.repo, 'update-ref', `refs/system/attempts/${further.attempt}`, commit)
    const goesOn = await s.worker.run(further)
    assert.equal(ref(s.repo, `refs/system/earlier/${further.attempt}`), commit)
    assert.deepEqual([goesOn.status, show(s.repo, goesOn, 'half.txt'), show(s.repo, goesOn, 'rest.txt')], ['succeeded', 'half\n', 'rest\n'], goesOn.reason)
    const { check: _, ...reads } = await s.request({ mode: 'text', read: 'README.md' }, { produces: 'text' })
    const text = await s.worker.run(reads)
    assert.deepEqual([text.status, text.text, text.change, s.ran()], ['succeeded', 'original\n', undefined, ['there', 'there', 'there']], text.reason)
    assert.equal(s.asked('remove'), 2)
    assert.deepEqual(s.left().filter((name) => name !== request.attempt), [], 'something of an Attempt is left there')
    assert.equal(s.leaks(), '', 'the token is in a file after a run')
  })

  test('runs a step here when its repository is not listed, or the machine cannot take it, and says why', async (t) => {
    const s = await site(t)
    const unlisted = await s.request({ mode: 'edit' }, { base: (await makeRequest(makeRepo(t))).base })
    const plain = await s.worker.run(unlisted)
    assert.deepEqual([plain.status, plain.log!.startsWith('{'), s.calls()], ['succeeded', true, []])
    const faults: [string, object, string][] = [
      ['off', { hello: 'down' }, 'it could not be reached'],
      ['another protocol', { hello: { patch: { protocol: 99 } } }, 'it speaks protocol 99, and this Host 1'],
      ['unable', { hello: { patch: { unable: 'no namespace' } } }, 'it cannot run an Attempt: no namespace'],
      ['a start refused', { start: { answer: '{"refused":"the disk is full"}' } }, 'it refused start: the disk is full'],
    ]
    for (const [name, planned, why] of faults) {
      s.faults(planned)
      const request = await s.request({ mode: 'edit' })
      const result = await s.worker.run(request)
      assert.deepEqual([result.status, firstLine(result), s.ran().at(-1)], ['succeeded', `[${here}${why}]`, 'here'], name)
      assert.equal(show(s.repo, result, 'new.txt'), 'a new file\n')
      assert.deepEqual([existsSync(file(request.attempt)), s.left()], [false, []], name)
      if (name !== 'a start refused') assert.deepEqual(s.calls().map((call) => call.request), ['hello'], name)
    }
    assert.ok(!existsSync(join(s.kept, 'repositories')), 'something of the repository was sent')
    assert.equal(s.leaks(), '', 'the token is in a file after a refused start')
  })

  test('waits for the machine through lost calls and lost answers, runs the CLI once and says once for what it waits', async (t) => {
    const s = await site(t, { entry: { name: 'lossy' }, clocks: { callMs: 15_000 } })
    s.faults({ start: ['lost', 'down', { answer: '{"refused":"another call for Attempt a is still under way"}' }], status: [null, 'hang', 'down', 'down', 'lost'], fetch: ['lost', 'down'] })
    const release = join(s.out, 'release')
    const request = await s.request({ mode: 'write', until: release, files: { 'new.txt': 'new\n' } })
    const run = s.worker.run(request)
    await until(() => s.asked('status') > 5, 'the answers of the machine')
    writeFileSync(release, '')
    const result = await run
    assert.deepEqual([result.status, s.ran()], ['succeeded', ['there']], result.reason)
    assert.equal(show(s.repo, result, 'new.txt'), 'new\n')
    const lines = stderr.split('\n').filter((line) => line.startsWith('claude-code: lossy: '))
    // Beside what ssh said of the first call.
    assert.deepEqual(lines.filter((line) => line.includes(request.attempt)), ['start', 'status', 'fetch'].map((name) => `claude-code: lossy: Attempt ${request.attempt}: waits for the machine to answer ${name}, and asks until it does: it did not answer ${name}`))
    assert.equal(lines.length, 6, lines.join('\n'))
    assert.deepEqual(s.left(), [])
  })

  test('fails, for another Worker to go on, with what was written when the runner there was killed, and never runs again what a refused start began', async (t) => {
    const s = await site(t)
    // A machine that lost its power may have lost the file that names the runner.
    for (const named of [true, false]) {
      const pids = join(s.out, `pids-${named}`)
      const request = await s.request({ mode: 'hang', pids })
      const run = s.worker.run(request)
      await until(() => existsSync(pids), 'the start of the CLI')
      s.kill(request.attempt)
      if (!named) rmSync(join(s.kept, 'attempts', request.attempt, 'runner'))
      const result = await run
      assert.deepEqual([result.status, result.unavailable], ['failed', 'overloaded'], result.reason)
      assert.match(result.reason!, /^its runner on the machine other ended: /)
      assert.ok(result.change, result.reason)
      assert.equal(show(s.repo, result, 'half.txt'), 'interrupted edit\n')
      assert.deepEqual([marked(request.attempt), s.left(), s.leaks()], [[], [], ''])
    }
    s.faults({ start: { patch: { refused: 'no runner began' } } })
    const result = await s.worker.run(await s.request({ mode: 'hang', pids: join(s.out, 'pids') }))
    assert.deepEqual([result.status, result.unavailable, s.ran().includes('here')], ['failed', 'overloaded', false])
    assert.match(result.reason!, /^the start on the machine other failed: it refused start: no runner began/)
  })

  test('ends with the Host: at once with its files when the machine answers, else in time and the next Host finds them', async (t) => {
    const s = await site(t, { clocks: { partingMs: 3_000 } })
    const hang = async (s: Awaited<ReturnType<typeof site>>) => {
      const pids = join(s.out, `pids-${++count}`)
      const stopper = new AbortController()
      const request = await s.request({ mode: 'hang', pids }, { signal: stopper.signal })
      const run = s.worker.run(request)
      await until(() => existsSync(pids), 'the start of the CLI')
      return { request, run, stopper }
    }
    const away = await hang(s)
    s.faults({ stop: 'hang', status: 'down' })
    const began = performance.now()
    away.stopper.abort()
    const late = await away.run
    assert.ok(performance.now() - began < 20_000, 'the stop waited for the machine')
    assert.deepEqual([late.status, late.change], ['cancelled', undefined])
    assert.match(late.reason!, /the machine other did not say in time that the Attempt ended there, so the next Host asks it$/)

    // The next Host, whose settings name no machine any more.
    const next = s.workerOf({ machines: [] }, { machine: undefined })
    const { attempt, work, step, base } = away.request
    s.faults({ stop: 'down' })
    for (const _ of [1, 2]) assert.equal(await next.settle!(attempt, { work, step, base }), false)
    assert.notDeepEqual(marked(attempt), [], 'the Attempt still runs there')
    s.faults({ fetch: ['down'] })
    let left: Awaited<ReturnType<NonNullable<typeof next.settle>>> = false
    for (const end = Date.now() + 120_000; left === false && Date.now() < end;) left = await next.settle!(attempt, { work, step, base })
    assert.ok(typeof left === 'object', 'the Attempt was not settled')
    assert.match(left.reason!, /^it ran on the machine other: cancelled/)
    assert.ok(left.change, left.reason)
    assert.equal(show(s.repo, left, 'half.txt'), 'interrupted edit\n')
    assert.equal(ref(s.repo, `refs/system/attempts/${attempt}`), left.change!.commit)
    assert.deepEqual([marked(attempt), s.left(), existsSync(file(attempt))], [[], [], false])
    assert.equal(stderr.split('\n').filter((line) => line.includes(`${attempt} of an earlier Host waits`)).length, 1)
    // A Host that ended between the removal there and its record asks again, and finds the change here.
    writeFileSync(file(attempt), JSON.stringify({ name: 'other', ssh: s.entry.ssh, checkout, node: process.execPath }))
    assert.deepEqual(await next.settle!(attempt, { work, step, base }), { change: left.change })

    const near = await site(t)
    const { request, run, stopper } = await hang(near)
    stopper.abort()
    const result = await run
    assert.ok(result.change, result.reason)
    assert.deepEqual([result.status, show(near.repo, result, 'half.txt'), marked(request.attempt), near.left(), existsSync(file(request.attempt))], ['cancelled', 'interrupted edit\n', [], [], false], result.reason)
  })

  test('refuses a change that is not one commit on the base and a result that is no answer, and leaves both there', async (t) => {
    const s = await site(t)
    const request = await s.request({ mode: 'edit' })
    const clone = join(scratch(t), 'clone')
    git(s.repo, 'clone', '--quiet', s.repo, clone)
    for (const text of ['one', 'two']) {
      writeFileSync(join(clone, 'README.md'), text)
      git(clone, '-c', 'user.name=T', '-c', 'user.email=t@localhost', 'commit', '--quiet', '-am', text)
    }
    const [commit, tree] = git(clone, 'rev-parse', 'HEAD', 'HEAD^{tree}').trim().split('\n') as [string, string]
    git(clone, 'bundle', 'create', '--quiet', join(clone, 'two'), 'HEAD', `^${request.base.commit}`)
    s.faults({ fetch: { patch: { bundle: readFileSync(join(clone, 'two'), 'base64'), result: { change: { commit, tree } } } } })
    const result = await s.worker.run(request)
    assert.deepEqual([result.status, result.change], ['failed', undefined])
    assert.equal(result.reason, `the change ${commit} from the machine other is refused: it is not one commit on the base ${request.base.commit}`)
    assert.deepEqual([s.asked('remove'), ref(s.repo, `refs/system/attempts/${request.attempt}`), ref(s.repo, `refs/system/artifacts/${commit}`)], [0, '', ''])

    s.faults({ fetch: { answer: '{"refused":"the disk is full"}' } })
    const unread = await s.request({ mode: 'edit' })
    const none = await s.worker.run(unread)
    assert.deepEqual([none.status, none.reason, s.asked('remove'), existsSync(file(unread.attempt))], ['failed', 'the result of the machine other could not be taken: it refused fetch: the disk is full', 0, false])
  })
})

test('a mistake in the machines of the claude-code row is refused with the name of the field', () => {
  const account = { ref: 'claude-code/1', tokenRef: 'TOKEN' }
  const entry = { name: 'other', ssh: 'workers@nowhere', checkout, node: process.execPath, repositories: ['/repo'] }
  const bad: [object, RegExp][] = [
    [{ accounts: [{ ...account, machine: 'another' }], machines: [entry] }, /the Account claude-code\/1 names the machine another, which machines does not list\s+→ at accounts\[0\]\.machine/],
    [{ machines: [entry, entry] }, /must have distinct names\s+→ at machines/],
    [{ machines: [{ ...entry, repositories: [] }] }, /at machines\[0\]\.repositories/],
    [{ machines: [{ ...entry, repositories: undefined }] }, /at machines\[0\]\.repositories/],
    [{ machines: [{ ...entry, sandbox: true }] }, /sandbox/],
  ]
  for (const [config, message] of bad) assert.throws(() => claudeCodeWorkers(config, { platform: 'linux' } as Deps), message)
  assert.throws(() => claudeCodeWorkers({ machines: [entry] }, { platform: 'darwin' } as Deps), /macOS\s+→ at machines/)
  assert.equal(claudeCodeWorkers({ machines: [entry] }, { platform: 'linux' } as Deps).length, 1, 'an entry that no Account names is allowed')
})
