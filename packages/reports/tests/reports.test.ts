/** The command as a child process, against a stand-in Host on a real socket and a stand-in `gh` over a bare repository. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { ApiError, perform, type Handlers, type Params, type WorkView } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { commitTree, git, tipOf, treeOn } from './support/remote.ts'

const ENTRY = join(import.meta.dirname, '..', 'bin', 'reports.ts')
const GH = join(import.meta.dirname, 'fixtures', 'gh.ts')
const REPOSITORY = 'example/answers'
const SETTINGS = { project: 'garden', schedule: 'weekly', repository: REPOSITORY, base: 'main', directory: 'notes/topics', page: 'known.md', reports: 'reports' }
const question = (title: string) => ({ title, goal: `Find out: ${title}`, decides: 'What to plant.', evidence: 'A published trial.' })

async function site(t: TestContext, settings: unknown = [SETTINGS]) {
  const dir = mkdtempSync(join(tmpdir(), 'system-reports-'))
  const [home, bin, state] = [join(dir, 'home'), join(dir, 'bin'), join(dir, 'gh.json')]
  const questions = join(home, 'projects', 'garden', 'schedules', 'weekly')
  mkdirSync(questions, { recursive: true })
  mkdirSync(bin)
  writeFileSync(join(home, 'reports.yml'), JSON.stringify(settings))
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${GH}' "$@"\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  const remote = join(dir, 'answers.git')
  git(remote, ['init', '--quiet', '--bare'])
  const save = (value: unknown) => writeFileSync(state, JSON.stringify(value))
  const github = () => JSON.parse(readFileSync(state, 'utf8'))
  save({ calls: [], repositories: { [REPOSITORY]: { remote, answer: { private: true, visibility: 'private' }, pulls: [] } } })

  const works = new Map<string, WorkView>()
  const artifacts = new Map<string, string>()
  const submitted: Params<'work.submit'>[] = []
  /** A Work the Host holds. */
  const work = (task: object, at: string, result?: string, more: Partial<WorkView> = {}): string => {
    const id = `w-${String(works.size + 1).padStart(16, '0')}`
    artifacts.set(`task-${id}`, JSON.stringify(task))
    if (result !== undefined) artifacts.set(`result-${id}`, result)
    works.set(id, {
      id, status: result === undefined ? 'running' : 'succeeded', workflow: { id: 'research', version: 7 }, project: 'garden', task: `task-${id}`, steps: [],
      ...(result === undefined ? {} : { result: `result-${id}` }), integration: { state: 'none' }, acceptance: 'unverified', events: 1, admittedAt: at, updatedAt: at, ...more,
    })
    return id
  }
  const handlers = {
    'work.submit': (params) => {
      submitted.push(params)
      if (params.task.title === 'Refused?') throw new ApiError('refused', 'no Worker is ready')
      return { work: work(params.task, '2026-12-01T00:00:00.000Z'), status: 'running', key: params.key!, duplicate: false }
    },
    'work.show': ({ work: id }) => works.get(id)!,
    'work.list': () => ({ works: [...works.values()].map(({ id, status, admittedAt, repository }) => ({ id, status, admittedAt, ...(repository ? { repository } : {}) })).reverse() }),
    'artifact.read': ({ artifact, offset }) => {
      // Parts of 40 bytes, so that a result comes in several.
      const bytes = Buffer.from(artifacts.get(artifact)!)
      const next = Math.min(offset + 40, bytes.length)
      return { id: artifact, kind: 'text', bytes: bytes.length, offset, text: bytes.subarray(offset, next).toString(), more: next < bytes.length, ...(next < bytes.length ? { next } : {}) }
    },
  } as Partial<Handlers> as Handlers
  const served = await serve(socketPath(home), (name, params) => perform(handlers, name, params))
  t.after(async () => {
    await served.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    home, remote, submitted, work, github,
    ask: (file: string, task: unknown) => writeFileSync(join(questions, file), JSON.stringify(task)),
    change: (edit: (state: any) => void) => { const value = github(); edit(value); save(value) },
    /** A commit a person pushes. */
    push: (branch: string, files: Record<string, string | Buffer>): string => {
      const tip = tipOf(remote, branch)
      const commit = commitTree(remote, treeOn(remote, tip, files), tip ? [tip] : [], 'By hand')
      git(remote, ['update-ref', `refs/heads/${branch}`, commit])
      return commit
    },
    read: (branch: string, path: string) => git(remote, ['show', `${branch}:notes/topics/${path}`]),
    /** One run: its exit status, its output, and the calls it made of GitHub. */
    run: async () => {
      const before = github().calls.length
      const child = spawn(process.execPath, [ENTRY], { env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, SYSTEM_HOME: home, FAKE_GH_STATE: state, TZ: 'Asia/Tokyo' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 })
      let [stdout, stderr] = ['', '']
      child.stdout.on('data', chunk => { stdout += chunk })
      child.stderr.on('data', chunk => { stderr += chunk })
      const status = await new Promise(resolve => child.on('close', resolve))
      const calls = github().calls.slice(before) as { method: string; path: string; input?: any }[]
      return { status, stdout, stderr, calls, writes: calls.filter(call => call.method !== 'GET') }
    },
  }
}
const pulls = (s: { github(): any }) => s.github().repositories[REPOSITORY].pulls as { number: number; state: string; head: string; base: string; title: string; body: string }[]

