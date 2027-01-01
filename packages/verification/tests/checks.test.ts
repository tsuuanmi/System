/**
 * The Check runner on real git repositories, a real `ctx.subprocess` and the real bubblewrap. TMPDIR is a directory of
 * this file's own, so the scratch directories of the runs are all that is in it and "nothing left" can be counted.
 *
 * The macOS implementation is reached by the `platform` the runner is given, and runs on Linux too. Its tests stand in
 * for bubblewrap with a command that makes no namespace, so nothing but the script ends what a Check leaves behind.
 */
import assert from 'node:assert/strict'
import childProcess, { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { once } from 'node:events'
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { syncBuiltinESMExports } from 'node:module'
import os, { homedir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { after, afterEach, before, beforeEach, test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { addWorktree, git } from '@system/git'
import type { Check, Checker, CheckRequest, CheckResult } from '@system/work'
import { soloFrom } from '../../work/tests/support/solo.ts'
import { apply, checkRunner, type ChecksConfig } from '../src/checks.ts'
import { toolchainRoots } from '../src/contain.ts'
import { withMachines } from '../src/remote.ts'
import { settleScratch } from '../src/scratch.ts'
import { macos } from '../../work/src/macos.ts'
import { macosHere } from '../../work/tests/support/macos.ts'
import { allows, bootTree, hangingFilter, makeRepo, makeRepoIn, type Tree } from './support/index.ts'

/** The environment, the builtins of Node and the directory whose scratch directories are counted are one for a process: the slowest tests have each their own. */
const it = soloFrom(import.meta.filename, 3)

const tmp = mkdtempSync(join('/var/tmp', 'system-verification-tmp-'))
process.env.TMPDIR = tmp

let tree: Tree
before(async () => {
  tree = await bootTree()
})
after(async () => {
  await tree.dispose()
  rmSync(tmp, { recursive: true, force: true })
})
/** A test may set any variable, PATH, HOME and TMPDIR among them: the next one, and what this one does after itself, has them as they were. */
let environment: NodeJS.ProcessEnv
beforeEach(() => void (environment = { ...process.env }))
afterEach(() => {
  for (const name of Object.keys(process.env)) if (!(name in environment)) delete process.env[name]
  Object.assign(process.env, environment)
})

const check = (run: string, timeoutSeconds = 60): Check => ({ name: 'unit', run, timeoutSeconds })
type Deps = Record<string, number | NodeJS.Platform>
/** A runner with the sandbox on. It is off unless the row says otherwise. */
const runner = (config: ChecksConfig = {}, deps: Deps = {}) => checkRunner({ sandbox: true, ...config }, { subprocess: tree.subprocess, ...deps })
/** A runner of an empty row. */
const plain = (deps: Deps = {}) => checkRunner({}, { subprocess: tree.subprocess, ...deps })
/** What the `checks` row registers for an empty config. */
function row(deps: Parameters<typeof apply>[2] = {}): Checker {
  let registered: Checker | undefined
  const work = { registerCheck: (checker: Checker) => void (registered = checker), facts: () => ({ accounts: [] }) }
  apply({ subprocess: tree.subprocess, work, effect: (register: () => void) => register() } as unknown as Parameters<typeof apply>[0], {}, deps)
  return registered!
}
const request = (subject: CheckRequest['subject'], c: Check, signal = new AbortController().signal, attempt = `a-${RUN}`): CheckRequest => ({
  work: 'w-1',
  attempt,
  subject,
  check: c,
  signal,
})
const scratches = () => readdirSync(tmp).filter((name) => name.startsWith('system-check-'))
const worktrees = async (repository: string) =>
  (await git(repository, ['worktree', 'list', '--porcelain'])).split('\n').filter((l) => l.startsWith('worktree '))

/** For what needs bubblewrap's containment, `/proc`, or the `timeout` of coreutils. */
const onlyLinux = process.platform === 'linux' ? false : `holds on Linux only, not on ${process.platform}`
/** The implementations this machine can run. The containment of macOS has tests of its own. */
const RUNS = [
  ...(onlyLinux
    ? []
    : [
        { platform: 'linux' as const, sandbox: true },
        { platform: 'linux' as const, sandbox: false },
      ]),
  { platform: 'darwin' as const, sandbox: false },
]

const script = (path: string, body: string) => writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
/** A directory with these shell scripts, first on the PATH until the test ends. */
function onPath(t: TestContext, scripts: Record<string, string> = {}): string {
  const bin = directory(t, join(tmp, 'bin-'))
  for (const [name, body] of Object.entries(scripts)) script(join(bin, name), body)
  process.env.PATH = `${bin}:${process.env.PATH}`
  return bin
}

/**
 * Until the test ends, `bwrap` on the PATH only runs the command it is given, and `timeout` and `systemd-run`, which macOS
 * lacks, fail: so the subprocess service holds a run by its process group, as it does there.
 */
function asOnMac(t: TestContext): void {
  const lacking = (name: string) => `echo "there is no ${name} command" >&2\nexit 99`
  onPath(t, { bwrap: 'while [ "$1" != -- ]; do shift; done\nshift\nexec "$@"', timeout: lacking('timeout'), 'systemd-run': lacking('systemd-run') })
}

/** A directory of the test's own, removed when the test ends. */
function directory(t: TestContext, prefix: string): string {
  const dir = mkdtempSync(prefix)
  t.after(() => {
    chmodSync(dir, 0o700)
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}
/** A secret directory outside /tmp, which the Check's private /tmp would hide anyway. */
function secretDir(t: TestContext): string {
  const dir = directory(t, '/var/tmp/system-secret-')
  mkdirSync(join(dir, 'open'))
  writeFileSync(join(dir, 'secret'), 'the-secret-text')
  writeFileSync(join(dir, 'open', 'ok'), 'readable-text')
  return dir
}

/** What this process writes to its stderr until the test ends, one entry a write. */
function reports(t: TestContext): string[] {
  const reported: string[] = []
  t.mock.method(process.stderr, 'write', (text: string) => (reported.push(text), true))
  return reported
}
/** Until the test ends, `name` of a module of Node is `by`, also where it was imported by its name. */
function replaceBuiltin(t: TestContext, module: object, name: string, by: (...given: never[]) => unknown): void {
  const { mock } = t.mock.method(module as Record<string, () => unknown>, name, by as () => unknown)
  syncBuiltinESMExports()
  t.after(() => (mock.restore(), syncBuiltinESMExports()))
}

/**
 * A number of this run alone, for the ID of its Attempts too: the end of an Attempt ends every process of the user that carries
 * its ID, also in another run of these tests on the machine. A process ID would repeat in another namespace.
 */
const RUN = randomInt(1e7, 1e8)
/** A sleep no other process has: its length carries the number of this run. macOS's sleep takes at most 2147483647 s. */
const nap = (seconds: number) => `sleep ${seconds}${RUN}`
const spawnPgrep = (pattern: string): string => {
  try {
    return execFileSync('pgrep', ['-f', pattern], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}
/** How many processes have exactly this command line. */
const running = (command: string) => spawnSync('pgrep', ['-fx', command], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).length
/** Nothing of a run is left: no scratch directory, and the repository has only its own worktree. */
async function assertCleaned(repository: string, when: string, others: string[] = []): Promise<void> {
  assert.deepEqual(scratches(), others, when)
  assert.equal((await worktrees(repository)).length, 1, when)
}
/** Waits until `reached`, or until `run` has ended: then what it ended with is for the caller to see, and nothing waits for ever. */
async function untilOr(run: Promise<unknown>, reached: () => boolean): Promise<void> {
  let over = false
  const end = () => void (over = true)
  run.then(end, end)
  while (!over && !reached()) await delay(20)
}
/** Waits for the end of each before the first failure is thrown. */
async function allEnded(runs: Promise<void>[]): Promise<void> {
  for (const end of await Promise.allSettled(runs)) if (end.status === 'rejected') throw end.reason
}
/**
 * Runs the cases at the same time, so that what they wait for passes once. Each has a repository of its own, so that they do not
 * meet in git, and an Attempt and a number of its own, for its `nap`. Nothing of any is left.
 */
async function sideBySide<Case>(
  t: TestContext,
  cases: readonly Case[],
  run: (one: Case, ask: (c: Check, signal?: AbortSignal) => CheckRequest, number: number) => Promise<void>,
): Promise<void> {
  const repos = await Promise.all(cases.map(() => makeRepo(t, { 'a.txt': 'one\n' })))
  await allEnded(cases.map((one, i) => run(one, (c, signal) => request(repos[i]!.trees[0]!, c, signal, `a-${RUN}.${i + 1}`), i + 1)))
  for (const [i, { repository }] of repos.entries()) await assertCleaned(repository, `after case ${i + 1}: ${JSON.stringify(cases[i])}`)
}

test("a Check runs on every file of the exact commit, not on the repository's working tree, its sparse checkout or a replacement of the commit, and returns its exit status and the end of its output", {
  skip: onlyLinux,
}, async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'first\n', 'in/test.sh': 'exit 0\n', 'out/test.sh': 'exit 3\n' }, { 'a.txt': 'second\n' })
  await git(repository, ['sparse-checkout', 'set', 'in'])
  writeFileSync(join(repository, 'a.txt'), 'dirty working tree\n')
  const subject = trees[0]!
  await git(repository, ['update-ref', `refs/replace/${subject.commit}`, trees[1]!.commit])
  const own = async () => [
    readdirSync(repository).sort(),
    await git(repository, ['sparse-checkout', 'list']),
    await git(repository, ['config', '--list']),
    await git(repository, ['status', '--porcelain']),
  ]
  const before = await own()
  assert.deepEqual(before.slice(0, 2), [['.git', 'a.txt', 'in'], 'in\n'])
  // Files a Check leaves read-only, as a package store does, must not keep the scratch directory.
  const passing =
    'cat a.txt; git show HEAD:a.txt; echo err >&2; mkdir -p "$HOME/store" && echo x > "$HOME/store/f" && chmod 444 "$HOME/store/f" && chmod 555 "$HOME/store"'
  const passed = await runner().run(request(subject, check(passing)))
  assert.deepEqual(
    { ...passed, durationMs: 0 },
    {
      name: 'unit',
      run: passing,
      commit: subject.commit,
      exitCode: 0,
      signal: null,
      timedOut: false,
      durationMs: 0,
      stdout: 'first\nfirst\n',
      stderr: 'err\n',
    },
  )
  await assertCleaned(repository, 'after a pass')

  const failed = await runner().run(
    request(subject, check('echo start >&2; i=0; while [ $i -lt 10000 ]; do echo err; i=$((i+1)); done >&2; echo finish >&2; exit 3')),
  )
  assert.deepEqual([failed.exitCode, failed.timedOut], [3, false], 'a fail')
  assert.ok(
    failed.stderr.length <= 16 * 1024 && failed.stderr.endsWith('err\nfinish\n') && !failed.stderr.includes('start'),
    'the last 16 KiB of a long stream are kept',
  )
  await assertCleaned(repository, 'after a fail')

  const every = 'for file in */test.sh; do echo $file; sh $file || exit; done'
  for (const command of [every, `git reset --quiet --hard && ${every}`]) {
    const result = await plain().run(request(subject, check(command)))
    assert.deepEqual([result.stdout, result.exitCode], ['in/test.sh\nout/test.sh\n', 3], `what the sparse checkout leaves out is there: ${command}`)
  }
  assert.deepEqual(await own(), before, "the repository's own checkout stays as it is")

  // A name is checked out as what it names now, which is not the subject.
  await assert.rejects(runner().run(request({ ...subject, commit: 'main' }, check('true'))), { message: `checked out ${trees[1]!.commit}, not main` })
  await assertCleaned(repository, 'after another commit than the subject was checked out')
})

it('a command that outlives its limit times out, with the limit and the kill delay it was given, and a background child does not keep the run alive', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // Longer than a timer of Node lasts: the settings refuse it, and a stored Work may have it.
  const long = await plain().run(request(trees[0]!, check('sleep 0.5', 2_200_000)))
  assert.deepEqual([long.timedOut, long.exitCode], [false, 0])
  await assertCleaned(repository, 'after the long limit')
  const runs: Promise<CheckResult>[] = []
  // With the sandbox, and without it as the row leaves it; and the macOS script.
  await sideBySide(t, RUNS, async ({ platform, sandbox }, ask, number) => {
    if (platform === 'darwin') {
      // The others have used the PATH once their commands run, and these last for the kill delay.
      for (const [i, run] of runs.entries()) await untilOr(run, () => running(nap(i + 1)) > 0)
      asOnMac(t)
    }
    const row = `${platform}, sandbox ${sandbox}`
    // A background command of a non-interactive shell ignores the interrupt, so it holds the output until the kill delay.
    // Neither sleep ends by itself, and the backstop, which also ends a run, gives another status than the limit: 124 says
    // that the limit ended the command and the kill delay the background one.
    // Contained, the row has the delay that the runner itself sets; without the sandbox another one. On Linux it is long:
    // `timeout` says 124 only when its command is gone before the delay is over, however slow the machine is.
    const run = runner({ sandbox }, { platform, ...(sandbox ? {} : { killAfterMs: platform === 'linux' ? 11_000 : 1_000 }), backstopMs: 240_000 }).run(
      ask(check(`ps -o args= -p $PPID; ${nap(number)} & ${nap(number)}`, 1)),
    )
    runs.push(run)
    const result = await run
    assert.deepEqual([result.timedOut, result.exitCode], [true, 124], row)
    // The command prints its parent, the `timeout` that holds it to both: seconds, whatever the machine takes to run it.
    if (platform === 'linux') assert.match(result.stdout, sandbox ? /^(gnu)?timeout -s INT -k 10 1 / : /^(gnu)?timeout -s INT -k 11 1 /)
    // The wait for the background sleep has the same delay, and only its length shows it: 12 s with the limit where it
    // is 11 s. A tenfold delay is over the bound there, and a slow machine has 48 s to spare.
    assert.ok(result.durationMs < 60_000, `${row}: the background child was ended after the kill delay: the run took ${result.durationMs} ms`)
    assert.equal(spawnPgrep(nap(number)), '', `${row}: no sleep of the Check is left on the machine`)
  })
})

test('where `gnutimeout` is on the PATH it holds the Check to its limit, and not a `timeout` that kills at once and answers 137', {
  skip: onlyLinux,
}, async (t) => {
  // GNU's on this machine, under either name. Told to send KILL it does what the `timeout` of uutils does with `-s INT -k`.
  const gnu = execFileSync('/bin/sh', ['-c', 'command -v gnutimeout || command -v timeout'], { encoding: 'utf8' }).trim()
  onPath(t, { timeout: `[ "$1" != -s ] || { shift 4; set -- -s KILL "$@"; }\nexec ${gnu} "$@"`, gnutimeout: `exec ${gnu} "$@"` })
  await sideBySide(t, [true, false], async (sandbox, ask) => {
    const { timedOut, exitCode, stdout } = await runner({ sandbox }).run(ask(check("trap 'echo told; exit' INT; while :; do sleep 0.1; done", 1)))
    assert.deepEqual([timedOut, exitCode, stdout], [true, 124, 'told\n'], `sandbox ${sandbox}`)
  })
})

it("an abort during the run stops the command, rejects and cleans up; with the sandbox off the command may clean up first, and the operator's home holds nothing of the run at any time", async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const home = (process.env.HOME = mkdtempSync(join(tmp, 'operator-home-')))
  // A systemd scope sends the command the TERM itself; without one it gets the interrupt of the runner.
  const cleaned = join(tmp, 'cleaned')
  const LIMIT_S = 120
  for (const { platform, sandbox } of RUNS) {
    if (platform === 'darwin') {
      if (!onlyLinux) assert.ok(existsSync(cleaned), 'with bubblewrap the command was told to stop, and had time')
      rmSync(cleaned, { force: true })
      asOnMac(t)
    }
    const controller = new AbortController()
    const pending = runner({ sandbox }, { platform }).run(
      request(trees[0]!, check(`trap 'sleep 1; touch ${cleaned}; exit 1' INT TERM; ${nap(8)} & ${nap(8)}`, LIMIT_S), controller.signal),
    )
    // The command set its trap before the sleeps, so both of them say that it runs.
    while (running(nap(8)) < 2) await delay(20, undefined, { signal: t.signal })
    // Whatever ends the run, also a kill that leaves it no time to clean up, there is nothing in the home to leave.
    assert.deepEqual(readdirSync(home), [], 'while the Check runs')
    const aborted = Date.now()
    controller.abort()
    await assert.rejects(pending, (error: Error) => error.name === 'AbortError')
    assert.ok(Date.now() - aborted < LIMIT_S * 1000, 'the abort ended the command, not its limit')
    assert.equal(spawnPgrep(nap(8)), '')
    await assertCleaned(repository, 'after an abort')
    assert.deepEqual(readdirSync(home), [], 'after an abort')
  }
  assert.ok(existsSync(cleaned), 'the command was told to stop, and had time')
})

it('settling one Attempt is not done while its processes stay, then ends its Check and removes its scratch directory and checkout, and leaves those of another running Check alone', async (t) => {
  const controller = new AbortController()
  const runs: Promise<unknown>[] = []
  // Whatever fails here, both have ended and removed their scratch directories before the next test counts those.
  t.after(async () => {
    controller.abort()
    await Promise.all(runs)
  })
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const checker = plain()
  // The ID of the one begins with the ID of the other. Settlement looks at every process of the user, so both are of this run.
  const [ending, other] = [`a-${RUN}.1`, `a-${RUN}.10`]
  const [ended, kept] = (
    [
      [9, ending],
      [10, other],
    ] as const
  ).map(([seconds, attempt]) => checker.run(request(trees[0]!, check(nap(seconds)), controller.signal, attempt)).catch((error: Error) => error))
  runs.push(ended!, kept!)
  while (running(nap(9)) < 1 || running(nap(10)) < 1) await delay(20, undefined, { signal: t.signal })
  // No signal arrives: the processes stay, and so does all that they use.
  const unheard = t.mock.method(process, 'kill', () => true)
  const settled = await checker.settle!(ending)
  unheard.mock.restore()
  assert.equal(settled, false)
  assert.deepEqual([scratches().length, running(nap(9))], [2, 1])
  // With the repository, as the Work Controller asks: settlement can end the run's `git worktree remove`, and then
  // only the settlement itself is left to remove the registration.
  assert.equal(await checker.settle!(ending, repository), true)
  assert.deepEqual([scratches(), running(nap(9)), running(nap(10))], [[`system-check-${other}`], 0, 1])
  await ended
  // Git names a checkout by its real path, and /var is a symlink on macOS.
  assert.deepEqual((await worktrees(repository)).slice(1), [`worktree ${join(realpathSync(tmp), `system-check-${other}`, 'work')}`])
  controller.abort()
  assert.equal(((await kept) as Error).name, 'AbortError')
  await assertCleaned(repository, 'after both ended')
})

test('a Check that does not pass runs once more on the same commit: the second result counts, the first is told beside it, and one that passes runs once', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const commit = trees[0]!.commit
  const dir = directory(t, join(tmp, 'runs-'))
  const file = join(dir, 'ran')
  const ran = () => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').length - 1 : 0)
  /** `$n` is the number of the run. Each prints what it finds in its checkout, and leaves a file there. */
  const counted = (end: string) => `echo >> '${file}'; n=$(grep -c '' '${file}'); echo run $n: *; echo err $n >&2; touch left; ${end}`
  const first = (how: string) => ({ returned: `this machine: the command did not pass: ${how}`, returnedStdout: 'run 1: a.txt\n', returnedStderr: 'err 1\n' })
  for (const [end, runs, exitCode, told, limit] of [
    ['[ $n = 2 ] || exit 7', 2, 0, first('exit status 7'), 60],
    ['exit $n', 2, 2, first('exit status 1'), 60],
    // The second has the whole limit again.
    ['[ $n = 2 ] || sleep 60; sleep 1', 2, 0, first('it timed out after 3 s, exit status 124'), 3],
    ['true', 1, 0, {}, 60],
  ] as const) {
    rmSync(file, { force: true })
    const run = counted(end)
    const result = await row().run(request(trees[0]!, check(run, limit)))
    const own = { name: 'unit', run, commit, exitCode, signal: null, timedOut: false, durationMs: 0, stdout: `run ${runs}: a.txt\n`, stderr: `err ${runs}\n` }
    assert.deepEqual([{ ...result, durationMs: 0 }, ran()], [{ ...own, ...told }, runs], end)
    await assertCleaned(repository, end)
  }
  // A signal from outside ends the process that holds the command, which then has no exit status.
  const results = [{ exitCode: null, signal: 'SIGKILL' }, { exitCode: 0 }]
  const local: Checker = {
    run: async () => ({ name: 'unit', run: '', commit, signal: null, timedOut: false, durationMs: 0, stdout: '', stderr: '', ...results.shift()! }),
    settle: async () => true,
  }
  const killed = await withMachines(local, {}).run(request(trees[0]!, check('')))
  assert.deepEqual([killed.exitCode, killed.returned], [0, 'this machine: the command did not pass: ended by SIGKILL'])
})

test('an abort during the first run of a Check or after it starts no second, a run that cannot be made is not tried again, and when that is the second the first result counts, with what it printed and why there was no other', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  let tries = 0
  const local = plain()
  const counting = withMachines({ ...local, run: (asked) => (tries++, local.run(asked)) }, {})
  const aborted = (error: Error) => error.name === 'AbortError'

  const during = new AbortController()
  const pending = counting.run(request(trees[0]!, check(`${nap(5)}; exit 1`), during.signal))
  await untilOr(pending, () => running(nap(5)) > 0)
  during.abort()
  await assert.rejects(pending, aborted)
  assert.equal(tries, 1, 'after an abort during the first run')
  await assertCleaned(repository, 'after an abort during the first run')

  // The first has its result while its directory is removed.
  const bin = onPath(t)
  const [begun, go, ran] = ['begun', 'go', 'ran'].map((name) => join(bin, name)) as [string, string, string]
  script(join(bin, 'chmod'), `touch '${begun}'\nuntil [ -e '${go}' ]; do sleep 0.05; done\nexec /bin/chmod "$@"`)
  const between = new AbortController()
  const ending = counting.run(request(trees[0]!, check(`echo >> '${ran}'; exit 1`), between.signal))
  await untilOr(ending, () => existsSync(begun))
  between.abort()
  writeFileSync(go, '')
  await assert.rejects(ending, aborted)
  assert.equal(readFileSync(ran, 'utf8'), '\n', 'after an abort between the runs')
  await assertCleaned(repository, 'after an abort between the runs')

  tries = 0
  const missing = { ...trees[0]!, commit: 'f'.repeat(40) }
  await assert.rejects(counting.run(request(missing, check('true'))), (error: Error) => !error.message.includes('before that'))
  assert.equal(tries, 1, 'a commit that cannot be checked out')

  reports(t)
  const only = await counting.run(request(trees[0]!, check(`echo said; echo why >&2; mv '${repository}/.git' '${repository}/away'; exit 4`)))
  assert.deepEqual([only.exitCode, only.stdout, only.stderr, only.returnedStdout, only.returnedStderr], [4, 'said\n', 'why\n', undefined, undefined])
  assert.match(only.returned ?? '', /^this machine: it could not be run once more: .*not a git repository/s)
  assert.deepEqual(scratches(), [])
})

