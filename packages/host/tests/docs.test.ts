/** The documentation check, `scripts/docs.py`, on a small repository of its own: what each rule refuses, and what `impact` asks about. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'

const script = resolve(import.meta.dirname, '..', '..', '..', 'scripts', 'docs.py')

const README = `---
summary: Counts
covers: [packages/count/src/index.ts]
---
# count

## How it works

## Contract

## Find what you need

[Run](docs/run.md)

## Settings

| Field | Default |
| --- | --- |
| \`limit\` | 1 |
`
const RUN = '---\nsummary: Run it\ncovers: [packages/count/src/run.ts]\n---\n# Run\n\n## The first step\n\n[Count](../README.md#how-it-works)\n'

/** A repository on which every command of the script succeeds, with a copy of the script, which checks the tree it is in. */
function site(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'system-docs-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  write('scripts/docs.py', readFileSync(script, 'utf8'))
  write('README.md', '# Count\n')
  write('AGENTS.md', '# Agents\n\n[Step](packages/count/docs/run.md#the-first-step)\n')
  write('docs/README.md', '---\nsummary: Where to start\n---\n# Documents\n\n[Use](use.md)\n')
  write('docs/use.md', '---\nsummary: Use it\n---\n# Use\n')
  write('packages/count/README.md', README)
  write('packages/count/docs/run.md', RUN)
  write('packages/count/src/index.ts', 'export interface Config { limit: number }\n')
  write('packages/count/src/run.ts', 'export {}\n')
  write('packages/count/tests/count.test.ts', 'export {}\n')
  const git = (...args: string[]) =>
    void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgSign=false', ...args], { cwd: root, timeout: 120_000 })
  const commit = (message: string) => (git('add', '.'), git('commit', '--quiet', '--allow-empty', '-m', message))
  git('init', '--quiet')
  commit('site')
  const run = (args: string[], body = '') => {
    const { status, stdout, stderr } = spawnSync('python3', [join(root, 'scripts', 'docs.py'), ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
      env: { ...process.env, PR_BODY: body },
    })
    return { status, stdout, stderr }
  }
  return { root, write, commit, run }
}

