/** The command as a child process, against a stand-in Host on a real socket, a stand-in `gh`, and real git repositories. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { perform, type Handlers, type WorkView } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { commitTree, git, tipOf, treeOn } from '../../reports/tests/support/remote.ts'

const ENTRY = join(import.meta.dirname, '..', 'bin', 'gate.ts')
const GH = join(import.meta.dirname, 'fixtures', 'gh.ts')
const ADDRESS = 'https://github.com/example/system.git'
const URL = 'https://github.com/example/system/pull/7'
const CLEAN = 'The change holds.\n\nMerge evidence: important=0; tests-weakened=0; always-asked=none\n'
const line = (important: number, tests: number, asked: string) => `Read.\n\nMerge evidence: important=${important}; tests-weakened=${tests}; always-asked=${asked}\n`
const lines = (count: number, word = 'line') => Array.from({ length: count }, (_, at) => `${word} ${at}\n`).join('')

const catalog = (more = '', allow = 'false') => `packages:\n  - "packages/*"\nallowBuilds:\n  koffi: ${allow}\ncatalog:\n  zod: ~4.6.6\n${more}`
/** A lock file as pnpm writes one: two documents, the first for pnpm itself. */
const lock = ({ zod = '4.6.6', packages = [] as string[], importer = '' } = {}) => `---
lockfileVersion: '9.0'
packages:
  'pnpm@12.0.0':
    resolution: {integrity: sha512-pnpm}
---
lockfileVersion: '9.0'
importers:
  packages/api:
    dependencies:
      zod:
        specifier: 'catalog:'
        version: ${zod}
${importer}packages:
${['zod@4.6.6', 'yaml@2.9.1', ...packages].map(key => `  '${key}':\n    resolution: {integrity: sha512-${key}}\n`).join('')}snapshots:
  zod@4.6.6: {}
  yaml@2.9.1: {}
`

const BASE = {
  'README.md': 'System\n',
  'packages/api/src/a.ts': 'export const a = 1\n',
  'packages/api/tests/a.test.ts': "test('a', () => {})\ntest('b', () => {})\n",
  'pnpm-workspace.yaml': catalog(),
  'pnpm-lock.yaml': lock(),
  'package.json': '{ "name": "system" }\n',
}

interface Review { worker?: string; text?: string; head?: string; url?: string; status?: WorkView['status'] }
interface Setup {
  /** The files of the pull request's one commit. */
  change?: Record<string, string>
  reviews?: Review[]
}

async function site(t: TestContext, { change = { 'packages/api/src/a.ts': 'export const a = 2\n' }, reviews = [{}] }: Setup = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-gate-'))
  const [home, bin, state, remote, checkout] = [join(dir, 'home'), join(dir, 'bin'), join(dir, 'gh.json'), join(dir, 'system.git'), join(dir, 'checkout')]
  mkdirSync(home)
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${GH}' "$@"\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  git(remote, ['init', '--quiet', '--bare'])
  const commit = (parents: string[], files: Record<string, string>, tree = treeOn(remote, parents[0], files)) => commitTree(remote, tree, parents, 'a commit')
  const base = commit([], BASE)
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
    'artifact.read': ({ artifact }) => {
      const text = artifacts.get(artifact)!
      return { id: artifact, kind: 'text', bytes: Buffer.byteLength(text), offset: 0, text, more: false }
    },
  } as Partial<Handlers> as Handlers
  const served = await serve(socketPath(home), (name, params) => perform(handlers, name, params))
  t.after(async () => {
    await served.close()
    rmSync(dir, { recursive: true, force: true })
  })

  return {
    base, head, remote, checkout, github, save, review, works, commit, local, close: () => served.close(),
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
    run: (args: string[] = ['7']): Promise<{ status: number | null; answer: string; out: string; err: string }> => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [ENTRY, ...args], { cwd: checkout, env: { ...process.env, HOME: dir, SYSTEM_HOME: home, GH_STATE: state, PATH: `${bin}${delimiter}${process.env.PATH}` }, timeout: 60_000 })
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

const STATUS: Record<string, number> = { merge: 0, 'not-yet': 3, ask: 4 }
async function answers(here: Site, answer: 'merge' | 'not-yet' | 'ask', ...reasons: RegExp[]): Promise<string> {
  const got = await here.run()
  assert.deepEqual([got.answer, got.status], [answer, STATUS[answer]], got.out + got.err)
  for (const reason of reasons) assert.match(got.out, reason)
  return got.out
}

