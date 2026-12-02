/** in-2: the `statusmd` check and the Item's `(intent: ...)` marker. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const tool = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'check-status.ts')
const dir = mkdtempSync(join(tmpdir(), 'check-status-'))
const sha = (hex: string) => `sha256:${hex.padEnd(64, '0')}`
const file = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p }
const run = (...args: string[]) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' })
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

  const ambiguous = run(STATUS('- [ ] a-1 One (intent: abc123def456)'), '--intents', file('amb.txt', [sha('abc123def456'), sha('abc123def456'.slice(0, 11) + '6' + 'f')].join('\n')))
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
  const repo = mkdtempSync(join(tmpdir(), 'check-status-repo-'))
  const git = (...args: string[]) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
  }
  git('init', '-q')
  mkdirSync(join(repo, 'src'), { recursive: true })
  writeFileSync(join(repo, 'src', 'app.ts'), 'export const x = 1\n')
  git('add', 'src/app.ts')
  const statusFile = join(repo, 'STATUS.md')
  writeFileSync(statusFile, [
    'Aim: other repo',
    '- [ ] other-1 Change src/app.ts; red first: fails on base',
    '- [ ] foreign-1 Change packages/work/bin/check-status.ts; red first: fails on base',
    '',
  ].join('\n'))

  const res = run(statusFile)
  assert.equal(res.status, 0, res.stderr)
  assert.doesNotMatch(res.stderr, /warning: other-1:/)
  assert.match(res.stderr, /^warning: foreign-1: /m)
})
