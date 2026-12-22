/**
 * The Check runner on real git repositories, a real `ctx.subprocess` and the real bubblewrap. TMPDIR is a directory of
 * this file's own, so the scratch directories of the runs are all that is in it and "nothing left" can be counted.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { git } from '@system/git'
import type { Check, CheckRequest } from '@system/work'
import { checkRunner } from '../src/checks.ts'
import { toolchainRoots } from '../src/contain.ts'
import { bootTree, makeRepo, makeRepoIn, type Tree } from './support/index.ts'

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

const check = (run: string, timeoutSeconds = 60): Check => ({ name: 'unit', run, timeoutSeconds })
/** A runner with the sandbox on: what these tests are about. It is off unless the row says otherwise. */
const runner = (config: Record<string, unknown> = {}, deps: Record<string, number> = {}) => checkRunner({ sandbox: true, ...config }, { subprocess: tree.subprocess, ...deps })
const request = (subject: CheckRequest['subject'], c: Check, signal = new AbortController().signal): CheckRequest => ({ work: 'w-1', attempt: 'a-1', subject, check: c, signal })
const scratches = () => readdirSync(tmp).filter((name) => name.startsWith('system-check-'))
const worktrees = async (repository: string) => (await git(repository, ['worktree', 'list', '--porcelain'])).split('\n').filter((l) => l.startsWith('worktree '))

/** A secret directory outside /tmp, which the Check's private /tmp would hide anyway. */
function secretDir(t: TestContext): string {
  const dir = mkdtempSync('/var/tmp/system-secret-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'open'))
  writeFileSync(join(dir, 'secret'), 'the-secret-text')
  writeFileSync(join(dir, 'open', 'ok'), 'readable-text')
  return dir
}

/** A sleep no other process has: its length carries a number of this run. A process ID would repeat in another namespace. */
const RUN = randomInt(1e8, 1e9)
const nap = (seconds: number) => `sleep ${seconds}${RUN}`
const spawnPgrep = (pattern: string): string => {
  try {
    return execFileSync('pgrep', ['-f', pattern], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}
/** How many processes have exactly this command line. */
const running = (command: string) => Number(spawnSync('pgrep', ['-fxc', command], { encoding: 'utf8' }).stdout)
/** Nothing of a run is left: no scratch directory, and the repository has only its own worktree. */
async function assertCleaned(repository: string, when: string): Promise<void> {
  assert.deepEqual(scratches(), [], when)
  assert.equal((await worktrees(repository)).length, 1, when)
}

test("a Check runs on the exact commit, not on the repository's working tree, and returns its exit status and the end of its output", async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'first\n' }, { 'a.txt': 'second\n' })
  writeFileSync(join(repository, 'a.txt'), 'dirty working tree\n')
  const subject = trees[0]!
  // Files a Check leaves read-only, as a package store does, must not keep the scratch directory.
  const passing = 'cat a.txt; echo err >&2; mkdir -p "$HOME/store" && echo x > "$HOME/store/f" && chmod 444 "$HOME/store/f" && chmod 555 "$HOME/store"'
  const passed = await runner().run(request(subject, check(passing)))
  assert.deepEqual({ ...passed, durationMs: 0 }, { name: 'unit', run: passing, commit: subject.commit, exitCode: 0, signal: null, timedOut: false, durationMs: 0, stdout: 'first\n', stderr: 'err\n' })
  await assertCleaned(repository, 'after a pass')

  const failed = await runner().run(request(subject, check('echo start >&2; i=0; while [ $i -lt 10000 ]; do echo err; i=$((i+1)); done >&2; echo finish >&2; exit 3')))
  assert.equal(failed.exitCode, 3)
  assert.equal(failed.timedOut, false)
  assert.ok(failed.stderr.length <= 16 * 1024 && failed.stderr.endsWith('err\nfinish\n') && !failed.stderr.includes('start'), 'the last 16 KiB of a long stream are kept')
  await assertCleaned(repository, 'after a fail')
})

test('a command that outlives its limit times out within seconds, and a background child does not keep the run alive', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // With the sandbox, and without it as the row leaves it.
  for (const sandbox of [true, false]) {
    // A background command of a non-interactive shell ignores the interrupt, so it holds the output until the kill delay.
    // Neither sleep ends by itself, and the backstop, which also ends a run, gives another status than the limit: 124 says
    // that the limit ended the command and the kill delay the background one.
    const result = await runner({ sandbox }, { killAfterMs: 1000, backstopMs: 120_000 }).run(request(trees[0]!, check(`${nap(7)} & ${nap(7)}`, 1)))
    assert.deepEqual([result.timedOut, result.exitCode], [true, 124])
    assert.equal(spawnPgrep(nap(7)), '', 'no sleep of the Check is left on the machine')
    await assertCleaned(repository, 'after a time-out')
  }
})

