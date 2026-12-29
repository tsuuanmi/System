/** What `project.list` says of a home and its Works, and what `project.add` and `topic.add` leave there, also when they are broken off. */
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError, operations } from '@system/api'
import type { Facts } from '@system/work'
import { topicResults } from '../../research/src/results.ts'
import { fold, recordSchema } from '../../work/src/record.ts'
import { addProject, addTopic, listProjects } from '../src/projects.ts'
import { addItem } from '../src/todo-edit.ts'

type Work = Facts['works'][number]
let made = 0
/** A Work of `project` under `key` that ended on `day`; without a `day` it runs. */
function work(project: string, key: string, day?: string, { workflow = 'research', status = 'succeeded', replay }: Record<string, string> = {}): Work {
  const parsed = recordSchema.parse({
    id: `w-${String(++made).padStart(16, '0')}`,
    events: [
      {
        type: 'admitted',
        at: '2026-01-01T00:00:00.000Z',
        key,
        request: 'r',
        task: 't',
        project,
        ...(replay === undefined ? {} : { replay }),
        workflow: { id: workflow, version: 1, steps: [{ id: 'one', kind: 'worker', capability: 'x', produces: 'text' }] },
      },
      ...(day === undefined ? [] : [{ type: 'terminal', at: `${day}T23:30:00.000Z`, status }]),
    ],
  })
  return { view: fold(parsed).view, events: parsed.events, publishing: false, title: async () => 'T' }
}

function homeOf(t: TestContext, files: Record<string, string> = {}): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'system-projects-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(home, path)), { recursive: true })
    writeFileSync(join(home, path), text)
  }
  return home
}
const workspaces = (...names: string[]) => names.map((name) => ({ name, path: `/srv/secret-place/${name}` }))
const list = async (home: string, { projects = [], works = [] }: Partial<Facts> = {}, params: object = {}) =>
  operations['project.list'].result.parse(await listProjects(home, projects, topicResults(works), operations['project.list'].params.parse(params)))
const project = (home: string, name: string, description = 'What for', projects: Facts['projects'] = []) =>
  addProject(home, projects, operations['project.add'].params.parse({ project: name, description }))
const topic = (home: string, name: string, slug: string, title = 'A title', projects: Facts['projects'] = []) =>
  addTopic(home, projects, operations['topic.add'].params.parse({ project: name, topic: slug, title }))
const refusal = (code: string, why: RegExp) => (error: unknown) => {
  assert.ok(error instanceof ApiError, String(error))
  assert.deepEqual([error.code, why.test(error.message)], [code, true], error.message)
  return true
}
/** Every path below a directory, with the text of each file. */
const tree = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .map((one) => [join(one.parentPath, one.name), one.isFile() ? readFileSync(join(one.parentPath, one.name), 'latin1') : ''] as const)
    .sort()
const report = "updated: '2026-02-01T10:00'\nwork: w-0123456789abcdef\nnote: N\ninsights: []\n"

