/** The tests of scripts/docs.py: impact, check (line length, typed edges) and trace, one describe each. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { git } from '../../packages/testing/support/repo.ts'

// Item dc-1: `scripts/docs.py impact <base>` (what the `docs` check runs against SYSTEM_CHECK_BASE) fails a change
// that edits a covered path without its doc (DOC-IMP-001), passes when a commit of `<base>..HEAD` carries a `Docs-Unchanged:` trailer
// for it (rel-4, ADR-0019 decision 4) or with `--waivers <file>`, and ignores a change touching no covered path.
describe('docs.py impact', () => {
  const COVERED = 'packages/bundle/cordis.patch.yml'
  const DOC = 'docs/architecture/control-plane.md'

  /** scripts/, docs/ and the covered file as a one-commit repository, then `change` (committed by default); returns the impact run. */
  function impact(
    change: (root: string) => void,
    waivers?: string,
    commit = true,
    trailer?: string,
    prBody?: string,
  ): { status: number | null; stderr: string } {
    const root = mkdtempSync(join(tmpdir(), 'docs-impact-'))
    try {
      for (const path of ['scripts', 'docs']) cpSync(path, join(root, path), { recursive: true, filter: (src) => !src.includes('__pycache__') })
      cpSync(COVERED, join(root, COVERED), { recursive: true })
      git(root, 'init', '-q')
      git(root, 'add', '-A')
      git(root, 'commit', '-qm', 'base')
      const base = git(root, 'rev-parse', 'HEAD')
      change(root)
      if (waivers !== undefined) writeFileSync(join(root, 'waivers'), waivers)
      if (commit) {
        git(root, 'add', '-A')
        git(root, 'commit', '-qm', trailer === undefined ? 'change' : `change\n\n${trailer}`)
      }
      const argv = ['scripts/docs.py', 'impact', base, ...(waivers !== undefined ? ['--waivers', 'waivers'] : [])]
      const env = prBody === undefined ? process.env : { ...process.env, PR_BODY: prBody }
      const run = spawnSync('python3', argv, { cwd: root, encoding: 'utf8', env })
      return { status: run.status, stderr: run.stderr }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  test('a covered path changed without its doc fails, naming DOC-IMP-001 and the changed path', () => {
    const run = impact((root) => appendFileSync(join(root, COVERED), '# touched\n'))
    assert.equal(run.status, 1)
    assert.match(run.stderr, new RegExp(`DOC-IMP-001 ${DOC}:.*${COVERED}`))
  })

  test('an uncommitted change to a covered path fails, naming DOC-IMP-001 and the changed path', () => {
    const run = impact((root) => appendFileSync(join(root, COVERED), '# touched\n'), undefined, false)
    assert.equal(run.status, 1)
    assert.match(run.stderr, new RegExp(`DOC-IMP-001 ${DOC}:.*${COVERED}`))
  })

  test('a staged change to a covered path fails, naming the changed path', () => {
    const added = 'packages/host-protocol/src/staged-new.ts'
    const run = impact(
      (root) => {
        mkdirSync(join(root, 'packages/host-protocol/src'), { recursive: true })
        writeFileSync(join(root, added), 'export const x = 1\n')
        git(root, 'add', added)
      },
      undefined,
      false,
    )
    assert.equal(run.status, 1)
    assert.match(run.stderr, new RegExp(`DOC-IMP-001 docs/architecture/host\\.md:.*${added}`))
  })

  test('an untracked non-ignored file matching covers fails, naming the path; gitignored files are ignored', () => {
    const untracked = 'packages/host-protocol/src/untracked.ts'
    const ignored = 'packages/host-protocol/src/ignored.log'
    const run = impact(
      (root) => {
        writeFileSync(join(root, '.gitignore'), '*.log\n')
        mkdirSync(join(root, 'packages/host-protocol/src'), { recursive: true })
        writeFileSync(join(root, untracked), 'export const y = 2\n')
        writeFileSync(join(root, ignored), 'log\n')
      },
      undefined,
      false,
    )
    assert.equal(run.status, 1)
    assert.match(run.stderr, new RegExp(`DOC-IMP-001 docs/architecture/host\\.md:.*${untracked}`))
    assert.doesNotMatch(run.stderr, new RegExp(ignored))
  })

  test('an uncommitted doc update alongside an uncommitted covered path passes', () => {
    const run = impact(
      (root) => {
        appendFileSync(join(root, COVERED), '# touched\n')
        appendFileSync(join(root, DOC), '\nUpdated.\n')
      },
      undefined,
      false,
    )
    assert.equal(run.status, 0, run.stderr)
  })

  test('committed and uncommitted changes to multiple covered paths name every changed path', () => {
    const a = 'packages/host-protocol/src/a.ts'
    const b = 'packages/host-protocol/src/b.ts'
    const run = impact(
      (root) => {
        mkdirSync(join(root, 'packages/host-protocol/src'), { recursive: true })
        writeFileSync(join(root, a), 'export const a = 1\n')
        git(root, 'add', a)
        git(root, 'commit', '-qm', 'add a')
        writeFileSync(join(root, b), 'export const b = 2\n')
      },
      undefined,
      false,
    )
    assert.equal(run.status, 1)
    assert.match(run.stderr, new RegExp(`DOC-IMP-001 docs/architecture/host\\.md:.*${a}.*${b}`))
  })

  test('a commit with the Docs-Unchanged trailer for the covered doc passes it', () => {
    const run = impact((root) => appendFileSync(join(root, COVERED), '# touched\n'), undefined, true, `Item: x\nDocs-Unchanged: ${DOC} — still true`)
    assert.equal(run.status, 0, run.stderr)
  })

  test('a trailer for another doc does not pass it', () => {
    const run = impact((root) => appendFileSync(join(root, COVERED), '# touched\n'), undefined, true, 'Docs-Unchanged: docs/other.md — x')
    assert.equal(run.status, 1)
  })

  test('the waiver line outside the trailer block (in the body) does not pass it', () => {
    const run = impact((root) => appendFileSync(join(root, COVERED), '# touched\n'), undefined, true, `Docs-Unchanged: ${DOC} — x\n\nmore text`)
    assert.equal(run.status, 1)
  })

  test('a waiver line in the waivers file passes it', () => {
    const run = impact((root) => appendFileSync(join(root, COVERED), '# touched\n'), `docs-unchanged: ${DOC} — still true\n`)
    assert.equal(run.status, 0, run.stderr)
  })

  test('a PR_BODY line in the trailer form `Docs-Unchanged: <path> — <reason>` waives the doc', () => {
    const run = impact(
      (root) => appendFileSync(join(root, COVERED), '# touched\n'),
      undefined,
      true,
      undefined,
      `Summary\n\nDocs-Unchanged: ${DOC} — still true\n`,
    )
    assert.equal(run.status, 0, run.stderr)
  })

  test('a waiver for another doc does not pass it', () => {
    const run = impact((root) => appendFileSync(join(root, COVERED), '# touched\n'), 'docs-unchanged: docs/other.md — x\n')
    assert.equal(run.status, 1)
  })

  test('changing the doc with the covered path passes', () => {
    const run = impact((root) => {
      appendFileSync(join(root, COVERED), '# touched\n')
      appendFileSync(join(root, DOC), '\nUpdated.\n')
    })
    assert.equal(run.status, 0, run.stderr)
  })

  test('a change touching no covered path is unaffected', () => {
    const run = impact((root) => writeFileSync(join(root, 'scripts/unrelated.txt'), 'x\n'), '')
    assert.equal(run.status, 0, run.stderr)
  })

  test('the docs check runs the impact check against SYSTEM_CHECK_BASE, with no waivers file (a waiver is a trailer)', () => {
    const checks = readFileSync('.system/checks.yaml', 'utf8')
    assert.match(checks, /docs\.py impact "\$SYSTEM_CHECK_BASE"/)
    assert.doesNotMatch(checks, /--waivers|docs-waivers/)
  })
})

