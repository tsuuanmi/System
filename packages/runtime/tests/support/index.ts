/** Shared by the tests: a real git repository, a request to run, and a real Cordis tree with the subprocess service. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import fs, { copyFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { snapshot } from '@system/git'
import type { WorkerRequest } from '@system/work'
import { macos } from '../../../work/src/macos.ts'
import { macosHere } from '../../../work/tests/support/macos.ts'
import { runAttempt, type Machine } from '../../src/index.ts'

/**
 * What the ID of each Attempt here starts with, of this run alone: the end of an Attempt ends every process of the user that
 * carries its ID, so with a fixed one two runs of the tests on one machine would end each other's.
 */
export const WORK = `w-${randomInt(1e7, 1e8)}`

export const here = resolve(import.meta.dirname, '..')
export const fakeClaude = join(here, 'fixtures', 'fake-claude.mjs')
/** A copy outside `/tmp`, where this checkout can be: the Codex row refuses a program that its sandbox hides. */
export const fakeCodex = join(realpathSync(mkdtempSync('/var/tmp/system-runtime-codex-')), 'fake-codex.mjs')
copyFileSync(join(here, 'fixtures', 'fake-codex.mjs'), fakeCodex)
process.on('exit', () => rmSync(dirname(fakeCodex), { recursive: true, force: true }))

export const fakeAgy = join(here, 'fixtures', 'fake-agy.mjs')

