/**
 * Checks on another machine: the real program (`bin/check-machine.ts`) in another home of this machine, called through
 * the stand-in for `ssh` of `@system/work`, with real git repositories and the real Check runner on both sides.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { once } from 'node:events'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { text } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { git, type GitTree } from '@system/git'
import type { Check, Checker, CheckRequest } from '@system/work'
import { soloFrom } from '../../work/tests/support/solo.ts'
import { apply, checkRunner } from '../src/checks.ts'
import { resolveBwrap } from '../src/contain.ts'
import { withMachines, type Machine } from '../src/remote.ts'
import { bootTree, makeRepo, type Tree } from './support/index.ts'

/** The environment and what is written to stderr are one for a process: the slowest tests have each their own. */
const it = soloFrom(import.meta.filename, 3)

const program = resolve(import.meta.dirname, '..', 'bin', 'check-machine.ts')
const checkout = resolve(import.meta.dirname, '..', '..', '..')

/** Where the stand-in for ssh is, first on the PATH of this process, with the plan and the log of each machine. */
const bin = mkdtempSync('/var/tmp/system-ssh-')
const path = process.env.PATH!
let tree: Tree
before(async () => {
  symlinkSync(resolve(import.meta.dirname, '..', '..', 'work', 'tests', 'fixtures', 'ssh.mjs'), join(bin, 'ssh'))
  process.env.PATH = `${bin}:${path}`
  tree = await bootTree()
})
after(async () => {
  await tree.dispose()
  rmSync(bin, { recursive: true, force: true })
})

/** For each request a fault of every call, or a list, one for each call in turn; `ssh.mjs` says which there are. */
type Faults = Record<string, unknown>
const check = (run: string, timeoutSeconds = 60): Check => ({ name: 'unit', run, timeoutSeconds })
let attempts = 0
/** Of this run of the tests alone: the end of an Attempt ends every process of the user that carries its ID. */
const RUN = randomInt(1e6, 1e7)
const request = (subject: GitTree, c: Check, more: Partial<CheckRequest> = {}): CheckRequest => ({
  work: 'w-1',
  attempt: `w-${RUN}.check.${++attempts}`,
  subject,
  check: c,
  signal: new AbortController().signal,
  ...more,
})

let hosts = 0
/** Another machine with a home of its own, that the stand-in for ssh leads to. */
function elsewhere(t: TestContext) {
  const dir = mkdtempSync('/var/tmp/system-elsewhere-')
  const home = join(dir, 'home')
  const host = `host-${++hosts}`
  const log = join(bin, `${host}.log`)
  /** What goes wrong from now on. The calls are counted anew. */
  const faults = (planned: Faults = {}) => {
    writeFileSync(log, '')
    // Replaced whole: a call that goes on reads it at any moment.
    writeFileSync(join(bin, `${host}.new`), JSON.stringify({ home, faults: planned }))
    renameSync(join(bin, `${host}.new`), join(bin, `${host}.json`))
  }
  faults()
  /** A line for each call that came through ssh. */
  const sent = () =>
    readFileSync(log, 'utf8')
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line) as { request: string; attempt?: string; options: string[]; sent: string[]; bundle?: string })
  const requests = () => sent().map((call) => call.request)
  mkdirSync(home)
  // The remote shell gets these paths in one command line.
  const odd = join(dir, "it's odd")
  mkdirSync(odd)
  symlinkSync(checkout, join(odd, 'System'))
  symlinkSync(process.execPath, join(odd, 'node'))
  const kept = join(home, '.system-checks')
  /** The processes of the Attempts there: they carry the mark of the other machine, and its home. */
  const marked = () =>
    readdirSync('/proc').filter((name) => {
      try {
        const env = /^\d+$/.test(name) ? readFileSync(`/proc/${name}/environ`, 'utf8').split('\0') : []
        return env.includes(`HOME=${home}`) && env.some((entry) => /^SYSTEM_ATTEMPT=[0-9a-f]{10}$/.test(entry))
      } catch {
        return false
      }
    })
  const killAll = () => {
    for (const pid of marked()) {
      try {
        process.kill(Number(pid), 'SIGKILL')
      } catch (error) {
        // The end of one ends others.
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
    }
  }
  t.after(() => {
    // A test that failed half way leaves nothing running either.
    killAll()
    spawnSync('/bin/chmod', ['-R', 'u+rwX', home])
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    machine: { ...machine, ssh: `checks@${host}`, checkout: join(odd, 'System'), node: join(odd, 'node') },
    home,
    dir,
    kept,
    marked,
    killAll,
    faults,
    sent,
    requests,
    /** How often `request` came through ssh. */
    calls: (request: string) => requests().filter((call) => call === request).length,
    /** The answer of the program, a process of its own as ssh starts it, with `env` in its environment. */
    async ask(question: object, env: Record<string, string> = {}): Promise<any> {
      const input = JSON.stringify(question)
      const child = spawn(process.execPath, [program], { env: { PATH: path, HOME: home, ...env }, timeout: 120_000, killSignal: 'SIGKILL' })
      child.stdin.end(input)
      const [answer, error, [status, signal]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'close')])
      assert.equal(status, 0, `${signal ?? status} at ${input.slice(0, 200)}: ${error}`)
      return JSON.parse(answer)
    },
    /** Nothing of any Attempt stays there: no directory, no worktree and no process. A result does not wait long for the removal, so it is asked for until it is done; `at once` where the caller had to wait for it. */
    async assertClean(when: string, how: 'at once' | 'in time' = 'in time') {
      const paths = (place: string) => (existsSync(join(kept, place)) ? readdirSync(join(kept, place)).map((name) => join(kept, place, name)) : [])
      const left = async () => [
        ...['attempts', 'tmp'].flatMap(paths),
        // Git can fail while a registration goes.
        ...(
          await Promise.all(
            paths('repositories').map((repository) =>
              git(repository, ['worktree', 'list']).then(
                (listed) => listed.trim().split('\n').slice(1),
                (error) => [String(error)],
              ),
            ),
          )
        ).flat(),
        ...marked().map((pid) => `process ${pid}`),
      ]
      let found = await left()
      for (const end = Date.now() + 120_000; how === 'in time' && found.length && Date.now() < end; found = await left()) await delay(50)
      assert.deepEqual(found, [], `${when}: something is left`)
    },
  }
}
/** What runs a Check on the other machine reads /proc. */
const LINUX = { skip: process.platform !== 'linux' && 'Checks on other machines need Linux' }
const machine = { name: 'other', ssh: 'checks@nowhere', checkout, node: process.execPath, checks: 1 }
async function until(done: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (const end = Date.now() + 120_000; !(await done()); await delay(50)) if (Date.now() > end) assert.fail(`${what} did not happen`)
}
/** The runner with the other machine before it, on short clocks where a test waits for one to run out. */
const runner = (machines: Machine[], clocks: Parameters<typeof withMachines>[2] = {}, env = {}) =>
  withMachines(checkRunner({ env }, { subprocess: tree.subprocess }), { machines, env }, { askMs: 50, askMostMs: 200, partingMs: 60_000, ...clocks })
