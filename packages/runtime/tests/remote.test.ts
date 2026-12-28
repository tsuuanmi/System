/**
 * An Account whose Attempts run on another machine: the row on one side, the real program (`bin/worker-machine.ts`) in
 * another home of this machine on the other, called through the stand-in for `ssh`, with the stand-in for the CLI, real git
 * repositories and real processes.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { after, before, describe, mock, test, type TestContext } from 'node:test'
import { captureTree } from '@system/git'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { WorkerRequest, WorkerResult } from '@system/work'
import { claudeCodeWorkers, type Deps } from '../src/claude-code.ts'
import { TEXT_BYTES } from '../src/machine-protocol.ts'
import { bootTree, fakeClaude, git, holding, makeRepo, makeRequest, marked, scratch, shortRoot, told, until } from './support/index.ts'

const checkout = resolve(import.meta.dirname, '..', '..', '..')
const LINUX = { timeout: 500_000, concurrency: 4, skip: process.platform !== 'linux' && 'Attempts on another machine need Linux' }
/** What the program says of a bundle that it could not make. */
const NOT_NOW = { answer: JSON.stringify({ refused: `the change ${'a'.repeat(40)} cannot be sent now: git was killed` }) }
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
    const host = `host-${++count}-${RUN}`
    /** Ends what the test left. It is registered first, so it runs while the directories below are still there. */
    let leftOver = async () => {}
    t.after(() => leftOver())
    const dir = scratch(t, 'system-elsewhere-', '/var/tmp')
    const [home, out, hostRoot] = ['home', 'out', 'host'].map((name) => join(dir, name)) as [string, string, string]
    for (const made of [home, out]) mkdirSync(made)
    const root = shortRoot(t)
    const repo = makeRepo(t)
    const link = join(dir, 'link')
    symlinkSync(repo, link)
    const token = `token-${randomBytes(16).toString('hex')}`
    const log = join(bin, `${host}.log`)
    /** What goes wrong from now on, the home that the address leads to, and the command that makes it another machine; the calls are counted anew. */
    const faults = (planned: object = {}, leadsTo = home, within: string[] = []) => {
      rmSync(log, { force: true })
      writeFileSync(join(bin, `${host}.json`), JSON.stringify({ home: leadsTo, faults: planned, within }))
    }
    faults()
    const entry = { name: 'other', ssh: `checks@${host}`, checkout, node: process.execPath, repositories: [link], command: fakeClaude, root, ...over.entry }
    const deps = { subprocess, credentials: { resolve: async (ref: unknown) => (String(ref) === 'NONE' ? undefined : { value: token }) }, clocks: { askMs: 50, askMostMs: 200, lookMostMs: 200, removeMs: 60_000, ...over.clocks } }
    const runs: Promise<WorkerResult>[] = []
    const testOver = new AbortController()
    /** The Worker of a row. A run of it that the test has not awaited ends with the test, as with a Host that stops. */
    const workerOf = (row: object = {}, account: object = {}, clocks: Deps['clocks'] = {}) => {
      const worker = claudeCodeWorkers({ command: fakeClaude, root: hostRoot, accounts: [{ ref: 'claude-code/1', tokenRef: 'TOKEN', configDir: join(dir, 'login'), machine: entry.name, ...account }], machines: [entry], ...over.row, ...row }, { ...deps, clocks: { ...deps.clocks, ...clocks } })[0]!
      return {
        ...worker,
        run(request: WorkerRequest) {
          const run = worker.run({ ...request, signal: AbortSignal.any([request.signal, testOver.signal]) })
          runs.push(run)
          return run
        },
      }
    }
    const attempts: string[] = []
    const kill = (pids: number[]) => {
      for (const pid of pids) try { process.kill(pid, 'SIGKILL') } catch { /* The end of one ends others. */ }
    }
    /** The calls of `ssh` to this machine that have not ended. */
    const calling = () => holding('cmdline', entry.ssh)
    leftOver = async () => {
      // The machine takes the stop of each run, and a call that hangs is ended here: no signal ends that of a removal.
      faults()
      testOver.abort()
      kill(calling())
      await Promise.allSettled(runs)
      await until(() => {
        const pids = [...calling(), ...attempts.flatMap(marked)]
        kill(pids)
        return pids.length === 0
      }, 'the end of what the test left')
    }
    const ran = join(out, 'ran')
    const kept = join(home, '.system-workers')
    const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as { request: string; config?: object }) : [])
    return {
      dir, home, root, out, repo, token, entry, faults, workerOf, kept, calls, worker: workerOf(),
      /** A request whose CLI leaves a line with its `HOME` for each run. */
      async request(plan: object, more: Partial<WorkerRequest> = {}) {
        const attempt = `w-${RUN}.implement.${++count}`
        attempts.push(attempt)
        return { ...await makeRequest(repo), ...told({ says: ['sh', '-c', `echo $HOME >> ${ran}`], ...plan }), attempt, ...more } as WorkerRequest & { base: NonNullable<WorkerRequest['base']> }
      },
      /** Where the CLI ran, an entry for each run. */
      ran: () => (existsSync(ran) ? readFileSync(ran, 'utf8').split('\n').slice(0, -1).map((line) => (line === home ? 'there' : 'here')) : []),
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
    // This gives no filter.
    writeFileSync(join(files, '.gitattributes'), '# *.bin filter=lfs\n')
    const { commit: half } = await captureTree(s.repo, files, request.base.commit, 'earlier')
    const further = await s.request({ mode: 'write', files: { 'rest.txt': 'rest\n' } }, { kept: half })
    // An Attempt of a store that was restored had the same ID.
    git(s.repo, 'update-ref', `refs/system/attempts/${further.attempt}`, commit)
    const goesOn = await s.worker.run(further)
    assert.equal(ref(s.repo, `refs/system/earlier/${further.attempt}`), commit)
    assert.deepEqual([goesOn.status, show(s.repo, goesOn, 'half.txt'), show(s.repo, goesOn, 'rest.txt')], ['succeeded', 'half\n', 'rest\n'], firstLine(goesOn))
    const { check: _, ...reads } = await s.request({ mode: 'text', read: 'README.md' }, { produces: 'text' })
    const text = await s.worker.run(reads)
    assert.deepEqual([text.status, text.text, text.change, s.ran()], ['succeeded', 'original\n', undefined, ['there', 'there', 'there']], `${firstLine(goesOn)} ${firstLine(text)}`)
    assert.equal(s.asked('remove'), 2)
    assert.deepEqual(s.left().filter((name) => name !== request.attempt), [], 'something of an Attempt is left there')
    assert.equal(s.leaks(), '', 'the token is in a file after a run')
  })

  test('runs a step here when its repository is not listed, the Account has no token, or the machine cannot take it, and says why', async (t) => {
    const s = await site(t)
    const unlisted = await s.request({ mode: 'edit' }, { base: (await makeRequest(makeRepo(t))).base })
    const plain = await s.worker.run(unlisted)
    assert.deepEqual([plain.status, plain.log!.startsWith('{'), s.calls()], ['succeeded', true, []])
    const signedOut = await s.workerOf({}, { tokenRef: 'NONE' }).run(await s.request({ mode: 'edit' }))
    assert.deepEqual([signedOut.status, s.calls()], ['failed', []])
    assert.match(signedOut.reason!, /NONE/)
    const faults: [string, object, string][] = [
      ['off', { hello: 'down' }, 'it could not be reached'],
      ['another protocol', { hello: { patch: { protocol: 99 } } }, 'it speaks protocol 99, and this Host 5'],
      ['the protocol of before', { hello: { patch: { protocol: 4 } } }, 'it speaks protocol 4, and this Host 5'],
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
    // The files behind the pointers of Git LFS are no objects of git. The commit an Attempt goes on from can be the one that has them.
    s.faults()
    const files = join(scratch(t), 'files')
    git(s.repo, 'worktree', 'add', '--quiet', '--detach', files)
    mkdirSync(join(files, 'data'))
    git(s.repo, 'config', 'color.ui', 'always')
    const { base } = await s.request({ mode: 'edit' })
    for (const attributes of ['.gitattributes', 'data/.gitattributes']) {
      writeFileSync(join(files, attributes), '# large files\n*.bin filter=lfs diff=lfs merge=lfs -text\n')
      const { commit: kept } = await captureTree(s.repo, files, base.commit, `earlier-${count}`)
      rmSync(join(files, attributes))
      const large = await s.worker.run(await s.request({ mode: 'edit' }, { kept }))
      assert.deepEqual([large.status, firstLine(large), s.ran().at(-1), s.calls()], ['succeeded', `[${here}the files of Git LFS, which ${attributes} names, would not come back from there]`, 'here', []])
    }
    assert.ok(!existsSync(join(s.kept, 'repositories')), 'something of the repository was sent')
    assert.equal(s.leaks(), '', 'the token is in a file after a refused start')
  })

  test('goes to the first machine of its Account with a free place, passes over one that is full, away, unable or refuses the start, and else runs here', async (t) => {
    const one = await site(t, { entry: { name: 'one', attempts: 1 } })
    const two = await site(t, { entry: { name: 'two', attempts: 2, repositories: [one.repo] } })
    // The order is that of the Account.
    const machines = [two.entry, one.entry]
    const names = ['one', 'two']
    // Two Accounts, as the places are those of the machine.
    const workers = [1, 2].map((number) => one.workerOf({ machines }, { ref: `claude-code/${number}`, configDir: join(one.dir, `login-${number}`), machine: names }))
    const full = (name: string, places: number) => `the machine ${name} did not take it: all its places (${places}) are taken`
    const release = join(one.out, 'release')
    const waits = { mode: 'write', files: { 'new.txt': 'new\n' } }
    const running: Promise<WorkerResult>[] = []
    // Two at once: a place is taken from the choice on, before anything is written down. Then two that find what these wrote.
    for (const _ of [1, 2]) {
      const requests = await Promise.all([1, 2].map(() => one.request({ ...waits, until: release })))
      running.push(...requests.map((request, index) => workers[index]!.run(request)))
      await until(() => one.ran().length === running.length, 'the start of both')
    }
    assert.deepEqual([one.asked('hello'), two.asked('hello')], [1, 2], 'a full machine was asked')
    writeFileSync(release, '')
    assert.deepEqual((await Promise.all(running)).map(firstLine), [
      '[this Attempt ran on the machine one]',
      `[this Attempt ran on the machine two, because ${full('one', 1)}]`,
      `[this Attempt ran on the machine two, because ${full('one', 1)}]`,
      `[this Attempt ran on the Host's machine, because ${full('one', 1)}; ${full('two', 2)}]`,
    ])

    const next = async () => {
      const result = await workers[0]!.run(await one.request({ mode: 'edit' }))
      assert.equal(result.status, 'succeeded', result.reason)
      return firstLine(result)
    }
    // One that was passed over keeps no place, or the next would find it full.
    const passed: [object, string][] = [
      [{ hello: 'down' }, 'it could not be reached'],
      [{ hello: { patch: { unable: 'no namespace' } } }, 'it cannot run an Attempt: no namespace'],
      [{ start: { answer: '{"refused":"the disk is full"}' } }, 'it refused start: the disk is full'],
    ]
    for (const [planned, why] of passed) {
      one.faults(planned)
      assert.equal(await next(), `[this Attempt ran on the machine two, because the machine one did not take it: ${why}]`)
    }
    one.faults({ hello: 'down' })
    two.faults({ hello: 'down' })
    assert.equal(await next(), "[this Attempt ran on the Host's machine, because the machine one did not take it: it could not be reached; the machine two did not take it: it could not be reached]")

    // Cancelled while the first machine is asked, and before any is: no other is asked, and the log names none and no run on the Host's machine.
    one.faults({ hello: 'hang' })
    two.faults()
    const stopper = new AbortController()
    const cut = workers[0]!.run(await one.request({ mode: 'edit' }, { signal: stopper.signal }))
    await until(() => one.asked('hello') === 1, 'the question')
    stopper.abort()
    const early = new AbortController()
    const never = workers[0]!.run(await one.request({ mode: 'edit' }, { signal: early.signal }))
    early.abort()
    for (const { status, log } of await Promise.all([cut, never])) assert.deepEqual([status, log ?? ''], ['cancelled', ''])
    assert.deepEqual([one.asked('hello'), two.calls()], [1, []])

    // What an earlier Host wrote down fills the three places of `two`: its entry had another name then, or another address, and what cannot be read can be there.
    const at = { name: 'two', ssh: two.entry.ssh, checkout, node: process.execPath, id: 'x' }
    const files = [JSON.stringify({ ...at, name: 'before' }), JSON.stringify({ ...at, ssh: 'before' }), 'no JSON'].map((text) => {
      const path = file(`w-${RUN}.implement.${++count}`)
      writeFileSync(path, text)
      return path
    })
    const later = one.workerOf({ machines: [{ ...two.entry, attempts: 3 }] }, { machine: 'two' })
    const beside = await later.run(await one.request({ mode: 'edit' }))
    assert.equal(firstLine(beside), `[this Attempt ran on the Host's machine, because ${full('two', 3)}]`)
    for (const path of files) rmSync(path)
    assert.deepEqual([one.left(), two.left()], [[], []])
  })

  test('runs an Attempt with needs only on a machine that offers them all, or here where the Host does; starts none while those are full or away, and says so until one can take it', async (t) => {
    const plain = await site(t, { entry: { name: 'plain', offers: ['big-disk'] } })
    const gpu = await site(t, { entry: { name: 'gpu', attempts: 1, offers: ['big-disk', 'gpu'], repositories: [plain.repo, '/other'] } })
    const worker = plain.workerOf({ machines: [plain.entry, gpu.entry] }, { machine: ['plain', 'gpu'] })
    const words = ['gpu']
    const run = async (needs: object, plan: object = { mode: 'edit' }) => worker.run(await plain.request(plan, { needs } as Partial<WorkerRequest>))
    assert.equal(firstLine(await run({ words, host: false })), '[this Attempt ran on the machine gpu]')
    assert.deepEqual([plain.calls(), plain.ran()], [[], ['here']], 'the machine without it was not asked')
    assert.deepEqual([worker.place!(words, plain.repo), worker.place!(['gpu', 'macos'], plain.repo), worker.place!(words, '/another')], [{}, undefined, undefined])

    const release = join(plain.out, 'release')
    const taken = run({ words, host: false }, { mode: 'write', files: { 'new.txt': 'new\n' }, until: release })
    await until(() => plain.ran().length === 2, 'the start of the first')
    assert.deepEqual(worker.place!(words, plain.repo), { waits: 'every place there is taken' })
    const second = await run({ words, host: false })
    assert.deepEqual([second.status, second.unplaced, second.unavailable], ['failed', true, undefined], second.reason)
    assert.equal(firstLine(await run({ words, host: true })), "[this Attempt ran on the Host's machine, because the machine gpu did not take it: all its places (1) are taken]")
    // One machine that refuses the start does not end what the full one can still take.
    const bad = await site(t, { entry: { name: 'bad', offers: words, repositories: [plain.repo] } })
    bad.faults({ start: { answer: '{"refused":"the disk is full"}' } })
    const both = plain.workerOf({ machines: [bad.entry, gpu.entry] }, { machine: ['bad', 'gpu'] })
    const mixed = await both.run(await plain.request({ mode: 'edit' }, { needs: { words, host: false } }))
    assert.deepEqual([mixed.status, mixed.unplaced], ['failed', true], mixed.reason)
    assert.match(both.place!(words, plain.repo)!.waits!, /it refused start: the disk is full; every place there is taken$/)
    await until(() => both.place!(words, plain.repo)?.waits === undefined, 'another try there')
    writeFileSync(release, '')
    assert.equal((await taken).status, 'succeeded')

    const before = plain.ran().length
    for (const [planned, why] of [[{ hello: 'down' }, 'it could not be reached'], [{ hello: { patch: { unable: 'no namespace' } } }, 'it cannot run an Attempt: no namespace']] as const) {
      gpu.faults(planned)
      const away = await run({ words, host: false })
      assert.deepEqual([away.status, away.unplaced], ['failed', true], away.reason)
      assert.deepEqual([worker.place!(words, plain.repo), worker.place!(words, '/other')], [{ waits: why }, {}], 'the answer was for one repository')
      // While somebody waits the machine is asked again, and is there again once it answers.
      await until(() => { worker.place!(words, plain.repo); return gpu.asked('hello') > 2 }, 'another question')
      assert.deepEqual(worker.place!(words, plain.repo), { waits: why })
      gpu.faults()
      await until(() => worker.place!(words, plain.repo)?.waits === undefined, 'the machine')
    }
    // Not a machine that is away: waiting would ask it without an end.
    gpu.faults({ start: { answer: '{"refused":"the disk is full"}' } })
    const refused = await run({ words, host: false })
    assert.deepEqual([refused.status, refused.unplaced], ['failed', undefined])
    assert.match(refused.reason!, /it refused start: the disk is full/)
    gpu.faults()
    const unsigned = plain.workerOf({ machines: [gpu.entry] }, { machine: 'gpu', tokenRef: 'NONE' })
    const { unavailable, reason } = await unsigned.run(await plain.request({ mode: 'edit' }, { needs: { words, host: false } }))
    assert.deepEqual([unavailable, reason], ['signed-out', 'the credential NONE of the Account claude-code/1 is not set, so no machine that meets the needs of the Work gets its Attempt'], 'it is not given to the Host, where a login could be set by then')
    assert.equal(plain.ran().length, before, 'nothing ran elsewhere instead')
  })

  test('sends nothing to a machine that its Account does not name or that does not list its repository', async (t) => {
    const named = await site(t, { entry: { name: 'named' } })
    const unlisted = await site(t, { entry: { name: 'unlisted' } })
    const unnamed = await site(t, { entry: { name: 'unnamed', repositories: [named.repo] } })
    const machines = [unnamed.entry, unlisted.entry, named.entry]
    const run = async (machine: unknown) => firstLine(await named.workerOf({ machines }, { machine }).run(await named.request({ mode: 'edit' })))
    assert.equal(await run(['unlisted', 'named']), '[this Attempt ran on the machine named]')
    named.faults({ hello: 'down' })
    assert.equal(await run(['unlisted', 'named']), "[this Attempt ran on the Host's machine, because the machine named did not take it: it could not be reached]")
    for (const none of [['unlisted'], [], undefined]) assert.match((await run(none))!, /^\{/)
    assert.deepEqual([unlisted.calls(), unnamed.calls()], [[], []])
  })

  test('waits for the machine through lost calls, lost answers and a change it cannot give yet, runs the CLI once and says once for what it waits', async (t) => {
    const s = await site(t, { entry: { name: 'lossy' }, clocks: { callMs: 15_000 } })
    s.faults({ start: ['lost', 'down', { answer: '{"refused":"another call for Attempt a is still under way"}' }], status: [null, null, null, null, 'hang', 'down', 'down', 'lost'], fetch: ['lost', 'down', ...Array(5).fill({ answer: 'no program of System' }), NOT_NOW, { patch: { bundle: 'AAAA' } }] })
    const release = join(s.out, 'release')
    const request = await s.request({ mode: 'write', until: release, files: { 'new.txt': 'new\n' } })
    const run = s.worker.run(request)
    await until(() => s.asked('status') > 8, 'the answers of the machine')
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
    const blocked = await s.worker.run(await s.request({ mode: 'apierror', message: 'Your account has been suspended.', apiStatus: 403 }))
    assert.deepEqual([blocked.unavailable, blocked.blocked], ['signed-out', undefined], 'a block that is said there is a sign-out here')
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
    assert.deepEqual([late.status, late.change], ['cancelled', undefined], firstLine(late))
    assert.match(late.reason!, /the machine other did not say in time that the Attempt ended there, so it is asked again$/)

    // The next Host, whose settings name no machine any more.
    const next = s.workerOf({ machines: [] }, { machine: undefined })
    const { attempt, work, step, base } = away.request
    const record = readFileSync(file(attempt))
    s.faults({ stop: 'down' })
    for (const _ of [1, 2]) assert.equal(await next.settle!(attempt, { work, step, base }), false)
    assert.notDeepEqual(marked(attempt), [], 'the Attempt still runs there')
    s.faults({ fetch: ['down', NOT_NOW, NOT_NOW] })
    let left: Awaited<ReturnType<NonNullable<typeof next.settle>>> = false
    for (const end = Date.now() + 120_000; left === false && Date.now() < end;) left = await next.settle!(attempt, { work, step, base })
    assert.ok(typeof left === 'object', 'the Attempt was not settled')
    assert.match(left.reason!, /^it ran on the machine other: cancelled/)
    assert.ok(left.change, left.reason)
    assert.equal(show(s.repo, left, 'half.txt'), 'interrupted edit\n')
    assert.equal(ref(s.repo, `refs/system/attempts/${attempt}`), left.change!.commit)
    assert.deepEqual([marked(attempt), s.left(), existsSync(file(attempt))], [[], [], false])
    assert.equal(stderr.split('\n').filter((line) => line.includes(`${attempt} waits for its machine`)).length, 1)
    // A Host that ended between the removal there and its record asks again, and finds the change here.
    writeFileSync(file(attempt), record)
    assert.deepEqual(await next.settle!(attempt, { work, step, base }), { change: left.change })
    // Also after an answer of `run`, the reason of what could not be brought is given.
    const large = `the change ${'a'.repeat(40)} cannot be sent: it needs 99 bytes, and the answer of another machine takes at most 9`
    writeFileSync(file(attempt), record)
    s.faults({ status: { answer: JSON.stringify({ state: 'done' }) }, fetch: { answer: JSON.stringify({ result: { status: 'cancelled', reason: large } }) } })
    assert.deepEqual(await next.settle!(attempt, { work, step, base, answered: true }), { reason: `it ran on the machine other: ${large}` })

    // As long as a loaded machine needs.
    const near = await site(t, { clocks: { partingMs: 120_000, callMs: 600_000 } })
    const { request, run, stopper } = await hang(near)
    stopper.abort()
    const result = await run
    assert.ok(result.change, result.reason)
    assert.deepEqual([result.status, show(near.repo, result, 'half.txt'), marked(request.attempt), near.left(), existsSync(file(request.attempt))], ['cancelled', 'interrupted edit\n', [], [], false], result.reason)

    // The time that a long bundle is given to be sent holds up no stop.
    writeFileSync(join(near.repo, 'long'), randomBytes(4 * 1024 * 1024))
    git(near.repo, 'add', '--all')
    git(near.repo, 'commit', '--quiet', '-m', 'long')
    near.faults({ start: 'hang' })
    const sending = new AbortController()
    const long = await near.request({ mode: 'edit' }, { signal: sending.signal })
    const cut = near.worker.run(long)
    await until(() => near.asked('start') === 1, 'the sending')
    sending.abort()
    let ended: WorkerResult | undefined
    void cut.then((result) => (ended = result))
    await until(() => ended !== undefined, 'the end of the sending')
    assert.deepEqual([ended!.status, ended!.reason], ['cancelled', 'cancelled before anything was started on the machine other'])
    assert.deepEqual([near.ran(), near.left(), holding('cmdline', near.entry.ssh), existsSync(file(long.attempt))], [['there'], [], [], false])
  })

  test('is begun, watched and fetched only by the machine it went to while the address leads to another one, which gets no token, and is settled under its old address and a new one', async (t) => {
    const s = await site(t)
    const another = await site(t)
    // Each of the two has its own files at the one path that the row names.
    const root = join(s.dir, 'root')
    const leadsTo = (to: typeof s, planned: object = {}) => {
      rmSync(root, { force: true })
      symlinkSync(to.root, root)
      s.faults(planned, to.home)
    }
    s.entry.root = root
    const release = join(s.out, 'release')
    const request = await s.request({ mode: 'write', until: release, files: { 'new.txt': 'new\n' } })
    // The answer to `start` is lost, and then the address leads to another machine.
    leadsTo(s, { start: 'lost', status: 'down' })
    const run = s.workerOf().run(request)
    await until(() => s.ran().length === 1, 'the start of the CLI')
    leadsTo(another)
    await until(() => s.calls().length > 5, 'the answers of the other machine')
    assert.deepEqual(s.ran(), ['there'], 'the CLI ran on the other machine')
    assert.deepEqual([s.asked('start'), existsSync(another.kept)], [0, false], 'the token went to the other machine')
    // The same while it runs, and while its result is fetched.
    leadsTo(s)
    await until(() => s.asked('start') === 1 && s.asked('status') > 2, 'the look at the machine')
    leadsTo(another)
    await until(() => s.asked('status') > 3, 'the answers of the other machine')
    s.faults({ fetch: 'down' })
    writeFileSync(release, '')
    await until(() => s.asked('fetch') > 0, 'the end of the Attempt')
    leadsTo(another)
    await until(() => s.calls().length > 9, 'the answers of the other machine')
    leadsTo(s)
    const result = await run
    assert.deepEqual([result.status, s.ran()], ['succeeded', ['there']], result.reason)
    assert.equal(show(s.repo, result, 'new.txt'), 'new\n')

    /** An Attempt that runs there while its Host is gone: that Host stopped before it had an answer. */
    const orphan = async () => {
      const pids = join(s.out, `pids-${++count}`)
      const stopper = new AbortController()
      const request = await s.request({ mode: 'hang', pids }, { signal: stopper.signal })
      const { attempt, work, step, base } = request
      const went = s.workerOf({}, {}, { partingMs: 1 }).run(request)
      await until(() => existsSync(pids), 'the start of the CLI')
      s.faults({ stop: 'down', status: 'down' })
      stopper.abort()
      const { change, log } = await went
      assert.equal(change, undefined, log)
      return { attempt, ended: { work, step, base } }
    }
    const settled = async (row: object, { attempt, ended }: Awaited<ReturnType<typeof orphan>>) => {
      const next = s.workerOf(row)
      for (const end = Date.now() + 120_000; Date.now() < end; await new Promise((wake) => setTimeout(wake, 50))) {
        const left = await next.settle!(attempt, ended)
        if (typeof left === 'object') return show(s.repo, left, 'half.txt')
      }
      return 'not settled'
    }
    const moved = { machines: [{ ...s.entry, ssh: another.entry.ssh }] }

    const first = await orphan()
    const record = readFileSync(file(first.attempt))
    // The entry names another machine now, which holds nothing of the Attempt, and the old address is silent or leads there too.
    assert.equal(await s.workerOf(moved).settle!(first.attempt, first.ended), false)
    leadsTo(another)
    for (const row of [moved, {}]) assert.equal(await s.workerOf(row).settle!(first.attempt, first.ended), false)
    assert.notDeepEqual(marked(first.attempt), [], 'the Attempt still runs there')
    leadsTo(s)
    assert.equal(await settled(moved, first), 'interrupted edit\n')

    const second = await orphan()
    another.faults({}, s.home)
    assert.equal(await settled(moved, second), 'interrupted edit\n')
    assert.deepEqual([s.left(), marked(first.attempt), marked(second.attempt)], [[], [], []])
    // Nothing had begun, which that machine says under its new address.
    const never = await s.request({ mode: 'edit' })
    writeFileSync(file(never.attempt), record)
    s.faults({ stop: 'down' })
    assert.notEqual(await s.workerOf(moved).settle!(never.attempt, never), false)
    assert.ok(!existsSync(file(never.attempt)))
    // The machine went down before it kept what was asked: its refusals end the settlement, though not the first.
    mkdirSync(join(s.kept, 'attempts', never.attempt))
    writeFileSync(file(never.attempt), record)
    // Both addresses lead there, and a round asks once.
    s.faults()
    another.faults({}, s.home)
    const next = s.workerOf(moved, {}, { fetches: 2 })
    let left = await next.settle!(never.attempt, never)
    assert.equal(left, false)
    for (const end = Date.now() + 120_000; left === false && Date.now() < end; await new Promise((wake) => setTimeout(wake, 50))) left = await next.settle!(never.attempt, never)
    assert.match((left as { reason: string }).reason, /could not be taken: it refused fetch: no runner of Attempt \S+ has begun/)
    assert.deepEqual([another.asked('fetch'), s.asked('fetch'), existsSync(file(never.attempt)), existsSync(join(s.kept, 'attempts', never.attempt))], [2, 0, false, true])
  })

  test('goes on, and gives its result, while the address leads to another machine that shares the home', async (t) => {
    const s = await site(t)
    const release = join(s.out, 'release')
    const request = await s.request({ mode: 'write', until: release, files: { 'new.txt': 'new\n' } })
    const run = s.worker.run(request)
    await until(() => s.ran().length === 1, 'the start of the CLI')
    const machineId = join(s.dir, 'machine-id')
    writeFileSync(machineId, `${randomBytes(16).toString('hex')}\n`)
    s.faults({}, s.home, ['bwrap', '--dev-bind', '/', '/', '--ro-bind', machineId, '/etc/machine-id', '--unshare-pid', '--proc', '/proc', '--'])
    await until(() => s.calls().length > 3, 'the answers of the other machine')
    assert.deepEqual(new Set(s.calls().map((call) => call.request)), new Set(['status']), 'the other machine answered for the Attempt')
    s.faults()
    writeFileSync(release, '')
    const result = await run
    assert.deepEqual([result.status, s.ran()], ['succeeded', ['there']], result.reason)
    assert.equal(show(s.repo, result, 'new.txt'), 'new\n')
  })

  test('ends the git that takes its change when the Host stops', async (t) => {
    const s = await site(t, { clocks: { partingMs: 3_000 } })
    const [real, hold, held] = [spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(), join(s.out, 'hold'), join(s.out, 'held')]
    // Found before the real one by the Host alone, as the other machine has another PATH. The other tests run at the same time with it: it holds only a git of this repository, and it stays.
    writeFileSync(join(bin, 'git.new'), `#!/bin/sh\n[ -e '${hold}' ] && case "$*" in *'${s.repo}'*"$(cat '${hold}')"*) echo $$ > '${held}'; exec sleep 600;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 })
    renameSync(join(bin, 'git.new'), join(bin, 'git'))
    // The first git that reads the repository, and the last one, that writes the ref of the Attempt.
    for (const [index, command] of ['fetch --quiet', 'update-ref refs/system/attempts/'].entries()) {
      const release = join(s.out, `release-${index}`)
      const stopper = new AbortController()
      const request = await s.request({ mode: 'write', until: release, files: { 'new.txt': 'new\n' } }, { signal: stopper.signal })
      let result: WorkerResult | undefined
      void s.worker.run(request).then((ended) => (result = ended))
      await until(() => s.ran().length === index + 1, 'the start of the CLI')
      writeFileSync(hold, command)
      writeFileSync(release, '')
      await until(() => existsSync(held) && readFileSync(held, 'utf8') !== '', 'the git that waits')
      const pid = Number(readFileSync(held, 'utf8'))
      t.after(() => { if (holding('cmdline', 'sleep').includes(pid)) process.kill(pid, 'SIGKILL') })
      stopper.abort()
      await until(() => result !== undefined, 'the end of the Attempt')
      assert.match(result!.reason!, /did not say in time/)
      await until(() => !holding('cmdline', 'sleep').includes(pid), 'the end of git')
      for (const path of [hold, held]) rmSync(path)
    }
  })

  test('leaves the files of a change that could not be captured on the machine, names both in the reason, and removes nothing there', async (t) => {
    const s = await site(t)
    const request = await s.request({ mode: 'edit', says: ['git', 'symbolic-ref', 'HEAD', 'refs/heads/none'] })
    const result = await s.worker.run(request)
    const files = join(s.root, request.attempt, 'work')
    assert.deepEqual([result.status, result.change], ['failed', undefined])
    assert.ok(result.reason!.startsWith(`could not capture the change, its files stay on the machine other in ${files}: `), result.reason)
    assert.equal(readFileSync(join(files, 'new.txt'), 'utf8'), 'a new file\n')
    assert.deepEqual([s.asked('remove'), existsSync(file(request.attempt))], [0, false])

    // A result that no answer can hold, because a filter says so much, of a Worker whose own words name files that stay elsewhere.
    const loud = `git config filter.loud.clean 'head -c ${TEXT_BYTES} /dev/zero | tr "\\0" x >&2; exit 1'; git config filter.loud.required true; echo 'half.txt filter=loud' > .gitattributes`
    const wordy = await s.request({ mode: 'blocked', reason: 'could not capture the change, its files stay in /elsewhere/work: a word', says: ['sh', '-c', loud] })
    const large = await s.worker.run(wordy)
    const place = join(s.root, wordy.attempt, 'work')
    assert.ok(large.reason!.startsWith(`could not capture the change, its files stay on the machine other in ${place}: git add `), large.reason!.slice(0, 300))
    assert.match(large.reason!, /; the result has \d+ bytes besides its log, [^;]*$/)
    assert.ok(large.reason!.length < 6_000, `${large.reason!.length} characters`)
    assert.equal(readFileSync(join(place, 'half.txt'), 'utf8'), 'half done\n')

    // The start is refused at length though the Attempt began, and the stop arrives once its capture has failed.
    const why = 'x'.repeat(600)
    s.faults({ start: { patch: { refused: why } }, stop: 'down' })
    const begun = await s.request({ mode: 'edit', says: ['git', 'symbolic-ref', 'HEAD', 'refs/heads/none'] })
    const running = s.worker.run(begun)
    await until(() => existsSync(join(s.kept, 'attempts', begun.attempt, 'result.json')), 'the end of the Attempt there')
    s.faults()
    const refused = await running
    assert.deepEqual([refused.status, refused.unavailable], ['failed', 'overloaded'])
    assert.match(refused.reason!, /^the start on the machine other failed: it refused start: x+…: could not capture the change, /)
    assert.ok(refused.reason!.includes(`its files stay on the machine other in ${join(s.root, begun.attempt, 'work')}: `), refused.reason)
  })

  test('takes the words of a Worker about files that stay for no more than words', async (t) => {
    const s = await site(t)
    const phrase = 'could not capture the change, its files stay in '
    // One is captured and names even its own directory. Of the other, which exits with an error, nothing is.
    for (const [exit, words] of [[0, (own: string) => `${phrase}${own}: a word`], [2, () => `${phrase}/elsewhere/work: a word`]] as const) {
      s.faults()
      const request = await s.request({})
      const reason = words(join(s.root, request.attempt, 'work'))
      const result = await s.worker.run({ ...request, ...told({ mode: 'blocked', reason, exit }) })
      assert.deepEqual([result.status, result.change !== undefined], ['failed', exit === 0], result.reason)
      assert.ok(result.reason!.includes(reason), result.reason)
      assert.deepEqual([s.asked('remove'), s.left()], [1, []])
    }
  })

  test('refuses a change that is not the one commit on the base that the answer names, moves no ref for what its bundle names, asks a bounded number of times for a result that is refused, and leaves there what it did not take', async (t) => {
    const s = await site(t)
    const clone = join(scratch(t), 'clone')
    git(s.repo, 'clone', '--quiet', s.repo, clone)
    for (const text of ['one', 'two']) {
      writeFileSync(join(clone, 'README.md'), text)
      git(clone, '-c', 'user.name=T', '-c', 'user.email=t@localhost', 'commit', '--quiet', '-am', text)
    }
    const [commit, tree] = git(clone, 'rev-parse', 'HEAD', 'HEAD^{tree}').trim().split('\n') as [string, string]
    git(clone, 'bundle', 'create', '--quiet', join(clone, 'two'), 'HEAD', 'HEAD~2..HEAD')
    const bundle = readFileSync(join(clone, 'two'), 'base64')
    git(clone, 'branch', 'one', 'HEAD~1')
    git(clone, 'bundle', 'create', '--quiet', join(clone, 'one'), 'one', '^HEAD~2')
    const one = git(clone, 'rev-parse', 'one').trim()
    git(clone, 'bundle', 'create', '--quiet', '--version=3', join(clone, 'filtered'), '--filter=blob:none', 'refs/heads/one', '^HEAD~2')
    const filtered = { result: { status: 'succeeded', change: { commit: one, tree: git(clone, 'rev-parse', 'one^{tree}').trim() } }, bundle: readFileSync(join(clone, 'filtered'), 'base64') }
    /** The bundle of `one` with other lines for its refs. */
    const headed = (...names: string[]) => Buffer.from(readFileSync(join(clone, 'one'), 'latin1').replace(`${one} refs/heads/one\n`, names.map((name) => `${one} ${name}\n`).join('')), 'latin1').toString('base64')
    git(s.repo, 'branch', 'stands')
    const branches = () => git(s.repo, 'for-each-ref', 'refs/heads')
    const stood = branches()
    const named = (sha: string) => ({ status: 'succeeded', change: { commit: sha, tree } })
    const large = `the change ${commit} cannot be sent: it needs 99 bytes, and the answer of another machine takes at most 9`
    const refused = (sha: string, why: string) => `the change ${sha} from the machine other is refused: ${why}`
    const cases: [object, string | ((base: string) => string), number][] = [
      [{ patch: { bundle, result: { change: { commit, tree } } } }, (base) => refused(commit, `it is not one commit on the base ${base}`), 1],
      [{ answer: JSON.stringify({ result: named(commit) }) }, refused(commit, 'it was not sent'), 1],
      [{ answer: JSON.stringify({ result: named('b'.repeat(40)), bundle }) }, refused('b'.repeat(40), 'its bundle holds another commit'), 1],
      [{ answer: JSON.stringify({ result: named(one), bundle: readFileSync(join(clone, 'one'), 'base64') }) }, refused(one, `its tree is not ${tree}`), 1],
      [{ answer: JSON.stringify(filtered) }, refused(one, 'its bundle has a filter, so content can be missing'), 1],
      // The commit arrives, whatever the names are.
      [{ answer: JSON.stringify({ result: named(one), bundle: headed('+refs/heads/x:refs/heads/stands', 'refs/heads/x') }) }, refused(one, `its tree is not ${tree}`), 1],
      [{ answer: JSON.stringify({ result: named(one), bundle: headed('--dry-run') }) }, refused(one, `its tree is not ${tree}`), 1],
      [{ answer: JSON.stringify({ result: { status: 'failed', reason: large } }) }, large, 1],
      [NOT_NOW, `the result of the machine other could not be taken: it refused fetch: ${JSON.parse(NOT_NOW.answer).refused}`, 6],
      [[...Array(5).fill({ patch: { bundle: 'AAAA' } }), NOT_NOW], `the result of the machine other could not be taken: it refused fetch: ${JSON.parse(NOT_NOW.answer).refused}`, 6],
    ]
    for (const [fetch, why, times] of cases) {
      s.faults({ fetch })
      const request = await s.request({ mode: 'edit' })
      const result = await s.worker.run(request)
      assert.deepEqual([result.status, result.change, result.reason], ['failed', undefined, typeof why === 'string' ? why : why(request.base.commit)])
      assert.deepEqual([s.asked('fetch'), s.asked('remove'), existsSync(file(request.attempt)), existsSync(join(s.kept, 'attempts', request.attempt, 'result.json'))], [times, 0, false, true], result.reason)
      assert.deepEqual([ref(s.repo, `refs/system/attempts/${request.attempt}`), ref(s.repo, `refs/system/artifacts/${commit}`), branches()], ['', '', stood])
    }
  })
})

test('a mistake in the machines of the claude-code row is refused with the name of the field', () => {
  const account = { ref: 'claude-code/1', tokenRef: 'TOKEN' }
  const entry = { name: 'other', ssh: 'workers@nowhere', checkout, node: process.execPath, repositories: ['/repo'] }
  const bad: [object, RegExp][] = [
    [{ accounts: [{ ...account, machine: 'another' }], machines: [entry] }, /the Account claude-code\/1 names the machine another, which machines does not list\s+→ at accounts\[0\]\.machine/],
    [{ accounts: [{ ...account, machine: ['other', 'another'] }], machines: [entry] }, /names the machine another, which machines does not list\s+→ at accounts\[0\]\.machine/],
    [{ machines: [{ ...entry, attempts: 0 }] }, /at machines\[0\]\.attempts/],
    [{ machines: [entry, entry] }, /must have distinct names\s+→ at machines/],
    [{ machines: [{ ...entry, repositories: [] }] }, /at machines\[0\]\.repositories/],
    [{ machines: [{ ...entry, repositories: undefined }] }, /at machines\[0\]\.repositories/],
    [{ machines: [{ ...entry, sandbox: true }] }, /sandbox/],
    [{ machines: [{ ...entry, offers: ['macos'] }] }, /leave macos out\s+→ at machines\[0\]\.offers\[0\]/],
  ]
  for (const [config, message] of bad) assert.throws(() => claudeCodeWorkers(config, { platform: 'linux' } as Deps), message)
  assert.throws(() => claudeCodeWorkers({ machines: [entry] }, { platform: 'darwin' } as Deps), /macOS\s+→ at machines/)
  assert.equal(claudeCodeWorkers({ machines: [entry] }, { platform: 'linux' } as Deps).length, 1, 'an entry that no Account names is allowed')
})
