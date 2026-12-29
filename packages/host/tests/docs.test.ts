/** The documentation check, `scripts/docs.py`, on a small repository of its own: some of what it refuses, with which exit status. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'

const script = resolve(import.meta.dirname, '..', '..', '..', 'scripts', 'docs.py')

/** A repository on which every command of the script succeeds, with a copy of the script, which checks the tree it is in. */
function site(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'system-docs-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  write('scripts/docs.py', readFileSync(script, 'utf8'))
  write('README.md', '# Site\n')
  write('AGENTS.md', '# Agents\n')
  write('src/README.md', '# Source\n')
  write('src/a.ts', 'export {}\n')
  write(
    'docs/README.md',
    '# Documents\n\n[Governance](governance/README.md) [Profile](governance/documentation.md) [Guide](guide/README.md) [Decisions](decisions/README.md)\n',
  )
  write('docs/governance/README.md', '# Governance\n')
  write(
    'docs/governance/documentation.md',
    '---\nlevel: 1\nareas: [decisions=decision, guide=guide, governance=governance]\nid-prefixes: [decision=ADR]\nsource-roots: [src]\nforbidden-names: [misc]\nledger: governance/retired.md\nrelated: [guide/use]\n---\n# Profile\n\n[Retired](retired.md)\n',
  )
  write('docs/governance/retired.md', '# Retired\n\n| id | was |\n| --- | --- |\n| ADR-0009 | gone |\n')
  write('docs/guide/README.md', '# Guide\n\n[Use](use.md)\n')
  write('docs/guide/use.md', '---\ncovers: [src/a.ts]\n---\n# Use\n')
  write('docs/decisions/README.md', '# Decisions\n\n<!-- docs:begin index:decision -->\n<!-- docs:end index:decision -->\n')
  const git = (...args: string[]) =>
    void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgSign=false', ...args], { cwd: root, timeout: 120_000 })
  git('init', '--quiet')
  git('add', '.')
  git('commit', '--quiet', '-m', 'site')
  const run = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync('python3', [join(root, 'scripts', 'docs.py'), ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
      env: { ...process.env, PR_BODY: '' },
    })
    return { status, stdout, stderr }
  }
  return { root, write, run }
}

test('`check` succeeds on a sound tree, and on a faulty one fails naming, for one condition of each of its rule IDs, the rule and the path', {
  timeout: 300_000,
}, (t) => {
  const { write, run } = site(t)
  const sound = run('check')
  assert.equal(sound.status, 0, sound.stderr)

  write('README.md', '# Site\n\n[gone](gone.md)\n')
  write('src/inner/b.ts', 'export {}\n')
  write('docs/guide/deep/note.md', '# Note\n')
  write('docs/guide/misc.md', '---\nrelated: [guide/use]\n---\n# Misc\n\n[[nothing]]\n')
  write('docs/guide/lone.md', '---\ncolour: red\nstatus: finished\nimplements: [nothing]\n---\n# Lone\n')
  write('docs/guide/bare.md', '# Bare\n')
  write('docs/decisions/ADR-0009-back.md', '---\nid: ADR-0001\nstatus: accepted\nrelated: [guide/use]\n---\n# Back\n')
  write('docs/decisions/ADR-0001-again.md', '---\nid: ADR-0009\nstatus: accepted\nrelated: [guide/use]\n---\n# Again\n')
  write('docs/src/README.md', '# Mirror\n')

  const faulty = run('check')
  assert.equal(faulty.status, 1, faulty.stderr)
  for (const fault of [
    'DOC-LNK-001 README.md: broken link gone.md',
    'DOC-LNK-002 docs/guide/misc.md: unresolved [[nothing]]',
    'DOC-LNK-005 docs/guide/lone.md: unresolved implements: nothing',
    'DOC-STR-001 missing docs/guide/deep/README.md',
    'DOC-STR-002 missing src/inner/README.md',
    'DOC-STR-003 docs/src mirror is forbidden',
    'DOC-STR-004 forbidden name docs/guide/misc.md',
    'DOC-ID-001 docs/guide/lone.md: unknown field colour',
    'DOC-ID-002 docs/decisions/ADR-0009-back.md: id must prefix filename',
    'DOC-ID-003 docs/guide/lone.md: invalid guide status finished',
    'DOC-GRF-001 docs/guide/bare.md: no typed edge',
    'DOC-GRF-002 docs/guide/lone.md: unreachable',
    'DOC-RET-002 docs/governance/retired.md: ADR-0009 is also a live document',
  ])
    assert.ok(faulty.stderr.includes(fault), `${fault}\n${faulty.stderr}`)
})

test('`sync --check` fails on a stale block and leaves it, `impact` on a covering document that was not updated, and `trace` on an unknown name', {
  timeout: 300_000,
}, (t) => {
  const { root, write, run } = site(t)
  assert.deepEqual([run('sync', '--check').status, run('impact', 'HEAD').status, run('trace', 'guide/use').status], [0, 0, 0])

  write('docs/decisions/ADR-0001-first.md', '---\nid: ADR-0001\nstatus: accepted\n---\n# First\n')
  const index = () => readFileSync(join(root, 'docs/decisions/README.md'), 'utf8')
  const before = index()
  const stale = run('sync', '--check')
  assert.deepEqual([stale.status, stale.stdout], [1, 'Stale generated blocks: docs/decisions/README.md\n'], stale.stderr)
  assert.equal(index(), before)

  write('src/a.ts', 'export const a = 1\n')
  const missed = run('impact', 'HEAD')
  assert.equal(missed.status, 1, missed.stderr)
  assert.match(missed.stderr, /^DOC-IMP-001 docs\/guide\/use\.md: covered path changed \(src\/a\.ts\)/)

  const unknown = run('trace', 'ADR-0042')
  assert.deepEqual([unknown.status, unknown.stderr], [3, 'Unknown document or ID: ADR-0042\n'])
})
