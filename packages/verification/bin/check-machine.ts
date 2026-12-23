#!/usr/bin/env node
/**
 * The program on another machine that carries Checks for a Host, called over ssh for one request at a time (`protocol.ts`).
 * It never calls the Host and holds no queue. Everything it keeps is in `~/.system-checks`: `repositories/<name>.git`, bare
 * repositories that only save sending the same commits again, and `attempts/<Attempt ID>`, all there is of one Attempt
 * outside the repository's list of worktrees:
 *
 *   request.json   what was asked; the directory gets its name with this in it, or not at all
 *   bundle         the commit, until it is in the repository
 *   runner         the process that runs the Check: whoever makes this file runs it, so it runs once
 *   tmp            the scratch directory of the Check runner
 *   result.json    the outcome, written whole or not at all
 *
 * `<Attempt ID>~...` beside it is a directory that is being filled or removed. `check-machine.ts run <Attempt ID>` is the
 * runner; `start` leaves it behind in a session of its own, so it outlives the connection.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { git, removeWorktree, resolve } from '@system/git'
import { ATTEMPT_ENV, probeNamespace, settleAttempt } from '@system/work/processes'
import { checkRunner, unlock } from '../src/checks.ts'
import { BUNDLE_REF, PROTOCOL, requestSchema, type Request, type Start } from '../src/protocol.ts'

/** By its real path, as git names a worktree. */
const ROOT = join(realpathSync(homedir()), '.system-checks')
const ATTEMPTS = join(ROOT, 'attempts')
/** How long a runner may take to begin: under the Host's limit for a call. */
const BEGIN_MS = 20_000
const repositoryPath = (name: string) => join(ROOT, 'repositories', `${name}.git`)
/**
 * The mark of the Attempt's processes here. It differs from the Host's, because a Host may name its own machine: there a
 * stop of this Check must not end the Check the Host runs in its place.
 */
const mark = (attempt: string) => `${attempt}~machine`
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 2000)
const taken = (error: unknown) => ['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')
/** A directory made elsewhere gets its name at once and whole; one that is already there stays. */
function settleIn(made: string, path: string): void {
  try {
    renameSync(made, path)
  } catch (error) {
    rmSync(made, { recursive: true, force: true })
    if (!taken(error)) throw error
  }
}

async function hello({ repository }: Extract<Request, { request: 'hello' }>) {
  const kept = repositoryPath(repository)
  const unable = await git('/', ['--version']).then(() => probeNamespace()).then(() => undefined, message)
  const commit = await git(import.meta.dirname, ['rev-parse', 'HEAD']).then((out) => out.trim(), () => null)
  const has = existsSync(kept) ? (await git(kept, ['for-each-ref', '--sort=-creatordate', '--count=64', '--format=%(objectname)', 'refs/checks/'])).split('\n').filter(Boolean) : []
  return { protocol: PROTOCOL, commit, platform: `${process.platform}-${process.arch}`, ...(unable === undefined ? {} : { unable }), has }
}

