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
    if (!unsupported)
      for (const { pid } of processes(join(directory, 'tmp')))
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          /* It ended by itself. */
        }
  })
  directories.push(directory)
  const [home, temporary] = [join(directory, 'home'), join(directory, 'tmp')]
  mkdirSync(home)
  mkdirSync(temporary)
  const { SYSTEM_HOME: _system, DSH_HOME: _dsh, ...rest } = process.env
  return { home, temporary, env: { ...rest, HOME: home, TMPDIR: temporary } as NodeJS.ProcessEnv }
}
/** Run the command, and give what it printed once it ended. */
function start(t: TestContext, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [command], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  const printed = { stdout: '', stderr: '' }
  for (const name of ['stdout', 'stderr'] as const)
    child[name].on('data', (chunk) => {
      printed[name] += chunk
    })
  const ended = once(child, 'close').then(([status]) => ({ status: status as number | null, ...printed }))
  t.after(async () => {
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000)
    try {
      await ended
    } finally {
      clearTimeout(timer)
    }
  })
  return { child, ended }
}
const lastLine = (stdout: string) => JSON.parse(stdout.trim().split('\n').at(-1)!)
/** The environments of the processes of the scratch Hosts under a directory, their Workers included. */
const processes = (temporary: string) =>
  readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .flatMap((name) => {
      try {
        const environment = readFileSync(`/proc/${name}/environ`, 'utf8')
        return environment.includes(join(temporary, 'system-faults-')) ? [{ pid: Number(name), environment: environment.split('\0') }] : []
      } catch {
        return []
      }
    })
/** Nothing of the command is left: no file, and no process with a path of its directory in the environment. */
function assertGone(temporary: string) {
  assert.deepEqual(readdirSync(temporary), [], 'no directory is left')
  assert.equal(processes(temporary).length, 0, 'no process is left')
}
/** A file under packages, a text in it, and what a Host made wrong on purpose has instead. */
type Change = [file: string, text: string, instead: string]
/** Node options that make the changes of a case as a Host loads its source. A text the source no longer has throws here, before a Host starts. */
const wrong = (name: string, changes: Change[]) =>
  changes.flatMap(([file, text, instead]) => {
    assert.ok(
      readFileSync(resolve(import.meta.dirname, '../..', file), 'utf8').includes(text),
      `the case "${name}" replaces a text that packages/${file} does not have: ${text}`,
    )
    return [
      '--import',
      `data:text/javascript,${encodeURIComponent(`import { registerHooks } from 'node:module'
registerHooks({ load(url, context, next) {
  const loaded = next(url, context)
  if (!url.endsWith(${JSON.stringify(`/${file}`)})) return loaded
  return { ...loaded, source: String(loaded.source).replace(${JSON.stringify(text)}, () => ${JSON.stringify(instead)}) }
} })`)}`,
    ]
  })

