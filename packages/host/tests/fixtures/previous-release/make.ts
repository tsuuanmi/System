/**
 * Makes the store beside this file: the records a release wrote, for the test in `work.test.ts` that opens them with
 * this tree. From the repository root, with the commit of the release that is installed:
 *
 *     node packages/host/tests/fixtures/previous-release/make.ts <commit> [<directory>]
 *
 * It runs that commit from a worktree of its own, on a home of its own, with that commit's stand-in for the `claude` CLI,
 * and stops the Host with SIGTERM while one Work runs. `host backup` of the same commit makes the copy. Everything goes
 * to `<directory>` (this one): `state.sqlite`, `attachments/`, and `expected.json`, what the release itself answers when
 * it starts again after the copy, with no Worker for the step that was stopped. Times, durations, commits and the
 * directory differ from one run to the next, and with them the IDs of the Works and Artifacts made from one; the rest is
 * equal. The Tasks are invented, and a store that names the home or the user of whoever runs this is refused.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'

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
const environment = { ...inherited, SYSTEM_HOME: home, HOME: away }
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
const change = (title: string, answer: string) => ({
  repository: repo,
  task: { title, goal: `Write the answer.\nFAKE ${JSON.stringify({ mode: 'write', files: { 'answer.txt': `${answer}\n` }, criteria })}`, context: 'An invented repository.', constraints: ['One file.'], acceptance: [{ id: 'answer', requirement: 'The answer is 42.' }] },
})
const texts = { 'idea-a': 'Paint the shed green.', 'idea-b': 'Paint the shed blue.', synthesis: 'Paint the shed green, for it hides the moss: “xanh lá”.' }
const choice = (title: string, plan: object) => ({ workflow: 'brainstorm', project: 'repo', task: { title, goal: `Choose a colour.\nFAKE ${JSON.stringify({ mode: 'text', texts, ...plan })}`, constraints: ['One colour.'] } })
const submit = ({ task, ...flags }: { task: object; [flag: string]: unknown }): { work: string; key: string } => {
  writeFileSync(join(dir, 'task.json'), JSON.stringify(task))
  return system('work', 'submit', '--task', join(dir, 'task.json'), ...Object.entries(flags).flatMap(([name, value]) => [`--${name}`, String(value)]))
}

let host: ChildProcess | undefined
const gone = () => !host || host.exitCode !== null || host.signalCode !== null
const launcher = join(release, 'packages/host/bin/host.ts')
async function serve(accounts: object[]): Promise<void> {
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([
    { id: 'work', config: { slots: 1, workspaces: [{ path: repo, check: { name: 'answer', run: 'cat answer.txt && grep -qx 42 answer.txt', timeoutSeconds: 60 } }] } },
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
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  WORKS: stand-in\n  HANGS: stand-in-that-hangs\n', { mode: 0o600 })
  const works = { ref: 'claude-code/1', tokenRef: 'WORKS', capabilities: ['develop.implement', 'brainstorm.idea'] }
  await serve([works, { ref: 'claude-code/2', tokenRef: 'HANGS', capabilities: ['brainstorm.synthesis'] }])

  const ended: string[] = []
  for (const [status, request] of [
    ['succeeded', change('Write the right answer.', '42')],
    ['failed', change('Write a wrong answer.', '41')],
    ['succeeded', choice('Choose the colour of the shed.', {})],
  ] as const) {
    const { work } = submit(request)
    const view = await until(`the end of ${work}`, () => { const now = show(work); return now.status !== 'running' && now })
    if (view.status !== status) throw new Error(`${work} ${view.status}: ${view.reason}`)
    ended.push(work)
  }
  // Its two ideas are written and its synthesis runs when the Host stops.
  const { work, key } = submit(choice('Choose the colour of the fence.', { hangTokens: ['stand-in-that-hangs'], pids: join(dir, 'hangs') }))
  await until('the synthesis that hangs', () => existsSync(join(dir, 'hangs')))
  host!.kill('SIGTERM')
  await until('the stop of the Host', gone)
  if (host!.exitCode !== 0) throw new Error(`the Host stopped with ${host!.exitCode ?? host!.signalCode}`)

  const { path: copy, artifacts: stored } = JSON.parse(run(process.execPath, [launcher, 'backup', '--to', join(dir, 'copies')], dir, environment))
  await serve([works])
  const views = { ended: ended.map(show), running: show(work) }
  const ids = [...new Set(JSON.stringify(views).match(/sha256:[0-9a-f]{64}/g))].sort()
  if (ids.length !== stored) throw new Error(`the Works name ${ids.length} of the ${stored} Artifacts of the store`)
  const read = (id: string) => { const { kind, text } = system('artifact', 'read', '--artifact', id); return [id, { kind, text }] }
  const expected = { release: commit, ...views, key, artifacts: Object.fromEntries(ids.map(read)) }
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
