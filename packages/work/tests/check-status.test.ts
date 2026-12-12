/** The `items` check: the Anchor rule as a function, and `check-items.ts` as a command over a repository's `.system/items/`. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { makeRepo } from '../../testing/support/repo.ts'

const tool = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'check-items.ts')
// The checks run these tests with SYSTEM_CHECK_BASE set; the tests that need it set it on purpose.
const { SYSTEM_CHECK_BASE: _inherited, ...cleanEnv } = process.env

// anchor-1: the Anchor rule of ADR-0029, as a function.
import { anchorProblems, entryTestsOf, pathsOf } from '../src/anchors.ts'
import { parseRepositoryConfig } from '../src/repository.ts'

const files: Record<string, string> = { 'src/a.ts': 'export function  a() {\n  return 1\n}\n', 'docs/x.md': '# x\n', 'tests/a.test.ts': '' }
const read = (p: string) => files[p]
const problems = (title: string, entryTests: string[] = [], workflow?: string) => anchorProblems({ title, workflow }, read, entryTests)

test('anchors: each rule of ADR-0029 decision 2', () => {
  const ok = 'Change `src/a.ts`: "export function a() {" and `tests/a.test.ts`.'
  assert.deepEqual(problems(ok, ['tests/']), [])
  assert.match(problems('Change things')[0]!, /no Anchor/)
  assert.match(problems('Change `src/a.ts`: "export function b("')[0]!, /`src\/a\.ts` does not hold "export function b\("/)
  assert.match(problems('Change `src/gone.ts`: "x"')[0]!, /`src\/gone\.ts` is missing/)
  const path = problems('`src/a.ts`: "return 1" and `src/b.ts` and `docs/x.md`')
  assert.equal(path.length, 1)
  assert.match(path[0]!, /`src\/b\.ts` is missing/)
  assert.deepEqual(problems('`src/a.ts`: "return 1" and `new src/b.ts`'), [])
  assert.deepEqual(problems('`src/a.ts`: "return 1" and `task_new` and `~/.x/y/`'), [])
  const entry = problems('`src/a.ts`: "return 1"', ['tests/'])
  assert.match(entry[0]!, /names a source file but no test under tests\//)
  assert.deepEqual(problems('`src/a.ts`: "return 1"', []), [])
  assert.deepEqual(problems('`src/a.ts`: "return 1" (entry: none — a script)', ['tests/']), [])
  assert.match(problems('`src/a.ts`: "return 1" (entry: none)', ['tests/'])[0]!, /names a source file but no test/)
  assert.deepEqual(problems('`src/a.ts`: "return 1"', ['tests/'], 'plan'), [])
  assert.deepEqual(problems('`docs/x.md`: "# x"', ['tests/']), [])
})

test('anchors: entryTests read without yaml agrees with parseRepositoryConfig', () => {
  for (const text of ['entryTests: [a/, b]\n', 'integrationBranch: dev\nentryTests:\n  - a/\n  - "b/"\nremote: o\n', 'remote: o\n', '']) {
    assert.deepEqual(
      entryTestsOf(text),
      parseRepositoryConfig(text).entryTests.map((d) => (d.endsWith('/') ? d : `${d}/`)),
      text,
    )
  }
})

test('anchorfix-1: an empty excerpt, a comment after entryTests, and a backticked command are read as the rule says', () => {
  assert.match(problems('Change `src/a.ts`: ""')[0]!, /`src\/a\.ts` has an empty excerpt/)
  assert.deepEqual(entryTestsOf('entryTests: [a/, b] # the tests\n'), ['a/', 'b/'])
  assert.deepEqual(entryTestsOf('entryTests:\n  - a/ # one\n  - b/\n'), ['a/', 'b/'])
  assert.deepEqual(entryTestsOf('entryTests: &x\n'), [])
  assert.deepEqual(problems('`src/a.ts`: "return 1" and `node scripts/run.mjs src/gone.ts`'), [])
  assert.deepEqual(pathsOf('`src/a.ts`: "return 1" and `new src/b.ts` and `node x/y.ts` and `docs/x.md`'), ['src/a.ts', 'src/b.ts', 'docs/x.md'])
})

// itemf-4: the check reads `.system/items/` when it exists.
import { itemJsonSchema } from '../src/item.ts'

const itemYaml = (id: string, extra = '') =>
  [
    `id: ${id}`,
    'title: T',
    'goal: G',
    'anchors:',
    '  - path: src/a.ts',
    '    excerpt: const a = 1',
    'files:',
    '  - path: src/a.ts',
    '    why: w',
    'tests:',
    '  - path: tests/a.test.ts',
    '    name: n',
    'entryNone: a script',
    'doneWhen: []',
    extra,
  ]
    .filter(Boolean)
    .join('\n') + '\n'

test('itemf-4: a broken file, a duplicate ID, a cycle and an Anchor that does not hold each fail the check with the file named', () => {
  const repo = makeRepo({
    files: {
      'src/a.ts': 'export const a = 1\n',
      'tests/a.test.ts': '',
      '.system/item.schema.json': `${JSON.stringify(itemJsonSchema(), null, 2)}\n`,
      '.system/items/a-1.yaml': itemYaml('a-1'),
    },
  })
  try {
    const base = repo.git('rev-parse', 'HEAD')
    const check = (files: Record<string, string>, env: Record<string, string> = { SYSTEM_CHECK_BASE: base }) => {
      repo.git('rm', '-rq', '--cached', '.system/items')
      repo.git('clean', '-fdq', '.system/items')
      for (const [name, text] of Object.entries(files)) repo.write(`.system/items/${name}`, text)
      repo.git('add', '-A')
      repo.git('commit', '-qm', 'items', '--allow-empty')
      return spawnSync(process.execPath, [tool], { encoding: 'utf8', env: { ...cleanEnv, ...env }, cwd: repo.dir })
    }
    const ok = check({ 'a-1.yaml': itemYaml('a-1'), 'a-2.yaml': itemYaml('a-2', 'after: [a-1]') })
    assert.equal(ok.status, 0, ok.stderr)
    const broken = check({ 'a-1.yaml': 'id: a-1\ntitle: T\n' })
    assert.equal(broken.status, 1)
    assert.match(broken.stderr, /\.system\/items\/a-1\.yaml/)
    const name = check({ 'a-3.yaml': itemYaml('a-1') })
    assert.equal(name.status, 1)
    assert.match(name.stderr, /\.system\/items\/a-3\.yaml.*does not match id a-1/)
    const unknown = check({ 'a-1.yaml': itemYaml('a-1', 'after: [a-9]') })
    assert.equal(unknown.status, 1)
    assert.match(unknown.stderr, /\.system\/items\/a-1\.yaml.*unknown id a-9/)
    const cycle = check({ 'a-1.yaml': itemYaml('a-1', 'after: [a-2]'), 'a-2.yaml': itemYaml('a-2', 'released: [a-1]') })
    assert.equal(cycle.status, 1)
    assert.match(cycle.stderr, /cycle: a-1 -> a-2 -> a-1/)
    const noTests = check({ 'a-1.yaml': itemYaml('a-1').replace('tests:\n  - path: tests/a.test.ts\n    name: n\n', 'tests: []\n') })
    assert.equal(noTests.status, 1)
    assert.match(noTests.stderr, /\.system\/items\/a-1\.yaml.*tests/)
    const anchor = check({ 'a-1.yaml': itemYaml('a-1'), 'a-4.yaml': itemYaml('a-4').replace('const a = 1', 'const a = 9') })
    assert.equal(anchor.status, 1)
    assert.match(anchor.stderr, /\.system\/items\/a-4\.yaml.*`src\/a\.ts` does not hold "const a = 9"/)
    assert.doesNotMatch(anchor.stderr, /a-1\.yaml.*Anchor/)
    const unset = check({ 'a-1.yaml': itemYaml('a-1'), 'a-4.yaml': itemYaml('a-4').replace('const a = 1', 'const a = 9') }, {})
    assert.equal(unset.status, 0, unset.stderr)
    repo.write('.system/item.schema.json', '{}\n')
    const stale = spawnSync(process.execPath, [tool], { encoding: 'utf8', env: cleanEnv, cwd: repo.dir })
    assert.equal(stale.status, 1)
    assert.match(stale.stderr, /item\.schema\.json is out of date/)
  } finally {
    repo.cleanup()
  }
})

test('check-items executable validates YAML, refuses absent directory once, accepts .gitkeep and ignores STATUS.md', () => {
  const repo = makeRepo({ files: { 'STATUS.md': 'this is not a valid status file\n- [ ] ???\n' } })
  try {
    const run = (...args: string[]) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', env: cleanEnv, cwd: repo.dir })
    const absent = run()
    assert.equal(absent.status, 1)
    assert.equal(absent.stderr.trim().split('\n').length, 1, absent.stderr)
    assert.match(absent.stderr, /\.system\/items\//)
    assert.equal(absent.stdout, '')
    repo.commit('keep', { '.system/items/.gitkeep': '' })
    const empty = run()
    assert.equal(empty.status, 0, empty.stderr)
    assert.match(empty.stdout, /0 Items, no problems/)
    mkdirSync(join(repo.dir, '.system/items'), { recursive: true })
    writeFileSync(join(repo.dir, '.system/items/bad.yaml'), 'id: [unclosed\n')
    const bad = run()
    assert.equal(bad.status, 1)
    assert.match(bad.stderr, /\.system\/items\/bad\.yaml/)
    // An explicit root works from another directory.
    const other = mkdtempSync(join(tmpdir(), 'check-items-cwd-'))
    const explicit = spawnSync(process.execPath, [tool, repo.dir], { encoding: 'utf8', env: cleanEnv, cwd: other })
    assert.equal(explicit.status, 1)
    assert.match(explicit.stderr, /bad\.yaml/)
  } finally {
    repo.cleanup()
  }
})

test('importing check-items has no CLI side effect', () => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(tool)}); console.log('imported')`], {
    encoding: 'utf8',
    env: cleanEnv,
    cwd: tmpdir(),
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim(), 'imported')
})