test('project.list gives each workspace and each notes directory once, by name, and each topic once whatever makes it known, the latest result first', async (t) => {
  const home = homeOf(t, {
    'projects/garden/project.yml': 'description: Plants, by ann@example.com\n',
    'projects/garden/learning/water.yml': `topic: water\ntitle: Watering, ann@example.com\n${report}`,
    'projects/garden/learning/soil.yml': 'topic: soil\ntitle: Soil\n',
    'projects/garden/schedules/weekly/water--how-much.yml': 'title: How much?\n',
    'projects/garden/schedules/weekly/retired/light--hours.yml': 'title: How long?\n',
    'projects/garden/schedules/weekly/README.md': 'no Question',
    'projects/garden/schedules/monthly/Any name.yml': 'title: Any?\n',
    'projects/repo/TODO.yml': 'items: []\n',
    'projects/a-file': '',
    'outside.yml': 'topic: ../../../outside\ntitle: Outside\n',
    'projects/.git/HEAD': '',
  })
  const works = [
    work('garden', 'reports/garden/water--how-much.yml/0a', '2026-03-01'),
    work('garden', 'reports/garden/water--how-much.yml/0b', '2026-03-04'),
    work('garden', 'reports/garden/water--how-much.yml/0c', '2026-03-03'),
    work('garden', 'schedule/monthly/1', '2026-04-01', { workflow: 'brainstorm' }),
    // A client chooses its key, so the topic in it can be a path, which is not followed.
    work('garden', 'reports/garden/../../../outside--q/1', '2026-02-01'),
    // None of these counts: one failed, one runs, one is a replay, one is of another Workflow, one has no topic and one is of a Project that is gone.
    work('garden', 'schedule/weekly/1', '2026-05-01', { status: 'failed' }),
    work('garden', 'schedule/monthly/2'),
    work('garden', 'schedule/again/1', '2026-05-01', { replay: 'x' }),
    work('garden', 'schedule/other/1', '2026-05-01', { workflow: 'investigate' }),
    work('garden', 'by-hand/1', '2026-05-01'),
    work('gone', 'schedule/old/1', '2026-05-01'),
  ]
  const before = tree(home)
  const answer = await list(home, { projects: workspaces('repo', 'My App'), works })
  assert.deepEqual(answer, {
    projects: [
      { name: 'My App', workspace: true, topics: { items: [], omitted: 0 } },
      {
        name: 'garden',
        description: 'Plants, by [email]',
        workspace: false,
        topics: {
          items: [
            { topic: 'monthly', report: 'no', results: 1, last: '2026-04-01' },
            { topic: 'water', title: 'Watering, [email]', report: 'yes', results: 3, last: '2026-03-04' },
            { topic: '../../../outside', report: 'no', results: 1, last: '2026-02-01' },
            { topic: 'light', report: 'no', results: 0 },
            { topic: 'soil', title: 'Soil', report: 'no', results: 0 },
            { topic: 'weekly', report: 'no', results: 0 },
          ],
          omitted: 0,
        },
      },
      { name: 'repo', workspace: true, topics: { items: [], omitted: 0 } },
    ],
  })
  assert.doesNotMatch(JSON.stringify(answer), /secret-place|system-projects-|@example/)
  assert.deepEqual(tree(home), before, 'a read writes nothing')
  assert.deepEqual(await list(homeOf(t)), { projects: [] }, 'a home without notes')
})

