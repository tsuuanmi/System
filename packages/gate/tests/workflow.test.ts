/** Holds `.github/workflows/check.yml` to what the gate takes from it: that `check` stands for the whole Check, on the commit its log names. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'
import { SCRIPTS } from '../src/rule.ts'

interface Step {
  if?: string
  'continue-on-error'?: unknown
  uses?: string
  run?: string
  env?: Record<string, string>
}
interface Job {
  needs?: string[]
  if?: string
  'continue-on-error'?: unknown
  strategy?: { 'fail-fast'?: boolean; matrix: { shard: number[] } }
  steps: Step[]
}

const ROOT = join(import.meta.dirname, '..', '..', '..')
const { jobs } = parse(readFileSync(join(ROOT, '.github/workflows/check.yml'), 'utf8')) as { jobs: Record<string, Job> }
const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
const { check, ...others } = jobs as { check: Job } & Record<string, Job>
/** Each command of the workflow, with the job that runs it. */
const commands = Object.entries(jobs).flatMap(([job, { steps }]) => steps.flatMap(({ run }) => (run === undefined ? [] : [{ job, run }])))

test('`check` succeeds only when every other job did, and each job tests the commit that the log of `check` names', () => {
  const names = Object.keys(others)
  assert.ok(names.length > 0, 'the tests run in jobs of their own')
  // GitHub counts a skipped required job as passed, and skips a job when one it needs failed.
  assert.equal(check.if, 'always()')
  assert.deepEqual([...(check.needs ?? [])].sort(), names.sort())
  // As GitHub does it: the results are put into the environment, and the steps run in a shell that ends at the first failure.
  const ends = (results: Record<string, string>) =>
    check.steps.every(({ run, env = {} }) => {
      if (run === undefined) return true
      const given = Object.entries(env).map(([name, value]) => [
        name,
        value.replace(/\$\{\{ needs\.([\w-]+)\.result \}\}/g, (_, job: string) => results[job] ?? ''),
      ])
      return spawnSync('bash', ['-e', '-c', run], { env: { PATH: process.env.PATH, ...Object.fromEntries(given) }, timeout: 60_000 }).status === 0
    })
  const passed = Object.fromEntries(names.map((name) => [name, 'success']))
  assert.equal(ends(passed), true)
  for (const name of names)
    for (const result of ['failure', 'cancelled', 'skipped']) assert.equal(ends({ ...passed, [name]: result }), false, `${name}: ${result}`)
  // The gate reads the first checkout of `check`. One without a `ref` takes the commit of the run, the same in every job.
  assert.match(check.steps[0]?.uses ?? '', /^actions\/checkout@/)
  for (const [name, { steps }] of Object.entries(others)) assert.deepEqual(steps[0], check.steps[0], name)
})

/** What may keep a failure from counting: `continue-on-error` anywhere, and an `if` anywhere but on `check` itself, whose own is `always()`. */
const uncounted = (all: Record<string, Job>): string[] =>
  Object.entries(all).flatMap(([name, job]) =>
    [job, ...job.steps].flatMap((part, at) =>
      ['continue-on-error', ...(name === 'check' && at === 0 ? [] : ['if'])]
        .filter((key) => key in part)
        .map((key) => `${name}${at ? ` step ${at}` : ''}: ${key}`),
    ),
  )

test('no job and no step can fail or be left out and still count as passed', () => {
  assert.deepEqual(uncounted(jobs), [])
  for (const [name, { steps }] of Object.entries(jobs))
    for (const key of ['continue-on-error', 'if'] as const)
      for (const at of [0, steps.length]) {
        const copy = structuredClone(jobs)
        Object.assign(at ? copy[name]!.steps[at - 1]! : copy[name]!, { [key]: key === 'if' ? 'false' : true })
        assert.deepEqual(uncounted(copy), name === 'check' && at === 0 && key === 'if' ? [] : [`${name}${at ? ` step ${at}` : ''}: ${key}`])
      }
})

