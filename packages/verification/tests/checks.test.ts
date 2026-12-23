/**
 * The Check runner on real git repositories, a real `ctx.subprocess` and the real bubblewrap. TMPDIR is a directory of
 * this file's own, so the scratch directories of the runs are all that is in it and "nothing left" can be counted.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { syncBuiltinESMExports } from 'node:module'
import os, { homedir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { addWorktree, git } from '@system/git'
import type { Check, CheckRequest } from '@system/work'
import { checkRunner } from '../src/checks.ts'
import { ContainmentError, toolchainRoots } from '../src/contain.ts'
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

/** For a test of the row's sandbox, which is bubblewrap. */
const LINUX = { skip: process.platform === 'darwin' && 'bubblewrap needs Linux' }
/** For a test that holds with the row's sandbox and without it: both, where there is bubblewrap. */
const SANDBOX = LINUX.skip ? [false] : [true, false]
const check = (run: string, timeoutSeconds = 60): Check => ({ name: 'unit', run, timeoutSeconds })
/** A runner with the sandbox on: what these tests are about. It is off unless the row says otherwise. */
const runner = (config: Record<string, unknown> = {}, deps: Record<string, number> = {}) => checkRunner({ sandbox: true, ...config }, { subprocess: tree.subprocess, ...deps })
const request = (subject: CheckRequest['subject'], c: Check, signal = new AbortController().signal, attempt = 'a-1'): CheckRequest => ({ work: 'w-1', attempt, subject, check: c, signal })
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

/** A sleep no other process has: its length carries a number of this run. A process ID would repeat in another namespace. macOS's sleep takes at most 2147483647 s. */
const RUN = randomInt(1e7, 1e8)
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

