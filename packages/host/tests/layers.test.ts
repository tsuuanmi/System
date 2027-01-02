/**
 * What reads the whole repository: the imports of every package held to the table of layers in `packages/README.md`,
 * which is the one home of the rule, and the choice of `scripts/tests.ts`, the test files that a change can reach, with
 * the tests that `scripts/check-tests.ts` runs by it.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { test, type TestContext } from 'node:test'
import { SyntaxKind } from 'typescript/ast'
import { isExportDeclaration, isImportDeclaration, isImportTypeNode, isStringLiteralLikeNode } from 'typescript/ast/is'
import { API } from 'typescript/sync'
import { ALSO, EVERYTHING, reached, testsOf } from '../../../scripts/tests.ts'

const packages = resolve(import.meta.dirname, '..', '..')

/** What each package may import: the names in code of the second and the last column of the table. */
function layers(): [name: string, allowed: string[]][] {
  const section =
    readFileSync(join(packages, 'README.md'), 'utf8')
      .split(/^## /m)
      .find((part) => part.startsWith('Layers\n')) ?? ''
  const names = (cell = '') => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!)
  return section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .flatMap((line) => {
      const cells = line.split('|')
      return names(cells[2]).map((name): [string, string[]] => [name, names(cells[3])])
    })
}

/** The package an import reaches, with the path in it (`work/src/step-text.ts`), or nothing when it is not a package of System. */
function target(file: string, specifier: string): string | undefined {
  if (specifier.startsWith('@system/')) return specifier.slice('@system/'.length)
  if (!specifier.startsWith('.')) return undefined
  const path = relative(packages, resolve(dirname(file), specifier))
  return path.startsWith('..') ? undefined : path.split(sep).join('/')
}

