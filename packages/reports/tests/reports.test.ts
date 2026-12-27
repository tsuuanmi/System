/** The command as a child process, against a stand-in Host on a real socket and a stand-in `gh` over a bare repository. */
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { ApiError, perform, type Handlers, type Params, type WorkView } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { createSchedules } from '../../schedule/src/index.ts'
import { gitAsync } from './support/remote.ts'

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
  await gitAsync(remote, ['init', '--quiet', '--bare'])
  const tip = async (branch: string): Promise<string | undefined> => {
    try { return (await gitAsync(remote, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).trim() } catch (error) {
      // Only exit status 1 says that there is no branch: a git that failed or was killed at its limit gave no answer.
      if ((error as { code?: unknown }).code === 1) return undefined
      throw error
    }
  }
  // One process for the whole commit, however many files it has.
  const commit = async (files: Record<string, string | Buffer>, parent: string | undefined): Promise<string> => {
    const data = (content: string | Buffer) => [`data ${Buffer.byteLength(content)}\n`, content, '\n']
    const stream = [
      `commit refs/by-hand\nmark :1\ncommitter Test <test@example.com> ${Math.floor(Date.now() / 1000)} +0000\n`, ...data('By hand'), parent ? `from ${parent}\n` : '',
      ...Object.entries(files).flatMap(([path, content]) => [`M 100644 inline ${path}\n`, ...data(content)]),
      '\nget-mark :1\n',
    ]
    return (await gitAsync(remote, ['fast-import', '--quiet', '--force'], Buffer.concat(stream.map(part => Buffer.from(part))))).trim()
  }
  const save = (value: unknown) => writeFileSync(state, JSON.stringify(value))
  const github = () => JSON.parse(readFileSync(state, 'utf8'))
  save({ calls: [], repositories: { [REPOSITORY]: { remote, answer: { private: true, visibility: 'private' }, pulls: [] } } })

  const works = new Map<string, WorkView>()
  const artifacts = new Map<string, string>()
  const submitted: Params<'work.submit'>[] = []
  const shown: string[] = []
  const opened: string[] = []
  /** The Works at whose `work.show`, and the Artifacts at whose `artifact.read`, the Host is lost. */
  const lost = new Set<string>()
  /** The keys of the Works that were submitted, and the marks of what became of a result. */
  const keys = new Map<string, string>()
  const handled = new Set<string>()
  /** What a person does just after the Host first listed its Works. */
  const listed: (() => void)[] = []
  // Its message cannot be read, so no reply can be built and the connection ends without one.
  const losing = (id: string) => { if (lost.has(id)) throw { get message(): string { throw new Error(`the Host is lost at ${id}`) } } }
  let made = 0
  /** A Work the Host holds. */
  const work = (task: object, at: string, result?: string, more: Partial<WorkView> = {}): string => {
    const id = `w-${String(++made).padStart(16, '0')}`
    artifacts.set(`task-${id}`, JSON.stringify(task))
    if (result !== undefined) artifacts.set(`result-${id}`, result)
    works.set(id, {
      id, status: result === undefined ? 'running' : 'succeeded', workflow: { id: 'research', version: 7 }, project: 'garden', task: `task-${id}`, steps: [],
      ...(result === undefined ? {} : { result: `result-${id}` }), integration: { state: 'none' }, acceptance: 'unverified', events: 1, admittedAt: at, updatedAt: at, ...more,
    })
    return id
  }
  /** A running Work succeeds. */
  const finish = (id: string, result: string): void => {
    artifacts.set(`result-${id}`, result)
    Object.assign(works.get(id)!, { status: 'succeeded', result: `result-${id}` })
  }
  const handlers = {
    'work.submit': (params) => {
      submitted.push(params)
      if (params.task.title === 'Refused?') throw new ApiError('refused', 'no Worker is ready')
      const known = [...keys].find(([, key]) => key === params.key)?.[0]
      if (known) return { work: known, status: works.get(known)!.status, key: params.key!, duplicate: true }
      const id = work(params.task, '2026-12-01T00:00:00.000Z', undefined, { project: params.project! })
      keys.set(id, params.key!)
      return { work: id, status: 'running', key: params.key!, duplicate: false }
    },
    'work.show': ({ work: id }) => {
      shown.push(id)
      losing(id)
      return works.get(id)!
    },
    // Two Works a page, newest first, so that a run has pages to follow.
    'work.list': ({ after }) => {
      const rows = [...works.values()].map(({ id, status, admittedAt, repository, project, workflow }) => ({ id, status, admittedAt, ...(workflow.version ? { workflow: workflow.id } : {}), ...(project ? { project } : {}), ...(repository ? { repository } : {}) })).reverse()
      const from = rows.findIndex(row => row.id === after) + 1
      const page = rows.slice(from, from + 2)
      listed.shift()?.()
      return { works: page, ...(from + 2 < rows.length ? { next: page.at(-1)!.id } : {}) }
    },
    // One result a page. A Topic is read off the key, as the row does.
    'research.list': ({ project, status, after }) => {
      if (lost.has('research')) throw new ApiError('refused', 'the row research is not mounted')
      const rows = [...works.values()].filter(one => one.project === project && one.status === status && one.replay === undefined).map(({ id, status, admittedAt }) => {
        const topic = /^(?:schedule\/([^/]+)\/|reports\/[^/]+\/(.+?)--)/.exec(keys.get(id) ?? '')?.slice(1).find(Boolean)
        return { work: id, status, admittedAt, answeredBy: [], findings: 0, citations: { found: 0, total: 0 }, ...(topic === undefined ? {} : { topic }), ...(handled.has(id) ? { handled: { at: admittedAt, to: 'dropped' as const } } : {}) }
      })
      const from = rows.findIndex(row => row.work === after) + 1
      return { results: rows.slice(from, from + 1), ...(from + 1 < rows.length ? { next: rows[from]!.work } : {}) }
    },
    'artifact.read': ({ artifact, offset }) => {
      opened.push(artifact)
      losing(artifact)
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
    home, remote, submitted, shown, opened, lost, keys, handled, listed, works, work, finish, github,
    ask: (file: string, task: unknown, directory = 'garden/weekly') => {
      const [project, schedule] = directory.split('/') as [string, string]
      const path = join(home, 'projects', project, 'schedules', schedule)
      mkdirSync(dirname(join(path, file)), { recursive: true })
      writeFileSync(join(path, file), typeof task === 'string' ? task : JSON.stringify(task))
    },
    /** A person puts a Question to rest. */
    rest: (file: string, directory = 'garden/weekly') => {
      const [project, schedule] = directory.split('/') as [string, string]
      const path = join(home, 'projects', project, 'schedules', schedule)
      mkdirSync(join(path, 'retired'), { recursive: true })
      renameSync(join(path, file), join(path, 'retired', file))
    },
    change: (edit: (state: any) => void) => { const value = github(); edit(value); save(value) },
    /** A commit a person makes on `parent`, on no branch of the series. */
    commit,
    /** A commit a person pushes. */
    push: async (branch: string, files: Record<string, string | Buffer>): Promise<string> => {
      const made = await commit(files, await tip(branch))
      await gitAsync(remote, ['update-ref', `refs/heads/${branch}`, made])
      return made
    },
    tip,
    read: (branch: string, path: string) => gitAsync(remote, ['show', `${branch}:notes/topics/${path}`]),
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
  const soil = s.work({ ...question('Which soil?'), round: '7' }, '2026-12-01T00:00:00.000Z')
  const first = await s.run()
  assert.deepEqual([first.status, first.stderr], [0, ''])
  assert.deepEqual(s.submitted.map(({ key, ...rest }) => rest), [{ workflow: 'research', project: 'garden', task: question('How much water?') }])
  // Only the research Works of the Projects in the settings are opened.
  const own = [...s.works.keys()]
  s.work({ title: 'A review' }, '2026-12-01T00:00:00.000Z', 'Fine.', { workflow: { id: 'review', version: 1 } })
  s.work(question('How much water?'), '2026-12-01T00:00:00.000Z', 'Another Project.', { project: 'kitchen' })
  s.shown.length = 0
  // The Work that asked the Round's Question is now on a later page, and is still found: it is not asked again.
  assert.equal((await s.run()).status, 0)
  assert.equal(s.submitted.length, 1)
  assert.deepEqual(s.shown.toSorted(), own)

  // A Host that does not say the Workflow of a Work could hold the Question already: nothing is asked.
  const silent = s.work(question('Which soil?'), '2026-12-01T00:00:00.000Z', undefined, { workflow: { id: 'research', version: 0 } })
  s.ask('beans--water.yml', question('How little water?'))
  const unsure = await s.run()
  assert.deepEqual([unsure.status, s.submitted.length], [1, 1])
  assert.match(unsure.stderr, new RegExp(`^reports: .*${silent}.*\\n$`))
  s.works.delete(silent)

  // Nor when the Host is lost at the Work that asked one: a Schedule's key is another, so it would be a second Work.
  s.lost.add(soil)
  const cut = await s.run()
  assert.deepEqual([cut.status, s.submitted.length], [1, 1])
  assert.match(cut.stderr, /^reports: not connected: .*\n$/)
  s.lost.clear()

  s.ask('beans--water.yml', { ...question('How much water?'), context: 'In summer.' })
  // The good Question among bad ones is still asked.
  // A copy under another name comes first in the directory and takes no title from the Topic's own file.
  s.ask('..--water.yml', question('How much water?'))
  s.ask('beans--again.yml', question('Which soil?'))
  s.ask('beans--none.yml', '"not a Task"')
  s.ask('beans--refused.yml', question('Refused?'))
  const second = await s.run()
  assert.equal(second.status, 1)
  assert.deepEqual(s.submitted.slice(1).map(one => one.task.title), ['Refused?', 'How much water?'])
  assert.notEqual(s.submitted[2]!.key, s.submitted[0]!.key)
  const lines = second.stderr.trim().split('\n')
  assert.equal(lines.length, 4, second.stderr)
  for (const file of ['..--water.yml', 'beans--soil.yml', 'beans--none.yml', 'beans--refused.yml']) assert.ok(lines.some(line => line.includes(` ${file}: `)), `${file} is not named in ${second.stderr}`)

  // A Question tried by hand and added while a run goes on: the Work is not in the list the run has, so the file is left to the next run.
  s.listed.push(() => { s.work(question('Tried by hand?'), '2026-12-02T00:00:00.000Z'); s.ask('beans--tried.yml', question('Tried by hand?')) })
  for (const _ of [1, 2]) await s.run()
  assert.ok(!s.submitted.some(one => one.task.title === 'Tried by hand?'))
})

test('the command and a Schedule take the same files of a directory for Questions, and give the same reason for each other one', { timeout: 300_000 }, async t => {
  const s = await site(t)
  const directory = join(s.home, 'projects', 'garden', 'schedules', 'weekly')
  const titled = (path: string) => writeFileSync(path, JSON.stringify(question(path.slice(directory.length + 1))))
  const holding = (text: string) => (path: string) => writeFileSync(path, text)
  // In the order a Schedule asks. `a-1` is after `a` by code units, and before it where a locale passes over hyphens.
  const cases: { file: string; make(path: string): unknown; refused?: string }[] = [
    { file: '.hidden.yml', make: titled },
    { file: 'Any name--of a--file.yml', make: titled },
    { file: 'a--soil.yml', make: titled },
    { file: 'a-1--soil.yml', make: titled },
    { file: 'beans--blank.yml', make: holding('title: " "\n'), refused: 'has no title that is text' },
    { file: 'beans--directory.yml', make: path => mkdirSync(path), refused: 'is not a file' },
    { file: 'beans--gone.yml', make: path => symlinkSync('nothing', path), refused: 'ENOENT' },
    { file: 'beans--list.yml', make: holding('- a list\n'), refused: 'is not a YAML map' },
    { file: 'beans--number.yml', make: holding('title: 2026\n'), refused: 'has no title that is text' },
    // Reading it would never end.
    { file: 'beans--pipe.yml', make: path => promisify(execFile)('mkfifo', [path]), refused: 'is not a file' },
    { file: 'beans--untitled.yml', make: holding('goal: Find out.\n'), refused: 'has no title that is text' },
    { file: 'plain.yml', make: titled },
    { file: 'weekly--plain.yml', make: titled },
  ]
  for (const { file, make } of cases.toReversed()) await make(join(directory, file))
  // Neither reader looks at these.
  s.ask('beans--draft.yaml', question('A .yaml file'))
  s.ask('.beans--water.yml.swp', question('A file of an editor'))
  mkdirSync(join(directory, 'old'))
  writeFileSync(join(directory, 'old', 'beans--old.yml'), JSON.stringify(question('A file of a subdirectory')))
  const questions = cases.filter(one => one.refused === undefined).map(one => one.file)
  const refused = cases.filter(one => one.refused !== undefined)

  const run = await s.run()
  assert.equal(run.status, 1)
  assert.deepEqual(s.submitted.map(one => String(one.task.title)).toSorted(), questions)
  const lines = run.stderr.trim().split('\n')
  assert.equal(lines.length, refused.length, run.stderr)
  for (const { file, refused: reason } of refused) assert.ok(lines.some(line => line.includes(` ${file}: `) && line.includes(reason!)), `${file} in ${run.stderr}`)

  // The Schedule asks one Question a Firing: one Firing more than there are Questions shows that it starts over.
  let now = Date.parse('2026-12-01T00:00:00.000Z')
  const asked: unknown[] = []
  const schedules = createSchedules({ schedules: [{ name: 'weekly', project: 'garden', workflow: 'research', at: 'hourly' }] }, {
    home: s.home,
    now: () => now,
    calendar: async () => `Next elapse: Day ${new Date(now + 3_600_000).toISOString().slice(0, 19).replace('T', ' ')} UTC`,
    work: {
      submit: async ({ task, key }) => { asked.push(task.title); return { work: key!, status: 'running', key: key!, duplicate: false } },
      show: () => (asked.length ? { status: 'succeeded' } as WorkView : undefined),
    },
  })
  await schedules.tick()
  for (let firing = 0; firing <= questions.length; firing++) {
    now += 3_600_000
    await schedules.tick()
  }
  const reasons = schedules.status()[0]!.reason ?? ''
  assert.deepEqual(asked, [...questions, questions[0]], reasons)
  for (const { file, refused: reason } of refused) assert.ok(reasons.split('; ').some(one => one.startsWith(`${join(directory, file)}: `) && one.includes(reason!)), `${file} in ${reasons}`)

  // The results of a name that is no <topic>--<question> are in the Topic named as the Schedule, each in its own part.
  assert.match(s.submitted.find(one => one.task.title === 'plain.yml')!.key!, /^reports\/garden\/weekly--plain\.yml\/[0-9a-f]{64}$/)
  for (const { file } of refused) rmSync(join(directory, file), { recursive: true })
  await s.push('main', { 'README.md': 'Mine.\n' })
  for (const file of questions) s.work(question(file), '2026-12-10T01:00:00.000Z', `The answer to ${file}.`)
  const carried = await s.run()
  assert.deepEqual([carried.status, carried.stderr], [0, ''])
  assert.deepEqual(pulls(s).map(pr => pr.head).sort(), ['research/a', 'research/a-1', 'research/weekly'])
  const page = await s.read('research/weekly', 'weekly/known.md')
  for (const file of ['.hidden.yml', 'Any name--of a--file.yml', 'plain.yml', 'weekly--plain.yml']) assert.ok(page.includes(`The answer to ${file}.`), `${file} in ${page}`)
  assert.deepEqual((await s.run()).writes, [])
})

test('the results of a Topic are commits on one branch with one pull request, and a run with nothing new writes nothing', async t => {
  const s = await site(t, [SETTINGS, { ...SETTINGS, project: 'kitchen' }])
  mkdirSync(join(s.home, 'projects', 'kitchen', 'schedules', 'weekly'), { recursive: true })
  await s.push('main', { 'README.md': 'Mine.\n' })
  s.ask('beans--water.yml', question('How much water?'))
  s.ask('beans--soil.yml', question('Which soil?'))
  s.ask('peas--water.yml', question('Do peas climb?'))
  // 16:00 UTC is the next day in the time zone of the run. The text holds the command's own markers, with the IDs of this Work and of two later ones.
  const markers = ['<!-- /system:results 1 -->', '<!-- system:result soil w-0000000000000002 -->', '<!-- /system:result w-0000000000000002 -->', '  <!-- system:written w-0000000000000010 w-0000000000000011 -->\r', '<!--/system:results 1']
  const lines = (mark: string) => `Two litres – évidemment.\n\n${markers.map(line => line.replace('<', `${mark}<`)).join('\n')}\nIn a line <!-- system:written w-1 --> stays.\n\n> <!-- quoted -->\n\nSource: https://example.com/a\n\n## Citations\n\nVerdict: pass\n`
  const text = lines('\\')
  const older = s.work(question('How much water?'), '2026-12-10T16:00:00.000Z', 'An older answer.')
  const newer = s.work(question('How much water?'), '2026-12-10T17:00:00.000Z', lines(''))
  assert.equal(newer, 'w-0000000000000002')
  const failed = s.work(question('How much water?'), '2026-12-12T01:00:00.000Z', 'A failure.', { status: 'failed' })
  s.work(question('How much water?'), '2026-12-12T02:00:00.000Z', 'A replay.', { replay: 'again' })
  s.work(question('How much water?'), '2026-12-12T03:00:00.000Z', 'Another Project.', { project: 'kitchen' })
  s.work(question('Which soil?'), '2026-12-12T01:00:00.000Z')
  // A code fence left open is closed, also in an item of a list; one that ended with its item is not, as a mark there would open another.
  const fences: [title: string, text: string, close: string][] = [['Do peas climb?', '~~~~sh\n~~~\n```', '~~~~\n'], ['Which pole?', '1. Tie it:\n\n   ```\n   knot', '   ```\n'], ['Which net?', '- Hang it:\n  - High:\n  ```\n  hook\n\nThen wait.', '']]
  for (const [index, [title, text]] of fences.entries()) {
    if (index) s.ask(`peas--${index}.yml`, question(title))
    s.work(question(title), '2026-12-09T01:00:00.000Z', text)
  }
  const first = await s.run()
  const failure = `garden/weekly beans--water.yml: Work ${failed} failed and no later one was asked; this command does not ask again\n`
  assert.deepEqual([first.status, first.stderr], [1, failure])
  for (const [, text, close] of fences) assert.ok((await s.read('research/peas', 'peas/known.md')).includes(`\n${text}\n${close}<!-- /system:result `), await s.read('research/peas', 'peas/known.md'))
  assert.deepEqual(pulls(s).map(pr => [pr.head, pr.base, pr.state]).sort(), [['research/beans', 'main', 'open'], ['research/peas', 'main', 'open']])
  const { title, body } = pulls(s).find(pr => pr.head === 'research/beans')!
  assert.equal(title, 'Research results: beans')
  assert.ok(!/water|soil|litres|@/i.test(body), body)
  const changed = async () => (await gitAsync(s.remote, ['diff', '--name-only', 'main', 'research/beans'])).trim().split('\n')
  assert.deepEqual(await changed(), ['notes/topics/beans/known.md', 'notes/topics/beans/reports/2026-12-11.md'])
  for (const file of ['beans/known.md', 'beans/reports/2026-12-11.md']) {
    const written = await s.read('research/beans', file)
    assert.ok(written.includes(`\n\n${text}`), written)
    assert.ok(written.includes('2026-12-11') && written.includes(newer))
    assert.ok(!written.includes(older) && !written.includes('An older answer.'))
  }

  const nothing = await s.run()
  assert.deepEqual([nothing.stderr, nothing.writes], [failure, []])

  // Another Question on the same day, and a later day of the first.
  const loam = s.work(question('Which soil?'), '2026-12-10T18:00:00.000Z', 'Loam.')
  const third = s.work(question('How much water?'), '2026-12-13T01:00:00.000Z', 'Three litres.')
  assert.deepEqual([loam, third], ['w-0000000000000010', 'w-0000000000000011'])
  const added = await s.run()
  assert.deepEqual([added.status, added.stderr], [0, ''])
  assert.equal(pulls(s).length, 2)
  assert.equal((await gitAsync(s.remote, ['rev-list', '--count', 'main..research/beans'])).trim(), '2')
  assert.deepEqual(await changed(), ['notes/topics/beans/known.md', 'notes/topics/beans/reports/2026-12-11.md', 'notes/topics/beans/reports/2026-12-13.md'])
  const day = await s.read('research/beans', 'beans/reports/2026-12-11.md')
  assert.ok(day.includes(text) && day.includes('Loam.'), day)
  const page = await s.read('research/beans', 'beans/known.md')
  assert.ok(page.includes('Three litres.') && page.includes('Loam.') && !page.includes('Two litres'), page)
  // The page alone says what the repository holds: the calls of a quiet run do not grow with the days.
  // Meanwhile the other Project has a Question that only this one was given: it is asked there.
  writeFileSync(join(s.home, 'projects', 'kitchen', 'schedules', 'weekly', 'peas--climb.yml'), JSON.stringify(question('Do peas climb?')))
  const quiet = await s.run()
  assert.deepEqual([quiet.writes, s.submitted.map(one => one.project)], [[], ['kitchen']])
  assert.ok(!quiet.calls.some(call => call.path.includes('/reports/')), JSON.stringify(quiet.calls))

  // A Question that rests while its Work runs has its result carried after, and is never asked, nor is one that no Work was given.
  s.ask('beans--seed.yml', question('How deep?'))
  await s.run()
  const deep = [...s.works.keys()].at(-1)!
  s.rest('beans--seed.yml')
  s.ask('beans--never.yml', question('Never asked?'))
  s.rest('beans--never.yml')
  s.finish(deep, 'Two deep.')
  const asked = s.submitted.length
  const rested = await s.run()
  assert.deepEqual([rested.status, rested.stderr], [0, ''])
  assert.ok((await s.read('research/beans', 'beans/known.md')).includes('Two deep.'))
  // Its Task is changed, so that no Work was given it: an active one would be asked again.
  s.ask('retired/beans--seed.yml', { ...question('How deep?'), context: 'In clay.' })
  assert.deepEqual([(await s.run()).writes, s.submitted.length], [[], asked])

  // A broken file at rest is named and holds back none with another place.
  s.ask('retired/beans--broken.yml', '- a list\n')
  s.work(question('How deep?'), '2026-12-14T01:00:00.000Z', 'Three deep.')
  const partly = await s.run()
  assert.equal(partly.status, 1)
  assert.match(partly.stderr, /^garden\/weekly retired\/beans--broken\.yml: is not a YAML map\n$/)
  assert.ok((await s.read('research/beans', 'beans/known.md')).includes('Three deep.'))
})

test('a finished result whose title no file has any more, and a Question whose newest Work failed, are named until something settles them', async t => {
  const entries = [SETTINGS, { ...SETTINGS, directory: 'notes/copy' }, { ...SETTINGS, schedule: 'monthly', directory: 'notes/monthly' }]
  const s = await site(t, entries)
  await s.push('main', { 'README.md': 'Mine.\n' })
  s.ask('beans--net.yml', question('Which net?'), 'garden/monthly')
  for (const [file, title] of [['beans--water.yml', 'How much water?'], ['beans--soil.yml', 'Which soil?'], ['plain.yml', 'Which bed?'], ['beans--held.yml', 'How deep?']] as const) s.ask(file, question(title))
  await s.run()
  const [held, soil, water, bed, net] = ['How deep?', 'Which soil?', 'How much water?', 'Which bed?', 'Which net?'].map(title => [...s.keys].find(([, key]) => key === s.submitted.find(one => one.task.title === title)!.key)![0]) as [string, string, string, string, string]
  s.finish(held, 'Two deep.')
  s.finish(net, 'A wide one.')
  assert.equal((await s.run()).status, 0)
  // The title is corrected or the file removed while the Work runs. What the repository holds already is not named, nor what a person or another Schedule asked.
  s.ask('beans--water.yml', question('How much rain?'))
  for (const file of ['beans--soil.yml', 'plain.yml', 'beans--held.yml']) rmSync(join(s.home, 'projects', 'garden', 'schedules', 'weekly', file))
  mkdirSync(join(s.home, 'projects', 'garden', 'schedules', 'nightly'))
  s.keys.set(s.work(question('By a Schedule?'), '2026-12-02T00:00:00.000Z', 'Yes.'), 'schedule/nightly/1')
  s.keys.set(s.work(question('With a strange key?'), '2026-12-02T00:00:00.000Z', 'Yes.'), 'reports/garden/../out--x/1')
  s.work(question('By hand?'), '2026-12-02T00:00:00.000Z', 'Yes.')
  for (const work of [water, soil, bed]) s.finish(work, 'Lost?')
  // An older one of the same day and title gives way to the newest, also once that one is marked.
  s.keys.set(s.work(question('How much water?'), '2026-11-30T23:00:00.000Z', 'Older.'), 'reports/garden/beans--older.yml/1')
  const named = async (...expected: string[]) => {
    const run = await s.run()
    const lines = run.stderr.trim().split('\n').filter(Boolean)
    assert.deepEqual([run.status, lines.length], [expected.length ? 1 : 0, expected.length], run.stderr)
    for (const one of expected) assert.ok(lines.some(line => line.includes(one)), `${one} is not in ${run.stderr}`)
  }
  await named(`Topic beans, Question "How much water?", Work ${water}: its result is left out: no file of the entries of garden has this title`, `Question "Which soil?", Work ${soil}: `, `Topic weekly, Question "Which bed?", Work ${bed}: `)
  // Without the row that tells the Topics the run goes on and says so.
  s.lost.add('research')
  await named('garden: the row research is not mounted; ')
  s.lost.clear()
  // A file that has the title takes the result, and a mark says that a person dealt with it.
  s.ask('retired/beans--soil.yml', question('Which soil?'))
  s.handled.add(water).add(bed)
  await named()
  assert.ok((await s.read('research/beans', 'beans/known.md')).includes('Lost?'))

  // The rain was asked. Its failure is named once, though two entries have the Question, until a later Work of it has not failed.
  const rain = [...s.works.values()].find(({ id }) => s.keys.get(id)?.includes('beans--water') && id !== water)!
  Object.assign(rain, { status: 'failed' })
  await named(`garden/weekly beans--water.yml: Work ${rain.id} failed`)
  s.work(question('How much rain?'), '2026-12-03T00:00:00.000Z')
  await named()
  assert.equal(new Set(s.submitted.map(one => one.key)).size, 6)

  // While something of the Project cannot be read, which could have the title, nothing is said of a result, written or not.
  s.keys.set(s.work(question('Which net?'), '2026-12-04T00:00:00.000Z', 'A fine one.'), 'reports/garden/beans--net.yml/2')
  const settle = (value: unknown) => writeFileSync(join(s.home, 'reports.yml'), JSON.stringify(value))
  const directory = join(s.home, 'projects', 'garden', 'schedules', 'monthly')
  renameSync(directory, `${directory}-away`)
  await named('garden/monthly: ENOENT')
  renameSync(`${directory}-away`, directory)
  settle([...entries.slice(0, 2), { ...entries[2], page: '../known.md' }])
  await named('reports.yml, entry 3: page: not a file name')
  settle([...entries.slice(0, 2), null])
  await named('reports.yml, entry 3: ')
  // Neither is the name of a Project, so the entry could be of any.
  for (const project of [null, 'garden ']) {
    settle([...entries.slice(0, 2), { ...entries[2], project }])
    await named('reports.yml, entry 3: project: ')
  }
  settle(entries)
  s.ask('beans--net.yml', '- a list\n', 'garden/monthly')
  await named('garden/monthly beans--net.yml: is not a YAML map')
  s.rest('beans--net.yml', 'garden/monthly')
  await named('garden/monthly retired/beans--net.yml: is not a YAML map')
  rmSync(join(directory, 'retired'), { recursive: true })
  s.ask('retired', 'No directory.', 'garden/monthly')
  await named('garden/monthly retired: ENOTDIR')
})

test('while the Task of a Work cannot be read nothing is asked for its Project, and the results are carried', async t => {
  const s = await site(t, [SETTINGS, { ...SETTINGS, project: 'kitchen' }])
  await s.push('main', { 'README.md': 'Mine.\n' })
  s.ask('beans--water.yml', question('How much water?'))
  s.ask('beans--soil.yml', question('Which soil?'))
  s.ask('peas--water.yml', question('Do peas climb?'), 'kitchen/weekly')
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  // One was not stored, and the other is no map.
  const unread = [s.work(question('Which soil?'), '2026-12-10T01:00:00.000Z', undefined, { task: 'not stored' }), s.work(null as never, '2026-12-10T01:00:00.000Z', 'Lost.')]
  const run = await s.run()
  assert.equal(run.status, 1)
  assert.deepEqual(s.submitted.map(one => one.project), ['kitchen'])
  const lines = run.stderr.trim().split('\n')
  assert.equal(lines.length, 2, run.stderr)
  for (const work of unread) assert.ok(lines.some(line => line.startsWith(`Work ${work}: `) && line.endsWith('nothing is asked for garden in this run')), run.stderr)
  const page = () => s.read('research/beans', 'beans/known.md')
  assert.ok((await page()).includes('Two litres.'))

  // An answer on the page whose Work cannot be read this time is not replaced by an older one.
  const shown = s.work(question('How much water?'), '2026-12-11T01:00:00.000Z', 'Three litres.')
  await s.run()
  Object.assign(s.works.get(shown)!, { task: 'not stored' })
  s.work(question('Which soil?'), '2026-12-11T01:00:00.000Z', 'Loam.')
  s.work(question('How much water?'), '2026-12-11T00:30:00.000Z', 'A sip.')
  await s.run()
  assert.ok((await page()).includes('Three litres.') && (await page()).includes('Loam.'), await page())
  const day = (date: string) => s.read('research/beans', `beans/reports/${date}.md`)
  assert.ok((await day('2026-12-11')).includes('Three litres.') && !(await day('2026-12-11')).includes('A sip.'), await day('2026-12-11'))

  // A newer one replaces it in that run, of the same day and of a later one.
  const four = s.work(question('How much water?'), '2026-12-11T02:00:00.000Z', 'Four litres.')
  await s.run()
  for (const text of [await page(), await day('2026-12-11')]) assert.ok(text.includes('Four litres.') && !text.includes('Three litres.'), text)
  Object.assign(s.works.get(four)!, { task: 'not stored' })
  s.work(question('How much water?'), '2026-12-12T01:00:00.000Z', 'Five litres.')
  await s.run()
  assert.ok((await page()).includes('Five litres.') && !(await page()).includes('Four litres.'), await page())
  assert.ok((await day('2026-12-12')).includes('Five litres.') && (await day('2026-12-11')).includes('Four litres.'))

  // A Host restored from an older backup does not know the Work that is shown: the day in the part says which is the newer.
  const forget = () => s.works.delete([...s.works.keys()].at(-1)!)
  forget()
  s.work(question('How much water?'), '2026-12-11T03:00:00.000Z', 'An old answer.')
  await s.run()
  assert.ok((await page()).includes('Five litres.') && !(await page()).includes('An old answer.'), await page())
  assert.ok((await day('2026-12-11')).includes('An old answer.'))
  // One of the same day, which is not known to be older, and one of a later day are shown.
  for (const [at, text] of [['2026-12-12T00:30:00.000Z', 'Six litres.'], ['2026-12-13T01:00:00.000Z', 'Seven litres.']] as const) {
    forget()
    s.work(question('How much water?'), at, text)
    await s.run()
    assert.ok((await page()).includes(text), await page())
  }
  // A known one that was asked under another title is no newer answer of this Question.
  s.ask('beans--water.yml', question('How much rain?'))
  s.work(question('How much rain?'), '2026-12-10T01:00:00.000Z', 'A shower.')
  await s.run()
  assert.ok((await page()).includes('A shower.') && !(await page()).includes('Seven litres.'), await page())
})

test('a result that cannot be read is left out by name, the others of its Topic are written, a later run writes it, and a lost Host ends the run', async t => {
  const s = await site(t)
  await s.push('main', { 'README.md': 'Mine.\n' })
  for (const file of ['beans--water', 'beans--soil', 'beans--seed', 'peas--water']) s.ask(`${file}.yml`, question(`${file}?`))
  const unread: string[] = []
  const lose = (title: string, at: string) => {
    const work = s.work(question(title), at, `Found again: ${title}`, { result: 'not stored' })
    unread.push(work)
    return work
  }
  s.work(question('beans--water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  s.work(question('beans--soil?'), '2026-12-11T01:00:00.000Z', 'Loam.')
  const water = lose('beans--water?', '2026-12-11T01:00:00.000Z')
  const peas = lose('peas--water?', '2026-12-11T01:00:00.000Z')
  // Two results of one day, neither written yet: the older one stands in for the newer.
  s.work(question('beans--seed?'), '2026-12-11T01:00:00.000Z', 'Two deep.')
  const seed = lose('beans--seed?', '2026-12-11T02:00:00.000Z')
  const named = (stderr: string, expected: [string, string][]) => {
    const lines = stderr.trim().split('\n')
    assert.equal(lines.length, expected.length, stderr)
    for (const [file, work] of expected) assert.ok(lines.some(line => line.includes(`Question ${file}, Work ${work}: `)), stderr)
  }
  const first = await s.run()
  assert.equal(first.status, 1)
  named(first.stderr, [['beans--water.yml', water], ['beans--seed.yml', seed], ['peas--water.yml', peas]])
  const page = () => s.read('research/beans', 'beans/known.md')
  // The page shows the newest result there is to show, and does not count the other as written.
  assert.ok((await page()).includes('Two litres.') && (await page()).includes('Loam.') && !(await page()).includes(water), await page())
  assert.ok(!(await s.read('research/beans', 'beans/reports/2026-12-11.md')).includes(water))
  for (const file of ['known.md', 'reports/2026-12-11.md']) {
    const text = await s.read('research/beans', `beans/${file}`)
    assert.ok(text.includes('Two deep.') && !text.includes(seed), text)
  }
  // A Topic with nothing to write gets no branch and no pull request.
  assert.deepEqual(pulls(s).map(pr => pr.head), ['research/beans'])
  assert.equal(await s.tip('research/peas'), undefined)

  // The page shows the first result of a day whose second cannot be read: one of an earlier day that ended later does not take its place.
  const soil = lose('beans--soil?', '2026-12-11T02:00:00.000Z')
  s.work(question('beans--soil?'), '2026-12-09T01:00:00.000Z', 'Clay.')
  const second = await s.run()
  assert.equal(second.status, 1)
  named(second.stderr, [['beans--water.yml', water], ['beans--seed.yml', seed], ['peas--water.yml', peas], ['beans--soil.yml', soil]])
  assert.ok((await page()).includes('Loam.') && !(await page()).includes('Clay.'), await page())
  assert.ok((await s.read('research/beans', 'beans/reports/2026-12-09.md')).includes('Clay.'))
  assert.deepEqual((await s.run()).writes, [])

  for (const work of unread) Object.assign(s.works.get(work)!, { result: `result-${work}` })
  const last = await s.run()
  assert.deepEqual([last.status, last.stderr], [0, ''])
  const day = await s.read('research/beans', 'beans/reports/2026-12-11.md')
  for (const text of [await page(), day]) for (const title of ['beans--water?', 'beans--soil?', 'beans--seed?']) assert.ok(text.includes(`Found again: ${title}`), text)
  assert.ok((await s.read('research/peas', 'peas/known.md')).includes('Found again: peas--water?'))

  // A Host that is lost is no fault of one result: the run ends there, and waits for no other.
  const late = ['beans--water?', 'beans--soil?', 'peas--water?'].map(title => `result-${s.work(question(title), '2026-12-12T01:00:00.000Z', 'Late.')}`)
  for (const result of late) s.lost.add(result)
  const cut = await s.run()
  assert.deepEqual([cut.status, cut.writes], [1, []])
  assert.match(cut.stderr, /^reports: not connected: the Host .*\n$/)
  assert.equal(s.opened.filter(one => late.includes(one)).length, 1)
})

test('of two entries whose answers would go to one place the second is refused by name, and what else they hold is carried', async t => {
  // GitHub takes `Example/Answers` for the same repository. That entry shares only the reports with the first, and the shed only the page.
  // The attic shares a part only with these two, which are held back, and the loft shares none.
  const s = await site(t, [SETTINGS, { ...SETTINGS, project: 'kitchen' }, { ...SETTINGS, project: 'cellar', repository: 'Example/Answers', page: 'other.md' }, { ...SETTINGS, project: 'shed', reports: 'days' },
    { ...SETTINGS, project: 'attic', page: 'other.md', reports: 'days' }, { ...SETTINGS, project: 'loft', page: 'own.md', reports: 'own' }])
  await s.push('main', { 'README.md': 'Mine.\n' })
  for (const project of ['garden', 'kitchen', 'cellar', 'shed', 'attic', 'loft']) {
    s.ask('beans--water.yml', question(`Water in the ${project}?`), `${project}/weekly`)
    s.work(question(`Water in the ${project}?`), '2026-12-10T01:00:00.000Z', `The answer of the ${project}.`, { project })
  }
  s.ask('beans--soil.yml', question('Which soil?'), 'kitchen/weekly')
  s.work(question('Which soil?'), '2026-12-10T01:00:00.000Z', 'Loam.', { project: 'kitchen' })
  s.work(question('Water for peas?'), '2026-12-10T01:00:00.000Z', 'A cup.')
  // The first file keeps its place while it is broken, and holds back nothing else of its Project.
  for (const broken of [false, true]) {
    if (broken) {
      s.ask('beans--water.yml', '- a list\n')
      s.ask('peas--water.yml', question('Water for peas?'))
    }
    const run = await s.run()
    assert.equal(run.status, 1)
    const lines = run.stderr.trim().split('\n')
    assert.equal(lines.length, broken ? 5 : 4, run.stderr)
    for (const project of ['kitchen', 'cellar', 'shed']) assert.ok(lines.some(line => line.startsWith(`${project}/weekly beans--water.yml: `) && line.includes('garden/weekly beans--water.yml')), run.stderr)
    assert.ok(lines.some(line => line.startsWith('attic/weekly beans--water.yml: ') && line.includes('cellar/weekly beans--water.yml')), run.stderr)
    for (const file of ['beans/own.md', 'beans/own/2026-12-10.md']) assert.ok((await s.read('research/beans', file)).includes('The answer of the loft.'))
    for (const file of ['beans/known.md', 'beans/reports/2026-12-10.md']) {
      const text = await s.read('research/beans', file)
      assert.ok(text.includes('The answer of the garden.') && text.includes('Loam.') && !/answer of the (kitchen|cellar|shed)/.test(text), text)
    }
  }
  assert.ok((await s.read('research/peas', 'peas/known.md')).includes('A cup.'))
  assert.equal(s.submitted.length, 0)

  // While the first entry is refused or its directory cannot be listed, no other is asked or written at its place, and an entry with another place goes on.
  s.ask('beans--water.yml', question('Water in the garden?'))
  const entries: object[] = [...JSON.parse(readFileSync(join(s.home, 'reports.yml'), 'utf8')), { ...SETTINGS, project: 'barn', directory: 'notes/barn' }]
  const settle = (first: object) => writeFileSync(join(s.home, 'reports.yml'), JSON.stringify([first, ...entries.slice(1)]))
  const directory = join(s.home, 'projects', 'garden', 'schedules', 'weekly')
  const page = () => s.read('research/beans', 'beans/known.md')
  const faults: [string, () => void, () => void][] = [
    ['garden/weekly', () => { settle(entries[0]!); renameSync(directory, `${directory}-away`) }, () => renameSync(`${directory}-away`, directory)],
    ['reports.yml, entry 1', () => settle({ ...SETTINGS, base: '..' }), () => settle(entries[0]!)],
  ]
  for (const [turn, [name, fault, mend]] of faults.entries()) {
    s.submitted.length = 0
    s.work(question('Which soil?'), `2026-12-1${turn + 1}T01:00:00.000Z`, `Sand ${turn}.`, { project: 'kitchen' })
    s.ask(`beans--new${turn}.yml`, question(`New ${turn}?`), 'kitchen/weekly')
    s.ask(`corn--new${turn}.yml`, question(`New ${turn}?`), 'barn/weekly')
    s.ask(`corn--new${turn}.yml`, question(`New ${turn}?`), 'loft/weekly')
    s.work(question('Water in the loft?'), `2026-12-1${turn + 1}T01:00:00.000Z`, `Rain ${turn}.`, { project: 'loft' })
    const before = await page()
    fault()
    const run = await s.run()
    assert.equal(run.status, 1)
    assert.ok(run.stderr.startsWith(`${name}: `), run.stderr)
    const lines = run.stderr.trim().split('\n').slice(1)
    assert.deepEqual(lines.map(line => line.split(': ')[0]), ['kitchen/weekly', 'cellar/weekly', 'shed/weekly', 'attic/weekly'], run.stderr)
    for (const line of lines) assert.ok(line.includes(` ${name} `), line)
    assert.deepEqual([await page(), s.submitted.map(one => one.project)], [before, ['loft', 'barn']])
    assert.ok((await s.read('research/beans', 'beans/own.md')).includes(`Rain ${turn}.`))
    mend()
    const next = await s.run()
    assert.equal(next.stderr.trim().split('\n').length, 4, next.stderr)
    assert.deepEqual(s.submitted.map(one => one.project), ['loft', 'barn', 'kitchen'])
    assert.ok((await page()).includes('The answer of the garden.') && (await page()).includes(`Sand ${turn}.`) && !/answer of the (kitchen|cellar|shed)/.test(await page()), await page())
  }
  assert.deepEqual((await gitAsync(s.remote, ['ls-tree', '--name-only', 'research/beans:notes/topics/beans'])).trim().split('\n'), ['known.md', 'own.md', 'own', 'reports'])
})

test('of two Questions of a Project with one title in two directories the second is refused by name, and two entries may name one directory unless they share only the page or the reports', async t => {
  // GitHub takes `Example/Answers` for the same repository.
  const s = await site(t, [SETTINGS, { ...SETTINGS, directory: 'notes/copy' }, { ...SETTINGS, schedule: 'monthly', page: 'months.md' }, { ...SETTINGS, project: 'kitchen' },
    { ...SETTINGS, repository: 'Example/Answers', page: 'other.md' }, { ...SETTINGS, reports: 'days' }, { ...SETTINGS, page: 'own.md', reports: 'own' }, { ...SETTINGS, project: 'kitchen', page: 'other.md', reports: 'other' }])
  await s.push('main', { 'README.md': 'Mine.\n' })
  s.ask('beans--water.yml', question('How much water?'))
  s.ask('peas--water.yml', { ...question('How much water?'), context: 'For peas.' }, 'garden/monthly')
  // Another Project may have the title: its Works are its own.
  s.ask('corn--water.yml', question('How much water?'), 'kitchen/weekly')
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  // The refused entries can be read, so they put no resting Question in doubt.
  s.ask('retired/beans--soil.yml', question('Which soil?'))
  s.work(question('Which soil?'), '2026-12-10T01:00:00.000Z', 'Loam.')
  const run = await s.run()
  assert.equal(run.status, 1)
  const [other, days, titled, held, ...more] = run.stderr.split('\n')
  assert.deepEqual([other, days, more], ['reports.yml, entry 5: has the Questions and the reports of entry 1 and another page, so one of the two pages would never be written', 'reports.yml, entry 6: has the Questions and the page of entry 1 and other reports, so one of the two directories of reports would never be written', ['']])
  // The refused entry keeps its place against a later one.
  assert.equal(held, 'kitchen/weekly: not asked and not written in this run: its place is held while reports.yml, entry 5 is refused or cannot be read')
  assert.match(titled!, /^garden\/monthly peas--water\.yml: has the title of garden\/weekly beans--water\.yml, /)
  assert.deepEqual(s.submitted.map(one => one.project), ['kitchen'])
  assert.deepEqual(pulls(s).map(pr => pr.head), ['research/beans'])
  for (const page of ['topics/beans/known.md', 'copy/beans/known.md', 'topics/beans/own.md']) assert.ok((await gitAsync(s.remote, ['show', `research/beans:notes/${page}`])).match(/Two litres\.|Loam\./g)?.length === 2, page)
})

test('a resting Question takes no result that an active one or another resting one could have, and only a result that is not held is named', async t => {
  const s = await site(t, [SETTINGS, { ...SETTINGS, directory: 'notes/copy' }, { ...SETTINGS, schedule: 'monthly' }, { ...SETTINGS, project: 'kitchen' }])
  await s.push('main', { 'README.md': 'Mine.\n' })
  // The active one has the title, in the same directory and in that of a later entry, and nothing is said of the resting one.
  s.ask('beans--water.yml', question('How much water?'))
  s.ask('retired/beans--litres.yml', question('How much water?'))
  s.ask('peas--water.yml', question('Which soil?'), 'garden/monthly')
  s.ask('retired/beans--soil.yml', question('Which soil?'))
  s.work(question('How much water?'), '2026-12-12T02:00:00.000Z', 'Four litres.')
  s.work(question('Which soil?'), '2026-12-11T01:00:00.000Z', 'Loam.')
  // Of two resting ones neither has a result, nor has one whose answers would go where those of an active or a resting one go.
  s.ask('retired/beans--seed.yml', question('How deep?'))
  s.ask('retired/beans--deep.yml', question('How deep?'))
  s.ask('retired/beans--water.yml', question('How little water?'))
  s.ask('retired/beans--light.yml', question('How much sun?'))
  s.ask('retired/beans--light.yml', question('How much shade?'), 'garden/monthly')
  // Another Project may have the title, active and at rest.
  s.ask('corn--water.yml', question('How deep?'), 'kitchen/weekly')
  s.ask('retired/corn--deep.yml', question('How much sun?'), 'kitchen/weekly')
  s.work(question('How deep?'), '2026-12-01T00:00:00.000Z', undefined, { project: 'kitchen' })
  // The older one of a day is replaced by the newer, and not named.
  const older = s.work(question('How deep?'), '2026-12-12T00:30:00.000Z', 'One deep.')
  const doubted = ([['How deep?', 'deep', 'weekly retired/beans--seed.yml'], ['How little water?', 'water', 'weekly beans--water.yml'], ['How much sun?', 'light', 'monthly retired/beans--light.yml'], ['How much shade?', 'light', 'weekly retired/beans--light.yml']] as const)
    .map(([title, file, other]) => ({ work: s.work(question(title), '2026-12-12T01:00:00.000Z', `Found: ${title}`), file, other }))
  const page = () => s.read('research/beans', 'beans/known.md')
  const doubt = await s.run()
  assert.equal(doubt.status, 1)
  const copy = await gitAsync(s.remote, ['show', 'research/beans:notes/copy/beans/known.md'])
  for (const text of [await page(), await s.read('research/beans', 'beans/reports/2026-12-12.md')]) assert.ok(text.includes('Four litres.') && doubted.every(({ work }) => !text.includes(work)), text)
  assert.deepEqual([...(await page()).matchAll(/system:result (\S+) \S+ -->\n/g)].map(match => match[1]), ['water'])
  assert.ok((await s.read('research/peas', 'peas/known.md')).includes('Loam.'))
  // The copy has another place, where only the title and the file name are in doubt.
  assert.ok(copy.includes('Found: How much sun?') && !copy.includes('deep') && !copy.includes('little'), copy)
  const lines = doubt.stderr.trim().split('\n')
  assert.equal(lines.length, 6, doubt.stderr)
  for (const { work, file, other } of doubted) assert.equal(lines.filter(line => line.includes(`Question retired/beans--${file}.yml, Work ${work}: `) && line.includes(`garden/${other}`)).length, file === 'light' ? 1 : 2, doubt.stderr)

  // With one of the two gone the result is carried, and a second one that comes after, in this Topic or in another, is no doubt about it.
  const retired = (schedule: string, file: string) => rmSync(join(s.home, 'projects', 'garden', 'schedules', schedule, 'retired', file))
  retired('weekly', 'beans--deep.yml')
  retired('weekly', 'beans--water.yml')
  retired('monthly', 'beans--light.yml')
  const carried = await s.run()
  assert.deepEqual([carried.status, carried.stderr], [0, ''])
  assert.ok((await page()).includes('Found: How deep?') && (await page()).includes('Found: How much sun?') && !(await page()).includes(older), await page())
  s.ask('retired/beans--deep.yml', question('How deep?'))
  s.ask('retired/apples--deep.yml', question('How deep?'))
  s.work(question('How much water?'), '2026-12-13T01:00:00.000Z', 'Five litres.')
  const held = await s.run()
  assert.deepEqual([held.status, held.stderr], [0, ''])
  assert.ok((await page()).includes('Five litres.') && (await page()).includes('Found: How deep?'), await page())
  assert.equal(s.submitted.length, 0)
})

test('while an entry, one of its directories or a file cannot be read no resting Question is written over an answer, and one reached by a link too is carried once', async t => {
  const entries = [SETTINGS, { ...SETTINGS, schedule: 'monthly' }]
  const s = await site(t, entries)
  await s.push('main', { 'README.md': 'Mine.\n' })
  const settle = (value: unknown) => writeFileSync(join(s.home, 'reports.yml'), JSON.stringify(value))
  const directory = join(s.home, 'projects', 'garden', 'schedules', 'monthly')
  s.ask('beans--water.yml', question('How much water?'), 'garden/monthly')
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  assert.equal((await s.run()).status, 0)
  s.ask('retired/beans--water.yml', question('How little water?'))
  const sip = s.work(question('How little water?'), '2026-12-09T01:00:00.000Z', 'A sip.')
  const page = () => s.read('research/beans', 'beans/known.md')
  const active = await page()
  const faults: [string, () => void, () => void][] = [
    ['reports.yml, entry 2', () => settle([SETTINGS, { ...entries[1], more: 1 }]), () => settle(entries)],
    ['garden/monthly', () => renameSync(directory, `${directory}-away`), () => renameSync(`${directory}-away`, directory)],
    ['garden/monthly beans--water.yml', () => s.ask('beans--water.yml', '- a list\n', 'garden/monthly'), () => s.ask('beans--water.yml', question('How much water?'), 'garden/monthly')],
    // The owner of the place rests too.
    ['garden/monthly retired/beans--water.yml', () => { s.rest('beans--water.yml', 'garden/monthly'); s.ask('retired/beans--water.yml', '- a list\n', 'garden/monthly') }, () => s.ask('retired/beans--water.yml', question('How much water?'), 'garden/monthly')],
    ['garden/monthly retired', () => {
      renameSync(join(directory, 'retired'), join(directory, 'away'))
      s.ask('retired', 'No directory.', 'garden/monthly')
      s.ask('peas--climb.yml', question('Do peas climb?'))
      s.work(question('Do peas climb?'), '2026-12-11T01:00:00.000Z', 'They do.')
    }, () => { rmSync(join(directory, 'retired')); renameSync(join(directory, 'away'), join(directory, 'retired')) }],
  ]
  for (const [name, fault, mend] of faults) {
    fault()
    const run = await s.run()
    assert.equal(await page(), active, name)
    assert.ok(run.stderr.startsWith(`${name}: `), run.stderr)
    // The place of a broken file at rest is known, and its title is held against none.
    const cause = name.includes('retired/') ? `overwrite the answers of ${name}` : `: ${name} cannot be read`
    assert.ok(run.stderr.split('\n').some(line => line.includes(`Question retired/beans--water.yml, Work ${sip}: `) && line.includes(cause)), run.stderr)
    mend()
  }
  // The active Question had its result in the last of these runs.
  assert.ok((await s.read('research/peas', 'peas/known.md')).includes('They do.'))
  const mended = await s.run()
  assert.deepEqual([mended.status, mended.writes, await page()], [1, [], active])
  assert.match(mended.stderr, new RegExp(`^.*${sip}.*garden/monthly retired/beans--water\\.yml\\n$`))

  // The first entry has a file that two reach, as while it is active.
  s.rest('peas--climb.yml')
  symlinkSync('weekly', join(s.home, 'projects', 'garden', 'schedules', 'linked'))
  settle([SETTINGS, { ...SETTINGS, schedule: 'linked' }])
  s.ask('retired/plain.yml', question('Which bed?'))
  s.work(question('Which bed?'), '2026-12-11T01:00:00.000Z', 'The long one.')
  const linked = await s.run()
  assert.deepEqual([linked.status, linked.stderr], [0, ''])
  assert.ok((await s.read('research/weekly', 'weekly/known.md')).includes('The long one.'))
  assert.deepEqual(pulls(s).map(pr => pr.head).sort(), ['research/beans', 'research/peas', 'research/weekly'])
})

test('what a person wrote outside the markers stays, on the base and on the branch', async t => {
  const s = await site(t)
  // Above 1 MB GitHub answers without the content; the lines end as a person's editor ended them.
  const mine = `# Beans\r\n\r\n${'My own line.\r\n'.repeat(90_000)}No newline at the end`
  await s.push('main', { 'notes/topics/beans/known.md': mine })
  s.ask('beans--water.yml', question('How much water?'))
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  const first = await s.run()
  assert.deepEqual([first.status, first.stderr], [0, ''])
  const written = await s.read('research/beans', 'beans/known.md')
  assert.ok(written.startsWith(`${mine}\n`) && written.includes('Two litres.'))

  await s.push('research/beans', { 'notes/topics/beans/known.md': `Above.\n${written.slice(mine.length)}\nBelow.\n`, 'notes/topics/beans/own.md': 'Mine.\n' })
  s.work(question('How much water?'), '2026-12-11T01:00:00.000Z', 'Three litres.')
  // A page that is not UTF-8 could not be written back as it was: its Topic is refused, and the other is carried.
  await s.push('main', { 'notes/topics/peas/known.md': Buffer.from([0x50, 0xe9, 0x0a]) })
  s.ask('peas--water.yml', question('Do peas climb?'))
  s.work(question('Do peas climb?'), '2026-12-09T01:00:00.000Z', 'They do.')
  const second = await s.run()
  assert.equal(second.status, 1)
  assert.match(second.stderr, /^.*Topic peas: .*known\.md is not UTF-8 text\n$/)
  assert.equal(await s.tip('research/peas'), undefined)
  const edited = await s.read('research/beans', 'beans/known.md')
  assert.ok(edited.startsWith('Above.\n') && edited.endsWith('\nBelow.\n'), edited)
  assert.ok(edited.includes('Three litres.') && !edited.includes('Two litres.'), edited)
  assert.equal(edited.match(/system:results/g)!.length, 2)
  assert.equal(await s.read('research/beans', 'beans/own.md'), 'Mine.\n')

  // A person who takes the command's part off the page is not answered with it until there is a new result.
  await s.push('research/beans', { 'notes/topics/beans/known.md': 'Only mine.\n' })
  assert.deepEqual((await s.run()).writes, [])
})

test('a file whose markers are not one whole part is refused by name with no write, and the other Topics are carried', async t => {
  const s = await site(t)
  const [open, close] = ['<!-- system:results 1 -->', '<!-- /system:results 1 -->']
  const spoilt = {
    // An example and nothing else: in backticks, in tildes around backticks, and in a fence the text never closes.
    fenced: `Mine.\n\n\`\`\`text\n${open}\nMy example.\n${close}\n\`\`\`\n`,
    tildes: `~~~~\n~~~\n\`\`\`\`\n${open}\nMy example.\n${close}\n~~~~\n`,
    endless: `Mine.\r\n\r\n\`\`\`\r\nMy code.\r\n`,
    indented: `1. Mine:\n\n   ${open}\n   My example.\n   ${close}\n`,
    doubled: `${open}\nMine.\n${open}\n${close}\n`,
    unclosed: `${open}\nMine.\n`,
    mixed: `${open}\nMine.\n<!-- /system:results 2 -->\n`,
    inner: `${open}\n<!-- system:result water w-1 -->\nMine.\n${close}\n`,
  }
  for (const [topic, page] of Object.entries(spoilt)) await s.push('main', { [`notes/topics/${topic}/known.md`]: page })
  // Fences that are closed, or are none, hide nothing, and neither does one a result leaves open inside the command's part.
  const part = `<!-- system:result soil w-1 -->\n\`\`\`\nLoam.\n<!-- /system:result w-1 -->`
  const fences = '```a`b\n\n  ~~~\n```\n  ~~~~\n\n- ```\n  In a list.\n  ```\n\n1. ```\n   Never closed in its item.\n\n<!--\n```\n-->\n'
  await s.push('main', { 'notes/topics/whole/known.md': `${fences}\n${open}\n${part}\n${close}\n` })
  // A day's report is as much a person's as the page is.
  await s.push('main', { 'notes/topics/report/reports/2026-12-10.md': spoilt.doubled })
  for (const topic of [...Object.keys(spoilt), 'report', 'whole']) {
    s.ask(`${topic}--water.yml`, question(`Water for ${topic}?`))
    s.work(question(`Water for ${topic}?`), '2026-12-10T01:00:00.000Z', 'Two litres.')
  }
  const run = await s.run()
  assert.equal(run.status, 1)
  const lines = run.stderr.trim().split('\n')
  assert.equal(lines.length, 9, run.stderr)
  for (const topic of Object.keys(spoilt)) assert.ok(lines.some(line => line.includes(`Topic ${topic}: notes/topics/${topic}/known.md `)), `${topic} is not named in ${run.stderr}`)
  assert.ok(lines.some(line => line.includes('Topic report: notes/topics/report/reports/2026-12-10.md ')), run.stderr)
  assert.deepEqual(pulls(s).map(pr => pr.head), ['research/whole'])
  // The tree, the commit, the branch and the pull request of the one good Topic.
  assert.equal(run.writes.length, 4)
  assert.ok((await s.read('research/whole', 'whole/known.md')).startsWith(fences))
})

for (const [how, branch] of [['merged', 'pushed to by a person'], ['closed', 'deleted']] as const) {
  test(`after the pull request is ${how}, its branch ${branch}, that branch never moves and only a new result opens another, from the base as it is`, async t => {
    const s = await site(t)
    await s.push('main', { 'README.md': 'Mine.\n' })
    s.ask('beans--water.yml', question('How much water?'))
    s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
    await s.run()
    // Each turn finishes the newest branch of the series; the next result opens the one after it.
    for (const [turn, next] of ['research/beans.2', 'research/beans.3'].entries()) {
      const old = pulls(s).at(-1)!.head
      if (how === 'closed') await s.push(old, { 'notes/topics/beans/known.md': `Mine.\n<!-- system:results 1 -->\n${await s.read(old, 'beans/known.md')}` })
      const tip = (await s.tip(old))!
      if (how === 'merged') await s.push('main', Object.fromEntries(await Promise.all(['known.md', `reports/2026-12-1${turn}.md`].map(async file => [`notes/topics/beans/${file}`, await s.read(tip, `beans/${file}`)]))))
      s.change(state => { Object.assign(state.repositories[REPOSITORY].pulls.at(-1), { state: 'closed', sha: tip }) })
      const left = branch === 'pushed to by a person' ? await s.push(old, { 'notes/topics/beans/mine.md': 'Mine.\n' }) : undefined
      if (!left) await gitAsync(s.remote, ['update-ref', '-d', `refs/heads/${old}`])
      const base = await s.push('main', { 'notes/topics/beans/other.md': `Written since ${turn}.\n` })
      const nothing = await s.run()
      assert.deepEqual([nothing.status, nothing.stderr, nothing.writes], [0, '', []])

      s.work(question('How much water?'), `2026-12-1${turn + 1}T01:00:00.000Z`, `Answer ${turn}.`)
      const run = await s.run()
      assert.deepEqual([run.status, run.stderr], [0, ''])
      assert.equal(await s.tip(old), left)
      assert.deepEqual(pulls(s).filter(pr => pr.state === 'open').map(pr => pr.head), [next])
      assert.deepEqual((await gitAsync(s.remote, ['rev-list', '--parents', `main..${next}`])).trim().split(/\s/).slice(1), [base])
      // What the base lacks after a close comes along, so that no result is left behind.
      const days = Array.from({ length: turn + 2 }, (_, day) => day).slice(how === 'merged' ? -1 : 0)
      assert.deepEqual((await gitAsync(s.remote, ['diff', '--name-only', 'main', next])).trim().split('\n'), ['known.md', ...days.map(day => `reports/2026-12-1${day}.md`)].map(file => `notes/topics/beans/${file}`))
      assert.deepEqual((await s.run()).writes, [])
    }
  })
}

test('a result in doubt that a closed pull request held is not named, with or without a later one open, and any other is', async t => {
  const s = await site(t)
  await s.push('main', { 'README.md': 'Mine.\n' })
  s.ask('beans--soil.yml', question('Which soil?'))
  s.ask('beans--net.yml', question('Which net?'))
  s.ask('retired/beans--deep.yml', question('How deep?'))
  const held = [s.work(question('How deep?'), '2026-12-10T01:00:00.000Z', 'Two deep.'), s.work(question('Which net?'), '2026-12-10T01:00:00.000Z', 'A wide one.')]
  s.keys.set(held[1]!, 'reports/garden/beans--net.yml/1')
  s.work(question('Which soil?'), '2026-12-10T01:00:00.000Z', 'Loam.')
  assert.equal((await s.run()).status, 0)
  // A person emptied the page before the close, so that only the day's report says what was held.
  const sha = await s.push('research/beans', { 'notes/topics/beans/known.md': 'Mine.\n' })
  s.change(state => { Object.assign(state.repositories[REPOSITORY].pulls[0], { state: 'closed', sha }) })
  // Now one title has two files at rest and the other has none.
  s.ask('retired/beans--seed.yml', question('How deep?'))
  rmSync(join(s.home, 'projects', 'garden', 'schedules', 'weekly', 'beans--net.yml'))
  s.work(question('Which soil?'), '2026-12-11T01:00:00.000Z', 'Sand.')
  const opening = await s.run()
  assert.deepEqual([opening.status, opening.stderr], [0, ''])
  assert.deepEqual(pulls(s).map(pr => [pr.head, pr.state]), [['research/beans', 'closed'], ['research/beans.2', 'open']])
  const next = await s.run()
  assert.deepEqual([next.status, next.stderr, next.writes], [0, '', []])

  // The next result of the title was in no pull request. One that is open again is not closed, and what only it holds is named.
  const named = async (...works: string[]) => {
    const run = await s.run()
    assert.deepEqual([run.status, run.stderr.match(/w-\d{16}/g)?.toSorted()], [1, works.toSorted()], run.stderr)
  }
  const later = s.work(question('How deep?'), '2026-12-12T01:00:00.000Z', 'Three deep.')
  await named(later)
  s.change(state => { state.repositories[REPOSITORY].pulls[0].state = 'open' })
  await named(later, ...held)
})

test('a base that is a branch of the results of its own Topic is refused by name with no write, and that of another Topic is a base', async t => {
  const s = await site(t)
  s.ask('beans--water.yml', question('How much water?'))
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  const settle = (...entries: object[]) => writeFileSync(join(s.home, 'reports.yml'), JSON.stringify(entries.map(entry => ({ ...SETTINGS, ...entry }))))
  const refusal = (base: string) => `${REPOSITORY}, Topic beans: the base ${base} is a branch of the results of this Topic, so no pull request can target it\n`
  for (const base of ['research/beans', 'research/beans.2', 'research/beans.10']) {
    await s.push(base, { 'README.md': 'Mine.\n' })
    settle({ base })
    const run = await s.run()
    assert.deepEqual([run.status, run.stderr, run.writes], [1, refusal(base), []])
  }
  // The series has no `.1`, so that is a branch of a person.
  await s.push('research/corn.1', { 'README.md': 'Mine.\n' })
  settle({ base: 'research/beans' }, { schedule: 'monthly', base: 'research/corn.1' })
  s.ask('peas--water.yml', question('Do peas climb?'))
  s.work(question('Do peas climb?'), '2026-12-10T01:00:00.000Z', 'They do.')
  s.ask('corn--water.yml', question('How tall?'), 'garden/monthly')
  s.work(question('How tall?'), '2026-12-10T01:00:00.000Z', 'Two metres.')
  const run = await s.run()
  assert.deepEqual([run.status, run.stderr], [1, refusal('research/beans')])
  assert.deepEqual(pulls(s).map(pr => [pr.head, pr.base]), [['research/peas', 'research/beans'], ['research/corn', 'research/corn.1']])
})

test('nothing is written to a repository that is not known to be private, nor read outside the directory of a Topic', async t => {
  const entry = (name: string) => ({ ...SETTINGS, repository: `example/${name}` })
  const s = await site(t, [null, entry('public'), entry('internal'), entry('silent'), entry('absent'), { ...SETTINGS, directory: 'notes/../..' }, SETTINGS, { ...SETTINGS, base: 'next' }, { ...SETTINGS, page: '../known.md' }, { ...SETTINGS, schedule: '..', reports: '..' }, { ...SETTINGS, page: SETTINGS.reports }, { ...SETTINGS, branch: 'research' }])
  await s.push('main', { 'README.md': 'Mine.\n' })
  s.change(state => {
    const one = state.repositories[REPOSITORY]
    state.repositories['example/public'] = { ...one, answer: { private: false, visibility: 'public' } }
    state.repositories['example/internal'] = { ...one, answer: { private: true, visibility: 'internal' } }
    state.repositories['example/silent'] = { ...one, answer: {} }
  })
  s.ask('beans--water.yml', question('How much water?'))
  // The dots of this name are in no path: its Topic is named as the Schedule.
  s.ask('..--water.yml', question('Outside?'))
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  s.work(question('Outside?'), '2026-12-10T01:00:00.000Z', 'Outside.')
  const run = await s.run()
  assert.equal(run.status, 1)
  // An entry is carried although each one before it failed; the one after it finds a pull request for another base.
  assert.ok(run.writes.length > 0)
  for (const call of run.writes) assert.ok(call.path.startsWith(`repos/${REPOSITORY}/`), call.path)
  for (const [index, call] of run.calls.entries()) if (call.method !== 'GET') assert.equal(run.calls[index - 1]!.path, `repos/${REPOSITORY}`)
  for (const word of ['example/public', 'example/internal', 'example/silent', 'directory: ', 'page: ', 'schedule: ', 'reports: not', 'page and reports are one name', 'Unrecognized key: "branch"', 'targets main, not next']) assert.ok(run.stderr.includes(word), `${word} is not in ${run.stderr}`)
  const paths = run.calls.flatMap(call => [...(/\/contents\/([^?]*)/.exec(call.path)?.slice(1) ?? []), ...(call.input?.tree?.map?.((one: { path: string }) => one.path) ?? [])])
  assert.ok(paths.length > 0)
  for (const path of paths) assert.match(path, /^notes\/topics\/(beans|weekly)\/(known\.md|reports\/2026-12-10\.md)$/)
  assert.ok(!run.calls.some(call => /git\/trees\/|recursive/.test(call.path)))
})

test('a run that loses the race for the branch, or stops half way, leaves every commit, and the next run does the rest for the same base only', async t => {
  const dev = { ...SETTINGS, base: 'dev' }
  // GitHub takes `Example/Answers` for the same repository.
  const s = await site(t, [{ ...SETTINGS, repository: 'Example/Answers' }, dev])
  const settle = (...entries: object[]) => writeFileSync(join(s.home, 'reports.yml'), JSON.stringify(entries))
  // Each base has a file that the other lacks.
  await gitAsync(s.remote, ['update-ref', 'refs/heads/dev', await s.push('main', { 'README.md': 'Mine.\n' })])
  await s.push('dev', { 'dev.md': 'Only here.\n' })
  const point = (branch: string, commit: string) => gitAsync(s.remote, ['update-ref', `refs/heads/${branch}`, commit])
  const empty = async (parent: string, message: string, merged: string[] = []) => (await gitAsync(s.remote, ['commit-tree', `${parent}^{tree}`, ...[parent, ...merged].flatMap(one => ['-p', one]), '-m', message])).trim()
  /** More commits than one answer lists. */
  const many = async (parent: string) => (await gitAsync(s.remote, ['fast-import', '--quiet', '--force'], `${Array.from({ length: 101 }, (_, number) => `commit refs/by-hand\nmark :${number + 1}\ncommitter Test <test@example.com> ${Math.floor(Date.now() / 1000)} +0000\ndata 7\nBy hand\n${number ? '' : `from ${parent}\n`}`).join('')}get-mark :101\n`)).trim()
  // The base has a long history, and results merged into it that another base had first.
  const root = (await s.tip('main'))!
  await point('main', await empty(await many(root), 'A merge', [await empty(root, 'Research results: beans\n\nBase: old')]))
  await s.push('main', { 'main.md': 'Only here.\n' })
  s.ask('beans--water.yml', question('How much water?'))
  s.work(question('How much water?'), '2026-12-10T01:00:00.000Z', 'Two litres.')
  // Only the entry names `main`: the default branch is another.
  s.change(state => { state.before = { call: 'POST pulls', fail: true }; state.repositories[REPOSITORY].answer.default_branch = 'trunk' })
  const stopped = await s.run()
  const refusal = `${REPOSITORY}, Topic beans: the branch research/beans has no pull request and holds commits of main that dev lacks, so garden/weekly does not continue it for dev\n`
  assert.deepEqual([stopped.status, stopped.stderr.replace(/^.*HTTP 502.*\n/, '')], [1, refusal])
  assert.equal(pulls(s).length, 0)
  const started = await s.tip('research/beans')
  assert.equal((await gitAsync(s.remote, ['rev-list', '--count', 'main..research/beans'])).trim(), '1')
  // Nor with no entry left that names the base it was started from, which is the default branch.
  settle(dev)
  s.change(state => { delete state.repositories[REPOSITORY].answer.default_branch })
  const other = await s.run()
  assert.deepEqual([other.status, other.stderr, other.writes, await s.tip('research/beans')], [1, refusal, [], started])
  // Nor when nothing names that base any more: the commit does. It says so for a base that has all the commits too.
  s.change(state => { state.repositories[REPOSITORY].answer.default_branch = 'trunk' })
  const unnamed = (cause: string, base = 'dev') => `${REPOSITORY}, Topic beans: the branch research/beans has no pull request and ${cause}, so garden/weekly does not continue it for ${base}\n`
  const refused = async (cause: string, base = 'dev') => {
    settle({ ...SETTINGS, base })
    const [before, run] = [await s.tip('research/beans'), await s.run()]
    assert.deepEqual([run.status, run.stderr, run.writes, await s.tip('research/beans')], [1, unnamed(cause, base), [], before])
  }
  await refused('was started from main')
  await point('ahead', (await s.tip('main'))!)
  await refused('was started from main', 'ahead')
  // The commit of a release that named no base is judged by what is below it, also under a second one.
  const bare = await empty(await empty((await s.tip('main'))!, 'Research results: beans'), 'Research results: beans')
  await point('research/beans', bare)
  await refused('was not started from dev')
  await point('research/beans', await many((await s.tip('dev'))!))
  await refused('has more commits that dev lacks than can be looked at')
  // Both go on for their own base, as a person's work does: here up to the pull request, which GitHub fails to open.
  settle(SETTINGS)
  for (const commit of [bare, await empty((await s.tip('main'))!, 'By hand')]) {
    await point('research/beans', commit)
    s.change(state => { state.before = { call: 'POST pulls', fail: true } })
    const run = await s.run()
    assert.match(run.stderr, /^example\/answers, Topic beans: POST .*HTTP 502.*\n$/)
  }
  await point('research/beans', started!)
  // A person's commit on top is no other base, nor is a base that is this branch itself, one that shares a start with it, one with no common start or one that is gone.
  await s.push('research/beans', { 'notes/topics/beans/before.md': 'Mine.\n' })
  await s.push('apart', { 'README.md': 'Another start.\n' })
  mkdirSync(join(s.home, 'projects', 'garden', 'schedules', 'monthly'))
  settle(SETTINGS, ...['dev', 'research/beans', 'apart', 'gone'].map(base => ({ ...SETTINGS, schedule: 'monthly', base })))
  const continued = await s.run()
  assert.deepEqual([continued.status, continued.stderr], [0, ''])
  assert.deepEqual(pulls(s).map(pr => [pr.head, pr.base]), [['research/beans', 'main']])
  // GitHub adds the files of the whole repository that differ to the first page of a comparison.
  const compared = continued.calls.filter(call => call.path.includes('/compare/'))
  assert.ok(compared.length > 0 && compared.every(call => call.path.endsWith('&page=2')), JSON.stringify(compared))
  assert.equal((await gitAsync(s.remote, ['rev-list', '--count', 'main..research/beans'])).trim(), '2')

  // A person pushes between the command's read of the branch and its write.
  const tip = (await s.tip('research/beans'))!
  s.work(question('How much water?'), '2026-12-11T01:00:00.000Z', 'Answer 11.')
  const commit = await s.commit({ 'notes/topics/beans/mine.md': 'Mine.\n' }, tip)
  s.change(all => { all.before = { call: 'PATCH git/refs', push: { branch: 'research/beans', commit } } })
  const lost = await s.run()
  assert.equal(lost.status, 1)
  assert.match(lost.stderr, /^.*research\/beans.*\n$/)
  assert.equal(await s.tip('research/beans'), commit)
  assert.equal((await s.run()).status, 0)
  assert.equal(await s.read('research/beans', 'beans/mine.md'), 'Mine.\n')
  assert.ok((await s.read('research/beans', 'beans/known.md')).includes('Answer 11.'))
  assert.equal(pulls(s).length, 1)

  // A person closes the pull request while the command writes: its branch is finished, and the result goes to the next one.
  const finished = await s.tip('research/beans')
  s.work(question('How much water?'), '2026-12-12T01:00:00.000Z', 'Answer 12.')
  s.change(all => { all.before = { call: 'POST git/commits', close: 1 } })
  assert.equal((await s.run()).status, 1)
  assert.equal(await s.tip('research/beans'), finished)
  // A run of the next branch that stopped half way is continued there. Another repository's branch of the same name, and more pull requests than one answer holds, change nothing.
  s.change(all => {
    all.repositories[REPOSITORY].pulls.push({ number: 2, state: 'closed', merged_at: null, title: '', body: '', head: 'research/beans.2', sha: finished, base: 'main', fork: 'someone/answers' })
    for (let number = 3; number < 103; number++) all.repositories[REPOSITORY].pulls.push({ number, state: 'closed', merged_at: null, title: '', body: '', head: 'other', sha: finished, base: 'main' })
    all.before = { call: 'POST pulls', fail: true }
  })
  assert.equal((await s.run()).status, 1)
  const half = await s.tip('research/beans.2')
  assert.ok(half)
  assert.equal((await s.run()).status, 0)
  assert.deepEqual([await s.tip('research/beans'), await s.tip('research/beans.2')], [finished, half])
  assert.deepEqual(pulls(s).filter(pr => pr.state === 'open').map(pr => pr.head), ['research/beans.2'])

  // With the first pull request opened again beside it, the newest one is the Topic's.
  s.change(all => { all.repositories[REPOSITORY].pulls[0].state = 'open' })
  s.work(question('How much water?'), '2026-12-13T01:00:00.000Z', 'Answer 13.')
  assert.equal((await s.run()).status, 0)
  assert.equal(await s.tip('research/beans'), finished)
  assert.ok((await s.read('research/beans.2', 'beans/known.md')).includes('Answer 13.'))

  // The newer pull request is closed, the older one takes one more result and is closed too: what either held is not new.
  const end = async (head: string) => {
    const sha = await s.tip(head)
    s.change(all => { Object.assign(all.repositories[REPOSITORY].pulls.findLast((pr: any) => pr.head === head && !pr.fork), { state: 'closed', sha }) })
  }
  await end('research/beans.2')
  s.work(question('How much water?'), '2026-12-14T01:00:00.000Z', 'Answer 14.')
  assert.equal((await s.run()).status, 0)
  assert.ok((await s.read('research/beans', 'beans/known.md')).includes('Answer 14.'))
  await end('research/beans')
  const quiet = await s.run()
  assert.deepEqual([quiet.status, quiet.stderr, quiet.writes], [0, '', []])
  // Their pages say so, and no day's report is asked for, of them or of the base.
  assert.ok(!quiet.calls.some(call => call.path.includes('/reports/')), JSON.stringify(quiet.calls))
})
})