test('what the first run of a Check left running has ended when the second starts', { skip: onlyLinux }, async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // No namespace ends it there, and it has left the process group that the script ends.
  asOnMac(t)
  const left = nap(6)
  t.after(() => void endedAll(left))
  const command = `pgrep -fxc '${left}'; [ -z "$(pgrep -fx '${left}')" ] || exit 5; setsid ${left} >/dev/null 2>&1 & until pgrep -fx '${left}' >/dev/null; do sleep 0.05; done; exit 3`
  const result = await row({ platform: 'darwin' }).run(request(trees[0]!, check(command)))
  assert.deepEqual([result.exitCode, result.stdout, result.returnedStdout], [3, '0\n', '0\n'])
})

test('a Check keeps its result whatever the `chmod` at its end does: a file that cannot be deleted is reported and keeps no registration, and no second run follows, the process goes on while a slow one runs, one that never ends is stopped at the limit, and one that cannot be started keeps nothing', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // Only another user's file resists the Host's own `chmod`, and a test cannot make one: here that `chmod` does nothing.
  const bin = onPath(t, { chmod: 'exit 1' })
  const reported = reports(t)
  for (const status of [0, 3]) {
    const attempt = `a-${RUN}.2${status}`
    const scratch = join(tmp, `system-check-${attempt}`)
    reported.length = 0
    // Without its file `.git` the checkout is damaged, whatever the deletion takes first.
    const command = check(`rm .git && mkdir held && touch held/file && /bin/chmod 555 held; echo said; exit ${status}`)
    // What the first run left would be in the way of a second, so there is none.
    const { exitCode, stdout, returned } = await row()
      .run(request(trees[0]!, command, undefined, attempt))
      .finally(() => {
        if (existsSync(scratch)) execFileSync('/bin/chmod', ['-R', 'u+rwX', scratch])
        rmSync(scratch, { recursive: true, force: true })
      })
    const said = reported.join('')
    assert.deepEqual([exitCode, stdout, returned], [status, 'said\n', undefined], 'a file that cannot be deleted')
    assert.ok(said.startsWith(`verification: removing ${scratch}: EACCES`) && said.includes(join(scratch, 'work', 'held')), said)
    assert.equal((await worktrees(repository)).length, 1, 'the registration of the checkout is gone')
  }
  t.mock.restoreAll()

  const [begun, go, late] = ['begun', 'go', 'late'].map((name) => join(bin, name)) as [string, string, string]
  // It waits 20 s for a timer of this process.
  script(join(bin, 'chmod'), `touch '${begun}'\nfor i in $(seq 400); do [ -e '${go}' ] && exit; sleep 0.05; done\ntouch '${late}'`)
  const timer = setInterval(() => existsSync(begun) && writeFileSync(go, ''), 20)
  t.after(() => clearInterval(timer))
  assert.equal((await plain().run(request(trees[0]!, check('true')))).exitCode, 0, 'a slow `chmod`')
  clearInterval(timer)
  assert.deepEqual([existsSync(begun), existsSync(late)], [true, false], 'the process went on while `chmod` ran')

  script(join(bin, 'chmod'), `exec ${nap(4)}`)
  t.after(() => void endedAll(nap(4)))
  const attempt = `a-${RUN}.14`
  mkdirSync(join(tmp, `system-check-${attempt}`))
  assert.equal(await settleScratch('check', attempt, undefined, 500), true, 'a `chmod` that never ends')
  assert.deepEqual(scratches(), [])
  while (running(nap(4))) await delay(20, undefined, { signal: t.signal })

  // For some errors, such as ENOMEM, `spawn` throws and emits nothing.
  const started = childProcess.spawn
  let refused = 0
  replaceBuiltin(t, childProcess, 'spawn', (...asked: Parameters<typeof started>) => {
    if (asked[0] !== 'chmod') return started(...asked)
    refused++
    throw Object.assign(new Error('spawn ENOMEM'), { code: 'ENOMEM' })
  })
  assert.equal((await plain().run(request(trees[0]!, check('true')))).exitCode, 0, 'a `chmod` that cannot be started')
  assert.equal(refused, 1)
  await assertCleaned(repository, 'after a `chmod` that could not be started')
})

