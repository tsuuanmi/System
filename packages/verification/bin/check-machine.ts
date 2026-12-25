#!/usr/bin/env node
/**
 * The program on another machine that carries Checks for a Host, called over ssh for one request at a time (`protocol.ts`).
 * It never calls the Host and holds no queue. Everything it keeps is in `~/.system-checks`, as `@system/work/elsewhere` lays
 * it out; an Attempt has also the file `bundle`, the commit, until it is in the repository. The temporary directory of its
 * runner holds the scratch directory of the Check (`../src/scratch.ts`).
 *
 * `check-machine.ts run <Attempt ID>` is the runner; `start` leaves it behind in a session of its own, so it outlives the
 * connection.
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { git, resolve } from '@system/git'
import { keptAttempts, list, message, receive, requestOf, serve } from '@system/work/elsewhere'
import { ATTEMPT_ENV, probeNamespace, settleAttempt } from '@system/work/processes'
import { checkRunner, LINUX, parseConfig } from '../src/checks.ts'
import { BUNDLE_REF, LEFT, PROTOCOL, requestSchema, type Request, type Start } from '../src/protocol.ts'
import { removeScratch } from '../src/scratch.ts'

/** By its real path, as git names a worktree. */
const ROOT = join(realpathSync(homedir()), '.system-checks')
/** How long after its limit an Attempt that no Host has stopped is removed. A Host has given it up long before. */
const ABANDONED_MS = 3_600_000
const repositoryPath = (name: string) => join(ROOT, 'repositories', `${name}.git`)
/**
 * What marks the Attempt's processes and names its directories in `tmp`. It differs from the Host's, because a Host may
 * name its own machine: there a stop of this Check must not end the Check the Host runs in its place. It is short because
 * the path of a Unix socket in the checkout may have 107 characters.
 */
const mark = (attempt: string) => createHash('sha256').update(attempt).digest('hex').slice(0, 10)
type Asked = Omit<Start, 'request' | 'attempt' | 'bundle'>
const kept = keptAttempts<Asked>({ root: ROOT, program: import.meta.filename, mark })
const { attempts: ATTEMPTS, askedIn, temporary } = kept

async function hello({ repository, sandbox }: Extract<Request, { request: 'hello' }>) {
  // What nobody will ask for: a Host has given up an Attempt long past its limit.
  await kept.sweep((asked) => (asked?.check.timeoutSeconds ?? 0) * 1000 + ABANDONED_MS, stop)
  const path = repositoryPath(repository)
  let version = ''
  const unable = await git('/', ['--version']).then((out): Promise<unknown> => {
    version = out.trim()
    if (process.platform !== 'linux') throw new Error(`it runs on ${process.platform}, not on Linux`)
    return sandbox ? LINUX.contain(sandbox, { readable: [], writable: [], cwd: '/' }, {}, {}) : probeNamespace()
  }).then(() => undefined, message)
  const has = existsSync(path) ? (await git(path, ['for-each-ref', '--sort=-creatordate', '--count=64', '--format=%(objectname)', 'refs/checks/'])).split('\n').filter(Boolean) : []
  return { protocol: PROTOCOL, git: version, node: process.version, platform: `${process.platform}-${process.arch}`, ...(unable === undefined ? {} : { unable }), has }
}

async function start({ request: _, attempt, bundle, ...asked }: Start) {
  const dir = kept.directory(attempt)
  if (!existsSync(dir)) kept.make(attempt, asked, bundle === undefined ? {} : { bundle: Buffer.from(bundle, 'base64') })
  // Looked for after the directory has its name: a stop leaves its mark before it looks for the directory, so either it removes the directory or it is seen here.
  if (kept.isStopped(attempt)) {
    await stop(attempt)
    throw new Error(`Attempt ${attempt} was stopped`)
  }
  if (!isDeepStrictEqual(askedIn(dir), asked)) throw new Error(`Attempt ${attempt} was started for another Check`)
  await kept.begin(attempt)
  return { state: 'started' }
}

/**
 * Leaves the mark of the stop, then ends and removes the Attempt. A machine that can make no new file does the second all the
 * same, which may make room for the mark. A start can have come before a late mark without seeing it, so then the Attempt is
 * ended and removed again.
 */
async function stop(attempt: string) {
  let marked = true
  try {
    kept.markStopped(attempt)
  } catch {
    // Tried again below, where the error counts.
    marked = false
  }
  await remove(attempt)
  if (!marked) {
    try {
      kept.markStopped(attempt)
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
    renameSync(kept.directory(attempt), join(ATTEMPTS, `${attempt}~${randomUUID()}`))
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
  if (!kept.claim(attempt)) return
  const signal = kept.ending()
  const dir = kept.directory(attempt)
  const ctx = new Context()
  let outcome: object
  try {
    mkdirSync(temporary(attempt), { recursive: true, mode: 0o700 })
    const { repository: name, commit, check, env, sandbox } = askedIn(dir)!
    const repository = await received(name, commit, join(dir, 'bundle'), { [ATTEMPT_ENV]: mark(attempt) })
    const tree = (await resolve(repository, commit, 'tree'))!
    await ctx.plugin(LocalSubprocess)
    const runner = checkRunner(parseConfig({ env, ...(sandbox && { ...sandbox, sandbox: true }) }), { subprocess: ctx.get('subprocess')! })
    outcome = { result: await runner.run({ work: attempt, attempt: mark(attempt), subject: { repository, commit, tree }, check, signal }) }
  } catch (error) {
    outcome = { refused: `the Check could not be run: ${message(error)}` }
  }
  kept.finish(attempt, JSON.stringify(outcome))
  await ctx.fiber.dispose()
}

/** The repository kept here for `name`, holding `commit`, and from a bundle no other commit than that. */
async function received(name: string, commit: string, bundle: string, env: Record<string, string>): Promise<string> {
  const repository = repositoryPath(name)
  const ref = `refs/checks/${commit}`
  const sent = existsSync(bundle)
  await receive(repository, sent ? bundle : undefined, [`+${BUNDLE_REF}:${ref}`], env)
  if (sent) {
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

await serve(run, async (question) => {
  const request = requestOf(requestSchema, question)
  switch (request.request) {
    case 'hello': return hello(request)
    case 'start': return start(request)
    case 'status': return kept.status(request.attempt)
    case 'fetch': return kept.fetched(request.attempt)
    case 'stop': return stop(request.attempt)
  }
})
