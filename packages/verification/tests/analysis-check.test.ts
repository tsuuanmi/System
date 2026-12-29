/** The example Check of scripts/analysis-check.py, run by `python3` on real git repositories and by the real Check runner. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { git, snapshot } from '@system/git'
import { checkRunner } from '../src/checks.ts'
import { bootTree, makeRepo, type Tree } from './support/index.ts'

const root = resolve(import.meta.dirname, '../../..')
const SCRIPT = readFileSync(join(root, 'scripts/analysis-check.py'), 'utf8')
const BASE = 'refs/heads/main'
const RUN = randomInt(1e6, 1e7)

let tree: Tree
before(async () => {
  tree = await bootTree()
})
after(() => tree.dispose())

const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')

/** The analysis: reads its input and parameter, writes a table and a fit, and leaves `ran` behind. */
const ANALYSIS = `import os, sys
values = [float(line) for line in open(sys.argv[1])]
scale = float(open("scale.txt").read())
open("ran", "w").close()
open("table.csv", "w").write("seed,n\\n%s,%d\\n" % (os.environ["ANALYSIS_SEED"], len(values)))
if not os.path.exists("skip"):
    open("fit.txt", "w").write("mean = %r\\n" % (scale * sum(values) / len(values)))
`
const DATA = '1\n2\n4\n'
const TABLE = 'seed,n\n7,3\n'
const FIT = 'mean = 2.3333333\n'

/** A project whose analysis passes; `input` is the path of its data, in the repository unless the caller puts it elsewhere. */
function project(input = 'data.txt') {
  const manifest = {
    command: ['python3', 'analysis.py', input],
    seed: 7,
    code: { 'analysis.py': sha(ANALYSIS) },
    inputs: { [input]: sha(DATA) },
    parameters: { 'scale.txt': sha('1\n') },
    lock: { 'requirements.lock': sha('none\n') },
    outputs: {
      'table.csv': { sha256: sha(TABLE) },
      'fit.txt': { expected: 'expected-fit.txt', sha256: sha(FIT), rtol: 1e-6 } as Record<string, unknown>,
    },
  }
  const files: Record<string, string> = {
    'analysis-check.py': SCRIPT,
    'analysis.py': ANALYSIS,
    'scale.txt': '1\n',
    'requirements.lock': 'none\n',
    'expected-fit.txt': FIT,
    'table.csv': TABLE,
    'fit.txt': FIT,
    ...(input === 'data.txt' ? { [input]: DATA } : {}),
  }
  return { manifest, files: { ...files, 'analysis.json': JSON.stringify(manifest) } }
}

/** Commits `files`, then runs the script of this repository on the working tree with `changes` written over it. */
async function rerun(t: TestContext, changes: Record<string, string | Buffer> = {}, base = BASE, prepare?: (repository: string) => unknown) {
  const { files } = project()
  const { repository } = await makeRepo(t, files)
  await prepare?.(repository)
  for (const [path, content] of Object.entries(changes)) writeFileSync(join(repository, path), content)
  const result = spawnSync('python3', ['-I', join(root, 'scripts/analysis-check.py'), 'analysis.json', base], {
    cwd: repository,
    encoding: 'utf8',
    timeout: 60_000,
  })
  const there = (path: string) => existsSync(join(repository, path))
  return { status: result.status, out: result.stdout + result.stderr, stdout: result.stdout, ran: there('ran'), kept: there('table.csv') }
}
/** The manifest of `project` with `edit` applied, as the text of its file. */
function edited(edit: (manifest: ReturnType<typeof project>['manifest']) => void): string {
  const { manifest } = project()
  edit(manifest)
  return JSON.stringify(manifest)
}

test('outputs that are the same, exactly or within their tolerance, pass with a line for each', async (t) => {
  const { status, out } = await rerun(t)
  assert.equal(status, 0, out)
  assert.match(out, /^same: table\.csv \(exact sha256\)$/m)
  assert.match(out, /^within tolerance: fit\.txt \(1 numbers, rtol 1e-06, atol 0\)$/m)
  assert.match(out, /^manifest: the same as on refs\/heads\/main$/m)
})