it('an abort during a checkout that hangs in a filter, or the limit of the checkout, ends the run and leaves no process, no scratch directory and no registration', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const { hang, command } = hangingFilter(t, RUN)
  t.after(() => void endedAll(hang))
  writeFileSync(join(repository, '.git', 'info', 'attributes'), 'a.txt filter=hang\n')
  await git(repository, ['config', 'filter.hang.smudge', command])
  const controller = new AbortController()
  const pending = plain().run(request(trees[0]!, check('true'), controller.signal))
  const aborted = assert.rejects(pending, { name: 'AbortError' })
  while (!running(hang)) await delay(20, undefined, { signal: t.signal })
  const since = Date.now()
  controller.abort()
  await aborted
  assert.ok(Date.now() - since < 60_000, `the run ended ${Date.now() - since} ms after the abort`)
  assert.equal(running(hang), 0)
  await assertCleaned(repository, 'after an abort')

  await assert.rejects(plain({ checkoutMs: 3_000 }).run(request(trees[0]!, check('true'))), /took longer than 3 s/)
  assert.equal(running(hang), 0)
  await assertCleaned(repository, 'after the limit')
})

it('settlement follows no link in the place of the scratch directory, runs git in the repository it is given and in none a file there names, and does not wait for one that never answers', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const { repository: other } = await makeRepo(t, { 'a.txt': 'one\n' })
  const target = directory(t, join(tmp, 'target-'))
  const file = join(target, 'work', 'file')
  mkdirSync(dirname(file))
  writeFileSync(file, '', { mode: 0o400 })
  const [linked, named] = [`a-${RUN}.3`, `a-${RUN}.4`]
  const [link, scratch] = [linked, named].map((attempt) => join(tmp, `system-check-${attempt}`)) as [string, string]
  t.after(() => [link, scratch].forEach((path) => rmSync(path, { recursive: true, force: true })))
  symlinkSync(target, link)
  mkdirSync(scratch)
  await addWorktree(repository, join(scratch, 'work'), trees[0]!.commit)
  writeFileSync(join(scratch, 'repository'), other)

  const reported = reports(t)
  assert.equal(await plain().settle!(linked), true)
  assert.equal(lstatSync(file, { throwIfNoEntry: false })?.mode.toString(8), '100400', 'what the link leads to is as it was')
  assert.ok(lstatSync(link).isSymbolicLink(), 'the link stays')
  assert.deepEqual([reported.length, reported[0]?.includes(link)], [1, true], 'the link is reported')
  assert.equal(await plain().settle!(named, repository), true)
  await assertCleaned(repository, 'after settlement', [basename(link)])

  // Git waits for ever in a repository whose HEAD is a fifo.
  const silent = directory(t, join(tmp, 'silent-'))
  await git(silent, ['init', '--quiet'])
  const head = join(silent, '.git', 'HEAD')
  rmSync(head)
  execFileSync('mkfifo', [head])
  mkdirSync(join(tmp, `system-check-a-${RUN}.15`))
  reported.length = 0
  const settled = settleScratch('check', `a-${RUN}.15`, silent, 500)
  const ended = await Promise.race([settled, delay(20_000, 'it still waits', { ref: false })])
  // A git that was not ended gets an empty HEAD.
  closeSync(openSync(head, 'r+'))
  assert.equal(ended, true)
  assert.match(reported.join(''), /took longer than 0\.5 s/)
})

