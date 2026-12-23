/** The macOS implementation of the process namespace: with the real programs on macOS, with stand-ins elsewhere (support/macos.ts). */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { domain, look, macos as macosPlatform, recordPath, run, type Job } from '../src/macos.ts'
import { probeNamespace, settleAttempt } from '../src/processes.ts'
import { macosHere } from './support/macos.ts'

const BOUND = { timeout: 300_000 }
type Here = ReturnType<typeof macosHere>

const alive = (pid: number) => {
  try { process.kill(pid, 0) } catch { return false }
  return process.platform !== 'linux' || !/^State:\s*Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'))
}
async function until<T>(t: TestContext, find: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> {
  for (;;) {
    const found = await find()
    if (found) return found
    await delay(20, undefined, { signal: t.signal })
  }
}

/** Start a command as a caller does: in a group of its own, with exactly this environment. */
function start(t: TestContext, here: Here, attempt: string, argv: string[], env: Record<string, string> = {}) {
  const [file, ...args] = here.platform.argv(argv, [])
  const child = spawn(file!, args, { cwd: here.root, env: { PATH: process.env.PATH!, SYSTEM_ATTEMPT: attempt, ...env }, detached: true })
  const ended = once(child, 'close').then(([code, signal]) => ({ code, signal }))
  let stderr = ''
  child.stderr!.on('data', chunk => { stderr += chunk })
  t.after(async () => {
    try { process.kill(-child.pid!, 'SIGKILL') } catch {}
    await ended
    await settleAttempt(attempt, here.platform)
  })
  return { child, ended, stderr: () => stderr }
}
const group = (child: ChildProcess, signal: NodeJS.Signals) => process.kill(-child.pid!, signal)

/** A command that leaves a child which forked twice, in a session of its own and with no environment, and writes its ID to `file`. */
const strayed = (file: string) => `perl -MPOSIX -e 'exit if fork; POSIX::setsid(); exit if fork; open my $f, ">", "$ARGV[0].new"; print $f $$; close $f; rename "$ARGV[0].new", $ARGV[0]; %ENV = (); exec "/bin/sleep", "300"' '${file}' > /dev/null 2>&1; while [ ! -e '${file}' ]; do sleep 0.02; done`
const numberIn = (file: string) => existsSync(file) && Number(readFileSync(file, 'utf8'))

const jobs = (here: Here, attempt: string): Job[] => existsSync(here.records)
  ? readdirSync(here.records).filter(name => name.startsWith(`${encodeURIComponent(attempt)}+`)).map(name => JSON.parse(readFileSync(join(here.records, name), 'utf8')))
  : []
/** The process of the job that runs the command, the inside part. */
async function inside(here: Here, { label }: Job): Promise<number> {
  const line = (await run(here.tools.ps, ['-axww', '-o', 'pid=', '-o', 'command='])).stdout.split('\n').find(one => one.includes(' inside ') && one.includes(label))
  return Number.parseInt(line!)
}
/** What is left of a job, in words; none when launchd does not know it, its coalition is empty and its files are gone. */
async function left(here: Here, attempt: string, job: Job): Promise<string[]> {
  const { pids } = await look(here.tools, [job.coalition!])
  const found = [...(pids.length ? ['processes'] : []), ...(existsSync(job.directory) ? ['the directory'] : []), ...(jobs(here, attempt).length ? ['the record'] : [])]
  // Asked last, because launchctl answers by removing the job.
  return found.length || (await run(here.tools.launchctl, ['bootout', `${domain()}/${job.label}`])).code !== 0 ? found : ['the job']
}

test('a command ends only when all it started has, its output and exit status arrive whole, and no value of its environment is written down', BOUND, async t => {
  const here = macosHere(t)
  const secret = `a-login-${randomUUID()}`
  const file = join(here.root, 'pid')
  const bytes = 10 * 1024 * 1024
  // Every line is another one, so that a part lost, repeated or moved shows.
  const print = `const { createHash } = require('node:crypto'); let text = ''; for (let i = 0; text.length < ${bytes}; i++) text += i + '\\n'; process.stderr.write(createHash('sha256').update(text).digest('hex') + ' ' + process.env.LOGIN + ' ' + process.cwd() + ' '); process.stdout.write(text)`
  const { child, ended, stderr } = start(t, here, 'w-1/a-1', ['/bin/sh', '-c', `${strayed(file)}; cat >&2; read go < '${here.root}/go'; "$0" -e "$1"; exit 7`, process.execPath, print], { LOGIN: secret })
  await run('/usr/bin/mkfifo', [join(here.root, 'go')])
  child.stdin!.end('what stdin said ')
  const pid = await until(t, () => numberIn(file))
  const [job] = jobs(here, 'w-1/a-1')
  const written = [...readdirSync(job!.directory), '../record'].map(name => name === '../record' ? readFileSync(recordPath(here.records, 'w-1/a-1', job!.label), 'utf8') : /^std|^control/.test(name) ? '' : readFileSync(join(job!.directory, name), 'utf8')).join()
  assert.match(written, /<plist/)
  const listed = (await run(here.tools.ps, ['-axww', '-o', 'pid=', '-o', 'command='])).stdout
  assert.match(listed, new RegExp(job!.label))
  assert.deepEqual([written.includes(secret), listed.includes(secret)], [false, false], 'in no file and no argument list')
  writeFileSync(join(here.root, 'go'), 'go\n')
  const hash = createHash('sha256')
  let size = 0
  let stalled = false
  child.stdout!.on('data', chunk => {
    hash.update(chunk)
    size += chunk.length
    // A reader that takes the end late: the command has ended by then, and what it wrote is still on its way.
    if (stalled || size < bytes - 400_000) return
    stalled = true
    child.stdout!.pause()
    setTimeout(() => child.stdout!.resume(), 1_500)
  })
  assert.deepEqual(await ended, { code: 7, signal: null }, stderr())
  assert.equal(alive(pid), false, 'the child that left the group, the session and the environment has ended')
  assert.equal(stderr(), `what stdin said ${hash.digest('hex')} ${secret} ${realpathSync(here.root)} `)
  assert.ok(size >= bytes)
  assert.deepEqual(await left(here, 'w-1/a-1', job!), [])
  // As in a process namespace: 128 and the number of a signal, and 127 for a command that is not there.
  assert.deepEqual(await start(t, here, 'w-1/a-2', ['/bin/sh', '-c', 'kill -KILL $$']).ended, { code: 137, signal: null })
  const missing = start(t, here, 'w-1/a-3', ['no-such-command'])
  assert.deepEqual(await missing.ended, { code: 127, signal: null })
  assert.match(missing.stderr(), /not found/)
})

test('TERM gives the command its grace, and a KILL of the outside or the inside part leaves nothing behind', BOUND, async t => {
  const here = macosHere(t)
  /** A command that a TERM lets clean up, with a child that no signal to a group reaches. */
  const running = async (attempt: string, options: '--die-with-parent'[] = [], caller: string[] = []) => {
    const file = join(here.root, `${encodeURIComponent(attempt)}.pid`)
    const cleaned = `${file}.cleaned`
    const command = ['/bin/sh', '-c', `trap 'sleep 0.3; echo yes > "${cleaned}"; exit 5' TERM; ${strayed(file)}; while :; do sleep 0.05; done`]
    const started = start(t, { ...here, platform: { ...here.platform, argv: argv => [...caller, ...here.platform.argv(argv, options)] } }, attempt, command)
    const pid = await until(t, () => numberIn(file))
    return { ...started, pid, cleaned: () => existsSync(cleaned), job: jobs(here, attempt)[0]! }
  }
  const aborted = await running('abort')
  group(aborted.child, 'SIGTERM')
  assert.deepEqual([await aborted.ended, aborted.cleaned(), alive(aborted.pid)], [{ code: 5, signal: null }, true, false], aborted.stderr())
  assert.deepEqual(await left(here, 'abort', aborted.job), [])

  const alone = await running('alone', ['--die-with-parent'])
  alone.child.kill('SIGTERM')
  await alone.ended
  assert.deepEqual([alone.cleaned(), alive(alone.pid)], [false, false], 'a caller that signals one process gets no grace')
  const callerless = await running('callerless', ['--die-with-parent'], ['/bin/sh', '-c', '"$@" & wait', 'caller'])
  callerless.child.kill('SIGKILL')
  await until(t, async () => !(await left(here, 'callerless', callerless.job)).length)
  assert.equal(alive(callerless.pid), false, 'nor does a command whose caller is gone')

  const outside = await running('outside')
  group(outside.child, 'SIGKILL')
  await until(t, async () => !(await left(here, 'outside', outside.job)).length)
  assert.equal(alive(outside.pid), false)

  const lost = await running('inside')
  process.kill(await inside(here, lost.job), 'SIGKILL')
  assert.deepEqual(await lost.ended, { code: 137, signal: null })
  assert.deepEqual([await left(here, 'inside', lost.job), alive(lost.pid)], [[], false], lost.stderr())
})

test('an Attempt that lost both parts is settled by its record: true only after an empty look, false when nothing can look or a process stays, and no other Attempt is touched', BOUND, async t => {
  const here = macosHere(t)
  /** Kill both parts at once: only what the command left is there, and nothing in it names the Attempt. */
  const orphaned = async (attempt: string) => {
    const file = join(here.root, `${attempt}.pid`)
    const { child, ended } = start(t, here, attempt, ['/bin/sh', '-c', `${strayed(file)}; exec sleep 300`])
    const pid = await until(t, () => numberIn(file))
    const [job] = jobs(here, attempt)
    const main = await inside(here, job!)
    process.kill(main, 'SIGSTOP')
    group(child, 'SIGKILL')
    await ended
    process.kill(main, 'SIGKILL')
    return { pid, job: job! }
  }
  const settle = (attempt: string, tools = {}) => settleAttempt(attempt, macosPlatform({ tools: { ...here.tools, ...tools }, records: here.records }))
  const one = await orphaned('w-1.implement.1')
  const other = await orphaned('w-1.implement.11')
  for (const tool of ['ps', 'perl', 'sysctl']) {
    assert.equal(await settle('w-1.implement.1', { [tool]: '/usr/bin/false' }), false, `${tool} fails`)
    assert.equal(alive(one.pid), true)
  }
  const kill = t.mock.method(process, 'kill', () => true)
  assert.equal(await settle('w-1.implement.1'), false, 'a process that its KILL does not end')
  kill.mock.restore()
  assert.equal(await settle('w-1.implement.1', { launchctl: '/usr/bin/false' }), false, 'the job cannot be removed')
  assert.equal(alive(one.pid), false)
  assert.equal(await settle('w-1.implement.1'), true)
  assert.deepEqual(await left(here, 'w-1.implement.1', one.job), [])
  assert.equal(alive(other.pid), true, 'the other Attempt goes on')

  // The number of its coalition is another one's after a restart of the machine.
  const path = recordPath(here.records, 'w-old.implement.1', other.job.label)
  const directory = join(here.root, 'old')
  mkdirSync(directory)
  writeFileSync(path, JSON.stringify({ ...other.job, directory, boot: 'an earlier start' }))
  assert.equal(await settle('w-old.implement.1'), true)
  assert.deepEqual([alive(other.pid), existsSync(path), existsSync(directory)], [true, false, false])

  writeFileSync(path, '{')
  assert.equal(await settle('w-old.implement.1'), false, 'a record that cannot be read')
  assert.equal(await settle('w-1.implement.11'), true)
  assert.equal(alive(other.pid), false)

  // What is in no coalition of the Attempt is found by its mark, and one that only names the mark is not it.
  const marked = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { SYSTEM_ATTEMPT: 'w-2.implement.1' } })
  const naming = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'SYSTEM_ATTEMPT=w-2.implement.1'], { env: {} })
  const ends = [once(marked, 'exit'), once(naming, 'exit')]
  t.after(async () => { marked.kill('SIGKILL'); naming.kill('SIGKILL'); await Promise.all(ends) })
  assert.equal(await settle('w-2.implement.1'), true)
  await ends[0]
  assert.deepEqual([naming.exitCode, naming.signalCode], [null, null])
})

