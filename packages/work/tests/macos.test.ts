/** The macOS implementation of the process namespace: with the real programs on macOS, with stand-ins elsewhere (support/macos.ts). */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { bootSession, domain, emptyCoalition, look, macos as macosPlatform, recorded, recordPath as recordOf, run, type Job } from '../src/macos.ts'
import { probeNamespace, settleAttempt as settleMarked } from '../src/processes.ts'
import { macosHere } from './support/macos.ts'

const BOUND = { timeout: 300_000 }
type Here = ReturnType<typeof macosHere>

const RUN = randomInt(1e6, 1e7)
/** An Attempt ID as the tests write it, made one of this run alone: a settlement ends every process of the user with its mark. */
const own = (attempt: string) => attempt && `${RUN}-${attempt}`
const recordPath = (records: string, attempt: string, label: string) => recordOf(records, own(attempt), label)
const settleAttempt = (attempt: string, platform: Here['platform']) => settleMarked(own(attempt), platform)

const alive = (pid: number) => {
  // It can end between the signal and the read, too.
  try {
    process.kill(pid, 0)
    return process.platform !== 'linux' || !/^State:\s*Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'))
  } catch {
    return false
  }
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
  const child = spawn(file!, args, { cwd: here.root, env: { PATH: process.env.PATH!, SYSTEM_ATTEMPT: own(attempt), ...env }, detached: true })
  const ended = once(child, 'close').then(([code, signal]) => ({ code, signal }))
  let stderr = ''
  child.stderr!.on('data', (chunk) => {
    stderr += chunk
  })
  t.after(async () => {
    try {
      process.kill(-child.pid!, 'SIGKILL')
    } catch {}
    await ended
    await settleAttempt(attempt, here.platform)
  })
  return { child, ended, stderr: () => stderr }
}
const group = (child: ChildProcess, signal: NodeJS.Signals) => process.kill(-child.pid!, signal)
/** Wait for every part that runs at once, so that none still runs when the test ends, then fail as the first in the list that failed. */
async function together(parts: Promise<unknown>[]): Promise<void> {
  for (const part of await Promise.allSettled(parts)) if (part.status === 'rejected') throw part.reason
}

/** A command that leaves a child which forked twice, in a session of its own and with no environment, and writes its ID to `file`. */
const strayed = (file: string) =>
  `perl -MPOSIX -e 'exit if fork; POSIX::setsid(); exit if fork; open my $f, ">", "$ARGV[0].new"; print $f $$; close $f; rename "$ARGV[0].new", $ARGV[0]; %ENV = (); exec "/bin/sleep", "300"' '${file}' > /dev/null 2>&1; while [ ! -e '${file}' ]; do sleep 0.02; done`
const numberIn = (file: string) => existsSync(file) && Number(readFileSync(file, 'utf8'))

/** Where a second link keeps the log of a job past its directory: beside that, because the temporary directory of the test can be on another file system. */
function keptLog(t: TestContext, directory: string): string {
  const kept = mkdtempSync(join(dirname(directory), 'system-macos-log-'))
  t.after(() => rmSync(kept, { recursive: true, force: true }))
  return join(kept, 'log')
}

const jobs = (here: Here, attempt: string): Job[] => recorded(here.records, own(attempt)).map(({ job }) => job)
/** The process of the job that runs the command, the inside part. */
async function inside(here: Here, { label }: Job): Promise<number> {
  const line = (await run(here.tools.ps, ['-axww', '-o', 'pid=', '-o', 'command='])).stdout
    .split('\n')
    .find((one) => one.includes(' inside ') && one.includes(label))
  return Number.parseInt(line!)
}
/** What is left of a job, in words; none when launchd does not know it, its coalition is empty and its files are gone. */
async function left(here: Here, attempt: string, job: Job): Promise<string[]> {
  const { pids } = await look(here.tools, [job.coalition!])
  const found = [
    ...(pids.length ? ['processes'] : []),
    ...(existsSync(job.directory) ? ['the directory'] : []),
    ...(jobs(here, attempt).length ? ['the record'] : []),
  ]
  // Asked last, because launchctl answers by removing the job.
  return found.length || (await run(here.tools.launchctl, ['bootout', `${domain()}/${job.label}`])).code !== 0 ? found : ['the job']
}
/** Whoever is left cleans up by itself, in a while. The files go last, so a job that is still there then is one that stays. */
async function nothingLeft(here: Here, attempt: string, job: Job, message?: string) {
  const until = Date.now() + 60_000
  let found: string[]
  do {
    await delay(50)
    found = await left(here, attempt, job)
  } while (found.length && found[0] !== 'the job' && Date.now() < until)
  assert.deepEqual(found, [], message)
}
type Moment = 'session' | 'bootstrap' | 'look' | 'empty' | 'bootout'
/**
 * The same with sysctl, perl and launchctl behind scripts that say when the job is at a moment, and keep it there while
 * `hold` is on: before the machine's start is known and anything is recorded, before the job is made, at its look for its
 * own coalition, at the look for what a command left, after its removal.
 */
