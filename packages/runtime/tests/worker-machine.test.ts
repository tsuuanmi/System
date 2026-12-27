/**
 * Attempts on another machine: the real program (`bin/worker-machine.ts`) in another home of this machine, called as a child
 * process with JSON, with the stand-in for the CLI, real git repositories and real processes.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { claudeCodeWorkers } from '../src/claude-code.ts'
import { ANOTHER_MACHINE, answers, CHANGE_BYTES, PROTOCOL, TEXT_BYTES } from '../src/machine-protocol.ts'
import { bootTree, fakeClaude, git, holding, makeRepo, makeRequest, marked, scratch, shortRoot, told, until } from './support/index.ts'

const program = resolve(import.meta.dirname, '..', 'bin', 'worker-machine.ts')
const LINUX = { timeout: 300_000, skip: process.platform !== 'linux' && 'Attempts on another machine need Linux' }
/** Of this run of the tests alone: the end of an Attempt ends every process of the user that carries its ID. */
const RUN = randomInt(1e6, 1e7)
let attempts = 0
const nextAttempt = () => `w-${RUN}.implement.${++attempts}`

/** Another machine with a home and a temporary directory of its own, and an Account on it. */
function elsewhere(t: TestContext, over: Record<string, unknown> = {}) {
  const dir = scratch(t, 'system-workers-', '/var/tmp')
  const [home, temporary, out, bin] = ['home', 'tmp', 'out', 'bin'].map((name) => join(dir, name)) as [string, string, string, string]
  for (const path of [home, temporary, out, bin]) mkdirSync(path)
  /** A program for this machine, a shell script. */
  const script = (name: string, text: string, into = bin) => {
    writeFileSync(join(into, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 })
    return join(into, name)
  }
  // The stand-in for the CLI makes no sandbox, so a machine without `socat` runs these tests too.
  script('socat', 'exit 0')
  const token = `token-${randomBytes(16).toString('hex')}`
  const config = { command: fakeClaude, root: join(dir, 'root'), accounts: [{ ref: 'claude-code/1', tokenRef: 'TOKEN' }], ...over }
  const started: string[] = []
  t.after(() => {
    // A test that failed half way leaves nothing running either.
    for (const attempt of started) for (const pid of marked(attempt)) try { process.kill(pid, 'SIGKILL') } catch { /* The end of one ends others. */ }
  })
  const env = { PATH: [bin, process.env.PATH].join(delimiter), HOME: home, TMPDIR: temporary }
  /** The program as ssh starts it, with what it answers and everything it printed. */
  const call = (input: string, more: Record<string, string> = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [program], { input, env: { ...env, ...more }, encoding: 'utf8', timeout: 120_000, maxBuffer: 1e9 })
    assert.equal(status, 0, stderr)
    assert.ok(!(stdout + stderr).includes(token), 'the token is in the output')
    return JSON.parse(stdout) as any
  }
  const kept = join(home, '.system-workers')
  let known: string | undefined
  const id = () => ({ id: (known ??= ask({ request: 'hello', protocol: PROTOCOL, repository: 'repo', config }).id as string) })
  /** With the ID of this machine, unless the question has one. */
  const ask = (question: { request: keyof typeof answers } & Record<string, unknown>, more?: Record<string, string>): any => {
    const answer = call(JSON.stringify(question.request === 'hello' ? question : { ...id(), ...question }), more)
    if (answer.refused === undefined) answers[question.request].parse(answer)
    return answer
  }
  return {
    dir, home, temporary, out, token, config, env, script, call, ask,
    kept, id,
    hello: (more: Record<string, unknown> = {}, environment?: Record<string, string>) => ask({ request: 'hello', protocol: PROTOCOL, repository: 'repo', config, ...more }, environment),
    /** What `start` asks for `request`, with a bundle of `commits` from its repository. */
    question({ signal: _, attempt: __, base, ...worker }: WorkerRequest, commits: string[] = [], attempt = nextAttempt()) {
      started.push(attempt)
      const { repository, ...named } = base!
      const file = join(out, 'bundle')
      const refs = commits.map((commit, index) => (git(repository, 'update-ref', `refs/sent/${index}`, commit), `refs/sent/${index}`))
      if (refs.length) git(repository, 'bundle', 'create', '--quiet', file, ...refs)
      return { request: 'start' as const, ...id(), attempt, repository: 'repo', config, token, worker: { ...worker, base: named }, ...(refs.length ? { bundle: readFileSync(file, 'base64') } : {}) }
    },
    state: (attempt: string) => ask({ request: 'status', attempt }).state as string,
    async done(attempt: string) {
      await until(() => ['done', 'gone'].includes(ask({ request: 'status', attempt }).state), 'the end of the Attempt')
      return ask({ request: 'fetch', attempt }) as { result: any; bundle?: string }
    },
    /** The files of this machine that hold the token, or one of `pieces`, temporary and removed later or not. */
    leaks: (pieces = [token]) => spawnSync('grep', ['-rlaF', ...pieces.flatMap((piece) => ['-e', piece]), dir], { encoding: 'utf8' }).stdout,
  }
}
/** Fetches the change of an answer into the repository it came from, and gives its files. */
function take(repo: string, out: string, { result, bundle }: { result: any; bundle?: string }): Record<string, string> {
  assert.ok(bundle, `no bundle: ${result.reason}`)
  const file = join(out, 'change')
  writeFileSync(file, bundle, 'base64')
  git(repo, 'fetch', '--quiet', file, `${git(repo, 'bundle', 'list-heads', file).trim().split(' ')[1]}:refs/taken/${result.change.commit}`)
  assert.equal(git(repo, 'rev-parse', `${result.change.commit}^`).trim(), result.change.parent)
  return Object.fromEntries(git(repo, 'ls-tree', '-r', '--name-only', result.change.commit).trim().split('\n').map((path) => [path, git(repo, 'show', `${result.change.commit}:${path}`)]))
}

