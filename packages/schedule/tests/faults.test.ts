/** The faults command of the Schedule case, on the scratch Hosts it boots, and what it counts. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { after, describe, test, type TestContext } from 'node:test'
import type { WorkView } from '@system/api'
import { workIdOf } from '@system/work'
import { exercise, lostOrTwice, unsupported } from '../bin/faults.ts'

const command = resolve(import.meta.dirname, '../bin/faults.ts')
/** The directories go after all tests, when the command that each test started has ended. */
const directories: string[] = []
after(() => directories.forEach((directory) => rmSync(directory, { recursive: true, force: true })))
/** An empty HOME and a private TMPDIR, as the case's commands get them. */
function site(t: TestContext) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'system-ft-')))
  t.after(() => {
    // What a failing test found left is this test's own to end. Where the command refuses, it started nothing.
    if (!unsupported) for (const { pid } of processes(join(directory, 'tmp'))) try { process.kill(pid, 'SIGKILL') } catch { /* It ended by itself. */ }
  })
  directories.push(directory)
  const [home, temporary] = ['home', 'tmp'].map(name => join(directory, name)) as [string, string]
  for (const made of [home, temporary]) mkdirSync(made)
  const { SYSTEM_HOME: _system, DSH_HOME: _dsh, ...rest } = process.env
  return { home, temporary, env: { ...rest, HOME: home, TMPDIR: temporary } as NodeJS.ProcessEnv }
}
/** Run the command, and give what it printed once it ended. */
function start(t: TestContext, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [command], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  const printed = { stdout: '', stderr: '' }
  for (const name of ['stdout', 'stderr'] as const) child[name].on('data', chunk => { printed[name] += chunk })
  const ended = once(child, 'close').then(([status]) => ({ status: status as number | null, ...printed }))
  t.after(async () => {
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000)
    try { await ended } finally { clearTimeout(timer) }
  })
  return { child, ended }
}
const lastLine = (stdout: string) => JSON.parse(stdout.trim().split('\n').at(-1)!)
/** The environments of the processes of the scratch Hosts under a directory, their Workers included. */
const processes = (temporary: string) => readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(name => {
  try {
    const environment = readFileSync(`/proc/${name}/environ`, 'utf8')
    return environment.includes(join(temporary, 'system-faults-')) ? [{ pid: Number(name), environment: environment.split('\0') }] : []
  } catch { return [] }
})
/** Nothing of the command is left: no file, and no process with a path of its directory in the environment. */
function assertGone(temporary: string) {
  assert.deepEqual(readdirSync(temporary), [], 'no directory is left')
  assert.equal(processes(temporary).length, 0, 'no process is left')
}
/** Both limits are unknown, with this reason. */
function assertUnknown(limits: object, why: RegExp) {
  for (const [name, limit] of Object.entries(limits)) {
    assert.ok(!('value' in limit) && 'unknown' in limit, `${name} is not unknown, ${why} expected: ${JSON.stringify(limit)}`)
    assert.match(limit.unknown, why, `${name}, ${why} expected: ${limit.unknown}`)
  }
}
/** A file under packages, a text in it, and what a Host made wrong on purpose has instead. */
type Change = [file: string, text: string, instead: string]
/** Node options that run a text as a module before the program. */
const preload = (code: string) => ['--import', `data:text/javascript,${encodeURIComponent(code)}`]
/** Node options that make the changes of a case as a Host loads its source. A text the source no longer has throws here, before a Host starts. */
const wrong = (name: string, changes: Change[]) => changes.flatMap(([file, text, instead]) => {
  assert.ok(readFileSync(resolve(import.meta.dirname, '../..', file), 'utf8').includes(text), `the case "${name}" replaces a text that packages/${file} does not have: ${text}`)
  return preload(`import { registerHooks } from 'node:module'
registerHooks({ load(url, context, next) {
  const loaded = next(url, context)
  if (!url.endsWith(${JSON.stringify(`/${file}`)})) return loaded
  return { ...loaded, source: String(loaded.source).replace(${JSON.stringify(text)}, () => ${JSON.stringify(instead)}) }
} })`)
})
/** The exercise, stopped when a second scratch Host appears: the kills are over then, and the Hosts of the other two faults are sound ones, which another test sees. */
async function onlyKills(options: { under: string } & Parameters<typeof exercise>[0]) {
  const [stopper, seen] = [new AbortController(), new Set<string>()]
  const look = setInterval(() => {
    for (const name of readdirSync(options.under)) seen.add(name)
    if (seen.size > 1) stopper.abort(new Error('only the kills'))
  }, 25)
  try { return await exercise({ ...options, signal: stopper.signal }) } finally { clearInterval(look) }
}

