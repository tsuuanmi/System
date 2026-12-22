/** The command as a child process, against a stand-in Host on a real socket, a stand-in `gh`, and real git repositories. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { perform, type Handlers, type WorkView } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { Repository } from '@system/reports/github'
import { commitTree, git, tipOf, treeOn } from '../../reports/tests/support/remote.ts'

const ROOT = join(import.meta.dirname, '..', '..', '..')
const ENTRY = join(import.meta.dirname, '..', 'bin', 'gate.ts')
const GH = join(import.meta.dirname, 'fixtures', 'gh.ts')
/** A bound for a run that hangs. One run takes seconds, and many times that on a machine others compute on. */
const LIMIT = 10 * 60_000
const ADDRESS = 'https://github.com/example/system.git'
const URL = 'https://github.com/example/system/pull/7'
const CLEAN = 'The change holds.\n\nMerge evidence: important=0; tests-weakened=0; always-asked=none\n'
const line = (important: number, tests: number, asked: string) => `Read.\n\nMerge evidence: important=${important}; tests-weakened=${tests}; always-asked=${asked}\n`
const lines = (count: number, word = 'line') => Array.from({ length: count }, (_, at) => `${word} ${at}\n`).join('')

const catalog = (more = '', allow = 'false') => `packages:\n  - "packages/*"\nallowBuilds:\n  koffi: ${allow}\ncatalog:\n  zod: ~4.6.6\n${more}`
/** A lock file as pnpm writes one: two documents, the first for pnpm itself. */
const lock = ({ zod = '4.6.6', packages = [] as string[], importer = '', catalog = '~4.6.6', takes = '{}', more = '' } = {}) => `---
lockfileVersion: '9.0'
packages:
  'pnpm@12.0.0':
    resolution: {integrity: sha512-pnpm}
---
lockfileVersion: '9.0'
catalogs:
  default:
    zod:
      specifier: ${catalog}
      version: 4.6.6
importers:
  packages/api:
    dependencies:
      zod:
        specifier: 'catalog:'
        version: ${zod}
${importer}packages:
${['zod@4.6.6', 'yaml@2.9.1', ...packages].map(key => `  '${key}':\n    resolution: {integrity: sha512-${key}}\n`).join('')}snapshots:
  zod@4.6.6: ${takes}
  yaml@2.9.1: {}
${more}`

const BASE = {
  'README.md': 'System\n',
  'packages/api/src/a.ts': 'export const a = 1\n',
  'packages/api/tests/a.test.ts': "test('a', () => { assert.equal(a, 1) })\n",
  'pnpm-workspace.yaml': catalog(),
  'pnpm-lock.yaml': lock(),
  'package.json': '{ "name": "system" }\n',
}

interface Review { worker?: string; text?: string; head?: string; url?: string; status?: WorkView['status'] }
type Files = Record<string, string | Buffer | undefined>
interface Setup {
  /** Files of `dev` beside those of BASE. */
  base?: Files
  /** The files of the pull request's one commit; `undefined` removes one. */
  change?: Files
  reviews?: Review[]
}