test('an abort during the run stops the command, rejects and cleans up; with the sandbox off the command may clean up first', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // A systemd scope sends the command the TERM itself; without one it gets the interrupt of the runner.
  const cleaned = join(tmp, 'cleaned')
  const LIMIT_S = 120
  for (const sandbox of [true, false]) {
    const controller = new AbortController()
    const pending = runner({ sandbox }).run(request(trees[0]!, check(`trap 'sleep 1; touch ${cleaned}; exit 1' INT TERM; ${nap(8)} & ${nap(8)}`, LIMIT_S), controller.signal))
    // The command set its trap before the sleeps, so both of them say that it runs.
    while (running(nap(8)) < 2) await delay(20, undefined, { signal: t.signal })
    const aborted = Date.now()
    controller.abort()
    await assert.rejects(pending, (error: Error) => error.name === 'AbortError')
    assert.ok(Date.now() - aborted < LIMIT_S * 1000, 'the abort ended the command, not its limit')
    assert.equal(spawnPgrep(nap(8)), '')
    await assertCleaned(repository, 'after an abort')
  }
  assert.ok(existsSync(cleaned), 'the command was told to stop, and had time')
})

test('what outlives a Check command has the whole grace of its group to end before it is terminated', async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  let terminated = false
  /**
   * The subprocess service, with a group that takes all of its grace to empty after the command ended. The installed one
   * reports a command ended only when its output is closed, so a real command does not show how long the runner waits.
   */
  const slow = {
    spawn: (spec: Parameters<typeof tree.subprocess.spawn>[0]) => ({
      ...tree.subprocess.spawn(spec),
      waitForExit: (signal?: AbortSignal) => new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(true), spec.graceMs)
        signal?.addEventListener('abort', () => (clearTimeout(timer), resolve(false)))
      }),
      terminate: () => void (terminated = true),
    }),
  } as unknown as typeof tree.subprocess
  await checkRunner({}, { subprocess: slow }).run(request(trees[0]!, check('true')))
  assert.equal(terminated, false)
})

test('the command sees none of the Host environment: its own HOME inside the scratch, the PATH, and the variables the row gives it', async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  process.env.SYSTEM_TEST_CANARY = 'canary-value'
  t.after(() => delete process.env.SYSTEM_TEST_CANARY)
  const result = await runner({ env: { EXTRA: 'yes' } }).run(request(trees[0]!, check('env; echo "CWD=$(pwd)"')))
  assert.equal(result.stdout.includes(`SYSTEM_ATTEMPT=${request(trees[0]!, check('')).attempt}`), true)
  const lines = result.stdout.trim().split('\n')
  const env = Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  assert.ok(!result.stdout.includes('canary'))
  const allowed = new Set(['PATH', 'HOME', 'LANG', 'CI', 'SYSTEM_CHECK_NAME', 'SYSTEM_ATTEMPT', 'EXTRA', 'CWD', 'PWD', 'SHLVL', '_', 'OLDPWD'])
  assert.deepEqual(Object.keys(env).filter((k) => !allowed.has(k)), [])
  assert.deepEqual([env.PATH, env.CI, env.SYSTEM_CHECK_NAME, env.EXTRA], [process.env.PATH, '1', 'unit', 'yes'])
  const scratch = dirname(env.CWD!)
  assert.match(basename(scratch), /^system-check-/)
  assert.equal(dirname(scratch), tmp)
  assert.equal(dirname(env.HOME!), scratch)
})

test("reads: the operator's home, the Host home, the runtime directory and a hidden root are empty to the Check, except what was bound back", async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const dir = secretDir(t)
  const home = homedir()
  const hostHome = mkdtempSync(join(tmp, 'host-home-'))
  writeFileSync(join(hostHome, 'state.sqlite'), 'the-store')
  const saved = process.env.DSH_HOME
  process.env.DSH_HOME = hostHome
  t.after(() => (process.env.DSH_HOME = saved))
  const runtime = `/run/user/${userInfo().uid}`
  const script = [`ls -A "${home}"`, `ls -A "${hostHome}"; cat "${hostHome}/state.sqlite"`, `ls -A ${runtime}`, `ls -A ${dir}; cat ${dir}/secret`, `cat ${dir}/open/ok`].join('; echo ---; ')
  const result = await runner({ hide: [dir], readable: [join(dir, 'open')] }).run(request(trees[0]!, check(`{ ${script}; } 2>/dev/null`)))
  const [homeList = '', host = '', sockets = '', hidden = '', bound = ''] = result.stdout.split('---\n')

  const allowed = new Set(toolchainRoots(process.env.PATH, [home]).map((path) => path.slice(home.length + 1).split('/')[0]!))
  assert.deepEqual(homeList.split('\n').filter((name) => name && !allowed.has(name)), [], 'the home lists the toolchain directories only')
  assert.ok(readdirSync(home).some((name) => !allowed.has(name)), 'the real home holds more than the toolchain')
  assert.equal(host, '', 'the Host home is empty, a hidden root the config added does not take the default ones away')
  assert.equal(sockets, '', 'no session bus, service manager or key agent socket')
  assert.equal(hidden, 'open\n', 'the secret is gone; only the directory bound back is there')
  assert.equal(bound, 'readable-text')
})