test('CI runs each part of `pnpm check` and the boot of the Host once, and each test file in one shard', (t) => {
  const parts = scripts.check!.split(' && ')
  // It runs `pnpm test`, or fewer of its files for a change of documents alone; CI runs them all.
  const tests = 'node scripts/check-tests.ts'
  assert.ok(parts.includes(tests))
  for (const part of [...parts.filter((one) => one !== tests), 'pnpm host check']) assert.equal(commands.filter(({ run }) => run === part).length, 1, part)

  const sharded = commands.filter(({ run }) => run.includes('--test'))
  assert.equal(sharded.length, 1)
  const [{ job, run }] = sharded as [{ job: string; run: string }]
  const { strategy } = jobs[job]!
  assert.ok(strategy, 'the tests are divided over a matrix')
  assert.equal(strategy['fail-fast'], false, 'a red shard ends no other')
  assert.equal(strategy.matrix.shard.length, 4)
  const cache = /NODE_COMPILE_CACHE="\$PWD(\/[^"]+)"/.exec(scripts.test!)?.[1]
  assert.equal(
    jobs[job]!.steps.find((step) => step.run === run)!.env?.NODE_COMPILE_CACHE,
    `\${{ github.workspace }}${cache}`,
    'each program that the tests start would compile its modules again',
  )

  // The slowest files are named, so that no shard has several of them by the order of their names.
  const slow =
    /^slow='([^']+)'$/m
      .exec(run)?.[1]
      ?.split(' ')
      .map((name) => `packages/${name}.test.ts`) ?? []
  assert.ok(slow.length >= 4, 'each shard has a slow file')
  for (const file of slow) assert.ok(existsSync(join(ROOT, file)), `${file} is named as slow and is not there`)

  // The shell splits a name at a space and Node reads brackets as a pattern: such a file would run in no shard, and none fails.
  const real = globSync('packages/*/tests/*.test.ts', { cwd: ROOT })
  assert.ok(
    slow.every((file) => real.includes(file)),
    'the files of `pnpm test` are looked at',
  )
  assert.deepEqual(
    real.filter((file) => !/^[\w./-]+$/.test(file)),
    [],
    'a test file has only letters, digits, _ . and - in its name',
  )

  // The commands themselves, over files that only say that they ran.
  const dir = mkdtempSync(join(tmpdir(), 'system-shards-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = ['a/tests/one', 'a/tests/two', 'b/tests/one', 'b/tests/two', 'c/tests/one', 'c/tests/two', 'd/tests/one']
    .map((name) => `packages/${name}.test.ts`)
    .concat(slow)
    .sort()
  for (const file of files) {
    mkdirSync(join(dir, dirname(file)), { recursive: true })
    writeFileSync(join(dir, file), `console.log('ran ${file}')\n`)
  }
  // A run of tests inside another one is skipped while this variable is set.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const start = (command: string) => spawnSync('bash', ['-e', '-c', command], { cwd: dir, env, encoding: 'utf8', timeout: 120_000 })
  const ran = (command: string) => {
    const { status, stdout, stderr } = start(command)
    assert.equal(status, 0, stdout + stderr)
    return [...stdout.matchAll(/ran (\S+)/g)].map((match) => match[1]!)
  }
  assert.deepEqual(ran(scripts.test!).sort(), files)
  const divided = strategy.matrix.shard.map((shard) => run.replaceAll('${{ matrix.shard }}', String(shard)))
  const shards = divided.map(ran)
  assert.deepEqual(shards.flat().sort(), files)
  for (const [at, shard] of shards.entries())
    assert.deepEqual(shard.filter((file) => slow.includes(file)).sort(), slow.filter((_, n) => n % 4 === at).sort(), 'the slow files are dealt in turn')

  // A file that fails ends its shard, and only that one, as failed.
  writeFileSync(join(dir, files[0]!), 'process.exit(1)\n')
  assert.deepEqual(
    divided.map((command) => start(command).status !== 0),
    shards.map((shard) => shard.includes(files[0]!)),
  )
})

test('the tests of a checkout keep what they compiled in its own `node_modules`, wherever the script is started and whatever cache the environment names', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-compiled a-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const tests = join(dir, 'packages', 'a', 'tests')
  mkdirSync(tests, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: scripts.test } }))
  writeFileSync(join(tests, 'one.test.ts'), "import { getCompileCacheDir } from 'node:module'\nconsole.log(`cache <${getCompileCacheDir()}>`)\n")
  const { NODE_TEST_CONTEXT: _, NODE_DISABLE_COMPILE_CACHE: _off, ...env } = process.env
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--run', 'test'], {
    cwd: tests,
    env: { ...env, NODE_COMPILE_CACHE: join(dir, 'shared') },
    encoding: 'utf8',
    timeout: 120_000,
  })
  assert.equal(status, 0, stdout + stderr)
  const cache = /cache <(.*)>/.exec(stdout)?.[1] ?? ''
  assert.ok(cache.startsWith(join(dir, 'node_modules') + sep), `the cache is ${cache}`)
})

/**
 * The files among these that name a script or a pattern of the names in `scripts/`, by script. What runs a script names it, so
 * this is every file that can run one.
 */
const naming = (files: Record<string, string>): Record<string, string[]> =>
  Object.fromEntries(
    SCRIPTS.map((script) => {
      const [, stem] = /([^/]+)\.\w+$/.exec(script)!
      return [
        script,
        Object.entries(files)
          .filter(([path, text]) => path !== script && (text.includes(stem!) || (!path.startsWith('packages/') && /scripts\/[^\s'"`]*[*?[{$]/.test(text))))
          .map(([path]) => path),
      ]
    }),
  )

test('nothing that CI or `pnpm check` runs names a script that two reviews settle, but the test of that script', () => {
  // What is installed is not entered: another test can hold a directory there that nobody can read.
  const under = (directory: string): string[] =>
    readdirSync(join(ROOT, directory), { withFileTypes: true })
      .filter(({ name }) => name !== 'node_modules')
      .flatMap((entry) => (entry.isDirectory() ? under(join(directory, entry.name)) : entry.isFile() ? [join(directory, entry.name)] : []))
  // The list itself and its tests are in this package.
  const paths = [
    'package.json',
    ...under('.github'),
    ...under('scripts'),
    ...under('packages').filter((path) => !path.startsWith('packages/gate/') && /\.(?:[cm]?[jt]s|json|ya?ml|sh|py)$/.test(path)),
  ]
  const files = Object.fromEntries(paths.map((path) => [path, readFileSync(join(ROOT, path), 'utf8')]))
  // The run test of the findings loop asks the rule about the path of one and runs none.
  const tests = {
    'scripts/analysis-check.py': ['packages/evolution/tests/run.test.ts', 'packages/verification/tests/analysis-check.test.ts'],
    'scripts/reopen-remote-control.sh': ['packages/host/tests/remote-control.test.ts'],
  }
  assert.deepEqual(Object.fromEntries(Object.entries(naming(files)).map(([script, found]) => [script, found.sort()])), tests)
  for (const path of ['.github/workflows/check.yml', '.github/workflows/macos.yml', 'package.json', 'scripts/docs.py']) {
    for (const script of SCRIPTS) assert.ok(naming({ ...files, [path]: `${files[path]}\n${script}\n` })[script]!.includes(path), `${path} runs ${script}`)
    assert.ok(
      Object.values(naming({ ...files, [path]: `${files[path]}\nscripts/*.sh\n` })).every((found) => found.includes(path)),
      `${path} runs a pattern`,
    )
  }
})