async function site(t: TestContext, { base: more = {}, change = { 'packages/api/src/a.ts': 'export const a = 2\n' }, reviews = [{}] }: Setup = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-gate-'))
  const [home, bin, state, remote, checkout] = [join(dir, 'home'), join(dir, 'bin'), join(dir, 'gh.json'), join(dir, 'system.git'), join(dir, 'checkout')]
  mkdirSync(home)
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${GH}' "$@"\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  git(remote, ['init', '--quiet', '--bare'])
  const commit = (parents: string[], files: Files, tree = treeOn(remote, parents[0], files)) => commitTree(remote, tree, parents, 'a commit')
  const base = commit([], { ...BASE, ...more })
  git(remote, ['update-ref', 'refs/heads/dev', base])
  execFileSync('git', ['clone', '--quiet', remote, checkout], { stdio: 'pipe' })
  const local = (...args: string[]) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8', stdio: 'pipe' })
  local('config', 'remote.origin.url', ADDRESS)
  local('config', `url.${remote}.insteadOf`, ADDRESS)

  const head = commit([base], change)
  git(remote, ['update-ref', 'refs/heads/topic', head])
  const github = {
    repository: 'example/system', remote,
    pull: { number: 7, state: 'open', html_url: URL, head: { sha: head }, base: { ref: 'dev' } },
    checks: [{ name: 'check', status: 'completed', conclusion: 'success' as string | null }, { name: 'docs', status: 'completed', conclusion: 'success' as string | null }],
    statuses: [] as { context: string; state: string }[],
    threads: [{ isResolved: true, path: 'README.md' }],
  }
  const save = () => writeFileSync(state, JSON.stringify(github))
  save()

  const works = new Map<string, WorkView>()
  const artifacts = new Map<string, string>()
  const review = ({ worker = 'codex/1', text = CLEAN, head: read = head, url = URL, status = 'succeeded' }: Review = {}): string => {
    const id = `w-${String(works.size + 1).padStart(16, '0')}`
    artifacts.set(`result-${id}`, text)
    works.set(id, {
      id, status, workflow: { id: 'review', version: 2 }, task: `task-${id}`, integration: { state: 'none' }, acceptance: 'unverified', events: 1,
      admittedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
      reviews: { work: 'w-reviewed', number: 7, url, head: read, mergeBase: base },
      steps: [{ id: 'review', kind: 'worker', state: 'succeeded', attempts: [{ id: `${id}.review.1`, status: 'succeeded', worker }] }],
      ...(status === 'succeeded' ? { result: `result-${id}` } : {}),
    })
    return id
  }
  for (const one of reviews) review(one)
  const handlers = {
    'work.list': () => ({ works: [...works.values()].map(({ id, status, admittedAt, workflow }) => ({ id, status, admittedAt, workflow: workflow.id })) }),
    'work.show': ({ work }) => works.get(work)!,
    // A text comes in short parts, as a long one does, so its last line is never in the first.
    'artifact.read': ({ artifact, offset = 0 }) => {
      const text = artifacts.get(artifact)!
      const next = offset + 40
      const rest = next < text.length
      return { id: artifact, kind: 'text', bytes: text.length, offset, text: text.slice(offset, next), more: rest, ...(rest ? { next } : {}) }
    },
  } as Partial<Handlers> as Handlers
  const served = await serve(socketPath(home), (name, params) => perform(handlers, name, params))
  t.after(async () => {
    await served.close()
    rmSync(dir, { recursive: true, force: true })
  })

  return {
    dir, base, head, remote, checkout, github, save, review, works, commit, local, close: () => served.close(),
    calls: () => (existsSync(`${state}.calls`) ? readFileSync(`${state}.calls`, 'utf8').trim().split('\n') : []),
    /** The head of the pull request moves to `sha`. */
    at: (sha: string) => { github.pull.head.sha = sha; git(remote, ['update-ref', 'refs/heads/topic', sha]); save() },
    /** A commit on `dev`. */
    advance: (files: Record<string, string>): string => {
      const next = commit([tipOf(remote, 'dev')!], files)
      git(remote, ['update-ref', 'refs/heads/dev', next])
      return next
    },
    /** The tree git's own merge of two commits gives. */
    merged: (one: string, other: string): string => git(remote, ['merge-tree', '--write-tree', one, other]).trim(),
    run: (args: string[] = ['7'], env: Record<string, string> = {}): Promise<{ status: number | null; answer: string; out: string; err: string }> => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [ENTRY, ...args], { cwd: checkout, env: { ...process.env, HOME: dir, SYSTEM_HOME: home, GH_STATE: state, PATH: `${bin}${delimiter}${process.env.PATH}`, ...env }, timeout: LIMIT })
      let out = ''
      let err = ''
      child.stdout.on('data', chunk => { out += chunk })
      child.stderr.on('data', chunk => { err += chunk })
      child.on('error', reject)
      child.on('close', status => resolve({ status, answer: out.split('\n')[0]!, out, err }))
    }),
  }
}
type Site = Awaited<ReturnType<typeof site>>