test('a package imports at run time only what the table of layers allows it', (t) => {
  const table = layers()
  const present = readdirSync(packages).filter((name) => existsSync(join(packages, name, 'package.json')))
  assert.deepEqual(table.map(([name]) => name).sort(), present.sort(), 'the table of layers in packages/README.md names each package once')
  const whole = table.flatMap(([name, allowed]) =>
    allowed.filter((one) => allowed.some((other) => other.startsWith(`${one}/`))).map((one) => `${name} may import all of ${one}`),
  )
  assert.deepEqual(whole, [], 'a row that names an entry of a package names that package in code too, which allows all of it')

  const api = new API()
  t.after(() => api.close())
  const refused: string[] = []
  for (const [name, allowed] of table) {
    const files = ['src', 'bin']
      .map((part) => join(packages, name, part))
      .filter((dir) => existsSync(dir))
      .flatMap((dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((file) => join(dir, file)))
      .filter((file) => /\.[cm]?[jt]s$/.test(file))
    for (const file of files) {
      using source = api.createSourceFileFromFile(file)
      // The parser lists static imports, `export from`, `import()` of a literal and the import types.
      for (const literal of source.sourceFile.imports) {
        const { parent } = literal
        // `import { type A }` is no type-only import: Node still loads the module.
        const typeOnly = isImportDeclaration(parent)
          ? parent.importClause?.phaseModifier === SyntaxKind.TypeKeyword
          : isExportDeclaration(parent)
            ? parent.isTypeOnly
            : isImportTypeNode(parent.parent)
        if (typeOnly || !isStringLiteralLikeNode(literal)) continue
        const to = target(file, literal.text)
        if (to === undefined || [name, ...allowed].some((one) => to === one || to.startsWith(`${one}/`))) continue
        const line = source.sourceFile.getLineAndCharacterOfPosition(literal.end).line + 1
        refused.push(`${relative(packages, file)}:${line} imports ${literal.text}`)
      }
    }
  }
  assert.deepEqual(refused, [], 'an import outside the table of layers in packages/README.md')
})

test('the choice of the tests of a change still reaches what no import shows, and its tables name files that are there', () => {
  const root = resolve(packages, '..')
  for (const also of Object.values(ALSO)) assert.notEqual(also.length, 0)
  for (const named of [...Object.entries(ALSO).flat(2), ...EVERYTHING]) assert.ok(existsSync(join(root, named)), `${named} is not there`)

  const reaches = (from: string, file: string) => reached(`packages/${from}.test.ts`).has(file)
  assert.ok(reaches('runtime/tests/contract', 'packages/research/src/index.ts'), 'through the rows of a Host')
  assert.ok(reaches('host/tests/work', 'docs/operations/turn-on-the-sandbox.md'), 'a document that the test reads')
  assert.ok(reaches('work/tests/work', 'packages/work/workflows/development.yml'))
  assert.ok(reaches('ui/tests/page', 'packages/ui/src/page/script/base.js'), 'a file of the page, which `page.ts` names')
  for (const file of ['shared/AGENTS.md', 'skills/test/SKILL.md', 'skills/verify/SKILL.md']) {
    for (const from of ['host/tests/work', 'work/tests/rounds'])
      assert.ok(reaches(from, `.agents/${file}`), `${from}: the text of ${file}, which the Host gives a Worker`)
  }
  assert.ok(!reaches('work/tests/rounds', '.agents/skills/release/SKILL.md'), 'a skill that no step names')
  assert.ok(!reaches('work/tests/work', 'packages/ui/src/page/index.html'), 'a choice of everything is no choice')
  // The first is one that a change adds.
  for (const skill of [
    'packages/mcp/skills/added',
    'packages/mcp/skills/system',
    'packages/mcp/skills/intent',
    '.agents/skills/test',
    '.agents/skills/verify',
  ]) {
    const chosen = testsOf([`${skill}/SKILL.md`])
    for (const reader of ['mcp/tests/mcp', 'host/tests/skills', 'host/tests/mcp'])
      assert.ok(chosen.includes(`packages/${reader}.test.ts`), `${reader}: the common skill ${skill}`)
  }
})

/** An empty repository with a copy of these scripts. */
function repository(t: TestContext, ...scripts: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'system-choice-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (file: string, text = '') => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
  /** Its files as a commit, and the name of that. */
  const commit = () => {
    git('add', '.')
    git('commit', '--quiet', '-m', 'change')
    return git('rev-parse', 'HEAD').trim()
  }
  git('init', '--quiet')
  for (const name of scripts) write(`scripts/${name}`, readFileSync(resolve(packages, '..', 'scripts', name), 'utf8'))
  return { root, write, git, commit }
}

test('the command of the choice counts deleted files and files not committed among what differs from origin/dev', (t) => {
  const { root, write, git, commit } = repository(t, 'tests.ts')
  write('package.json', '{"type":"module"}')
  write('packages/a/package.json', '{}')
  for (const name of ['committed', 'uncommitted']) {
    write(`packages/a/src/${name}.ts`)
    write(`packages/a/tests/${name}.test.ts`, `import '../src/${name}.ts'\n`)
  }
  write('packages/a/tests/other.test.ts')
  // Each file of `only` is reached by `entry.test.ts` in one way.
  write('packages/b/package.json', '{"exports":{"./plain":"./src/plain.ts","./wild/*":"./src/wild/*.ts"}}')
  write(
    'packages/a/src/entry.ts',
    `import './deep.ts'
import '@system/b/plain'
import '@system/b/wild/one'
join(import.meta.dirname, '..', 'bin', 'started.ts')
join(import.meta.dirname, '..', 'data', 'named.md')
`,
  )
  write(
    'packages/a/tests/entry.test.ts',
    `import '../src/entry.ts'
resolve(import.meta.dirname, '..', 'data', 'resolved.txt')
join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'joined.txt')
f('', '../data/after-empty.txt')
f('.', '../data/after-one.txt')
`,
  )
  const data = ['resolved', 'joined', 'after-empty', 'after-one'].map((name) => `a/data/${name}.txt`)
  const only = ['a/src/deep.ts', 'b/src/plain.ts', 'b/src/wild/one.ts', 'a/bin/started.ts', ...data]
  for (const file of [...only, 'a/data/named.md']) write(`packages/${file}`)
  // Imports that fail: the package has no such export, or the export names no file.
  write('packages/c/package.json', '{"exports":{"./lost":"./src/lost.ts"}}')
  for (const name of ['gone', 'lost']) write(`packages/a/tests/${name}.test.ts`, `import '@system/c/${name}'\n`)
  // A directory that `ALSO` names.
  write('packages/work/package.json', '{}')
  write('packages/work/src/workflows.ts')
  for (const name of ['gone.yml', 'gone.md']) write(`packages/work/workflows/${name}`)
  write('packages/work/tests/flows.test.ts', `import '../src/workflows.ts'\n`)
  git('update-ref', 'refs/remotes/origin/dev', commit())
  for (const file of ['a/src/committed.ts', 'work/workflows/gone.yml']) rmSync(join(root, 'packages', file))
  commit()
  rmSync(join(root, 'packages/a/src/uncommitted.ts'))
  write('packages/a/tests/new.test.ts')

  const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [join(root, 'scripts', 'tests.ts'), ...args], { cwd, encoding: 'utf8' })
  const chosen = (cwd: string, ...args: string[]) => {
    const { status, stdout, stderr } = run(cwd, ...args)
    assert.equal(status, 0, stderr)
    return stdout
  }
  /** The whole paths, one to a line: what `node --test` is given. */
  const lines = (...names: string[]) => names.map((name) => `packages/${name.replace('/', '/tests/')}.test.ts\n`).join('')
  assert.equal(chosen(root), lines('a/committed', 'a/new', 'a/uncommitted', 'work/flows'))
  assert.equal(chosen(join(root, 'packages/a/src'), 'committed.ts'), lines('a/committed'), 'a named file, from where it is named')
  for (const file of only) assert.equal(chosen(root, `packages/${file}`), lines('a/entry'), file)
  assert.equal(chosen(root, 'packages/a/data/named.md'), '', 'a document that only a source names')
  rmSync(join(root, 'packages/work/workflows/gone.md'))
  write('packages/work/workflows/deep/new.md')
  for (const name of ['gone', 'deep/new'])
    assert.equal(
      chosen(root, `packages/work/workflows/${name}.md`),
      lines('work/flows'),
      `${name}: a document of a directory that the table names for a source`,
    )
  assert.equal(chosen(root, 'packages/c/package.json'), lines('a/gone', 'a/lost'), 'the exports of a package, for an import that they no longer serve')
  assert.equal(chosen(root, 'package.json').trim().split('\n').length, 8, 'a file that can change every test')
  const unknown = run(root, 'packages/a/src/deep.ts', 'packages/a/src/nowhere.ts')
  assert.deepEqual([unknown.status, unknown.stdout], [1, ''])
  assert.match(unknown.stderr, /nowhere\.ts/)
})

