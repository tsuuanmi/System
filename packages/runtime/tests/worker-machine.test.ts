/**
 * Attempts on another machine: the real program (`bin/worker-machine.ts`) in another home of this machine, called as a child
 * process with JSON, with the stand-in for the CLI, real git repositories and real processes. A call takes most of a second,
 * so calls that do not depend on each other are made at once.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { requestOf } from '@system/work/elsewhere'
import { claudeCodeWorkers } from '../src/claude-code.ts'
import { ANOTHER_MACHINE, answers, CHANGE_BYTES, PROTOCOL, requestSchema, TEXT_BYTES } from '../src/machine-protocol.ts'
import { bootTree, fakeClaude, git, holding, makeRepo, makeRequest, marked, scratch, shortRoot, told, until } from './support/index.ts'

const program = resolve(import.meta.dirname, '..', 'bin', 'worker-machine.ts')
const LINUX = { timeout: 300_000, skip: process.platform !== 'linux' && 'Attempts on another machine need Linux' }
/** Of this run of the tests alone: the end of an Attempt ends every process of the user that carries its ID. */
const RUN = randomInt(1e6, 1e7)
let attempts = 0
let bases = 0
const nextAttempt = () => `w-${RUN}.implement.${++attempts}`
/** The requests that name an Attempt and nothing else. */
const NAMING = ['status', 'stop', 'fetch', 'remove'] as const
const real = (name: string) => spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim()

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
    for (const attempt of started)
      for (const pid of marked(attempt))
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          /* The end of one ends others. */
        }
  })
  const env = { PATH: [bin, process.env.PATH].join(delimiter), HOME: home, TMPDIR: temporary }
  /** The program as ssh starts it, given `input`, with what it has printed once it ended. */
  const begin = (input: string, more: Record<string, string> = {}) => {
    const child = spawn(process.execPath, [program], { env: { ...env, ...more }, timeout: 120_000 })
    const printed = { stdout: '', stderr: '' }
    for (const name of ['stdout', 'stderr'] as const)
      child[name].setEncoding('utf8').on('data', (chunk) => {
        printed[name] += chunk
      })
    child.stdin.on('error', () => {}).end(input)
    return { child, ended: once(child, 'close').then(([status, signal]) => ({ status, signal, ...printed })) }
  }
  const call = async (input: string, more?: Record<string, string>) => {
    const { status, signal, stdout, stderr } = await begin(input, more).ended
    assert.equal(status, 0, `${signal} ${stderr}`)
    assert.ok(!(stdout + stderr).includes(token), 'the token is in the output')
    return JSON.parse(stdout) as any
  }
  const kept = join(home, '.system-workers')
  const repository = join(kept, 'repositories', 'repo.git')
  const runner = (attempt: string) => Number(readFileSync(join(kept, 'attempts', attempt, 'runner'), 'utf8'))
  let known: Promise<string> | undefined
  const id = async () => ({ id: await (known ??= hello().then((answer) => answer.id as string)) })
  /** With the ID of this machine, unless the question has one. */
  const ask = async (question: { request: keyof typeof answers } & Record<string, unknown>, more?: Record<string, string>): Promise<any> => {
    const answer = await call(JSON.stringify(question.request === 'hello' ? question : { ...(await id()), ...question }), more)
    if (answer.refused === undefined) answers[question.request].parse(answer)
    return answer
  }
  const hello = (more: Record<string, unknown> = {}, environment?: Record<string, string>) =>
    ask({ request: 'hello', protocol: PROTOCOL, repository: 'repo', config, ...more }, environment)
  return {
    temporary,
    out,
    token,
    config,
    env,
    script,
    begin,
    call,
    ask,
    hello,
    kept,
    id,
    repository,
    runner,
    /** What `start` asks for `request`, with a bundle of `commits` from its repository. */
    question({ signal: _, attempt: __, base, ...worker }: WorkerRequest, commits: string[] = [], attempt = nextAttempt()) {
      started.push(attempt)
      const { repository, ...named } = base!
      const file = join(out, 'bundle')
      const refs = commits.map((commit, index) => (git(repository, 'update-ref', `refs/sent/${index}`, commit), `refs/sent/${index}`))
      if (refs.length) git(repository, 'bundle', 'create', '--quiet', file, ...refs)
      return {
        request: 'start' as const,
        attempt,
        repository: 'repo',
        config,
        token,
        worker: { ...worker, base: named },
        ...(refs.length ? { bundle: readFileSync(file, 'base64') } : {}),
      }
    },
    state: async (attempt: string) => (await ask({ request: 'status', attempt })).state as string,
    /** The result of an Attempt that was started, once it is there or its runner is not. */
    async done(attempt: string, more?: Record<string, string>) {
      await until(() => existsSync(join(kept, 'attempts', attempt, 'result.json')) || !existsSync(`/proc/${runner(attempt)}`), 'the end of the Attempt')
      return (await ask({ request: 'fetch', attempt }, more)) as { result: any; bundle?: string; refused?: string }
    },
    /** The files of this machine that hold the token, or one of `pieces`, temporary and removed later or not. */
    leaks: (pieces = [token]) => spawnSync('grep', ['-rlaF', ...pieces.flatMap((piece) => ['-e', piece]), dir], { encoding: 'utf8' }).stdout,
  }
}
/**
 * `request` from a commit of its own, with the same files. Each start writes the ref of the commit it starts from, and git
 * refuses a ref that another call holds, so Attempts that are started at once here share no commit.
 */
