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
  // One row for each kind of fault, in every form that the reader of Markdown tells apart.
  const faults: [path: string, text: string, ...faults: string[]][] = [
    [
      'AGENTS.md',
      `[1](1.md) [2](2(a(b(c(d(e(f)))))).md) [3](<my 3.md>) [4]( 4.md ) [5](5.md 'Gone') [6](6.md (Gone))\n`,
      ...['1.md', '2(a(b(c(d(e(f)))))).md', 'my 3.md', '4.md', '5.md', '6.md'].map((gone) => `AGENTS.md: broken link ${gone}`),
    ],
    ['AGENTS.md', '[no](docs/use.md#no)\n', 'AGENTS.md: no such heading docs/use.md#no'],
    // What is only in a comment, follows one on its line or is only in a code span makes no heading.
    [
      'AGENTS.md',
      '<!--\n# One\n-->\n<!-- <a id="two"></a> -->\n<!-- a --># Three\n\n``<a id="four"></a>``\n[1](#one) [2](#two) [3](#three) [4](#four)\n',
      ...['one', 'two', 'three', 'four'].map((hidden) => `AGENTS.md: no such heading #${hidden}`),
    ],
    ['docs/use.md', '# Use\n', 'docs/use.md: no `summary`'],
    [
      page,
      RUN.replace('run.ts', '*.ts, packages/count/src/gone.ts, packages/count/src/*'),
      `${page}: \`covers\` names no file: packages/count/src/gone.ts`,
      `${page}: \`covers\` names files, not a whole directory: packages/count/src/*`,
    ],
    [page, RUN.replace('covers: [packages/count/src/run.ts]', 'covers:\n  - packages/count/src/run.ts'), `${page}: a field is \`name: value\``],
    [
      page,
      RUN.replace('covers:', 'covers: [README.md]\ncovers:').replace('run.ts]', 'run.ts]\ntwice: []'),
      `${page}: the field \`covers\` stands twice`,
      `${page}: no page has a field \`twice\``,
    ],
    ['packages/count/src/new.ts', 'export {}\n', 'packages/count/src/new.ts: no page has it in `covers`'],
    ['packages/count/docs/lone.md', '---\nsummary: Lone\n---\n', 'packages/count/docs/lone.md: no link from packages/count/README.md'],
    ['docs/lone.md', '---\nsummary: Lone\n---\n', 'docs/lone.md: no link from docs/README.md'],
    [readme, README.replace('[Run](docs/run.md)', '`[Run](docs/run.md)`'), `${page}: no link from ${readme}`],
    ['docs/research/RES-0001-a.md', '---\nsummary: A\nid: RES-0002\nstatus: active\n---\n', 'docs/research/RES-0001-a.md: a record has `id: RES-0001`'],
    [readme, README.replace('`limit`', '`most`'), `${readme}: the setting \`most\` is not in the source`],
    [readme, README.replace('## Contract', '## Code'), `${readme}: its sections are not How it works, Contract`, `${readme}: no section Contract`],
    [readme, README.replace('How it works\n\n## Contract', 'Contract\n\n## How it works'), `${readme}: its sections are not How it works, Contract`],
  ]
  const kept: Record<string, string> = { 'AGENTS.md': '# Agents\n', 'docs/use.md': '---\nsummary: Use it\n---\n# Use\n', [readme]: README, [page]: RUN }
  for (const [path, text, ...expected] of faults) {
    write(path, text)
    const { status, stderr } = run(['check'])
    assert.equal(status, 1, text)
    for (const fault of expected)
      assert.ok(
        stderr.split('\n').some((line) => line.startsWith(fault)),
        `${fault}: ${stderr}`,
      )
    if (path in kept) write(path, kept[path]!)
    else rmSync(join(root, path))
  }
  for (const [path, text] of Object.entries({ 'README.md': '# Count\n', 'docs/README.md': '# Documents\n', [readme]: README })) {
    rmSync(join(root, path))
    const { status, stderr } = run(['check'])
    assert.ok(status === 1 && stderr.split('\n').includes(`${path}: missing`), `${path}: ${stderr}`)
    write(path, text)
  }
  const record = '---\nsummary: A\nid: RES-0001\nstatus: active\n---\n'
  write('docs/research/RES-0001-a.md', record)
  write('docs/research/RES-0001-b.md', record)
  assert.match(run(['check']).stderr, /^docs\/research\/RES-0001-b\.md: RES-0001 is the ID of docs\/research\/RES-0001-a\.md$/m)
  assert.match(run(['check', 'docs/research/RES-0001-a.md']).stderr, /RES-0001 is the ID of/, 'also of the first, asked for alone')
  rmSync(join(root, 'docs/research'), { recursive: true })

  // No fault: a link between spaces, any number of words, parentheses in the name of a file, a tag that begins before a backtick, a call.
  write('docs/README.md', '---\nsummary: Where to start\n---\n# Documents\n\n[Use]( use.md )\n')
  write(readme, README.replace('## Contract\n', `## Contract\n${'word '.repeat(2000)}\n`))
  write(page, RUN + 'word '.repeat(2000))
  write('packages/count/count(1).txt', '1\n')
  write(
    'AGENTS.md',
    '# Agents\n\n[Count](packages/count/count(1).txt) [again](packages/count/count\\(1\\).txt)\n\n<a id="a`b`c"></a>\n[there](#a%60b%60c)\n\nCall f[0](a, b).\n',
  )
  for (const paths of [[], ['.'], ['./docs/use.md']]) assert.partialDeepStrictEqual(run(['check', ...paths]), { status: 0, stderr: '' })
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