async function start({ request: _, attempt, bundle, ...asked }: Start) {
  const dir = join(ATTEMPTS, attempt)
  mkdirSync(ATTEMPTS, { recursive: true, mode: 0o700 })
  if (!existsSync(dir)) {
    const made = mkdtempSync(join(ATTEMPTS, `${attempt}~`))
    writeFileSync(join(made, 'request.json'), JSON.stringify(asked))
    if (bundle !== undefined) writeFileSync(join(made, 'bundle'), bundle, 'base64')
    mkdirSync(join(made, 'tmp'))
    settleIn(made, dir)
  }
  if (!isDeepStrictEqual(JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8')), asked)) throw new Error(`Attempt ${attempt} was started for another Check`)
  // A second start may find that the first got no further than the directory. Two runners settle who runs the Check.
  if (!existsSync(join(dir, 'runner'))) {
    spawn(process.execPath, [import.meta.filename, 'run', attempt], {
      cwd: '/',
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, TMPDIR: join(dir, 'tmp'), [ATTEMPT_ENV]: mark(attempt) },
    }).unref()
  }
  // Then it is known that a runner lives without this connection, or lived.
  for (const end = performance.now() + BEGIN_MS; !existsSync(join(dir, 'runner')); await delay(25)) {
    if (performance.now() > end) throw new Error('no runner began')
  }
  return { state: 'started' }
}

function status(attempt: string) {
  const dir = join(ATTEMPTS, attempt)
  const done = () => existsSync(join(dir, 'result.json'))
  if (!existsSync(dir)) return { state: 'unknown' }
  if (done()) return { state: 'done' }
  let alive = false
  try {
    // The number may belong to another process by now; the mark does not.
    alive = readFileSync(`/proc/${readFileSync(join(dir, 'runner'), 'utf8')}/environ`, 'utf8').split('\0').includes(`${ATTEMPT_ENV}=${mark(attempt)}`)
  } catch {
    // It has ended.
  }
  // It may have ended between the two looks.
  return { state: alive ? 'running' : done() ? 'done' : 'gone' }
}

function fetched(attempt: string) {
  return JSON.parse(readFileSync(join(ATTEMPTS, attempt, 'result.json'), 'utf8')) as object
}

async function stop(attempt: string) {
  const end = async () => {
    if (!(await settleAttempt(mark(attempt)))) throw new Error(`processes of Attempt ${attempt} remain`)
  }
  await end()
  try {
    renameSync(join(ATTEMPTS, attempt), join(ATTEMPTS, `${attempt}~${randomUUID()}`))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  // A start still under way may have left a runner behind since. A later one finds no request, and ends by itself.
  await end()
  for (const name of existsSync(ATTEMPTS) ? readdirSync(ATTEMPTS).filter((name) => name.startsWith(`${attempt}~`)) : []) {
    const left = join(ATTEMPTS, name)
    const request = join(left, 'request.json')
    if (existsSync(request)) {
      const repository = repositoryPath((JSON.parse(readFileSync(request, 'utf8')) as Start).repository)
      // It is registered under the name the directory had, and still is where the stop ended the runner between the two removals.
      const registered = existsSync(repository) ? (await git(repository, ['worktree', 'list', '--porcelain', '-z'])).split('\0') : []
      for (const line of registered) if (line.startsWith(`worktree ${join(ATTEMPTS, attempt)}/`)) await removeWorktree(repository, line.slice('worktree '.length))
    }
    unlock(left, {})
    rmSync(left, { recursive: true, force: true })
  }
  return { state: 'stopped' }
}

/** The runner of one Attempt: brings the commit into the repository kept here, runs the Check and leaves the outcome. */
async function run(attempt: string): Promise<void> {
  const dir = join(ATTEMPTS, attempt)
  const own = join(dir, `runner~${process.pid}`)
  writeFileSync(own, String(process.pid))
  try {
    linkSync(own, join(dir, 'runner'))
  } catch (error) {
    if (taken(error)) return
    throw error
  } finally {
    rmSync(own, { force: true })
  }
  const ending = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => ending.abort(new Error(`the runner was ended by ${signal}`)))
  const ctx = new Context()
  let outcome: object
  try {
    const { repository: name, commit, check, env } = JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8')) as Start
    const repository = await receive(name, commit, join(dir, 'bundle'), { [ATTEMPT_ENV]: mark(attempt) })
    const tree = (await resolve(repository, commit, 'tree'))!
    await ctx.plugin(LocalSubprocess)
    const runner = checkRunner({ env }, { subprocess: ctx.get('subprocess')! })
    outcome = { result: await runner.run({ work: attempt, attempt: mark(attempt), subject: { repository, commit, tree }, check, signal: ending.signal }) }
  } catch (error) {
    outcome = { refused: `the Check could not be run: ${message(error)}` }
  }
  const whole = join(dir, `result~${process.pid}`)
  writeFileSync(whole, JSON.stringify(outcome), { flush: true })
  renameSync(whole, join(dir, 'result.json'))
  await ctx.fiber.dispose()
}

/** The repository kept here for `name`, holding `commit`, and from a bundle no other commit than that. */
async function receive(name: string, commit: string, bundle: string, env: Record<string, string>): Promise<string> {
  const repository = repositoryPath(name)
  if (!existsSync(repository)) {
    mkdirSync(dirname(repository), { recursive: true, mode: 0o700 })
    const made = mkdtempSync(`${repository}~`)
    await git(made, ['init', '--quiet', '--bare'], env)
    settleIn(made, repository)
  }
  if (existsSync(bundle)) {
    const ref = `refs/checks/${commit}`
    // A collection in the background would be a process left behind.
    await git(repository, ['-c', 'gc.autoDetach=false', '-c', 'maintenance.autoDetach=false', 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', bundle, `+${BUNDLE_REF}:${ref}`], env)
    rmSync(bundle)
    const got = await resolve(repository, ref)
    if (got !== commit) {
      await git(repository, ['update-ref', '-d', ref], env)
      throw new Error(`the bundle holds ${got}, not ${commit}`)
    }
  }
  if ((await resolve(repository, commit)) !== commit) throw new Error(`the commit ${commit} was not sent`)
  return repository
}

async function answer(text: string): Promise<object> {
  const parsed = requestSchema.safeParse(JSON.parse(text))
  if (!parsed.success) throw new Error(`the request is not valid: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
  const request = parsed.data
  switch (request.request) {
    case 'hello': return hello(request)
    case 'start': return start(request)
    case 'status': return status(request.attempt)
    case 'fetch': return fetched(request.attempt)
    case 'stop': return stop(request.attempt)
  }
}

// A shell started by ssh seldom has this Node on its PATH, and a Check finds `node` and `corepack` there.
process.env.PATH = [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter)
const [command, attempt] = process.argv.slice(2)
if (command === 'run' && attempt) await run(attempt)
else {
  let text = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk
  process.stdout.write(`${JSON.stringify(await answer(text).catch((error: unknown) => ({ refused: message(error) })))}\n`)
}