function apart<R extends WorkerRequest>(request: R): R {
  const { repository, commit, tree } = request.base!
  return { ...request, base: { repository, tree, commit: git(repository, 'commit-tree', tree, '-p', commit, '-m', `base ${++bases}`).trim() } }
}
/** Fetches the change of an answer into the repository it came from, and gives its files. */
function take(repo: string, out: string, { result, bundle }: { result: any; bundle?: string }): Record<string, string> {
  assert.ok(bundle, `no bundle: ${result.reason}`)
  const file = join(out, 'change')
  writeFileSync(file, bundle, 'base64')
  git(repo, 'fetch', '--quiet', file, `${git(repo, 'bundle', 'list-heads', file).trim().split(' ')[1]}:refs/taken/${result.change.commit}`)
  assert.equal(git(repo, 'rev-parse', `${result.change.commit}^`).trim(), result.change.parent)
  return Object.fromEntries(
    git(repo, 'ls-tree', '-r', '--name-only', result.change.commit)
      .trim()
      .split('\n')
      .map((path) => [path, git(repo, 'show', `${result.change.commit}:${path}`)]),
  )
}

test('a step run through the program gives the result of the row itself, in its sandbox, and the change as a bundle on the base', LINUX, async (t) => {
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const other = elsewhere(t, { sandbox: true, root: shortRoot(t) })
  const repo = makeRepo(t)
  const attempt = nextAttempt()
  const seen = join(other.out, 'seen.json')
  const request = await makeRequest(repo, {
    attempt,
    criteria: ['one'],
    task: { goal: 'a goal', acceptance: [{ id: 'one', requirement: 'it is done' }] },
    ...told({ mode: 'edit', out: seen, criteria: [{ id: 'one', status: 'met', evidence: 'new.txt' }] }),
  })

  const greeting = await other.hello()
  assert.deepEqual([greeting.unable, greeting.has, greeting.claude, greeting.node], [undefined, [], '2.1.354 (Claude Code)', process.version])
  assert.match(greeting.git, /^git version /)
  assert.deepEqual(await other.ask(other.question(request, [request.base.commit], attempt)), { state: 'started' })
  const there = await other.done(attempt)
  assert.equal(there.result.status, 'succeeded', there.result.reason)
  const { settings } = JSON.parse(readFileSync(seen, 'utf8'))
  assert.equal(settings.sandbox.enabled, true)
  for (const directory of [other.config.root, join(other.config.root, attempt)])
    assert.ok(settings.claudeMdExcludes?.includes(join(directory, 'CLAUDE.md')), `the CLAUDE.md of ${directory} is read there`)
  for (const name of ['attempts', 'tmp', 'accounts'])
    assert.ok(settings.sandbox.filesystem.denyRead.includes(join(other.kept, name)), `a command can read ${name}`)

  const [worker] = claudeCodeWorkers(
    { ...other.config, accounts: [{ ref: 'claude-code/1', tokenRef: 'TOKEN', configDir: join(other.out, 'account') }] },
    { subprocess, credentials: { resolve: async () => ({ value: other.token }) } },
  )
  const { change, ...here } = await worker!.run(request)
  /** Without what differs from run to run: the clock, and so the ID of the commit. */
  const same = ({ change: { tree, parent }, ...result }: any) => ({
    ...result,
    tree,
    parent,
    usage: { ...result.usage, durationMs: 0 },
    prompt: result.prompt.replace(/stopped at \S+ \S+ UTC/, ''),
  })
  const { repository: _, ...named } = change!
  assert.deepEqual(same(there.result), same({ ...here, change: named }))
  assert.deepEqual(take(repo, other.out, there), { 'README.md': 'edited by the worker\n', 'new.txt': 'a new file\n', 'src/a.txt': 'a\n' })
  const words = (commit: string) => git(repo, 'log', '-1', '--format=%an %B', commit)
  assert.equal(words(there.result.change.commit), words(change!.commit))

  const [repeated, { has }] = await Promise.all([other.ask({ request: 'fetch', attempt }), other.hello()])
  assert.deepEqual(repeated, there, 'a fetch may be repeated')
  // The commits there need not be sent again, also as the files of a stopped Attempt.
  assert.deepEqual(new Set(has), new Set([request.base.commit, there.result.change.commit]))
  const { criteria: _c, ...plainRequest } = request
  // As a repair inside its Work asks, whose earlier session is not on that machine.
  const goesOn = other.question({
    ...plainRequest,
    ...told({ mode: 'noop' }),
    kept: there.result.change.commit,
    continues: { attempt: 'w-0.implement.1', commit: request.base.commit, say: 'Close the findings.' },
  })
  const reads = other.question({ ...plainRequest, ...told({ mode: 'text', read: 'README.md' }), produces: 'text' })
  for (const question of [goesOn, reads]) assert.deepEqual(await other.ask(question), { state: 'started' })
  const [going, { result, bundle }] = await Promise.all([other.done(goesOn.attempt), other.done(reads.attempt)])
  assert.equal(going.result.change.tree, there.result.change.tree)
  assert.deepEqual([result.status, result.text, result.change, bundle], ['succeeded', 'original\n', undefined, undefined])
})

