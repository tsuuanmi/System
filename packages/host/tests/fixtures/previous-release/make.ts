/**
 * Makes the store beside this file: the records a release wrote, for the test in `work.test.ts` that opens them with
 * this tree. From the repository root, with the commit of the release that is installed:
 *
 *     node packages/host/tests/fixtures/previous-release/make.ts <commit> [<directory>]
 *
 * With the commit of a candidate and a directory it makes the store that the release before is to open.
 *
 * It runs that commit from a worktree of its own, on a home of its own, with that commit's stand-ins for the `claude`
 * CLI, the GitHub CLI and `ssh`, a bare repository in place of the git host and another home on this machine in place
 * of the machine that takes Checks. The `claude` stand-in is called through a few lines that give a review inside a
 * Work its findings and the repair of them its files, and ends with an error when no repair ran. It starts the Host
 * again for each set of Accounts and settings a kind of record needs: among them Works that go on through their review,
 * clean or repaired; a Work a client cancels; a Work another machine submits; a Check that passes there and one that
 * comes back; an Attempt that reaches its time limit; and an Account that its provider blocks. It kills the Host once under a running
 * synthesis and once under a change that has written a file, and at the end stops it with SIGTERM while one Work runs.
 * `host backup` of the same commit makes the copy.
 * Everything goes to `<directory>` (this one): `state.sqlite`, `attachments/`, and `expected.json`, what the release
 * itself answers when it starts again after the copy, with no Worker for the step that was stopped, and the pull
 * requests its `gh` then held. Of the Worker prompts, which are large and alike, it keeps the text of one; and nothing
 * under `attachments/v1/file-objects/`, the second name the attachment store gives each text, which no read uses.
 * Times, durations, commits and the directory differ from one run to the next, and with them the IDs of the Works and
 * Artifacts made from one; the rest is equal. The Tasks are invented, and a store that
 * names the home or the user of whoever runs this is refused.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const [commit, output = import.meta.dirname] = process.argv.slice(2)
if (!commit || !/^[0-9a-f]{40}$/.test(commit)) {
  process.stderr.write('usage: make.ts <full commit> [<directory>]\n')
  process.exit(2)
}
const root = resolve(import.meta.dirname, '..', '..', '..', '..', '..')
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-store-')))
const [release, home, repo, away] = ['release', 'home', 'repo', 'away'].map((name) => join(dir, name)) as [string, string, string, string]

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  const ran = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 600_000 })
  if (ran.status !== 0) throw new Error(`${command} ${args.join(' ')} exited with ${ran.status}: ${ran.stderr}${ran.stdout}`)
  return ran.stdout
}
const { DSH_HOME: _dsh, ...inherited } = process.env
// The stand-in `gh` comes first on PATH: no call reaches a git host.
const github = join(dir, 'github.json')
const environment = { ...inherited, SYSTEM_HOME: home, HOME: away, PATH: `${join(dir, 'bin')}:${inherited.PATH}`, FAKE_GH_STATE: github }
const githubState = () => JSON.parse(readFileSync(github, 'utf8')) as { mode?: string; prs: object[] }
const system = (...args: string[]) => JSON.parse(run(process.execPath, [join(release, 'packages/cli/bin/system.ts'), ...args], dir, environment))
const show = (work: string) => system('work', 'show', '--work', work)
async function until<T>(what: string, read: () => T | undefined | false): Promise<T> {
  for (const deadline = Date.now() + 120_000; Date.now() < deadline; await new Promise((wake) => setTimeout(wake, 200))) {
    const value = read()
    if (value) return value
  }
  throw new Error(`${what} did not happen`)
}

/** The Works. The line `FAKE` of a goal tells the stand-in what to do. */
const criteria = [{ id: 'answer', status: 'met', evidence: 'answer.txt:1' }]
const change = (title: string, answer: string, plan: object = {}) => ({
  repository: repo,
  item: 'colour',
  task: { title, goal: `Write the answer.\nFAKE ${JSON.stringify({ mode: 'write', files: { 'answer.txt': `${answer}\n` }, criteria, ...plan })}`, context: 'An invented repository.', constraints: ['One file.'], acceptance: [{ id: 'answer', requirement: 'The answer is 42.' }] },
})
const texts = { 'idea-a': 'Paint the shed green.', 'idea-b': 'Paint the shed blue.', synthesis: 'Paint the shed green, for it hides the moss: “xanh lá”.' }
const choice = (title: string, plan: object) => ({ workflow: 'brainstorm', project: 'repo', topic: 'colours', task: { title, goal: `Choose a colour.\nFAKE ${JSON.stringify({ mode: 'text', texts, ...plan })}`, constraints: ['One colour.'] } })
const question = (workflow: string, title: string, plan: object) => ({ workflow, project: 'repo', topic: 'answers', task: { title, goal: `Say what the answer is.\nFAKE ${JSON.stringify({ mode: 'text', text: 'The answer is a number.', ...plan })}`, decides: 'Whether the answer is kept.', evidence: 'A file that names it.' } })
const submit = ({ task, ...flags }: { task: object; [flag: string]: unknown }): { work: string; key: string } => {
  writeFileSync(join(dir, 'task.json'), JSON.stringify(task))
  return system('work', 'submit', '--task', join(dir, 'task.json'), ...Object.entries(flags).flatMap(([name, value]) => [`--${name}`, String(value)]))
}
const ended: string[] = []
async function finish(status: 'succeeded' | 'failed', request: Parameters<typeof submit>[0]): Promise<string> {
  const { work } = submit(request)
  await end(work, status)
  return work
}
async function end(work: string, status: 'succeeded' | 'failed' | 'cancelled'): Promise<void> {
  const view = await until(`the end of ${work}`, () => { const now = show(work); return now.status !== 'running' && now })
  if (view.status !== status) throw new Error(`${work} ${view.status}: ${view.reason}`)
  ended.push(work)
}
/** A Work of its own opens its pull request, or posts its review, after it has ended. One with its review inside has done both by then. */
const published = (work: string, outcome: string) => until(`a publication of ${work} with the outcome ${outcome}`, () => {
  const attempt = show(work).publication?.attempts.at(-1)
  if (attempt && attempt.outcome !== outcome) throw new Error(`${work} ${attempt.outcome}: ${attempt.reason}`)
  return attempt
})

