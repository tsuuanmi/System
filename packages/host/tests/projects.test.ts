/** What `project.list` says of a home and its Works, and what `project.add` and `topic.add` leave there, also when a write fails. */
import assert from 'node:assert/strict'
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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

test('what project.list cannot read or parse is said to be not known, beside all it can, without a word of the file', async (t) => {
  const secret = 'secret-word'
  const home = homeOf(t, {
    'projects/garden/learning/good.yml': 'topic: good\ntitle: Good\n',
    'projects/garden/learning/broken.yml': `topic: broken\ntitle: "${secret}\n`,
    'projects/garden/learning/large.yml': `topic: large\ntitle: ${'x'.repeat(100_000)}\n`,
    'outside/learning/x.yml': `topic: x\ntitle: ${secret}\n`,
  })
  symlinkSync(join(home, 'outside', 'learning', 'x.yml'), join(home, 'projects', 'garden', 'learning', 'link.yml'))
  symlinkSync(join(home, 'outside'), join(home, 'projects', 'linked'))
  const answer = await list(home)
  const [garden, linked] = answer.projects
  assert.match(linked!.unknown!, /is a link/)
  const topics = Object.fromEntries(garden!.topics.items.map(({ topic, title, unknown }) => [topic, title ?? unknown]))
  assert.equal(topics.good, 'Good')
  for (const [name, why] of Object.entries({ broken: /not YAML/, large: /over 32 KiB/, link: /is a link/ })) assert.match(topics[name]!, why)
  assert.doesNotMatch(JSON.stringify(answer), new RegExp(`${secret}|system-projects-`))

  const other = homeOf(t, { 'outside/garden/project.yml': 'description: D\n' })
  symlinkSync(join(other, 'outside'), join(other, 'projects'))
  const none = await list(other, { projects: workspaces('repo') })
  assert.deepEqual([none.projects.map(({ name }) => name), none.unknown], [['repo'], 'projects in the Host home is a link or no directory'])
})

test('project.list gives a bounded page and says what it left out: every Project once over the pages, 20 topics of each and up to 200 of one that is named', async (t) => {
  const names = Array.from({ length: 25 }, (_, n) => `p-${String(n).padStart(2, '0')}`)
  const home = homeOf(t, Object.fromEntries(names.map((name) => [`projects/${name}/TODO.yml`, 'items: []\n'])))
  const works = Array.from({ length: 230 }, (_, n) => work('p-00', `schedule/t-${n}/1`, '2026-06-01'))
  const first = await list(home, { works })
  const second = await list(home, { works }, { after: first.next })
  assert.deepEqual([first.projects.length, [...first.projects, ...second.projects].map(({ name }) => name), second.next], [20, names, undefined])
  const one = await list(home, { works }, { project: 'p-00' })
  for (const [{ topics }, shown] of [
    [first.projects[0]!, 20],
    [one.projects[0]!, 200],
  ] as const)
    assert.deepEqual([topics.items.length, topics.omitted], [shown, 230 - shown])
  await assert.rejects(list(home, {}, { project: 'none' }), refusal('not_found', /no Project none; .*p-00, .* and 5 more/))

  // The socket carries at most 1 MiB in one answer, so a page of many long texts ends early and the next goes on.
  const title = `title: '${'"'.repeat(900)}'\n`
  const files = names.flatMap((name) => Array.from({ length: 20 }, (_, n) => [`projects/${name}/learning/t-${n}.yml`, `topic: t-${n}\n${title}`]))
  const wide = homeOf(t, Object.fromEntries(files))
  const early = await list(wide, {}, { limit: 100 })
  assert.ok(Buffer.byteLength(JSON.stringify(early)) < 700_000 && early.next === early.projects.at(-1)!.name)
  const rest = await list(wide, {}, { limit: 100, after: early.next })
  assert.deepEqual(
    [...early.projects, ...rest.projects].map(({ name }) => name),
    names,
  )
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

test('a write that fails leaves no half of a Project or topic, and the same call then goes through', async (t) => {
  for (const [step, write] of [
    ['renameSync', (home: string) => project(home, 'garden', 'Plants')],
    ['linkSync', (home: string) => topic(home, 'repo', 'water', 'Water', workspaces('repo'))],
  ] as const) {
    const home = homeOf(t)
    const failing = t.mock.method(fs, step, () => {
      throw Object.assign(new Error('full'), { code: 'ENOSPC' })
    })
    syncBuiltinESMExports()
    try {
      assert.throws(() => write(home), refusal('refused', /could not be written \(ENOSPC\)/), step)
    } finally {
      failing.mock.restore()
      syncBuiltinESMExports()
    }
    assert.deepEqual(
      (await list(home)).projects.flatMap(({ topics }) => topics.items),
      [],
    )
    assert.ok(!tree(home).some(([path]) => /\.new|garden/.test(path)), 'what was begun is taken away')
    write(home)
  }
})