test('what project.list cannot read or parse is said to be not known, beside all it can, without a word of the file; a file of any size or depth does not hold the Host', async (t) => {
  const secret = 'secret-word'
  const home = homeOf(t, {
    'projects/garden/project.yml': `description: [${secret}\n`,
    'projects/garden/learning/good.yml': 'topic: good\ntitle: Good\n',
    'projects/garden/learning/broken.yml': `topic: broken\ntitle: "${secret}\n`,
    'projects/garden/learning/list.yml': `- ${secret}\n`,
    'projects/garden/learning/other.yml': `topic: ${secret}\ntitle: T\n`,
    'projects/garden/learning/untitled.yml': `topic: untitled\n${report}`,
    'projects/garden/learning/part.yml': 'topic: part\ntitle: Part\nwork: w-0123456789abcdef\n',
    'projects/garden/learning/closed.yml': 'topic: closed\ntitle: T\n',
    'projects/garden/learning/large.yml': `topic: large\ntitle: ${'x'.repeat(100_000)}\n`,
    'projects/garden/learning/deep.yml': '['.repeat(30_000),
    'projects/garden/learning/keys.yml': `k1: 1\n${Array.from({ length: 3_000 }, (_, n) => `k${n}: 1\n`).join('')}`,
    'projects/garden/learning/spaces.yml': `topic: spaces\ntitle: "x${' '.repeat(30_000)}y"\n`,
    'projects/shut/learning/water.yml': 'topic: water\ntitle: Water\n',
    'projects/untold/project.yml': 'about: nothing\n',
    'projects/old notes/TODO.yml': 'items: []\n',
    'outside/learning/x.yml': `topic: x\ntitle: ${secret}\n`,
  })
  const garden = join(home, 'projects', 'garden')
  writeFileSync(join(garden, 'learning', 'latin.yml'), Buffer.from('topic: latin\ntitle: Vi\xeat\n', 'latin1'))
  chmodSync(join(garden, 'learning', 'closed.yml'), 0)
  symlinkSync(join(home, 'outside', 'learning', 'x.yml'), join(garden, 'learning', 'link.yml'))
  assert.equal(spawnSync('mkfifo', [join(garden, 'learning', 'pipe.yml')]).status, 0)
  mkdirSync(join(garden, 'schedules'))
  symlinkSync(join(home, 'nowhere'), join(garden, 'schedules', 'lost'))
  symlinkSync(join(home, 'outside'), join(home, 'projects', 'linked'))
  mkdirSync(join(home, 'projects', 'half'))
  symlinkSync(join(home, 'outside', 'learning'), join(home, 'projects', 'half', 'learning'))
  chmodSync(join(home, 'projects', 'shut', 'learning'), 0)

  let longest = 0
  let last = performance.now()
  const beat = setInterval(() => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
  }, 5)
  const answer = await list(home).finally(() => chmodSync(join(home, 'projects', 'shut', 'learning'), 0o700))
  clearInterval(beat)
  longest = Math.max(longest, performance.now() - last)
  t.diagnostic(`held for at most ${Math.round(longest)} ms`)
  assert.ok(longest < 2_000, `the Host was held for ${Math.round(longest)} ms`)

  assert.deepEqual(
    answer.projects.map(({ name }) => name),
    ['garden', 'half', 'linked', 'shut', 'untold'],
  )
  assert.match(answer.unknown!, /^1 directory .* no Project/)
  const [first, half, linked, shut, untold] = answer.projects
  assert.equal(first!.description, undefined)
  assert.match(first!.unknown!, /project\.yml is not YAML.*schedules\/lost could not be read \(ENOENT\)/)
  assert.match(half!.unknown!, /learning is a link/)
  assert.match(linked!.unknown!, /is a link/)
  assert.match(shut!.unknown!, /learning could not be read \(EACCES\)/)
  assert.match(untold!.unknown!, /project\.yml has no description/)
  for (const { topics } of [half!, linked!, shut!]) assert.deepEqual(topics.items, [])
  const topics = Object.fromEntries(first!.topics.items.map(({ topic, ...rest }) => [topic, rest]))
  const known = (name: string) => [topics[name]?.title, topics[name]?.report, topics[name]?.unknown]
  assert.deepEqual(known('good'), ['Good', 'no', undefined])
  assert.deepEqual(known('part'), ['Part', 'unknown', 'its report is not whole'])
  assert.deepEqual(known('untitled'), [undefined, 'yes', 'title is no text'])
  assert.deepEqual(known('spaces'), ['x y', 'no', undefined])
  const wrong = {
    broken: /not YAML/,
    list: /not a YAML map/,
    other: /not the name of the file/,
    closed: /could not be read \(EACCES\)/,
    latin: /not UTF-8/,
    large: /over 32 KiB/,
    deep: /not YAML/,
    keys: /not the name of the file/,
    link: /is a link/,
    pipe: /not a file/,
  }
  for (const [name, why] of Object.entries(wrong)) {
    assert.deepEqual(known(name).slice(0, 2), [undefined, 'unknown'], name)
    assert.match(topics[name]!.unknown!, why, name)
  }
  assert.equal(first!.topics.items.length, 4 + Object.keys(wrong).length)
  assert.doesNotMatch(JSON.stringify(answer), new RegExp(`${secret}|system-projects-`))

  const other = homeOf(t, { 'outside/garden/project.yml': 'description: D\n' })
  symlinkSync(join(other, 'outside'), join(other, 'projects'))
  const none = await list(other, { projects: workspaces('repo') })
  assert.deepEqual(
    none.projects.map(({ name }) => name),
    ['repo'],
  )
  assert.match(none.unknown!, /projects .* link/)
})

