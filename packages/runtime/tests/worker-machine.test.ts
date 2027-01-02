/**
 * Attempts on another machine: the real program (`bin/worker-machine.ts`) in another home of this machine, called as a child
 * process with JSON, with the stand-in for the CLI, real git repositories and real processes. A call takes most of a second,
 * so calls that do not depend on each other are made at once.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes, randomInt } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { requestOf } from '@system/work/elsewhere'
import { claudeCodeWorkers } from '../src/claude-code.ts'
import { ANOTHER_MACHINE, answers, CHANGE_BYTES, PROTOCOL, requestSchema, TEXT_BYTES } from '../src/machine-protocol.ts'
import { bootTree, fakeClaude, git, makeRepo, makeRequest, marked, scratch, shortRoot, told, until } from './support/index.ts'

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
  /** What the program answers to `input`, started as ssh starts it. */
  const call = async (input: string, more: Record<string, string> = {}) => {
    const child = spawn(process.execPath, [program], { env: { ...env, ...more }, timeout: 120_000 })
    const printed = { stdout: '', stderr: '' }
    for (const name of ['stdout', 'stderr'] as const)
      child[name].setEncoding('utf8').on('data', (chunk) => {
        printed[name] += chunk
      })
    child.stdin.on('error', () => {}).end(input)
    const [status, signal] = await once(child, 'close')
    const { stdout, stderr } = printed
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
    out,
    token,
    config,
    env,
    script,
    call,
    ask,
    hello,
    kept,
    id,
    repository,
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
    // It runs long enough that a version would be known by its end.
    ...told({ mode: 'edit', out: seen, run: ['sleep', '1'], ran: join(other.out, 'ran'), criteria: [{ id: 'one', status: 'met', evidence: 'new.txt' }] }),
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
  // The Host names the version from the `hello`; the program there asks for none.
  const { change, cliVersion, ...here } = await worker!.run(request)
  assert.equal(cliVersion, '2.1.354')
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
  'two starts at once and a start after the end run the CLI once, a start after a stop or a removal never does, and a status proves no end while a start is under way or nothing can be read',
  LINUX,
  async (t) => {
    const other = elsewhere(t)
    const ran = join(other.out, 'ran')
    const request = await makeRequest(makeRepo(t), told({ mode: 'noop', says: ['sh', '-c', `echo "$SYSTEM_ATTEMPT" >> ${ran}`] }))
    const asks = () => {
      const own = apart(request)
      return other.question(own, [own.base.commit])
    }
    const [pair, slow, stopped, removed] = [asks(), asks(), asks(), asks()]
    await other.id()
    await Promise.all([
      (async () => {
        const started = { state: 'started' }
        assert.deepEqual(await Promise.all([other.ask(pair), other.ask(pair)]), [started, started], 'two at once')
        await other.done(pair.attempt)
        assert.deepEqual(await other.ask(pair), started, 'a start after the end')
        assert.match((await other.ask({ ...pair, worker: { ...pair.worker, step: 'review' } })).refused, /was started for another request/)
        assert.deepEqual(await other.ask({ request: 'stop', attempt: pair.attempt }), { state: 'stopped' })
        assert.match((await other.ask(pair)).refused, /was stopped/, 'a start after the end and a stop')
        assert.equal((await other.ask({ request: 'fetch', attempt: pair.attempt })).result.status, 'succeeded', 'a stop after the end changes no result')
        await until(() => marked(pair.attempt).length === 0, 'the end of every runner')
      })(),
      (async () => {
        const [asked, release] = ['asked', 'release'].map((name) => join(other.out, name)) as [string, string]
        slow.config = {
          ...other.config,
          command: other.script('slow', `[ "$1" = --version ] && { : > ${asked}; until [ -e ${release} ]; do sleep 0.05; done; }\nexec ${fakeClaude} "$@"`),
        }
        const start = other.ask(slow)
        await until(() => existsSync(asked), 'the look at the CLI')
        const during = await other.ask({ request: 'status', attempt: slow.attempt })
        writeFileSync(release, '')
        assert.deepEqual(await start, { state: 'started' })
        assert.match(during.refused ?? 'answered', /^another call for Attempt \S+ is still under way$/)
        await other.done(slow.attempt)
      })(),
      ...(
        [
          [stopped, 'stop', 'stopped'],
          [removed, 'remove', 'removed'],
        ] as const
      ).map(async ([question, by, state]) => {
        assert.deepEqual(await other.ask({ request: by, attempt: question.attempt }), { state })
        assert.match((await other.ask(question)).refused, /was stopped/, `a start after a ${by}`)
        assert.equal(await other.state(question.attempt), 'unknown', `after a ${by}`)
      }),
    ])
    assert.deepEqual(readFileSync(ran, 'utf8').trim().split('\n').sort(), [pair.attempt, slow.attempt].sort())
    const attempts = join(other.kept, 'attempts')
    chmodSync(attempts, 0)
    const unread = await other.ask({ request: 'status', attempt: pair.attempt })
    chmodSync(attempts, 0o700)
    assert.match(unread.refused, /EACCES/, 'a status that cannot be read')
  },
)