describe('gate', { concurrency: 4 }, () => {
  test('a pull request with all its evidence is `merge` with what was met, and nothing is written', { timeout: 60_000 }, async t => {
    const here = await site(t)
    const held = () => [here.local('for-each-ref'), here.local('count-objects', '-v'), git(here.remote, ['for-each-ref'])]
    // The head is not in the checkout, so the command has to fetch it.
    const before = held()
    await answers(here, 'merge', /met: .*`check`/, /met: .*newest dev/, /met: .*conversation/, /met: .*w-0000000000000001/)
    assert.deepEqual(held(), before, 'no ref and no object is written to the checkout or the remote')
    assert.deepEqual(here.calls().filter(call => !call.startsWith('GET ') && call !== 'POST graphql'), [])
  })

  test('what cannot be read is a failure with its own exit status, never an answer', { timeout: 60_000 }, async t => {
    const here = await site(t)
    const failed = async (args: string[], why: RegExp) => {
      const got = await here.run(args)
      assert.deepEqual([got.status, got.out], [1, ''], got.err)
      assert.match(got.err, why)
    }
    await failed([], /usage: gate <pull request number>/)
    await failed(['7', '--merge'], /usage/)
    await failed(['8'], /HTTP 404/)
    await here.close()
    await failed(['7'], /not.connected|no Host/i)
  })

  const missing: [string, Setup, (here: Site) => unknown, RegExp][] = [
    ['a red `check`', {}, here => { here.github.checks[0]!.conclusion = 'failure' }, /missing: .*check `check` .*failure/],
    ['a running check', {}, here => { here.github.checks[1] = { name: 'docs', status: 'in_progress', conclusion: null } }, /missing: .*check `docs` .*in_progress/],
    ['no `check` at all', {}, here => { here.github.checks.shift() }, /missing: .*check `check` did not run/],
    ['a skipped `check`', {}, here => { here.github.checks[0]!.conclusion = 'skipped' }, /missing: .*check `check` .*skipped/],
    ['a red check past the first page', {}, here => { here.github.checks.push(...Array.from({ length: 100 }, (_, at) => ({ name: `more ${at}`, status: 'completed', conclusion: at === 99 ? 'cancelled' : 'success' }))) }, /missing: .*`more 99` .*cancelled/],
    ['a pending commit status', {}, here => { here.github.statuses.push({ context: 'deploy', state: 'pending' }) }, /missing: .*`deploy` .*pending/],
    ['a head without the newest dev', {}, here => { here.advance({ 'other.md': 'x\n' }) }, /missing: .*does not hold the newest dev/],
    ['an open conversation', {}, here => { here.github.threads.push(...Array.from({ length: 100 }, () => ({ isResolved: true, path: 'a' })), { isResolved: false, path: 'packages/api/src/a.ts' }) }, /missing: .*conversation .*packages\/api\/src\/a\.ts/],
    ['a closed pull request', {}, here => { here.github.pull.state = 'closed' }, /missing: .*closed/],
    ['no review', { reviews: [] }, () => {}, /missing: .*no review Work/],
    ['a review of another pull request', { reviews: [{ url: 'https://github.com/example/other/pull/7' }] }, () => {}, /missing: .*no review Work/],
    ['a review that is still running', { reviews: [{ status: 'running' }] }, () => {}, /missing: .*no review Work/],
    ['a review of another head', { reviews: [{ head: 'a'.repeat(40) }] }, () => {}, /missing: .*w-0000000000000001 read a{40}/],
    ['a review without the fixed line', { reviews: [{ text: 'No important finding.\n' }] }, () => {}, /missing: .*w-0000000000000001 .*fixed line/],
    ['the fixed line before the end', { reviews: [{ text: `${CLEAN}\nimportant: it is broken.\n` }] }, () => {}, /missing: .*fixed line/],
    ['a kind the line does not have', { reviews: [{ text: line(0, 0, 'money') }] }, () => {}, /missing: .*fixed line/],
    ['an important finding, beside a clean review', { reviews: [{}, { text: line(2, 0, 'none'), worker: 'claude-code/1' }] }, () => {}, /missing: .*w-0000000000000002 names 2 important/],
    ['a large change with one review', { change: { 'packages/api/src/a.ts': lines(201) } }, () => {}, /missing: .*two providers/],
    ['a large change with two reviews by one provider', { change: { 'packages/api/src/a.ts': lines(201) }, reviews: [{ worker: 'codex/1' }, { worker: 'codex/2' }] }, () => {}, /missing: .*two providers/],
  ]
  for (const [name, setup, arrange, reason] of missing) {
    test(`${name} is \`not-yet\``, { timeout: 60_000 }, async t => {
      const here = await site(t, setup)
      arrange(here)
      here.save()
      await answers(here, 'not-yet', reason)
    })
  }

  test('a large change with reviews by two providers is `merge`', { timeout: 60_000 }, async t => {
    await answers(await site(t, { change: { 'packages/api/src/a.ts': lines(201) }, reviews: [{ worker: 'codex/1' }, { worker: 'claude-code/1' }] }), 'merge')
  })

  test('200 lines outside tests and documents are not large', { timeout: 60_000 }, async t => {
    // 199 added and 1 deleted.
    await answers(await site(t, { change: { 'packages/api/src/a.ts': lines(199), 'docs/long.md': lines(500), 'packages/api/tests/b.test.ts': lines(500) } }), 'merge')
  })

  test('a review still counts over merges of dev that are git\'s own, and over no other commit', { timeout: 60_000 }, async t => {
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

  test('a merge of dev that needed a conflict solved is not clean', { timeout: 60_000 }, async t => {
    const here = await site(t)
    const dev = here.advance({ 'packages/api/src/a.ts': 'export const a = 9\n' })
    here.at(here.commit([here.head, dev], {}, treeOn(here.remote, here.head, {})))
    await answers(here, 'not-yet', /missing: .*w-0000000000000001 read/)
  })

  const asked: [string, Record<string, string>, RegExp][] = [
    ['a workflow of CI', { '.github/workflows/check.yml': 'on: push\n' }, /ask: .*CI, the Check.*\.github\/workflows\/check\.yml/],
    ['code that contains the Check', { 'packages/verification/src/contain.ts': 'x\n' }, /ask: .*CI, the Check/],
    ['a script of the root package', { 'package.json': '{ "name": "system", "scripts": { "check": "true" } }\n' }, /ask: .*CI, the Check.*package\.json/],
    ['a script of a package, which an install may run', { 'packages/api/package.json': '{ "scripts": { "postinstall": "x" } }\n' }, /ask: .*install script/],
    ['login code', { 'packages/runtime/src/codex.ts': 'x\n' }, /ask: .*logins or credentials.*codex\.ts/],
    ['the rows of the Profile', { 'packages/host/cordis.yml': 'x\n' }, /ask: .*permissions/],
    ['the code of the merge rule', { 'packages/gate/src/rule.ts': 'x\n' }, /ask: .*merge rule/],
    ['the document of the merge rule', { '.agents/skills/orchestration/SKILL.md': 'x\n' }, /ask: .*merge rule/],
    ['a dependency added to the catalog', { 'pnpm-workspace.yaml': catalog('  left-pad: 1.0.0\n') }, /ask: .*catalog.*left-pad/],
    ['a version raised in the catalog', { 'pnpm-workspace.yaml': catalog().replace('~4.6.6', '~4.7.0') }, /ask: .*catalog.*zod/],
    ['an `allowBuilds` answer', { 'pnpm-workspace.yaml': catalog('', 'true') }, /ask: .*allowBuilds/],
    ['a package added to the lock file', { 'pnpm-lock.yaml': lock({ packages: ['left-pad@1.0.0'] }) }, /ask: .*pnpm-lock\.yaml.*left-pad@1\.0\.0/],
    ['a version a package moves to', { 'pnpm-lock.yaml': lock({ zod: '2.9.1' }) }, /ask: .*pnpm-lock\.yaml.*zod/],
    ['a lock file that cannot be read', { 'pnpm-lock.yaml': '{\n' }, /ask: .*pnpm-lock\.yaml/],
    ['a deleted line of a test', { 'packages/api/tests/a.test.ts': "test('a', () => {})\n" }, /ask: .*test.*a\.test\.ts/],
    ['a test that is skipped', { 'packages/api/tests/a.test.ts': `${BASE['packages/api/tests/a.test.ts']}test.skip('c', () => {})\n` }, /ask: .*skip.*a\.test\.ts/],
  ]
  for (const [name, change, reason] of asked) {
    test(`${name} is \`ask\``, { timeout: 60_000 }, async t => {
      await answers(await site(t, { change }), 'ask', reason)
    })
  }

  test('a kind or a weakened test that the review names is `ask`, and so is a base that is not dev', { timeout: 60_000 }, async t => {
    const here = await site(t, { reviews: [{ text: line(0, 1, 'credentials, dependency') }] })
    here.github.pull.base.ref = 'main'
    here.save()
    await answers(here, 'ask', /ask: .*w-0000000000000001 names 1 test/, /ask: .*w-0000000000000001 names .*credentials, dependency/, /ask: .*into main/)
  })

  test('a workspace package that takes a version already in the lock file is no new dependency', { timeout: 60_000 }, async t => {
    const importer = `  packages/new:\n    dependencies:\n      yaml:\n        specifier: 'catalog:'\n        version: 2.9.1\n`
    await answers(await site(t, { change: { 'pnpm-lock.yaml': lock({ importer }), 'packages/new/package.json': '{ "dependencies": { "yaml": "catalog:" } }\n' } }), 'merge')
  })

  test('what is missing comes first, with what the operator would then be asked', { timeout: 60_000 }, async t => {
    await answers(await site(t, { change: { '.github/workflows/check.yml': 'on: push\n' }, reviews: [] }), 'not-yet', /missing: .*no review Work/, /ask: .*CI, the Check/)
  })
})
