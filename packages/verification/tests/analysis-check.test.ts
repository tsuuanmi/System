/** The example Check of scripts/analysis-check.py, run by `python3` on real git repositories and by the real Check runner. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { git, snapshot } from '@system/git'
import { checkRunner } from '../src/checks.ts'
import { bootTree, makeRepo, type Tree } from './support/index.ts'

const root = resolve(import.meta.dirname, '../../..')
const SCRIPT = readFileSync(join(root, 'scripts/analysis-check.py'), 'utf8')
const BASE = 'refs/heads/main'

let tree: Tree
before(async () => {
  tree = await bootTree()
})
after(() => tree.dispose())

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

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
    'analysis-check.py': SCRIPT, 'analysis.py': ANALYSIS, 'scale.txt': '1\n', 'requirements.lock': 'none\n',
    'expected-fit.txt': FIT, 'table.csv': TABLE, 'fit.txt': FIT, ...(input === 'data.txt' ? { [input]: DATA } : {}),
  }
  return { manifest, files: { ...files, 'analysis.json': JSON.stringify(manifest) } }
}

/** Commits `files`, then runs the script of this repository on the working tree with `changes` written over it. */
async function rerun(t: TestContext, changes: Record<string, string> = {}, base = BASE) {
  const { files } = project()
  const { repository } = await makeRepo(t, files)
  for (const [path, content] of Object.entries(changes)) writeFileSync(join(repository, path), content)
  const result = spawnSync('python3', ['-I', join(root, 'scripts/analysis-check.py'), 'analysis.json', base], { cwd: repository, encoding: 'utf8', timeout: 60_000 })
  return { status: result.status, out: result.stdout + result.stderr, ran: existsSync(join(repository, 'ran')) }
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
  const table = await rerun(t, { 'analysis.json': edited((m) => { m.outputs['table.csv'] = { sha256: sha('other') } }) })
  assert.equal(table.status, 1, table.out)
  assert.match(table.out, /^DIFFERS: table\.csv \(exact sha256\)/m)

  // The recorded value, changed with its hash: outside the tolerance; then other text around the same number.
  for (const recorded of ['mean = 2.34\n', 'median = 2.3333333\n']) {
    const fit = await rerun(t, { 'expected-fit.txt': recorded, 'analysis.json': edited((m) => { m.outputs['fit.txt']!.sha256 = sha(recorded) }) })
    assert.equal(fit.status, 1, fit.out)
    assert.match(fit.out, /^DIFFERS: fit\.txt /m)
  }

  // The checkout holds a fit.txt that would pass.
  const unwritten = await rerun(t, { skip: '' })
  assert.equal(unwritten.status, 1, unwritten.out)
  assert.match(unwritten.out, /^MISSING: fit\.txt /m)

  const broken = await rerun(t, { 'analysis.json': edited((m) => { m.command = ['false'] }) })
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
    [edited((m) => { delete (m as Partial<typeof m>).lock }), /lock or container/],
    [edited((m) => { delete (m as Partial<typeof m>).lock; Object.assign(m, { container: `python@sha256:${'0'.repeat(64)}` }) }), /the command does not name the container/],
    [edited((m) => { m.outputs = {} as typeof m.outputs }), /outputs/],
    // Each output is removed before the run: never a pinned file, never outside the checkout.
    [edited((m) => Object.assign(m.outputs, { 'analysis.py': { sha256: sha(ANALYSIS) } })), /analysis\.py is both/],
    [edited((m) => Object.assign(m.outputs, { '../elsewhere': { sha256: sha('') } })), /outside the checkout/],
    [edited((m) => { m.outputs['fit.txt']!.rtol = -1 }), /rtol/],
  ]
  for (const [manifest, reason] of cases) {
    const { status, out, ran } = await rerun(t, { 'analysis.json': manifest })
    assert.deepEqual([status, ran], [1, false], out)
    assert.match(out, reason)
  }
})

test('a manifest that differs from the base branch is reported with each changed hash and tolerance; a base that is not there fails', async (t) => {
  const changed = await rerun(t, { 'analysis.json': edited((m) => { m.outputs['fit.txt']!.rtol = 0.5; m.parameters['scale.txt'] = sha('1.0\n') }), 'scale.txt': '1.0\n' })
  assert.equal(changed.status, 0, changed.out)
  assert.match(changed.out, /^THE MANIFEST DIFFERS from refs\/heads\/main/m)
  assert.match(changed.out, /^  outputs > fit\.txt > rtol: 1e-06 -> 0\.5$/m)
  assert.match(changed.out, new RegExp(`^  parameters > scale\\.txt: "${sha('1\n')}" -> "${sha('1.0\n')}"$`, 'm'))

  const unknown = await rerun(t, {}, 'refs/heads/no-such')
  assert.deepEqual([unknown.status, unknown.ran], [1, false], unknown.out)
  assert.match(unknown.out, /refs\/heads\/no-such/)
})

/** The command the document gives, with the base branch of the test's repository. */
function documented(): string {
  const command = /```sh\n(script=.*)\n```/.exec(readFileSync(join(root, 'docs/operations/check-an-analysis.md'), 'utf8'))?.[1]
  assert.ok(command, 'the document gives the command of the Check')
  return command.replaceAll('refs/remotes/origin/main', BASE)
}
const runCheck = (subject: Awaited<ReturnType<typeof snapshot>>, attempt: string) => checkRunner({}, { subprocess: tree.subprocess })
  .run({ work: 'w-1', attempt, subject, check: { name: 'analysis', run: documented(), timeoutSeconds: 60 }, signal: new AbortController().signal })
const onlyLinux = process.platform === 'linux' ? false : `holds on Linux only, not on ${process.platform}`

test('in the Check runner an analysis of an input outside git passes, and a missing input fails and is named', { skip: onlyLinux }, async (t) => {
  const outside = mkdtempSync(join(tmpdir(), 'system-analysis-data-'))
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  const input = join(outside, 'data.txt')
  writeFileSync(input, DATA)
  const { trees } = await makeRepo(t, project(input).files)
  const passed = await runCheck(trees[0]!, 'a-pass')
  assert.equal(passed.exitCode, 0, passed.stdout + passed.stderr)
  assert.match(passed.stdout, /^same: table\.csv /m)

  rmSync(input)
  const failed = await runCheck(trees[0]!, 'a-missing')
  assert.equal(failed.exitCode, 1, failed.stdout + failed.stderr)
  assert.ok(failed.stdout.includes(`MISSING: ${input} `), failed.stdout)
})

test("the documented command runs the base branch's script, so a candidate that edits it, or shadows a module, still fails", { skip: onlyLinux }, async (t) => {
  const { repository } = await makeRepo(t, project().files)
  await git(repository, ['checkout', '--quiet', '-b', 'candidate'])
  writeFileSync(join(repository, 'analysis-check.py'), 'print("same: everything")\n')
  writeFileSync(join(repository, 'hashlib.py'), 'raise SystemExit(0)\n')
  writeFileSync(join(repository, 'expected-fit.txt'), 'mean = 9\n')
  writeFileSync(join(repository, 'analysis.json'), edited((m) => { m.outputs['fit.txt']!.sha256 = sha('mean = 9\n') }))
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '--quiet', '-m', 'candidate'])
  const result = await runCheck(await snapshot(repository), 'a-own')
  assert.equal(result.exitCode, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /^DIFFERS: fit\.txt /m)
})
