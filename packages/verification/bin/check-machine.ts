#!/usr/bin/env node
/**
 * The program on another machine that carries Checks for a Host, called over ssh for one request at a time (`protocol.ts`).
 * It never calls the Host and holds no queue. Everything it keeps is in `~/.system-checks`: `repositories/<name>.git`, bare
 * repositories that only save sending the same commits again, and for each Attempt, outside the repository's list of
 * worktrees, `attempts/<Attempt ID>`:
 *
 *   request.json   what was asked; the directory gets its name with this in it, or not at all
 *   bundle         the commit, until it is in the repository
 *   runner         the process that runs the Check: whoever makes this file runs it, so it runs once
 *   result.json    the outcome, written whole or not at all
 *
 * `<Attempt ID>~...` beside it is a directory that is being filled or removed. `tmp/<mark of the Attempt>` is the
 * temporary directory of its runner, which holds the scratch directory of the Check (`../src/scratch.ts`).
 * `stopped/<Attempt ID>` says that a stop has come, so a start that comes after it does nothing.
 *
 * `check-machine.ts run <Attempt ID>` is the runner; `start` leaves it behind in a session of its own, so it outlives the
 * connection.
 */
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { git, resolve } from '@system/git'
import { ATTEMPT_ENV, probeNamespace, settleAttempt } from '@system/work/processes'
import { checkRunner, LINUX, parseConfig } from '../src/checks.ts'
import { BUNDLE_REF, LEFT, PROTOCOL, requestSchema, type Request, type Start } from '../src/protocol.ts'
import { removeScratch } from '../src/scratch.ts'

/** By its real path, as git names a worktree. */
const ROOT = join(realpathSync(homedir()), '.system-checks')
const ATTEMPTS = join(ROOT, 'attempts')
const STOPPED = join(ROOT, 'stopped')
/** How long after its limit an Attempt that no Host has stopped is removed. A Host has given it up long before. */
const ABANDONED_MS = 3_600_000
/** How long a stop is remembered: longer than any call that carries a start can last. */
const STOPPED_MS = 86_400_000
/** How long a runner may take to begin: under the Host's limit for a call. */
const BEGIN_MS = 20_000
const repositoryPath = (name: string) => join(ROOT, 'repositories', `${name}.git`)
/**
 * What marks the Attempt's processes and names its directories in `tmp`. It differs from the Host's, because a Host may
 * name its own machine: there a stop of this Check must not end the Check the Host runs in its place. It is short because
 * the path of a Unix socket in the checkout may have 107 characters.
 */
const mark = (attempt: string) => createHash('sha256').update(attempt).digest('hex').slice(0, 10)
const temporary = (attempt: string) => join(ROOT, 'tmp', mark(attempt))
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 2000)
const taken = (error: unknown) => ['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')
const list = (dir: string) => (existsSync(dir) ? readdirSync(dir) : [])
/** In milliseconds; of what another call has just removed, none. */
const age = (path: string) => Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Infinity)
/** What was asked for the Attempt kept in `dir`; undefined where a machine that went down left it unwritten. */
function askedIn(dir: string): Start | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8')) as Start
  } catch {
    return undefined
  }
}
/** A directory made elsewhere gets its name at once and whole; one that is already there stays. */
function settleIn(made: string, path: string): void {
  try {
    renameSync(made, path)
  } catch (error) {
    rmSync(made, { recursive: true, force: true })
    if (!taken(error)) throw error
  }
}

/** Removes what nobody will ask for: an Attempt long past its limit, and an old mark of a stop. What fails is left for the next time. */
async function sweep(): Promise<void> {
  for (const name of list(ATTEMPTS)) {
    const dir = join(ATTEMPTS, name)
    const asked = askedIn(dir)
    try {
      if (age(asked ? join(dir, 'request.json') : dir) > (asked?.check.timeoutSeconds ?? 0) * 1000 + ABANDONED_MS) await stop(name.split('~')[0]!)
    } catch (error) {
      process.stderr.write(`${name} was not removed: ${message(error)}\n`)
    }
  }
  for (const name of list(STOPPED)) {
    if (age(join(STOPPED, name)) > STOPPED_MS) rmSync(join(STOPPED, name), { force: true })
  }
}

async function hello({ repository, sandbox }: Extract<Request, { request: 'hello' }>) {
  await sweep()
  const kept = repositoryPath(repository)
  let version = ''
  const unable = await git('/', ['--version']).then((out): Promise<unknown> => {
    version = out.trim()
    if (process.platform !== 'linux') throw new Error(`it runs on ${process.platform}, not on Linux`)
    return sandbox ? LINUX.contain(sandbox, { readable: [], writable: [], cwd: '/' }, {}, {}) : probeNamespace()
  }).then(() => undefined, message)
  const has = existsSync(kept) ? (await git(kept, ['for-each-ref', '--sort=-creatordate', '--count=64', '--format=%(objectname)', 'refs/checks/'])).split('\n').filter(Boolean) : []
  return { protocol: PROTOCOL, git: version, node: process.version, platform: `${process.platform}-${process.arch}`, ...(unable === undefined ? {} : { unable }), has }
}