test('a link that takes the place of the scratch directory while it is removed keeps the files and modes it leads to, and the checkout goes', {
  skip: !existsSync('/proc/self/fd') && 'the directory is held open through /proc/self/fd, which is Linux only',
}, async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const attempt = `a-${RUN}.7`
  const link = join(tmp, `system-check-${attempt}`)
  const files = directory(t, join(tmp, 'swap-'))
  const [moved, outside] = [join(files, 'moved'), join(files, 'outside')]
  mkdirSync(join(outside, 'work'), { recursive: true })
  writeFileSync(join(outside, 'work', 'file'), 'kept', { mode: 0o400 })
  t.after(() => rmSync(link, { force: true }))
  // The removal starts `chmod` after it looked at the directory and before it deletes anything. The file `.git` makes git take
  // what is behind the link for the checkout.
  onPath(t, {
    chmod: `PATH="\${PATH#*:}"\ncp '${link}/work/.git' '${outside}/work/.git'\nmv '${link}' '${moved}' && ln -s '${outside}' '${link}'\nexec chmod "$@"`,
  })
  const reported = reports(t)
  assert.equal((await plain().run(request(trees[0]!, check('true'), undefined, attempt))).exitCode, 0)
  assert.deepEqual(readdirSync(join(outside, 'work')).sort(), ['.git', 'file'])
  assert.equal(lstatSync(join(outside, 'work', 'file')).mode.toString(8), '100400')
  assert.deepEqual(readdirSync(moved), [], 'what the Attempt left is gone, wherever it was moved')
  assert.equal((await worktrees(repository)).length, 1)
  assert.deepEqual([reported.length, reported[0]?.includes(link)], [1, true], 'the link is reported')
})

test('a command that deletes its scratch directory, or moves it and puts a link there, keeps its result and leaves no registration, and nothing behind the link is changed; Attempt IDs too long for a file name have a directory each', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // Git records the real path of a checkout, and cannot find it by another one once the directory is gone.
  const alias = join(tmp, 'alias')
  symlinkSync(tmp, alias)
  process.env.TMPDIR = alias
  const moved = join(tmp, 'moved')
  const link = join(alias, `system-check-a-${RUN}.6`)
  t.after(() => [link, moved, alias].forEach((path) => rmSync(path, { recursive: true, force: true })))
  const reported = reports(t)
  /** The name of the scratch directory of a Check that passed, by what its command saw. */
  const run = async (attempt: string, command: string) => {
    const { exitCode, stdout } = await plain().run(request(trees[0]!, check(`pwd; s=$(dirname "$PWD"); cd /; ${command}`), undefined, attempt))
    assert.equal(exitCode, 0, command)
    return basename(dirname(stdout.trim()))
  }
  const long = `a-${RUN}.`.padEnd(299, 'x')
  assert.notEqual(await run(`${long}1`, 'true'), await run(`${long}2`, 'true'))

  await run(`a-${RUN}.5`, 'rm -rf "$s"')
  await assertCleaned(repository, 'after a command that deleted its scratch directory')
  assert.equal(reported.join(''), '', 'nothing was left')

  await run(`a-${RUN}.6`, `chmod 400 "$s/work/a.txt" && mv "$s" ${moved} && ln -s ${moved} "$s"`)
  await assertCleaned(repository, 'after a link took the place', [basename(link)])
  assert.equal(lstatSync(join(moved, 'work', 'a.txt'), { throwIfNoEntry: false })?.mode.toString(8), '100400', 'what the link leads to is as it was')
  assert.ok(lstatSync(link).isSymbolicLink(), 'the link stays')
  assert.deepEqual([reported.length, reported[0]?.includes(link)], [1, true], 'the link is reported')
})

/** Whether no process has `command` in its arguments. Those that do are ended here, by their process ID. */
function endedAll(command: string): boolean {
  const left = spawnPgrep(command).split('\n').filter(Boolean)
  if (left.length) spawnSync('kill', ['-KILL', ...left])
  return left.length === 0
}

/**
 * A runner of the macOS script whose kill delay no other process has in its arguments: whatever still has it after a run
 * is the script's shell, its limit or its watcher. `assertNothingLeft` also demands that the runner did not have to
 * terminate anything. The test calls `asOnMac` first.
 */
function macRunner(deps: { killAfterMs: number; graceMs?: number }, spawned: (attempt: string) => void = () => {}) {
  const killAfterMs = deps.killAfterMs + randomInt(1e5, 1e6) / 1e6
  const state = { ended: true, scoped: '' }
  const subprocess = {
    spawn: (spec: Parameters<typeof tree.subprocess.spawn>[0]) => {
      const handle = tree.subprocess.spawn(spec)
      spawned(spec.env!.SYSTEM_ATTEMPT!)
      return {
        ...handle,
        done: handle.done,
        collected: handle.collected,
        waitForExit: state.scoped ? async () => false : handle.waitForExit.bind(handle),
        terminate: () => {
          state.ended = false
          if (state.scoped) endedAll(state.scoped)
          handle.terminate()
        },
      }
    },
  } as unknown as typeof tree.subprocess
  const own = String(killAfterMs / 1000).replace('.', '[.]')
  const assertNoProcessLeft = (when: string) => assert.equal(spawnPgrep(own), '', `${when}: no process of the script is left`)
  return {
    runner: checkRunner({}, { subprocess, ...deps, killAfterMs, platform: 'darwin' }),
    /**
     * From now on the service answers as where the user has a systemd instance: the scope of a run still holds `command`,
     * which left the process group, so it is not empty, and terminating it ends that too.
     */
    holdInScope(command: string): void {
      state.scoped = command
    },
    /** Whether the watcher runs: the command and its limit have ended, and the output is waited for. */
    draining: () => spawnPgrep(`^/usr/bin/perl -e select.*${own}`) !== '',
    assertNoProcessLeft,
    assertNothingLeft(when: string): void {
      assert.equal(state.ended, true, `${when}: the run ended by itself`)
      assertNoProcessLeft(when)
    },
  }
}

/** Followed by a command: the Check's own process becomes it, in a group of its own, and takes neither INT nor TERM. */
const leaveGroup = `exec perl -e 'setpgrp(0, 0); $SIG{INT} = $SIG{TERM} = "IGNORE"; exec @ARGV'`

