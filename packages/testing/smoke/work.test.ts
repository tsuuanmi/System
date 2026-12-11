/**
 * M2 gate on the real profile, with the `fakes` row enabled by a profile patch:
 * a direct Task and both Workflow files run through one controller; an invalid
 * Workflow dispatches zero Workers; the pinned spec survives a file edit and a
 * killed host.
 */
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { stringify } from 'yaml'
import { repo, systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { gitIn, makeRepo } from '../support/repo.ts'
import { seedTask } from '../support/seed-task.ts'
import { mergedWork } from '../support/records.ts'

const cli = systemCli('system-work', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
const log = join(home, 'fake-calls.log')
const FAKES_ON = withFakes({
  workers: ['repo.write', 'develop.implement', 'research', 'web.search', 'tier.standard'],
  verifiers: ['code.required-checks', 'research.citation-check'],
  effects: ['git.publish'],
})

const system = (args: string[]) => cli.run(args)

/** `.system/items/<id>.yaml` anchored on the README `hello world`; `more` overrides fields. */
const itemFile = (id: string, title: string, more: Record<string, unknown> = {}): Record<string, string> => ({
  [`.system/items/${id}.yaml`]: stringify({
    id,
    title,
    goal: `Carry out ${id}`,
    anchors: [{ path: 'README.md', excerpt: 'hello world' }],
    files: [{ path: 'README.md', why: 'already there' }],
    tests: [],
    entryNone: 'smoke fixture',
    doneWhen: [{ text: 'it runs' }],
    ...more,
  }),
})
/** The Host of the home, with the fake Workers' hooks in its environment. */
const host = (env: Record<string, string> = {}) => cli.start({ env: { SYSTEM_FAKE_LOG: log, ...env } })

const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [])
const show = (workId: string) =>
  JSON.parse(system(['work', 'show', workId]).stdout) as {
    events: { type: string; stepId?: string }[]
    state: { status: string; specId: string; steps: Record<string, { attempts: string[] }> }
  }

let input = ''

before(async () => {
  assert.equal(system(['init']).status, 0)
  writeFileSync(patch, FAKES_ON)
  await host()
  const task = join(home, 'task.txt')
  writeFileSync(task, 'make the tests pass\n')
  input = system(['artifact', 'put', task, '--media-type', 'text/plain']).stdout.trim()
  assert.match(input, /^sha256:/)
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('a direct Task, Software Engineering and Research all succeed through one controller', () => {
  rmSync(log, { force: true })
  const task = system(['work', 'submit', '--capability', 'repo.write', '--input', input])
  assert.equal(task.status, 0, task.stderr)
  const se = system(['work', 'submit', '--workflow', join(repo, 'packages', 'workflows', 'develop.yaml'), '--input', input])
  assert.equal(se.status, 0, se.stderr)
  const research = system(['work', 'submit', '--workflow', join(repo, 'packages', 'workflows', 'research.yaml'), '--input', input])
  assert.equal(research.status, 0, research.stderr)
  assert.deepEqual(
    calls().map((line) => line.split(' ')[1]),
    ['task', 'implement', 'investigate'],
  )
  for (const out of [task, se, research]) {
    const workId = out.stdout.trim().split('\n')[0]!
    assert.equal(show(workId).state.status, 'succeeded')
    assert.equal(system(['work', 'replay', workId]).status, 0, 'replay of the recorded events matches the stored state')
  }
})

test('`work list --json` is one array of the same Works the text lists, with every field the help promises', () => {
  // Its own Works, so that no other test of the file decides what is listed: one without an Item, one with.
  const project = realpathSync(mkdtempSync(join(home, 'project-')))
  gitIn(project, ['init', '-q', '-b', 'dev'])
  mkdirSync(join(project, '.system', 'items'), { recursive: true })
  writeFileSync(join(project, 'README.md'), 'hello world\n')
  for (const [path, text] of Object.entries(itemFile('l-1', 'Listed'))) writeFileSync(join(project, path), text)
  gitIn(project, ['add', '.'])
  gitIn(project, ['commit', '-qm', 'status'])
  const plain = system(['work', 'submit', '--capability', 'repo.write', '--input', input])
  assert.equal(plain.status, 0, plain.stderr)
  const task = system(['task', 'new', '--text', 'do l-1', '--repo', project, '--ref', 'dev', '--item', 'l-1'])
  assert.equal(task.status, 0, task.stderr)
  const withItem = system(['work', 'submit', '--capability', 'repo.write', '--input', task.stdout.trim()])
  assert.equal(withItem.status, 0, withItem.stderr)
  const [plainId, itemId] = [plain, withItem].map((out) => out.stdout.trim().split('\n')[0]!)

  const text = system(['work', 'list']).stdout.split('\n').filter(Boolean)
  const listed = JSON.parse(system(['work', 'list', '--json']).stdout) as Record<string, unknown>[]
  assert.deepEqual(
    listed.map((w) => w.id),
    text.map((line) => line.split(/\s+/)[0]),
  )
  const by = (id: string) => listed.find((w) => w.id === id)
  for (const id of [plainId!, itemId!]) {
    const record = show(id)
    assert.equal(by(id)?.status, 'succeeded')
    assert.equal(by(id)?.specId, record.state.specId)
    assert.match(by(id)?.specId as string, /^sha256:/)
    assert.equal(by(id)?.events, record.events.length, 'events is how many events the log holds')
    assert.ok((by(id)?.events as number) > 0)
  }
  assert.equal('item' in by(plainId!)!, false, 'a Work whose Task names no Item has no item')
  assert.equal(by(itemId!)?.item, 'l-1')
  assert.ok(text.find((line) => line.startsWith(itemId!))?.endsWith('  l-1'), 'the text names the Item')
})

test('`task new --item` with no --ref starts from the remote tip; --ref HEAD starts from the checkout; so does a Task with no Item only with --ref HEAD', () => {
  // carrybase-4: the CLI and the handler leave an absent ref to newTask. The checkout is behind its remote's dev.
  const seed = makeRepo({ branch: 'dev', remote: true, files: { 'README.md': 'hello world\n', ...itemFile('c-1', 'Carried') } })
  try {
    const local = seed.clone('local')
    const other = seed.clone('other')
    other.commit('two', { 'two.txt': 'two\n' })
    other.git('push', '-q', 'origin', 'dev')
    const tip = other.git('rev-parse', 'HEAD')
    const head = local.git('rev-parse', 'HEAD')
    assert.notEqual(tip, head)
    const baseOf = (args: string[]) => {
      const made = system(['task', 'new', '--text', 'do c-1', '--repo', local.dir, ...args])
      assert.equal(made.status, 0, made.stderr)
      const shown = JSON.parse(system(['artifact', 'show', made.stderr.match(/^base (sha256:[0-9a-f]{64})$/m)![1]!]).stdout) as {
        envelope: { content: { commit: string } }
      }
      return shown.envelope.content.commit
    }
    const fromTip = baseOf(['--item', 'c-1'])
    assert.equal(fromTip, tip, 'with an Item and no --ref the base is the remote tip')
    assert.equal(baseOf(['--item', 'c-1', '--ref', 'HEAD']), head, '--ref HEAD is the checkout')
    assert.equal(baseOf([]), tip, 'a Task with no Item and no --ref starts from the remote tip')
    assert.equal(baseOf(['--ref', 'HEAD']), head, 'an explicit --ref HEAD stays the checkout')
  } finally {
    seed.cleanup()
  }
})

test('anchor-2: `task new --item` refuses a line that breaks the Anchor rule, also with --force, and stores a conforming one', () => {
  const seed = makeRepo({
    branch: 'dev',
    remote: true,
    files: {
      'README.md': 'hello world\n',
      ...itemFile('n-1', 'No anchor here', { anchors: [] }),
      ...itemFile('w-1', 'Wrong', { anchors: [{ path: 'README.md', excerpt: 'goodbye' }] }),
      ...itemFile('ok-1', 'Fine', { anchors: [{ path: 'README.md', excerpt: 'hello   world' }] }),
    },
  })
  try {
    const local = seed.clone('local')
    const none = system(['task', 'new', '--text', 'do n-1', '--repo', local.dir, '--item', 'n-1'])
    assert.notEqual(none.status, 0)
    assert.match(none.stderr, /n-1/)
    assert.match(none.stderr, /no Anchor/)
    const forced = system(['task', 'new', '--text', 'do n-1', '--repo', local.dir, '--item', 'n-1', '--force'])
    assert.notEqual(forced.status, 0, 'force does not lift the Anchor rule')
    assert.match(forced.stderr, /no Anchor/)
    const wrong = system(['task', 'new', '--text', 'do w-1', '--repo', local.dir, '--item', 'w-1'])
    assert.notEqual(wrong.status, 0)
    assert.match(wrong.stderr, /does not hold "goodbye"/)
    const fine = system(['task', 'new', '--text', 'do ok-1', '--repo', local.dir, '--item', 'ok-1'])
    assert.equal(fine.status, 0, fine.stderr)
  } finally {
    seed.cleanup()
  }
})

test('itemf-2: a repository with only .system/items/ lists its Items in status, stores a Task for a conforming file, and refuses a broken Anchor even with --force', () => {
  const itemYaml = (id: string, title: string, excerpt: string) =>
    [
      `id: ${id}`,
      `title: ${title}`,
      `goal: Do ${id}`,
      'anchors:',
      `  - path: README.md`,
      `    excerpt: ${JSON.stringify(excerpt)}`,
      'files:',
      `  - path: README.md`,
      `    why: already there`,
      'tests:',
      `  - path: tests/${id}.test.ts`,
      `    name: ${id}`,
      'entryNone: smoke test',
      'doneWhen:',
      '  - text: it passes',
      '',
    ].join('\n')
  const seed = makeRepo({
    branch: 'dev',
    remote: true,
    files: {
      'README.md': 'hello world\n',
      '.system/items/ok-1.yaml': itemYaml('ok-1', 'Fine item', 'hello   world'),
      '.system/items/w-1.yaml': itemYaml('w-1', 'Wrong anchor', 'goodbye'),
    },
  })
  try {
    const local = seed.clone('local')
    const st = system(['status', '--repo', local.dir])
    assert.equal(st.status, 0, st.stderr)
    assert.match(st.stdout, /ok-1 Fine item - todo: nobody/)
    assert.match(st.stdout, /w-1 Wrong anchor - todo: nobody/)
    const wrong = system(['task', 'new', '--text', 'do w-1', '--repo', local.dir, '--item', 'w-1'])
    assert.notEqual(wrong.status, 0)
    assert.match(wrong.stderr, /does not hold "goodbye"/)
    const forced = system(['task', 'new', '--text', 'do w-1', '--repo', local.dir, '--item', 'w-1', '--force'])
    assert.notEqual(forced.status, 0, 'force does not lift the Anchor rule')
    assert.match(forced.stderr, /does not hold "goodbye"/)
    const fine = system(['task', 'new', '--text', 'do ok-1', '--repo', local.dir, '--item', 'ok-1'])
    assert.equal(fine.status, 0, fine.stderr)
  } finally {
    seed.cleanup()
  }
})

test('anchordir-1: `task new --item` stores a line that backticks a directory, and refuses an Anchor on a directory as missing', () => {
  const seed = makeRepo({
    branch: 'dev',
    remote: true,
    files: {
      'README.md': 'hello world\n',
      'src/a.ts': 'x\n',
      ...itemFile('d-1', 'Fine', { files: [{ path: 'src/', why: 'also reads the directory' }] }),
      ...itemFile('d-2', 'Dir anchor', { anchors: [{ path: 'src/', excerpt: 'x' }] }),
    },
  })
  try {
    const local = seed.clone('local')
    const fine = system(['task', 'new', '--text', 'do d-1', '--repo', local.dir, '--item', 'd-1'])
    assert.equal(fine.status, 0, fine.stderr)
    const dir = system(['task', 'new', '--text', 'do d-2', '--repo', local.dir, '--item', 'd-2'])
    assert.notEqual(dir.status, 0)
    assert.match(dir.stderr, /missing/)
    assert.doesNotMatch(dir.stderr, /cat-file|bad file/)
  } finally {
    seed.cleanup()
  }
})

test('anchorfix-1: a refused Item with a branch leaves no branch on the remote; an empty excerpt is refused', () => {
  const seed = makeRepo({
    branch: 'dev',
    remote: true,
    files: {
      'README.md': 'hello world\n',
      ...itemFile('b-1', 'Wrong', { anchors: [{ path: 'README.md', excerpt: 'goodbye' }], branch: 'm/fix' }),
      // An excerpt of only whitespace: the schema takes it, the Anchor rule refuses it as empty.
      ...itemFile('e-1', 'Empty', { anchors: [{ path: 'README.md', excerpt: ' ' }] }),
    },
  })
  try {
    const local = seed.clone('local')
    const refused = system(['task', 'new', '--text', 'do b-1', '--repo', local.dir, '--item', 'b-1'])
    assert.notEqual(refused.status, 0)
    assert.match(refused.stderr, /does not hold "goodbye"/)
    assert.equal(local.git('ls-remote', '--heads', 'origin', 'refs/heads/m/fix'), '', 'no Batch branch on the remote')
    const empty = system(['task', 'new', '--text', 'do e-1', '--repo', local.dir, '--item', 'e-1'])
    assert.notEqual(empty.status, 0)
    assert.match(empty.stderr, /empty excerpt/)
  } finally {
    seed.cleanup()
  }
})

test('a bare Workflow name submits the bundled Workflow, as its file does', () => {
  const byName = system(['work', 'submit', '--workflow', 'research', '--input', input, '--no-run'])
  assert.equal(byName.status, 0, byName.stderr)
  const byFile = system(['work', 'submit', '--workflow', join(repo, 'packages', 'workflows', 'research.yaml'), '--input', input, '--no-run'])
  assert.equal(byFile.status, 0, byFile.stderr)
  const [a, b] = [byName, byFile].map((out) => (show(out.stdout.trim().split('\n')[0]!).events[0] as { specId?: string }).specId)
  assert.match(a ?? '', /^sha256:/)
  for (const out of [byName, byFile]) assert.equal(system(['work', 'cancel', out.stdout.trim().split('\n')[0]!]).status, 5) // a later Host would run an admitted Work
  assert.equal(a, b)
  const unknown = system(['work', 'submit', '--workflow', 'no-such-workflow', '--input', input, '--no-run'])
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /unknown workflow "no-such-workflow".*research/)
})

test('i-3: a Workflow that uses a Workflow with an accept step is admitted and its Work is accepted on the joined verify step', () => {
  const dir = mkdtempSync(join(home, 'i3-'))
  writeFileSync(
    join(dir, 'inner.yaml'),
    `schema: system.workflow/v1
id: inner
version: 1
steps:
  - id: write
    capabilities: [repo.write]
    inputs: { task: $work.input }
    outputs: [change]
  - id: check
    dependsOn: [write]
    verify: { capability: code.required-checks, subject: $steps.write.change, criteria: c }
  - id: accept
    dependsOn: [check]
    accept: { requires: [check] }
`,
  )
  const outer = join(dir, 'outer.yaml')
  writeFileSync(
    outer,
    `schema: system.workflow/v1
id: outer
version: 1
steps:
  - id: sub
    uses: inner.yaml
    inputs: { input: $work.input }
  - id: accept
    dependsOn: [sub]
    accept: { requires: [sub.check] }
`,
  )
  const ran = system(['work', 'submit', '--workflow', outer, '--input', input])
  assert.equal(ran.status, 0, ran.stderr)
  const state = show(ran.stdout.trim().split('\n')[0]!).state
  assert.equal(state.status, 'succeeded')
  assert.deepEqual(Object.keys(state.steps).sort(), ['accept', 'sub.check', 'sub.write'])
})

test('an invalid Workflow is refused before any Worker runs, and no Work is created', () => {
  rmSync(log, { force: true })
  const broken = join(home, 'broken.yaml')
  writeFileSync(
    broken,
    readFileSync(join(repo, 'packages', 'workflows', 'research.yaml'), 'utf8').replace('dependsOn: [investigate]', 'dependsOn: [citations]'),
  )
  const before = system(['work', 'list']).stdout
  const ran = system(['work', 'submit', '--workflow', broken, '--input', input])
  assert.equal(ran.status, 1)
  assert.match(ran.stderr, /invalid workflow: .*(depends on itself|cycle)/)
  assert.deepEqual(calls(), [])
  assert.equal(system(['work', 'list']).stdout, before)
})

test('the pinned spec survives a Workflow file edit and a killed host; done steps never re-run', { timeout: 300_000 }, async () => {
  rmSync(log, { force: true })
  const file = join(home, 'se.yaml')
  copyFileSync(join(repo, 'packages', 'workflows', 'develop.yaml'), file)
  copyFileSync(join(repo, 'packages', 'workflows', 'verify.yaml'), join(home, 'checks.yaml'))
  copyFileSync(join(repo, 'packages', 'workflows', 'integrate.yaml'), join(home, 'integrate.yaml'))
  await host({ SYSTEM_FAKE_CRASH_AT: 'implement' })
  const crashed = system(['work', 'submit', '--workflow', file, '--input', input])
  assert.equal(crashed.signal, null, 'the CLI survives; the Host was killed')
  assert.notEqual(crashed.status, 0)
  const workId = crashed.stdout.trim()

  // Edit the file mid-run: a capability no Worker has. Running Work must not notice.
  writeFileSync(file, readFileSync(file, 'utf8').replace('capabilities: [repo.write, develop.implement, tier.standard]', 'capabilities: [teleport]'))
  // The new Host settles the lost attempt and dispatches it again by itself (sc-8): no `work run`.
  await host()
  const resumed = system(['work', 'wait', workId])
  assert.equal(resumed.status, 0, resumed.stderr)
  const done = show(workId)
  assert.equal(done.state.specId, (done.events[0] as { specId?: string }).specId)
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(
    done.events.map((e) => e.type),
    ['admitted', 'dispatched', 'attempt-lost', 'dispatched', 'observed', 'skipped', 'dispatched', 'verified', 'effect-intended', 'effect-observed', 'terminal'],
  )
  assert.equal(done.state.steps.implement!.attempts.length, 2)
  assert.deepEqual(
    calls().map((line) => line.split(' ')[1]),
    ['implement', 'implement'],
  )

  // New admissions read the edited file and are refused for the missing capability.
  const fresh = system(['work', 'submit', '--workflow', file, '--input', input])
  assert.equal(fresh.status, 1)
  assert.match(fresh.stderr, /needs Worker capability teleport/)
})

test('with the fakes row disabled by config, admission names the missing capability', async () => {
  writeFileSync(patch, '[]\n')
  try {
    await host()
    const ran = system(['work', 'submit', '--workflow', join(repo, 'packages', 'workflows', 'research.yaml'), '--input', input])
    assert.equal(ran.status, 1)
    assert.match(ran.stderr, /needs Worker capability web.search, which no enabled Worker provides/)
    // The real `verifiers` row is on when the fakes are off, so the verifier is available.
    assert.doesNotMatch(ran.stderr, /needs verifier/)
  } finally {
    writeFileSync(patch, FAKES_ON)
    await host()
  }
})

test('a held Work exits 3 and a failed verification exits 1', async () => {
  const research = join(repo, 'packages', 'workflows', 'research.yaml')
  await host({ SYSTEM_FAKE_VERDICT: 'inconclusive' })
  assert.equal(system(['work', 'submit', '--workflow', research, '--input', input]).status, 3)
  await host({ SYSTEM_FAKE_VERDICT: 'fail' })
  assert.equal(system(['work', 'submit', '--workflow', research, '--input', input]).status, 1)
  await host()
})

test("a booted profile's state.sqlite commits durably: WAL with synchronous FULL", async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const databasePath = join(home, 'system', 'state.sqlite')
  assert.equal(existsSync(databasePath), true, 'the booted profile created state.sqlite')
  const database = new DatabaseSync(databasePath)
  try {
    assert.deepEqual({ ...database.prepare('PRAGMA journal_mode').get() }, { journal_mode: 'wal' })
    // DSH does not issue PRAGMA synchronous, so a new connection reports SQLite's compiled default.
    assert.deepEqual({ ...database.prepare('PRAGMA synchronous').get() }, { synchronous: 2 })
    const options = database
      .prepare('PRAGMA compile_options')
      .all()
      .map((row) => (row as { compile_options: string }).compile_options)
    assert.ok(options.includes('DEFAULT_WAL_SYNCHRONOUS=2'), options.join(','))
  } finally {
    database.close()
  }

  const bundleReadme = readFileSync(join(repo, 'packages', 'bundle', 'README.md'), 'utf8')
  assert.match(bundleReadme, /synchronous/)
  assert.match(bundleReadme, /FULL/)
  assert.doesNotMatch(bundleReadme, /the M2 crash\s+tests must measure/)
  assert.doesNotMatch(bundleReadme, /development install, not a release/)
})

test('a three-step Work record stays small', () => {
  const ran = system(['work', 'submit', '--workflow', join(repo, 'packages', 'workflows', 'develop.yaml'), '--input', input])
  const bytes = Buffer.byteLength(system(['work', 'show', ran.stdout.trim()]).stdout)
  assert.ok(bytes < 16 * 1024, `record is ${bytes} bytes`)
})

test('YAML-only entries refuse STATUS-only repositories and accept an empty tracked Item directory', () => {
  const STATUS_LINE = '# Project\n\nAim: x.\n\n- [ ] s-1 A line only STATUS.md has\n'
  const cases: Record<string, Record<string, string>> = {
    'STATUS-only': { 'README.md': 'hello world\n', 'STATUS.md': STATUS_LINE },
    'neither file': { 'README.md': 'hello world\n' },
  }
  for (const [name, files] of Object.entries(cases)) {
    const seed = makeRepo({ branch: 'dev', remote: true, files })
    try {
      const local = seed.clone('local')
      const status = system(['status', '--repo', local.dir])
      assert.equal(
        status.stdout.match(/no \.system\/items\/ on origin\/dev/g)?.length,
        1,
        `${name}: one directory-naming problem\n${status.stdout}${status.stderr}`,
      )
      assert.doesNotMatch(status.stdout, /s-1/, name)
      for (const extra of [[], ['--force']]) {
        const made = system(['task', 'new', '--text', 'do s-1', '--repo', local.dir, '--ref', 'dev', '--item', 's-1', ...extra])
        assert.equal(made.status, 1, `${name} ${extra}: ${made.stdout}`)
        assert.match(made.stderr, /no \.system\/items\/ on origin\/dev/)
        assert.doesNotMatch(made.stderr, /no (line|file)/)
      }
    } finally {
      seed.cleanup()
    }
  }
  // A tracked .gitkeep is a valid empty list, whatever STATUS.md says.
  const kept = makeRepo({ branch: 'dev', remote: true, files: { 'README.md': 'hello world\n', '.system/items/.gitkeep': '', 'STATUS.md': 'junk ((\n' } })
  try {
    const local = kept.clone('local')
    const status = system(['status', '--repo', local.dir])
    assert.equal(status.status, 0, status.stderr)
    assert.doesNotMatch(status.stdout, /no \.system\/items\/|STATUS/)
    const made = system(['task', 'new', '--text', 'do s-1', '--repo', local.dir, '--ref', 'dev', '--item', 's-1'])
    assert.equal(made.status, 1)
    assert.match(made.stderr, /Item s-1 has no file \.system\/items\/s-1\.yaml/)
  } finally {
    kept.cleanup()
  }
})

test('a stored STATUS-derived Task and Work replay after Host restart and work show preserves their record', async () => {
  const repoDir = makeRepo({ branch: 'dev', files: { 'README.md': 'hello world\n', 'STATUS.md': '- [ ] old-1 An old line\n' } })
  try {
    const commit = repoDir.git('rev-parse', 'HEAD')
    const tree = repoDir.git('rev-parse', 'HEAD^{tree}')
    await cli.stop()
    const stored = mergedWork('work:old1', { item: { id: 'old-1', repository: realpathSync(repoDir.dir) } })
    const oldTask = await seedTask(home, {
      repository: realpathSync(repoDir.dir),
      commit,
      tree,
      instructions: 'Carry out Item old-1 of STATUS.md: - [ ] old-1 An old line',
      item: 'old-1',
      work: stored,
    })

    await host()
    const shown = system(['work', 'show', 'work:old1'])
    assert.equal(shown.status, 0, shown.stderr)
    const first = JSON.parse(shown.stdout) as { events: { type: string; input?: string; item?: { id: string } }[]; state: { status: string; input?: string } }
    assert.equal(first.events[0]!.input, oldTask)
    assert.equal(first.events[0]!.item?.id, 'old-1')
    assert.equal(first.state.status, 'succeeded')
    // The Task is immutable and still readable; no Item file or STATUS.md on any tip is needed.
    const task = JSON.parse(system(['artifact', 'show', oldTask]).stdout) as { envelope: { content: { item: string; base: string } } }
    assert.equal(task.envelope.content.item, 'old-1')
    await cli.stop()
    await host()
    assert.equal(system(['work', 'show', 'work:old1']).stdout, shown.stdout, 'the record is the same after another restart')
  } finally {
    repoDir.cleanup()
  }
})