// Each test waits for Hosts of its own, so they run side by side.
describe('the faults command', { concurrency: 10 }, () => {
  test('kills, fails and starves scratch Hosts, gives both limits a value with its source and leaves nothing behind', {
    timeout: 600_000,
    skip: unsupported,
  }, async (t) => {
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
    assert.match(
      run.stderr,
      /Firing 0 asked "Question a", failed; its retry asked "Question a", failed; the Schedule showed failing .*; Firing 1 asked "Question b"/,
    )
    assert.match(run.stderr, /every Account was out of quota after Firing \d+; .* when quota returned/)
    assert.deepEqual(readdirSync(home), [], 'HOME is untouched')
    assertGone(temporary)
  })

  /** A lost Attempt is not run again, so its Work fails and the Schedule retries it. */
  const failsLost: Change = ['work/src/record.ts', 'step.attempts.filter(stoppedByHost).length === 1', 'false']
  const leavesWorker: Change = ['work/src/processes.ts', 'if (!attempt) return false', 'return true']
  for (const { name, changes, endMs, value, source, recovery = /^SIGKILL .*longest of 3 kills/ } of [
    {
      name: 'loses the running Works at its start',
      value: 3,
      source: /2 with no Work, .*1 admitted or carried out twice/,
      changes: [
        [
          'work/src/index.ts',
          "const table = domain.table('work')",
          "const table = domain.table('work'); for (const [id, record] of [...table.entries()]) if (fold(record).view.status === 'running') await table.delete(id)",
        ],
      ],
    },
    {
      name: 'leaves the Worker of the killed Host running beside its replacement',
      value: 3,
      source: /0 with no Work, .*3 admitted or carried out twice/,
      changes: [leavesWorker],
    },
    {
      name: 'leaves the Worker of the killed Host running beside the retry of its Work',
      value: 3,
      source: /3 admitted or carried out twice, 0 struck by a kill with no succeeded Work/,
      changes: [leavesWorker, failsLost],
    },
    {
      name: 'submits the pending admission again under the next number',
      value: 1,
      source: /0 with no Work, .*1 admitted or carried out twice/,
      changes: [
        [
          'schedule/src/index.ts',
          'if (state.at !== plan.at) delete state.nextAt',
          'if (state.at !== plan.at) delete state.nextAt; if (state.pending) { state.pending.firing++; state.next++ }',
        ],
      ],
    },
    // The Work of the first kill stays running, so the later kills and the other faults are not tried.
    {
      name: 'never ends the Work it was killed under',
      value: 1,
      source:
        /^at least, because a fault was not measured \(the Host kill: not seen within 5 s: the end of Work .* of 1 scratch Hosts .*1 whose Work did not end/,
      recovery: /^at least, because a fault was not measured \(the Host kill: not seen .*longest of 1 kills/,
      changes: [['work/src/index.ts', 'if (confirmed && !stopping.signal.aborted)', 'if (false)']],
      endMs: 5_000,
    },
  ] as { name: string; changes: Change[]; endMs?: number; value: number; source: RegExp; recovery?: RegExp }[]) {
    const next = wrong(name, changes)
    test(`lost-or-twice counts a Host that ${name}`, { timeout: 600_000, skip: unsupported }, async (t) => {
      const { temporary } = site(t)
      const limits = await exercise({ under: temporary, next, ...(endMs && { endMs }) })
      const count = limits['lost-or-twice']
      assert.ok('value' in count, JSON.stringify(count))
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
  ])
    test(`a Host that ${name} until the waiting ends gives recovery the seconds waited`, { timeout: 300_000, skip: unsupported }, async (t) => {
      const { temporary } = site(t)
      const from = performance.now()
      const { recovery, 'lost-or-twice': count } = await exercise({ under: temporary, readyMs: 5_000, next: ['--import', `data:text/javascript,${code}`] })
      assert.ok('value' in recovery, JSON.stringify(recovery))
      assert.ok(recovery.value >= 5 && recovery.value < (performance.now() - from) / 1000, `${recovery.value} seconds`)
      assert.match(recovery.source, /^a lower bound, the time waited: the Host was not ready when the waiting ended/)
      assert.match((count as { unknown: string }).unknown, /was not ready/)
      assertGone(temporary)
    })

  for (const { name, options, why } of [
    { name: 'when no Work ran', options: { running: { mode: 'text', text: 'Too early.' } }, why: /Work w-\w+ was not running when the Host was to be killed/ },
    {
      name: 'when the first admission was not pending',
      options: { first: [] },
      why: /the admission of Work w-\w+ was not pending when the Host was to be killed/,
    },
    {
      name: 'under a TMPDIR too long for a socket',
      options: { deep: 'x'.repeat(67) },
      why: /TMPDIR is too long: the socket path .* is too long for a Unix socket/,
    },
  ] as { name: string; options: { deep?: string } & Parameters<typeof exercise>[0]; why: RegExp }[])
    test(`a Host kill ${name} gives unknown with the reason, never a value, and leaves nothing behind`, { timeout: 300_000, skip: unsupported }, async (t) => {
      const { temporary } = site(t)
      const { deep = '', ...rest } = options
      const under = join(temporary, deep)
      mkdirSync(under, { recursive: true })
      for (const limit of Object.values(await exercise({ under, ...rest }))) {
        assert.ok('unknown' in limit, JSON.stringify(limit))
        assert.match(limit.unknown, why)
      }
      assertGone(under)
    })

  test('refuses to run on another platform than Linux, before it starts a process or makes a directory', (t) => {
    const { home, temporary, env } = site(t)
    // The command is told it is on macOS, and says so on stderr when it starts a process or makes a directory.
    const elsewhere = `data:text/javascript,${encodeURIComponent(`import childProcess from 'node:child_process'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
Object.defineProperty(process, 'platform', { value: 'darwin' })
for (const [module, name] of [[childProcess, 'spawn'], [fs, 'mkdirSync'], [fs, 'mkdtempSync']]) {
  const real = module[name]
  module[name] = (...rest) => { process.stderr.write('made by ' + name + '\\n'); return real(...rest) }
}
syncBuiltinESMExports()`)}`
    const refused = spawnSync(process.execPath, ['--import', elsewhere, command], { env, encoding: 'utf8', timeout: 60_000 })
    assert.equal(refused.status, 2, refused.stderr)
    for (const limit of Object.values(lastLine(refused.stdout)) as { unknown: string }[]) assert.match(limit.unknown, /needs Linux/)
    assert.doesNotMatch(refused.stderr, /made by/)
    assert.deepEqual([readdirSync(home), readdirSync(temporary)], [[], []], 'nothing was booted')
  })

  test('refuses to run with SYSTEM_HOME set', { skip: unsupported }, (t) => {
    const { home, temporary, env } = site(t)
    const refused = spawnSync(process.execPath, [command], { env: { ...env, SYSTEM_HOME: home }, encoding: 'utf8', timeout: 60_000 })
    assert.equal(refused.status, 2, refused.stderr)
    for (const limit of Object.values(lastLine(refused.stdout)) as { unknown: string }[]) assert.match(limit.unknown, /SYSTEM_HOME is set/)
    assert.deepEqual([readdirSync(home), readdirSync(temporary)], [[], []], 'nothing was booted')
  })

  test('runs side by side share no Work, and one ended by any signal leaves nothing running', { timeout: 300_000, skip: unsupported }, async (t) => {
    const runs = await Promise.all(
      (['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT', 'SIGKILL'] as const).map(async (signal) => {
        const { temporary, env } = site(t)
        const { child, ended } = start(t, env)
        // While its Worker hangs: until the next Host settles it, the Worker outlives its killed Host.
        const works = new Set<string>()
        while (works.size === 0) {
          assert.equal(child.exitCode, null, 'a Worker of the scratch Host hangs')
          await delay(25, undefined, { signal: t.signal })
          if (!readdirSync(temporary).some((name) => existsSync(join(temporary, name, 'pids')))) continue
          for (const { environment } of processes(temporary))
            if (environment.some((variable) => variable.startsWith(`CLAUDE_CONFIG_DIR=${temporary}`))) {
              const mark = environment.find((variable) => variable.startsWith('SYSTEM_ATTEMPT='))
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
          for (const limit of Object.values(lastLine(stdout)) as { unknown: string }[]) assert.match(limit.unknown, new RegExp(`stopped by ${signal}`))
          assertGone(temporary)
        }
        return works
      }),
    )
    assert.equal(
      new Set(runs.flatMap((works) => [...works])).size,
      runs.reduce((sum, works) => sum + works.size, 0),
      'no Work, which begins its Attempt marks, is in two runs',
    )
  })

  test('lost-or-twice counts a Firing with no Work or one that did not end, a step that succeeded twice, a retry of a Work that did not fail and a Work of no Firing', {
    skip: unsupported,
  }, () => {
    const work = (key: string, status: WorkView['status'], ...attempts: string[]) =>
      ({
        id: workIdOf(key),
        status,
        steps: [{ id: 'idea-a', attempts: attempts.map((one, index) => ({ id: `idea-a.${index + 1}`, status: one })) }],
      }) as unknown as WorkView
    const count = (...works: WorkView[]) =>
      lostOrTwice([
        { schedule: 'drill', firings: [0, 1], works },
        { schedule: 'other', firings: [0], works: [work('schedule/other/0', 'succeeded', 'lost', 'succeeded')] },
      ])
    const [first, second] = [work('schedule/drill/0', 'succeeded', 'succeeded'), work('schedule/drill/1', 'failed', 'failed')]
    assert.equal(count(first, second, work('schedule/drill/1/retry', 'succeeded', 'succeeded')).value, 0, 'a retry of a failed Work is neither')
    const both = count(work('schedule/drill/1', 'succeeded', 'succeeded', 'succeeded'))
    assert.equal(both.value, 2)
    assert.match(both.source, /3 Firings: 1 with no Work, 0 whose Work did not end, 1 admitted or carried out twice/)
    assert.equal(count(first, work('schedule/drill/1', 'running', 'lost')).value, 1)
    const struck = [{ firing: 0, work: work('schedule/drill/0', 'running', 'succeeded'), beside: false }]
    const other = { ...first, steps: [{ id: 'idea-a', attempts: [{ id: 'idea-a.2', status: 'succeeded' }] }] } as unknown as WorkView
    assert.equal(
      lostOrTwice([{ schedule: 'drill', firings: [0], works: [other], struck }]).value,
      1,
      'a success from before the kill that the next Host dropped',
    )
    assert.equal(count(first, second, work('schedule/drill/0/retry', 'failed', 'failed')).value, 1)
    assert.equal(count(first, second, work('another key', 'succeeded', 'succeeded')).value, 1)
    const failedRetry = work('schedule/drill/1/retry', 'failed', 'failed')
    assert.match(
      count(first, second, failedRetry).source,
      /0 that no kill struck whose Work failed and had no retry, 1 that no kill struck whose Work failed, its retry too/,
    )
    assert.match(
      count(first, second).source,
      /1 that no kill struck whose Work failed and had no retry, 0 that no kill struck whose Work failed, its retry too/,
    )
    // A Firing that a kill struck and that has no succeeded Work in the end is lost.
    const hit = (open: boolean, ...works: WorkView[]) =>
      lostOrTwice([{ schedule: 'drill', firings: [1], works, struck: [{ firing: 1, work: second, beside: false, open }] }])
    for (const lost of [hit(false, second), hit(false, second, failedRetry)]) {
      assert.equal(lost.value, 1, lost.source)
      assert.match(lost.source, /1 struck by a kill with no succeeded Work; not counted: 0 .* 0 /)
    }
    assert.equal(hit(false, second, work('schedule/drill/1/retry', 'succeeded', 'succeeded')).value, 0)
    assert.equal(hit(true, second).value, 0, 'its retry was not waited for, so it is not known to be lost')
    // The Firing after a struck one asks the next Question.
    const asked = (title: string) =>
      lostOrTwice([
        {
          schedule: 'drill',
          firings: [0],
          works: [first],
          struck: [{ firing: 0, work: first, beside: false }],
          asked: { [workIdOf('schedule/drill/0')]: 'Question a', [workIdOf('schedule/drill/1')]: title },
        },
      ]).value
    assert.deepEqual([asked('Question a'), asked('Question b')], [1, 0])
  })
})
