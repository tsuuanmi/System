/**
 * What reads the whole repository: the imports of every package held to the table of layers in `packages/README.md`,
 * which is the one home of the rule, and the choice of `scripts/tests.ts`, the test files that a change can reach.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { SyntaxKind } from 'typescript/ast'
import { isExportDeclaration, isImportDeclaration, isImportTypeNode, isStringLiteralLikeNode } from 'typescript/ast/is'
import { API } from 'typescript/sync'
import { ALSO, EVERYTHING, reached } from '../../../scripts/tests.ts'

const packages = resolve(import.meta.dirname, '..', '..')

/** What each package may import: the names in code of the second and the last column of the table. */
function layers(): [name: string, allowed: string[]][] {
  const section = readFileSync(join(packages, 'README.md'), 'utf8').split(/^## /m).find((part) => part.startsWith('Layers\n')) ?? ''
  const names = (cell = '') => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!)
  return section.split('\n').filter((line) => line.startsWith('|')).flatMap((line) => {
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

  const api = new API()
  t.after(() => api.close())
  const refused: string[] = []
  for (const [name, allowed] of table) {
    const files = ['src', 'bin'].map((part) => join(packages, name, part)).filter((dir) => existsSync(dir))
      .flatMap((dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((file) => join(dir, file)))
      .filter((file) => /\.[cm]?[jt]s$/.test(file))
    for (const file of files) {
      using source = api.createSourceFileFromFile(file)
      // The parser lists static imports, `export from`, `import()` of a literal and the import types.
      for (const literal of source.sourceFile.imports) {
        const { parent } = literal
        // `import { type A }` is no type-only import: Node still loads the module.
        const typeOnly = isImportDeclaration(parent) ? parent.importClause?.phaseModifier === SyntaxKind.TypeKeyword
          : isExportDeclaration(parent) ? parent.isTypeOnly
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
  for (const [file, also] of Object.entries(ALSO)) {
    assert.notEqual(also.length, 0, `ALSO of ${file} names nothing`)
    for (const named of [file, ...also]) assert.ok(existsSync(join(root, named)), `ALSO names ${named}, which is not there`)
  }
  for (const named of EVERYTHING) assert.ok(existsSync(join(root, named)), `EVERYTHING names ${named}, which is not there`)

  const reaches = (from: string, file: string) => reached(`packages/${from}.test.ts`).has(file)
  assert.ok(reaches('runtime/tests/contract', 'packages/evolution/src/index.ts'), 'through the rows of a Host')
  assert.ok(reaches('host/tests/work', 'docs/operations/setup.md'), 'a document that the test reads')
  assert.ok(reaches('work/tests/work', 'packages/work/workflows/development.yml'))
  for (const file of ['shared/AGENTS.md', 'skills/test/SKILL.md', 'skills/verify/SKILL.md']) {
    for (const from of ['host/tests/work', 'work/tests/rounds']) assert.ok(reaches(from, `.agents/${file}`), `${from}: the text of ${file}, which the Host gives a Worker`)
  }
  assert.ok(!reaches('work/tests/rounds', '.agents/skills/release/SKILL.md'), 'a skill that no step names')
  assert.ok(!reaches('work/tests/work', 'packages/ui/src/page.html'), 'a choice of everything is no choice')
})

test('the command of the choice counts deleted files and files not committed among what differs from origin/dev', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'system-choice-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root })
  write('package.json', '{"type":"module"}')
  write('packages/a/package.json', '{}')
  for (const name of ['committed', 'uncommitted']) {
    write(`packages/a/src/${name}.ts`, '')
    write(`packages/a/tests/${name}.test.ts`, `import '../src/${name}.ts'\n`)
  }
  write('packages/a/tests/other.test.ts', '')
  // Each file under `entry.test.ts` is reached in one way only.
  write('packages/b/package.json', '{"exports":{"./plain":"./src/plain.ts","./wild/*":"./src/wild/*.ts"}}')
  write('packages/a/src/entry.ts', `import './deep.ts'
import '@system/b/plain'
import '@system/b/wild/one'
join(import.meta.dirname, '..', 'bin', 'started.ts')
`)
  write('packages/a/tests/entry.test.ts', `import '../src/entry.ts'
resolve(import.meta.dirname, '..', 'data', 'resolved.txt')
join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'joined.txt')
f('', '../data/after-empty.txt')
f('.', '../data/after-one.txt')
`)
  const only = ['a/src/deep.ts', 'b/src/plain.ts', 'b/src/wild/one.ts', 'a/bin/started.ts', 'a/data/resolved.txt', 'a/data/joined.txt', 'a/data/after-empty.txt', 'a/data/after-one.txt']
  for (const file of only.slice(1)) write(`packages/${file}`, '')
  write('packages/a/src/deep.ts', '')
  // Imports that fail: the package has no such export, or the export names no file.
  write('packages/c/package.json', '{"exports":{"./lost":"./src/lost.ts"}}')
  write('packages/a/tests/gone.test.ts', `import '@system/c/gone'\n`)
  write('packages/a/tests/lost.test.ts', `import '@system/c/lost'\n`)
  // A directory that `ALSO` names.
  write('packages/work/package.json', '{}')
  write('packages/work/src/workflows.ts', '')
  write('packages/work/workflows/gone.yml', '')
  write('packages/work/tests/flows.test.ts', `import '../src/workflows.ts'\n`)
  mkdirSync(join(root, 'scripts'))
  copyFileSync(resolve(packages, '..', 'scripts', 'tests.ts'), join(root, 'scripts', 'tests.ts'))
  git('init', '--quiet')
  git('add', '.')
  git('commit', '--quiet', '-m', 'base')
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD')
  git('rm', '--quiet', 'packages/a/src/committed.ts', 'packages/work/workflows/gone.yml')
  git('commit', '--quiet', '-m', 'deleted')
  rmSync(join(root, 'packages/a/src/uncommitted.ts'))
  write('packages/a/tests/new.test.ts', '')

  const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [join(root, 'scripts', 'tests.ts'), ...args], { cwd, encoding: 'utf8' })
  const chosen = (cwd: string, ...args: string[]) => {
    const { status, stdout, stderr } = run(cwd, ...args)
    assert.equal(status, 0, stderr)
    return stdout.split('\n').filter(Boolean).map((test) => test.replace(/^packages\/|\.test\.ts$/g, '').replace('/tests/', '/'))
  }
  // The whole paths, one to a line: what `node --test` is given.
  assert.equal(run(root).stdout, `packages/a/tests/committed.test.ts
packages/a/tests/new.test.ts
packages/a/tests/uncommitted.test.ts
packages/work/tests/flows.test.ts
`)
  assert.deepEqual(chosen(join(root, 'packages/a/src'), 'committed.ts'), ['a/committed'], 'a named file, from where it is named')
  for (const file of only) assert.deepEqual(chosen(root, `packages/${file}`), ['a/entry'], file)
  assert.deepEqual(chosen(root, 'packages/c/package.json'), ['a/gone', 'a/lost'], 'the exports of a package, for an import that they no longer serve')
  assert.equal(chosen(root, 'package.json').length, 8, 'a file that can change every test')
  const unknown = run(root, 'packages/a/src/deep.ts', 'packages/a/src/nowhere.ts')
  assert.notEqual(unknown.status, 0)
  assert.equal(unknown.stdout, '')
  assert.match(unknown.stderr, /nowhere\.ts/)
})
