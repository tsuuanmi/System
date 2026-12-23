/** Shared by the tests: a real git repository, a request to run, and a real Cordis tree with the subprocess service. */
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { TestContext } from 'node:test'
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { snapshot } from '@system/git'
import type { WorkerRequest } from '@system/work'
import { runAttempt } from '../../src/index.ts'

export const here = resolve(import.meta.dirname, '..')
export const fakeClaude = join(here, 'fixtures', 'fake-claude.mjs')
export const fakeCodex = join(here, 'fixtures', 'fake-codex.mjs')

export function scratch(t: TestContext, prefix = 'system-runtime-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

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
  const holder = spawn('python3', ['-c', 'import socket, sys\ns = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)\ns.bind(sys.argv[1])\nprint("bound", flush=True)\nsys.stdin.read()', join(dir, 'datagram.sock')], { stdio: ['pipe', 'pipe', 'inherit'] })
  t.after(async () => {
    holder.stdin.end()
    if (holder.exitCode === null) await once(holder, 'exit')
    rmSync(dir, { recursive: true, force: true })
  })
  await Promise.race([once(holder.stdout, 'data'), once(holder, 'exit').then(() => Promise.reject(new Error('python3 bound no socket')))])
  return dir
}

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })

/** A repository with one commit holding README.md and src/a.txt. */
export function makeRepo(t: TestContext): string {
  const repo = join(scratch(t), 'repo')
  mkdirSync(join(repo, 'src'), { recursive: true })
  sh(repo, 'init', '-q', '-b', 'main')
  sh(repo, 'config', 'user.email', 'operator@example.com')
  sh(repo, 'config', 'user.name', 'Operator')
  writeFileSync(join(repo, 'README.md'), 'original\n')
  writeFileSync(join(repo, 'src', 'a.txt'), 'a\n')
  sh(repo, 'add', '-A')
  sh(repo, 'commit', '-q', '-m', 'init')
  return repo
}

export async function makeRequest(repo: string, over: Partial<Omit<WorkerRequest, 'base' | 'check'>> = {}): Promise<WorkerRequest & Required<Pick<WorkerRequest, 'base' | 'check'>>> {
  return {
    work: 'w-1',
    attempt: 'w-1/a-1',
    step: 'implement',
    instructions: 'Change the README.',
    base: await snapshot(repo),
    check: { name: 'check', run: 'pnpm check', timeoutSeconds: 600 },
    signal: new AbortController().signal,
    ...over,
  }
}

export const git = sh

/** What a killed Host leaves of an Attempt: its directory with `files` written, no process, and nobody to clean up. */
export async function abandoned(root: string, request: WorkerRequest, files: Record<string, string> = {}): Promise<{ dir: string; worktree: string }> {
  return new Promise((left, fail) => {
    void runAttempt({ request, root, turn: ({ dir, worktree }) => {
      for (const [path, text] of Object.entries(files)) writeFileSync(join(worktree, path), text)
      left({ dir, worktree })
      return new Promise(() => {})
    } }).then(({ reason }) => fail(new Error(reason)))
  })
}

/** Boots a real Cordis tree from `<name>.yml` beside the tests, in a temporary DSH home. */
export async function bootTree(t: TestContext, file: string) {
  const home = scratch(t, 'system-runtime-home-')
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