function watched(here: Here) {
  const at = (name: string) => join(here.root, name)
  const script = (name: string, text: string) => {
    writeFileSync(at(name), `#!/bin/sh\ncd '${here.root}'\nhere() { : > "at-$1"; while [ -e "hold-$1" ]; do sleep 0.02; done; }\n${text}`, { mode: 0o755 })
    return at(name)
  }
  const sysctl = script('sysctl', `here session; exec '${here.tools.sysctl}' "$@"\n`)
  const perl = script(
    'perl',
    `[ ! -e fail-once ] || { rm fail-once; exit 1; }
[ ! -e fail ] || { echo >> failed; exit 1; }
[ $# = 3 ] || { here empty; exec '${here.tools.perl}' "$@"; }
own=$('${here.tools.perl}' "$@") || exit
[ -e coalition ] || { echo "$own" > own; echo "$PPID" > main; mv own coalition; }
here look
echo "$own"
`,
  )
  const launchctl = script(
    'launchctl',
    `[ "$1" = bootout ] || { cp "$3" plist; echo "$3" > path; here bootstrap; exec '${here.tools.launchctl}' "$@"; }
# As of a removal that is still under way.
[ -e asked-again ] || { : > asked-again; exit 36; }
'${here.tools.launchctl}' "$@"; code=$?
here bootout
exit $code
`,
  )
  return {
    here: { ...here, platform: macosPlatform({ tools: { ...here.tools, sysctl, perl, launchctl }, records: here.records }) },
    hold: (moment: Moment) => writeFileSync(at(`hold-${moment}`), ''),
    release: (moment: Moment) => rmSync(at(`hold-${moment}`)),
    reached: (t: TestContext, moment: Moment) => until(t, () => existsSync(at(`at-${moment}`))),
    main: () => numberIn(at('main')) as number,
    /** Known without a record. The coalition is of a job that came to its look. */
    job: (): Job => ({
      label: /system\.[0-9a-f-]+/.exec(readFileSync(at('plist'), 'utf8'))![0],
      directory: dirname(readFileSync(at('path'), 'utf8').trim()),
      boot: '',
      coalition: existsSync(at('coalition')) ? readFileSync(at('coalition'), 'utf8').trim() : '0',
    }),
  }
}

test('the records of an Attempt are read without one that is removed after the listing, and one that cannot be read otherwise is an error', (t) => {
  const here = macosHere(t)
  mkdirSync(here.records, { recursive: true })
  const job: Job = { label: 'system.kept', directory: here.root, boot: 'A-BOOT', coalition: '1' }
  writeFileSync(recordPath(here.records, 'w-1/a-1', job.label), JSON.stringify(job))
  // A link to nothing is listed and then not there, as a file removed in between is.
  symlinkSync(join(here.root, 'removed'), recordPath(here.records, 'w-1/a-1', 'system.removed'))
  assert.deepEqual(jobs(here, 'w-1/a-1'), [job])
  mkdirSync(recordPath(here.records, 'w-1/a-1', 'system.directory'))
  assert.throws(() => jobs(here, 'w-1/a-1'), { code: 'EISDIR' })
})