/** What the `checks` row registers for `config`. */
function row(config: object): Checker {
  let registered: Checker | undefined
  const work = { registerCheck: (checker: Checker) => void (registered = checker) }
  apply({ subprocess: tree.subprocess, work, effect: (register: () => void) => register() } as unknown as Parameters<typeof apply>[0], config)
  return registered!
}
/** Prints where it runs, and leaves a line for each run. */
const where = (file: string) => `echo ran >> ${file}; case $SYSTEM_ATTEMPT in *.*) echo here;; *) echo elsewhere;; esac`
const runs = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').length : 0)

/** What `start` asks for a commit of `repository`, with the commit `bundled` in its bundle. */
async function startRequest(dir: string, subject: GitTree, command: Check, bundled = subject.commit) {
  const file = join(dir, 'bundle')
  await git(subject.repository, ['update-ref', 'refs/system/check', bundled])
  await git(subject.repository, ['bundle', 'create', '--quiet', file, 'refs/system/check'])
  return {
    request: 'start',
    attempt: `w-${RUN}.check.${++attempts}`,
    repository: 'repo',
    commit: subject.commit,
    check: command,
    env: {},
    bundle: readFileSync(file, 'base64'),
  }
}

it(
  'a start sent twice at the same moment, and again later, runs the command once, and a stop at the end, in the middle or before the start leaves nothing of the Attempt',
  LINUX,
  async (t) => {
    const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
    const other = elsewhere(t)
    const ran = join(other.dir, 'ran')
    const release = join(other.dir, 'release')
    const start = await startRequest(
      other.dir,
      trees[0]!,
      check(`${where(ran)}; until [ -e ${release} ]; do sleep 0.1; done; cat a.txt; mkdir locked && touch locked/f && chmod 555 locked; exit 3`, 600),
    )
    // The pair is for a commit that is there already: without a bundle to wait for, nothing but the claim keeps the second
    // runner from the Check. It would find the scratch directory of the first, and leave that refusal as the outcome.
    const { bundle: _, ...pair } = { ...start, attempt: `${start.attempt}.pair` }
    const { attempt } = pair
    await other.ask({ ...start, check: check('true') })
    await until(async () => (await other.ask({ request: 'status', attempt: start.attempt })).state === 'done', 'the arrival of the commit')
    await other.ask({ request: 'stop', attempt: start.attempt })
    // Each runner waits until there are two, so both starts have found none.
    const [hold, gathered] = [join(other.dir, 'hold.mjs'), join(other.dir, 'gathered')]
    mkdirSync(gathered)
    writeFileSync(
      hold,
      `import { readdirSync, writeFileSync } from 'node:fs'
if (process.argv[2] === 'run') {
  writeFileSync('${gathered}/' + process.pid, '')
  while (readdirSync('${gathered}').length < 2) await new Promise((wake) => setTimeout(wake, 20))
}
`,
    )
    const both = await Promise.all([1, 2].map(() => other.ask(pair, { NODE_OPTIONS: `--import=${hold}` })))
    assert.deepEqual(both, [{ state: 'started' }, { state: 'started' }])
    const runners = readdirSync(gathered)
    await until(() => other.marked().filter((pid) => runners.includes(pid)).length === 1, 'the end of the second runner')
    assert.equal((await other.ask({ request: 'status', attempt })).state, 'running', 'the second runner leaves no outcome')
    writeFileSync(release, '')
    await until(async () => (await other.ask({ request: 'status', attempt })).state === 'done', 'the end of the Check')
    assert.deepEqual(await other.ask(pair), { state: 'started' })
    await until(() => other.marked().length === 0, 'the end of every runner')
    assert.match((await other.ask({ ...pair, check: check('true') })).refused, /started for another Check/)
    const first = await other.ask({ request: 'fetch', attempt })
    assert.deepEqual([first.result.exitCode, first.result.stdout, first.result.commit], [3, 'elsewhere\none\n', trees[0]!.commit])
    assert.deepEqual(await other.ask({ request: 'fetch', attempt }), first, 'a fetch may be repeated')
    assert.equal(runs(ran), 1)
    for (const _ of [1, 2]) assert.deepEqual(await other.ask({ request: 'stop', attempt }), { state: 'stopped' })
    await other.assertClean('after a stop at the end')

    // A sleep no other process has. The commands ignore the request to end.
    const nap = `sleep 7${randomInt(1e8, 1e9)}`
    const long = { ...start, attempt: `${attempt}.long`, check: check(`trap '' TERM INT; ${nap} & ${nap}`, 600) }
    await other.ask(long)
    const sleeping = () => Number(spawnSync('pgrep', ['-fxc', nap], { encoding: 'utf8' }).stdout)
    await until(() => sleeping() === 2, 'the start of the Check')
    assert.equal((await other.ask({ request: 'status', attempt: long.attempt })).state, 'running')
    const unheard = { NODE_OPTIONS: '--import=data:text/javascript,process.kill=()=>true' }
    assert.match((await other.ask({ request: 'stop', attempt: long.attempt }, unheard)).refused, /^processes of Attempt .* remain$/)
    assert.equal(sleeping(), 2)
    // What is registered cannot be removed, as when a second stop at the same time ends the git of the first.
    const registrations = join(other.kept, 'repositories', 'repo.git', 'worktrees')
    const registered = join(registrations, readdirSync(registrations)[0]!)
    chmodSync(registered, 0o500)
    const { refused } = await other.ask({ request: 'stop', attempt: long.attempt })
    chmodSync(registered, 0o700)
    assert.match(refused, /is still registered/)
    assert.deepEqual(await other.ask({ request: 'stop', attempt: long.attempt }), { state: 'stopped' })
    assert.equal(sleeping(), 0)
    await other.assertClean('after a stop in the middle')

    const overtaken = { ...start, attempt: `${attempt}.overtaken` }
    assert.deepEqual(await other.ask({ request: 'stop', attempt: overtaken.attempt }), { state: 'stopped' })
    assert.match((await other.ask(overtaken)).refused, /was stopped/)
    await other.assertClean('after a start overtaken by its stop')
    assert.equal(runs(ran), 1)
  },
)