test('a trial run says which program fails where no such job can be made', BOUND, async t => {
  const here = macosHere(t)
  await probeNamespace({}, here.platform)
  for (const [tool, path, reason] of [['launchctl', '/usr/bin/false', /bootstrap failed: exit status 1/], ['sandboxExec', '/no/sandbox-exec', /\/no\/sandbox-exec/], ['perl', '/usr/bin/false', /\/usr\/bin\/false failed/]] as const) {
    await assert.rejects(probeNamespace({}, macosPlatform({ tools: { ...here.tools, [tool]: path }, records: here.records })), (error: Error) => {
      assert.match(error.message, /^no launchd job can be made for a command: a trial run failed \(/)
      assert.match(error.message, reason)
      return true
    })
  }
  assert.equal(existsSync(here.records), false, 'a trial of the Host itself records nothing')
})

test('a command signals what it started, a child that left its session too, and nothing else, and ps answers it', { ...BOUND, skip: process.platform !== 'darwin' && 'needs the sandbox-exec of macOS' }, async t => {
  const here = macosHere(t)
  const file = join(here.root, 'pid')
  const bystander = spawn('/bin/sleep', ['300'])
  const gone = once(bystander, 'exit')
  t.after(async () => { bystander.kill('SIGKILL'); await gone })
  const { child, ended, stderr } = start(t, here, 'signals', ['/bin/sh', '-c', `${strayed(file)}; kill -0 "$(cat '${file}')" && echo own; kill -KILL ${bystander.pid} || echo refused; ps -p $$ -o pid= > /dev/null && echo listed`])
  let stdout = ''
  child.stdout!.on('data', chunk => { stdout += chunk })
  assert.deepEqual(await ended, { code: 0, signal: null }, stderr())
  assert.equal(stdout, 'own\nrefused\nlisted\n')
  assert.deepEqual([bystander.exitCode, bystander.signalCode], [null, null])
})
