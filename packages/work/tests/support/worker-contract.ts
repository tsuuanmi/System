/**
 * The cases every Worker passes: the rules of the `Worker` port (src/ports.ts) that its type cannot state. A package
 * that implements the port calls `workerContract` once for each row, with a factory that builds the Worker on a
 * stand-in of its command or website. The idea is the storage contract of the DeepSeek harness (MIT), one function
 * that takes a label and a factory; no code of it is here.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { gitTree, quota, unavailable, usage, workerReport } from '@system/api'
import { parse } from 'yaml'
import type { Worker, WorkerRequest, WorkerResult } from '../../src/ports.ts'
import { ATTEMPT_ENV } from '../../src/processes.ts'

/**
 * How the stand-in answers: with success; by never finishing; with a crash or a server fault; with a refusal for want
 * of quota; or not at all, because the command or the website is not there.
 */
export type Answer = 'succeeds' | 'hangs' | 'fails' | 'quota' | 'absent'
export type Step = 'text' | 'change'

export interface Subject {
  worker: Worker
  request: WorkerRequest
  /** With `hangs`: resolves once the command or website is at work on the Attempt and will not end by itself. */
  answering(): Promise<void>
  /** A string on the command line of the processes of this subject alone, for a command that does not get the Attempt's mark. */
  command?: string
  /**
   * For a Worker that starts processes: a script and its arguments that run the same `hangs` Attempt in a Host of
   * their own, so that the case can kill that Host.
   */
  host?: string[]
}

export interface Contract {
  /** The kinds of step the Worker takes. */
  produces: readonly Step[]
  make(t: TestContext, answer: Answer, step: Step): Promise<Subject>
}

/** How long a cancelled Attempt may take: a few seconds, with room for a loaded machine. Only a failure waits it out. */
const CANCEL_MS = 30_000
const BOUND = { timeout: 300_000 }

/** The live processes of the subject's Attempt: those that carry its mark, and those of its command. */
export function processes({ request, command }: { request: Pick<WorkerRequest, 'attempt'>; command?: string }): number[] {
  const mark = `${ATTEMPT_ENV}=${request.attempt}`
  if (process.platform === 'darwin') {
    // The environment follows the command line, but is not shown for the programs of macOS itself: those that Node or Python runs are seen.
    const { status, stdout } = spawnSync('/bin/ps', ['-axwwE', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: Infinity })
    assert.equal(status, 0, 'ps lists the processes')
    return stdout
      .split('\n')
      .filter((line) => (command !== undefined && line.includes(command)) || `${line} `.includes(` ${mark} `))
      .map((line) => Number.parseInt(line))
  }
  return readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
    .filter((pid) => {
      try {
        // A process that has ended and is not yet reaped has an empty command line and environment.
        if (command !== undefined && readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(command)) return true
        return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(mark)
      } catch {
        return false
      }
    })
}

/** Looks at once: the Worker answers only after its processes have ended, so none gets a moment after the answer. */
function assertNoProcess(subject: Subject): void {
  assert.deepEqual(processes(subject), [], 'no process of the Attempt is left')
}