test(
  'the program refuses an Attempt ID that is not a plain name, a machine that is not Linux, and a bundle that holds another commit than the one asked for',
  LINUX,
  async (t) => {
    const { trees } = await makeRepo(t, { 'a.txt': 'one\n' }, { 'a.txt': 'two\n' })
    const other = elsewhere(t)
    const ran = join(other.dir, 'ran')
    const foreign = await startRequest(other.dir, trees[1]!, check(where(ran)), trees[0]!.commit)
    // What a stop of `../precious` would remove.
    mkdirSync(join(other.kept, 'precious'), { recursive: true })
    for (const attempt of ['../precious', '..', '-flag', 'a~b', '']) {
      for (const question of [{ ...foreign, attempt }, ...['status', 'fetch', 'stop'].map((request) => ({ request, attempt }))]) {
        assert.match((await other.ask(question)).refused, /attempt: not a plain name/, `${question.request} ${attempt}`)
      }
    }
    assert.deepEqual(readdirSync(other.kept), ['precious'], 'a refused request changes nothing')
    const asMac = { NODE_OPTIONS: '--import=data:text/javascript,Object.defineProperty(process,`platform`,{value:`darwin`})' }
    assert.match((await other.ask({ request: 'hello', protocol: 1, repository: 'repo' }, asMac)).unable, /^it runs on darwin, not on Linux$/)
    await other.ask(foreign)
    await until(async () => (await other.ask({ request: 'status', attempt: foreign.attempt })).state === 'done', 'the refusal')
    assert.match(
      (await other.ask({ request: 'fetch', attempt: foreign.attempt })).refused,
      new RegExp(`the bundle holds ${trees[0]!.commit}, not ${trees[1]!.commit}`),
    )
    assert.equal(runs(ran), 0, 'the Check of another commit does not run')
  },
)