test('project.list gives a bounded page and says what it left out: every Project once over the pages, 20 topics of each and up to 200 of one that is named', async (t) => {
  const home = homeOf(t)
  const names = Array.from({ length: 45 }, (_, n) => `p-${String(n).padStart(2, '0')}`)
  for (const name of names) mkdirSync(join(home, 'projects', name), { recursive: true })
  const works = Array.from({ length: 230 }, (_, n) => work('p-00', `schedule/t-${n}/1`, n === 229 ? '2026-06-02' : '2026-06-01'))
  writeFileSync(join(home, 'projects', 'p-01', 'project.yml'), `description: ${'dài '.repeat(2_000)}\n`)
  const seen: string[] = []
  let after: string | undefined
  do {
    const page = await list(home, { works }, after === undefined ? {} : { after })
    assert.ok(page.projects.length <= 20)
    seen.push(...page.projects.map(({ name }) => name))
    after = page.next
  } while (after !== undefined)
  assert.deepEqual(seen, names)
  const page = await list(home, { works }, { limit: 2 })
  assert.deepEqual([page.projects.length, page.next], [2, 'p-01'])
  const [most, long] = page.projects
  assert.deepEqual([most!.topics.items.length, most!.topics.omitted, most!.topics.items[0]!.topic], [20, 210, 't-229'])
  assert.ok(Buffer.byteLength(long!.description!) <= 1500)
  const one = await list(home, { works }, { project: 'p-00' })
  assert.deepEqual([one.projects.length, one.projects[0]!.topics.items.length, one.projects[0]!.topics.omitted, one.next], [1, 200, 30, undefined])
  // The socket carries at most 1 MiB in one answer, so a page of many long texts ends early and the next goes on.
  const wide = homeOf(t)
  for (const name of names) {
    mkdirSync(join(wide, 'projects', name, 'learning'), { recursive: true })
    for (let n = 0; n < 20; n++) writeFileSync(join(wide, 'projects', name, 'learning', `t-${n}.yml`), `topic: t-${n}\ntitle: '${'"'.repeat(900)}'\n`)
  }
  const parts: string[] = []
  for (let from: string | undefined = ''; from !== undefined; ) {
    const page: Awaited<ReturnType<typeof list>> = await list(wide, {}, { limit: 100, ...(from === '' ? {} : { after: from }) })
    assert.ok(Buffer.byteLength(JSON.stringify(page)) < 700_000)
    parts.push(...page.projects.map(({ name }) => name))
    from = page.next
  }
  assert.deepEqual(parts, names)
  await assert.rejects(list(home, {}, { project: 'none' }), refusal('not_found', /no Project none; .*p-00, .* and 25 more/))
})

test('project.add makes a Project that project.list and todo.add know at once, and refuses one that is there in any form or letter case, changing nothing', async (t) => {
  const home = homeOf(t)
  assert.deepEqual(project(home, 'garden', ' Plants: "all" # of ann@example.com '), { project: 'garden', description: 'Plants: "all" # of [email]' })
  assert.equal(readFileSync(join(home, 'projects', 'garden', 'TODO.yml'), 'utf8'), 'items: []\n')
  assert.match(readFileSync(join(home, 'projects', 'garden', 'project.yml'), 'utf8'), /ann@example\.com/, 'the file keeps what was given')
  assert.deepEqual((await list(home)).projects, [
    { name: 'garden', description: 'Plants: "all" # of [email]', workspace: false, topics: { items: [], omitted: 0 } },
  ])
  addItem(home, operations['todo.add'].params.parse({ project: 'garden', id: 'one', title: 'T', when: 'now' }))
  assert.deepEqual(readdirSync(home), ['projects'], 'nothing else is left in the home')

  writeFileSync(join(home, 'projects', 'taken'), 'a file')
  mkdirSync(join(home, 'projects', 'empty'))
  symlinkSync(join(home, 'nowhere'), join(home, 'projects', 'link'))
  const before = tree(home)
  for (const [name, there] of [
    ['garden', 'garden'],
    ['GARDEN', 'garden'],
    ['taken', 'taken'],
    ['empty', 'empty'],
    ['link', 'link'],
    ['repo', 'Repo'],
  ] as const)
    assert.throws(() => project(home, name, 'Another', workspaces('Repo')), refusal('refused', new RegExp(`^project: ${there} .*already`)))
  for (const name of ['..', '.new', 'a/b', '', 'a b', 'x'.repeat(101)]) assert.throws(() => project(home, name), /project/)
  for (const description of ['', ' ', 'two\nlines', 'x'.repeat(501)]) assert.throws(() => project(home, 'new', description), /description/)
  assert.deepEqual(tree(home), before)

  const other = homeOf(t, { 'outside/kept': '' })
  symlinkSync(join(other, 'outside'), join(other, 'projects'))
  assert.throws(() => project(other, 'garden'), refusal('refused', /projects .* link/))
  assert.deepEqual(readdirSync(join(other, 'outside')), ['kept'])
})