function end(subject: Subject): void {
  for (const pid of processes(subject)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

async function within<T>(promise: Promise<T>, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what} did not end within ${CANCEL_MS / 1000} s`)), CANCEL_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Every result fits the schemas of `packages/api`, whatever its status, and a failed one says why. */
function fits(result: WorkerResult): WorkerResult {
  assert.ok(['succeeded', 'failed', 'cancelled'].includes(result.status), `status ${result.status}`)
  if (result.status === 'failed') assert.ok(result.reason?.trim(), 'a failed result has a reason')
  for (const [name, schema] of Object.entries({ report: workerReport, usage, quota, unavailable, change: gitTree })) {
    const value = result[name as keyof WorkerResult]
    if (value === undefined) continue
    const parsed = schema.safeParse(value)
    assert.ok(parsed.success, `${name} does not fit its schema: ${parsed.error?.message} in ${JSON.stringify(value)}`)
  }
  return result
}

async function run(subject: Subject, signal = subject.request.signal): Promise<WorkerResult> {
  // A throw and a rejection both fail the case: `run` does neither.
  return fits(await subject.worker.run({ ...subject.request, signal }))
}

export function workerContract(row: string, contract: Contract): void {
  const [first] = contract.produces as [Step]

  test(`${row}: a successful step has its text, or its change on the base and its report`, BOUND, async (t) => {
    for (const step of contract.produces) {
      const subject = await contract.make(t, 'succeeds', step)
      const result = await run(subject)
      assert.equal(result.status, 'succeeded', result.reason)
      if (step === 'text') assert.ok(result.text?.trim(), 'a successful text step has text')
      else {
        assert.equal(result.change?.parent, subject.request.base!.commit, 'the change is on the base')
        assert.ok(result.report, 'a successful change step has a report')
      }
      assertNoProcess(subject)
    }
  })

  test(`${row}: a command or website that fails, refuses or is not there gives a result, never a rejection`, BOUND, async (t) => {
    for (const answer of ['fails', 'quota', 'absent'] as const)
      await t.test(answer, async (t) => {
        const subject = await contract.make(t, answer, first)
        const result = await run(subject)
        assert.equal(result.status, 'failed', result.reason)
        if (answer === 'quota') assert.equal(result.unavailable, 'quota', result.reason)
        assertNoProcess(subject)
      })
  })

  test(`${row}: a request already cancelled ends as cancelled and leaves no process`, BOUND, async (t) => {
    for (const step of contract.produces) {
      const subject = await contract.make(t, 'hangs', step)
      t.after(() => end(subject))
      const result = await within(run(subject, AbortSignal.abort()), 'the cancelled Attempt')
      assert.equal(result.status, 'cancelled', result.reason)
      assertNoProcess(subject)
    }
  })

  test(`${row}: a cancel while the command or website is answering ends as cancelled and leaves no process`, BOUND, async (t) => {
    const subject = await contract.make(t, 'hangs', first)
    const stop = new AbortController()
    const running = run(subject, stop.signal)
    // Whatever fails above the cancel, or a Worker that ignores it, leaves nothing behind.
    t.after(async () => {
      stop.abort()
      end(subject)
      await within(
        running.catch(() => {}),
        'the Attempt, after its processes were killed,',
      ).catch(() => {})
    })
    await Promise.race([subject.answering(), running.then((result) => assert.fail(`the Attempt ended before the cancel: ${result.status} ${result.reason}`))])
    stop.abort()
    const result = await within(running, 'the cancelled Attempt')
    assert.equal(result.status, 'cancelled', result.reason)
    assertNoProcess(subject)
  })

  test(`${row}: settle confirms only when no process of an Attempt is left, also of one a dead Host left`, BOUND, async (t) => {
    const subject = await contract.make(t, 'hangs', first)
    const { worker, request, host } = subject
    assert.ok(worker.settle, 'without settle, an Attempt an earlier Host left is never confirmed stopped')
    if (host) {
      const earlier = spawn(process.execPath, host, { stdio: ['ignore', 'ignore', 'inherit'] })
      const exited = once(earlier, 'exit')
      t.after(async () => {
        if (earlier.exitCode === null && earlier.signalCode === null) earlier.kill('SIGKILL')
        await exited
        end(subject)
      })
      await Promise.race([subject.answering(), exited.then(() => assert.fail('the Host ended before its Attempt was at work'))])
      assert.notDeepEqual(
        processes(subject).filter((pid) => pid !== earlier.pid),
        [],
        'the case sees the processes of the Attempt',
      )
      earlier.kill('SIGKILL')
      await exited
    }
    // `true`, or what a change step had written: both say that no process is left.
    const left: unknown = await worker.settle(request.attempt, request)
    assert.ok(left === true || (typeof left === 'object' && left !== null), `settle answered ${String(left)}`)
    assertNoProcess(subject)
  })
}

/**
 * Turns red for a Worker row of the Profile that the calling package does not cover. `covered` are the row IDs the
 * caller gave to `workerContract`, and `packageName` is its package. A Worker row is one whose plugin exports
 * `rowWorkers` (packages/host/src/settings.ts); one in a package that has no contract test fails every caller.
 */
export function coversProfile(packageName: string, covered: readonly string[], packages: readonly string[]): void {
  test(`every Worker row of ${packageName} that the Profile names is under the contract cases`, async () => {
    const host = join(import.meta.dirname, '..', '..', '..', 'host')
    const profile = parse(readFileSync(join(host, 'cordis.yml'), 'utf8'), {
      customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value }],
    }) as { id: string; name: string }[]
    const require = createRequire(join(host, 'package.json'))
    const rows: string[] = []
    for (const { id, name } of profile) {
      if (!name.startsWith('@system/')) continue
      if (!('rowWorkers' in (await import(pathToFileURL(require.resolve(name)).href)))) continue
      const owner = name.split('/').slice(0, 2).join('/')
      assert.ok(packages.includes(owner), `the Worker row ${id} is in ${owner}, which has no contract test`)
      if (owner === packageName) rows.push(id)
    }
    assert.deepEqual(rows.sort(), [...covered].sort())
  })
}