it('macOS: a Check past its limit is interrupted, then killed after the grace, and keeps its output, also when its wrapper dies first', async (t) => {
  asOnMac(t)
  /** `held` says that something holds the output until the grace has passed; `outside`, what becomes of a process outside the group. */
  interface Case {
    name: string
    command: (sleeps: string) => string
    output: string
    held?: true
    outside?: 'stays' | 'in a scope'
  }
  // It left the group and no kill of the script reaches it: the run ends because the reader of its output is killed. A
  // systemd scope still holds it, and there the runner terminates it; without one it stays. So the case is run on the
  // service of this machine and on one that answers as with a scope.
  const leaves = (sleeps: string) => `perl -e 'setpgrp; exec @ARGV' ${sleeps}.5 2>/dev/null & echo begun; ${sleeps}`
  const cases: Case[] = [
    // Takes the interrupt and goes on: only the kill ends it.
    {
      name: 'ignores the interrupt',
      command: (sleeps) => `trap 'echo interrupted' INT; echo begun; while :; do ${sleeps}; done`,
      output: 'begun\ninterrupted\n',
      held: true,
    },
    // The wrapper dies at the interrupt; what it started prints its summary afterwards, and then stays. The interrupt reaches
    // the whole group, so a background shell that traps it must have it restored.
    {
      name: 'a wrapper dies first',
      command: (sleeps) =>
        `perl -e '$SIG{INT}="DEFAULT"; exec @ARGV' /bin/sh -c 'trap "sleep 0.5; echo summary; ${sleeps}" INT; echo begun; while :; do sleep 0.1; done' & wait`,
      output: 'begun\nsummary\n',
      held: true,
    },
    // It is out of reach of a kill of the group, and ignores the interrupt: only a kill of the command itself ends it.
    { name: 'leaves the group', command: (sleeps) => `echo begun; ${leaveGroup} ${sleeps}`, output: 'begun\n', held: true },
    // Nothing waits for it, so only the last kill of the group ends it.
    { name: 'a background command without output', command: (sleeps) => `${sleeps} >/dev/null 2>&1 & echo begun; ${sleeps}`, output: 'begun\n' },
    { name: 'a process outside the group holds the output', command: leaves, output: 'begun\n', held: true, outside: 'stays' },
    { name: 'the same, held in a scope', command: leaves, output: 'begun\n', held: true, outside: 'in a scope' },
  ]
  await sideBySide(t, cases, async ({ name, command, output, held, outside }, ask, number) => {
    const mac = macRunner({ killAfterMs: 2_000 })
    const sleeps = nap(number)
    t.after(() => void endedAll(sleeps))
    if (outside === 'in a scope') mac.holdInScope(`${sleeps}.5`)
    const result = await mac.runner.run(ask(check(command(sleeps), 1)))
    assert.deepEqual([result.timedOut, result.exitCode, result.stdout], [true, 124, output], name)
    // Not before the kill delay, and long before the backstop of the runner, which would end the run too.
    if (held) assert.ok(result.durationMs >= 3_000, `${name}: the kill waited for the grace: ${result.durationMs} ms`)
    if (outside) assert.ok(result.durationMs < 20_000, `${name}: the run ended after the kill delay: ${result.durationMs} ms`)
    assert.equal(spawnPgrep(outside === 'stays' ? `${sleeps}$` : sleeps), '', name)
    if (outside) mac.assertNoProcessLeft(name)
    else mac.assertNothingLeft(name)
  })
})

it('macOS: a Check that ends by itself reports its status, also 124 and 137 and after a signal to its own group that it ignores, and nothing of the script outlives it', async (t) => {
  asOnMac(t)
  // The command that signals its group outlasts what is left to it after an abort, 0.8 s with this grace.
  const signalled = (signal: string) => `trap '' ${signal}; kill -${signal} 0; sleep 2; echo after; exit 0`
  const cases: [string, number, string?][] = [
    ['exit 0', 0],
    ['exit 3', 3],
    ['exit 124', 124],
    ['exit 137', 137],
    ['kill -s KILL $$', 137],
    [signalled('TERM'), 0, 'after\n'],
    [signalled('HUP'), 0, 'after\n'],
  ]
  await sideBySide(t, cases, async ([command, exitCode, more = ''], ask) => {
    const mac = macRunner({ killAfterMs: 30_000, graceMs: 1_000 })
    const result = await mac.runner.run(ask(check(`cat a.txt; echo err >&2; ${command}`)))
    // As on Linux, where 124 is the status of the limit.
    assert.deepEqual(
      [result.exitCode, result.signal, result.timedOut, result.stdout, result.stderr],
      [exitCode, null, exitCode === 124, `one\n${more}`, 'err\n'],
      command,
    )
    // The watcher of the kill delay is ended, not waited for.
    assert.ok(result.durationMs < 30_000, `${command}: the run took ${result.durationMs} ms`)
    mac.assertNothingLeft(command)
  })
})

/**
 * A `timeout` that is slow to note the child it has forked: it is stopped until a signal waits for it, and for a second when
 * none comes. Like the one of coreutils it leads a group, ends at a signal while it has noted no child, and passes a
 * later one on. It keeps no limit.
 */
const SLOW_TIMEOUT = `#!/usr/bin/perl
use POSIX ();
splice @ARGV, 0, 5;
setpgrp(0, 0);
my $noted;
my %number = (HUP => 1, INT => 2, TERM => 15);
# The process that lets this one go on ignores the signals from its start.
$SIG{$_} = "IGNORE" for keys %number;
my $slow = $$;
my $status = sub { open my $file, "<", "/proc/$slow/status" or exit; join "", <$file> };
if (!fork) {
  close STDOUT;
  select undef, undef, undef, 0.01 until $status->() =~ /^State:\\tT/m;
  for (1 .. 100) {
    last if $status->() =~ /^ShdPnd:\\t0*[1-9a-f]/m;
    select undef, undef, undef, 0.01;
  }
  kill "CONT", $slow;
  exit;
}
$SIG{$_} = sub { $noted ? kill($_[0], $noted) : POSIX::_exit(128 + $number{$_[0]}) } for keys %number;
my $child = fork;
if (!$child) {
  $SIG{$_} = "DEFAULT" for keys %number;
  exec @ARGV;
}
kill "STOP", $$;
# Each turn of a loop lets perl run the handler of a signal that has come.
for (1 .. 10) { $noted = $child if $_ == 10 }
1 until waitpid($child, 0) == $child;
exit($? & 127 ? 128 + ($? & 127) : $? >> 8);
`

test("a Check's command starts only when `timeout` has noted it, so a signal to its own group as its first act does not end the Check", {
  skip: onlyLinux,
}, async (t) => {
  // Under the name that holds a Check on every Linux machine; what else the script asks of `timeout` goes to the real one.
  writeFileSync(join(onPath(t), 'gnutimeout'), SLOW_TIMEOUT, { mode: 0o755 })
  const cases = [true, false].flatMap((sandbox) => ['HUP', 'INT', 'TERM'].map((signal) => ({ sandbox, signal })))
  await sideBySide(t, cases, async ({ sandbox, signal }, ask) => {
    const command = `trap '' ${signal}; kill -${signal} 0; echo after; ps -o args= -p $$; exit 3`
    const result = await runner({ sandbox }).run(ask(check(command)))
    assert.deepEqual(
      [result.exitCode, result.timedOut, result.stdout, result.stderr],
      [3, false, `after\n/bin/sh -c ${command}\n`, ''],
      `${signal}, sandbox ${sandbox}`,
    )
  })
})

test('a Check starts at once where the state of `timeout` cannot be read, and one whose `timeout` hangs is ended 20 s past its limit', {
  skip: onlyLinux,
}, async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // What grep answers for a file it cannot read.
  const bin = onPath(t, { grep: 'exit 2' })
  const result = await plain().run(request(trees[0]!, check('echo ran; exit 3', 5)))
  assert.deepEqual([result.exitCode, result.stdout], [3, 'ran\n'])

  // It takes no signal, and ends by itself so that a run that nothing ends fails here. The clock runs out once it hangs.
  const hangs = join(bin, 'hangs')
  const hang = `sleep 120.${RUN}`
  script(join(bin, 'gnutimeout'), `trap '' HUP INT TERM\ntouch '${hangs}'\nexec ${hang}`)
  const clock = AbortSignal.timeout
  const backstop = new AbortController()
  t.mock.method(AbortSignal, 'timeout', (ms: number) => (ms === 25_000 ? backstop.signal : clock.call(AbortSignal, ms)))
  const pending = plain({ graceMs: 1_000 }).run(request(trees[0]!, check('true', 5)))
  while (!existsSync(hangs)) await delay(20, undefined, { signal: t.signal })
  backstop.abort()
  const ended = await pending
  assert.deepEqual([ended.timedOut, ended.exitCode === 0, running(hang)], [true, false, 0])
})

