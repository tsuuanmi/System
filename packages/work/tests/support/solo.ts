/**
 * Tests that run beside the others of their file, each in a process of its own: for a file whose tests share what one
 * process has once, such as the environment, the working directory, the clock, a mocked builtin or a Host.
 *
 * A test keeps its name, its place and its limit. The process loads the same file and runs this test alone, with the hooks
 * of the file, so two such tests share no more than two test files do: the machine.
 */
import { spawn } from 'node:child_process'
import { writeSync } from 'node:fs'
import { test, type TestContext, type TestOptions } from 'node:test'

type Run = (t: TestContext) => unknown
/** Taken before any test changes them. A process that is given `NODE_TEST_CONTEXT` reports to the runner of the files, and not in words. */
const { NODE_TEST_CONTEXT: _, SYSTEM_TEST_SOLO: alone, ...environment } = process.env
const directory = process.cwd()
// What a test starts is not to take itself for such a process.
delete process.env.SYSTEM_TEST_SOLO
const later = setTimeout
/** How long such a process may last once its test has ended, its hooks included. One that something keeps longer is ended, fails and says so. */
const LEAVES_MS = 60_000
/** With a choice of tests, only the chosen are to start. */
const chosen = process.execArgv.some((arg) => /^--test-(?:name-pattern|skip-pattern|only)\b/.test(arg))

// A process whose file has ended ends too. The channel alone keeps none running.
if (alone !== undefined) {
  process.on('disconnect', () => process.exit(1))
  process.channel!.unref()
}

/** Runs the test `name` of `file` in a process of its own, and fails with all it printed. */
function runAlone(file: string, name: string): Promise<void> {
  const pattern = `${name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}$`
  const child = spawn(process.execPath, ['--test-reporter=spec', `--test-name-pattern=${pattern}`, file], {
    cwd: directory,
    env: { ...environment, SYSTEM_TEST_SOLO: name },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const kill = () => void child.kill('SIGKILL')
  process.once('exit', kill)
  let said = ''
  for (const stream of [child.stdout!, child.stderr!]) stream.setEncoding('utf8').on('data', (text: string) => void (said += text))
  // An exit status of 0 also has a process that found no such test.
  let passed = false
  child.on('message', () => void (passed = true))
  return new Promise((done, fail) => {
    child.on('error', fail)
    child.on('close', (status, signal) => {
      process.off('exit', kill)
      if (status === 0 && passed) done()
      else fail(new Error(`in a process of its own it ended with ${signal ?? status}${passed ? ' after it passed' : ''}:\n${said}`))
    })
  })
}

/**
 * The `test` of `file` for a test that runs in a process of its own, at most `most` of them at once. They start with the
 * first test of the file, beside those that stay in its process, one after another or as their suite says.
 */
export function soloFrom(file: string, most: number) {
  const waiting: (() => void)[] = []
  let running = 0
  const next = () => {
    while (running < most && waiting.length) {
      running++
      waiting.shift()!()
    }
  }
  const queued = (name: string) =>
    new Promise<void>((start) => {
      waiting.push(start)
      next()
    })
      .then(() => runAlone(file, name))
      .finally(() => {
        running--
        next()
      })

  return (name: string, ...rest: [Run] | [TestOptions, Run]): void => {
    const run = rest.at(-1) as Run
    const options = rest.length === 2 ? rest[0] : {}
    if (alone !== undefined) {
      if (name === alone)
        test(name, options, async (t) => {
          let ended = 'had not ended'
          // The runner has printed nothing of the test while its hooks go on.
          const leave = () => {
            const kept = `solo.ts ended the process of "${name}": something still kept it ${LEAVES_MS / 1000} s after its test had ended`
            writeSync(2, `${kept} (${process.getActiveResourcesInfo().join(', ')}). The test itself ${ended}\n`)
            process.exit(1)
          }
          t.after(() => void later(leave, LEAVES_MS).unref())
          try {
            await run(t)
          } catch (error) {
            ended = `had failed: ${error instanceof Error ? error.stack : String(error)}`
            throw error
          }
          ended = 'had passed'
          process.send!('passed')
        })
      return
    }
    const { skip } = options
    const started = skip || chosen ? undefined : queued(name)
    // It is told where the test stands.
    started?.catch(() => {})
    // The limit of the test holds in its process.
    test(name, { skip }, () => started ?? queued(name))
  }
}