test('a step run through the program gives the result of the row itself, in its sandbox, and the change as a bundle on the base', LINUX, async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const other = elsewhere(t, { sandbox: true, root: shortRoot(t) })
  const repo = makeRepo(t)
  const attempt = nextAttempt()
  const seen = join(other.out, 'seen.json')
  const request = await makeRequest(repo, { attempt, criteria: ['one'], task: { goal: 'a goal', acceptance: [{ id: 'one', requirement: 'it is done' }] }, ...told({ mode: 'edit', out: seen, criteria: [{ id: 'one', status: 'met', evidence: 'new.txt' }] }) })

  const greeting = other.hello()
  assert.deepEqual([greeting.unable, greeting.has, greeting.claude, greeting.node], [undefined, [], '2.1.354 (Claude Code)', process.version])
  assert.match(greeting.git, /^git version /)
  assert.deepEqual(other.ask(other.question(request, [request.base.commit], attempt)), { state: 'started' })
  const there = await other.done(attempt)
  assert.equal(there.result.status, 'succeeded', there.result.reason)
  const { settings } = JSON.parse(readFileSync(seen, 'utf8'))
  assert.equal(settings.sandbox.enabled, true)
  for (const directory of [other.config.root, join(other.config.root, attempt)]) assert.ok(settings.claudeMdExcludes?.includes(join(directory, 'CLAUDE.md')), `the CLAUDE.md of ${directory} is read there`)
  for (const name of ['attempts', 'tmp', 'accounts']) assert.ok(settings.sandbox.filesystem.denyRead.includes(join(other.kept, name)), `a command can read ${name}`)

  const [worker] = claudeCodeWorkers({ ...other.config, accounts: [{ ref: 'claude-code/1', tokenRef: 'TOKEN', configDir: join(other.out, 'account') }] }, { subprocess, credentials: { resolve: async () => ({ value: other.token }) } })
  const { change, ...here } = await worker!.run(request)
  /** Without what differs from run to run: the clock, and so the ID of the commit. */
  const same = ({ change: { tree, parent }, ...result }: any) => ({ ...result, tree, parent, usage: { ...result.usage, durationMs: 0 }, prompt: result.prompt.replace(/stopped at \S+ \S+ UTC/, '') })
  const { repository: _, ...named } = change!
  assert.deepEqual(same(there.result), same({ ...here, change: named }))
  assert.deepEqual(take(repo, other.out, there), { 'README.md': 'edited by the worker\n', 'new.txt': 'a new file\n', 'src/a.txt': 'a\n' })
  const words = (commit: string) => git(repo, 'log', '-1', '--format=%an %B', commit)
  assert.equal(words(there.result.change.commit), words(change!.commit))
  assert.deepEqual(other.ask({ request: 'fetch', attempt }), there, 'a fetch may be repeated')

  // The commits there need not be sent again, also as the files of a stopped Attempt.
  assert.deepEqual(new Set(other.hello().has), new Set([request.base.commit, there.result.change.commit]))
  const { criteria: _c, ...plainRequest } = request
  // As a repair inside its Work asks, whose earlier session is not on that machine.
  const goesOn = other.question({ ...plainRequest, ...told({ mode: 'noop' }), kept: there.result.change.commit, continues: { attempt: 'w-0.implement.1', commit: request.base.commit, say: 'Close the findings.' } })
  const reads = other.question({ ...plainRequest, ...told({ mode: 'text', read: 'README.md' }), produces: 'text' })
  for (const question of [goesOn, reads]) assert.deepEqual(other.ask(question), { state: 'started' })
  assert.equal((await other.done(goesOn.attempt)).result.change.tree, there.result.change.tree)
  const { result, bundle } = await other.done(reads.attempt)
  assert.deepEqual([result.status, result.text, result.change, bundle], ['succeeded', 'original\n', undefined, undefined])
})