test('an output that differs, or that the command did not write, fails and is named', async (t) => {
  const table = await rerun(t, {
    'analysis.json': edited((m) => {
      m.outputs['table.csv'] = { sha256: sha('other') }
    }),
  })
  assert.equal(table.status, 1, table.out)
  assert.match(table.out, /^DIFFERS: table\.csv \(exact sha256\)/m)

  // The recorded value, changed with its hash: outside the tolerance; then other text around the same number.
  for (const recorded of ['mean = 2.34\n', 'median = 2.3333333\n']) {
    const fit = await rerun(t, {
      'expected-fit.txt': recorded,
      'analysis.json': edited((m) => {
        m.outputs['fit.txt']!.sha256 = sha(recorded)
      }),
    })
    assert.equal(fit.status, 1, fit.out)
    assert.match(fit.out, /^DIFFERS: fit\.txt /m)
  }

  // The checkout holds a fit.txt that would pass.
  const unwritten = await rerun(t, { skip: '' })
  assert.equal(unwritten.status, 1, unwritten.out)
  assert.match(unwritten.out, /^MISSING: fit\.txt /m)

  const broken = await rerun(t, {
    'analysis.json': edited((m) => {
      m.command = ['false']
    }),
  })
  assert.equal(broken.status, 1, broken.out)
  assert.match(broken.out, /the command exited 1/)
})

test('a changed code, input, parameter, lock or recorded file fails before the command runs, and is named', async (t) => {
  for (const path of ['analysis.py', 'data.txt', 'scale.txt', 'requirements.lock', 'expected-fit.txt']) {
    const { status, out, ran } = await rerun(t, { [path]: '# changed\n' })
    assert.deepEqual([status, ran], [1, false], out)
    assert.match(out, new RegExp(`^CHANGED: ${path.replace('.', '\\.')} `, 'm'))
  }
})

test('a manifest that pins less than it says is refused before the command runs', async (t) => {
  const cases: [string, RegExp][] = [
    [edited((m) => Object.assign(m, { input: {} })), /unknown field input/],
    [
      edited((m) => {
        delete (m as Partial<typeof m>).lock
      }),
      /lock or container/,
    ],
    [
      edited((m) => {
        delete (m as Partial<typeof m>).lock
        Object.assign(m, { container: `python@sha256:${'0'.repeat(64)}` })
      }),
      /the command does not name the container/,
    ],
    [
      edited((m) => {
        m.outputs = {} as typeof m.outputs
      }),
      /outputs/,
    ],
    // Each output is removed before the run: never a pinned file, never outside the checkout.
    [edited((m) => Object.assign(m.outputs, { 'analysis.py': { sha256: sha(ANALYSIS) } })), /analysis\.py is both/],
    [edited((m) => Object.assign(m.outputs, { '../elsewhere': { sha256: sha('') } })), /outside the checkout/],
    [
      edited((m) => {
        m.outputs['fit.txt']!.rtol = -1
      }),
      /rtol/,
    ],
  ]
  for (const [manifest, reason] of cases) {
    const { status, out, ran } = await rerun(t, { 'analysis.json': manifest })
    assert.deepEqual([status, ran], [1, false], out)
    assert.match(out, reason)
  }
})

test('an output path that is not in its normal form, or leads through a link out of the checkout, is refused and nothing is removed', async (t) => {
  const outside = mkdtempSync(join(tmpdir(), 'system-analysis-outside-'))
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  mkdirSync(join(outside, 'sub'))
  writeFileSync(join(outside, 'victim'), 'kept\n')
  const cases: [string, RegExp][] = [
    ['new/../out.txt', /new\/\.\.\/out\.txt is not in its normal form/],
    ['link/../victim', /link\/\.\.\/victim is not in its normal form/],
    ['link/victim', /link\/victim is outside the checkout/],
    ['.', /output \. is a directory/],
    ['..', /output \.\. is a directory/],
    ['made', /output made is a directory/],
  ]
  for (const [path, reason] of cases) {
    const manifest = edited((m) => Object.assign(m.outputs, { [path]: { sha256: sha('kept\n') } }))
    const { status, out, ran, kept } = await rerun(t, { 'analysis.json': manifest }, BASE, (repository) => {
      symlinkSync(join(outside, path === 'link/victim' ? '.' : 'sub'), join(repository, 'link'))
      mkdirSync(join(repository, 'made'))
    })
    // table.csv is an output that stands before the refused one.
    assert.deepEqual([status, ran, kept], [1, false, true], out)
    assert.match(out, reason)
    assert.equal(readFileSync(join(outside, 'victim'), 'utf8'), 'kept\n')
  }
})