test(
  'an Attempt outlives the caller of its start, two starts at once, a start after one whose answer was lost or that was refused and a start after a stop run the CLI once at most, and a status proves no end while a start is under way',
  LINUX,
  async (t) => {
    const other = elsewhere(t)
    const repo = makeRepo(t)
    const ran = join(other.out, 'ran')
    /** The Attempts that ran the CLI, each as often as it did. */
    const runs = () => (existsSync(ran) ? readFileSync(ran, 'utf8').trim().split('\n').sort() : [])
    const request = await makeRequest(repo, told({ mode: 'noop', says: ['sh', '-c', `echo "$SYSTEM_ATTEMPT" >> ${ran}`] }))
    const { id } = await other.id()
    const asks = (over: Partial<WorkerRequest> = {}) => {
      const own = apart({ ...request, ...over })
      return { ...other.question(own, [own.base!.commit]), id }
    }
    const started = async (question: ReturnType<typeof asks>, message?: string, more?: Record<string, string>) =>
      assert.deepEqual(await other.ask(question, more), { state: 'started' }, message)
    const succeeded = async (attempt: string) => assert.equal((await other.done(attempt)).result.status, 'succeeded', attempt)
    const quiet = (attempt: string) => until(() => marked(attempt).length === 0, 'the end of every runner')

    // A runner that needs longer to begin than its start waits. That takes 20 s, so the rest goes on beside it.
    const slowly = join(other.out, 'slowly.mjs')
    writeFileSync(slowly, "if (process.argv[2] === 'run') await new Promise((done) => setTimeout(done, 60_000))\n")
    const [pair, cut, slow, late, overtaken, removed] = [asks(), asks(), asks(), asks(), asks(), asks()]
    await Promise.all([
      (async () => {
        const answer = await other.ask(late, { NODE_OPTIONS: `--import=${slowly}` })
        assert.deepEqual([answer, marked(late.attempt)], [{ refused: 'no runner began' }, []])
        assert.match(
          (await other.ask({ request: 'status', attempt: late.attempt })).refused,
          /no runner of Attempt \S+ has begun/,
          'a status after a start that was refused',
        )
        await started(late, 'a start after one that was refused')
        await succeeded(late.attempt)
      })(),
      (async () => {
        const release = join(other.out, 'late')
        const question = asks(told({ mode: 'write', until: release, files: { 'late.txt': 'late\n' } }))
        // The caller stays in the group of the program, as a session of ssh does.
        const caller = spawn('sh', ['-c', '"$@"; exec sleep 300', 'sh', process.execPath, program], {
          env: other.env,
          detached: true,
          stdio: ['pipe', 'pipe', 'inherit'],
        })
        caller.stdin.end(JSON.stringify(question))
        const [answer] = await once(caller.stdout, 'data')
        assert.deepEqual(JSON.parse(String(answer)), { state: 'started' })
        process.kill(-caller.pid!, 'SIGKILL')
        assert.equal(await other.state(question.attempt), 'running', 'after its caller was killed')
        writeFileSync(release, '')
        assert.equal(take(repo, other.out, await other.done(question.attempt))['late.txt'], 'late\n')
        // One that has gone before the answer.
        const deaf = other.begin(JSON.stringify({ request: 'status', id, attempt: question.attempt }))
        deaf.child.stdout.destroy()
        const { status, signal, stderr } = await deaf.ended
        assert.deepEqual([status, signal, stderr], [0, null, ''], 'a caller that reads no answer')
      })(),
      (async () => {
        await Promise.all([started(pair, 'one of two at once'), started(pair, 'one of two at once')])
        await other.done(pair.attempt)
        await started(pair, 'a start after the end')
        await quiet(pair.attempt)
        assert.match(
          (await other.ask({ ...pair, worker: { ...pair.worker, step: 'review' } })).refused,
          /was started for another request/,
          'a start with the ID of another request',
        )
        assert.deepEqual(await other.ask({ request: 'stop', attempt: pair.attempt }), { state: 'stopped' })
        assert.match((await other.ask(pair)).refused, /was stopped/, 'a start after the end and a stop')
        assert.equal((await other.ask({ request: 'fetch', attempt: pair.attempt })).result.status, 'succeeded', 'a stop after the end changes no result')
        // The runner of a start that was cut off comes after the stop.
        rmSync(join(other.kept, 'attempts', pair.attempt, 'runner'))
        const runner = spawn(process.execPath, [program, 'run', pair.attempt], {
          env: { ...other.env, SYSTEM_ATTEMPT: pair.attempt },
          stdio: ['pipe', 'ignore', 'ignore'],
          timeout: 120_000,
        })
        runner.stdin.end(JSON.stringify(other.token))
        await once(runner, 'close')
      })(),
      (async () => {
        // The first is killed as soon as it has kept the request, with or without a runner behind it.
        const first = other.begin(JSON.stringify(cut))
        await until(() => existsSync(join(other.kept, 'attempts', cut.attempt)), 'the first start')
        first.child.kill('SIGKILL')
        assert.equal((await first.ended).stdout, '')
        await started(cut, 'a start whose answer was lost')
        await succeeded(cut.attempt)
        await quiet(cut.attempt)
      })(),
      (async () => {
        const [asked, release] = ['asked', 'release'].map((name) => join(other.out, name)) as [string, string]
        slow.config = {
          ...other.config,
          command: other.script('slow', `[ "$1" = --version ] && { : > ${asked}; until [ -e ${release} ]; do sleep 0.05; done; }\nexec ${fakeClaude} "$@"`),
        }
        const third = started(slow, 'a start that took long')
        await until(() => existsSync(asked), 'the look at the CLI')
        assert.match(
          (await other.ask({ request: 'status', attempt: slow.attempt })).refused ?? 'answered',
          /^another call for Attempt \S+ is still under way$/,
          'a status while a start is under way',
        )
        writeFileSync(release, '')
        await third
        await succeeded(slow.attempt)
      })(),
      ...(
        [
          [overtaken, 'stop', 'stopped'],
          [removed, 'remove', 'removed'],
        ] as const
      ).map(async ([question, by, state]) => {
        assert.deepEqual(await other.ask({ request: by, attempt: question.attempt }), { state })
        assert.match((await other.ask(question)).refused, /was stopped/, `a start after a ${by}`)
        assert.equal(await other.state(question.attempt), 'unknown', `after a ${by}`)
      }),
      (async () => {
        // The two calls of one Host need not have the same TMPDIR.
        const { root: _, ...rootless } = other.config
        const moved = { ...asks(told({ mode: 'noop' })), config: rootless as typeof other.config }
        for (const TMPDIR of [other.temporary, other.out]) await started(moved, `with the TMPDIR ${TMPDIR}`, { TMPDIR })
        await other.done(moved.attempt)
      })(),
    ])
    assert.deepEqual(runs(), [pair, cut, slow, late].map(({ attempt }) => attempt).sort(), 'each ran the CLI once, and none that was stopped before it began')
  },
)