test('an Attempt outlives the caller of its start, and one whose runner was killed is gone until its stop keeps what it had written', LINUX, async (t) => {
  const other = elsewhere(t)
  const repo = makeRepo(t)
  const release = join(other.out, 'release')
  const request = await makeRequest(repo, told({ mode: 'write', until: release, files: { 'late.txt': 'late\n' } }))
  const question = other.question(request, [request.base.commit])
  // The caller stays in the group of the program, as a session of ssh does.
  const caller = spawn('sh', ['-c', '"$@"; exec sleep 300', 'sh', process.execPath, program], { env: other.env, detached: true, stdio: ['pipe', 'pipe', 'inherit'] })
  caller.stdin.end(JSON.stringify(question))
  const [answer] = await new Promise<Buffer[]>((heard) => caller.stdout.once('data', (chunk) => heard([chunk])))
  assert.deepEqual(JSON.parse(String(answer)), { state: 'started' })
  process.kill(-caller.pid!, 'SIGKILL')
  assert.equal(other.state(question.attempt), 'running')
  writeFileSync(release, '')
  assert.equal(take(repo, other.out, await other.done(question.attempt))['late.txt'], 'late\n')
  // One that has gone before the answer.
  const deaf = spawn(process.execPath, [program], { env: other.env, stdio: ['pipe', 'pipe', 'pipe'] })
  deaf.stdout.destroy()
  let said = ''
  deaf.stderr.on('data', (chunk) => { said += chunk })
  deaf.stdin.end(JSON.stringify({ request: 'status', ...other.id(), attempt: question.attempt }))
  assert.deepEqual([...(await once(deaf, 'close')), said], [0, null, ''])

  const pids = join(other.out, 'pids')
  const lost = other.question({ ...request, ...told({ mode: 'hang', pids }) })
  other.ask(lost)
  await until(() => existsSync(pids), 'the start of the CLI')
  process.kill(Number(readFileSync(join(other.kept, 'attempts', lost.attempt, 'runner'), 'utf8')), 'SIGKILL')
  await until(() => other.state(lost.attempt) !== 'running', 'the end of the runner')
  assert.equal(other.state(lost.attempt), 'gone')
  assert.match(other.ask({ request: 'fetch', attempt: lost.attempt }).refused, /has no result: it is gone/)
  assert.deepEqual(other.ask(lost), { state: 'started' }, 'a start sent again')
  assert.equal(other.state(lost.attempt), 'gone', 'and it runs nothing')
  assert.equal(other.leaks(), '', 'the token is in a file after its runner died')
  assert.deepEqual(other.ask({ request: 'stop', attempt: lost.attempt }), { state: 'stopped' })
  assert.deepEqual(marked(lost.attempt), [])
  const left = other.ask({ request: 'fetch', attempt: lost.attempt })
  assert.equal(left.result.status, 'cancelled')
  assert.equal(take(repo, other.out, left)['half.txt'], 'interrupted edit\n')
})