it('macOS: an abort ends a Check that ignores the interrupt before its group is killed, also while its output is waited for', async (t) => {
  asOnMac(t)
  const interrupted = join(tmp, 'interrupted')
  type Case = [string, (sleeps: string) => string, number, (sleeps: string, mac: ReturnType<typeof macRunner>) => boolean]
  // The name, the command, its limit, and the moment of the abort.
  const cases: Case[] = [
    ['during the command', (sleeps) => `trap '' INT TERM; ${sleeps} & ${sleeps}`, 120, (sleeps) => running(sleeps) === 2],
    ['a command that left the group', (sleeps) => `${leaveGroup} ${sleeps}`, 120, (sleeps) => running(sleeps) === 1],
    // The limit has passed, and its kill would come long after the grace of the abort.
    [
      'between the limit and its kill',
      (sleeps) => `exec perl -e '$SIG{TERM} = "IGNORE"; $SIG{INT} = sub { open F, ">", $ARGV[0] }; sleep 1 while 1' ${interrupted} '${sleeps}'`,
      1,
      () => existsSync(interrupted),
    ],
    // The limit ended the command, and the runner waits for what ignores the interrupt in the background.
    ['during the drain', (sleeps) => `${sleeps} & ${sleeps}`, 3, (_, mac) => mac.draining()],
  ]
  await sideBySide(t, cases, async ([name, command, limit, reached], ask, number) => {
    const mac = macRunner({ killAfterMs: 30_000, graceMs: 2_000 })
    const sleeps = nap(number)
    t.after(() => void endedAll(sleeps))
    const controller = new AbortController()
    const pending = mac.runner.run(ask(check(command(sleeps), limit), controller.signal))
    await untilOr(pending, () => reached(sleeps, mac))
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' }, name)
    assert.equal(spawnPgrep(sleeps), '', name)
    mac.assertNothingLeft(name)
  })
})

it('macOS: an abort while a Check is starting ends every process of it', async (t) => {
  // A repository each, so that runs side by side do not meet in git.
  const lanes = await Promise.all(Array.from({ length: 8 }, () => makeRepo(t, { 'a.txt': 'one\n' })))
  const aborts = new Map<string, () => void>()
  asOnMac(t)
  const mac = macRunner({ killAfterMs: 30_000, graceMs: 2_000 }, (attempt) => aborts.get(attempt)!())
  // Moments from the spawn to 40 ms after it, several times over: what an abort can fall between lasts very little.
  const moments = Array.from({ length: 120 }, (_, i) => i % 41)
  const failed: number[] = []
  let next = 0
  await Promise.all(
    lanes.map(async ({ repository, trees }, lane) => {
      while (next < moments.length) {
        const index = next++
        const controller = new AbortController()
        const attempt = `a-early-${lane}`
        aborts.set(attempt, () => void setTimeout(() => controller.abort(), moments[index]))
        // A sleep of this run alone: whatever of it is left has the number, the script and the command's shell included.
        const own = nap(100 + index)
        await assert.rejects(mac.runner.run({ ...request(trees[0]!, check(`${own} & ${own}`, 30), controller.signal), attempt }), { name: 'AbortError' })
        if (!endedAll(own)) failed.push(moments[index]!)
      }
      assert.equal((await worktrees(repository)).length, 1)
    }),
  )
  assert.deepEqual(failed, [], `${failed.length} of ${moments.length} runs left a process behind, after these milliseconds`)
  mac.assertNothingLeft('after the aborts')
  assert.deepEqual(scratches(), [])
})

/**
 * A runner with the sandbox on that runs its Checks in launchd jobs: real ones on macOS, elsewhere those of the stand-ins,
 * which enforce nothing. `profiles` gives what `sandbox-exec` was asked to apply. From call number `refusedFrom` on it refuses, as macOS
 * does a profile it cannot apply.
 */
function contained(t: TestContext, config: Record<string, unknown> = {}, refusedFrom = Infinity, logins: string[] = []) {
  asOnMac(t)
  const { root, records, tools } = macosHere(t)
  const calls = mkdtempSync(join(root, 'calls-'))
  const sandboxExec = join(root, 'sandbox-exec')
  script(
    sandboxExec,
    `n=$(($(ls '${calls}' | wc -l) + 1))
printf %s "$2" > '${calls}'/$n
[ $n -lt ${refusedFrom === Infinity ? 1000 : refusedFrom} ] || { echo 'sandbox_apply: Operation not permitted' >&2; exit 71; }
exec '${tools.sandboxExec}' "$@"`,
  )
  const { argv } = macos({ tools: { ...tools, sandboxExec }, records })
  let runner!: Checker
  const work = { registerCheck: (checker: Checker) => void (runner = checker), facts: () => ({ accounts: logins.map((login) => ({ login })) }) }
  const ctx = { subprocess: tree.subprocess, work, effect: (register: () => void) => register() }
  apply(ctx as never, { sandbox: true, ...config }, { platform: 'darwin', namespace: (command, ...options) => argv(command, options) })
  return {
    runner,
    profiles: () =>
      readdirSync(calls)
        .sort()
        .map((name) => readFileSync(join(calls, name), 'utf8')),
  }
}

it("macOS: a contained Check runs in its job under a profile that hides the operator's home, the Host home, every login and `hide`, and leaves it its own directories", async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const dir = secretDir(t)
  const hostHome = realpathSync(mkdtempSync(join(tmp, 'host-home-')))
  writeFileSync(join(hostHome, 'state.sqlite'), 'the-store')
  process.env.DSH_HOME = hostHome
  const tool = join(realpathSync(dir), 'tool', 'bin')
  mkdirSync(tool, { recursive: true })
  process.env.PATH = `${process.env.PATH}:${tool}`
  // An Account keeps its login wherever its row says, here in a directory that is opened to the Check.
  const login = join(realpathSync(dir), 'open', 'login')
  mkdirSync(login)
  writeFileSync(join(login, 'auth.json'), 'the-login')
  const server = createServer((socket) => socket.end()).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const secrets = [join(hostHome, 'state.sqlite'), join(login, 'auth.json'), join(realpathSync(dir), 'secret')]
  const script = [
    ...secrets.map((path) => `cat '${path}' > /dev/null 2>&1 && echo read || echo refused`),
    `{ echo x > '${dir}/open/made'; } 2> /dev/null && echo wrote || echo refused`,
    `ln '${repository}/.git/HEAD' "$TMPDIR/link" 2> /dev/null && echo linked || echo refused`,
    `perl -MIO::Socket::INET -e 'print IO::Socket::INET->new("127.0.0.1:${(server.address() as AddressInfo).port}") ? "connected\\n" : "refused\\n"'`,
    `cat '${dir}/open/ok' && echo`,
    // By a short name: the address of a socket has room for about 100 bytes.
    `(cd "$TMPDIR" && perl -MIO::Socket::UNIX -e 'alarm 20; $s = IO::Socket::UNIX->new(Local => "s", Listen => 1) or die; if (!fork) { $c = IO::Socket::UNIX->new(Peer => "s") or die; print $c "talked\n"; exit } print $s->accept->getline')`,
    'echo x > "$TMPDIR/f" && echo x > "$HOME/f" && echo x > made && git status --porcelain',
    'echo "$PWD"; echo "$HOME"; echo "$TMPDIR"',
  ].join('\n')
  const { runner, profiles } = contained(t, { hide: [dir, '/usr/share/dict'], readable: [join(dir, 'open')], network: false }, Infinity, [
    'claude-code/credential/TOKEN',
    login,
  ])
  const result = await runner.run(request(trees[0]!, check(script)))
  assert.equal(result.exitCode, 0, result.stderr)
  const enforced = process.platform === 'darwin'
  const lines = result.stdout.trim().split('\n')
  assert.deepEqual(lines.slice(0, 9), [
    ...(enforced ? Array(6).fill('refused') : ['read', 'read', 'read', 'wrote', 'linked', 'connected']),
    'readable-text',
    'talked',
    '?? made',
  ])
  const [work, home, temporary] = lines.slice(9).map((path) => join(realpathSync(tmp), basename(dirname(path)), basename(path)))
  assert.deepEqual(
    [work, home, temporary].map((path) => basename(path!)),
    ['work', 'home', 'tmp'],
  )
  assert.match(basename(dirname(work!)), /^system-check-/)

  const [trial, profile, ...more] = profiles()
  assert.deepEqual([trial, more], [profile, []], 'the trial has the profile of the run')
  const says = (operation: string, path: string) => allows(profile!, operation, path)
  for (const path of [
    ...secrets,
    join(realpathSync(homedir()), 'f'),
    '/dev/ttys001',
    '/usr/share/dict/words',
    '/private/tmp/f',
    '/private/var/tmp/f',
    '/private/var/folders/f',
    '/System/Volumes/Data/f',
  ])
    assert.equal(says('file-read-data', path), false, path)
  for (const path of [work, home, temporary, tool, join(realpathSync(dir), 'open')]) assert.equal(says('file-read-data', join(path!, 'f')), true, path)
  assert.equal(says('file-read-data', join(realpathSync(repository), '.git', 'HEAD')), true, 'git works in the checkout')
  for (const path of [work, home, temporary]) assert.equal(says('file-write-create', join(path!, 'f')), true, path)
  for (const path of [...secrets, join(realpathSync(repository), '.git', 'HEAD'), '/usr/local/f']) assert.equal(says('file-write-create', path), false, path)
  assert.equal(says('network-outbound', '*:443'), false)
  assert.deepEqual(
    [says('signal', ''), says('process-exec', '/usr/bin/top')],
    [false, false],
    'the signals of a job are held, and top, which runs outside the profile and writes a file, is refused',
  )
  await assertCleaned(repository, 'after a contained Check')
})