test(
  'a stop leaves no process and keeps the files written so far, also when that takes longer than a Host that exits could wait and of an Attempt that is gone because its runner was killed, a removal leaves the session of the CLI alone, and both end an Attempt whose stop cannot be marked',
  LINUX,
  async (t) => {
    const other = elsewhere(t)
    const repo = makeRepo(t)
    const hashed = join(other.out, 'hashed')
    const request = await makeRequest(repo)
    const pidsOf = (name: string) => join(other.out, `pids-${name}`)
    const commits: string[] = []
    const asks = (plan: object) => {
      const own = apart({ ...request, ...told(plan) })
      commits.push(own.base.commit)
      return other.question(own, [own.base.commit])
    }
    /** One that hangs once it has written half a file. */
    const hanging = async (name: string, plan: object = {}) => {
      const question = asks({ mode: 'hang', pids: pidsOf(name), ...plan })
      assert.deepEqual(await other.ask(question), { state: 'started' }, name)
      await until(() => existsSync(pidsOf(name)), 'the start of the CLI')
      return question
    }
    const old = asks({ mode: 'edit' })
    // The machine can make no new file: none for the mark, and in the second case none for the result either.
    const unmarked = [
      {
        name: 'a stop without its mark',
        by: 'stop',
        state: 'stopped',
        full: false,
        refusal: /^Attempt \S+ was ended, but its stop could not be marked: EACCES/,
      },
      {
        name: 'a stop without its mark and its result',
        by: 'stop',
        state: 'stopped',
        full: true,
        refusal: /^EACCES.*result.*; the stop of Attempt \S+ could not be marked: EACCES/,
      },
      {
        name: 'a removal without its mark',
        by: 'remove',
        state: 'removed',
        full: false,
        refusal: /^Attempt \S+ was ended and removed, but its stop could not be marked: EACCES/,
      },
    ] as const
    const [question, lost, closing] = await Promise.all([
      hanging('stopped', {
        session: 'a session\n',
        says: ['sh', '-c', `printf %s "$CLAUDE_CODE_OAUTH_TOKEN" | sha256sum > ${hashed}; printenv CLAUDE_CODE_OAUTH_TOKEN`],
      }),
      hanging('lost'),
      Promise.all(unmarked.map(async (row) => ({ ...row, question: await hanging(row.name) }))),
      other.ask(old).then(() => other.done(old.attempt)),
    ])
    const { attempt } = question
    assert.equal(await other.state(attempt), 'running')
    assert.equal(readFileSync(hashed, 'utf8').split(' ')[0], createHash('sha256').update(other.token).digest('hex'), 'the CLI is signed in')
    assert.deepEqual([other.leaks(), holding('cmdline', other.token)], ['', []], 'the token is in a file or a command line while the Attempt runs')

    // What cannot be read proves nothing.
    chmodSync(join(other.kept, 'attempts'), 0)
    const unread = await other.ask({ request: 'status', attempt })
    chmodSync(join(other.kept, 'attempts'), 0o700)
    assert.match(unread.refused, /EACCES/, 'a status that cannot be read')

    // Git asks this filter, in the worktree, for the content of the file that the CLI wrote. It is slow for one Attempt alone, which has 12 s for its files.
    git(other.repository, 'config', 'filter.slow.clean', `case "$PWD" in */${attempt}/*) sleep 3;; esac; cat`)
    mkdirSync(join(other.repository, 'info'), { recursive: true })
    writeFileSync(join(other.repository, 'info', 'attributes'), 'half.txt filter=slow\n')
    const closed = [join(other.kept, 'stopped'), ...closing.filter(({ full }) => full).map((row) => join(other.kept, 'attempts', row.question.attempt))]
    mkdirSync(closed[0]!)
    for (const path of closed) chmodSync(path, 0o500)
    const refusals = await Promise.all([
      ...closing.map((row) => other.ask({ request: row.by, attempt: row.question.attempt })),
      (async () => {
        const runner = other.runner(lost.attempt)
        process.kill(runner, 'SIGKILL')
        await until(() => !marked(lost.attempt).includes(runner), 'the end of the runner')
        const [gone, unfetched] = await Promise.all([other.state(lost.attempt), other.ask({ request: 'fetch', attempt: lost.attempt })])
        assert.equal(gone, 'gone')
        assert.match(unfetched.refused, /has no result: it is gone/, 'a fetch from one that is gone')
        assert.deepEqual(await other.ask(lost), { state: 'started' }, 'a start sent again')
        assert.equal(await other.state(lost.attempt), 'gone', 'and it runs nothing')
        assert.equal(other.leaks(), '', 'the token is in a file after its runner died')
      })(),
    ])
    for (const path of closed) chmodSync(path, 0o700)
    for (const [index, { name, refusal, question }] of closing.entries()) {
      assert.deepEqual([marked(question.attempt), holding('cmdline', pidsOf(name))], [[], []], `${name} leaves a process`)
      assert.match(refusals[index].refused, refusal, `${name}: ${refusals[index].refused}`)
    }

    /** Stops it, and gives the result with what it had written. */
    const stop = async (id: string, name: string) => {
      assert.deepEqual(await other.ask({ request: 'stop', attempt: id }), { state: 'stopped' }, `the stop of: ${name}`)
      assert.deepEqual([marked(id), holding('cmdline', pidsOf(name))], [[], []], `the stop leaves a process of: ${name}`)
      const [state, answer] = await Promise.all([other.state(id), other.ask({ request: 'fetch', attempt: id })])
      assert.deepEqual([state, answer.result.status], ['done', 'cancelled'], name)
      assert.equal(take(repo, other.out, answer)['half.txt'], 'interrupted edit\n', name)
      return answer.result
    }
    const [stopped] = await Promise.all([
      stop(attempt, 'stopped'),
      stop(lost.attempt, 'lost'),
      ...closing.map(async ({ name, by, state, question }) => {
        if (by === 'stop') await stop(question.attempt, name)
        else assert.deepEqual(await other.ask({ request: by, attempt: question.attempt }), { state }, `once more: ${name}`)
        assert.match((await other.ask(question)).refused, /was stopped/, `a start after: ${name}`)
      }),
    ])
    assert.match(stopped.log, /"said":"\[token\]/, 'the token that the CLI printed')
    assert.equal(other.leaks(), '', 'the token is in a file after the stop')

    // Nobody asks to remove the old one, whose limit has passed a week ago.
    const days = (count: number) => utimesSync(join(other.kept, 'attempts', old.attempt, 'request.json'), new Date(), new Date(Date.now() - count * 86_400_000))
    days(6)
    await Promise.all([
      other.hello(),
      ...[question, lost, ...closing.map((row) => row.question)].map(async (each) =>
        assert.deepEqual(await other.ask({ request: 'remove', attempt: each.attempt }), { state: 'removed' }),
      ),
    ])
    assert.deepEqual(readdirSync(join(other.kept, 'attempts')), [old.attempt], 'the removed are gone, and the old one is kept for a week')
    days(8)
    // The state of another one: while a start is under way, none is given.
    const [{ has }, state, { refused }] = await Promise.all([other.hello(), other.state(lost.attempt), other.ask(question)])
    assert.deepEqual([has.sort(), state], [commits.sort(), 'unknown'])
    assert.match(refused, /was stopped/, 'a start after the removal')
    assert.deepEqual(
      [
        readdirSync(join(other.kept, 'attempts')),
        readdirSync(join(other.kept, 'tmp')),
        readdirSync(other.config.root),
        git(other.repository, 'worktree', 'list').trim().split('\n').length,
      ],
      [[], [], [], 1],
    )
    assert.deepEqual(
      git(other.repository, 'for-each-ref', '--format=%(refname)').trim().split('\n'),
      commits.map((commit) => `refs/workers/${commit}`),
    )
    const projects = join(other.kept, 'accounts', 'claude-code', '1', 'projects', '-tmp-of-this-attempt')
    assert.deepEqual(
      readdirSync(projects).map((file) => readFileSync(join(projects, file), 'utf8')),
      ['a session\n'],
    )
  },
)

test(
  'what an answer cannot hold is cut and says so, or fails the Attempt with the reason, a token across a cut leaves no part of itself in the result or a file, and an output that was not cut keeps its end',
  LINUX,
  async (t) => {
    const other = elsewhere(t)
    const repo = makeRepo(t)
    const request = await makeRequest(repo, told({ mode: 'noop' }))
    const huge = join(other.out, 'huge')
    writeFileSync(huge, `${'x'.repeat(TEXT_BYTES)}the end`)
    const T = '$CLAUDE_CODE_OAUTH_TOKEN'
    /** One without a `reason` succeeds, and any other fails with it. */
    type Row = { name: string; reason?: RegExp; over?: Partial<WorkerRequest>; config?: object; also?: (answer: { result: any; bundle?: string }) => void }
    const cli = (name: string, reason: RegExp, text: string, more: object = {}): Row => ({
      name,
      reason,
      config: { command: other.script(name, `[ "$1" = --version ] && exec echo stand-in\n${text}`), ...more },
    })
    const tooLong = /^the result has \d+ bytes besides its log/
    const rows: Row[] = [
      // Each reports, goes on, and is ended by the time limit.
      ...['done', 'x'.repeat(TEXT_BYTES)].map((reason, index): Row => {
        const said = join(other.out, `late-${index}`)
        writeFileSync(
          said,
          `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: { status: 'done', reason, criteria: [{ id: 'one', status: 'met', evidence: 'seen' }] } })}\n`,
        )
        return {
          ...cli(`late-${index}`, index ? tooLong : /^attempt timed out after 6 s$/, `cat > /dev/null; echo half > half.txt; cat ${said}; exec sleep 600`, {
            timeoutMinutes: 0.1,
          }),
          also(answer) {
            assert.equal(answer.result.timedOut, true, 'the controller goes on from the change of a time limit')
            assert.equal(take(repo, other.out, answer)['half.txt'], 'half\n')
          },
        }
      }),
      // The log ends where the time limit ended the CLI.
      cli('limit', /^attempt timed out after 6 s$/, `cat > /dev/null; printf 'log %.20s' "${T}"; exec sleep 600`, { timeoutMinutes: 0.1 }),
      {
        name: 'a long log',
        over: told({ mode: 'edit', says: ['sh', '-c', `printenv CLAUDE_CODE_OAUTH_TOKEN; cat ${huge}`] }),
        also({ result: { log } }) {
          assert.match(log.slice(0, 200), /^\[\.\.\. the first \d+ of \d+ bytes were cut on the machine of the Attempt \.\.\.\]\n/)
          assert.ok(Buffer.byteLength(log) < TEXT_BYTES + 200, 'the log is within the bound')
          assert.match(log, /the end[^]*"type":"result"/)
        },
      },
      {
        name: 'a large change',
        reason: /^the change [0-9a-f]{40} cannot be sent: it needs \d+ bytes, and the answer of another machine takes at most \d+$/,
        over: told({ mode: 'edit', says: ['sh', '-c', `head -c ${CHANGE_BYTES + 1} /dev/urandom > large`] }),
        also: ({ result, bundle }) => assert.deepEqual([result.change, bundle], [undefined, undefined], 'a change that cannot be sent'),
      },
      {
        name: 'a long text',
        reason: tooLong,
        over: { ...told({ mode: 'text', read: huge }), produces: 'text' },
        also: ({ result }) => assert.equal(result.text, undefined, 'a text that is too long'),
      },
      // The reason has the last 300 characters of stderr, and the log ends where the CLI was killed.
      cli('tail', /exited with status 137: \[token\]0{280}$/, `cat > /dev/null; printf 'log %.20s' "${T}"; printf '%s%0280d' "${T}" 0 >&2; kill -9 $$`),
      // The shell of the namespace has a word for each signal, which would hide the start before it.
      cli('killed', /exited with status 142: err$/, `cat > /dev/null; printf 'err %.20s' "${T}" >&2; kill -ALRM $$`),
      // It ended by itself, and its last characters are the first of the token.
      cli('whole', /exited with status 3: no such tok$/, `cat > /dev/null; printf 'no such tok' >&2; exit 3`),
      // Of stderr 64 KiB are kept.
      cli('kept', /exited with status 3$/, `cat > /dev/null; printf '%s%65526s' "${T}" '' >&2; exit 3`),
      // A reason has 500 characters.
      cli('long', /0{480}\[token\], it said$/, `cat > /dev/null; printf '{"type":"result","is_error":true,"result":"%0480d%s, it said"}\\n' 0 "${T}"; exit 1`),
      // A name in a reason has 200.
      cli('name', /left out: 0{190}…$/, `git init --quiet "$(printf '%0190d%s' 0 "${T}")"; exec ${fakeClaude} "$@"`),
    ]
    const pieces = Array.from({ length: other.token.length - 7 }, (_, at) => other.token.slice(at, at + 8))
    const ids: string[] = []
    // Six at once, each of them taking the next row.
    const left = rows.values()
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (const { name, reason, over, config, also } of left) {
          const own = apart({ ...request, ...over })
          const question = { ...other.question(own, [own.base.commit]), config: { ...other.config, ...config } }
          ids.push(question.attempt)
          assert.deepEqual(await other.ask(question), { state: 'started' }, name)
          const answer = await other.done(question.attempt)
          const { result } = answer
          assert.deepEqual(
            pieces.filter((piece) => JSON.stringify(result).includes(piece)),
            [],
            `${name}: a part of the token is in the result`,
          )
          assert.equal(result.status, reason ? 'failed' : 'succeeded', `${name}: ${result.reason?.slice(0, 1000)}`)
          if (reason) assert.match(result.reason, reason, `${name}: ${result.reason.slice(0, 1000)}`)
          also?.(answer)
        }
      }),
    )
    await until(() => ids.every((attempt) => marked(attempt).length === 0), 'the end of every runner')
    assert.equal(ids.length, rows.length)
    assert.equal(other.leaks(pieces), '', 'a part of the token is in a file after a run')
  },
)