test('two starts at once, a start after one whose answer was lost or that was refused and a start after a stop run the CLI once at most, and a status proves no end while a start is under way', LINUX, async (t) => {
  const other = elsewhere(t)
  const repo = makeRepo(t)
  const ran = join(other.out, 'ran')
  const plan = { mode: 'noop', says: ['sh', '-c', `echo ran >> ${ran}`] }
  const runs = () => (existsSync(ran) ? readFileSync(ran, 'utf8').trim().split('\n').length : 0)
  const request = await makeRequest(repo, told(plan))
  const send = (question: object, more: Record<string, string> = {}) => {
    const child = spawn(process.execPath, [program], { env: { ...other.env, ...more }, stdio: ['pipe', 'pipe', 'inherit'] })
    child.stdin.end(JSON.stringify(question))
    return { child, answer: (async () => { let text = ''; for await (const chunk of child.stdout) text += chunk; return text })() }
  }
  // A runner that needs longer to begin than its start waits. It takes 20 s, so the rest goes on beside it.
  const slowly = join(other.out, 'slowly.mjs')
  writeFileSync(slowly, "if (process.argv[2] === 'run') await new Promise((done) => setTimeout(done, 60_000))\n")
  const late = other.question(await makeRequest(repo, told({ mode: 'noop' })), [request.base.commit])
  const refusal = send(late, { NODE_OPTIONS: `--import=${slowly}` }).answer.then((text) => ({ text, left: marked(late.attempt) }))

  const pair = other.question(request, [request.base.commit])
  for (const text of await Promise.all([send(pair), send(pair)].map(({ answer }) => answer))) assert.deepEqual(JSON.parse(text), { state: 'started' })
  await other.done(pair.attempt)
  assert.deepEqual(other.ask(pair), { state: 'started' })
  await until(() => marked(pair.attempt).length === 0, 'the end of every runner')
  assert.equal(runs(), 1)
  assert.match(other.ask({ ...pair, worker: { ...pair.worker, step: 'review' } }).refused, /was started for another request/)

  // The first is killed as soon as it has kept the request, with or without a runner behind it.
  const cut = other.question(request)
  const first = send(cut)
  await until(() => existsSync(join(other.kept, 'attempts', cut.attempt)), 'the first start')
  first.child.kill('SIGKILL')
  assert.equal(await first.answer, '')
  assert.deepEqual(other.ask(cut), { state: 'started' })
  assert.equal((await other.done(cut.attempt)).result.status, 'succeeded')
  await until(() => marked(cut.attempt).length === 0, 'the end of every runner')
  assert.equal(runs(), 2)

  const [asked, release] = ['asked', 'release'].map((name) => join(other.out, name)) as [string, string]
  const slow = { ...other.question(request), config: { ...other.config, command: other.script('slow', `[ "$1" = --version ] && { : > ${asked}; until [ -e ${release} ]; do sleep 0.05; done; }\nexec ${fakeClaude} "$@"`) } }
  const third = send(slow)
  await until(() => existsSync(asked), 'the look at the CLI')
  assert.match(other.ask({ request: 'status', attempt: slow.attempt }).refused ?? 'answered', /^another call for Attempt \S+ is still under way$/)
  writeFileSync(release, '')
  assert.deepEqual(JSON.parse(await third.answer), { state: 'started' })
  assert.equal((await other.done(slow.attempt)).result.status, 'succeeded')
  assert.equal(runs(), 3)

  const [overtaken, removed] = [other.question(request), other.question(request)]
  for (const [{ attempt, ...rest }, by, state] of [[pair, 'stop', 'stopped'], [overtaken, 'stop', 'stopped'], [removed, 'remove', 'removed']] as const) {
    assert.deepEqual(other.ask({ request: by, attempt }), { state })
    assert.match(other.ask({ attempt, ...rest }).refused, /was stopped/)
  }
  assert.equal(other.state(overtaken.attempt), 'unknown')
  assert.equal(other.ask({ request: 'fetch', attempt: pair.attempt }).result.status, 'succeeded', 'a stop after the end changes no result')
  // The runner of a start that was cut off comes after the stop.
  rmSync(join(other.kept, 'attempts', pair.attempt, 'runner'))
  spawnSync(process.execPath, [program, 'run', pair.attempt], { env: { ...other.env, SYSTEM_ATTEMPT: pair.attempt }, input: JSON.stringify(other.token), timeout: 120_000 })
  assert.equal(runs(), 3)

  assert.deepEqual(await refusal, { text: '{"refused":"no runner began"}\n', left: [] })
  assert.match(other.ask({ request: 'status', attempt: late.attempt }).refused, /no runner of Attempt \S+ has begun/)
  assert.deepEqual(other.ask(late), { state: 'started' })
  assert.equal((await other.done(late.attempt)).result.status, 'succeeded')

  // The two calls of one Host need not have the same TMPDIR.
  const { root: _, ...rootless } = other.config
  const moved = { ...other.question(await makeRequest(repo, told({ mode: 'noop' }))), config: rootless }
  for (const TMPDIR of [other.temporary, other.out]) assert.deepEqual(other.ask(moved, { TMPDIR }), { state: 'started' })
  await other.done(moved.attempt)
})