test(
  'a change whose ref could not be written is given with its result, by a later fetch when its bundle could not be made, and a removal that a lock refused is made whole by the next',
  LINUX,
  async (t) => {
    const other = elsewhere(t)
    const repo = makeRepo(t)
    const attempt = nextAttempt()
    // What a git that was killed leaves: no other git writes the ref while it is there.
    const lock = join(other.repository, 'refs', 'system', 'attempts', `${attempt}.lock`)
    const request = await makeRequest(repo, told({ mode: 'edit', says: ['sh', '-c', `mkdir -p ${dirname(lock)}; : > ${lock}`] }))
    const bin = join(other.out, 'bin')
    mkdirSync(bin)
    // Killed as it makes the bundle.
    other.script('git', `case "$*" in *'bundle create'*) kill -9 $$;; esac\nexec ${real('git')} "$@"`, bin)
    const broken = { PATH: [bin, other.env.PATH].join(delimiter) }
    assert.deepEqual(await other.ask(other.question(request, [request.base.commit], attempt)), { state: 'started' })
    assert.match((await other.done(attempt, broken)).refused ?? 'answered', /^the change [0-9a-f]{40} cannot be sent now: git bundle /)
    const answer = await other.done(attempt)
    assert.equal(answer.result.status, 'failed')
    assert.match(answer.result.reason, /^the change was captured, but keeping it under its refs failed: /)
    assert.equal(take(repo, other.out, answer)['new.txt'], 'a new file\n')

    assert.match((await other.ask({ request: 'remove', attempt })).refused, /cannot lock ref/)
    assert.deepEqual(readdirSync(join(other.kept, 'attempts')), [attempt], 'the Attempt is kept for the next removal')
    rmSync(lock)
    assert.deepEqual(await other.ask({ request: 'remove', attempt }), { state: 'removed' })
    assert.deepEqual(readdirSync(join(other.kept, 'attempts')), [])
    assert.equal(git(other.repository, 'for-each-ref', '--format=%(refname)').trim(), `refs/workers/${request.base.commit}`)
  },
)

test(
  'what is left of an Attempt that nobody asks to remove is kept for a week after its limit, and its removal leaves the session of the CLI alone',
  LINUX,
  async (t) => {
    const other = elsewhere(t)
    const request = await makeRequest(makeRepo(t), told({ mode: 'edit' }))
    const old = other.question(request, [request.base.commit])
    assert.deepEqual(await other.ask(old), { state: 'started' })
    await other.done(old.attempt)
    const session = join(other.kept, 'accounts', 'claude-code', '1', 'projects', 'one', 'session.jsonl')
    mkdirSync(dirname(session), { recursive: true })
    writeFileSync(session, '')
    const attempts = join(other.kept, 'attempts')
    for (const [days, left] of [
      [6, [old.attempt]],
      [8, []],
    ] as const) {
      utimesSync(join(attempts, old.attempt, 'request.json'), new Date(), new Date(Date.now() - days * 86_400_000))
      await other.hello()
      assert.deepEqual(readdirSync(attempts), left, `after ${days} days`)
    }
    assert.deepEqual([readdirSync(join(other.kept, 'tmp')), readdirSync(other.config.root), existsSync(session)], [[], [], true])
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
      {
        ...cli(
          'blocked',
          tooLong,
          `cat > /dev/null; printf '{"type":"system","subtype":"init","model":"'; cat ${huge}; printf '"}\\n{"type":"result","is_error":true,"result":"Your account has been suspended."}\\n'; exit 1`,
        ),
        also: ({ result }) => assert.deepEqual([result.unavailable, result.blocked], ['signed-out', true], 'a block in a result that is too long'),
      },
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
  for (const attempt of ['../precious', '-flag', '', 'a..b', 'a.lock', 'a.']) {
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
