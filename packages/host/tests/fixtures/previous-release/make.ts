/**
 * Makes the store beside this file: the records a release wrote, for the test in `work.test.ts` that opens them with
 * this tree. From the repository root, with the commit of the release that is installed:
 *
 *     node packages/host/tests/fixtures/previous-release/make.ts <commit> [<directory>]
 *
 * With the commit of a candidate and a directory it makes the store that the release before is to open.
 *
 * It runs that commit from a worktree of its own, on a home of its own, with that commit's stand-ins for the `claude`
 * CLI and the GitHub CLI, and a bare repository in place of the git host. It starts the Host again for each set of
 * Accounts a kind of record needs, kills it once under a running synthesis and once under a change that has written a
 * file, and at the end stops it with SIGTERM while one Work runs. `host backup` of the same commit makes the copy.
 * Everything goes to `<directory>` (this one): `state.sqlite`, `attachments/`, and `expected.json`, what the release
 * itself answers when it starts again after the copy, with no Worker for the step that was stopped, and the pull
 * requests its `gh` then held. Times, durations, commits and the directory differ from one run to the next, and with
 * them the IDs of the Works and Artifacts made from one; the rest is equal. The Tasks are invented, and a store that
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
  task: { title, goal: `Write the answer.\nFAKE ${JSON.stringify({ mode: 'write', files: { 'answer.txt': `${answer}\n` }, criteria, ...plan })}`, context: 'An invented repository.', constraints: ['One file.'], acceptance: [{ id: 'answer', requirement: 'The answer is 42.' }] },
})
const texts = { 'idea-a': 'Paint the shed green.', 'idea-b': 'Paint the shed blue.', synthesis: 'Paint the shed green, for it hides the moss: “xanh lá”.' }
const choice = (title: string, plan: object) => ({ workflow: 'brainstorm', project: 'repo', task: { title, goal: `Choose a colour.\nFAKE ${JSON.stringify({ mode: 'text', texts, ...plan })}`, constraints: ['One colour.'] } })
const question = (workflow: string, title: string, plan: object) => ({ workflow, project: 'repo', task: { title, goal: `Say what the answer is.\nFAKE ${JSON.stringify({ mode: 'text', text: 'The answer is a number.', ...plan })}`, decides: 'Whether the answer is kept.', evidence: 'A file that names it.' } })
const submit = ({ task, ...flags }: { task: object; [flag: string]: unknown }): { work: string; key: string } => {
  writeFileSync(join(dir, 'task.json'), JSON.stringify(task))
  return system('work', 'submit', '--task', join(dir, 'task.json'), ...Object.entries(flags).flatMap(([name, value]) => [`--${name}`, String(value)]))
}
const ended: string[] = []
async function finish(status: 'succeeded' | 'failed', request: Parameters<typeof submit>[0]): Promise<string> {
  const { work } = submit(request)
  const view = await until(`the end of ${work}`, () => { const now = show(work); return now.status !== 'running' && now })
  if (view.status !== status) throw new Error(`${work} ${view.status}: ${view.reason}`)
  ended.push(work)
  return work
}
/** A pull request is opened, or a review posted, after the Work has ended. */
const published = (work: string, outcome: string) => until(`a publication of ${work} with the outcome ${outcome}`, () => {
  const attempt = show(work).publication?.attempts.at(-1)
  if (attempt && attempt.outcome !== outcome) throw new Error(`${work} ${attempt.outcome}: ${attempt.reason}`)
  return attempt
})

let host: ChildProcess | undefined
const gone = () => !host || host.exitCode !== null || host.signalCode !== null
const launcher = join(release, 'packages/host/bin/host.ts')
async function serve(accounts: object[], publishes = false): Promise<void> {
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([
    { id: 'work', config: { slots: 1, workspaces: [{ path: repo, ...(publishes ? { pullRequest: { remote: 'origin', base: 'dev' } } : {}), check: { name: 'answer', run: 'cat answer.txt && grep -qx 42 answer.txt', timeoutSeconds: 60 } }] } },
    { id: 'claude-code', config: { command: join(release, 'packages/runtime/tests/fixtures/fake-claude.mjs'), root: join(dir, 'attempts'), accounts } },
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
  writeFileSync(github, JSON.stringify({ remote, prs: [], calls: [] }))
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  WORKS: stand-in\n  HANGS: stand-in-that-hangs\n  READS: stand-in-that-reads\n  SPENT: stand-in-out-of-quota\n', { mode: 0o600 })
  const account = (number: number, tokenRef: string, capabilities: string[]) => ({ ref: `claude-code/${number}`, tokenRef, capabilities, models: { standard: 'invented-model' } })
  const works = account(1, 'WORKS', ['develop.implement', 'brainstorm.idea'])
  const hangs = account(2, 'HANGS', ['brainstorm.synthesis'])

  await serve([works, hangs])
  await finish('succeeded', change('Write the right answer.', '42'))
  await finish('failed', change('Write a wrong answer.', '41'))
  await finish('succeeded', choice('Choose the colour of the shed.', {}))
  await stop()

  // Pull requests: opened, found again, refused by the git host, reviewed and repaired; then a reading of the repository and a replay.
  await serve([works, account(3, 'READS', ['review.finding', 'investigate.report'])], true)
  const opened = await finish('succeeded', change('Write the answer for a pull request.', '42'))
  await published(opened, 'opened')
  system('work', 'publish', '--work', opened)
  await published(opened, 'found')
  writeFileSync(github, JSON.stringify({ ...githubState(), mode: 'fail-create' }))
  await published(await finish('succeeded', change('Write the answer while the git host refuses.', '42')), 'failed')
  writeFileSync(github, JSON.stringify({ ...githubState(), mode: undefined }))
  // The review reads the Task of the change, whose `FAKE` line comes first: the stand-in acts on it and answers with its `text`.
  const reviewed = await finish('succeeded', change('Write the answer with its unit.', '42', { files: { 'answer.txt': '42\n', 'unit.txt': 'none\n' } }))
  await published(reviewed, 'opened')
  await published(await finish('succeeded', { workflow: 'review', task: { title: 'Review the unit.', reviews: reviewed, context: 'FAKE {"mode":"text","text":"The change holds."}' } }), 'opened')
  const repair = change('Name the unit.', '42', { files: { 'unit.txt': 'metres\n' } })
  await published(await finish('succeeded', { ...repair, task: { ...repair.task, repairs: reviewed } }), 'found')
  const { project: _, ...reading } = question('investigate', 'Read what the repository says.', {})
  await finish('succeeded', { ...reading, repository: repo })
  await finish('succeeded', { ...change('Write the answer again, as a replay.', '42'), replay: 'trial', tier: 'standard' })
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
  const half = submit(change('Write the answer after a kill.', '42', { hangTokens: ['stand-in-that-hangs'], pids: join(dir, 'hangs-change') })).work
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
  const ids = index.prepare('SELECT key FROM u_system_artifacts_artifacts ORDER BY key').all().map((row) => String(row.key))
  index.close()
  if (ids.length !== stored) throw new Error(`the store indexes ${ids.length} Artifacts and the backup copied ${stored}`)
  const read = (id: string) => { const { kind, text } = system('artifact', 'read', '--artifact', id); return [id, { kind, text }] }
  const expected = { release: commit, ...views, key, pullRequests: githubState().prs, artifacts: Object.fromEntries(ids.map(read)) }
  writeFileSync(join(copy, 'expected.json'), `${JSON.stringify(expected, null, 1)}\n`)
  const made = ['state.sqlite', 'attachments', 'expected.json']
  const personal = [homedir(), userInfo().username, hostname()]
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