test('macOS: a Check never runs without its profile: where it cannot be applied, at the trial or after it, or a path it opens is not there, the run rejects', async (t) => {
  const cases: [string, Record<string, unknown>, number, RegExp][] = [
    ['the trial', {}, 1, /trial run .*sandbox_apply/],
    ['the run', {}, 2, /after a trial run that worked .*sandbox_apply/],
    ['a path', { writable: ['/nonexistent/cache'] }, 1000, /\/nonexistent\/cache/],
  ]
  await sideBySide(t, cases, async ([name, config, refusedFrom, why], ask, number) => {
    const marker = join(tmp, `ran-on-mac-${number}`)
    await assert.rejects(contained(t, config, refusedFrom).runner.run(ask(check(`touch ${marker}`))), (error: Error) => {
      assert.match(error.message, /^containment is not available: /, name)
      assert.match(error.message, why, name)
      return true
    })
    assert.ok(!existsSync(marker), name)
  })
})

/** A command that runs each of `parts` with its errors dropped, and `read`, which gives what each printed by its name. */
function inParts(parts: Record<string, string>) {
  return {
    command: Object.entries(parts)
      .map(([name, part]) => `echo '--- ${name}'\n{ ${part}\n} 2>/dev/null`)
      .join('\n'),
    read: (stdout: string) =>
      Object.fromEntries(
        stdout
          .split(/--- (?=[a-z]+\n)/)
          .slice(1)
          .map((part) => [part.slice(0, part.indexOf('\n')), part.slice(part.indexOf('\n') + 1)]),
      ),
  }
}

test('a contained Check reads no home, runtime directory or hidden root but what was bound back, writes its own directories and what the row names, sees no process and no variable of the Host, and has the network unless the row says false', {
  skip: onlyLinux,
}, async (t) => {
  // Under /tmp, which is the Check's own: the repository is seen through its bound git directory alone.
  const { repository, trees } = await makeRepoIn('/tmp', t, { 'a.txt': 'one\n' })
  const [dir, unnamed] = [secretDir(t), secretDir(t)]
  const cache = directory(t, '/var/tmp/system-cache-')
  const outside = `/var/tmp/system-outside-${process.pid}`
  const leak = `/tmp/system-leak-${process.pid}`
  t.after(() => [outside, leak].forEach((path) => rmSync(path, { force: true })))
  const home = homedir()
  const hostHome = mkdtempSync(join(tmp, 'host-home-'))
  writeFileSync(join(hostHome, 'state.sqlite'), 'the-store')
  process.env.DSH_HOME = hostHome
  process.env.SYSTEM_TEST_CANARY = 'canary-value'
  // A `bin` directly in a hidden root brings back itself, not the root.
  mkdirSync(join(dir, 'bin'))
  const path = (process.env.PATH = `${process.env.PATH}:${join(dir, 'bin')}`)
  const beside = spawn('sleep', [`11${RUN}`])
  t.after(() => beside.kill())
  assert.equal(running(nap(11)), 1)
  const abstract = `\0system-test-${RUN}`
  await listen(t, abstract)
  const { port } = (await listen(t, 0)) as AddressInfo
  // A sandbox around this test can hide the file, and then there is no name resolution to keep.
  let resolver = ''
  try {
    resolver = readFileSync('/etc/resolv.conf', 'utf8')
  } catch {}
  const network = { connected: connects([port, abstract]), interfaces: "tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' '" }
  const { command, read } = inParts({
    environment: 'env; echo "CWD=$(pwd)"; stat -c MODE=%a ..',
    home: `ls -A "${home}"`,
    host: `ls -A "${hostHome}"; cat "${hostHome}/state.sqlite"`,
    sockets: `ls -A /run/user/${userInfo().uid}`,
    hidden: `ls -A ${dir}; cat ${dir}/secret`,
    opened: `cat ${dir}/open/ok`,
    unnamed: `cat ${unnamed}/secret`,
    // Written so that the pattern does not match the shell that looks for it.
    processes: `pgrep -f 'sleep [1]1${RUN}'; echo $?`,
    gitdir: `echo x > ${repository}/.git/planted; echo $?`,
    outside: `echo x > ${outside}; echo $?`,
    root: "grep -c '^[^ ]* / [^ ]* ro[, ]' /proc/mounts",
    tmp: `echo x > ${leak}; echo $?`,
    cache: `echo x > ${cache}/hit; echo $?`,
    created: 'echo x > "$HOME/created"; echo $?',
    checkout: 'echo changed >> a.txt; echo $?; git rev-parse HEAD; git status --porcelain',
    ...network,
    resolver: 'cat /etc/resolv.conf',
  })
  const result = await runner({ env: { EXTRA: 'yes' }, hide: [dir], readable: [join(dir, 'open')], writable: [cache] }).run(request(trees[0]!, check(command)))
  const { environment = '', home: homeList = '', interfaces: _, ...seen } = read(result.stdout)
  assert.deepEqual(seen, {
    host: '', // A hidden root the config added does not take the default ones away.
    sockets: '', // No session bus, service manager or key agent socket.
    hidden: 'bin\nopen\n', // The secret is gone; only the directories bound back are there.
    opened: 'readable-text',
    unnamed: '', // A directory outside the system directories is hidden without being named.
    processes: '1\n', // `pgrep` ran, and found no process outside the Check.
    gitdir: '2\n', // The repository is read-only.
    outside: '0\n',
    root: '1\n',
    tmp: '0\n',
    cache: '0\n',
    created: '0\n',
    checkout: `0\n${trees[0]!.commit}\n M a.txt\n`, // Git works in the checkout.
    connected: '[true,true]\n', // The loopback address and abstract sockets.
    resolver,
  })
  assert.ok(
    !existsSync(join(repository, '.git', 'planted')) && !existsSync(outside) && !existsSync(leak),
    'the /tmp and /var/tmp the Check wrote to were its own',
  )
  assert.equal(readFileSync(join(cache, 'hit'), 'utf8'), 'x\n', 'the writable path is that of the machine')
  const toolchain = new Set(toolchainRoots(path, [home]).map((path) => path.slice(home.length + 1).split('/')[0]!))
  assert.deepEqual(
    homeList.split('\n').filter((name) => name && !toolchain.has(name)),
    [],
    'the home lists the toolchain directories only',
  )
  assert.ok(
    readdirSync(home).some((name) => !toolchain.has(name)),
    'the real home holds more than the toolchain',
  )

  // Those homes lie in directories that are hidden for every Check. In a system directory, which stays in view, only their own
  // denial hides them. The test cannot make one there, so two that every machine has stand for them.
  const [inUse, operator, session] = ['/usr/share', '/etc/pam.d', '/etc/profile.d']
  for (const path of [inUse, operator, session]) assert.ok(readdirSync(path).length > 0, path)
  process.env.DSH_HOME = inUse
  process.env.XDG_RUNTIME_DIR = session
  const account = userInfo()
  replaceBuiltin(t, os, 'userInfo', () => ({ ...account, homedir: operator }))
  const system = inParts({ host: `ls -A ${inUse}; echo $?`, operator: `ls -A ${operator}; echo $?`, runtime: `ls -A ${session}; echo $?`, ...network })
  const closed = await runner({ network: false }).run(request(trees[0]!, check(system.command)))
  assert.deepEqual(
    system.read(closed.stdout),
    { host: '0\n', operator: '0\n', runtime: '0\n', connected: '[false,false]\n', interfaces: 'lo\n' },
    "the Host home, the operator's home and the runtime directory are hidden wherever they are, and network false leaves no interface and closes both sockets",
  )

  const env = Object.fromEntries(
    environment
      .trim()
      .split('\n')
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  )
  assert.deepEqual([env.PATH, env.CI, env.SYSTEM_CHECK_NAME, env.EXTRA, env.SYSTEM_ATTEMPT], [path, '1', 'unit', 'yes', `a-${RUN}`])
  const scratch = dirname(env.CWD!)
  assert.match(basename(scratch), /^system-check-/)
  assert.deepEqual([dirname(scratch), dirname(env.HOME!)], [tmp, scratch], 'the checkout and the HOME are in the scratch directory')
  assert.equal(env.MODE, '700', 'no other user of the machine reads the checkout')
  assert.ok(!result.stdout.includes('canary'), 'no value of the Host environment')
  const allowed = new Set([
    'PATH',
    'HOME',
    'LANG',
    'CI',
    'SYSTEM_CHECK_NAME',
    'SYSTEM_ATTEMPT',
    'GIT_NO_REPLACE_OBJECTS',
    'EXTRA',
    'CWD',
    'MODE',
    'PWD',
    'SHLVL',
    '_',
    'OLDPWD',
  ])
  assert.deepEqual(
    Object.keys(env).filter((k) => !allowed.has(k)),
    [],
    'no variable of the Host environment',
  )
})

/** A server of the test's own, closed when the test ends. A NUL byte first in the address makes it an abstract socket. */
async function listen(t: TestContext, address: string | number): Promise<AddressInfo | string> {
  const server = createServer((socket) => socket.destroy()).listen(typeof address === 'number' ? { port: address, host: '127.0.0.1' } : { path: address })
  t.after(() => new Promise((done) => server.close(done)))
  await once(server, 'listening')
  return server.address()!
}
/** A command that connects to each address in turn and prints one JSON list: true where something answered. */
const connects = (addresses: (string | number)[]): string => {
  const code =
    'Promise.all(JSON.parse(Buffer.from(process.argv[1],"base64")).map(a=>new Promise(d=>{const s=require("net").connect(typeof a==="number"?{port:a,host:"127.0.0.1"}:{path:a});s.on("connect",()=>{d(true);s.destroy()}).on("error",()=>d(false))}))).then(r=>console.log(JSON.stringify(r)))'
  return `node -e '${code}' ${Buffer.from(JSON.stringify(addresses)).toString('base64')}`
}

