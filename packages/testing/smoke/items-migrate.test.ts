/**
 * `system items migrate` through a real Host (ADR-0033 decision 7, Item itemf-9): a STATUS.md with markers, Anchors, `new` paths and a done
 * dependency becomes `.system/items/*.yaml` that `itemSchema` and the repository check accept, and `status` lists the same Items in the same states.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { parse } from 'yaml'
import { itemSchema } from '../../work/src/item.ts'
import { checkItems } from '../../work/bin/check-items.ts'
import { systemCli } from '../support/cli.ts'
import { mergedWork } from '../support/records.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-items-migrate', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
let project = ''
const git = (...args: string[]) => gitIn(project, args)

const STATUS = `# Project

Aim: migrate

## Items

- [x] m-1 The base greeting \`src/greet.ts\`: "hello"
- [x] m-9 A done Item nobody needs \`src/greet.ts\`: "hello"
- [ ] m-2 Greet loudly: \`src/greet.ts\`: "hello" and a new \`new src/loud.ts\`, tested by \`src/loud.test.ts\`: "test('loud'" and the smoke test \`packages/testing/smoke/loud.test.ts\` (after: m-1) (intent: 0123456789ab) (workflow: develop) (branch: m/loud)
- [ ] m-3 Untested line \`src/greet.ts\`: "hello" (released: m-1)
`

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  await cli.start()
  await cli.stop()
  project = realpathSync(mkdtempSync(join(home, 'repo-')))
  git('init', '--quiet', '-b', 'dev')
  mkdirSync(join(project, 'src'), { recursive: true })
  writeFileSync(join(project, 'src', 'greet.ts'), 'hello world\n')
  writeFileSync(join(project, 'src', 'loud.test.ts'), "test('loud'\n")
  mkdirSync(join(project, 'packages', 'testing', 'smoke'), { recursive: true })
  writeFileSync(join(project, 'packages', 'testing', 'smoke', 'loud.test.ts'), '\n')
  writeFileSync(join(project, 'STATUS.md'), STATUS)
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
  const db = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  const work = mergedWork('work:m1', { item: { id: 'm-1', repository: project } })
  db.prepare('INSERT OR REPLACE INTO u_system_work_work (key, value) VALUES (?, ?)').run(work.id, JSON.stringify(work))
  db.close()
  await cli.start()
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

const states = (text: string) =>
  text
    .split('\n')
    .map((l) => /^\[.\] (\S+).*?- (done|todo|doing|blocked[^;]*)/.exec(l)?.slice(1, 3).join(' '))
    .filter(Boolean)
    .sort()

test('itemf-9: items migrate writes Item files the schema and the check accept, and status lists the same Items', () => {
  const before = cli.run(['status', '--repo', project])
  const migrated = cli.run(['items', 'migrate', '--repo', project])
  assert.equal(migrated.status, 0, migrated.stderr)
  const dir = join(project, '.system', 'items')
  assert.deepEqual(readdirSync(dir).sort(), ['m-1.yaml', 'm-2.yaml', 'm-3.yaml'], 'm-9 is done and no open Item names it')
  assert.equal(migrated.stdout.split('\n').filter((l) => l.includes('.system/items/m-2.yaml')).length, 1)
  assert.match(migrated.stdout, /^incomplete: m-3 /m)
  const m2 = itemSchema.parse(parse(readFileSync(join(dir, 'm-2.yaml'), 'utf8')))
  assert.deepEqual(m2.anchors, [
    { path: 'src/greet.ts', excerpt: 'hello' },
    { path: 'src/loud.test.ts', excerpt: "test('loud'" },
  ])
  assert.ok(m2.files.some((f) => f.path === 'src/loud.ts' && f.new === true && f.why.includes('src/loud.ts')))
  assert.ok(m2.files.every((f) => f.why !== 'named by the STATUS.md line'))
  assert.ok(m2.title.length <= 100 && !m2.title.includes('\n'))
  assert.deepEqual(m2.after, ['m-1'])
  assert.equal(m2.intent, '0123456789ab')
  assert.equal(m2.workflow, 'develop')
  assert.equal(m2.branch, 'm/loud')
  assert.equal(m2.entry, 'packages/testing/smoke/loud.test.ts')
  const m3 = itemSchema.parse(parse(readFileSync(join(dir, 'm-3.yaml'), 'utf8')))
  assert.equal(m3.entryNone, 'migrated from STATUS.md')
  assert.deepEqual(m3.released, ['m-1'])
  assert.ok(existsSync(join(project, 'STATUS.md')), 'STATUS.md is left for the caller to delete')
  // the repository check accepts the files, and status (from the committed tip) shows the same Items and states
  const checked = checkItems(project)
  assert.deepEqual(
    checked.problems.filter((p) => !p.includes('names no tests')),
    [],
  )
  assert.ok(!checked.problems.some((p) => p.includes('m-2.yaml')), 'the line that names tests is accepted')
  git('add', '.')
  git('rm', '--quiet', '-f', 'STATUS.md')
  git('commit', '--quiet', '-m', 'migrate')
  const after = cli.run(['status', '--repo', project])
  const keep = (s: string) => states(s).filter((l) => !l!.startsWith('m-9'))
  assert.deepEqual(keep(after.stdout), keep(before.stdout))
})