test(
  'a command ends only when all it started has, its output and exit status arrive whole, and no value of its environment is written down',
  BOUND,
  async (t) => {
    const here = macosHere(t)
    const secret = `a-login-${randomUUID()}`
    const file = join(here.root, 'pid')
    const bytes = 10 * 1024 * 1024
    // Every line is another one, so that a part lost, repeated or moved shows.
    const print = `const { createHash } = require('node:crypto'); let text = ''; for (let i = 0; text.length < ${bytes}; i++) text += i + '\\n'; process.stderr.write(createHash('sha256').update(text).digest('hex') + ' ' + process.env.LOGIN + ' ' + process.cwd() + ' '); process.stdout.write(text)`
    const { child, ended, stderr } = start(
      t,
      here,
      'w-1/a-1',
      ['/bin/sh', '-c', `${strayed(file)}; cat >&2; read go < '${here.root}/go'; "$0" -e "$1"; exit 7`, process.execPath, print],
      { LOGIN: secret },
    )
    await run('/usr/bin/mkfifo', [join(here.root, 'go')])
    child.stdin!.end('what stdin said ')
    const pid = await until(t, () => numberIn(file))
    const [job] = jobs(here, 'w-1/a-1')
    const written = [...readdirSync(job!.directory), '../record']
      .map((name) =>
        name === '../record'
          ? readFileSync(recordPath(here.records, 'w-1/a-1', job!.label), 'utf8')
          : /^std|^control/.test(name)
            ? ''
            : readFileSync(join(job!.directory, name), 'utf8'),
      )
      .join()
    assert.match(written, /<plist/)
    const listed = (await run(here.tools.ps, ['-axww', '-o', 'pid=', '-o', 'command='])).stdout
    assert.match(listed, new RegExp(job!.label))
    assert.deepEqual([written.includes(secret), listed.includes(secret)], [false, false], 'in no file and no argument list')
    writeFileSync(join(here.root, 'go'), 'go\n')
    const hash = createHash('sha256')
    let size = 0
    let stalled = false
    child.stdout!.on('data', (chunk) => {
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
    // Three more, each with one answer to give, run at once.
    const made = join(here.root, 'made')
    const killed = start(t, here, 'w-1/a-2', ['/bin/sh', '-c', 'kill -KILL $$'])
    const missing = start(t, here, 'w-1/a-3', ['no-such-command'])
    const umask = process.umask(0o077)
    let masked: ReturnType<typeof start>
    try {
      masked = start(t, here, 'w-1/a-4', ['/bin/sh', '-c', `: > '${made}'`])
    } finally {
      process.umask(umask)
    }
    // As in a process namespace: 128 and the number of a signal, and 127 for a command that is not there.
    assert.deepEqual(
      await Promise.all([killed, missing, masked].map(({ ended }) => ended)),
      [137, 127, 0].map((code) => ({ code, signal: null })),
      masked.stderr(),
    )
    assert.match(missing.stderr(), /not found/)
    assert.equal(statSync(made).mode & 0o777, 0o600, "a file the command makes gets the modes of the caller's umask, not those of launchd")
  },
)

test(
  'TERM and the settlement give the command its grace, one whose caller is gone ends or never runs, and a KILL of the outside or the inside part leaves nothing behind',
  BOUND,
  async (t) => {
    const here = macosHere(t)
    /** A command that a TERM lets clean up, also when more of them follow, with a child that no signal to a group reaches. */
    const running = async (here: Here, attempt: string, argv = (command: readonly string[]) => here.platform.argv(command, [])) => {
      const file = join(here.root, `${encodeURIComponent(attempt)}.pid`)
      const cleaned = `${file}.cleaned`
      const command = ['/bin/sh', '-c', `trap 'trap "" TERM; sleep 0.3; echo yes > "${cleaned}"; exit 5' TERM; ${strayed(file)}; while :; do sleep 0.05; done`]
      const started = start(t, { ...here, platform: { ...here.platform, argv } }, attempt, command)
      const pid = await until(t, () => numberIn(file))
      return { ...started, pid, cleaned: () => existsSync(cleaned), job: jobs(here, attempt)[0]! }
    }
    const aborted = await running(here, 'abort')
    group(aborted.child, 'SIGTERM')
    assert.deepEqual([await aborted.ended, aborted.cleaned(), alive(aborted.pid)], [{ code: 5, signal: null }, true, false], aborted.stderr())
    assert.deepEqual(await left(here, 'abort', aborted.job), [])

    const settled = await running(here, 'settled')
    assert.equal(await settleAttempt('settled', here.platform), true)
    await settled.ended
    assert.deepEqual([settled.cleaned(), alive(settled.pid), await left(here, 'settled', settled.job)], [true, false, []], 'a settlement gives the same grace')

    const alone = await running(here, 'alone', (command) => here.platform.argv(command, ['--die-with-parent']))
    alone.child.kill('SIGTERM')
    await alone.ended
    assert.deepEqual([alone.cleaned(), alive(alone.pid)], [false, false], 'a caller that signals one process gets no grace')

    // What needs no grace runs at once, each part in a home of its own.
    await together(
      [
        async () => {
          const here = macosHere(t)
          /** Another process as the caller. After `before`, a shell script, comes the outside part; $0 is the caller's ID. */
          const calling = (before: string, after: string) => (command: readonly string[]) => [
            process.execPath,
            '--input-type=module',
            '-e',
            `
    import { spawn } from 'node:child_process'
    import { macos } from ${JSON.stringify(join(import.meta.dirname, '../src/macos.ts'))}
    const [settings, command] = process.argv.slice(1).map(one => JSON.parse(one))
    spawn('/bin/sh', ['-c', ${JSON.stringify(`${before}exec "$@"`)}, process.pid, ...macos(settings).argv(command, ['--die-with-parent'])], { stdio: 'inherit' })
    ${after}`,
            JSON.stringify({ tools: here.tools, records: here.records }),
            JSON.stringify(command),
          ]
          const callerless = await running(here, 'callerless', calling('', ''))
          callerless.child.kill('SIGKILL')
          await nothingLeft(here, 'callerless', callerless.job)
          assert.equal(alive(callerless.pid), false, 'nor does a command whose caller is gone')
          const ran = join(here.root, 'ran')
          const orphan = start(
            t,
            { ...here, platform: { ...here.platform, argv: calling('while kill -0 "$0" 2> /dev/null; do sleep 0.02; done; ', 'process.exit()') } },
            'orphan',
            ['/bin/sh', '-c', `: > '${ran}'`],
          )
          await orphan.ended
          assert.deepEqual(
            [existsSync(ran), orphan.stderr(), jobs(here, 'orphan')],
            [false, 'ended by SIGKILL before the command ran\n', []],
            'a caller that is gone before the outside part can look',
          )
        },
        async () => {
          const here = macosHere(t)
          const outside = await running(here, 'outside')
          group(outside.child, 'SIGKILL')
          await nothingLeft(here, 'outside', outside.job)
          assert.equal(alive(outside.pid), false)
        },
        async () => {
          const here = macosHere(t)
          const lost = await running(here, 'inside')
          process.kill(await inside(here, lost.job), 'SIGKILL')
          assert.deepEqual(await lost.ended, { code: 137, signal: null })
          assert.deepEqual([await left(here, 'inside', lost.job), alive(lost.pid)], [[], false], lost.stderr())
        },
      ].map((part) => part()),
    )

    // Before the command, a TERM to the group does not end the programs of the outside part, so the signal is what is told.
    await together(
      (['session', 'bootstrap'] as const).map(async (moment) => {
        const { here, hold, release, reached } = watched(macosHere(t))
        const ran = join(here.root, 'ran')
        hold(moment)
        const { child, ended, stderr } = start(t, here, moment, ['/bin/sh', '-c', `: > '${ran}'`])
        await reached(t, moment)
        group(child, 'SIGTERM')
        release(moment)
        assert.deepEqual([await ended, stderr()], [{ code: 143, signal: null }, 'ended by SIGTERM before the command ran\n'], moment)
        assert.deepEqual([existsSync(ran), jobs(here, moment)], [false, []])
      }),
    )
  },
)

test(
  'a KILL of the outside part before the command, during it, at its final answer and while it removes the job leaves nothing behind, without an Attempt too',
  BOUND,
  async (t) => {
    // Ten rows at once, each with a home and an Attempt of its own.
    await together(
      [false, true].flatMap((named) =>
        (['bootstrap', 'look', 'command', 'empty', 'bootout'] as const).map(async (moment) => {
          const attempt = named ? `w-1.implement.${moment}` : ''
          const { here, hold, release, reached, main, job } = watched(macosHere(t))
          const file = join(here.root, 'pid')
          if (moment !== 'command') hold(moment)
          const { child, ended } = start(t, here, attempt, ['/bin/sh', '-c', `${strayed(file)}${moment === 'command' ? '; exec sleep 300' : ''}`])
          await (moment === 'command' ? until(t, () => numberIn(file)) : reached(t, moment))
          if (moment === 'bootstrap') {
            const recorded = attempt ? [{ label: job().label, directory: job().directory, boot: await bootSession(here.tools) }] : []
            assert.deepEqual(jobs(here, attempt), recorded, 'the record is there before the job')
          }
          // Its answer then meets a closed socket, before it can have heard that nobody is there.
          if (moment === 'empty') process.kill(main(), 'SIGSTOP')
          group(child, 'SIGKILL')
          await ended
          if (moment !== 'command') release(moment)
          if (moment === 'empty') process.kill(main(), 'SIGCONT')
          await nothingLeft(here, attempt, job(), `killed at: ${moment}, Attempt: ${attempt || 'none'}`)
          assert.deepEqual(existsSync(here.records) ? readdirSync(here.records) : [], [])
          const pid = numberIn(file)
          assert.equal(pid && alive(pid), false)
        }),
      ),
    )
    // Before launchd is asked at all, the directory is known only to the process that made it.
    const { here, hold, release, reached } = watched(macosHere(t))
    hold('session')
    const { child, ended } = start(t, here, 'early', ['true'])
    await reached(t, 'session')
    const listed = (await run(here.tools.ps, ['-axww', '-o', 'pid=', '-o', 'command='])).stdout.split('\n')
    const directory = listed
      .filter((line) => line.includes(here.records))
      .map((line) => /\/tmp\/system-job-[\w-]+/.exec(line)?.[0])
      .find(Boolean)
    assert.ok(directory && existsSync(directory), 'a process that outlives the outside part knows the directory')
    group(child, 'SIGKILL')
    await ended
    await until(t, () => !existsSync(directory))
    release('session')
  },
)

test('a login reaches no file when the outside part is killed while it hands over the environment, and the unfinished line is none', BOUND, async (t) => {
  const { here, hold, release, reached, main, job } = watched(macosHere(t))
  const attempt = 'w-1.implement.1'
  const secret = `a-login-${randomUUID()}`
  // More than the socket takes at once, and the value in each part of it.
  const env = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`LOGIN_${i}`, `${secret}${'x'.repeat(100_000)}`]))
  hold('look')
  const { child, ended } = start(t, here, attempt, ['true'], env)
  await reached(t, 'look')
  const { directory } = job()
  const log = keptLog(t, directory)
  linkSync(join(directory, 'log'), log)
  // The outside part goes on only while the inside part, which has said its coalition, is stopped and reads nothing.
  child.kill('SIGSTOP')
  release('look')
  for (;;) {
    await delay(200)
    process.kill(main(), 'SIGSTOP')
    child.kill('SIGCONT')
    await delay(500)
    if (jobs(here, attempt)[0]!.coalition) break
    child.kill('SIGSTOP')
    process.kill(main(), 'SIGCONT')
  }
  group(child, 'SIGKILL')
  await ended
  process.kill(main(), 'SIGCONT')
  await until(t, () => !alive(main()))
  // Not even that it met something: a part of a line that is read as one is an error.
  assert.equal(readFileSync(log, 'utf8'), '', 'the log of the job holds nothing')
  await nothingLeft(here, attempt, job())
})