test("a Check runs on the exact commit, not on the repository's working tree, and returns its exit status and the end of its output", LINUX, async (t) => {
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

test('a command that outlives its limit times out, with the limit and the kill delay it was given, and a background child does not keep the run alive', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  for (const sandbox of SANDBOX) {
    // A background command of a non-interactive shell ignores the interrupt, so it holds the output until the kill delay.
    // Neither sleep ends by itself, and the backstop, which also ends a run, gives another status than the limit: 124 says
    // that the limit ended the command and the kill delay the background one.
    const result = await runner({ sandbox }, { killAfterMs: 10_000, backstopMs: 240_000 }).run(request(trees[0]!, check(`ps -o args= -p $PPID; ${nap(7)} & ${nap(7)}`, 1)))
    assert.deepEqual([result.timedOut, result.exitCode], [true, 124])
    // The command prints its parent, the `timeout` that holds it to both: seconds, whatever the machine takes to run it.
    assert.match(result.stdout, /^timeout -s INT -k 10 1 /)
    // The wait for the background sleep has the same delay, and only its length shows it: 11 s with the limit. A tenfold
    // delay is over the bound, and a slow machine has 49 s to spare.
    assert.ok(result.durationMs < 60_000, `the background child was ended after the kill delay: the run took ${result.durationMs} ms`)
    assert.equal(spawnPgrep(nap(7)), '', 'no sleep of the Check is left on the machine')
    await assertCleaned(repository, 'after a time-out')
  }
})

test("an abort during the run stops the command, rejects and cleans up; with the sandbox off the command may clean up first, and the operator's home holds nothing of the run at any time", async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const saved = process.env.HOME
  const home = (process.env.HOME = mkdtempSync(join(tmp, 'operator-home-')))
  t.after(() => (process.env.HOME = saved))
  // A systemd scope sends the command the TERM itself; without one it gets the interrupt of the runner.
  const cleaned = join(tmp, 'cleaned')
  const LIMIT_S = 120
  for (const sandbox of SANDBOX) {
    const controller = new AbortController()
    const pending = runner({ sandbox }).run(request(trees[0]!, check(`trap 'sleep 1; touch ${cleaned}; exit 1' INT TERM; ${nap(8)} & ${nap(8)}`, LIMIT_S), controller.signal))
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

test('settling one Attempt ends its Check, whose run then removes its scratch directory and checkout, and leaves those of another running Check alone', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const controller = new AbortController()
  const checker = checkRunner({}, { subprocess: tree.subprocess })
  // The ID of the one begins with the ID of the other. Settlement looks at every process of the user, so both are of this run.
  const [ending, other] = [`a-${RUN}.1`, `a-${RUN}.10`]
  const [ended, kept] = ([[9, ending], [10, other]] as const).map(([seconds, attempt]) => checker.run(request(trees[0]!, check(nap(seconds)), controller.signal, attempt)).catch((error: Error) => error))
  while (running(nap(9)) < 1 || running(nap(10)) < 1) await delay(20, undefined, { signal: t.signal })
  assert.equal(await checker.settle!(ending), true)
  assert.deepEqual([scratches(), running(nap(9)), running(nap(10))], [[`system-check-${other}`], 0, 1])
  await ended
  assert.deepEqual((await worktrees(repository)).slice(1), [`worktree ${join(tmp, `system-check-${other}`, 'work')}`])
  controller.abort()
  assert.equal((await kept as Error).name, 'AbortError')
  await assertCleaned(repository, 'after both ended')
})

test('a file of the checkout that cannot be deleted is reported, and the registration of the checkout is gone', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // Only another user's file resists the Host's own `chmod`, and a test cannot make one: here that `chmod` does nothing.
  const bin = mkdtempSync(join(tmp, 'bin-'))
  writeFileSync(join(bin, 'chmod'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  const attempt = `a-${RUN}.2`
  const scratch = join(tmp, `system-check-${attempt}`)
  t.after(() => {
    process.env.PATH = path
    execFileSync('chmod', ['-R', 'u+rwX', scratch])
    rmSync(scratch, { recursive: true, force: true })
  })
  // Without its file `.git` the checkout is damaged, whatever the deletion takes first.
  const command = check('rm .git && mkdir held && touch held/file && /bin/chmod 555 held')
  await assert.rejects(checkRunner({}, { subprocess: tree.subprocess }).run(request(trees[0]!, command, undefined, attempt)), /EACCES.*work/)
  assert.equal((await worktrees(repository)).length, 1)
})

test('settlement follows no link in the place of the scratch directory, runs git in the repository it is given and in none a file there names, and does not wait for one that never answers', async (t) => {
  // In a process of its own, with a limit from outside: git that waits for ever would keep this one too. `timeout` ends that git with it.
  const settling = (module: string, call: string) => {
    const code = `const { checkRunner, settleScratch } = await import(${JSON.stringify(new URL(`../src/${module}.ts`, import.meta.url).href)}); console.log(await ${call})`
    const { status, stdout, stderr } = spawnSync('timeout', ['-s', 'KILL', '60', process.execPath, '--input-type=module', '-e', code], { encoding: 'utf8' })
    return { status, stdout, stderr }
  }
  const settle = (...given: string[]) => settling('checks', `checkRunner({}, {}).settle(...${JSON.stringify(given)})`)
  const linked = `a-${RUN}.3`
  const target = mkdtempSync(join(tmp, 'target-'))
  const file = join(target, 'work', 'file')
  mkdirSync(dirname(file))
  writeFileSync(file, '', { mode: 0o400 })
  const link = join(tmp, `system-check-${linked}`)
  symlinkSync(target, link)
  t.after(() => rmSync(link, { force: true }))
  const left = settle(linked)
  assert.deepEqual([left.status, left.stdout], [0, 'true\n'])
  assert.equal(lstatSync(file, { throwIfNoEntry: false })?.mode.toString(8), '100400', 'what the link leads to is as it was')
  assert.ok(lstatSync(link).isSymbolicLink())
  assert.ok(left.stderr.includes(link), 'the link is reported')

  // Git waits for ever in a repository whose HEAD is a fifo.
  const silent = mkdtempSync(join(tmp, 'silent-'))
  await git(silent, ['init', '--quiet'])
  rmSync(join(silent, '.git', 'HEAD'))
  execFileSync('mkfifo', [join(silent, '.git', 'HEAD')])
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const named = `a-${RUN}.4`
  const scratch = join(tmp, `system-check-${named}`)
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  mkdirSync(scratch)
  await addWorktree(repository, join(scratch, 'work'), trees[0]!.commit)
  writeFileSync(join(scratch, 'repository'), silent)
  assert.deepEqual(settle(named, repository), { status: 0, stdout: 'true\n', stderr: '' })
  await assertCleaned(repository, 'after settlement', [basename(link)])

  mkdirSync(scratch)
  const late = settling('scratch', `settleScratch('check', ${JSON.stringify(named)}, ${JSON.stringify(silent)}, 500)`)
  assert.deepEqual([late.status, late.stdout, existsSync(scratch)], [0, 'true\n', false])
  assert.match(late.stderr, /took longer than 0\.5 s/)
})

test('a command that deletes its scratch directory, or moves it and puts a link there, keeps its result and leaves no registration, and nothing behind the link is changed', async (t) => {
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  // Git records the real path of a checkout, and cannot find it by another one once the directory is gone.
  const alias = join(tmp, 'alias')
  symlinkSync(tmp, alias)
  process.env.TMPDIR = alias
  const moved = join(tmp, 'moved')
  const attempts = [`a-${RUN}.5`, `a-${RUN}.6`] as const
  const link = join(alias, `system-check-${attempts[1]}`)
  t.after(() => {
    process.env.TMPDIR = tmp
    for (const path of [link, alias, moved]) rmSync(path, { recursive: true, force: true })
  })
  const reported: string[] = []
  t.mock.method(process.stderr, 'write', (text: string) => (reported.push(text), true))
  const run = async (attempt: string, command: string) => {
    const { exitCode } = await checkRunner({}, { subprocess: tree.subprocess }).run(request(trees[0]!, check(`s=$(dirname "$PWD"); cd /; ${command}`), undefined, attempt))
    return [exitCode, (await worktrees(repository)).length]
  }
  assert.deepEqual(await run(attempts[0], 'rm -rf "$s"'), [0, 1])
  assert.equal(reported.length, 0, 'nothing was left')
  assert.deepEqual(await run(attempts[1], `chmod 400 "$s/work/a.txt" && mv "$s" ${moved} && ln -s ${moved} "$s"`), [0, 1])
  assert.equal(lstatSync(join(moved, 'work', 'a.txt'), { throwIfNoEntry: false })?.mode.toString(8), '100400', 'what the link leads to is as it was')
  assert.ok(lstatSync(link).isSymbolicLink())
  assert.equal(reported.length, 1)
  assert.ok(reported[0]!.includes(link), 'the link is reported')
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

test('the command sees none of the Host environment: its own HOME inside the scratch, the PATH, and the variables the row gives it', LINUX, async (t) => {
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

test("reads: the operator's home, the Host home, the runtime directory and a hidden root are empty to the Check, except what was bound back", LINUX, async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const dir = secretDir(t)
  const home = homedir()
  const hostHome = mkdtempSync(join(tmp, 'host-home-'))
  writeFileSync(join(hostHome, 'state.sqlite'), 'the-store')
  const saved = process.env.DSH_HOME
  process.env.DSH_HOME = hostHome
  t.after(() => (process.env.DSH_HOME = saved))
  const runtime = `/run/user/${userInfo().uid}`
  // A `bin` directly in a hidden root brings back itself, not the root.
  const path = process.env.PATH
  mkdirSync(join(dir, 'bin'))
  process.env.PATH = `${path}:${join(dir, 'bin')}`
  t.after(() => (process.env.PATH = path))
  const unnamed = secretDir(t)
  const script = [`ls -A "${home}"`, `ls -A "${hostHome}"; cat "${hostHome}/state.sqlite"`, `ls -A ${runtime}`, `ls -A ${dir}; cat ${dir}/secret`, `cat ${dir}/open/ok`, `cat ${unnamed}/secret`].join('; echo ---; ')
  const result = await runner({ hide: [dir], readable: [join(dir, 'open')] }).run(request(trees[0]!, check(`{ ${script}; } 2>/dev/null`)))
  const [homeList = '', host = '', sockets = '', hidden = '', bound = '', elsewhere = ''] = result.stdout.split('---\n')

  const allowed = new Set(toolchainRoots(process.env.PATH, [home]).map((path) => path.slice(home.length + 1).split('/')[0]!))
  assert.deepEqual(homeList.split('\n').filter((name) => name && !allowed.has(name)), [], 'the home lists the toolchain directories only')
  assert.ok(readdirSync(home).some((name) => !allowed.has(name)), 'the real home holds more than the toolchain')
  assert.equal(host, '', 'the Host home is empty, a hidden root the config added does not take the default ones away')
  assert.equal(sockets, '', 'no session bus, service manager or key agent socket')
  assert.equal(hidden, 'bin\nopen\n', 'the secret is gone; only the directories bound back are there')
  assert.equal(bound, 'readable-text')
  assert.equal(elsewhere, '', 'a directory outside the system directories is hidden without being named')

  // Those homes lie in directories that are hidden for every Check. In a system directory, which stays in view, only their own
  // denial hides them. The test cannot make one there, so two that every machine has stand for them.
  const [inUse, operator] = ['/usr/share', '/etc/pam.d']
  for (const path of [inUse, operator]) assert.ok(readdirSync(path).length > 0, path)
  process.env.DSH_HOME = inUse
  const account = userInfo()
  t.mock.method(os, 'userInfo', () => ({ ...account, homedir: operator }))
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  const system = await runner().run(request(trees[0]!, check(`ls -A ${inUse}; echo ---; ls -A ${operator}`)))
  assert.deepEqual([system.exitCode, system.stdout], [0, '---\n'], "the Host home and the operator's home are hidden wherever they are")
})

test('writes: only the checkout, its HOME and a writable path the row names; the repository is read-only, and git works in the checkout', LINUX, async (t) => {
  // Under /tmp, which is the Check's own: the repository is seen through its bound git directory alone.
  const { repository, trees } = await makeRepoIn('/tmp', t, { 'a.txt': 'one\n' })
  const cache = mkdtempSync('/var/tmp/system-cache-')
  const outside = `/var/tmp/system-outside-${process.pid}`
  const leak = `/tmp/system-leak-${process.pid}`
  t.after(() => [cache, outside, leak].forEach((path) => rmSync(path, { recursive: true, force: true })))
  const script = [
    `echo x > ${repository}/.git/planted; echo "gitdir=$?"`,
    `echo x > ${outside}; echo "outside=$?"`,
    `echo "root=$(grep -c '^[^ ]* / [^ ]* ro[, ]' /proc/mounts)"`,
    `echo x > ${leak}; echo "tmp=$?"`,
    `echo x > ${cache}/hit; echo "cache=$?"`,
    'echo x > "$HOME/created"; echo "home=$?"',
    'echo changed >> a.txt; echo "checkout=$?"',
    'git rev-parse HEAD; git status --porcelain',
  ].join('\n')
  const result = await runner({ writable: [cache] }).run(request(trees[0]!, check(`{ ${script}\n} 2>/dev/null`)))
  assert.equal(result.stdout, `gitdir=2\noutside=0\nroot=1\ntmp=0\ncache=0\nhome=0\ncheckout=0\n${trees[0]!.commit}\n M a.txt\n`)
  assert.ok(!existsSync(join(repository, '.git', 'planted')) && !existsSync(outside) && !existsSync(leak), 'the /tmp and /var/tmp the Check wrote to were its own')
  assert.equal(readFileSync(join(cache, 'hit'), 'utf8'), 'x\n')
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
  const code = 'Promise.all(JSON.parse(Buffer.from(process.argv[1],"base64")).map(a=>new Promise(d=>{const s=require("net").connect(typeof a==="number"?{port:a,host:"127.0.0.1"}:{path:a});s.on("connect",()=>{d(true);s.destroy()}).on("error",()=>d(false))}))).then(r=>console.log(JSON.stringify(r)))'
  return `node -e '${code}' ${Buffer.from(JSON.stringify(addresses)).toString('base64')}`
}

/** A directory of the test's own outside /tmp, removed when the test ends. */
function directory(t: TestContext, prefix: string): string {
  const dir = mkdtempSync(prefix)
  t.after(() => {
    chmodSync(dir, 0o700)
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

test('no Unix socket of the machine answers a contained Check, wherever its file is and whatever its name, but one the row names itself', LINUX, async (t) => {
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
  const python = spawn('python3', ['-c', 'import os,socket,sys; s=socket.socket(socket.AF_UNIX); s.bind(os.fsencode(sys.argv[1])+b"/\\xff"); s.listen(); print(flush=True); sys.stdin.read()', bytes], { stdio: ['pipe', 'pipe', 'inherit'] })
  t.after(() => python.kill())
  await once(python.stdout, 'data')
  // Connecting is all that is done to the container daemon of the machine, where there is one.
  const docker = existsSync('/run/docker.sock') ? ['/run/docker.sock'] : []
  const closed = [...files.slice(1), join(alias, 's'), ...docker]
  const command = check(`${connects([files[0]!, ...closed])}; git rev-parse HEAD; ls -A ${bytes} | wc -l`)

  const open = await runner({ sandbox: false }).run(request(trees[0]!, command))
  assert.deepEqual((JSON.parse(open.stdout.split('\n')[0]!) as boolean[]).slice(0, 6), Array(6).fill(true), 'with the sandbox off every socket of the test answers')
  const result = await runner({ readable: [opened, alias, lines, bytes, files[0]!] }).run(request(trees[0]!, command))
  const [list = '', head, unprintable] = result.stdout.split('\n')
  const answered = JSON.parse(list) as boolean[]
  assert.deepEqual(closed.filter((_, i) => answered[i + 1]), [], 'sockets that answered')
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
  const seen = execFileSync('bwrap', ['--dev-bind', '/', '/', '--tmpfs', '/usr/src', '--tmpfs', '/run', '--', process.execPath, '--input-type=module', '-e', inside], { encoding: 'utf8', timeout: 30_000 })
  assert.deepEqual(seen.split('\n').filter(Boolean).sort(), ['/usr/src/hidden ', '/usr/src/kept ', '/usr/src/link kept', '/var/tmp '], 'a system directory without its socket and with its symlink, what is hidden in it stays hidden, /run is empty, and /var has only a private tmp')
})

test('a directory that cannot be shown without its socket is refused by its name, with what the operator can change', LINUX, async (t) => {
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
      assert.ok(error instanceof ContainmentError, `${name}: ${error.stack}`)
      assert.match(error.message, why)
      for (const part of [dir, '`readable`', '`hide`']) assert.ok(error.message.includes(part), `${name}: ${error.message}`)
      return true
    })
  }
})

test('the shared network keeps name resolution, the loopback address and abstract sockets; network false leaves no interface and closes both', LINUX, async (t) => {
  const { trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const abstract = `\0system-test-${RUN}`
  await listen(t, abstract)
  const { port } = await listen(t, 0) as AddressInfo
  // A sandbox around this test can hide the file, and then there is no name resolution to keep.
  let resolver: string | undefined
  try {
    resolver = readFileSync('/etc/resolv.conf', 'utf8')
  } catch {}
  const command = check(`${connects([port, abstract])}; tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' ' | sort | head -c 200 >&2${resolver === undefined ? '' : '; cat /etc/resolv.conf'}`)
  const shared = await runner().run(request(trees[0]!, command))
  assert.equal(shared.stdout, `[true,true]\n${resolver ?? ''}`)
  const own = await runner({ network: false }).run(request(trees[0]!, command))
  assert.equal(own.stdout.split('\n')[0], '[false,false]')
  assert.equal(own.stderr.trim(), 'lo')
})

test('when the containment, or with the sandbox off the process namespace, cannot be made the runner rejects, and the command never runs', LINUX, async (t) => {
  process.env.SYSTEM_TEST_CANARY = 'canary'
  t.after(() => delete process.env.SYSTEM_TEST_CANARY)
  const { repository, trees } = await makeRepo(t, { 'a.txt': 'one\n' })
  const marker = join(tmp, 'ran')
  await assert.rejects(runner({ bwrap: '/nonexistent/bwrap' }).run(request(trees[0]!, check(`touch ${marker}`))), /containment is not available/)
  const fake = join(tmp, 'fake-bwrap')
  writeFileSync(fake, '#!/bin/sh\necho "no user namespaces" >&2\nexit 1\n', { mode: 0o755 })
  await assert.rejects(runner({ bwrap: fake }).run(request(trees[0]!, check(`touch ${marker}`))), /trial run .*no user namespaces/)
  // What a policy binds may go between the trial and the run: bubblewrap then ends with a status a Check could give.
  const late = join(tmp, 'late-bwrap')
  writeFileSync(late, '#!/bin/sh\nfor last; do :; done\n[ "$last" = /bin/true ] && exec bwrap "$@"\necho "source path is gone" >&2\nexit 1\n', { mode: 0o755 })
  await assert.rejects(runner({ bwrap: late }).run(request(trees[0]!, check(`touch ${marker}`))), /containment is not available: .*source path is gone/)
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