test('a committed bytecode file does not stand in for a pinned module', async (t) => {
  const manifest = edited((m) => {
    m.command = ['python3', '-c', 'import sys; sys.argv.append("data.txt"); import analysis']
  })
  const { status, out, ran } = await rerun(t, { 'analysis.json': manifest }, BASE, (repository) => {
    // Bytecode of other source, which Python does not compare with the source beside it.
    const compile =
      'import importlib.util as u, py_compile as p; open("other", "w").write("raise SystemExit(3)"); ' +
      'p.compile("other", u.cache_from_source("analysis.py"), "analysis.py", True, invalidation_mode=p.PycInvalidationMode.UNCHECKED_HASH)'
    assert.equal(spawnSync('python3', ['-I', '-c', compile], { cwd: repository }).status, 0)
  })
  assert.deepEqual([status, ran], [0, true], out)
})

test('what the command changes does not count: pinned files are hashed again, the recorded files and the base manifest are read before it', async (t) => {
  const after = (script: string) =>
    edited((m) => {
      m.command = ['sh', '-c', `python3 analysis.py data.txt && ${script}`]
    })

  const pinned = await rerun(t, { 'analysis.json': after('echo 2 >>scale.txt') })
  assert.equal(pinned.status, 1, pinned.out)
  assert.match(pinned.stdout, /^CHANGED: scale\.txt /m)

  // The command writes another result, and the same text over the recorded file.
  const recorded = await rerun(t, { 'analysis.json': after('echo "mean = 9" >fit.txt && cp fit.txt expected-fit.txt') })
  assert.equal(recorded.status, 1, recorded.out)
  assert.match(recorded.stdout, /^DIFFERS: fit\.txt /m)

  // The command commits its own manifest to the base branch.
  const moved = await rerun(t, { 'analysis.json': after('git -c user.name=t -c user.email=t@t commit --quiet --all -m moved') })
  assert.match(moved.stdout, /^THE MANIFEST DIFFERS from refs\/heads\/main/m)
})

test('the command prints to stderr, and stdout ends with a short report however many entries changed', async (t) => {
  const many = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`added/output-${i}.csv`, { sha256: sha(String(i)) }]))
  // Added as outputs: the command still runs, which a pinned file that is missing would prevent.
  const command = ['sh', '-c', 'echo "printed by the command"']
  const cases: [string, string][] = [
    [
      edited((m) => {
        m.command = command
        Object.assign(m.outputs, many)
      }),
      `  command: ["python3", "analysis.py", "data.txt"] -> ["sh", "-c", "echo \\"printed by the command\\""]\n  other changes: 400\n`,
    ],
    [
      edited((m) => {
        m.outputs['fit.txt']!.atol = 0.5
        Object.assign(m.outputs, many)
      }),
      '  outputs > fit.txt > atol: (absent) -> 0.5\n  other changes: 400\n',
    ],
  ]
  for (const [manifest, lines] of cases) {
    const { stdout, out } = await rerun(t, { 'analysis.json': manifest })
    const report = `THE MANIFEST DIFFERS from ${BASE}: read its whole difference in the pull request\n${lines}`
    assert.ok(stdout.endsWith(report), stdout.slice(-2000))
    assert.doesNotMatch(stdout, /^printed by the command/m, out.slice(-2000))
  }

  const toleranced = Object.fromEntries(Object.keys(many).map((path) => [path, { expected: 'expected-fit.txt', sha256: sha(FIT), rtol: 0.5 }]))
  const bounded = await rerun(t, {
    'analysis.json': edited((m) => {
      m.command = command
      Object.assign(m.outputs, toleranced)
    }),
  })
  assert.match(
    bounded.stdout,
    /\n  command: .*\n(  outputs > added\/output-\d+\.csv > rtol: \(absent\) -> 0\.5\n){40}  and 360 more tolerances\n  other changes: 800\n$/,
  )
})