test('the inside part ends the command, its job and itself when its socket is reset or a line cannot be read, and prints no line', BOUND, async (t) => {
  const secret = `a-login-${randomUUID()}`
  for (const readable of [true, false]) {
    const { here, main, job } = watched(macosHere(t))
    const file = join(here.root, 'pid')
    // This test is the outside part.
    const directory = mkdtempSync('/tmp/system-job-')
    t.after(() => rmSync(directory, { recursive: true, force: true }))
    const label = `system.${randomUUID()}`
    const record = recordPath(here.records, 'w-1', label)
    mkdirSync(here.records, { recursive: true })
    writeFileSync(record, '{}')
    const sockets = ['control', 'stdin', 'stdout', 'stderr'].map(async (channel) => {
      const server = createServer({ pauseOnConnect: true }).listen(join(directory, channel))
      const [socket] = (await once(server, 'connection')) as [Socket]
      server.close()
      t.after(() => socket.destroy())
      return socket.on('error', () => {})
    })
    const tools = { ...here.tools, perl: join(here.root, 'perl'), launchctl: join(here.root, 'launchctl') }
    const argv = [
      process.execPath,
      join(import.meta.dirname, '../bin/macos-namespace.ts'),
      'inside',
      JSON.stringify({ tools, profile: 'signals', label, directory, record }),
    ]
    const plist = join(directory, 'job.plist')
    const log = keptLog(t, directory)
    writeFileSync(
      plist,
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array>${argv.map((one) => `<string>${one}</string>`).join('')}</array><key>LimitLoadToSessionType</key><string>Background</string><key>RunAtLoad</key><true/><key>StandardErrorPath</key><string>${join(directory, 'log')}</string></dict></plist>`,
      { mode: 0o600 },
    )
    assert.equal((await run(tools.launchctl, ['bootstrap', domain(), plist])).code, 0)
    const [control] = await Promise.all(sockets)
    await until(t, main)
    linkSync(join(directory, 'log'), log)
    if (readable) {
      control!.write(
        `${JSON.stringify({ command: { argv: ['/bin/sh', '-c', `${strayed(file)}; exec sleep 300`], cwd: here.root, env: { PATH: process.env.PATH, LOGIN: secret }, umask: 0o022 } })}\n`,
      )
      await until(t, () => numberIn(file))
      // What it said was not read, so this end is a reset to it and not an end of its input.
      control!.destroy()
    } else control!.write(`{"command":${secret}\n`)
    await nothingLeft(here, 'w-1', job(), readable ? 'a reset' : 'a line that cannot be read')
    const pid = numberIn(file)
    // The whole log, because an error can quote any part of the line it is about.
    assert.deepEqual([pid && alive(pid), readFileSync(log, 'utf8')], [false, readable ? '' : 'the inside part met an error: SyntaxError\n'])
  }
})

test('the outside part removes the job only when it has handed on all the output, though the exit status came before', BOUND, async (t) => {
  const here = macosHere(t)
  const path = join(here.root, 'path')
  const hold = join(here.root, 'hold')
  writeFileSync(hold, '')
  // This test is the inside part, so launchd has nothing to start. A removal stays under way, to be seen.
  const launchctl = join(here.root, 'launchctl')
  writeFileSync(
    launchctl,
    `#!/bin/sh\n[ "$1" = bootout ] || { echo "$3" > '${path}.new'; exec mv '${path}.new' '${path}'; }\nwhile [ -e '${hold}' ]; do sleep 0.02; done\n`,
    { mode: 0o755 },
  )
  const { child, ended, stderr } = start(t, { ...here, platform: macosPlatform({ tools: { ...here.tools, launchctl }, records: here.records }) }, 'w-1', [
    'true',
  ])
  await until(t, () => existsSync(path))
  const directory = dirname(readFileSync(path, 'utf8').trim())
  const [control, , stdout, stderrOf] = (await Promise.all(
    ['control', 'stdin', 'stdout', 'stderr'].map(async (channel) => {
      const socket = connect(join(directory, channel)).on('error', () => {})
      t.after(() => socket.destroy())
      await once(socket, 'connect')
      return socket
    }),
  )) as [Socket, Socket, Socket, Socket]
  const [{ label }] = jobs(here, 'w-1') as [Job]
  control.write('{"coalition":"1"}\n')
  await once(control, 'data')
  let read = ''
  child.stdout!.setEncoding('utf8').on('data', (chunk) => {
    read += chunk
  })
  control.write('{"status":3}\n')
  // What is written after the status and has come through shows that the status was read; the second, that it was acted on.
  for (const text of ['one', 'onetwo']) {
    stdout.write(text.slice(-3))
    await until(t, () => read === text)
  }
  const listed = (await run(here.tools.ps, ['-axww', '-o', 'pid=', '-o', 'command='])).stdout
  assert.equal(listed.includes(`${domain()}/${label}`), false, 'nothing removes the job yet')
  rmSync(hold)
  stdout.end(' three')
  stderrOf.end()
  assert.deepEqual([await ended, read], [{ code: 3, signal: null }, 'onetwo three'], stderr())
})

test(
  'a look that fails once after the command costs nothing, and one that keeps failing is told after three, though a process that is left holds the output, and the settlement ends that process later',
  BOUND,
  async (t) => {
    await together(
      [
        async () => {
          const other = watched(macosHere(t)).here
          const strays = join(other.root, 'pid')
          const passed = start(t, other, 'w-1', ['/bin/sh', '-c', `${strayed(strays)}; : > '${join(other.root, 'fail-once')}'; exit 3`])
          assert.deepEqual([await passed.ended, passed.stderr()], [{ code: 3, signal: null }, ''])
          assert.deepEqual(
            [existsSync(join(other.root, 'fail-once')), alive(numberIn(strays) as number)],
            [false, false],
            'a look failed, and a later one found what was left',
          )
        },
        async () => {
          const { here } = watched(macosHere(t))
          const attempt = 'w-1.implement.1'
          const file = join(here.root, 'pid')
          const fail = join(here.root, 'fail')
          const { ended, stderr } = start(t, here, attempt, ['/bin/sh', '-c', `sleep 300 & echo $! > '${file}'; : > '${fail}'; exit 3`])
          const bound = new AbortController()
          const end = await Promise.race([ended, delay(60_000, 'still waiting for the output', { signal: bound.signal })])
          bound.abort()
          rmSync(fail, { force: true })
          assert.deepEqual(end, { code: 125, signal: null })
          assert.match(stderr(), /perl failed/)
          assert.equal(readFileSync(join(here.root, 'failed'), 'utf8').length, 4, 'three looks of the inside part, then the one of the outside part')
          const pid = numberIn(file) as number
          assert.equal(alive(pid), true)
          const [job] = jobs(here, attempt)
          assert.equal(await settleAttempt(attempt, here.platform), true)
          assert.equal(alive(pid), false)
          await nothingLeft(here, attempt, job!)
        },
      ].map((part) => part()),
    )
  },
)

test(
  'an Attempt that lost both parts is settled by its record: true only after an empty look, false when nothing can look or a process stays, and no other Attempt is touched',
  BOUND,
  async (t) => {
    const here = macosHere(t)
    /** Kill both parts at once: only what the command left is there, and nothing in it names the Attempt. */
    const orphaned = async (attempt: string) => {
      const file = join(here.root, `${attempt.length}-${attempt.slice(0, 20)}.pid`)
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
    type Orphan = Awaited<ReturnType<typeof orphaned>>
    const settle = (attempt: string, tools = {}) => settleAttempt(attempt, macosPlatform({ tools: { ...here.tools, ...tools }, records: here.records }))
    // An ID longer than a file name can be.
    const long = 'w-2.implement.'.padEnd(300, '1')
    const made = ['w-1.implement.1', 'w-1.implement.11', long, 'w-3.implement.1'].map(orphaned)
    await together(made)
    const [one, other, { pid }, refusing] = (await Promise.all(made)) as [Orphan, Orphan, Orphan, Orphan]
    for (const tool of ['ps', 'perl', 'sysctl']) {
      assert.equal(await settle('w-1.implement.1', { [tool]: '/usr/bin/false' }), false, `${tool} fails`)
      assert.equal(alive(one.pid), true)
    }
    if (here.state) {
      // On macOS no process of this user can be made that refuses.
      const unreadable = join(here.state, 'unreadable')
      writeFileSync(unreadable, String(other.pid))
      assert.equal(await settle('w-1.implement.1'), false, 'a process of this user that cannot be read')
      assert.equal(alive(one.pid), true)
      rmSync(unreadable)
    }
    const kill = t.mock.method(process, 'kill', () => true)
    assert.equal(await settle('w-1.implement.1'), false, 'a process that its KILL does not end')
    kill.mock.restore()
    assert.equal(await settle('w-1.implement.1', { launchctl: '/usr/bin/false' }), false, 'the job cannot be removed')
    assert.equal(alive(one.pid), false)
    assert.equal(await settle('w-1.implement.1'), true)
    assert.deepEqual(await left(here, 'w-1.implement.1', one.job), [])
    assert.equal(alive(other.pid), true, 'the other Attempt goes on')

    // One that differs only at the end of the long ID.
    assert.equal(await settle(`${long}2`), true)
    assert.equal(alive(pid), true)
    assert.equal(await settle(long), true)
    assert.equal(alive(pid), false)
    assert.notEqual(recordPath(here.records, long, 'x'), recordPath(here.records, `${long}2`, 'x'))

    // One process that refuses its KILL keeps no other from getting it.
    const { pids } = await look(here.tools, [refusing.job.coalition!])
    assert.ok(pids.length > 1)
    const asked: number[] = []
    const refuse = t.mock.method(process, 'kill', (pid: number) => {
      asked.push(pid)
      if (asked.length === 1) throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
      return true
    })
    await assert.rejects(emptyCoalition(here.tools, refusing.job.coalition!), /EPERM/)
    refuse.mock.restore()
    assert.deepEqual(asked.toSorted(), pids.toSorted())
    // Nor does a look that takes longer than a coalition may take to be empty: here each takes 11 s by the clock.
    const looks = join(here.root, 'looks')
    const slow = join(here.root, 'slow-perl')
    writeFileSync(looks, '')
    writeFileSync(slow, `#!/bin/sh\necho >> '${looks}'\nexec '${here.tools.perl}' "$@"\n`, { mode: 0o755 })
    const now = Date.now
    const clock = t.mock.method(Date, 'now', () => now() + 11_000 * readFileSync(looks, 'utf8').length)
    await emptyCoalition({ ...here.tools, perl: slow }, refusing.job.coalition!)
    clock.mock.restore()
    assert.equal(await settle('w-3.implement.1'), true)

    // The number of its coalition is another one's after a restart of the machine.
    const path = recordPath(here.records, 'w-old.implement.1', other.job.label)
    const directory = join(here.root, 'old')
    mkdirSync(directory)
    writeFileSync(path, JSON.stringify({ ...other.job, directory, boot: 'an earlier start' }))
    assert.equal(await settle('w-old.implement.1'), true)
    assert.deepEqual([alive(other.pid), existsSync(path), existsSync(directory)], [true, false, false])

    // As a crash of the machine can leave one. The Host asks again every second, and the file is named once.
    writeFileSync(path, '')
    const said = t.mock.method(process.stderr, 'write', () => true)
    const answers = [await settle('w-old.implement.1'), await settle('w-old.implement.1')]
    const lines = said.mock.calls.map(({ arguments: [text] }) => String(text))
    said.mock.restore()
    assert.deepEqual(answers, [false, false], 'a record that cannot be read')
    assert.deepEqual(lines, [`work: the job record ${path} cannot be read, so its Attempt is not settled and holds its Slot: Unexpected end of JSON input\n`])
    assert.equal(await settle('w-1.implement.11'), true)
    assert.equal(alive(other.pid), false)

    // What is in no coalition of the Attempt is found by its mark, and one that only names the mark is not it.
    const marked = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { SYSTEM_ATTEMPT: own('w-2.implement.1') } })
    const naming = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', `SYSTEM_ATTEMPT=${own('w-2.implement.1')}`], { env: {} })
    const ends = [once(marked, 'exit'), once(naming, 'exit')]
    t.after(async () => {
      marked.kill('SIGKILL')
      naming.kill('SIGKILL')
      await Promise.all(ends)
    })
    assert.equal(await settle('w-2.implement.1'), true)
    await ends[0]
    assert.deepEqual([naming.exitCode, naming.signalCode], [null, null])
  },
)

test(
  'a trial run says which program fails where no such job can be made, and a command whose caller names the profile `none` needs no sandbox-exec',
  BOUND,
  async (t) => {
    const here = macosHere(t)
    const without = macosPlatform({ tools: { ...here.tools, sandboxExec: '/no/sandbox-exec' }, records: here.records })
    await together([
      probeNamespace({}, here.platform),
      probeNamespace({}, { ...without, argv: (argv) => without.argv(argv, [{ profile: 'none' }]) }),
      ...(
        [
          ['launchctl', '/usr/bin/false', /bootstrap failed: exit status 1/],
          ['sandboxExec', '/no/sandbox-exec', /\/no\/sandbox-exec/],
          ['perl', '/usr/bin/false', /\/usr\/bin\/false failed/],
        ] as const
      ).map(([tool, path, reason]) =>
        assert.rejects(probeNamespace({}, macosPlatform({ tools: { ...here.tools, [tool]: path }, records: here.records })), (error: Error) => {
          assert.match(error.message, /^no launchd job can be made for a command: a trial run failed \(/)
          assert.match(error.message, reason)
          return true
        }),
      ),
    ])
    assert.equal(existsSync(here.records), false, 'a trial of the Host itself records nothing')
  },
)

test('a command signals what it started, a child that left its session too, and nothing else, and ps answers it', {
  ...BOUND,
  skip: process.platform !== 'darwin' && 'needs the sandbox-exec of macOS',
}, async (t) => {
  const here = macosHere(t)
  const file = join(here.root, 'pid')
  const bystander = spawn('/bin/sleep', ['300'])
  const gone = once(bystander, 'exit')
  t.after(async () => {
    bystander.kill('SIGKILL')
    await gone
  })
  const { child, ended, stderr } = start(t, here, 'signals', [
    '/bin/sh',
    '-c',
    `${strayed(file)}; kill -0 "$(cat '${file}')" && echo own; kill -KILL ${bystander.pid} || echo refused; ps -p $$ -o pid= > /dev/null && echo listed`,
  ])
  let stdout = ''
  child.stdout!.on('data', (chunk) => {
    stdout += chunk
  })
  assert.deepEqual(await ended, { code: 0, signal: null }, stderr())
  assert.equal(stdout, 'own\nrefused\nlisted\n')
  assert.deepEqual([bystander.exitCode, bystander.signalCode], [null, null])
})