test('topic.add writes the file that names the topic, shown at once without a report, and refuses a topic with a file, a Project that is not there and any link on the way', async (t) => {
  const home = homeOf(t, { 'projects/garden/schedules/weekly/water--how.yml': 'title: How?\n', 'outside/kept': '' })
  const learning = join(home, 'projects', 'garden', 'learning')
  // A topic that only a Question names has no file yet.
  assert.deepEqual(topic(home, 'garden', 'water', 'Water: ann@example.com # 1'), { project: 'garden', topic: 'water', title: 'Water: [email] # 1' })
  topic(home, 'garden', '123', 'null')
  assert.equal(readFileSync(join(learning, '123.yml'), 'utf8'), 'topic: "123"\ntitle: "null"\n')
  // A workspace may have no notes yet.
  topic(home, 'repo', 'speed', 'Speed', workspaces('repo'))
  assert.deepEqual(
    (await list(home, { projects: workspaces('repo') })).projects.map(({ name, topics }) => [name, topics.items]),
    [
      [
        'garden',
        [
          { topic: '123', title: 'null', report: 'no', results: 0 },
          { topic: 'water', title: 'Water: [email] # 1', report: 'no', results: 0 },
        ],
      ],
      ['repo', [{ topic: 'speed', title: 'Speed', report: 'no', results: 0 }]],
    ],
  )
  assert.deepEqual(readdirSync(learning).sort(), ['123.yml', 'water.yml'])

  writeFileSync(join(learning, 'broken.yml'), '[ kept')
  symlinkSync(join(home, 'nowhere'), join(learning, 'lost.yml'))
  symlinkSync(join(home, 'outside'), join(home, 'projects', 'linked'))
  mkdirSync(join(home, 'projects', 'half'))
  symlinkSync(join(home, 'outside'), join(home, 'projects', 'half', 'learning'))
  const before = tree(home)
  for (const slug of ['water', 'broken', 'lost'])
    assert.throws(() => topic(home, 'garden', slug), refusal('refused', new RegExp(`^topic: .*${slug}.* already`)))
  for (const name of ['linked', 'half']) assert.throws(() => topic(home, name, 'new'), refusal('refused', /^project: .* link/))
  for (const name of ['nowhere', 'Garden'])
    assert.throws(() => topic(home, name, 'new', 'T', workspaces('repo')), refusal('not_found', new RegExp(`no Project ${name}; .*garden, half, linked, repo`)))
  for (const slug of ['..', 'A', 'a/b', 'a--b', '', 'x'.repeat(101)]) assert.throws(() => topic(home, 'garden', slug), /topic/)
  for (const title of ['', 'two\nlines', 'x'.repeat(201)]) assert.throws(() => topic(home, 'garden', 'new', title), /title/)
  assert.throws(() => topic(home, '../outside', 'new'), /project/)
  assert.deepEqual(tree(home), before)

  // Another program, such as the pass that writes the reports, puts the file there during the call.
  const theirs = 'topic: race\ntitle: Theirs\n'
  const flush = fs.fsyncSync
  const during = t.mock.method(fs, 'fsyncSync', (fd: number) => {
    flush(fd)
    writeFileSync(join(learning, 'race.yml'), theirs)
  })
  syncBuiltinESMExports()
  try {
    assert.throws(() => topic(home, 'garden', 'race'), refusal('refused', /^topic: .*race.* already/))
  } finally {
    during.mock.restore()
    syncBuiltinESMExports()
  }
  assert.equal(readFileSync(join(learning, 'race.yml'), 'utf8'), theirs)
})