test('a stop in the middle leaves no process and keeps the files written so far, also when that takes longer than a Host that exits could wait, a removal leaves the session of the CLI alone, and both end an Attempt whose stop cannot be marked', LINUX, async (t) => {
  const other = elsewhere(t)
  const repo = makeRepo(t)
  const pids = join(other.out, 'pids')
  const hashed = join(other.out, 'hashed')
  const request = await makeRequest(repo, told({ mode: 'hang', pids, session: 'a session\n', says: ['sh', '-c', `printf %s "$CLAUDE_CODE_OAUTH_TOKEN" | sha256sum > ${hashed}; printenv CLAUDE_CODE_OAUTH_TOKEN`] }))
  const question = other.question(request, [request.base.commit])
  const { attempt } = question
  other.ask(question)
  await until(() => existsSync(pids), 'the start of the CLI')
  assert.equal(other.state(attempt), 'running')
  assert.equal(readFileSync(hashed, 'utf8').split(' ')[0], createHash('sha256').update(other.token).digest('hex'), 'the CLI is signed in')
  assert.deepEqual([other.leaks(), holding('cmdline', other.token)], ['', []], 'the token is in a file or a command line while the Attempt runs')

  // What cannot be read proves nothing.
  chmodSync(join(other.kept, 'attempts'), 0)
  const unread = other.ask({ request: 'status', attempt })
  chmodSync(join(other.kept, 'attempts'), 0o700)
  assert.match(unread.refused, /EACCES/)

  // Git asks this filter for the content of the file that the CLI wrote.
  const repository = join(other.kept, 'repositories', 'repo.git')
  git(repository, 'config', 'filter.slow.clean', 'sleep 3; cat')
  mkdirSync(join(repository, 'info'), { recursive: true })
  writeFileSync(join(repository, 'info', 'attributes'), 'half.txt filter=slow\n')
  assert.deepEqual(other.ask({ request: 'stop', attempt }), { state: 'stopped' })
  assert.deepEqual([marked(attempt), holding('cmdline', pids)], [[], []])
  assert.equal(other.state(attempt), 'done')
  const stopped = other.ask({ request: 'fetch', attempt })
  assert.equal(stopped.result.status, 'cancelled')
  assert.equal(take(repo, other.out, stopped)['half.txt'], 'interrupted edit\n')
  assert.match(stopped.result.log, /"said":"\[token\]/)
  assert.equal(other.leaks(), '', 'the token is in a file after the stop')

  // The machine can make no new file: none for the mark, and in the second case none for the result either.
  const marks = join(other.kept, 'stopped')
  for (const [by, state, full, refusal] of [
    ['stop', 'stopped', false, /^Attempt \S+ was ended, but its stop could not be marked: EACCES/],
    ['stop', 'stopped', true, /^EACCES.*result.*; the stop of Attempt \S+ could not be marked: EACCES/],
    ['remove', 'removed', false, /^Attempt \S+ was ended and removed, but its stop could not be marked: EACCES/],
  ] as const) {
    const begun = join(other.out, `pids-${by}-${full}`)
    const hanging = other.question({ ...request, ...told({ mode: 'hang', pids: begun }) })
    other.ask(hanging)
    await until(() => existsSync(begun), 'the start of the CLI')
    const closed = [marks, ...(full ? [join(other.kept, 'attempts', hanging.attempt)] : [])]
    for (const path of closed) chmodSync(path, 0o500)
    const { refused } = other.ask({ request: by, attempt: hanging.attempt })
    for (const path of closed) chmodSync(path, 0o700)
    assert.deepEqual([marked(hanging.attempt), holding('cmdline', begun)], [[], []], `a ${by} without its mark leaves a process`)
    assert.match(refused, refusal)
    assert.deepEqual(other.ask({ request: by, attempt: hanging.attempt }), { state })
    assert.match(other.ask(hanging).refused, /was stopped/)
    if (by === 'stop') assert.equal(take(repo, other.out, other.ask({ request: 'fetch', attempt: hanging.attempt }))['half.txt'], 'interrupted edit\n')
    assert.deepEqual(other.ask({ request: 'remove', attempt: hanging.attempt }), { state: 'removed' })
  }

  const old = other.question({ ...request, ...told({ mode: 'edit' }) })
  other.ask(old)
  await other.done(old.attempt)
  assert.deepEqual(other.ask({ request: 'remove', attempt }), { state: 'removed' })
  assert.equal(other.state(attempt), 'unknown')
  assert.match(other.ask(question).refused, /was stopped/)
  // Nobody asked to remove the other, whose limit has passed a week ago.
  const days = (count: number) => utimesSync(join(other.kept, 'attempts', old.attempt, 'request.json'), new Date(), new Date(Date.now() - count * 86_400_000))
  days(6)
  other.hello()
  assert.equal(other.state(old.attempt), 'done')
  days(8)
  assert.deepEqual(other.hello().has, [request.base.commit])
  assert.deepEqual([readdirSync(join(other.kept, 'attempts')), readdirSync(join(other.kept, 'tmp')), readdirSync(other.config.root), git(repository, 'worktree', 'list').trim().split('\n').length], [[], [], [], 1])
  assert.equal(git(repository, 'for-each-ref', '--format=%(refname)').trim(), `refs/workers/${request.base.commit}`)
  const projects = join(other.kept, 'accounts', 'claude-code', '1', 'projects', '-tmp-of-this-attempt')
  assert.deepEqual(readdirSync(projects).map((file) => readFileSync(join(projects, file), 'utf8')), ['a session\n'])
  assert.equal(spawnSync('stat', ['-c', '%a', other.kept], { encoding: 'utf8' }).stdout.trim(), '700')
})

test('what an answer cannot hold is cut and says so, or fails the Attempt with the reason', LINUX, async (t) => {
  const other = elsewhere(t)
  const repo = makeRepo(t)
  const request = await makeRequest(repo)
  const huge = join(other.out, 'huge')
  writeFileSync(huge, `${'x'.repeat(TEXT_BYTES)}the end`)
  const long = other.question({ ...request, ...told({ mode: 'edit', says: ['sh', '-c', `printenv CLAUDE_CODE_OAUTH_TOKEN; cat ${huge}`] }) }, [request.base.commit])
  const large = other.question({ ...request, ...told({ mode: 'edit', says: ['sh', '-c', `head -c ${CHANGE_BYTES + 1} /dev/urandom > large`] }) })
  const wordy = other.question({ ...request, ...told({ mode: 'text', read: huge }), produces: 'text' })
  // Each reports, goes on, and is ended by the time limit.
  const late = ['done', 'x'.repeat(TEXT_BYTES)].map((reason, index) => {
    const said = join(other.out, `late-${index}`)
    writeFileSync(said, `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: { status: 'done', reason, criteria: [{ id: 'one', status: 'met', evidence: 'seen' }] } })}\n`)
    const command = other.script(`late-${index}`, `[ "$1" = --version ] && exec echo stand-in\ncat > /dev/null; echo half > half.txt; cat ${said}; exec sleep 600`)
    return { ...other.question(request), config: { ...other.config, command, timeoutMinutes: 0.1 } }
  })
  for (const question of [long, large, wordy, ...late]) assert.deepEqual(other.ask(question), { state: 'started' })
  const cut = await other.done(long.attempt)
  assert.equal(cut.result.status, 'succeeded')
  assert.match(cut.result.log.slice(0, 200), /^\[\.\.\. the first \d+ of \d+ bytes were cut on the machine of the Attempt \.\.\.\]\n/)
  assert.ok(Buffer.byteLength(cut.result.log) < TEXT_BYTES + 200)
  assert.match(cut.result.log, /the end[^]*"type":"result"/)
  const tooLarge = await other.done(large.attempt)
  assert.deepEqual([tooLarge.result.status, tooLarge.result.change, tooLarge.bundle], ['failed', undefined, undefined])
  assert.match(tooLarge.result.reason, /^the change [0-9a-f]{40} cannot be sent: it needs \d+ bytes, and the answer of another machine takes at most \d+$/)
  const tooLong = await other.done(wordy.attempt)
  assert.deepEqual([tooLong.result.status, tooLong.result.text], ['failed', undefined])
  assert.match(tooLong.result.reason, /^the result has \d+ bytes besides its log/)
  for (const [index, reason] of [/^attempt timed out after 6 s$/, /^the result has \d+ bytes besides its log/].entries()) {
    const ended = await other.done(late[index]!.attempt)
    assert.deepEqual([ended.result.status, ended.result.timedOut], ['failed', true], 'the controller goes on from the change of a time limit')
    assert.match(ended.result.reason, reason)
    assert.equal(take(repo, other.out, ended)['half.txt'], 'half\n')
  }
  await until(() => [long, large, wordy, ...late].every(({ attempt }) => marked(attempt).length === 0), 'the end of every runner')
  assert.equal(other.leaks(), '', 'the token is in a file after a run')
})

test('a token across a cut leaves no part of itself in the result or a file, and an output that was not cut keeps its end', LINUX, async (t) => {
  const other = elsewhere(t)
  const repo = makeRepo(t)
  const request = await makeRequest(repo, told({ mode: 'noop' }))
  const T = '$CLAUDE_CODE_OAUTH_TOKEN'
  const run = (name: string, text: string, more: object = {}) => {
    const command = other.script(name, `[ "$1" = --version ] && exec echo stand-in\n${text}`)
    const question = { ...other.question(request, [request.base.commit]), config: { ...other.config, command, ...more } }
    assert.deepEqual(other.ask(question), { state: 'started' })
    return question.attempt
  }
  const reasons = [
    // The reason has the last 300 characters of stderr, and the log ends where the CLI was killed.
    [run('tail', `cat > /dev/null; printf 'log %.20s' "${T}"; printf '%s%0280d' "${T}" 0 >&2; kill -9 $$`), /exited with status 137: \[token\]0{280}$/],
    // The shell of the namespace has a word for each signal, which would hide the start before it.
    [run('killed', `cat > /dev/null; printf 'err %.20s' "${T}" >&2; kill -ALRM $$`), /exited with status 142: err$/],
    // Or where the time limit ended it.
    [run('limit', `cat > /dev/null; printf 'log %.20s' "${T}"; exec sleep 600`, { timeoutMinutes: 0.1 }), /^attempt timed out after 6 s$/],
    // It ended by itself, and its last characters are the first of the token.
    [run('whole', `cat > /dev/null; printf 'no such tok' >&2; exit 3`), /exited with status 3: no such tok$/],
    // Of stderr 64 KiB are kept.
    [run('kept', `cat > /dev/null; printf '%s%65526s' "${T}" '' >&2; exit 3`), /exited with status 3$/],
    // A reason has 500 characters.
    [run('long', `cat > /dev/null; printf '{"type":"result","is_error":true,"result":"%0480d%s, it said"}\\n' 0 "${T}"; exit 1`), /0{480}\[token\], it said$/],
    // A name in a reason has 200.
    [run('name', `git init --quiet "$(printf '%0190d%s' 0 "${T}")"; exec ${fakeClaude} "$@"`), /left out: 0{190}…$/],
  ] as const
  const pieces = Array.from({ length: other.token.length - 7 }, (_, at) => other.token.slice(at, at + 8))
  for (const [attempt, reason] of reasons) {
    const { result } = await other.done(attempt)
    assert.deepEqual(pieces.filter((piece) => JSON.stringify(result).includes(piece)), [], result.reason)
    assert.match(result.reason, reason)
  }
  await until(() => reasons.every(([attempt]) => marked(attempt).length === 0), 'the end of every runner')
  assert.equal(other.leaks(pieces), '')
})

test('a change whose ref could not be written is given with its result, by a later fetch when its bundle could not be made, and a removal that a lock refused is made whole by the next', LINUX, async (t) => {
  const other = elsewhere(t)
  const repo = makeRepo(t)
  const attempt = nextAttempt()
  const refs = join(other.kept, 'repositories', 'repo.git', 'refs', 'system', 'attempts')
  // What a git that was killed leaves: no other git writes the ref while it is there.
  const lock = join(refs, `${attempt}.lock`)
  const request = await makeRequest(repo, told({ mode: 'edit', says: ['sh', '-c', `mkdir -p ${refs}; : > ${lock}`] }))
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  const bin = join(other.out, 'bin')
  mkdirSync(bin)
  const written = join(other.out, 'written')
  // Killed as it writes, it leaves its lock.
  other.script('git', `after=\nfor arg; do case "$after$arg" in create*/*) echo "$arg" > ${written}; : > "\${arg}.lock"; kill -9 $$;; esac; [ "$arg" = create ] && after=create; done\nexec ${real} "$@"`, bin)
  const broken = { PATH: [bin, other.env.PATH].join(delimiter) }
  assert.deepEqual(other.ask(other.question(request, [request.base.commit], attempt), broken), { state: 'started' })
  await until(() => other.state(attempt) === 'done', 'the end of the Attempt')
  assert.match(other.ask({ request: 'fetch', attempt }, broken).refused ?? 'answered', /^the change [0-9a-f]{40} cannot be sent now: git bundle /)
  assert.ok(readFileSync(written, 'utf8').startsWith(join(other.kept, 'attempts', attempt)), 'what a fetch that is killed leaves goes with the Attempt')
  assert.ok(existsSync(lock), 'the ref can still not be written')
  const answer = other.ask({ request: 'fetch', attempt })
  assert.equal(answer.refused, undefined)
  assert.equal(answer.result.status, 'failed')
  assert.match(answer.result.reason, /^the change was captured, but keeping it under its refs failed: /)
  assert.ok(answer.result.report && answer.result.usage && answer.result.log, 'the rest of the result')
  assert.equal(take(repo, other.out, answer)['new.txt'], 'a new file\n')

  const repository = join(other.kept, 'repositories', 'repo.git')
  /** Refused while `file` is there, and by the next call nothing of the change is left. */
  const removedAfter = (file: string, id: string) => {
    assert.match(other.ask({ request: 'remove', attempt: id }).refused, /cannot lock ref/)
    assert.notEqual(other.state(id), 'unknown', 'the Attempt is kept for the next removal')
    rmSync(file)
    assert.deepEqual(other.ask({ request: 'remove', attempt: id }), { state: 'removed' })
    assert.equal(git(repository, 'for-each-ref', '--format=%(refname)').trim(), `refs/workers/${request.base.commit}`)
  }
  // However much git says, the answer has room for the mark that could not be written.
  other.script('git', `case "$*" in *update-ref*-d*) printf %03000d 0 >&2; exit 1;; esac\nexec ${real} "$@"`, bin)
  const marks = join(other.kept, 'stopped')
  mkdirSync(marks, { mode: 0o500 })
  const { refused } = other.ask({ request: 'remove', attempt }, broken)
  chmodSync(marks, 0o700)
  assert.match(refused, /^git update-ref .* failed: 0+; the stop of Attempt \S+ could not be marked: EACCES/)
  removedAfter(lock, attempt)
  // Without a result only the ref of the Attempt names the change.
  const next = other.question({ ...request, ...told({ mode: 'edit' }) })
  other.ask(next)
  const { result: { change } } = await other.done(next.attempt)
  rmSync(join(other.kept, 'attempts', next.attempt, 'result.json'))
  const artifactLock = join(repository, 'refs', 'system', 'artifacts', `${change.commit}.lock`)
  writeFileSync(artifactLock, '')
  removedAfter(artifactLock, next.attempt)
})

test('a request that cannot be carried out is refused with its reason before anything starts', LINUX, async (t) => {
  const other = elsewhere(t)
  assert.match(other.hello({ protocol: PROTOCOL + 1, later: true }).refused, new RegExp(`speaks protocol ${PROTOCOL}, not ${PROTOCOL + 1}`))
  // The error of the parser would quote it.
  assert.equal(other.call(`{"token": ${other.token}`).refused, 'the request is no JSON')
  assert.deepEqual(other.call(JSON.stringify({ request: 'status', id: 'another', attempt: 'none' })), { refused: ANOTHER_MACHINE })
  assert.match(other.hello({ later: true }).refused, /not valid/)
  assert.ok(!existsSync(other.kept), 'a refused request leaves nothing in a home that had no other call')
  const repo = makeRepo(t)
  const request = await makeRequest(repo)
  const question = other.question(request, [request.base.commit])
  for (const attempt of ['../precious', '..', '-flag', 'a~b', '']) {
    for (const asked of [{ ...question, attempt }, ...(['status', 'stop', 'fetch', 'remove'] as const).map((name) => ({ request: name, attempt }))]) {
      assert.match(other.ask(asked).refused, /attempt: not a plain name/, `${asked.request} ${attempt}`)
    }
  }
  // No ref can have these names, so the change would be lost.
  for (const attempt of ['a..b', 'a.lock', 'a.']) assert.match(other.ask({ ...question, attempt }).refused, /attempt: not a plain name/, attempt)
  // Before anything else of the request is looked at: it can be meant for a machine with another program.
  for (const asked of [{ ...question, later: true }, ...(['status', 'stop', 'fetch', 'remove'] as const).map((name) => ({ request: name, attempt: question.attempt }))]) {
    for (const id of ['another', undefined]) assert.deepEqual(other.ask({ ...asked, id }), { refused: ANOTHER_MACHINE }, asked.request)
  }
  chmodSync(join(other.kept, 'id'), 0)
  assert.deepEqual(other.ask({ request: 'fetch', attempt: question.attempt }), { refused: ANOTHER_MACHINE }, 'an id that cannot be read')
  chmodSync(join(other.kept, 'id'), 0o600)
  assert.deepEqual(readdirSync(other.kept).sort(), ['accounts', 'id'], 'a refused request changes nothing after the hello')

  writeFileSync(join(repo, 'README.md'), 'second\n')
  git(repo, 'commit', '--quiet', '-am', 'second')
  const second = await makeRequest(repo)
  assert.match(other.ask(other.question(second, [request.base.commit], question.attempt)).refused, new RegExp(`the commit ${second.base.commit} was not sent`))
  assert.match(other.ask(other.question({ ...request, kept: second.base.commit }, [request.base.commit], question.attempt)).refused, new RegExp(`the commit ${second.base.commit} was not sent`))

  // The directory of an earlier Attempt with this ID, of which nothing is kept here, stays also when the Host then ends and removes the new one.
  const again = other.question(request, [request.base.commit])
  const earlier = join(other.config.root, again.attempt)
  const repository = join(other.kept, 'repositories', 'repo.git')
  git(repository, 'worktree', 'add', '--quiet', '--detach', '--lock', join(earlier, 'work'), request.base.commit)
  writeFileSync(join(earlier, 'work', 'half.txt'), 'unsaved\n')
  const answer = other.ask(again)
  await until(() => other.state(again.attempt) !== 'running', 'the end of a runner, if one began')
  for (const [by, state] of [['stop', 'stopped'], ['remove', 'removed']] as const) assert.deepEqual(other.ask({ request: by, attempt: again.attempt }), { state })
  assert.deepEqual([existsSync(join(earlier, 'work', 'half.txt')), git(repository, 'worktree', 'list').includes(earlier)], [true, true], `the start said ${JSON.stringify(answer)}`)
  assert.equal(answer.refused, `${earlier} is there already: an earlier Attempt with this ID left it`)

  /** Refused by `hello` as unable, and by `start`. */
  const cannot = (config: object, reason: RegExp, env?: Record<string, string>) => {
    assert.match(other.hello({ config }, env).unable, reason)
    assert.match(other.ask({ ...question, config }, env).refused, reason)
  }
  cannot({ ...other.config, command: join(other.out, 'no-claude') }, /the Claude Code CLI does not run: .*ENOENT/)
  cannot({ ...other.config, sandbx: true }, /the config of the claude-code row is not valid: .*sandbx/s)
  // A machine whose kernel lets bubblewrap make a namespace, and not one with a network of its own.
  const bin = join(other.out, 'bin')
  mkdirSync(bin)
  const real = (name: string) => spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim()
  other.script('bwrap', `case "$*" in *--unshare-net*) echo 'no network namespace' >&2; exit 1;; esac\nexec ${real('bwrap')} "$@"`, bin)
  symlinkSync(process.execPath, join(bin, 'node'))
  const without = { PATH: [bin, other.env.PATH].join(delimiter) }
  cannot({ ...other.config, sandbox: true }, /the sandbox that the config asks for cannot be made: .*no network namespace/, without)
  assert.equal(other.hello({}, without).unable, undefined, 'the config asks for no sandbox')
  // A machine with what every Attempt needs and no socat.
  const few = join(other.out, 'few')
  mkdirSync(few)
  for (const name of ['git', 'bwrap', 'flock', 'sh', 'cat']) other.script(name, `exec ${real(name)} "$@"`, few)
  cannot({ ...other.config, sandbox: true }, /the sandbox that the config asks for cannot be made: socat: .*ENOENT/, { PATH: few })

  assert.equal(other.state(question.attempt), 'unknown')
  assert.deepEqual(existsSync(join(other.kept, 'attempts')) ? readdirSync(join(other.kept, 'attempts')) : [], [])
  assert.deepEqual(marked(question.attempt), [])
})