test('`check` succeeds on a sound tree and names each fault of another', { timeout: 300_000 }, (t) => {
  const { root, write, run } = site(t)
  const sound = run(['check'])
  assert.equal(sound.status, 0, sound.stderr)

  const readme = 'packages/count/README.md'
  const page = 'packages/count/docs/run.md'
  const faults: [string, string, string, string][] = [
    ['a broken link, also outside the pages', 'AGENTS.md', '[gone](gone.md)\n', 'AGENTS.md: broken link gone.md'],
    ['a heading that is not there', 'AGENTS.md', '[no](docs/use.md#no)\n', 'AGENTS.md: no such heading docs/use.md#no'],
    ['a heading that is only in a comment', 'AGENTS.md', '<!--\n# No\n-->\n[no](#no)\n', 'AGENTS.md: no such heading #no'],
    ['an anchor that is only in a comment', 'AGENTS.md', '<!-- <a id="no"></a> -->\n[no](#no)\n', 'AGENTS.md: no such heading #no'],
    ['a heading that only the end of a comment makes', 'AGENTS.md', '<!-- a --># No\n\n[no](#no)\n', 'AGENTS.md: no such heading #no'],
    ['an anchor that is only in a code span', 'AGENTS.md', '``<a id="no"></a>``\n[no](#no)\n', 'AGENTS.md: no such heading #no'],
    ['a broken link with nested parentheses', 'AGENTS.md', '[gone](gone(a(b(c(d(e(f)))))).md)\n', 'AGENTS.md: broken link gone(a(b(c(d(e(f)))))).md'],
    ['a broken link with a space', 'AGENTS.md', '[gone](<my gone.md>)\n', 'AGENTS.md: broken link my gone.md'],
    ['a broken link between spaces', 'AGENTS.md', '[gone]( gone.md )\n', 'AGENTS.md: broken link gone.md'],
    ['a broken link with a title', 'AGENTS.md', "[gone](gone.md 'Gone')\n", 'AGENTS.md: broken link gone.md'],
    ['a broken link with a title in parentheses', 'AGENTS.md', '[gone](gone.md (Gone))\n', 'AGENTS.md: broken link gone.md'],
    ['no summary', 'docs/use.md', '# Use\n', 'docs/use.md: no `summary`'],
    ['`covers` of nothing', page, RUN.replace('run.ts', '*.ts, packages/count/src/gone.ts'), `${page}: \`covers\` names no file: packages/count/src/gone.ts`],
    ['`covers` of a whole directory', page, RUN.replace('run.ts', '*'), `${page}: \`covers\` names files, not a whole directory: packages/count/src/*`],
    [
      'a field over several lines',
      page,
      RUN.replace('covers: [packages/count/src/run.ts]', 'covers:\n  - packages/count/src/run.ts'),
      `${page}: a field is \`name: value\``,
    ],
    ['a field given twice', page, RUN.replace('covers:', 'covers: [README.md]\ncovers:'), `${page}: the field \`covers\` stands twice`],
    [
      'a field given twice beside one named `twice`',
      page,
      RUN.replace('covers:', 'covers: [README.md]\ncovers:').replace('run.ts]', 'run.ts]\ntwice: []'),
      `${page}: the field \`covers\` stands twice`,
    ],
    ['a field that no page has', 'docs/use.md', '---\nsummary: Use it\nrelated: [a.ts]\n---\n# Use\n', 'docs/use.md: no page has a field `related`'],
    ['a source file of no page', 'packages/count/src/new.ts', 'export {}\n', 'packages/count/src/new.ts: no page has it in `covers`'],
    [
      'a page without a link from its README',
      'packages/count/docs/lone.md',
      '---\nsummary: Lone\n---\n',
      'packages/count/docs/lone.md: no link from packages/count/README.md',
    ],
    ['a page without a link in `docs`', 'docs/lone.md', '---\nsummary: Lone\n---\n', 'docs/lone.md: no link from docs/README.md'],
    ['a link that is only in a code span', readme, README.replace('[Run](docs/run.md)', '`[Run](docs/run.md)`'), `${page}: no link from ${readme}`],
    [
      'a record without its ID',
      'docs/research/RES-0001-a.md',
      '---\nsummary: A\nid: RES-0002\nstatus: active\n---\n',
      'docs/research/RES-0001-a.md: a record has `id: RES-0001`',
    ],
    ['a setting that the source has not', readme, README.replace('`limit`', '`most`'), `${readme}: the setting \`most\` is not in the source`],
    ['a section of its files', readme, README + '\n## Code\n', `${readme}: its sections are not How it works, Contract`],
    ['a section of its links', readme, README + '\n## Connected\n', `${readme}: its sections are not How it works, Contract`],
    ['sections in another order', readme, README.replace('## Contract', '## Rows'), `${readme}: its sections are not How it works, Contract`],
    ['a section that is missing', readme, README.replace('## Contract\n', ''), `${readme}: no section Contract`],
    ['a README over its length', readme, README + 'word '.repeat(700), `${readme}: 7`],
    ['a page over its length', page, RUN + 'word '.repeat(900), `${page}: 9`],
    [
      'the page of the merge over its length',
      'docs/operations/work-and-clients.md',
      `---\nsummary: Merge\n---\n${'word '.repeat(901)}`,
      'docs/operations/work-and-clients.md: 901 words, at most 900',
    ],
  ]
  const kept: Record<string, string> = { 'AGENTS.md': '# Agents\n', 'docs/use.md': '---\nsummary: Use it\n---\n# Use\n', [readme]: README, [page]: RUN }
  for (const [what, path, text, fault] of faults) {
    write(path, text)
    const { status, stderr } = run(['check'])
    assert.ok(status === 1 && stderr.split('\n').some((line) => line.startsWith(fault)), `${what}: ${stderr}`)
    if (path in kept) write(path, kept[path]!)
    else rmSync(join(root, path))
  }
  for (const [path, text] of Object.entries({ 'README.md': '# Count\n', 'docs/README.md': '# Documents\n', [readme]: README })) {
    rmSync(join(root, path))
    const { status, stderr } = run(['check'])
    assert.ok(status === 1 && stderr.split('\n').includes(`${path}: missing`), `${path}: ${stderr}`)
    write(path, text)
  }
  write('docs/README.md', '---\nsummary: Where to start\n---\n# Documents\n\n[Use]( use.md )\n')
  assert.equal(run(['check']).status, 0, 'a link between spaces leads to its page')
  const record = '---\nsummary: A\nid: RES-0001\nstatus: active\n---\n'
  write('docs/research/RES-0001-a.md', record)
  write('docs/research/RES-0001-b.md', record)
  assert.match(run(['check']).stderr, /^docs\/research\/RES-0001-b\.md: RES-0001 is the ID of docs\/research\/RES-0001-a\.md$/m)
  assert.match(run(['check', 'docs/research/RES-0001-a.md']).stderr, /RES-0001 is the ID of/, 'also of the first, asked for alone')
  rmSync(join(root, 'docs/research'), { recursive: true })
  // A record keeps its length, and a check of some paths reads only those.
  write('docs/research/README.md', `---\nsummary: Records\n---\n${'word '.repeat(2000)}`)
  assert.doesNotMatch(run(['check']).stderr, /research\/README\.md: \d+ words/)
  rmSync(join(root, 'docs/research'), { recursive: true })
  write('AGENTS.md', '# Agents\n\n[Count](packages/count/count(1).txt) [again](packages/count/count\\(1\\).txt)\n')
  write('packages/count/count(1).txt', '1\n')
  assert.equal(run(['check']).status, 0, 'a link holds the parentheses of its file')
  write('AGENTS.md', '# Agents\n\n<a id="a`b`c"></a>\n[there](#a%60b%60c)\n')
  assert.equal(run(['check']).status, 0, 'a tag that begins before a backtick is no code')
  write('AGENTS.md', '# Agents\n\nCall f[0](a, b).\n')
  assert.equal(run(['check', '.']).status, 0, 'a call is no link, and `.` is the whole tree')
  assert.equal(run(['check', './docs/use.md']).status, 0)
  assert.equal(run(['check', 'nowhere/']).status, 2)
})