/** A directory of the test's own. In `/var/tmp` it is one that a sandbox hiding `/tmp` does not hide by that. */
export function scratch(t: TestContext, prefix = 'system-runtime-', parent = tmpdir()): string {
  const dir = realpathSync(mkdtempSync(join(parent, prefix)))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/**
 * A root of `bytes` bytes for the Attempts of a sandboxed Claude Code Worker: by default the most that a user ID of ten digits
 * leaves. Under `/var/tmp`, because the test's own `TMPDIR` can be longer.
 */
export function shortRoot(t: TestContext, bytes = 16): string {
  const dir = mkdtempSync('/var/tmp/'.padEnd(bytes - 6, 's'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/**
 * The homes of the Host, the one in use and the default ones, under a `HOME` of the test's own until it ends. No program holds
 * a socket there: the directory of one is hidden for the socket's sake, as `~/.system` is where a Host serves, and a test
 * could not tell that from the denial of the home. They are outside `/tmp`, which hides what is in it. Call it after
 * `bootTree`, which sets `DSH_HOME`.
 */
export function quietHostHomes(t: TestContext): string[] {
  const saved = { HOME: process.env.HOME, SYSTEM_HOME: process.env.SYSTEM_HOME }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const home = (process.env.HOME = scratch(t, undefined, '/var/tmp'))
  const named = (process.env.SYSTEM_HOME = scratch(t, undefined, '/var/tmp'))
  return [process.env.DSH_HOME!, named, join(home, '.system'), join(home, '.dsh')]
}

/** Where the operator's own CLIs, SSH and the GitHub command line keep their logins. */
export const operatorLogins = () =>
  ['.claude/.credentials.json', '.codex/auth.json', '.gemini/antigravity-cli/antigravity-oauth-token', '.config/gh', '.ssh'].map((path) =>
    join(process.env.HOME!, path),
  )

/** The directory, outside `/tmp`, of a socket that listens until the test ends: one the operator's programs could hold. */
export async function listening(t: TestContext): Promise<string> {
  const dir = realpathSync(mkdtempSync('/var/tmp/system-runtime-socket-'))
  const server = createServer()
  t.after(() => {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await new Promise<void>((resolve) => server.listen(join(dir, 'a program.sock'), resolve))
  return dir
}

/** The same of a datagram socket, which never listens. python3 holds it, because Node has none; it ends with its standard input. */
export async function datagram(t: TestContext): Promise<string> {
  const dir = realpathSync(mkdtempSync('/var/tmp/system-runtime-socket-'))
  const holder = spawn(
    'python3',
    [
      '-c',
      'import socket, sys\ns = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)\ns.bind(sys.argv[1])\nprint("bound", flush=True)\nsys.stdin.read()',
      join(dir, 'datagram.sock'),
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  t.after(async () => {
    holder.stdin.end()
    if (holder.exitCode === null) await once(holder, 'exit')
    rmSync(dir, { recursive: true, force: true })
  })
  await Promise.race([once(holder.stdout, 'data'), once(holder, 'exit').then(() => Promise.reject(new Error('python3 bound no socket')))])
  return dir
}

/** Puts `make(real)` in the place of a function of `node:fs`, for every module, until the test ends. */
export function interpose(
  t: TestContext,
  name: 'readFileSync' | 'realpathSync',
  make: (real: (path: string, ...rest: unknown[]) => unknown) => (path: string, ...rest: unknown[]) => unknown,
): void {
  const real = fs[name]
  const put = (value: unknown) => {
    Object.assign(fs, { [name]: value })
    syncBuiltinESMExports()
  }
  t.after(() => put(real))
  put(Object.assign(make(real as never), real))
}

/** Puts a shell script in the place of a program of the `PATH` until the test ends; `script` is given the path of the real one. */
export function onPath(t: TestContext, program: string, script: (real: string) => string): void {
  const bin = scratch(t)
  const path = process.env.PATH
  const real = execFileSync('sh', ['-c', `command -v ${program}`], { encoding: 'utf8' }).trim()
  writeFileSync(join(bin, program), `#!/bin/sh\n${script(real)}\n`, { mode: 0o755 })
  t.after(() => {
    process.env.PATH = path
  })
  process.env.PATH = `${bin}:${path}`
}

/** A Mac for a row: its launchd jobs, with stand-ins for the programs of macOS elsewhere. `confined` counts the commands started under `sandbox-exec`. */
export function mac(t: TestContext): { machine: Machine; confined(): number } {
  const { root, records, tools } = macosHere(t)
  const calls = join(root, 'confined')
  writeFileSync(calls, '')
  const sandboxExec = join(root, 'sandbox-exec')
  writeFileSync(sandboxExec, `#!/bin/sh\necho >> '${calls}'\nexec '${tools.sandboxExec}' "$@"\n`, { mode: 0o755 })
  const platform = macos({ tools: { ...tools, sandboxExec }, records })
  return {
    machine: { platform: 'darwin', namespace: (argv, ...options) => platform.argv(argv, options) },
    confined: () => fs.readFileSync(calls, 'utf8').length,
  }
}

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })

let template: string | undefined
/** A repository with one commit holding README.md and src/a.txt: a copy of one that git makes once in each run. In `/var/tmp` it is one that a sandbox hiding `/tmp` does not hide by that. */
export function makeRepo(t: TestContext, parent?: string): string {
  if (template === undefined) {
    const made = realpathSync(mkdtempSync(join(tmpdir(), 'system-runtime-repo-')))
    process.on('exit', () => rmSync(made, { recursive: true, force: true }))
    sh(made, 'init', '-q', '-b', 'main')
    sh(made, 'config', 'user.email', 'operator@example.com')
    sh(made, 'config', 'user.name', 'Operator')
    mkdirSync(join(made, 'src'))
    writeFileSync(join(made, 'README.md'), 'original\n')
    writeFileSync(join(made, 'src', 'a.txt'), 'a\n')
    // Else git can leave a process in the background, which changes the template while it is copied: maintenance after the
    // commit, and the file system monitor where the configuration of the machine turns it on.
    const alone = ['-c', 'maintenance.auto=false', '-c', 'core.fsmonitor=false']
    sh(made, ...alone, 'add', '-A')
    sh(made, ...alone, 'commit', '-q', '-m', 'init')
    // Only a whole one is copied.
    template = made
  }
  const repo = join(scratch(t, undefined, parent), 'repo')
  cpSync(template, repo, { recursive: true })
  return repo
}

/** The schema of the final result of a step that names no criteria, by what the step produces. */
const evidence = { type: 'string', minLength: 1 }
const answer = (last: Record<string, unknown>) => ({
  type: 'object',
  properties: { status: { type: 'string', enum: ['done', 'blocked'] }, reason: { type: 'string' }, ...last },
  required: ['status', 'reason', ...Object.keys(last)],
  additionalProperties: false,
})
export const changeSchema = (id: Record<string, unknown> = {}, list: Record<string, unknown> = {}) =>
  answer({
    criteria: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string', ...id }, status: { type: 'string', enum: ['met', 'unmet', 'blocked', 'check'] }, evidence },
        required: ['id', 'status', 'evidence'],
        additionalProperties: false,
      },
      ...list,
    },
  })
/** What either Worker is told of the status `check`. */
export const LEFT_TO_CHECK =
  /A test that fails without your change too, .* how you know\. Report check, with status "done", for a criterion that asks that the Check passes or names such a test, .*only what the Check runs is left: .*It is not for a test that you could have run[^]*status \(met, unmet, blocked or check\)/
export const TEXT_SCHEMA = answer({ text: { type: 'string' } })

export async function makeRequest(
  repo: string,
  over: Partial<Omit<WorkerRequest, 'base' | 'check'>> = {},
): Promise<WorkerRequest & Required<Pick<WorkerRequest, 'base' | 'check'>>> {
  return {
    work: 'w-1',
    attempt: `${WORK}/a-1`,
    step: 'implement',
    instructions: 'Change the README.',
    base: await snapshot(repo),
    check: { name: 'check', run: 'pnpm check', timeoutSeconds: 600 },
    signal: new AbortController().signal,
    ...over,
  }
}

export const git = sh

/** The command lines of the git processes in a trace2 event file (`GIT_TRACE2_EVENT`) that flushed anything to the disk. */
export function flushing(trace: string): string[][] {
  const events = fs
    .readFileSync(trace, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { event: string; sid: string; category?: string; argv?: string[] })
  const flushed = new Set(events.filter(({ category }) => category === 'fsync').map(({ sid }) => sid))
  return events.flatMap(({ event, sid, argv }) => (event === 'start' && flushed.has(sid) ? [argv!] : []))
}

/** What a killed Host leaves of an Attempt: its directory with `files` written, no process, and nobody to clean up. */
export async function abandoned(root: string, request: WorkerRequest, files: Record<string, string> = {}): Promise<{ dir: string; worktree: string }> {
  return new Promise((left, fail) => {
    void runAttempt({
      request,
      root,
      turn: ({ dir, worktree }) => {
        for (const [path, text] of Object.entries(files)) writeFileSync(join(worktree, path), text)
        left({ dir, worktree })
        return new Promise(() => {})
      },
    }).then(({ reason }) => fail(new Error(reason)))
  })
}

/** Boots a real Cordis tree from `<name>.yml` beside the tests, in a temporary DSH home outside `/tmp`. */
export async function bootTree(t: TestContext, file: string, home = scratch(t, 'system-runtime-home-', '/var/tmp')) {
  const before = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const ctx = await boot('runtime-test', join(here, file), [])
  t.after(async () => {
    await ctx.fiber.dispose()
    if (before === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = before
  })
  return { subprocess: ctx.get('subprocess') as SubprocessRuntime }
}

const { appServerAnswers, exec } = (await import(fakeCodex)) as {
  appServerAnswers(plan: object): (message: unknown) => object[]
  exec(call: { argv: string[]; env: NodeJS.ProcessEnv; cwd: string; prompt: string; stdout(text: string): void; stderr(text: string): void }): number
}
/**
 * `real` for each command but those of `codex`, which the stand-in answers in the test's own process, without the namespace: with
 * the arguments, the environment and the directory that its process would have. For a test of what the Worker asks and makes of the
 * answer; the end of a process, its signals, its limits and an answer that its pipe gives in pieces need the real one. What is refused
 * here fails the test, also where the Worker makes a result of the error.
 */
export function inTest(t: TestContext, real: SubprocessRuntime): SubprocessRuntime {
  const refused: unknown[] = []
  t.after(() => assert.deepEqual(refused, [], 'the stand-in refused a call'))
  const answer = (spec: Parameters<SubprocessRuntime['spawn']>[0]) => {
    const at = spec.argv.findIndex((arg, index) => arg === 'exec' && spec.argv[index + 1] === '--json')
    if (at === -1 && spec.argv.at(-1) !== 'app-server') return real.spawn(spec)
    assert.equal(spec.signal?.aborted, false, 'a stopped Attempt starts no CLI')
    const env = Object.fromEntries(Object.entries({ ...process.env, ...spec.env }).filter(([, value]) => value !== undefined))
    if (at === -1) {
      const plan = JSON.parse(fs.readFileSync(join(env.CODEX_HOME!, 'app-server.json'), 'utf8'))
      assert.ok(plan.mode === undefined || plan.mode === 'garbage', `${plan.mode} needs the real process`)
      const answers = appServerAnswers(plan)
      const stdout = new PassThrough()
      const { promise: done, resolve: end } = Promise.withResolvers<{ exitCode: number; signal: null }>()
      const write = (line: string) => answers(JSON.parse(line)).forEach((message) => stdout.write(`${JSON.stringify(message)}\n`))
      return { done, stdin: { on() {}, write }, stdout, terminate: () => (stdout.end(), end({ exitCode: 0, signal: null })) }
    }
    const prompt = (spec.stdio!.stdin as { data: string }).data
    assert.doesNotMatch(prompt, /^FAKE .*"(?:stays"|flood":[1-9])/m, 'a CLI that stays or fills its pipe needs the real process')
    const said = { stdout: '', stderr: '' }
    const exitCode = exec({
      argv: spec.argv.slice(at),
      env,
      cwd: spec.cwd!,
      prompt,
      stdout: (text) => void (said.stdout += text),
      stderr: (text) => void (said.stderr += text),
    })
    const collected = (text: string) => ({ readFrom: () => ({ text, lossy: false }) })
    return {
      done: Promise.resolve({ exitCode, signal: null }),
      waitForExit: async () => true,
      terminate() {},
      collected: { stdout: collected(said.stdout), stderr: collected(said.stderr) },
    }
  }
  const spawn: typeof answer = (spec) => {
    try {
      return answer(spec)
    } catch (error) {
      refused.push(error)
      throw error
    }
  }
  return { spawn } as unknown as SubprocessRuntime
}

/** Instructions that make the stand-in do `plan`. */
export const told = (plan: object) => ({ instructions: `Change the README.\nFAKE ${JSON.stringify(plan)}` })

/** Waits for what another process does; the deadline is only the backstop against a hang. */
export async function until(done: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 120_000; !done(); await delay(50)) if (Date.now() > end) throw new Error(`${what} did not happen`)
}
/** The processes of this user whose file `name` in /proc holds `text`. */
export const holding = (name: 'environ' | 'cmdline', text: string) =>
  fs
    .readdirSync('/proc')
    .filter((pid) => {
      try {
        return (
          /^\d+$/.test(pid) &&
          fs
            .readFileSync(`/proc/${pid}/${name}`, 'utf8')
            .split('\0')
            .some((entry) => (name === 'environ' ? entry === text : entry.includes(text)))
        )
      } catch {
        return false
      }
    })
    .map(Number)
/** The processes that carry the mark of an Attempt. */
export const marked = (attempt: string) => holding('environ', `SYSTEM_ATTEMPT=${attempt}`)

/** What `agy usage --json` prints: of each group of models, the share left in the five-hour and in the weekly window. */
export const agyUsage = ({ gemini = [1, 1], others = [1, 1] }: { gemini?: number[]; others?: number[] } = {}) => {
  const buckets = (id: string, [short, week]: number[]) => [
    { id: `${id}-weekly`, window: 'weekly', remaining_fraction: week, reset_time: '2026-12-29T02:27:19Z' },
    { id: `${id}-5h`, window: '5h', remaining_fraction: short, reset_time: '2026-12-27T06:56:32Z' },
  ]
  return {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          { name: 'Gemini Models', buckets: buckets('gemini', gemini) },
          { name: 'Claude and GPT models', buckets: buckets('3p', others) },
        ],
      },
    },
  }
}

/** The mode that the antigravity row is told of a directory: the real one, but `/var/tmp`, under which the tests have their roots, and `/var` above it, as if others could not write them. */
export const agyModeOf = (directory: string) =>
  directory === '/var/tmp' || directory === '/var' ? 0o40755 : statSync(directory, { throwIfNoEntry: false })?.mode

/** A `HOME` of the test's own until it ends, outside `/tmp` and signed in for `fake-agy.mjs`: its login file, and the file of what that says of the quota. */
export function agyHome(t: TestContext, left: Parameters<typeof agyUsage>[0] = {}): { login: string; usage: string } {
  const saved = process.env.HOME
  t.after(() => void (process.env.HOME = saved))
  const own = join((process.env.HOME = scratch(t, undefined, '/var/tmp')), '.gemini', 'antigravity-cli')
  mkdirSync(own, { recursive: true })
  const [login, usage] = [join(own, 'antigravity-oauth-token'), join(own, 'usage.json')]
  writeFileSync(login, '{"stand-in":true}')
  writeFileSync(usage, JSON.stringify(agyUsage(left)))
  return { login, usage }
}