test(
  'a change whose ref could not be written is given with its result, by a later fetch when its bundle could not be made, and a removal that a lock refused is made whole by the next',
  LINUX,
  async (t) => {
    const other = elsewhere(t)
    const repo = makeRepo(t)
    const attempt = nextAttempt()
    const refs = join(other.repository, 'refs', 'system')
    // What a git that was killed leaves: no other git writes the ref while it is there.
    const lock = join(refs, 'attempts', `${attempt}.lock`)
    const request = await makeRequest(repo, told({ mode: 'edit', says: ['sh', '-c', `mkdir -p ${join(refs, 'attempts')}; : > ${lock}`] }))
    const bin = join(other.out, 'bin')
    mkdirSync(bin)
    const written = join(other.out, 'written')
    // Killed as it writes, it leaves its lock.
    other.script(
      'git',
      `after=\nfor arg; do case "$after$arg" in create*/*) echo "$arg" > ${written}; : > "\${arg}.lock"; kill -9 $$;; esac; [ "$arg" = create ] && after=create; done\nexec ${real('git')} "$@"`,
      bin,
    )
    const broken = { PATH: [bin, other.env.PATH].join(delimiter) }
    assert.deepEqual(await other.ask(other.question(request, [request.base.commit], attempt), broken), { state: 'started' })
    assert.match((await other.done(attempt, broken)).refused ?? 'answered', /^the change [0-9a-f]{40} cannot be sent now: git bundle /)
    // Without a result only the ref of the Attempt names the change. Another file, so another commit than that of the first.
    const next = other.question({ ...request, ...told({ mode: 'write', files: { 'next.txt': 'next\n' } }) })
    const following = other.ask(next).then(() => other.done(next.attempt))
    assert.ok(readFileSync(written, 'utf8').startsWith(join(other.kept, 'attempts', attempt)), 'what a fetch that is killed leaves goes with the Attempt')
    assert.ok(existsSync(lock), 'the ref can still not be written')
    const answer = await other.done(attempt)
    assert.equal(answer.refused, undefined)
    assert.equal(answer.result.status, 'failed')
    assert.match(answer.result.reason, /^the change was captured, but keeping it under its refs failed: /)
    assert.ok(answer.result.report && answer.result.usage && answer.result.log, 'the rest of the result')
    assert.equal(take(repo, other.out, answer)['new.txt'], 'a new file\n')

    // However much git says, the answer has room for the mark that could not be written.
    other.script('git', `case "$*" in *update-ref*-d*) printf %03000d 0 >&2; exit 1;; esac\nexec ${real('git')} "$@"`, bin)
    const marks = join(other.kept, 'stopped')
    mkdirSync(marks, { mode: 0o500 })
    const { refused } = await other.ask({ request: 'remove', attempt }, broken)
    chmodSync(marks, 0o700)
    assert.match(refused, /^git update-ref .* failed: 0+; the stop of Attempt \S+ could not be marked: EACCES/)
    const {
      result: { change },
    } = await following
    rmSync(join(other.kept, 'attempts', next.attempt, 'result.json'))
    const artifactLock = join(refs, 'artifacts', `${change.commit}.lock`)
    writeFileSync(artifactLock, '')
    // Refused while the lock is there, and by the next call nothing of the change is left.
    await Promise.all(
      [
        [lock, attempt],
        [artifactLock, next.attempt],
      ].map(async ([file, id]) => {
        assert.match((await other.ask({ request: 'remove', attempt: id })).refused, /cannot lock ref/, file)
        assert.ok(existsSync(join(other.kept, 'attempts', id!)), 'the Attempt is kept for the next removal')
        rmSync(file!)
        assert.deepEqual(await other.ask({ request: 'remove', attempt: id }), { state: 'removed' }, file)
      }),
    )
    assert.equal(git(other.repository, 'for-each-ref', '--format=%(refname)').trim(), `refs/workers/${request.base.commit}`)
  },
)