test('writes: only the checkout, its HOME and a writable path the row names; the repository is read-only, and git works in the checkout', async (t) => {
  // Under /tmp, which is the Check's own: the repository is seen through its bound git directory alone.
  const { repository, trees } = await makeRepoIn('/tmp', t, { 'a.txt': 'one\n' })
  const cache = mkdtempSync('/var/tmp/system-cache-')
  const outside = `/var/tmp/system-outside-${process.pid}`
  const leak = `/tmp/system-leak-${process.pid}`
  t.after(() => [cache, outside, leak].forEach((path) => rmSync(path, { recursive: true, force: true })))
  const script = [
    `echo x > ${repository}/.git/planted; echo "gitdir=$?"`,
    `echo x > ${outside}; echo "outside=$?"`,
    `echo x > ${leak}; echo "tmp=$?"`,
    `echo x > ${cache}/hit; echo "cache=$?"`,
    'echo x > "$HOME/created"; echo "home=$?"',
    'echo changed >> a.txt; echo "checkout=$?"',
    'git rev-parse HEAD; git status --porcelain',
  ].join('\n')
  const result = await runner({ writable: [cache] }).run(request(trees[0]!, check(`{ ${script}\n} 2>/dev/null`)))
  assert.equal(result.stdout, `gitdir=2\noutside=2\ntmp=0\ncache=0\nhome=0\ncheckout=0\n${trees[0]!.commit}\n M a.txt\n`)
  assert.ok(!existsSync(join(repository, '.git', 'planted')) && !existsSync(outside))
  assert.ok(!existsSync(leak), 'the /tmp the Check wrote to was its own')
  assert.equal(readFileSync(join(cache, 'hit'), 'utf8'), 'x\n')
})

test('network false leaves the Check without a network interface', async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const result = await runner({ network: false }).run(request(trees[0]!, check("tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' '")))
  assert.equal(result.stdout.trim(), 'lo')
})

test('when the containment, or with the sandbox off the process namespace, cannot be made the runner rejects, and the command never runs', async (t) => {
  process.env.SYSTEM_TEST_CANARY = 'canary'
  t.after(() => delete process.env.SYSTEM_TEST_CANARY)
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const marker = join(tmp, 'ran')
  await assert.rejects(runner({ bwrap: '/nonexistent/bwrap' }).run(request(trees[0]!, check(`touch ${marker}`))), /containment is not available/)
  const fake = join(tmp, 'fake-bwrap')
  writeFileSync(fake, '#!/bin/sh\necho "no user namespaces" >&2\nexit 1\n', { mode: 0o755 })
  await assert.rejects(runner({ bwrap: fake }).run(request(trees[0]!, check(`touch ${marker}`))), /trial run .*no user namespaces/)
  assert.ok(!existsSync(marker))
  // With the sandbox off, as the row leaves it, the Check still needs its process namespace: a bubblewrap that fails is no Verdict.
  const uncontained = checkRunner({ bwrap: '/nonexistent/bwrap' }, { subprocess: tree.subprocess })
  const path = process.env.PATH
  const bin = mkdtempSync(join(tmp, 'bin-'))
  symlinkSync(fake, join(bin, 'bwrap'))
  process.env.PATH = `${bin}:${path}`
  try {
    await assert.rejects(uncontained.run(request(trees[0]!, check(`touch ${marker}`))), /no process namespace can be made: .*no user namespaces/)
  } finally {
    process.env.PATH = path
  }
  assert.ok(!existsSync(marker))
  await assertCleaned(repository, 'after a refusal')
  // Files, home and network are the operator's then.
  const open = await uncontained.run(request(trees[0]!, check('printf %s "$HOME"; test -z "$SYSTEM_TEST_CANARY"')))
  assert.deepEqual([open.exitCode, open.stdout], [0, homedir()], "the operator's home, and still none of the Host environment")
})

test('a mistake in the config of the checks row is refused with the name of the field', () => {
  const bad: [unknown, RegExp][] = [
    ['x', /config must be an object/],
    [{ network: 'no' }, /network must be a boolean/],
    [{ writable: ['relative'] }, /writable must be a list of absolute paths/],
    [{ bwrap: '' }, /bwrap must be a non-empty string/],
    [{ env: { A: 1 } }, /env.A must be a string/],
    [{ env: { HOME: '/elsewhere' } }, /env.HOME cannot be set/],
    [{ nonsense: 1 }, /unknown field nonsense/],
  ]
  for (const [config, message] of bad) assert.throws(() => checkRunner(config, { subprocess: tree.subprocess }), message)
})