test('`impact` asks for the one page that describes the change, until it changes too or a commit or the pull request says why not; `trace` names it', {
  timeout: 300_000,
}, (t) => {
  const { write, commit, run } = site(t)
  assert.deepEqual(run(['trace', 'packages/count/src/run.ts']), { status: 0, stdout: 'packages/count/docs/run.md\n', stderr: '' })
  assert.equal(run(['trace', 'gone.ts']).status, 3)
  write('docs/use.md', '---\nsummary: Use it\nrelated: ["[[docs/README]]"]\n---\n# Use\n')
  assert.equal(run(['trace', 'docs/use.md']).status, 3, 'a page is no source file')
  write('docs/use.md', '---\nsummary: Use it\n---\n# Use\n')
  assert.equal(run(['impact', 'HEAD']).status, 0)

  write('packages/count/src/run.ts', 'export const a = 1\n')
  commit('a change')
  const missed = run(['impact', 'HEAD~1'])
  assert.equal(missed.status, 1)
  assert.match(missed.stderr, /^packages\/count\/docs\/run\.md: describes packages\/count\/src\/run\.ts, which changed\.[^\n]*\n$/)
  const waiver = 'Docs-Unchanged: packages/count/docs/run.md — a private name'
  assert.equal(run(['impact', 'HEAD~1'], waiver).status, 0)
  assert.equal(run(['impact', 'HEAD~1'], waiver.replace('— ', '—\n')).status, 0, 'the Host wraps a long line')
  for (const none of ['', '\n\n- another point', '\n- another point', ' —\n- another point', ' —\nCo-Authored-By: a name', ' — <reason>']) {
    assert.equal(run(['impact', 'HEAD~1'], `Docs-Unchanged: packages/count/docs/run.md${none}`).status, 1, 'a waiver gives a reason')
  }
  assert.equal(run(['impact', 'HEAD~1'], missed.stderr).status, 1, 'the message of `impact` is no waiver')
  write('packages/count/docs/run.md', `${RUN}More.\n`)
  assert.equal(run(['impact', 'HEAD~1']).status, 0)
  write('packages/count/docs/run.md', RUN)
  commit(`why\n\n${waiver}`)
  assert.equal(run(['impact', 'HEAD~2']).status, 0)
})