it(
  'every call has the whole list of ssh options, the Check elsewhere sees nothing of the Host but the env of the row, a second one gets only the commits it lacks, also where only a replacement ref reaches them, runs once on the original content, and its place is taken until it ends',
  LINUX,
  async (t) => {
    const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' }, { 'a.txt': 'two\n' }, { 'a.txt': 'three\n' })
    // Read through it, the first commit has the second as its parent, and the content of the third.
    await git(repository, ['update-ref', `refs/replace/${trees[0]!.commit}`, trees[2]!.commit])
    const other = elsewhere(t)
    const saved = { LANG: process.env.LANG, SYSTEM_TEST_CANARY: process.env.SYSTEM_TEST_CANARY }
    Object.assign(process.env, { LANG: 'canary', SYSTEM_TEST_CANARY: 'canary' })
    t.after(() => {
      for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : (process.env[key] = value)
    })
    const checks = runner([other.machine], {}, { EXTRA: 'yes' })
    const first = await checks.run(request(trees[0]!, check('env')))
    assert.equal(first.machine, 'other', first.returned)
    const env = Object.fromEntries(
      first.stdout
        .trim()
        .split('\n')
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    )
    const own = ['PATH', 'HOME', 'LANG', 'CI', 'SYSTEM_CHECK_NAME', 'SYSTEM_ATTEMPT', 'GIT_NO_REPLACE_OBJECTS', 'PWD', 'SHLVL', '_', 'OLDPWD']
    assert.deepEqual(
      Object.keys(env).filter((key) => !own.includes(key)),
      ['EXTRA'],
    )
    assert.deepEqual([env.EXTRA, env.HOME, first.stdout.includes('canary')], ['yes', other.home, false])
    assert.ok(env.PWD!.length - other.home.length <= 60, `the checkout there has a short path, for the Unix sockets in it: ${env.PWD}`)
    const options = [
      'BatchMode=yes',
      'StrictHostKeyChecking=yes',
      'UpdateHostKeys=no',
      'ConnectTimeout=10',
      'ConnectionAttempts=1',
      'ServerAliveInterval=5',
      'ServerAliveCountMax=3',
      'ForwardAgent=no',
      'GSSAPIDelegateCredentials=no',
      'ForwardX11=no',
      'ClearAllForwardings=yes',
      'PermitLocalCommand=no',
      'ControlMaster=no',
      'ControlPath=none',
    ]
    for (const call of other.sent()) assert.deepEqual(call.options, ['-T', ...options.flatMap((option) => ['-o', option]), '--'], call.request)
    // What a `SendEnv` of the operator's ssh configuration could send along.
    for (const call of other.sent())
      assert.deepEqual(
        call.sent.filter((key) => !['PATH', 'HOME', 'SSH_AUTH_SOCK', 'SYSTEM_ATTEMPT'].includes(key)),
        [],
        call.request,
      )

    const release = join(other.dir, 'release')
    const ran = (content: string) => join(other.dir, content)
    const look = (content: string) => `${where(ran(content))}; cat a.txt; git show HEAD:a.txt`
    const second = checks.run(request(trees[1]!, check(`until [ -e ${release} ]; do sleep 0.1; done; ${look('two')}`)))
    await until(() => other.sent().some((call) => call.request === 'status' && call.attempt?.endsWith(`.${attempts}`)), 'the second Check')
    assert.equal(readdirSync(join(other.kept, 'repositories')).length, 1, 'one repository is kept for one of the Host')
    const third = await checks.run(request(trees[0]!, check(where(ran('here')))))
    assert.deepEqual([third.stdout, third.machine, third.returned], ['here\n', undefined, undefined], 'the one place there is taken')
    writeFileSync(release, '')
    for (const [content, run] of [
      ['two', () => second],
      ['one', () => checks.run(request(trees[0]!, check(look('one'))))],
    ] as const) {
      const { stdout, machine: at, returned } = await run()
      assert.deepEqual([returned, at, stdout, runs(ran(content))], [undefined, 'other', `elsewhere\n${content}\n${content}\n`, 1], content)
    }
    // The header of a bundle names what it builds on with a dash.
    const [all, onFirst, nothing] = other
      .sent()
      .filter((call) => call.request === 'start')
      .map((call) => call.bundle)
    assert.ok(all!.includes(trees[0]!.commit) && !all!.includes(`-${trees[0]!.commit}`), 'the first bundle builds on nothing')
    assert.ok(onFirst!.includes(`-${trees[0]!.commit}`), 'the second builds on the first')
    assert.equal(nothing, undefined, 'a commit that is there is not sent')
    assert.equal((await git(repository, ['for-each-ref', 'refs/system'])).trim(), '', 'nothing is written to the repository of the Host')
    await other.assertClean('after the results')
  },
)