// tr-5: `scripts/docs.py check` fails a prose line over 120 characters in a Markdown file under docs/;
// table rows, fenced code, front matter, headings and a line that is only a URL or a link are excepted.
describe('docs.py check: line length and walks', () => {
  const long = 'word '.repeat(30).trim()
  assert.ok(long.length > 120)

  /** Line numbers `long_prose_lines` reports for a document, run through the real scripts/docs.py. */
  function flagged(text: string): number[] {
    const code = [
      'import importlib.util, json, sys',
      'spec = importlib.util.spec_from_file_location("docs", "scripts/docs.py")',
      'mod = importlib.util.module_from_spec(spec); sys.modules["docs"] = mod; spec.loader.exec_module(mod)',
      'print(json.dumps(mod.long_prose_lines(sys.stdin.read())))',
    ].join('\n')
    const run = spawnSync('python3', ['-c', code], { input: text, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    return JSON.parse(run.stdout)
  }

  test('a prose line over 120 characters is flagged, one of exactly 120 is not', () => {
    assert.deepEqual(flagged(`ok\n${long}\n`), [2])
    assert.deepEqual(flagged(`${'x'.repeat(120)}\n`), [])
    assert.deepEqual(flagged(`- ${long}\n`), [1])
  })

  test('tables, fenced code, front matter, headings, URLs and links are excepted', () => {
    const url = `https://example.com/${'a'.repeat(130)}`
    const doc = [
      '---',
      `summary: ${long}`,
      '---',
      `# ${long}`,
      `| ${long} | b |`,
      '```',
      long,
      '```',
      '~~~',
      long,
      '~~~',
      url,
      `<${url}>`,
      `- [${long}](${url})`,
      `[${long}](${url})`,
      long,
    ].join('\n')
    assert.deepEqual(flagged(doc), [16])
  })

  test('the checker reports docs lines as DOC-LEN-001 and the repository has none', () => {
    const run = spawnSync('python3', ['scripts/docs.py', 'check'], { encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
  })

  test('the checker lists the repository once, not once per covers/verified-by target', () => {
    const code = [
      'import importlib.util, sys, pathlib',
      'spec = importlib.util.spec_from_file_location("docs", "scripts/docs.py")',
      'mod = importlib.util.module_from_spec(spec); sys.modules["docs"] = mod; spec.loader.exec_module(mod)',
      'walks = [0]',
      'orig = pathlib.Path.rglob',
      'def counted(self, *a, **k):',
      '    walks[0] += 1',
      '    return orig(self, *a, **k)',
      'pathlib.Path.rglob = counted',
      'sys.argv = ["docs.py", "check"]',
      'try:',
      '    mod.main()',
      'except SystemExit:',
      '    pass',
      'print(walks[0])',
    ].join('\n')
    const run = spawnSync('python3', ['-c', code], { encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    const walks = Number(run.stdout.trim().split('\n').pop())
    assert.ok(walks < 100, `${walks} directory walks`)
  })
})

// Item brief-1: `scripts/docs.py trace <source path>` lists the docs whose `covers:` includes it.
describe('docs.py trace', () => {
  test('docs.py trace of a covered source path lists its covering doc; an unknown path exits 3', () => {
    const run = spawnSync('python3', ['scripts/docs.py', 'trace', 'packages/cli/src/host-program.ts'], { encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    assert.ok(run.stdout.split('\n').includes('docs/operations/recovery.md'))
    assert.equal(spawnSync('python3', ['scripts/docs.py', 'trace', 'no/such/path.ts'], { encoding: 'utf8' }).status, 3)
  })
})

// `scripts/docs.py` promises Python 3.8+: `str.removeprefix`/`removesuffix` need 3.9, so `trace` failed there with AttributeError.
describe('docs.py on Python 3.8', () => {
  test('scripts/docs.py uses no str.removeprefix or removesuffix (Python 3.8)', () => {
    const source = readFileSync('scripts/docs.py', 'utf8')
    assert.doesNotMatch(source, /\.(removeprefix|removesuffix)\(/)
  })

  test('docs.py trace runs on python3.8 when that interpreter exists', (t) => {
    if (spawnSync('python3.8', ['--version']).status !== 0) return t.skip('python3.8 is not installed')
    const run = spawnSync('python3.8', ['scripts/docs.py', 'trace', 'docs/architecture/control-plane.md'], { encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
  })
})

// `scripts/docs.py check` fails a document under docs/ that has no typed edge (implements, decided-by, covers, verified-by,
// supersedes, evidence, related) in its front matter. README.md routers and the retired-document ledger are excepted.
describe('docs.py check: typed edges', () => {
  const skip = new Set(['node_modules', '.git', 'dist', '.building'])

  /** Files git does not ignore: build output (such as packages/runtime-web/lib) must not count as source in the copy. */
  function kept(): Set<string> | undefined {
    const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
    return listed.status === 0 ? new Set(listed.stdout.split('\n').filter(Boolean)) : undefined
  }

  function check(mutate: (root: string) => void): { status: number | null; stderr: string } {
    const root = mkdtempSync(join(tmpdir(), 'docs-edge-'))
    try {
      const files = kept()
      cpSync('.', root, {
        recursive: true,
        filter: (src) => {
          if (skip.has(src.split('/').pop() ?? '')) return false
          if (!files || src === '.') return true
          if (!statSync(src).isDirectory()) return files.has(src)
          return [...files].some((file) => file.startsWith(`${src}/`))
        },
      })
      mutate(root)
      const run = spawnSync('python3', ['scripts/docs.py', 'check'], { cwd: root, encoding: 'utf8' })
      return { status: run.status, stderr: run.stderr }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  test('the repository passes: every document has a typed edge', () => {
    assert.equal(check(() => {}).status, 0)
  })

  test('a document without a typed edge fails, naming it', () => {
    const run = check((root) => {
      writeFileSync(join(root, 'docs/architecture/orphan-edge.md'), '---\ntype: architecture\nsummary: No edge.\n---\n\n# No edge\n\nText.\n')
      const router = join(root, 'docs/architecture/README.md')
      writeFileSync(router, `${readFileSync(router, 'utf8')}\n- [orphan](orphan-edge.md)\n`)
    })
    assert.notEqual(run.status, 0)
    assert.match(run.stderr, /DOC-GRF-001 docs\/architecture\/orphan-edge\.md: no typed edge/)
  })

  test('a document with a related edge passes', () => {
    const run = check((root) => {
      writeFileSync(
        join(root, 'docs/architecture/orphan-edge.md'),
        '---\ntype: architecture\nsummary: Has an edge.\nrelated: [architecture/host]\n---\n\n# Edge\n\nText.\n',
      )
      const router = join(root, 'docs/architecture/README.md')
      writeFileSync(router, `${readFileSync(router, 'utf8')}\n- [orphan](orphan-edge.md)\n`)
    })
    assert.equal(run.status, 0, run.stderr)
  })
})