test('a request that cannot be carried out is refused with its reason before anything starts', LINUX, async (t) => {
  const other = elsewhere(t)
  const [newer, parsed, strange, invalid] = await Promise.all([
    other.hello({ protocol: PROTOCOL + 1, later: true }),
    // The error of the parser would quote it.
    other.call(`{"token": ${other.token}`),
    other.call(JSON.stringify({ request: 'status', id: 'another', attempt: 'none' })),
    other.hello({ later: true }),
  ])
  assert.match(newer.refused, new RegExp(`speaks protocol ${PROTOCOL}, not ${PROTOCOL + 1}`))
  assert.equal(parsed.refused, 'the request is no JSON')
  assert.deepEqual(strange, { refused: ANOTHER_MACHINE })
  assert.match(invalid.refused, /not valid/)
  assert.ok(!existsSync(other.kept), 'a refused request leaves nothing in a home that had no other call')
  const repo = makeRepo(t)
  const request = await makeRequest(repo)
  const question = other.question(request, [request.base.commit])
  const { id } = await other.id()
  assert.equal(statSync(other.kept).mode & 0o777, 0o700, 'what is kept is open to no one else')
  // No ref can have the last three names, so the change would be lost.
  for (const attempt of ['../precious', '..', '-flag', 'a~b', '', 'a..b', 'a.lock', 'a.']) {
    for (const asked of [{ ...question, attempt }, ...NAMING.map((name) => ({ request: name, attempt }))]) {
      assert.throws(() => requestOf(requestSchema, { id, ...asked }), /attempt: not a plain name/, `${asked.request} ${attempt}`)
    }
  }
  const naming = [question, ...NAMING.map((name) => ({ request: name, attempt: question.attempt }))]
  await Promise.all([
    ...naming.map(async (asked) => assert.match((await other.ask({ ...asked, attempt: '../precious' })).refused, /attempt: not a plain name/, asked.request)),
    // Before anything else of the request is looked at: it can be meant for a machine with another program.
    ...naming.flatMap((asked) =>
      ['another', undefined].map(async (id) =>
        assert.deepEqual(
          await other.ask({ ...asked, ...(asked === question && { later: true }), id }),
          { refused: ANOTHER_MACHINE },
          `${asked.request} for ${id}`,
        ),
      ),
    ),
  ])
  chmodSync(join(other.kept, 'id'), 0)
  assert.deepEqual(await other.ask({ request: 'fetch', attempt: question.attempt }), { refused: ANOTHER_MACHINE }, 'an id that cannot be read')
  chmodSync(join(other.kept, 'id'), 0o600)
  assert.deepEqual(readdirSync(other.kept).sort(), ['accounts', 'id'], 'a refused request changes nothing after the hello')

  writeFileSync(join(repo, 'README.md'), 'second\n')
  git(repo, 'commit', '--quiet', '-am', 'second')
  const second = await makeRequest(repo)

  /** Refused by `hello` as unable, and by `start`. */
  const cannot = async (config: object, reason: RegExp, env?: Record<string, string>) => {
    const [greeting, start] = await Promise.all([other.hello({ config }, env), other.ask({ ...question, config }, env)])
    assert.match(greeting.unable, reason, `hello said ${greeting.unable}, not ${reason}`)
    assert.match(start.refused, reason, `start said ${start.refused}, not ${reason}`)
  }
  // A machine whose kernel lets bubblewrap make a namespace, and not one with a network of its own.
  const bin = join(other.out, 'bin')
  mkdirSync(bin)
  other.script('bwrap', `case "$*" in *--unshare-net*) echo 'no network namespace' >&2; exit 1;; esac\nexec ${real('bwrap')} "$@"`, bin)
  symlinkSync(process.execPath, join(bin, 'node'))
  const without = { PATH: [bin, other.env.PATH].join(delimiter) }
  // A machine with what every Attempt needs and no socat.
  const few = join(other.out, 'few')
  mkdirSync(few)
  for (const name of ['git', 'bwrap', 'flock', 'sh', 'cat']) other.script(name, `exec ${real(name)} "$@"`, few)
  await Promise.all([
    cannot({ ...other.config, command: join(other.out, 'no-claude') }, /the Claude Code CLI does not run: .*ENOENT/),
    cannot({ ...other.config, sandbx: true }, /the config of the claude-code row is not valid: .*sandbx/s),
    cannot({ ...other.config, sandbox: true }, /the sandbox that the config asks for cannot be made: .*no network namespace/, without),
    cannot({ ...other.config, sandbox: true }, /the sandbox that the config asks for cannot be made: socat: .*ENOENT/, { PATH: few }),
    (async () => {
      for (const [lacking, name] of [
        [second, 'as its base'],
        [{ ...request, kept: second.base.commit }, 'as what it goes on from'],
      ] as const) {
        const { refused } = await other.ask(other.question(lacking, [request.base.commit], question.attempt))
        assert.match(refused, new RegExp(`the commit ${second.base.commit} was not sent`), name)
      }
      // The directory of an earlier Attempt with this ID, of which nothing is kept here, stays also when the Host then ends and removes the new one.
      const again = other.question(request, [request.base.commit])
      const earlier = join(other.config.root, again.attempt)
      git(other.repository, 'worktree', 'add', '--quiet', '--detach', '--lock', join(earlier, 'work'), request.base.commit)
      writeFileSync(join(earlier, 'work', 'half.txt'), 'unsaved\n')
      const answer = await other.ask(again)
      await until(() => marked(again.attempt).length === 0, 'the end of a runner, if one began')
      for (const [by, state] of [
        ['stop', 'stopped'],
        ['remove', 'removed'],
      ] as const)
        assert.deepEqual(await other.ask({ request: by, attempt: again.attempt }), { state })
      assert.deepEqual(
        [existsSync(join(earlier, 'work', 'half.txt')), git(other.repository, 'worktree', 'list').includes(earlier)],
        [true, true],
        `the start said ${JSON.stringify(answer)}`,
      )
      assert.equal(answer.refused, `${earlier} is there already: an earlier Attempt with this ID left it`)
    })(),
  ])

  // After the starts, so that it also looks at the lock that a refused one left.
  assert.equal((await other.hello({}, without)).unable, undefined, 'the config asks for no sandbox')
  assert.deepEqual(existsSync(join(other.kept, 'attempts')) ? readdirSync(join(other.kept, 'attempts')) : [], [])
  assert.deepEqual(marked(question.attempt), [])
})