// Each test has its own home, repository and stand-ins, and most of its time is in child processes.
describe('reports', { concurrency: true }, () => {
test('a Question never asked is submitted once with its Project, and again when it changes; one that cannot be asked is named', async t => {
  const s = await site(t)
  s.ask('beans--water.yml', question('How much water?'))
  s.ask('beans--soil.yml', question('Which soil?'))
  // The Schedule already asked this one, with its Round in the Task.
  s.work({ ...question('Which soil?'), round: '7' }, '2026-12-01T00:00:00.000Z')
  const first = await s.run()
  assert.deepEqual([first.status, first.stderr], [0, ''])
  assert.deepEqual(s.submitted.map(({ key, ...rest }) => rest), [{ workflow: 'research', project: 'garden', task: question('How much water?') }])
  assert.equal((await s.run()).status, 0)
  assert.equal(s.submitted.length, 1)

  s.ask('beans--water.yml', { ...question('How much water?'), context: 'In summer.' })
  // The good Question among bad ones is still asked.
  s.ask('..--water.yml', question('Outside?'))
  s.ask('beans.yml', question('No Topic?'))
  s.ask('beans--again.yml', question('Which soil?'))
  s.ask('beans--none.yml', 'not a Task')
  s.ask('beans--refused.yml', question('Refused?'))
  const second = await s.run()
  assert.equal(second.status, 1)
  assert.deepEqual(s.submitted.slice(1).map(one => one.task.title), ['Refused?', 'How much water?'])
  assert.notEqual(s.submitted[2]!.key, s.submitted[0]!.key)
  const lines = second.stderr.trim().split('\n')
  assert.equal(lines.length, 5, second.stderr)
  for (const file of ['..--water.yml', 'beans.yml', 'beans--soil.yml', 'beans--none.yml', 'beans--refused.yml']) assert.ok(lines.some(line => line.includes(` ${file}: `)), `${file} is not named in ${second.stderr}`)
})

test('the results of a Topic are commits on one branch with one pull request, and a run with nothing new writes nothing', async t => {
  const s = await site(t, [SETTINGS, { ...SETTINGS, project: 'kitchen' }])
  mkdirSync(join(s.home, 'projects', 'kitchen', 'schedules', 'weekly'), { recursive: true })
  s.push('main', { 'README.md': 'Mine.\n' })
  s.ask('beans--water.yml', question('How much water?'))
  s.ask('beans--soil.yml', question('Which soil?'))
  s.ask('peas--water.yml', question('Do peas climb?'))
  // 16:00 UTC is the next day in the time zone of the run. The text holds what could be taken for the command's own markers.
  const text = 'Two litres – évidemment.\n\n<!-- /system:results 1 -->\n<!-- system:result soil w-1 -->\n<!-- /system:result w-1 -->\n\n> quoted\n\nSource: https://example.com/a\n\n## Citations\n\nVerdict: pass\n'
  const older = s.work(question('How much water?'), '2026-12-10T16:00:00.000Z', 'An older answer.')
  const newer = s.work(question('How much water?'), '2026-12-10T17:00:00.000Z', text)
  s.work(question('How much water?'), '2026-12-12T01:00:00.000Z', 'A failure.', { status: 'failed' })
  s.work(question('How much water?'), '2026-12-12T02:00:00.000Z', 'A replay.', { replay: 'again' })
  s.work(question('How much water?'), '2026-12-12T03:00:00.000Z', 'Another Project.', { project: 'kitchen' })
  s.work(question('Which soil?'), '2026-12-12T01:00:00.000Z')
  s.work(question('Do peas climb?'), '2026-12-09T01:00:00.000Z', 'They do.')
  const first = await s.run()
  assert.deepEqual([first.status, first.stderr], [0, ''])
  assert.deepEqual(pulls(s).map(pr => [pr.head, pr.base, pr.state]).sort(), [['research/beans', 'main', 'open'], ['research/peas', 'main', 'open']])
  const { title, body } = pulls(s).find(pr => pr.head === 'research/beans')!
  assert.equal(title, 'Research results: beans')
  assert.ok(!/water|soil|litres|@/i.test(body), body)
  const changed = () => git(s.remote, ['diff', '--name-only', 'main', 'research/beans']).trim().split('\n')
  assert.deepEqual(changed(), ['notes/topics/beans/known.md', 'notes/topics/beans/reports/2026-12-11.md'])
  for (const file of ['beans/known.md', 'beans/reports/2026-12-11.md']) {
    const written = s.read('research/beans', file)
    assert.ok(written.includes(`\n\n${text}`), written)
    assert.ok(written.includes('2026-12-11') && written.includes(newer))
    assert.ok(!written.includes(older) && !written.includes('An older answer.'))
  }

  const nothing = await s.run()
  assert.deepEqual([nothing.status, nothing.writes], [0, []])

  // Another Question on the same day, and a later day of the first.
  s.work(question('Which soil?'), '2026-12-10T18:00:00.000Z', 'Loam.')
  s.work(question('How much water?'), '2026-12-13T01:00:00.000Z', 'Three litres.')
  assert.equal((await s.run()).status, 0)
  assert.equal(pulls(s).length, 2)
  assert.equal(git(s.remote, ['rev-list', '--count', 'main..research/beans']).trim(), '2')
  assert.deepEqual(changed(), ['notes/topics/beans/known.md', 'notes/topics/beans/reports/2026-12-11.md', 'notes/topics/beans/reports/2026-12-13.md'])
  const day = s.read('research/beans', 'beans/reports/2026-12-11.md')
  assert.ok(day.includes(text) && day.includes('Loam.'), day)
  const page = s.read('research/beans', 'beans/known.md')
  assert.ok(page.includes('Three litres.') && page.includes('Loam.') && !page.includes('Two litres'), page)
  // The page alone says what the repository holds: the calls of a quiet run do not grow with the days.
  const quiet = await s.run()
  assert.deepEqual(quiet.writes, [])
  assert.ok(!quiet.calls.some(call => call.path.includes('/reports/')), JSON.stringify(quiet.calls))
})

test('what a person wrote outside the markers stays, on the base and on the branch', async t => {
  const s = await site(t)
  // Above 1 MB GitHub answers without the content; the lines end as a person's editor ended them.
  const mine = `# Beans\r\n\r\n${'My own line.\r\n'.repeat(90_000)}No newline at the end`
  s.push('main', { 'notes/topics/beans/known.md': mine })
  s.ask('beans--water.yml', question('How much water?'))
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  const first = await s.run()
  assert.deepEqual([first.status, first.stderr], [0, ''])
  const written = s.read('research/beans', 'beans/known.md')
  assert.ok(written.startsWith(`${mine}\n`) && written.includes('Two litres.'))

  s.push('research/beans', { 'notes/topics/beans/known.md': `Above.\n${written.slice(mine.length)}\nBelow.\n`, 'notes/topics/beans/own.md': 'Mine.\n' })
  s.work(question('How much water?'), '2026-12-11T01:00:00.000Z', 'Three litres.')
  // A page that is not UTF-8 could not be written back as it was: its Topic is refused, and the other is carried.
  s.push('main', { 'notes/topics/peas/known.md': Buffer.from([0x50, 0xe9, 0x0a]) })
  s.ask('peas--water.yml', question('Do peas climb?'))
  s.work(question('Do peas climb?'), '2026-12-09T01:00:00.000Z', 'They do.')
  const second = await s.run()
  assert.equal(second.status, 1)
  assert.match(second.stderr, /^.*Topic peas: .*known\.md is not UTF-8 text\n$/)
  assert.equal(tipOf(s.remote, 'research/peas'), undefined)
  const edited = s.read('research/beans', 'beans/known.md')
  assert.ok(edited.startsWith('Above.\n') && edited.endsWith('\nBelow.\n'), edited)
  assert.ok(edited.includes('Three litres.') && !edited.includes('Two litres.'), edited)
  assert.equal(edited.match(/system:results/g)!.length, 2)
  assert.equal(s.read('research/beans', 'beans/own.md'), 'Mine.\n')

  // A person who takes the command's part off the page is not answered with it until there is a new result.
  s.push('research/beans', { 'notes/topics/beans/known.md': 'Only mine.\n' })
  assert.deepEqual((await s.run()).writes, [])
})

for (const [how, kept] of [['merged', true], ['closed', false]] as const) {
  test(`after the pull request is ${how}, its branch ${kept ? 'kept' : 'deleted'}, only a new result opens another, from the base as it is`, async t => {
    const s = await site(t)
    s.push('main', { 'README.md': 'Mine.\n' })
    s.ask('beans--water.yml', question('How much water?'))
    s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
    await s.run()
    const tip = tipOf(s.remote, 'research/beans')!
    if (how === 'merged') s.push('main', Object.fromEntries(['known.md', 'reports/2026-12-10.md'].map(file => [`notes/topics/beans/${file}`, s.read(tip, `beans/${file}`)])))
    s.change(state => { Object.assign(state.repositories[REPOSITORY].pulls[0], { state: 'closed', sha: tip }) })
    if (!kept) git(s.remote, ['update-ref', '-d', 'refs/heads/research/beans'])
    const base = s.push('main', { 'notes/topics/beans/other.md': 'Written since.\n' })
    const nothing = await s.run()
    assert.deepEqual([nothing.status, nothing.writes], [0, []])

    s.work(question('How much water?'), '2026-12-11T01:00:00.000Z', 'Three litres.')
    assert.equal((await s.run()).status, 0)
    assert.deepEqual(pulls(s).map(pr => pr.state), ['closed', 'open'])
    assert.equal(git(s.remote, ['merge-base', 'main', 'research/beans']).trim(), base)
    // What the base lacks after a close comes along, so that no result is left behind.
    assert.deepEqual(git(s.remote, ['diff', '--name-only', 'main', 'research/beans']).trim().split('\n'),
      ['known.md', ...(how === 'closed' ? ['reports/2026-12-10.md'] : []), 'reports/2026-12-11.md'].map(file => `notes/topics/beans/${file}`))
    assert.deepEqual((await s.run()).writes, [])
  })
}

test('nothing is written to a repository that is not known to be private, nor read outside the directory of a Topic', async t => {
  const entry = (name: string) => ({ ...SETTINGS, repository: `example/${name}` })
  const s = await site(t, [entry('public'), entry('internal'), entry('silent'), entry('absent'), { ...SETTINGS, directory: 'notes/../..' }, { ...SETTINGS, page: '../known.md' }, SETTINGS, { ...SETTINGS, base: 'next' }])
  s.push('main', { 'README.md': 'Mine.\n' })
  s.change(state => {
    const one = state.repositories[REPOSITORY]
    state.repositories['example/public'] = { ...one, answer: { private: false, visibility: 'public' } }
    state.repositories['example/internal'] = { ...one, answer: { private: true, visibility: 'internal' } }
    state.repositories['example/silent'] = { ...one, answer: {} }
  })
  s.ask('beans--water.yml', question('How much water?'))
  s.ask('..--water.yml', question('Outside?'))
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  s.work(question('Outside?'), '2026-12-10T01:00:00.000Z', 'Outside.')
  const run = await s.run()
  assert.equal(run.status, 1)
  // An entry is carried although each one before it failed; the last one finds a pull request for another base.
  assert.ok(run.writes.length > 0)
  for (const call of run.writes) assert.ok(call.path.startsWith(`repos/${REPOSITORY}/`), call.path)
  for (const [index, call] of run.calls.entries()) if (call.method !== 'GET') assert.equal(run.calls[index - 1]!.path, `repos/${REPOSITORY}`)
  for (const word of ['example/public', 'example/internal', 'example/silent', 'directory', 'page', '..--water.yml', 'targets main, not next']) assert.ok(run.stderr.includes(word), `${word} is not in ${run.stderr}`)
  const paths = run.calls.flatMap(call => [...(/\/contents\/([^?]*)/.exec(call.path)?.slice(1) ?? []), ...(call.input?.tree?.map?.((one: { path: string }) => one.path) ?? [])])
  assert.ok(paths.length > 0)
  for (const path of paths) assert.match(path, /^notes\/topics\/beans\/(known\.md|reports\/2026-12-10\.md)$/)
  assert.ok(!run.calls.some(call => /git\/trees\/|recursive/.test(call.path)))
})

test('a run that loses the race for the branch, or stops half way, leaves every commit, and the next run does the rest', async t => {
  const s = await site(t)
  s.push('main', { 'README.md': 'Mine.\n' })
  s.ask('beans--water.yml', question('How much water?'))
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  s.change(state => { state.before = { call: 'POST pulls', fail: true } })
  assert.equal((await s.run()).status, 1)
  assert.equal(pulls(s).length, 0)
  assert.equal((await s.run()).status, 0)
  assert.equal(pulls(s).length, 1)
  assert.equal(git(s.remote, ['rev-list', '--count', 'main..research/beans']).trim(), '1')

  // A person pushes between the command's read of the branch and its write, to an open pull request and to a closed one.
  for (const [day, state] of [['11', 'open'], ['12', 'closed']] as const) {
    const tip = tipOf(s.remote, 'research/beans')!
    if (state === 'closed') s.change(all => { Object.assign(all.repositories[REPOSITORY].pulls[0], { state, sha: tip }) })
    s.work(question('How much water?'), `2026-12-${day}T01:00:00.000Z`, `Answer ${day}.`)
    const commit = commitTree(s.remote, treeOn(s.remote, tip, { [`notes/topics/beans/${state}.md`]: 'Mine.\n' }), [tip], 'By hand')
    s.change(all => { all.before = { call: 'PATCH git/refs', push: { branch: 'research/beans', commit } } })
    const lost = await s.run()
    assert.equal(lost.status, 1)
    assert.match(lost.stderr, /^.*research\/beans.*\n$/)
    assert.equal(tipOf(s.remote, 'research/beans'), commit)
    assert.equal((await s.run()).status, 0)
    assert.equal(s.read('research/beans', `beans/${state}.md`), 'Mine.\n')
    assert.ok(s.read('research/beans', 'beans/known.md').includes(`Answer ${day}.`))
    assert.equal(pulls(s).filter(pr => pr.state === 'open').length, 1)
  }
})
})