async function start({ request: _, attempt, bundle, ...asked }: Start) {
  const dir = join(ATTEMPTS, attempt)
  mkdirSync(ATTEMPTS, { recursive: true, mode: 0o700 })
  if (!existsSync(dir)) {
    const made = mkdtempSync(join(ATTEMPTS, `${attempt}~`))
    writeFileSync(join(made, 'request.json'), JSON.stringify(asked))
    if (bundle !== undefined) writeFileSync(join(made, 'bundle'), bundle, 'base64')
    settleIn(made, dir)
  }
  // Looked for after the directory has its name: a stop leaves its mark before it looks for the directory, so either it removes the directory or it is seen here.
  if (existsSync(join(STOPPED, attempt))) {
    await stop(attempt)
    throw new Error(`Attempt ${attempt} was stopped`)
  }
  if (!isDeepStrictEqual(askedIn(dir), asked)) throw new Error(`Attempt ${attempt} was started for another Check`)
  // A second start may find that the first got no further than the directory. Two runners settle who runs the Check.
  if (!existsSync(join(dir, 'runner'))) {
    spawn(process.execPath, [import.meta.filename, 'run', attempt], {
      cwd: '/',
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, TMPDIR: temporary(attempt), [ATTEMPT_ENV]: mark(attempt) },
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

/**
 * Leaves the mark of the stop, then ends and removes the Attempt. A machine that can make no new file does the second all the
 * same, which may make room for the mark. A start can have come before a late mark without seeing it, so then the Attempt is
 * ended and removed again.
 */
async function stop(attempt: string) {
  const leaveMark = () => {
    mkdirSync(STOPPED, { recursive: true, mode: 0o700 })
    writeFileSync(join(STOPPED, attempt), '')
  }
  let marked = true
  try {
    leaveMark()
  } catch {
    // Tried again below, where the error counts.
    marked = false
  }
  await remove(attempt)
  if (!marked) {
    try {
      leaveMark()
    } catch (error) {
      throw new Error(`Attempt ${attempt} was ended and removed, but its stop could not be marked: ${message(error)}`)
    }
    await remove(attempt)
  }
  return { state: 'stopped' }
}

/** Ends the processes of the Attempt and removes everything of it but the mark of its stop. */
async function remove(attempt: string): Promise<void> {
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
  const scratch = join(temporary(attempt), `system-check-${mark(attempt)}`)
  const left = list(ATTEMPTS).filter((name) => name.startsWith(`${attempt}~`)).map((name) => join(ATTEMPTS, name))
  /** The runner has no stderr that anybody reads, so what cannot be deleted is told in the answer. */
  const clear = (repository?: string) => removeScratch('check', mark(attempt), repository).catch((error: unknown) => {
    throw new Error(`${LEFT}${scratch}: ${message(error)}`)
  })
  // The scratch directory is looked for where the runner made it. Without that one no checkout was made.
  process.env.TMPDIR = temporary(attempt)
  if (existsSync(temporary(attempt))) {
    for (const dir of left) {
      const asked = askedIn(dir)
      const repository = asked && repositoryPath(asked.repository)
      if (!repository || !existsSync(repository)) {
        await clear()
        continue
      }
      await clear(repository)
      // Another stop at the same time ends the git of this one. What it leaves is known only by the directories here.
      const own = `worktree ${join(scratch, 'work')}`
      if ((await git(repository, ['worktree', 'list', '--porcelain'])).split('\n').includes(own)) throw new Error(`the checkout of Attempt ${attempt} is still registered`)
    }
    rmSync(temporary(attempt), { recursive: true, force: true })
  }
  // Last, because a removal that was cut short is found again by these.
  for (const dir of left) rmSync(dir, { recursive: true, force: true })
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
    mkdirSync(temporary(attempt), { recursive: true, mode: 0o700 })
    const { repository: name, commit, check, env, sandbox } = askedIn(dir)!
    const repository = await receive(name, commit, join(dir, 'bundle'), { [ATTEMPT_ENV]: mark(attempt) })
    const tree = (await resolve(repository, commit, 'tree'))!
    await ctx.plugin(LocalSubprocess)
    const runner = checkRunner(parseConfig({ env, ...(sandbox && { ...sandbox, sandbox: true }) }), { subprocess: ctx.get('subprocess')! })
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
