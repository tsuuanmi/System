/** in-2: the `statusmd` check and the Item's `(intent: ...)` marker. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { makeRepo } from '../../testing/support/repo.ts'

const tool = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'check-status.ts')
const dir = mkdtempSync(join(tmpdir(), 'check-status-'))
const sha = (hex: string) => `sha256:${hex.padEnd(64, '0')}`
const file = (name: string, text: string) => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}
// The checks run these tests with SYSTEM_CHECK_BASE set; only the anchor test below sets it on purpose.
const { SYSTEM_CHECK_BASE: _inherited, ...cleanEnv } = process.env
const run = (...args: string[]) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', env: cleanEnv })
const STATUS = (...lines: string[]) => file('STATUS.md', ['Aim: x', ...lines, ''].join('\n'))

test('statusmd: an intent prefix that is not exactly one stored intent@1 Artifact is a problem', () => {
  const stored = file('intents.txt', [sha('abc123def456'), sha('abc123def457'), sha('777777777777')].join('\n') + '\n')
  const ok = run(STATUS('- [ ] a-1 One (intent: 777777777777)'), '--intents', stored)
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /no problems/)
  assert.doesNotMatch(ok.stdout, /note:/)

  const unknown = run(STATUS('- [ ] a-1 One (intent: 000000000000)'), '--intents', stored)
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /line 2: Item a-1 names intent 000000000000, which is not a stored intent@1 Artifact/)

  const ambiguous = run(
    STATUS('- [ ] a-1 One (intent: abc123def456)'),
    '--intents',
    file('amb.txt', [sha('abc123def456'), sha('abc123def456'.slice(0, 11) + '6' + 'f')].join('\n')),
  )
  assert.equal(ambiguous.status, 1)
  assert.match(ambiguous.stderr, /intent abc123def456, which matches 2 stored Artifacts/)
})

test('statusmd: without a reachable store the intent check is skipped and says so; an Item without intent needs no store', () => {
  const skipped = run(STATUS('- [ ] a-1 One (intent: 000000000000)'))
  assert.equal(skipped.status, 0, skipped.stderr)
  assert.match(skipped.stdout, /note: 1 intent prefix not checked/)
  const plain = run(STATUS('- [ ] a-1 One', '- [ ] a-2 Two (after: a-1)'))
  assert.equal(plain.status, 0, plain.stderr)
  assert.doesNotMatch(plain.stdout, /note:/)
  const bad = run(STATUS('- [ ] a-1 One (after: a-9)'))
  assert.equal(bad.status, 1)
  const relOk = run(STATUS('- [ ] a-1 One', '- [ ] a-2 Two (released: a-1)'))
  assert.equal(relOk.status, 0, relOk.stderr)
  const relBad = run(STATUS('- [ ] a-1 One (released: a-9)'))
  assert.equal(relBad.status, 1)
  assert.match(relBad.stderr, /unknown id a-9/)
  const relCycle = run(STATUS('- [ ] a-1 One (released: a-2)', '- [ ] a-2 Two (after: a-1)'))
  assert.equal(relCycle.status, 1)
  assert.match(relCycle.stderr, /cycle: a-1 -> a-2 -> a-1/)
})

test('itemlint-1: warns on stderr for open Items missing a tracked path or red first/tests, without changing exit code', () => {
  const missingBoth = run(STATUS('- [ ] bad-1 Make things better'))
  assert.equal(missingBoth.status, 0, missingBoth.stderr)
  assert.match(missingBoth.stdout, /no problems/)
  const warnLines = missingBoth.stderr.trim().split('\n').filter(Boolean)
  assert.equal(warnLines.length, 2, missingBoth.stderr)
  assert.match(warnLines[0]!, /^warning: bad-1: /)
  assert.match(warnLines[1]!, /^warning: bad-1: /)

  const okRedFirst = run(STATUS('- [ ] ok-1 Update `packages/work/bin/check-status.ts`; red first: fixture warns'))
  assert.equal(okRedFirst.status, 0, okRedFirst.stderr)
  assert.equal(okRedFirst.stderr, '')

  const okTests = run(STATUS('- [ ] ok-2 Update .system/checks.yaml and its tests'))
  assert.equal(okTests.status, 0, okTests.stderr)
  assert.equal(okTests.stderr, '')

  const onlyPathMissing = run(STATUS('- [ ] miss-1 Fix the thing; red first: fails on base'))
  assert.equal(onlyPathMissing.status, 0, onlyPathMissing.stderr)
  assert.equal(onlyPathMissing.stderr.trim().split('\n').filter(Boolean).length, 1, onlyPathMissing.stderr)
  assert.match(onlyPathMissing.stderr, /^warning: miss-1: /)

  const onlyTestMissing = run(STATUS('- [ ] miss-2 Update packages/work/bin/check-status.ts'))
  assert.equal(onlyTestMissing.status, 0, onlyTestMissing.stderr)
  assert.equal(onlyTestMissing.stderr.trim().split('\n').filter(Boolean).length, 1, onlyTestMissing.stderr)
  assert.match(onlyTestMissing.stderr, /^warning: miss-2: /)

  const doneItem = run(STATUS('- [x] done-1 Already finished without paths or test cue'))
  assert.equal(doneItem.status, 0, doneItem.stderr)
  assert.equal(doneItem.stderr, '')
})

test('itemlint-1: uses git ls-files of the STATUS file repository when checking another repo', () => {
  const repo = makeRepo({ files: { 'src/app.ts': 'export const x = 1\n' } }).dir
  const statusFile = join(repo, 'STATUS.md')
  writeFileSync(
    statusFile,
    [
      'Aim: other repo',
      '- [ ] other-1 Change src/app.ts; red first: fails on base',
      '- [ ] foreign-1 Change packages/work/bin/check-status.ts; red first: fails on base',
      '',
    ].join('\n'),
  )

  const res = run(statusFile)
  assert.equal(res.status, 0, res.stderr)
  assert.doesNotMatch(res.stderr, /warning: other-1:/)
  assert.match(res.stderr, /^warning: foreign-1: /m)
})

// anchor-1: the Anchor rule of ADR-0029, as a function and as the `statusmd` check on a repository.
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

test('check-status: the Anchor rule applies to lines added or changed against SYSTEM_CHECK_BASE', () => {
  const repo = makeRepo({
    files: {
      'src/a.ts': 'export const a = 1\n',
      '.system/repository.yaml': 'entryTests: [tests/]\n',
      'STATUS.md': 'Aim: x\n- [ ] a-1 Old line without anchor\n',
    },
  })
  try {
    const base = repo.git('rev-parse', 'HEAD')
    const check = (status: string, env: Record<string, string> = { SYSTEM_CHECK_BASE: base }) => {
      repo.write('STATUS.md', status)
      return spawnSync(process.execPath, [tool, join(repo.dir, 'STATUS.md')], { encoding: 'utf8', env: { ...cleanEnv, ...env }, cwd: repo.dir })
    }
    const old = '- [ ] a-1 Old line without anchor'
    const unchanged = check(`Aim: x\n${old}\n`)
    assert.equal(unchanged.status, 0, unchanged.stderr)
    const added = check(`Aim: x\n${old}\n- [ ] a-2 New line without one (entry: none — x)\n`)
    assert.equal(added.status, 1)
    assert.match(added.stderr, /a-2.*no Anchor/)
    assert.doesNotMatch(added.stderr, /a-1.*Anchor/)
    const wrong = check(`Aim: x\n${old}\n- [ ] a-2 Edit \`src/a.ts\`: "const a = 2" (entry: none — x)\n`)
    assert.equal(wrong.status, 1)
    assert.match(wrong.stderr, /a-2.*`src\/a\.ts` does not hold "const a = 2"/)
    const fine = check(`Aim: x\n${old}\n- [ ] a-2 Edit \`src/a.ts\`: "const a = 1" (entry: none — x)\n`)
    assert.equal(fine.status, 0, fine.stderr)
    const unset = check(`Aim: x\n${old}\n- [ ] a-2 Nothing\n`, {})
    assert.equal(unset.status, 0, unset.stderr)
  } finally {
    repo.cleanup()
  }
})

test('anchorat-1: a line is read at the commit that wrote it, not in the tree under check', () => {
  const repo = makeRepo({
    files: { 'src/a.ts': 'export const a = 1\n', '.system/repository.yaml': 'entryTests: [tests/]\n', 'STATUS.md': 'Aim: x\n' },
  })
  try {
    const base = repo.git('rev-parse', 'HEAD')
    const line = (n: string, excerpt: string) => `- [ ] ${n} Edit \`src/a.ts\`: "${excerpt}" (entry: none — x)\n`
    repo.commit('add a-1', { 'STATUS.md': `Aim: x\n${line('a-1', 'const a = 1')}` })
    repo.commit('change the excerpt', { 'src/a.ts': 'export const a = 2\n' })
    const check = () =>
      spawnSync(process.execPath, [tool, join(repo.dir, 'STATUS.md')], { encoding: 'utf8', env: { ...cleanEnv, SYSTEM_CHECK_BASE: base }, cwd: repo.dir })
    const held = check()
    assert.equal(held.status, 0, held.stderr)
    repo.commit('add a-2', { 'STATUS.md': `Aim: x\n${line('a-1', 'const a = 1')}${line('a-2', 'const a = 9')}` })
    const never = check()
    assert.equal(never.status, 1)
    assert.match(never.stderr, /a-2.*`src\/a\.ts` does not hold "const a = 9"/)
    assert.doesNotMatch(never.stderr, /a-1: Anchor/)
    // anchorat-2: a directory (closing slash) is not a file at the writing commit: it reads as absent, it does not abort the check.
    repo.commit('add a-3', { 'STATUS.md': `Aim: x\n${line('a-1', 'const a = 1')}- [ ] a-3 Edit \`src/a.ts\`: "const a = 2" in \`src/\` (entry: none — x)\n` })
    const dir = check()
    assert.equal(dir.status, 0, dir.stderr)
  } finally {
    repo.cleanup()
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