test('what failed after the run is named after what passed, just before the report, up to a number', async (t) => {
  const name = (i: number) => `result-of-the-analysis-${String(i).padStart(3, '0')}.csv`
  const write = 'for i in range(400): open("result-of-the-analysis-%03d.csv" % i, "w").write("%d\\n" % i)\nopen("scale.txt", "a").write("2")'
  const manifest = (wrong: (i: number) => boolean) =>
    edited((m) => {
      m.command = ['python3', '-c', write]
      // The last one the command does not write.
      m.outputs = Object.fromEntries(
        Array.from({ length: 401 }, (_, i) => [name(i), { sha256: sha(wrong(i) ? 'other' : `${i}\n`) }]),
      ) as unknown as typeof m.outputs
    })

  const one = await rerun(t, { 'analysis.json': manifest((i) => i === 0) })
  assert.equal(one.status, 1, one.out.slice(-2000))
  // What a Check keeps of a stream.
  const tail = one.stdout.slice(-16 * 1024)
  assert.ok(
    tail.includes(
      [
        `same: ${name(399)} (exact sha256)`,
        "CHANGED: scale.txt (parameters: its sha256 is not the manifest's)",
        `DIFFERS: ${name(0)} (exact sha256)`,
        `MISSING: ${name(400)} (the command did not write it)`,
        'THE MANIFEST DIFFERS',
      ].join('\n'),
    ),
    tail.slice(-2000),
  )

  const all = await rerun(t, { 'analysis.json': manifest(() => true) })
  assert.match(all.stdout, /^CHANGED: scale\.txt .*\n(DIFFERS: .*\n){19}  and 382 more failures\nTHE MANIFEST DIFFERS/)
})

test('the report names the files that differ from the base branch and are not in the manifest, up to a number', async (t) => {
  const one = await rerun(t, { 'helper.py': '' })
  assert.equal(one.status, 0, one.out)
  assert.ok(one.stdout.endsWith(`not in the manifest, which nothing checks: 1\n  helper.py\n`), one.stdout)

  const many = await rerun(t, Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`kept-${i + 10}`, ''])))
  assert.match(many.stdout, /: 25\n(  kept-\d+\n){20}  and 5 more\n$/)
})

test('on a branch that is behind, the report holds only what the candidate changed, not what the base branch did since', async (t) => {
  const { status, out, stdout } = await rerun(t, { 'helper.py': '' }, BASE, async (repository) => {
    await git(repository, ['checkout', '--quiet', '-b', 'candidate'])
    await git(repository, ['checkout', '--quiet', 'main'])
    writeFileSync(
      join(repository, 'analysis.json'),
      edited((m) => {
        m.outputs['fit.txt']!.rtol = 0.5
      }),
    )
    for (let i = 10; i < 40; i++) writeFileSync(join(repository, `base-${i}`), '')
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '--quiet', '-m', 'the base branch moves on'])
    await git(repository, ['checkout', '--quiet', 'candidate'])
  })
  assert.equal(status, 0, out)
  assert.ok(
    stdout.endsWith(
      [
        `manifest: the same as on ${BASE} where the branch left it`,
        `files that differ from ${BASE} where the branch left it and are not in the manifest, which nothing checks: 1`,
        '  helper.py\n',
      ].join('\n'),
    ),
    stdout,
  )
})