test('no Unix socket of the machine answers a contained Check, wherever its file is and whatever its name, but one the row names itself', {
  skip: onlyLinux,
}, async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const disk = directory(t, '/var/tmp/system-socket-')
  const opened = directory(t, '/var/tmp/system-opened-')
  const lines = directory(t, '/var/tmp/system-lines-')
  const bytes = directory(t, '/var/tmp/system-bytes-')
  const alias = join(directory(t, '/var/tmp/system-alias-'), 'link')
  symlinkSync(opened, alias)
  const files = [join(disk, 'named'), join(disk, 's'), join(opened, 's'), join(repository, '.git', 's'), join(lines, 'a\nb\r\u2028c\n')]
  for (const file of files) await listen(t, file)
  // Node takes no name that is not UTF-8, to listen or to connect, so what the Check sees in the directory is compared.
  const python = spawn(
    'python3',
    [
      '-c',
      'import os,socket,sys; s=socket.socket(socket.AF_UNIX); s.bind(os.fsencode(sys.argv[1])+b"/\\xff"); s.listen(); print(flush=True); sys.stdin.read()',
      bytes,
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  t.after(() => python.kill())
  await once(python.stdout, 'data')
  // Connecting is all that is done to the container daemon of the machine, where there is one.
  const docker = existsSync('/run/docker.sock') ? ['/run/docker.sock'] : []
  const closed = [...files.slice(1), join(alias, 's'), ...docker]
  const command = check(`${connects([files[0]!, ...closed])}; git rev-parse HEAD; ls -A ${bytes} | wc -l`)

  const open = await runner({ sandbox: false }).run(request(trees[0]!, command))
  assert.deepEqual(
    (JSON.parse(open.stdout.split('\n')[0]!) as boolean[]).slice(0, 6),
    Array(6).fill(true),
    'with the sandbox off every socket of the test answers',
  )
  const result = await runner({ readable: [opened, alias, lines, bytes, files[0]!] }).run(request(trees[0]!, command))
  const [list = '', head, unprintable] = result.stdout.split('\n')
  const answered = JSON.parse(list) as boolean[]
  assert.deepEqual(
    closed.filter((_, i) => answered[i + 1]),
    [],
    'sockets that answered',
  )
  assert.equal(unprintable, '0', 'the socket whose name is not UTF-8 is out of view')
  assert.equal(answered[0], true, 'the socket the row names is open')
  assert.equal(head, trees[0]!.commit, 'what lies beside a closed socket stays readable')

  // /usr and /run are root's, so these are tmpfs of a namespace the test makes: sockets, and a hidden root that cannot be listed.
  const inside = `
    import { execFileSync } from 'node:child_process'
    import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
    import { createServer } from 'node:net'
    import { containArgs, dataRoots } from ${JSON.stringify(new URL('../src/contain.ts', import.meta.url).href)}
    mkdirSync('/usr/src/hidden'); writeFileSync('/usr/src/hidden/secret', ''); writeFileSync('/usr/src/kept', ''); symlinkSync('kept', '/usr/src/link')
    const servers = ['/usr/src/s', '/usr/src/hidden/s', '/run/s'].map((path) => createServer().listen(path))
    await Promise.all(servers.map((server) => new Promise((done) => server.on('listening', done))))
    chmodSync('/usr/src/hidden', 0o311)
    const args = containArgs({ hidden: ['/usr/src/hidden', ...dataRoots()], readable: [], writable: [], network: true, cwd: '/' })
    process.stdout.write(execFileSync('bwrap', [...args, 'find', '/usr/src', '/run', '/var', '-mindepth', '1', '-printf', '%p %l\\n']))
    servers.forEach((server) => server.close())`
  const seen = execFileSync(
    'bwrap',
    ['--dev-bind', '/', '/', '--tmpfs', '/usr/src', '--tmpfs', '/run', '--', process.execPath, '--input-type=module', '-e', inside],
    { encoding: 'utf8', timeout: 30_000 },
  )
  assert.deepEqual(
    seen.split('\n').filter(Boolean).sort(),
    ['/usr/src/hidden ', '/usr/src/kept ', '/usr/src/link kept', '/var/tmp '],
    'a system directory without its socket and with its symlink, what is hidden in it stays hidden, /run is empty, and /var has only a private tmp',
  )
})

test('a directory that cannot be shown without its socket is refused by its name, with what the operator can change', { skip: onlyLinux }, async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const cases: [string, (dir: string) => void, RegExp][] = [
    ['unlisted', (dir) => chmodSync(dir, 0o311), /EACCES/],
    ['crowded', (dir) => Array.from({ length: 5000 }, (_, i) => writeFileSync(join(dir, `f${i}`), '')), /5001 entries/],
    ['bytes', (dir) => writeFileSync(Buffer.concat([Buffer.from(`${dir}/`), Buffer.from([0xff])]), ''), /not UTF-8/],
  ]
  for (const [name, arrange, why] of cases) {
    const dir = directory(t, `/var/tmp/system-${name}-`)
    await listen(t, join(dir, 's'))
    arrange(dir)
    await assert.rejects(runner({ readable: [dir] }).run(request(trees[0]!, check('true'))), (error: Error) => {
      assert.match(error.message, /^containment is not available: /, name)
      assert.match(error.message, why)
      for (const part of [dir, '`readable`', '`hide`']) assert.ok(error.message.includes(part), `${name}: ${error.message}`)
      return true
    })
  }
})

test('when the containment, or with the sandbox off the process namespace, cannot be made the runner rejects, and the command never runs', {
  skip: onlyLinux,
}, async (t) => {
  process.env.SYSTEM_TEST_CANARY = 'canary'
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const marker = join(tmp, 'ran')
  await assert.rejects(runner({ bwrap: '/nonexistent/bwrap' }).run(request(trees[0]!, check(`touch ${marker}`))), /containment is not available/)
  const fake = join(tmp, 'fake-bwrap')
  script(fake, 'echo "no user namespaces" >&2\nexit 1')
  await assert.rejects(runner({ bwrap: fake }).run(request(trees[0]!, check(`touch ${marker}`))), /trial run .*no user namespaces/)
  // What a policy binds may go between the trial and the run: bubblewrap then ends with a status a Check could give.
  const late = join(tmp, 'late-bwrap')
  script(late, `for last; do :; done\n[ "$last" = /bin/true ] && PATH="${process.env.PATH}" exec bwrap "$@"\necho "source path is gone" >&2\nexit 1`)
  await assert.rejects(runner({ bwrap: late }).run(request(trees[0]!, check(`touch ${marker}`))), /containment is not available: .*source path is gone/)
  assert.ok(!existsSync(marker))
  // With the sandbox off, as the row leaves it, the Check still needs its process namespace: a bubblewrap that fails is no Verdict.
  const uncontained = checkRunner({ bwrap: '/nonexistent/bwrap' }, { subprocess: tree.subprocess })
  const path = process.env.PATH
  const bin = onPath(t)
  symlinkSync(fake, join(bin, 'bwrap'))
  await assert.rejects(uncontained.run(request(trees[0]!, check(`touch ${marker}`))), /no process namespace can be made: .*no user namespaces/)
  // One that passes its trial and fails at the run, and a script that cannot make its fifo, end with a status a Check could give.
  rmSync(join(bin, 'bwrap'))
  symlinkSync(late, join(bin, 'bwrap'))
  await assert.rejects(uncontained.run(request(trees[0]!, check(`touch ${marker}`))), /source path is gone.*the Check was not run/)
  rmSync(join(bin, 'bwrap'))
  script(join(bin, 'mkfifo'), 'echo "no fifo here" >&2\nexit 1')
  await assert.rejects(uncontained.run(request(trees[0]!, check(`touch ${marker}`))), /no fifo here.*the Check was not run/)
  process.env.PATH = path
  assert.ok(!existsSync(marker))
  await assertCleaned(repository, 'after a refusal')
  // Files, home and network are the operator's then.
  const open = await uncontained.run(request(trees[0]!, check('printf %s "$HOME"; test -z "$SYSTEM_TEST_CANARY"')))
  assert.deepEqual([open.exitCode, open.stdout], [0, homedir()], "the operator's home, and still none of the Host environment")
})

test('the checks row refuses an unknown field, a relative path to open, a variable that the Check sets itself, and bubblewrap on macOS', () => {
  assert.throws(() => apply({} as never, { nonsense: 1 }), /checks: config: Unrecognized key: "nonsense"/)
  assert.throws(() => apply({} as never, { writable: ['relative'] }), /checks: writable\.0: must be an absolute path/)
  for (const name of ['HOME', 'PATH', 'CI', 'GIT_NO_REPLACE_OBJECTS', 'SYSTEM_ATTEMPT'])
    assert.throws(() => apply({} as never, { env: { [name]: '' } }), new RegExp(`checks: env\\.${name}: cannot be set`))
  assert.throws(() => checkRunner({ bwrap: 'bwrap' }, { subprocess: tree.subprocess, platform: 'darwin' }), /checks: bwrap .*macOS/)
})