it(
  'a Check there whose checkout cannot be deleted keeps its result, and what is left there is told once, however often its stop is asked',
  LINUX,
  async (t) => {
    const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
    // Only another user's file resists the `chmod` of the program, and a test cannot make one: here that `chmod` does nothing.
    const idle = mkdtempSync(join(bin, 'idle-'))
    writeFileSync(join(idle, 'chmod'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const before = process.env.PATH
    process.env.PATH = `${before!.split(':')[0]}:${idle}:${path}`
    t.after(() => {
      process.env.PATH = before
    })
    let reported = ''
    t.mock.method(process.stderr, 'write', (text: string) => {
      reported += text
      return true
    })
    const other = elsewhere(t)
    const asked = request(trees[0]!, check('mkdir held && touch held/file && /bin/chmod 555 held; echo elsewhere'))
    const { stdout, machine: at } = await runner([other.machine], { partingMs: 1_000 }).run(asked)
    assert.deepEqual([stdout, at], ['elsewhere\n', 'other'])
    await until(() => other.calls('stop') >= 3, 'the stop asked again')
    const [name] = readdirSync(join(other.kept, 'tmp'))
    const scratch = join(other.kept, 'tmp', name!, `system-check-${name}`)
    const told = reported.split('\n').filter((line) => line.includes(scratch))
    assert.equal(told.length, 1, reported)
    assert.ok(told[0]!.startsWith(`checks: other: Attempt ${asked.attempt}: files cannot be deleted there and stay in ${scratch}: EACCES`), told[0])
    // Once they can be deleted the stop that is still asked removes them.
    execFileSync('/bin/chmod', ['-R', 'u+rwX', scratch])
    await other.assertClean('after the removal')
  },
)

it(
  'a lost connection ends in the result of the other machine when it answers again, else in one run here; a late result there changes nothing',
  LINUX,
  async (t) => {
    const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
    // `down`: the request does not arrive. `lost`: it does, and its answer does not come back.
    // The last field: the fault that stays.
    const phases = [
      ['start', ['lost', 'down'], 'lost'],
      ['status', ['down', 'lost'], 'hang'],
      ['fetch', ['lost', 'down'], 'lost'],
    ] as const
    await Promise.all(
      phases.map(async ([phase, passing, staying]) => {
        const other = elsewhere(t)
        other.faults({ [phase]: passing })
        const once = join(other.dir, 'once')
        const back = await runner([other.machine]).run(request(trees[0]!, check(where(once))))
        assert.deepEqual([back.stdout, back.machine, back.returned, runs(once)], ['elsewhere\n', 'other', undefined, 1], phase)
        await other.assertClean(`lost at ${phase} for a while`)

        // No stop gets through either.
        other.faults({ [phase]: staying, stop: 'down' })
        const [ran, late] = [join(other.dir, 'ran'), join(other.dir, 'late')]
        // The Check elsewhere goes on, and fails, after the Host has its result, unless it is the fetch that is lost.
        const waits = phase === 'fetch' ? '' : `case $SYSTEM_ATTEMPT in *.*) ;; *) until [ -e ${late} ]; do sleep 0.1; done; exit 1;; esac`
        const asked = request(trees[0]!, check(`${where(ran)}; ${waits}`))
        const checks = runner([other.machine], { silenceMs: 15_000 })
        const result = await checks.run(asked)
        assert.deepEqual([result.stdout, result.exitCode, result.machine], ['here\n', 0, undefined], phase)
        assert.equal(result.returned, `other: it gave no answer to ${phase} for 15 s`)
        const before = structuredClone(result)
        writeFileSync(late, '')
        await until(async () => (await other.ask({ request: 'status', attempt: asked.attempt })).state === 'done', 'the late result')
        assert.deepEqual(result, before)
        assert.equal(runs(ran), 2, 'once elsewhere, once here')
        // Its place is not free while the machine has not answered.
        assert.equal((await checks.run(request(trees[0]!, check('true')))).machine, undefined)
        assert.equal(other.calls('hello'), 1, 'a machine that keeps a lost Check gets no other')
        // It answers again, and is asked to clean up.
        other.faults()
        await until(() => readdirSync(join(other.kept, 'attempts')).length === 0, 'the removal')
        await other.assertClean(`lost at ${phase} for good`)
      }),
    )
  },
)

it('a machine that is away, cannot run a Check or gives no clean answer leads to a run here that says why', LINUX, async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // The last field: the result is one of this Check, so what the command printed there is kept.
  const cases: [string, Faults, RegExp, true?][] = [
    ['away', { hello: 'down' }, /^other: it could not be reached$/],
    ['another protocol', { hello: { patch: { protocol: 3 } } }, /speaks protocol 3, and this Host 4$/],
    ['another platform', { hello: { patch: { platform: 'plan9-mips' } } }, /is plan9-mips, and this Host linux-/],
    ['another git', { hello: { patch: { git: 'git version 1.9.5' } } }, /has git 1\.9\.5, and this Host \d+\.\d+/],
    ['another Node', { hello: { patch: { node: 'v1.2.3' } } }, /has Node v1\.2\.3, and this Host v\d+\./],
    ['no Check there', { hello: { patch: { unable: 'no namespace' } } }, /cannot run a Check: no namespace$/],
    ['a lost Check', { status: { answer: '{"state":"gone"}' } }, /it lost the Check$/],
    ['another commit', { fetch: { patch: { result: { commit: 'f'.repeat(40) } } } }, /result is of another Check$/],
    ['another name', { fetch: { patch: { result: { name: 'lint' } } } }, /result is of another Check$/],
    ['another command', { fetch: { patch: { result: { run: 'true' } } } }, /result is of another Check$/],
    ['timed out with status 0', { fetch: { patch: { result: { timedOut: true } } } }, /did not pass there: it timed out after 60 s, exit status 0$/, true],
    ['past its limit', { status: { answer: '{"state":"running"}' } }, /still running there long after its limit$/],
  ]
  const [first, second] = [elsewhere(t), elsewhere(t)]
  const one = async (other: typeof first, [name, faults, why, printed]: (typeof cases)[number]) => {
    other.faults(faults)
    const result = await runner([other.machine], { overheadMs: 1_000 }).run(
      request(trees[0]!, check(where(join(other.dir, 'ran')), name === 'past its limit' ? 1 : 60)),
    )
    assert.deepEqual([result.stdout, result.exitCode, result.machine], ['here\n', 0, undefined], name)
    assert.match(result.returned ?? '', why, name)
    assert.deepEqual([result.returnedStdout, result.returnedStderr], printed ? ['elsewhere\n', ''] : [undefined, undefined], name)
  }
  // Two at a time, each time on the same machines.
  await Promise.all(
    [first, second].map(async (other) => {
      while (cases.length) await one(other, cases.shift()!)
    }),
  )
  first.faults({ hello: 'down' })
  // The next machine is asked when nothing was started on the first.
  second.faults()
  const both = runner([first.machine, { ...second.machine, name: 'second', checks: 2 }])
  assert.equal(both.elsewhere, 3, 'the places of every machine')
  const result = await both.run(request(trees[0]!, check('true')))
  assert.deepEqual([result.machine, result.returned], ['second', 'other: it could not be reached'])
  // After a start it is not.
  first.faults()
  second.faults()
  const ran = join(first.dir, 'failed')
  // How often the command had run when a place of this Host was given, and when it was left.
  const place: number[] = []
  const hostPlace = async () => {
    await delay(200)
    place.push(runs(ran))
    return () => void place.push(runs(ran))
  }
  const failed = await runner([first.machine, { ...second.machine, name: 'second' }]).run(
    request(trees[0]!, check(`echo ran >> ${ran}; case $SYSTEM_ATTEMPT in *.*) ;; *) exit 128;; esac`), { hostPlace }),
  )
  assert.deepEqual(place, [1, 2], 'the run here waits for a place of this Host, and leaves it at its end')
  assert.deepEqual([failed.exitCode, failed.machine, failed.returned], [0, undefined, 'other: the command did not pass there: exit status 128'])
  assert.deepEqual(second.requests(), [], 'the second machine is not asked')

  // A result there and one here are the most. Where that machine gave none, a failure here is run again, in the same place.
  const command = `${where(ran)}; echo $(grep -c '' ${ran}); exit 3`
  for (const [faults, why, printed, stdout, at] of [
    [{}, 'other: the command did not pass there: exit status 3', 'elsewhere\n1\n', 'here\n2\n', [1, 2]],
    [
      { fetch: { patch: { result: { exitCode: null, signal: 'SIGKILL' } } } },
      'other: the Check was ended there from outside',
      'elsewhere\n1\n',
      'here\n2\n',
      [1, 2],
    ],
    [{ hello: 'down' }, 'other: it could not be reached; this machine: the command did not pass: exit status 3', 'here\n1\n', 'here\n2\n', [0, 2]],
  ] as [Faults, string, string, string, number[]][]) {
    rmSync(ran)
    place.length = 0
    first.faults(faults)
    // The place there is free once the Attempt before is removed.
    await first.assertClean(why)
    const result = await runner([first.machine]).run(request(trees[0]!, check(command), { hostPlace }))
    assert.deepEqual([result.returned, result.returnedStdout, result.stdout, result.exitCode, place], [why, printed, stdout, 3, at])
  }
})

it(
  "with the sandbox on a Check elsewhere is contained there: it sees what its machine's own `readable` opens and nothing else of that home, no path of the row applies there, and `network` does; a machine that cannot contain it, or whose program is of the earlier protocol, takes none: it runs contained here, and the record says why",
  LINUX,
  async (t) => {
    const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
    const other = elsewhere(t)
    const [own, readable, writable] = ['own', 'readable', 'writable'].map((name) => join(other.home, name))
    for (const dir of [own!, readable!, writable!]) {
      mkdirSync(dir)
      writeFileSync(join(dir, 'file'), 'opened\n')
    }
    const secret = join(other.home, 'secret')
    writeFileSync(secret, 'secret\n')
    const look = check(
      `for path in ${secret} ${readable} ${writable} /usr/bin/env ${own}/file; do test -e $path && echo $path; done; touch ${own}/file 2>/dev/null && echo written; git show HEAD:a.txt; readlink /proc/self/ns/net`,
    )
    const machines = [{ ...other.machine, readable: [own] }]
    const seen = ['/usr/bin/env', `${own}/file`, 'one']
    const network = readlinkSync('/proc/self/ns/net')
    // On the Host's machine this bubblewrap would refuse, and /usr/bin would be empty.
    const closed = await row({
      machines,
      sandbox: true,
      network: false,
      readable: [readable],
      writable: [writable],
      hide: ['/usr/bin'],
      bwrap: '/nonexistent/bwrap',
    }).run(request(trees[0]!, look))
    assert.deepEqual([closed.machine, closed.returned, closed.exitCode], ['other', undefined, 0])
    const lines = closed.stdout.trim().split('\n')
    assert.deepEqual(lines.slice(0, -1), seen)
    assert.notEqual(lines.at(-1), network, 'network false holds there')
    const before = process.env.PATH
    t.after(() => (process.env.PATH = before))
    const open = await row({ machines, sandbox: true }).run(request(trees[0]!, look))
    assert.deepEqual([open.machine, open.stdout.trim().split('\n')], ['other', [...seen, network]], open.returned)
    await other.assertClean('after contained Checks')

    const bwrap = resolveBwrap('bwrap')
    // It makes a process namespace, as a Check without the sandbox needs, and no containment.
    const weak = mkdtempSync(join(bin, 'weak-'))
    writeFileSync(
      join(weak, 'bwrap'),
      `#!/bin/sh\ncase " $* " in *' --tmpfs '*) echo 'no containment on this machine' >&2; exit 1;; esac\nexec ${bwrap} "$@"\n`,
      { mode: 0o755 },
    )
    const cases: [string, { path?: string; readable?: string[]; faults?: Faults }, RegExp][] = [
      ['no containment', { path: `${weak}:${before}` }, /^other: it cannot run a Check: containment is not available: .*no containment on this machine/],
      [
        'a path that is not there',
        { readable: ['/nonexistent/templates'] },
        /^other: it cannot run a Check: containment is not available: .*\/nonexistent\/templates/,
      ],
      // What the program of protocol 1 answers.
      [
        'the earlier protocol',
        { faults: { hello: { answer: '{"refused":"the request is not valid: : Unrecognized key: \\"sandbox\\""}' } } },
        /^other: it does not take the hello of protocol 4: the request is not valid/,
      ],
    ]
    for (const [name, { path: there, readable, faults }, why] of cases) {
      other.faults(faults)
      process.env.PATH = there ?? before
      const result = await row({ machines: [{ ...other.machine, ...(readable && { readable }) }], sandbox: true, bwrap }).run(
        request(trees[0]!, check(`test -e ${secret} && echo uncontained; case $SYSTEM_ATTEMPT in *.*) echo here;; esac`)),
      )
      assert.deepEqual([result.stdout, result.machine], ['here\n', undefined], name)
      assert.match(result.returned ?? '', why, name)
      assert.deepEqual(other.requests(), ['hello'], name)
    }
  },
)

it(
  'an abort stops the Check elsewhere; after a restart the settlement does too, and holds nobody up when the machine is away; what still stays there goes at a later hello',
  LINUX,
  async (t) => {
    const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
    const other = elsewhere(t)
    const ran = join(other.dir, 'ran')
    other.faults({ status: 'hang' })
    const controller = new AbortController()
    const pending = runner([other.machine]).run(request(trees[0]!, check(`${where(ran)}; sleep 600`, 600), { signal: controller.signal }))
    await until(() => runs(ran) === 1 && other.calls('status') === 1, 'a call during the Check')
    controller.abort()
    await assert.rejects(pending, (error: Error) => error.name === 'AbortError')
    await other.assertClean('after an abort', 'at once')

    const start = await startRequest(other.dir, trees[0]!, check(`${where(ran)}; sleep 600`, 600))
    await other.ask(start)
    await until(() => runs(ran) === 2, 'the Check')
    other.faults({ stop: 'down' })
    assert.equal(await runner([other.machine]).settle!(start.attempt), true, 'the Attempt is settled although the machine is away')
    assert.equal((await other.ask({ request: 'status', attempt: start.attempt })).state, 'running')
    other.faults()
    assert.equal(await runner([other.machine]).settle!(start.attempt), true)
    await other.assertClean('after a settlement', 'at once')
    let given: unknown[] = []
    const local: Checker = { run: () => assert.fail('no Check'), settle: async (...asked) => ((given = asked), false) }
    assert.equal(await withMachines(local, {}).settle!('an Attempt', '/a repository'), false, "the Attempt is not settled while the Host's own runner says so")
    assert.deepEqual(given, ['an Attempt', '/a repository'], "the Host's own runner removes the registration of the checkout there")

    // The machine goes down in the middle of a Check whose limit is ten minutes, and no Host asks for it again.
    const old = { ...start, attempt: `${start.attempt}.old` }
    await other.ask(old)
    await until(() => runs(ran) === 3, 'the Check')
    other.killAll()
    const hello = { request: 'hello', protocol: 1, repository: 'repo' }
    await other.ask(hello)
    assert.deepEqual(readdirSync(join(other.kept, 'attempts')), [old.attempt], 'its limit has not long passed')
    const since = new Date(Date.now() - 1.5 * 3_600_000)
    utimesSync(join(other.kept, 'attempts', old.attempt, 'request.json'), since, since)
    await other.ask(hello)
    await other.assertClean('after the hello')
  },
)

it(
  'a stop while the commit is bundled, and a git that hangs there past the limit, end git with what it started and leave no temporary directory',
  LINUX,
  async (t) => {
    const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
    const other = elsewhere(t)
    const hanging = mkdtempSync(join(bin, 'hanging-'))
    const begun = join(hanging, 'begun')
    const nap = `sleep 60.${randomInt(1e8, 1e9)}`
    const shim = `#!/bin/sh\nPATH="\${PATH#*:}"\ncase " $* " in *' bundle create '*) ${nap} & touch '${begun}'; wait;; esac\nexec git "$@"\n`
    writeFileSync(join(hanging, 'git'), shim, { mode: 0o755 })
    const saved = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR }
    t.after(() => {
      for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : (process.env[key] = value)
    })
    Object.assign(process.env, { PATH: `${hanging}:${saved.PATH}`, TMPDIR: mkdtempSync(join(hanging, 'tmp-')) })
    const left = () => [
      readdirSync(process.env.TMPDIR!).filter((name) => name.startsWith('system-bundle-')),
      spawnSync('pgrep', ['-fx', nap], { encoding: 'utf8' }).stdout,
    ]
    const controller = new AbortController()
    const pending = assert.rejects(runner([other.machine]).run(request(trees[0]!, check('true'), { signal: controller.signal })), { message: 'the stop' })
    await until(() => existsSync(begun), 'the bundle')
    controller.abort(new Error('the stop'))
    await pending
    assert.deepEqual(left(), [[], ''], 'after a stop')

    const { stdout, returned } = await runner([other.machine], { bundleMs: 1_000 }).run(request(trees[0]!, check(where(join(other.dir, 'ran')))))
    assert.deepEqual([stdout, returned], ['here\n', 'other: the commit was not bundled within 1 s'])
    assert.deepEqual(left(), [[], ''], 'after the limit')
    assert.deepEqual([...new Set(other.requests())], ['hello'], 'nothing was started there')
  },
)

test('the checks row refuses a machine whose ssh destination is an option, one with an unknown field or a relative path to open, two of one name, and any machine on macOS', () => {
  const refused = (more: object, message: RegExp, platform: NodeJS.Platform) =>
    assert.throws(() => apply({} as never, { machines: [{ ...machine, ...more }] }, { platform }), message)
  refused({ ssh: '-oProxyCommand=true' }, /machines\.0\.ssh: must be one ssh destination/, 'linux')
  refused({ port: 22 }, /machines\.0: Unrecognized key: "port"/, 'linux')
  refused({ readable: ['/data', 'templates'] }, /machines\.0\.readable\.1: must be an absolute path/, 'linux')
  assert.throws(() => apply({} as never, { machines: [machine, machine] }, { platform: 'linux' }), /checks: machines: must have distinct names/)
  refused({}, /checks: machines .*macOS/, 'darwin')
})