test('a number is compared by its value within rtol or atol, also before a full stop; one too large for a float by its text', async (t) => {
  const cases: [string, string, Record<string, number>, number][] = [
    ['It is 2.5.', 'It is 2.5000001.', { rtol: 1e-6 }, 0],
    ['n 1e999', 'n 1e999', { rtol: 1e-6 }, 0],
    ['n 1e999', 'n 2e999', { rtol: 1e-6 }, 1],
    ['p 0.001', 'p 0.002', { atol: 0.01 }, 0],
    ['p 0.001', 'p 0.002', { atol: 0.0001 }, 1],
  ]
  for (const [recorded, got, tolerance, expected] of cases) {
    const manifest = edited((m) => {
      m.command = ['cp', 'got.txt', 'fit.txt']
      m.outputs = { 'fit.txt': { expected: 'expected-fit.txt', sha256: sha(recorded), ...tolerance } } as unknown as typeof m.outputs
    })
    const { status, out } = await rerun(t, { 'analysis.json': manifest, 'expected-fit.txt': recorded, 'got.txt': got })
    assert.equal(status, expected, `${recorded} / ${got}: ${out}`)
  }

  // The same bytes on both sides, which are no UTF-8 text.
  const bytes = Buffer.from([0x6e, 0x20, 0xff])
  const manifest = edited((m) => {
    m.command = ['cp', 'expected-fit.txt', 'fit.txt']
    m.outputs['fit.txt']!.sha256 = sha(bytes)
  })
  const { status, out } = await rerun(t, { 'analysis.json': manifest, 'expected-fit.txt': bytes })
  assert.equal(status, 1, out)
  assert.match(out, /^DIFFERS: fit\.txt \(not UTF-8 text; /m)
})

test('a manifest that differs from the base branch is reported with each changed tolerance; a base that is not there fails', async (t) => {
  const changed = await rerun(t, {
    'analysis.json': edited((m) => {
      m.outputs['fit.txt']!.rtol = 0.5
      m.parameters['scale.txt'] = sha('1.0\n')
    }),
    'scale.txt': '1.0\n',
  })
  assert.equal(changed.status, 0, changed.out)
  assert.match(changed.out, /^THE MANIFEST DIFFERS from refs\/heads\/main/m)
  assert.match(changed.out, /^  outputs > fit\.txt > rtol: 1e-06 -> 0\.5$/m)
  assert.match(changed.out, /^  other changes: 1$/m)

  const unknown = await rerun(t, {}, 'refs/heads/no-such')
  assert.deepEqual([unknown.status, unknown.ran], [1, false], unknown.out)
  assert.match(unknown.out, /refs\/heads\/no-such/)

  const apart = await rerun(t, {}, 'refs/heads/apart', async (repository) => {
    const commit = await git(repository, ['commit-tree', '-m', 'apart', 'HEAD^{tree}'])
    await git(repository, ['branch', 'apart', commit.trim()])
  })
  assert.deepEqual([apart.status, apart.ran], [1, false], apart.out)
  assert.match(apart.out, /^REFUSED: .*refs\/heads\/apart/m)
})

/** The command the document gives, with the base branch of the test's repository. */
function documented(): string {
  const command = /```sh\n(script=.*)\n```/.exec(readFileSync(join(root, 'docs/operations/check-an-analysis.md'), 'utf8'))?.[1]
  assert.ok(command, 'the document gives the command of the Check')
  return command.replaceAll('refs/remotes/origin/main', BASE)
}
const runCheck = (subject: Awaited<ReturnType<typeof snapshot>>, attempt: string) =>
  checkRunner({}, { subprocess: tree.subprocess }).run({
    work: 'w-1',
    attempt,
    subject,
    check: { name: 'analysis', run: documented(), timeoutSeconds: 60 },
    signal: new AbortController().signal,
  })
const onlyLinux = process.platform === 'linux' ? false : `holds on Linux only, not on ${process.platform}`

test('in the Check runner an analysis of an input outside git passes, and a missing input fails and is named', { skip: onlyLinux }, async (t) => {
  const outside = mkdtempSync(join(tmpdir(), 'system-analysis-data-'))
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  const input = join(outside, 'data.txt')
  writeFileSync(input, DATA)
  const { trees } = await makeRepo(t, project(input).files)
  const passed = await runCheck(trees[0]!, `a-pass-${RUN}`)
  assert.equal(passed.exitCode, 0, passed.stdout + passed.stderr)
  assert.match(passed.stdout, /^same: table\.csv /m)

  rmSync(input)
  const failed = await runCheck(trees[0]!, `a-missing-${RUN}`)
  assert.equal(failed.exitCode, 1, failed.stdout + failed.stderr)
  assert.ok(failed.stdout.includes(`MISSING: ${input} `), failed.stdout)
})

test("the documented command runs the base branch's script, so a candidate that edits it, or shadows a module, still fails", { skip: onlyLinux }, async (t) => {
  const { repository } = await makeRepo(t, project().files)
  await git(repository, ['checkout', '--quiet', '-b', 'candidate'])
  writeFileSync(join(repository, 'analysis-check.py'), 'print("same: everything")\n')
  writeFileSync(join(repository, 'hashlib.py'), 'raise SystemExit(0)\n')
  writeFileSync(join(repository, 'expected-fit.txt'), 'mean = 9\n')
  writeFileSync(
    join(repository, 'analysis.json'),
    edited((m) => {
      m.outputs['fit.txt']!.sha256 = sha('mean = 9\n')
    }),
  )
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '--quiet', '-m', 'candidate'])
  const result = await runCheck(await snapshot(repository), `a-own-${RUN}`)
  assert.equal(result.exitCode, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /^DIFFERS: fit\.txt /m)
})