// Each test waits for Hosts of its own, so they run side by side.
describe('the faults command', { concurrency: 10 }, () => {
  test('kills, fails and starves scratch Hosts, gives both limits a value with its source and leaves nothing behind', { timeout: 600_000, skip: unsupported }, async t => {
    const { home, temporary, env } = site(t)
    const run = await start(t, env).ended
    assert.equal(run.status, 0, run.stderr)
    const { recovery, 'lost-or-twice': lost } = lastLine(run.stdout)
    assert.ok(recovery.value > 0, JSON.stringify(recovery))
    assert.match(recovery.source, /longest of 3 kills .*admission pending/)
    assert.equal(lost.value, 0, `${JSON.stringify(lost)}\n${run.stderr}`)
    assert.match(lost.source, /not seen: a due time whose admission was refused/)
    assert.match(run.stderr, /kill 1 of 3: .* was running and its admission pending; .* the Work succeeded after Attempts lost, /)
    assert.match(run.stderr, /kill 3 of 3: .* was running after its step idea-\w succeeded; .* the Work succeeded after Attempts .*lost, succeeded/)
    assert.match(run.stderr, /Firing 0 asked "Question a", failed; its retry asked "Question a", failed; the Schedule showed failing .*; Firing 1 asked "Question b"/)
    assert.match(run.stderr, /every Account was out of quota after Firing \d+; .* when quota returned/)
    assert.deepEqual(readdirSync(home), [], 'HOME is untouched')
    assertGone(temporary)
  })

  /** A lost Attempt is not run again, so its Work fails and the Schedule retries it. */
  const failsLost: Change = ['work/src/record.ts', 'step.attempts.filter(stoppedByHost).length === 1', 'false']
  const leavesWorker: Change = ['work/src/processes.ts', 'if (!attempt) return false', 'return true']
  for (const { name, changes, endMs, whole, value, source, recovery = /^at least, because a fault was not measured \([^;]*: only the kills; [^;]*: only the kills\): SIGKILL .*longest of 3 kills/ } of [
    // The one that goes on to the other faults: a count above 0 is no lower bound when every fault was measured.
    { name: 'loses the running Works at its start', whole: true, value: 3, recovery: /^SIGKILL .*longest of 3 kills/, source: /^work\.list .*2 with no Work, .*1 admitted or carried out twice/,
      changes: [['work/src/index.ts', "const table = domain.table('work')", "const table = domain.table('work'); for (const [id, record] of [...table.entries()]) if (fold(record).view.status === 'running') await table.delete(id)"]] },
    { name: 'leaves the Worker of the killed Host running beside its replacement', value: 3, source: /0 with no Work, .*3 admitted or carried out twice/,
      changes: [leavesWorker] },
    { name: 'leaves the Worker of the killed Host running beside the retry of its Work', value: 3, source: /3 admitted or carried out twice, 0 struck by a kill with no succeeded Work/,
      changes: [leavesWorker, failsLost] },
    { name: 'submits the pending admission again under the next number', value: 1, source: /0 with no Work, .*1 admitted or carried out twice/,
      changes: [['schedule/src/index.ts', 'if (state.at !== plan.at) delete state.nextAt', 'if (state.at !== plan.at) delete state.nextAt; if (state.pending) { state.pending.firing++; state.next++ }']] },
    // The Work of the first kill stays running, so the later kills and the other faults are not tried: nothing stops them here, so one that is tried shows as a second scratch Host.
    { name: 'never ends the Work it was killed under', whole: true, value: 1,
      source: /^at least, because a fault was not measured \(the Host kill: not seen within 5 s: the end of Work .* of 1 scratch Hosts .*1 whose Work did not end/,
      recovery: /^at least, because a fault was not measured \(the Host kill: not seen .*longest of 1 kills/,
      changes: [['work/src/index.ts', 'if (confirmed && !stopping.signal.aborted)', 'if (false)']], endMs: 5_000 },
  ] as { name: string; changes: Change[]; endMs?: number; whole?: boolean; value: number; source: RegExp; recovery?: RegExp }[]) {
    const next = wrong(name, changes)
    test(`lost-or-twice counts a Host that ${name}`, { timeout: 600_000, skip: unsupported }, async t => {
      const { temporary } = site(t)
      const limits = await (whole ? exercise : onlyKills)({ under: temporary, next, ...endMs && { endMs } })
      const count = limits['lost-or-twice']
      assert.ok('value' in count, `none counted, ${value} expected: ${JSON.stringify(count)}`)
      assert.equal(count.value, value, count.source)
      assert.match(count.source, source)
      assert.ok('value' in limits.recovery && limits.recovery.value > 0, JSON.stringify(limits.recovery))
      assert.match(limits.recovery.source, recovery)
      assertGone(temporary)
    })
  }

  for (const { name, code } of [
    { name: 'is not ready', code: 'await new Promise(done => setTimeout(done, 6e5))' },
    { name: 'ends by itself at every start', code: 'process.exit(1)' },
  ]) test(`a Host that ${name} until the waiting ends gives recovery the seconds waited`, { timeout: 300_000, skip: unsupported }, async t => {
    const { temporary } = site(t)
    const from = performance.now()
    const { recovery, 'lost-or-twice': count } = await exercise({ under: temporary, readyMs: 5_000, next: preload(code) })
    assert.ok('value' in recovery, JSON.stringify(recovery))
    assert.ok(recovery.value >= 5 && recovery.value < (performance.now() - from) / 1000, `${recovery.value} seconds`)
    assert.match(recovery.source, /^a lower bound, the time waited: the Host was not ready when the waiting ended/)
    assert.match((count as { unknown: string }).unknown, /was not ready/)
    assertGone(temporary)
  })

  for (const { name, options, why } of [
    { name: 'when no Work ran', options: { running: { mode: 'text', text: 'Too early.' } }, why: /Work w-\w+ was not running when the Host was to be killed/ },
    { name: 'when the first admission was not pending', options: { first: [] }, why: /the admission of Work w-\w+ was not pending when the Host was to be killed/ },
    { name: 'under a TMPDIR too long for a socket', options: { deep: 'x'.repeat(67) }, why: /TMPDIR is too long: the socket path .* is too long for a Unix socket/ },
  ] as { name: string; options: { deep?: string } & Parameters<typeof exercise>[0]; why: RegExp }[]) test(`a Host kill ${name} gives unknown with the reason, never a value, and leaves nothing behind`, { timeout: 300_000, skip: unsupported }, async t => {
    const { temporary } = site(t)
    const { deep = '', ...rest } = options
    const under = join(temporary, deep)
    mkdirSync(under, { recursive: true })
    assertUnknown(await exercise({ under, ...rest }), why)
    assertGone(under)
  })

  test('refuses to run on another platform than Linux and with SYSTEM_HOME set, before it starts a process or makes a directory', t => {
    for (const { platform, set, why } of [
      { platform: 'darwin', set: false, why: /needs Linux/ },
      { platform: 'linux', set: true, why: /SYSTEM_HOME is set/ },
    ]) {
      const { home, temporary, env } = site(t)
      // The command is told its platform, and says so on stderr when it starts a process or makes a directory.
      const told = preload(`import childProcess from 'node:child_process'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
Object.defineProperty(process, 'platform', { value: '${platform}' })
for (const [module, name] of [[childProcess, 'spawn'], [fs, 'mkdirSync'], [fs, 'mkdtempSync']]) {
  const real = module[name]
  module[name] = (...rest) => { process.stderr.write('made by ' + name + '\\n'); return real(...rest) }
}
syncBuiltinESMExports()`)
      const refused = spawnSync(process.execPath, [...told, command], { env: { ...env, ...set && { SYSTEM_HOME: home } }, encoding: 'utf8', timeout: 60_000 })
      assert.equal(refused.status, 2, `${why}: ${refused.stderr}`)
      assertUnknown(lastLine(refused.stdout), why)
      assert.doesNotMatch(refused.stderr, /made by/, String(why))
      assert.deepEqual([readdirSync(home), readdirSync(temporary)], [[], []], `${why}: nothing was booted`)
    }
  })

  test('runs side by side share no Work, and one ended by any signal leaves nothing running', { timeout: 300_000, skip: unsupported }, async t => {
    const runs = await Promise.all((['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT', 'SIGKILL'] as const).map(async signal => {
      const { temporary, env } = site(t)
      const { child, ended } = start(t, env)
      // While its Worker hangs: until the next Host settles it, the Worker outlives its killed Host.
      const works = new Set<string>()
      while (works.size === 0) {
        assert.equal(child.exitCode, null, 'a Worker of the scratch Host hangs')
        await delay(25, undefined, { signal: t.signal })
        if (!readdirSync(temporary).some(name => existsSync(join(temporary, name, 'pids')))) continue
        for (const { environment } of processes(temporary)) if (environment.some(variable => variable.startsWith(`CLAUDE_CONFIG_DIR=${temporary}`))) {
          const mark = environment.find(variable => variable.startsWith('SYSTEM_ATTEMPT='))
          if (mark) works.add(mark.slice('SYSTEM_ATTEMPT='.length).split('.')[0]!)
        }
      }
      child.kill(signal)
      const deadline = performance.now() + 60_000
      while (processes(temporary).length > 0 && performance.now() < deadline) await delay(100)
      assert.equal(processes(temporary).length, 0, `no process is left 60 s after ${signal}`)
      const { status, stdout } = await ended
      if (signal !== 'SIGKILL') {
        assert.equal(status, 1, signal)
        assertUnknown(lastLine(stdout), new RegExp(`stopped by ${signal}`))
        assertGone(temporary)
      }
      return works
    }))
    assert.equal(new Set(runs.flatMap(works => [...works])).size, runs.reduce((sum, works) => sum + works.size, 0), 'no Work, which begins its Attempt marks, is in two runs')
  })

  test('lost-or-twice counts a Firing with no Work or one that did not end, a step that succeeded twice, a retry of a Work that did not fail and a Work of no Firing', { skip: unsupported }, () => {
    const work = (key: string, status: WorkView['status'], ...attempts: string[]) =>
      ({ id: workIdOf(key), status, steps: [{ id: 'idea-a', attempts: attempts.map((one, index) => ({ id: `idea-a.${index + 1}`, status: one })) }] }) as unknown as WorkView
    const count = (...works: WorkView[]) => lostOrTwice([{ schedule: 'drill', firings: [0, 1], works }, { schedule: 'other', firings: [0], works: [work('schedule/other/0', 'succeeded', 'lost', 'succeeded')] }])
    const [first, second, failedRetry] = [work('schedule/drill/0', 'succeeded', 'succeeded'), work('schedule/drill/1', 'failed', 'failed'), work('schedule/drill/1/retry', 'failed', 'failed')]
    const goodRetry = work('schedule/drill/1/retry', 'succeeded', 'succeeded')
    const hit = (firing: number, before: WorkView, works: WorkView[], more: { open?: boolean; asked?: Record<string, string> } = {}) =>
      lostOrTwice([{ schedule: 'drill', firings: [firing], works, struck: [{ firing, work: before, beside: false, open: more.open }], asked: more.asked }])
    const asked = (title: string) => hit(0, first, [first], { asked: { [workIdOf('schedule/drill/0')]: 'Question a', [workIdOf('schedule/drill/1')]: title } })
    const dropped = { ...first, steps: [{ id: 'idea-a', attempts: [{ id: 'idea-a.2', status: 'succeeded' }] }] } as unknown as WorkView
    const lost = /1 struck by a kill with no succeeded Work; not counted: 0 .* 0 /
    for (const [rule, { value, source }, expected, says = /./] of [
      ['a retry of a failed Work is neither', count(first, second, goodRetry), 0],
      ['no Work, and a step that succeeded twice', count(work('schedule/drill/1', 'succeeded', 'succeeded', 'succeeded')), 2, /3 Firings: 1 with no Work, 0 whose Work did not end, 1 admitted or carried out twice/],
      ['a Work that did not end', count(first, work('schedule/drill/1', 'running', 'lost')), 1],
      ['a success from before the kill that the next Host dropped', hit(0, work('schedule/drill/0', 'running', 'succeeded'), [dropped]), 1],
      ['a Work admitted again after the kill', hit(0, first, [{ ...first, admittedAt: 'later' }]), 1],
      ['a retry of a Work that did not fail', count(first, second, work('schedule/drill/0/retry', 'failed', 'failed')), 1],
      ['a Work of no Firing', count(first, second, work('another key', 'succeeded', 'succeeded')), 1],
      ['no kill, and the retry failed too', count(first, second, failedRetry), 0, /0 that no kill struck whose Work failed and had no retry, 1 that no kill struck whose Work failed, its retry too/],
      ['no kill, and no retry', count(first, second), 0, /1 that no kill struck whose Work failed and had no retry, 0 that no kill struck whose Work failed, its retry too/],
      ['struck, and no retry', hit(1, second, [second]), 1, lost],
      ['struck, and the retry failed too', hit(1, second, [second, failedRetry]), 1, lost],
      ['struck, and the retry succeeded', hit(1, second, [second, goodRetry]), 0],
      ['struck, and its retry was not waited for, so it is not known to be lost', hit(1, second, [second], { open: true }), 0],
      ['the Firing after a struck one asks the same Question', asked('Question a'), 1],
      ['the Firing after a struck one asks the next Question', asked('Question b'), 0],
    ] as [string, ReturnType<typeof lostOrTwice>, number, RegExp?][]) {
      assert.equal(value, expected, `${rule}: ${source}`)
      assert.match(source, says, `${rule}: ${source}`)
    }
  })
})