/** Any character that is not printed, but the end of a line. */
const CONTROL = /[^\n\P{C}]/u
const STATUS: Record<string, number> = { merge: 0, 'not-yet': 3, ask: 4 }
async function answers(here: Site, answer: 'merge' | 'not-yet' | 'ask', ...reasons: RegExp[]): Promise<string> {
  const got = await here.run()
  assert.deepEqual([got.answer, got.status], [answer, STATUS[answer]], got.out + got.err)
  for (const reason of reasons) assert.match(got.out, reason)
  assert.doesNotMatch(got.out, CONTROL)
  return got.out
}

const CHECK = 'CI, the Check or the code that runs or contains it'
const LOGINS = 'logins or credentials'
const PERMISSIONS = 'permissions'
const RULE = 'the merge rule'
const INSTALL = 'how packages are installed'
/** Every file asked about whole, by what it holds. */
const FILES: Record<string, string[]> = {
  [CHECK]: ['.github/workflows/check.yml', '.nvmrc', 'package.json', 'packages/git/src/index.ts', 'packages/verification/package.json', 'packages/verification/src/checks.ts', 'packages/verification/src/contain.ts', 'packages/work/src/processes.ts', 'packages/work/workflows/development.yml', 'scripts/docs.py', 'tsconfig.json'],
  [LOGINS]: [
    'packages/host/src/backup.ts', 'packages/host/src/release.ts', 'packages/host/src/scratch.ts', 'packages/host/src/settings.ts', 'packages/runtime/src/claude-code.ts', 'packages/runtime/src/codex.ts',
    ...['chatgpt/http', 'chatgpt/index', 'deepseek/index', 'gemini/http', 'gemini/index', 'kimi/index', 'muse/index'].map(name => `packages/website/src/providers/${name}.ts`),
    'packages/website/src/row.ts', 'packages/website/src/secrets.ts', 'packages/work/src/accounts.ts',
  ],
  [PERMISSIONS]: ['.claude/settings.json', 'packages/host/cordis.yml'],
  [RULE]: ['CLAUDE.md', 'packages/gate/README.md', 'packages/gate/bin/gate.ts', 'packages/gate/package.json', 'packages/gate/src/index.ts', 'packages/gate/src/rule.ts', 'packages/reports/src/github.ts', 'packages/work/workflows/review.yml'],
  [INSTALL]: ['.npmrc', 'packages/api/.pnpmfile.cjs'],
}
/** Files the repository may hold and does not. */
const ABSENT = ['.claude/settings.json', ...FILES[INSTALL]!]
/** Every part asked about: what it holds, its file and its name, which is a Markdown heading or a declaration. */
const PARTS: [string, string, string[]][] = [
  [CHECK, 'packages/work/src/index.ts', ['runCheck', 'integrate', 'advance']],
  [LOGINS, 'packages/runtime/src/index.ts', ['spawn', 'KEEP', 'workerEnv']],
  [LOGINS, 'packages/work/src/publish.ts', ['publicationGuard']],
  [PERMISSIONS, 'docs/decisions/ADR-0009-development-phase.md', ['Decision']],
  [PERMISSIONS, 'packages/runtime/src/index.ts', ['GIT_SSH_REFUSAL']],
  [RULE, '.agents/project.md', ['Rules']],
  [RULE, '.agents/skills/orchestration/SKILL.md', ['5. Prove the result', '6. Merge']],
  [RULE, '.agents/skills/release/SKILL.md', ['1. Ask once', '2. Merge into `dev`', '4. Move `main`, update the Host']],
  [RULE, 'AGENTS.md', ['Work in the workspace', 'Boundaries']],
  [RULE, 'docs/decisions/ADR-0010-task-and-pull-request.md', ['Review and merge', 'Who acts']],
  [RULE, 'docs/operations/work-and-clients.md', ["Record an operator's answer", 'From a Work to `dev`', 'Ask for a review']],
  [RULE, 'packages/mcp/skills/system/SKILL.md', ['5. Prove the result', '7. When to ask the operator']],
  [RULE, 'packages/work/src/index.ts', ['capable', 'candidates', 'barredFor', 'login', 'loginOf', 'writersOf', 'admitReview']],
]
const source = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
/** `text` with the part `name` changed where it ends: a section under it at its end, or the end of the line that closes the declaration. */
function edited(text: string, name: string): string {
  const lines = text.split('\n')
  const opens = lines.flatMap((line, at) => (/^#+ /.test(line) ? line.replace(/^#+ /, '') === name : new RegExp(`^ *(?:export )?(?:async )?(?:const|function) ${name}\\b`).test(line)) ? [at] : [])
  assert.equal(opens.length, 1, `${name} opens one part of its file`)
  const at = opens[0]!
  const [, marks, indent] = /^(#*)( *)/.exec(lines[at]!)!
  if (marks) {
    const next = lines.findIndex((line, index) => index > at && new RegExp(`^#{1,${marks.length}} `).test(line))
    lines.splice(next < 0 ? lines.length : next, 0, `${marks}# Changed`, '')
  } else lines[lines[at]!.endsWith('{') ? lines.indexOf(`${indent}}`, at) : at] += ' // changed'
  return lines.join('\n')
}
/** What the answer says the change touches, by kind. */
const touched = (out: string): Record<string, string[]> =>
  Object.fromEntries([...out.matchAll(/^ask: the change touches (.+?): (.+)$/gm)].map(([, kind, what]) => [kind, what!.split('; ').sort()]))

// One after another: the setup runs `git` synchronously, and beside another test it would keep that test's stand-in Host from answering in time.
describe('gate', () => {
  test('a pull request with all its evidence is `merge` with what was met, and nothing is written', { timeout: LIMIT }, async t => {
    const here = await site(t)
    const held = () => [here.local('for-each-ref'), here.local('count-objects', '-v'), git(here.remote, ['for-each-ref'])]
    // The head is not in the checkout, so the command has to fetch it.
    const before = held()
    await answers(here, 'merge', /met: .*`check`/, /met: .*newest dev/, /met: .*conversation/, /met: .*w-0000000000000001/)
    assert.deepEqual(held(), before, 'no ref and no object is written to the checkout or the remote')
    assert.deepEqual(here.calls().filter(call => !call.startsWith('GET ') && call !== 'POST graphql'), [])
  })

  test('what cannot be read is a failure with its own exit status, never an answer', { timeout: LIMIT }, async t => {
    const here = await site(t)
    const failed = async (args: string[], why: RegExp) => {
      const got = await here.run(args)
      assert.deepEqual([got.status, got.out], [1, ''], got.err)
      assert.match(got.err, why)
      assert.doesNotMatch(got.err, CONTROL)
    }
    await failed([], /usage: gate <pull request number>/)
    await failed(['7', '--merge'], /usage/)
    await failed(['8'], /HTTP 404/)
    await here.close()
    await failed(['7'], /not.connected|no Host/i)
  })

  test('a GraphQL mutation is refused before `gh` is started', () => {
    const path = process.env.PATH
    // Were it not refused, it would find no `gh` here.
    process.env.PATH = ''
    try {
      assert.throws(() => void new Repository('example/system').query('mutation { a }', {}).catch(() => {}), /not a GraphQL query/)
    } finally {
      process.env.PATH = path
    }
  })

  test('the fetch reaches the ssh agent', { timeout: LIMIT }, async t => {
    const here = await site(t)
    const [ssh, seen] = [join(here.dir, 'ssh'), join(here.dir, 'agent')]
    writeFileSync(ssh, `printf %s "$SSH_AUTH_SOCK" > '${seen}'\nexec git upload-pack '${here.remote}'\n`)
    here.local('config', 'remote.origin.url', 'git@github.com:example/system.git')
    here.local('config', 'ssh.variant', 'simple')
    const got = await here.run(['7'], { GIT_SSH_COMMAND: `sh '${ssh}'`, SSH_AUTH_SOCK: '/run/agent.sock' })
    assert.equal(got.answer, 'merge', got.err)
    assert.equal(readFileSync(seen, 'utf8'), '/run/agent.sock')
  })

  const missing: [string, Setup, (here: Site) => unknown, RegExp][] = [
    ['a red `check`', {}, here => { here.github.checks[0]!.conclusion = 'failure' }, /missing: .*check `check` .*failure/],
    ['a running check', {}, here => { here.github.checks[1] = { name: 'docs\u001b[2J\u202e', status: 'in_progress', conclusion: null } }, /missing: .*check `docs.*` .*in_progress/],
    ['no `check` at all', {}, here => { here.github.checks.shift() }, /missing: .*check `check` did not run/],
    ['a skipped `check`', {}, here => { here.github.checks[0]!.conclusion = 'skipped' }, /missing: .*check `check` .*skipped/],
    ['a red check past the first page', {}, here => { here.github.checks.push(...Array.from({ length: 100 }, (_, at) => ({ name: `more ${at}`, status: 'completed', conclusion: at === 99 ? 'cancelled' : 'success' }))) }, /missing: .*`more 99` .*cancelled/],
    ['a pending commit status', {}, here => { here.github.statuses.push({ context: 'deploy', state: 'pending' }) }, /missing: .*`deploy` .*pending/],
    ['a head without the newest dev', {}, here => { here.advance({ 'other.md': 'x\n' }) }, /missing: .*does not hold the newest dev/],
    ['an open conversation', {}, here => { here.github.threads.push(...Array.from({ length: 100 }, () => ({ isResolved: true, path: 'a' })), { isResolved: false, path: 'packages/api/src/a.ts' }) }, /missing: .*conversation .*packages\/api\/src\/a\.ts/],
    ['a closed pull request', {}, here => { here.github.pull.state = 'closed' }, /missing: .*closed/],
    ['no review', { reviews: [] }, () => {}, /missing: .*no review Work/],
    ['a review of another pull request', { reviews: [{ url: 'https://github.com/example/other/pull/7' }] }, () => {}, /missing: .*no review Work/],
    ['a review that failed', { reviews: [{ status: 'failed' }] }, () => {}, /missing: .*no review Work/],
    ['a review of the head that is still running, beside a clean one', { reviews: [{}, { status: 'running' }] }, () => {}, /missing: .*w-0000000000000002 .*still running/],
    ['a review of another head', { reviews: [{ head: 'a'.repeat(40) }] }, () => {}, /missing: .*w-0000000000000001 read a{40}/],
    ['a review without the fixed line', { reviews: [{ text: 'No important finding.\n' }] }, () => {}, /missing: .*w-0000000000000001 .*fixed line/],
    ['the fixed line before the end', { reviews: [{ text: `${CLEAN}\nimportant: it is broken.\n` }] }, () => {}, /missing: .*fixed line/],
    ['a kind the line does not have', { reviews: [{ text: line(0, 0, 'money') }] }, () => {}, /missing: .*fixed line/],
    ['an important finding, beside a clean review', { reviews: [{}, { text: line(2, 0, 'none'), worker: 'claude-code/1' }] }, () => {}, /missing: .*w-0000000000000002 names 2 important/],
    ['a large change with one review', { change: { 'packages/api/src/a.ts': lines(201) } }, () => {}, /missing: .*two providers/],
    ['a large change with two reviews by one provider', { change: { 'packages/api/src/a.ts': lines(201) }, reviews: [{ worker: 'codex/1' }, { worker: 'codex/2' }] }, () => {}, /missing: .*two providers/],
  ]
  for (const [name, setup, arrange, reason] of missing) {
    test(`${name} is \`not-yet\``, { timeout: LIMIT }, async t => {
      const here = await site(t, setup)
      arrange(here)
      here.save()
      await answers(here, 'not-yet', reason)
    })
  }

  test('a large change with reviews by two providers is `merge`, also when one writes the fixed line in backticks', { timeout: LIMIT }, async t => {
    await answers(await site(t, { change: { 'packages/api/src/a.ts': lines(201) }, reviews: [{ worker: 'codex/1' }, { worker: 'claude-code/1', text: 'Read.\n\n`Merge evidence: important=0; tests-weakened=0; always-asked=none`\n' }] }), 'merge')
  })

  test('200 lines outside tests and documents are not large', { timeout: LIMIT }, async t => {
    // 199 added and 1 deleted.
    await answers(await site(t, { change: { 'packages/api/src/a.ts': lines(199), 'docs/long.md': lines(500), 'packages/api/tests/b.test.ts': lines(500) } }), 'merge')
  })

  test('a review still counts over merges of dev that are git\'s own, and over no other commit', { timeout: LIMIT }, async t => {
    const here = await site(t)
    const one = here.advance({ 'one.md': 'one\n' })
    const first = here.commit([here.head, one], {}, here.merged(here.head, one))
    const two = here.advance({ 'two.md': 'two\n' })
    const second = here.commit([first, two], {}, here.merged(first, two))
    here.at(second)
    await answers(here, 'merge', /met: .*w-0000000000000001/)

    const unread = /missing: .*w-0000000000000001 read/
    // A merge changed by hand.
    const byHand = here.commit([first, two], {}, treeOn(here.remote, here.merged(first, two), { 'packages/api/src/a.ts': 'export const a = 3\n' }))
    here.at(byHand)
    await answers(here, 'not-yet', unread)
    // An ordinary commit on top of a clean merge.
    here.at(here.commit([second], { 'more.md': 'more\n' }))
    await answers(here, 'not-yet', unread)
    // A clean merge of a branch that is not dev.
    const side = here.commit([two], { 'side.md': 'side\n' })
    here.at(here.commit([second, side], {}, here.merged(second, side)))
    await answers(here, 'not-yet', unread)
  })

  test('a merge of dev that needed a conflict solved is not clean', { timeout: LIMIT }, async t => {
    const here = await site(t)
    const dev = here.advance({ 'packages/api/src/a.ts': 'export const a = 9\n' })
    here.at(here.commit([here.head, dev], {}, treeOn(here.remote, here.head, {})))
    await answers(here, 'not-yet', /missing: .*w-0000000000000001 read/)
  })

  test('each file and each named part that is always asked about is `ask` when it changes', { timeout: LIMIT }, async t => {
    const base: Record<string, string> = {}
    const change: Record<string, string> = {}
    for (const path of Object.values(FILES).flat()) {
      base[path] = ABSENT.includes(path) ? '' : source(path)
      change[path] = `${base[path]}\n`
    }
    for (const [, path, names] of PARTS) {
      base[path] ??= source(path)
      for (const name of names) change[path] = edited(change[path] ?? base[path], name)
    }
    const out = await answers(await site(t, { base, change }), 'ask')
    const expected = structuredClone(FILES)
    for (const [kind, path, names] of PARTS) expected[kind]!.push(...names.map(name => `${path} (${name})`))
    for (const paths of Object.values(expected)) paths.sort()
    assert.deepEqual(touched(out), expected)
  })

  test('another part of such a file, and an edited test, give no reason to ask', { timeout: LIMIT }, async t => {
    const others: [string, string[]][] = [
      ['docs/operations/work-and-clients.md', ['Write a Task', 'Submit once', 'Read the report']],
      ['.agents/skills/orchestration/SKILL.md', ['1. Take over', '2. Choose who does it', '7. Hand over']],
      ['AGENTS.md', ['Documents']],
      ['packages/mcp/skills/system/SKILL.md', ['4. Submit once, then follow the ID']],
      ['packages/work/src/index.ts', ['boundedLog', 'running', 'bind', 'titleOf']],
      ['packages/verification/src/citations.ts', ['checkCitations']],
      ['packages/runtime/src/index.ts', ['clip', 'runAttempt']],
      ['packages/website/src/providers/kimi/protocol.ts', ['answerText']],
    ]
    const base = Object.fromEntries(others.map(([path]) => [path, source(path)]))
    const change = Object.fromEntries(others.map(([path, names]) => [path, names.reduce((text, name) => edited(text, name), base[path]!)]))
    const kept = "test('real', { skip: !process.env.REAL }, () => { assert.ok(1) })\n"
    await answers(await site(t, {
      base: { ...base, 'packages/api/tests/kept.test.ts': kept },
      change: {
        ...change,
        'packages/api/tests/a.test.ts': "test('a', () => { assert.equal(a, 2) })\n",
        'packages/api/tests/kept.test.ts': `test('new', () => { assert.ok(2) })\n${kept}`,
      },
    }), 'merge')
  })

  test('a named part that was removed or renamed is `ask`', { timeout: LIMIT }, async t => {
    const [skill, code, guide] = ['.agents/skills/orchestration/SKILL.md', 'packages/work/src/index.ts', 'AGENTS.md']
    const out = await answers(await site(t, {
      base: { [skill]: source(skill), [code]: source(code), [guide]: source(guide) },
      change: {
        [skill]: source(skill).replace('\n## 6. Merge\n', '\n## 6. Merging\n'),
        [code]: source(code).replace('const runCheck =', 'const runTheCheck ='),
        // Its heading is text of a code block, and no longer a heading.
        [guide]: source(guide).replace('\n## Boundaries\n', '\n```\n## Boundaries\n```\n'),
      },
    }), 'ask')
    const gone = 'on one side only'
    assert.deepEqual(touched(out), { [CHECK]: [`${code} (runCheck, ${gone})`], [RULE]: [`${skill} (6. Merge, ${gone})`, `${guide} (Boundaries, ${gone})`].sort() })
  })

  test('a test that is removed, thinned or skipped is `ask`, whatever colour git writes', { timeout: LIMIT }, async t => {
    const whole = "test('a', async context => {\n  assert.equal(1, 1)\n  assert(2)\n})\ntest('b', () => {})\n"
    const changed: Record<string, [string | undefined, RegExp]> = {
      removed: [undefined, /is removed/],
      commented: [whole.replace("test('b'", "// test('b'"), /fewer tests/],
      thinned: [whole.replace('  assert(2)\n', ''), /fewer assertions/],
      method: [`${whole}test.skip('c', () => {})\n`, /skipped or isolated/],
      only: [whole.replace("test('b'", "test.only('b'"), /skipped or isolated/],
      option: [`${whole}test('c', { skip: true }, () => {})\n`, /skipped or isolated/],
      shorthand: [`${whole}test('c', { skip }, () => {})\n`, /skipped or isolated/],
      context: [whole.replace('  assert(2)\n', '  assert(2)\n  context.skip()\n'), /skipped or isolated/],
    }
    const files = Object.entries(changed).map(([name, [text, why]]) => ({ path: `packages/api/tests/${name}.test.ts`, text, why }))
    const here = await site(t, { base: Object.fromEntries(files.map(({ path }) => [path, whole])), change: Object.fromEntries(files.map(({ path, text }) => [path, text])) })
    here.local('config', 'color.ui', 'always')
    const reasons = (await answers(here, 'ask')).split('\n').filter(line => line.startsWith('ask: '))
    for (const { path, why } of files) assert.match(reasons.filter(reason => reason.includes(path)).join(), why)
    assert.equal(reasons.length, files.length, 'one reason for each file')
  })

  const asked: [string, Files, RegExp][] = [
    ['a script of a package, which an install may run', { 'packages/api/package.json': '{ "scripts": { "postinstall": "x" } }\n' }, /ask: .*install script/],
    ['a dependency added to the catalog', { 'pnpm-workspace.yaml': catalog('  left-pad: 1.0.0\n') }, /ask: .*catalog.*left-pad/],
    ['a version raised in the catalog', { 'pnpm-workspace.yaml': catalog().replace('~4.6.6', '~4.7.0') }, /ask: .*catalog.*zod/],
    ['an `allowBuilds` answer', { 'pnpm-workspace.yaml': catalog('', 'true') }, /ask: .*allowBuilds/],
    ['a package added to the lock file', { 'pnpm-lock.yaml': lock({ packages: ['left-pad@1.0.0'] }) }, /ask: .*pnpm-lock\.yaml.*left-pad@1\.0\.0/],
    ['a version a package moves to', { 'pnpm-lock.yaml': lock({ zod: '2.9.1' }) }, /ask: .*pnpm-lock\.yaml: moves zod of packages\/api/],
    ['another version for a package to take', { 'pnpm-lock.yaml': lock({ takes: '{dependencies: {yaml: 2.9.1}}' }) }, /ask: .*pnpm-lock\.yaml: changes what zod@4\.6\.6 takes/],
    ['a catalog of the lock file', { 'pnpm-lock.yaml': lock({ catalog: '~4.7.0' }) }, /ask: .*pnpm-lock\.yaml: changes the catalog default/],
    ['a document added to the lock file', { 'pnpm-lock.yaml': lock({ more: "---\nlockfileVersion: '9.0'\n" }) }, /ask: .*pnpm-lock\.yaml: the number of its documents changes/],
    ['a binary file', { 'packages/api/logo.png': Buffer.from([0, 1, 2]) }, /ask: .*logo\.png is binary/],
    ['a lock file that cannot be read', { 'pnpm-lock.yaml': '{\n' }, /ask: .*pnpm-lock\.yaml/],
  ]
  for (const [name, change, reason] of asked) {
    test(`${name} is \`ask\``, { timeout: LIMIT }, async t => {
      await answers(await site(t, { change }), 'ask', reason)
    })
  }

  test('a kind or a weakened test that the review names is `ask`, and so is a base that is not dev', { timeout: LIMIT }, async t => {
    const here = await site(t, { reviews: [{ text: line(0, 1, 'credentials, dependency') }] })
    here.github.pull.base.ref = 'main'
    here.save()
    await answers(here, 'ask', /ask: .*w-0000000000000001 names 1 test/, /ask: .*w-0000000000000001 names .*credentials, dependency/, /ask: .*into main/)
  })

  test('a review without the fixed line beside one that has it is `ask`', { timeout: LIMIT }, async t => {
    await answers(await site(t, { reviews: [{}, { text: 'No important finding.\n' }] }), 'ask', /ask: .*w-0000000000000002 does not end with the fixed line/)
  })

  test('a workspace package that takes a version already in the lock file is no new dependency', { timeout: LIMIT }, async t => {
    const importer = `  packages/new:\n    dependencies:\n      yaml:\n        specifier: 'catalog:'\n        version: 2.9.1\n`
    await answers(await site(t, { change: { 'pnpm-lock.yaml': lock({ importer }), 'packages/new/package.json': '{ "dependencies": { "yaml": "catalog:" } }\n' } }), 'merge')
  })

  test('what is missing comes first, with what the operator would then be asked', { timeout: LIMIT }, async t => {
    await answers(await site(t, { change: { '.github/workflows/check.yml': 'on: push\n' }, reviews: [] }), 'not-yet', /missing: .*no review Work/, /ask: .*CI, the Check/)
  })
})