test('each address of a page that install.sh prints leads to a page and heading of this repository', () => {
  const system = resolve(packages, '..')
  const script = readFileSync(join(system, 'install.sh'), 'utf8')
  const guide = /^GUIDE=(\S+)$/m.exec(script)![1]!
  // The last is no heading of its page.
  const words = `${script} $GUIDE/add-a-machine.md#on-a-mac#stray`.replaceAll('$GUIDE', guide).match(/[^\s"'()]*\.md[^\s"'();,]*/g)!
  const missing = words.filter((word) => {
    const [page, heading] = word.replace(/[.:]$/, '').replace('https://github.com/tsuuanmi/System/blob/main/', '').split(/#(.*)/)
    const text = existsSync(join(system, page!)) ? readFileSync(join(system, page!), 'utf8') : undefined
    const headings = text?.match(/^#+ .+$/gm)?.map((line) => line.replace(/^#+ /, '').toLowerCase().replaceAll(' ', '-'))
    return !headings || (heading !== undefined && !headings.includes(heading))
  })
  assert.deepEqual(missing, ['BUILDING.md.', `${guide}/add-a-machine.md#on-a-mac#stray`], 'beside it only the page of Node is not ours')
})

test('the tests of `pnpm check` are those that the documents can reach when only documents differ from origin/dev, and every test otherwise', (t) => {
  const { scripts } = JSON.parse(readFileSync(resolve(packages, '..', 'package.json'), 'utf8')) as { scripts: Record<string, string> }
  const { root, write, git, commit } = repository(t, 'tests.ts', 'check-tests.ts')
  write('package.json', JSON.stringify({ type: 'module', scripts: { test: scripts.test } }))
  write('.gitignore', 'node_modules\n')
  write('packages/a/package.json', '{"type":"module"}')
  write('packages/a/src/one.ts', 'export const one = 1\n')
  for (const name of ['guide', 'unread']) write(`docs/${name}.md`, 'green\n')
  write(
    'packages/a/tests/guide.test.ts',
    `import { readFileSync } from 'node:fs'
import { getCompileCacheDir } from 'node:module'
console.log('ran guide', getCompileCacheDir())
const guide = readFileSync(new URL('../../../docs/guide.md', import.meta.url), 'utf8')
if (guide.includes('red')) process.exit(1)
if (guide.includes('killed')) process.kill(process.ppid, 'SIGKILL')
`,
  )
  for (const name of ['one', 'two']) write(`packages/a/tests/${name}.test.ts`, `console.log('ran ${name}')\n`)
  const base = commit()
  // `dev` went on with a source that this change does not have.
  write('packages/a/src/later.ts')
  const later = commit()

  const { NODE_TEST_CONTEXT: _, NODE_DISABLE_COMPILE_CACHE: _off, ...env } = process.env
  /** Holds what the last part of the Check ran and said of it after `change` of the base, and gives its output. */
  const after = (change: () => void, status: number, ran: string[] | undefined, said: RegExp) => {
    git('reset', '--quiet', '--hard', base)
    git('clean', '--quiet', '-fd')
    git('update-ref', 'refs/remotes/origin/dev', later)
    change()
    const run = spawnSync('bash', ['-c', scripts.check!.split(' && ').at(-1)!], { cwd: root, env, encoding: 'utf8', timeout: 120_000 })
    const lines = run.stdout.trimEnd().split('\n')
    // A Check keeps the end of a long output.
    assert.match(lines.at(-1)!, said, `the last line, after the output of the tests: ${run.stdout}${run.stderr}`)
    assert.equal(lines.at(-1), lines[0], 'the line before the tests and the one after them')
    assert.equal(run.status, status, run.stdout + run.stderr)
    if (ran) assert.deepEqual([...run.stdout.matchAll(/ran (\w+)/g)].map(([, name]) => name).sort(), ran, run.stdout + run.stderr)
    return run.stdout
  }
  const guide = (text: string) => write('docs/guide.md', `${text}\n`)

  const choice = /^tests: a choice, 1 of 3 test files: only documents differ from the common ancestor with origin\/dev$/
  const several = () => (guide('changed'), commit(), write('docs/new.md'), rmSync(join(root, 'docs/unread.md')))
  assert.ok(after(several, 0, ['guide'], choice).includes(join(root, 'node_modules')), 'the compile cache is that of `pnpm test`')
  after(() => guide('red'), 1, ['guide'], choice)
  // A signal ends the run of the tests, before or after it prints what they said.
  after(() => guide('killed'), 1, undefined, choice)

  const every: [change: () => void, why: RegExp, status?: number][] = [
    [() => (guide('red'), write('packages/a/src/new.ts')), /: packages\/a\/src\/new\.ts differs/, 1],
    // A source that is renamed to a document.
    [() => (guide('changed'), git('mv', 'packages/a/src/one.ts', 'docs/one.md'), commit()), /: packages\/a\/src\/one\.ts differs/],
    [() => {}, /: nothing differs/],
    [() => (guide('changed'), git('update-ref', '-d', 'refs/remotes/origin/dev')), /: the choice failed: .*origin\/dev/],
    [() => write('docs/unread.md', 'changed\n'), /: no test file reaches/],
    // The script of the choice does not even load.
    [
      () => (write('scripts/tests.ts', 'throw new Error("broken")\n'), git('update-ref', 'refs/remotes/origin/dev', commit()), guide('changed')),
      /: the choice failed: broken$/,
    ],
  ]
  for (const [change, why, status = 0] of every) after(change, status, ['guide', 'one', 'two'], new RegExp(`^tests: every test${why.source}`))
})