let host: ChildProcess | undefined
const gone = () => !host || host.exitCode !== null || host.signalCode !== null
const launcher = join(release, 'packages/host/bin/host.ts')
/**
 * The `claude` of the runs. The stand-in of the commit answers every review clean, and the plan of a Task is that of all
 * its steps: so where a plan has `finds`, the first review is told that text, and the repair to name the unit.
 */
const claude = join(dir, 'claude.mjs')
const wrapper = () => `#!/usr/bin/env node
import { Readable } from 'node:stream'
if (process.argv[2] !== '--version') {
  let prompt = ''
  for await (const chunk of process.stdin) prompt += chunk
  const step = /^Step: (.+)$/m.exec(prompt)?.[1]
  const finds = JSON.parse(/^FAKE (.+)$/m.exec(prompt)?.[1] ?? '{}').finds
  const told = step === 'review' && finds ? { mode: 'text', text: finds } : step === 'repair-1' ? ${JSON.stringify({ mode: 'write', files: { 'unit.txt': 'metres\n' }, criteria })} : undefined
  if (told) prompt = 'FAKE ' + JSON.stringify(told) + '\\n' + prompt
  Object.defineProperty(process, 'stdin', { value: Readable.from([prompt]) })
}
await import(${JSON.stringify(join(release, 'packages/runtime/tests/fixtures/fake-claude.mjs'))})
`
async function serve(accounts: object[], { publishes = false, check = 'cat answer.txt && grep -qx 42 answer.txt', timeoutMinutes, rows = [] }: { publishes?: boolean; check?: string; timeoutMinutes?: number; rows?: object[] } = {}): Promise<void> {
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([
    { id: 'work', config: { slots: 1, workspaces: [{ path: repo, ...(publishes ? { pullRequest: { remote: 'origin', base: 'dev' } } : {}), check: { name: 'answer', run: check, timeoutSeconds: 60 } }] } },
    { id: 'claude-code', config: { command: claude, root: join(dir, 'attempts'), accounts, ...(timeoutMinutes === undefined ? {} : { timeoutMinutes }) } },
    ...rows,
  ]))
  host = spawn(process.execPath, [launcher, 'serve'], { cwd: dir, env: environment, stdio: ['ignore', 'pipe', 'inherit'] })
  let serving = false
  host.stdout!.on('data', () => (serving = true))
  await until('the start of the Host', () => {
    if (gone()) throw new Error('the Host did not start')
    return serving
  })
}
async function stop(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): Promise<void> {
  host!.kill(signal)
  await until('the stop of the Host', gone)
  if (signal === 'SIGTERM' && host!.exitCode !== 0) throw new Error(`the Host stopped with ${host!.exitCode ?? host!.signalCode}`)
}
try {
  run('git', ['worktree', 'add', '--quiet', '--detach', release, commit], root)
  run('corepack', ['pnpm', 'install', '--frozen-lockfile'], release)

  for (const made of [home, repo, away, join(home, 'projects', 'repo')]) mkdirSync(made, { recursive: true })
  writeFileSync(join(repo, 'README.md'), 'An invented repository.\n')
  const invented = { ...environment, GIT_AUTHOR_NAME: 'Invented', GIT_AUTHOR_EMAIL: 'invented@localhost', GIT_COMMITTER_NAME: 'Invented', GIT_COMMITTER_EMAIL: 'invented@localhost', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' }
  run('git', ['init', '--quiet', '--initial-branch=main'], repo, invented)
  run('git', ['add', '--all'], repo, invented)
  run('git', ['commit', '--quiet', '-m', 'first'], repo, invented)
  writeFileSync(join(home, 'projects', 'repo', 'memory.md'), 'The answer is a number.\n')
  const remote = join(dir, 'remote.git')
  run('git', ['init', '--quiet', '--bare', remote], dir, invented)
  run('git', ['remote', 'add', 'origin', 'https://github.com/test/project.git'], repo, invented)
  run('git', ['config', `url.${remote}.insteadOf`, 'https://github.com/test/project.git'], repo, invented)
  run('git', ['push', '--quiet', 'origin', 'main:dev'], repo, invented)
  mkdirSync(join(dir, 'bin'))
  symlinkSync(join(release, 'packages/work/tests/fixtures/gh.mjs'), join(dir, 'bin', 'gh'))
  writeFileSync(claude, wrapper(), { mode: 0o700 })
  // The stand-in `ssh` leads `checks@builder` to another home on this machine.
  symlinkSync(join(release, 'packages/work/tests/fixtures/ssh.mjs'), join(dir, 'bin', 'ssh'))
  mkdirSync(join(dir, 'builder'))
  writeFileSync(join(dir, 'bin', 'builder.json'), JSON.stringify({ home: join(dir, 'builder') }))
  const { request, socketPath } = (await import(join(release, 'packages/api/src/socket.ts'))) as typeof import('../../../../api/src/socket.ts')
  writeFileSync(github, JSON.stringify({ remote, prs: [], calls: [] }))
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  WORKS: stand-in\n  HANGS: stand-in-that-hangs\n  READS: stand-in-that-reads\n  SPENT: stand-in-out-of-quota\n', { mode: 0o600 })
  const account = (number: number, tokenRef: string, capabilities: string[]) => ({ ref: `claude-code/${number}`, tokenRef, capabilities, models: { standard: 'invented-model' } })
  const works = account(1, 'WORKS', ['develop.implement', 'brainstorm.idea'])
  const hangs = account(2, 'HANGS', ['brainstorm.synthesis'])

  await serve([works, hangs])
  system('todo', 'add', '--project', 'repo', '--id', 'colour', '--title', 'Choose a colour.', '--when', 'now')
  await finish('succeeded', change('Write the right answer.', '42'))
  await finish('failed', change('Write a wrong answer.', '41'))
  await finish('succeeded', choice('Choose the colour of the shed.', {}))
  // A client cancels a change while it runs.
  const { work: unwanted } = submit(change('Write an answer that nobody wants.', '42', { mode: 'hang', pids: join(dir, 'unwanted') }))
  await until('the change that is cancelled', () => existsSync(join(dir, 'unwanted')))
  system('work', 'cancel', '--work', unwanted)
  await end(unwanted, 'cancelled')
  await stop()

  // Pull requests, each with its review inside the Work: a clean one; then one whose important finding the writer repairs.
  const reads = account(3, 'READS', ['review.finding', 'investigate.report'])
  await serve([works, reads], { publishes: true })
  const opened = await finish('succeeded', change('Write the answer for a pull request.', '42'))
  const finds = [
    '**Important 1: the unit is missing**', 'It shows in unit.txt.', '', 'Short findings:', '- important: unit.txt:1: the unit is missing',
    'Merge evidence: important=1; tests-weakened=0; always-asked=none',
  ].join('\n')
  const repaired = await finish('succeeded', change('Write the answer with its unit.', '42', { files: { 'answer.txt': '42\n', 'unit.txt': 'none\n' }, finds }))
  // The wrapper knows the steps by the words of the prompt: a commit that words them otherwise gets a clean review.
  if (!show(repaired).steps.some((step: { id: string }) => step.id === 'repair-1')) throw new Error(`${repaired} was not repaired`)
  // The git host refuses once, and the Host opens the pull request a minute later.
  writeFileSync(github, JSON.stringify({ ...githubState(), mode: 'fail-create' }))
  const { work: refused } = submit(change('Write the answer while the git host refuses.', '42'))
  await until(`a failed publication of ${refused}`, () => show(refused).publication?.attempts.some((one: { outcome?: string }) => one.outcome === 'failed'))
  writeFileSync(github, JSON.stringify({ ...githubState(), mode: undefined }))
  await end(refused, 'succeeded')
  // Someone closes the pull request as soon as it is open, which ends its Work.
  writeFileSync(github, JSON.stringify({ ...githubState(), closeNew: true }))
  await finish('failed', change('Write the answer for a pull request that is closed.', '42'))
  writeFileSync(github, JSON.stringify({ ...githubState(), closeNew: undefined }))
  // A review and a repair that are Works of their own, then a reading of the repository and a replay. The review reads the
  // Task of the change, whose `FAKE` line comes first: the stand-in acts on it and answers with its `text`.
  await published(await finish('succeeded', { workflow: 'review', task: { title: 'Review the answer.', reviews: opened, context: 'FAKE {"mode":"text","text":"The change holds."}' } }), 'found')
  // The Host gives a repair the item of the Work it repairs.
  const { item: _item, ...repair } = change('Name the unit.', '42', { files: { 'unit.txt': 'metres\n' } })
  await published(await finish('succeeded', { ...repair, task: { ...repair.task, repairs: opened } }), 'found')
  const { project: _, ...reading } = question('investigate', 'Read what the repository says.', {})
  await finish('succeeded', { ...reading, repository: repo })
  await finish('succeeded', { ...change('Write the answer again, as a replay.', '42'), replay: 'trial', tier: 'standard' })
  await stop()

  // Another machine takes the Checks: one passes there, and one does not and comes back to be run here.
  const builder = { name: 'builder', ssh: 'checks@builder', checkout: release, node: process.execPath, checks: 1 }
  const elsewhere = { check: "cat answer.txt && grep -qx 42 answer.txt || { echo 'not 42' >&2; exit 1; }", rows: [{ id: 'checks', config: { machines: [builder] } }] }
  await serve([works], elsewhere)
  await finish('succeeded', change('Write the answer that another machine checks.', '42'))
  await finish('failed', change('Write a wrong answer that another machine checks.', '41'))
  await stop()

  // A session on a machine the settings name submits a Work, for an item of the Project's work list.
  await serve([works, hangs], { rows: [{ id: 'machines', config: { names: ['laptop'] } }] })
  const { work: sent } = (await request(socketPath(home), 'work.submit', { ...choice('Choose the colour of the door.', {}), topic: undefined, item: 'colour', key: 'colour/1' }, undefined, 'laptop')) as { work: string }
  await end(sent, 'succeeded')
  await stop()

  // A change that hangs reaches the time limit twice, the second time from the files the first one left.
  await serve([works], { timeoutMinutes: 0.1 })
  await finish('failed', change('Write the answer too slowly.', '42', { mode: 'hang', pids: join(dir, 'slow') }))
  await stop()

  // An Account that is out of quota comes first, and the next one does the step.
  await serve([account(4, 'SPENT', ['develop.implement']), works])
  await finish('succeeded', change('Write the answer after a spent quota.', '42', { quotaTokens: ['stand-in-out-of-quota'] }))
  await stop()

  // Two Accounts for two reports, both out of quota: no report has a Worker left.
  const research = ['research.investigate', 'research.synthesis', 'citations.quote']
  await serve([account(1, 'WORKS', research), account(4, 'SPENT', research)])
  await finish('failed', question('research', 'Ask two Accounts what the answer is.', { quotaTokens: ['stand-in', 'stand-in-out-of-quota'] }))
  await stop()

  // The provider blocks an Account, which pauses its provider: no other serve has this one, so none of them is paused.
  await serve([account(5, 'WORKS', ['develop.implement'])])
  await finish('failed', change('Write the answer with a blocked Account.', '42', { mode: 'apierror', message: 'Your account has been disabled.', apiStatus: 403 }))
  await stop()

  // The Host is killed under a synthesis; the next one records the loss and gives the step to another Account.
  await serve([works, hangs])
  const lost = submit(choice('Choose the colour of the gate.', { hangTokens: ['stand-in-that-hangs'], pids: join(dir, 'hangs-first') })).work
  await until('the synthesis that hangs', () => existsSync(join(dir, 'hangs-first')))
  await stop('SIGKILL')
  await serve([works, hangs, account(3, 'READS', ['brainstorm.synthesis'])])
  await until(`the end of ${lost}`, () => show(lost).status === 'succeeded')
  ended.push(lost)
  await stop()

  // The Host is killed under a change that has written a file; the next one records the loss, with the files where it keeps them.
  const stuck = account(2, 'HANGS', ['develop.implement'])
  await serve([stuck])
  // It also leaves a repository of its own, which cannot be kept with its files: the record of the loss says so.
  const nests = { run: ['sh', '-c', '[ "$CLAUDE_CODE_OAUTH_TOKEN" != stand-in-that-hangs ] || { git init --quiet nested && echo x > nested/x; }'], ran: join(dir, 'nested') }
  const half = submit(change('Write the answer after a kill.', '42', { hangTokens: ['stand-in-that-hangs'], pids: join(dir, 'hangs-change'), ...nests })).work
  await until('the change that hangs', () => existsSync(join(dir, 'hangs-change')))
  await stop('SIGKILL')
  await serve([works, stuck])
  await until(`the end of ${half}`, () => show(half).status === 'succeeded')
  ended.push(half)
  await stop()

  // Its two ideas are written and its synthesis runs when the Host stops.
  await serve([works, hangs])
  const { work, key } = submit(choice('Choose the colour of the fence.', { hangTokens: ['stand-in-that-hangs'], pids: join(dir, 'hangs') }))
  await until('the synthesis that hangs', () => existsSync(join(dir, 'hangs')))
  await stop()

  const { path: copy, artifacts: stored } = JSON.parse(run(process.execPath, [launcher, 'backup', '--to', join(dir, 'copies')], dir, environment))
  await serve([works])
  const views = { ended: ended.map(show), running: show(work) }
  const index = new DatabaseSync(join(copy, 'state.sqlite'), { readOnly: true })
  const records = index.prepare('SELECT value FROM u_system_artifacts_artifacts ORDER BY key').all().map((row) => JSON.parse(String(row.value)) as { id: string; kind: string; content: string })
  index.close()
  if (records.length !== stored) throw new Error(`the store indexes ${records.length} Artifacts and the backup copied ${stored}`)
  const read = ({ id }: { id: string }) => { const { kind, text } = system('artifact', 'read', '--artifact', id); return [id, { kind, text }] }
  const [, ...dropped] = records.filter(({ kind }) => kind === 'worker-prompt')
  const kept = records.filter((one) => !dropped.includes(one))
  // The record has the digest of the whole text, which names its file; `artifact read` can answer with a part. An Artifact of another kind can have the same text.
  const used = new Set(kept.map(({ content }) => content))
  for (const { content } of dropped) {
    const hex = content.slice('sha256:'.length)
    if (!used.has(content)) rmSync(join(copy, 'attachments/v1/files', hex.slice(0, 2), hex), { recursive: true })
  }
  rmSync(join(copy, 'attachments/v1/file-objects'), { recursive: true })
  const expected = { release: commit, ...views, key, pullRequests: githubState().prs, artifacts: Object.fromEntries(kept.map(read)) }
  writeFileSync(join(copy, 'expected.json'), `${JSON.stringify(expected, null, 1)}\n`)
  const made = ['state.sqlite', 'attachments', 'expected.json']
  // A user or a machine called `system` is named as the product is, which every store holds.
  const personal = [homedir(), userInfo().username, hostname()].filter((word) => word.toLowerCase() !== 'system')
  for (const entry of made.flatMap((name) => [name, ...(name === 'attachments' ? readdirSync(join(copy, name), { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name).slice(copy.length + 1)) : [])])) {
    if (entry === 'attachments') continue
    const text = readFileSync(join(copy, entry), 'latin1')
    // As whole words: a short user name is part of other words.
    for (const word of personal) if (new RegExp(`(?<![a-z0-9])${word.replace(/[^a-z0-9]/gi, '\\$&')}(?![a-z0-9])`, 'i').test(text)) throw new Error(`${entry} names ${word}, which is not invented`)
  }
  mkdirSync(output, { recursive: true })
  for (const name of made) {
    rmSync(join(output, name), { recursive: true, force: true })
    cpSync(join(copy, name), join(output, name), { recursive: true })
  }
} finally {
  if (!gone()) {
    host!.kill('SIGTERM')
    await until('the stop of the Host', gone).catch(() => host!.kill('SIGKILL'))
  }
  spawnSync('git', ['worktree', 'remove', '--force', release], { cwd: root })
  rmSync(dir, { recursive: true, force: true })
}