const STEPS = ['mkdirSync', 'openSync', 'fsyncSync', 'renameSync', 'linkSync'] as const
const WRITES = {
  project: {
    run: (home: string) => void project(home, 'garden', 'Plants'),
    code: (home: string) => `addProject(${JSON.stringify(home)}, [], { project: 'garden', description: 'Plants' })`,
    unused: 'linkSync',
  },
  topic: {
    run: (home: string) => void topic(home, 'repo', 'water', 'Water', workspaces('repo')),
    code: (home: string) => `addTopic(${JSON.stringify(home)}, [{ name: 'repo', path: '/r' }], { project: 'repo', topic: 'water', title: 'Water' })`,
    unused: 'renameSync',
  },
}
/** Whether the list has what the write makes; it is never there in part. */
async function whole(home: string, what: string): Promise<boolean> {
  const { projects, unknown } = await list(home, { projects: workspaces('repo') })
  assert.deepEqual([unknown, projects.flatMap((one) => [one.unknown, ...one.topics.items.map((topic) => topic.unknown)]).filter(Boolean)], [undefined, []])
  if (what === 'topic') return projects.find(({ name }) => name === 'repo')!.topics.items.some(({ title }) => title === 'Water')
  const garden = projects.find(({ name }) => name === 'garden')
  if (garden) assert.deepEqual([garden.description, existsSync(join(home, 'projects', 'garden', 'TODO.yml'))], ['Plants', true])
  return garden !== undefined
}

test('a write that fails, or a Host killed at any step of it, leaves no half of a Project or topic, and the same call then goes through or finds the whole', async (t) => {
  for (const [what, { run, code, unused }] of Object.entries(WRITES)) {
    for (const step of STEPS) {
      if (step === unused) continue
      const home = homeOf(t)
      const failing = t.mock.method(fs, step, () => {
        throw Object.assign(new Error('full'), { code: 'ENOSPC' })
      })
      syncBuiltinESMExports()
      try {
        assert.throws(() => run(home), refusal('refused', /could not be written \(ENOSPC\)/), `${what}: ${step}`)
      } finally {
        failing.mock.restore()
        syncBuiltinESMExports()
      }
      assert.equal(await whole(home, what), false)
      assert.ok(!tree(home).some(([path]) => path.includes('.new')), 'what was begun is taken away')
      run(home)
      assert.equal(await whole(home, what), true)
    }

    // Killed just before or just after its nth step: the files are left as they were at that moment.
    let kills = 0
    /** One call in a process of its own, killed at step `n`; false when the call has no such step. */
    const killed = async (moment: string, n: number): Promise<boolean> => {
      const home = homeOf(t)
      const script = `
        import fs from 'node:fs'
        import { syncBuiltinESMExports } from 'node:module'
        const { addProject, addTopic } = await import(${JSON.stringify(resolve(import.meta.dirname, '../src/projects.ts'))})
        let left = ${n}
        for (const step of ${JSON.stringify([...STEPS, 'writeFileSync', 'rmSync'])}) {
          const real = fs[step]
          fs[step] = (...args) => {
            const now = --left === 0
            if (now && ${moment === 'before'}) process.kill(process.pid, 'SIGKILL')
            const value = real(...args)
            if (now) process.kill(process.pid, 'SIGKILL')
            return value
          }
        }
        syncBuiltinESMExports()
        ${code(home)}`
      const ended = await new Promise<{ code: unknown; signal: unknown; stderr: string }>((done) =>
        execFile(process.execPath, ['--input-type=module', '-e', script], { timeout: 60_000 }, (error, _stdout, stderr) =>
          done({ code: error ? error.code : 0, signal: error?.signal ?? null, stderr }),
        ),
      )
      if (ended.signal === null) assert.equal(ended.code, 0, ended.stderr)
      else assert.equal(ended.signal, 'SIGKILL', ended.stderr)
      if (ended.signal === null) return false
      kills++
      if (await whole(home, what)) assert.throws(() => run(home), refusal('refused', /already/))
      else run(home)
      assert.equal(await whole(home, what), true, `${what}: ${moment} step ${n}`)
      if (what === 'project') assert.deepEqual(readdirSync(home), ['projects'], 'nothing of the first call is left')
      return true
    }
    // Four at a time, until a call has gone through all its steps.
    for (const moment of ['before', 'after'])
      for (let n = 1; (await Promise.all([n, n + 1, n + 2, n + 3].map((step) => killed(moment, step)))).every(Boolean); ) n += 4
    assert.ok(kills >= 8, `${what}: ${kills} kills`)
  }
})
