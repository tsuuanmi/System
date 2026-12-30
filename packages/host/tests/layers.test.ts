/**
 * What reads the whole repository: the imports of every package held to the table of layers in `packages/README.md`,
 * which is the one home of the rule, and the choice of `scripts/tests.ts`, the test files that a change can reach, with
 * the tests that `scripts/check-tests.ts` runs by it.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { type CallExpression, type Identifier, type Node, type SourceFile, SyntaxKind } from 'typescript/ast'
import {
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isExportDeclaration,
  isFunctionLikeDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isImportTypeNode,
  isNewExpression,
  isNonNullExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isStringLiteralLikeNode,
  isTemplateExpression,
  isVariableDeclaration,
} from 'typescript/ast/is'
import { API } from 'typescript/sync'
import { ALSO, EVERYTHING, reached, testFiles } from '../../../scripts/tests.ts'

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
  for (const [file, also] of Object.entries(ALSO)) {
    assert.notEqual(also.length, 0, `ALSO of ${file} names nothing`)
    for (const named of [file, ...also]) assert.ok(existsSync(join(root, named)), `ALSO names ${named}, which is not there`)
  }
  for (const named of EVERYTHING) assert.ok(existsSync(join(root, named)), `EVERYTHING names ${named}, which is not there`)

  const reaches = (from: string, file: string) => reached(`packages/${from}.test.ts`).has(file)
  assert.ok(reaches('runtime/tests/contract', 'packages/research/src/index.ts'), 'through the rows of a Host')
  assert.ok(reaches('host/tests/work', 'docs/operations/turn-on-the-sandbox.md'), 'a document that the test reads')
  assert.ok(reaches('work/tests/work', 'packages/work/workflows/development.yml'))
  for (const file of ['shared/AGENTS.md', 'skills/test/SKILL.md', 'skills/verify/SKILL.md']) {
    for (const from of ['host/tests/work', 'work/tests/rounds'])
      assert.ok(reaches(from, `.agents/${file}`), `${from}: the text of ${file}, which the Host gives a Worker`)
  }
  assert.ok(!reaches('work/tests/rounds', '.agents/skills/release/SKILL.md'), 'a skill that no step names')
  assert.ok(reaches('ui/tests/page', 'packages/ui/src/page/script/base.js'), 'a file of the page, which `page.ts` names')
  assert.ok(!reaches('work/tests/work', 'packages/ui/src/page/index.html'), 'a choice of everything is no choice')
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
  write(
    'packages/a/src/entry.ts',
    `import './deep.ts'
import '@system/b/plain'
import '@system/b/wild/one'
join(import.meta.dirname, '..', 'bin', 'started.ts')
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
  const only = [
    'a/src/deep.ts',
    'b/src/plain.ts',
    'b/src/wild/one.ts',
    'a/bin/started.ts',
    'a/data/resolved.txt',
    'a/data/joined.txt',
    'a/data/after-empty.txt',
    'a/data/after-one.txt',
  ]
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
    return stdout
      .split('\n')
      .filter(Boolean)
      .map((test) => test.replace(/^packages\/|\.test\.ts$/g, '').replace('/tests/', '/'))
  }
  // The whole paths, one to a line: what `node --test` is given.
  assert.equal(
    run(root).stdout,
    `packages/a/tests/committed.test.ts
packages/a/tests/new.test.ts
packages/a/tests/uncommitted.test.ts
packages/work/tests/flows.test.ts
`,
  )
  assert.deepEqual(chosen(join(root, 'packages/a/src'), 'committed.ts'), ['a/committed'], 'a named file, from where it is named')
  for (const file of only) assert.deepEqual(chosen(root, `packages/${file}`), ['a/entry'], file)
  assert.deepEqual(chosen(root, 'packages/c/package.json'), ['a/gone', 'a/lost'], 'the exports of a package, for an import that they no longer serve')
  assert.equal(chosen(root, 'package.json').length, 8, 'a file that can change every test')
  const unknown = run(root, 'packages/a/src/deep.ts', 'packages/a/src/nowhere.ts')
  assert.notEqual(unknown.status, 0)
  assert.equal(unknown.stdout, '')
  assert.match(unknown.stderr, /nowhere\.ts/)
})

/**
 * The documents of this repository that a source makes a path to, read from its syntax and not as `scripts/tests.ts`
 * reads it: the value of each path put together from texts, `import.meta`, constants, also those of another file, and
 * what the callers in the file give a parameter.
 */
function documentsNamed(api: API, root: string): (file: string) => string[] {
  type Declared = { value?: Node; parameter?: Node; imported?: [file: string, name: string] }
  const sources = new Map<string, { source: SourceFile; paths: Node[]; calls: Map<string, CallExpression[]>; declared: Map<Node, Map<string, Declared>> }>()
  const parse = (file: string) => {
    const known = sources.get(file)
    if (known) return known
    const source = api.createSourceFileFromFile(file).sourceFile
    const paths: Node[] = []
    const calls = new Map<string, CallExpression[]>()
    const declared = new Map<Node, Map<string, Declared>>()
    const visit = (node: Node, scope: Node) => {
      if (isCallExpression(node) || isNewExpression(node) || isTemplateExpression(node) || isBinaryExpression(node)) paths.push(node)
      if (isCallExpression(node) && isIdentifier(node.expression)) calls.set(node.expression.text, [...(calls.get(node.expression.text) ?? []), node])
      const declare = (name: Node, what: Declared) => {
        if (isIdentifier(name)) declared.set(scope, (declared.get(scope) ?? new Map<string, Declared>()).set(name.text, what))
      }
      if (isVariableDeclaration(node)) declare(node.name, { value: node.initializer })
      else if (isParameterDeclaration(node) && isFunctionLikeDeclaration(node.parent)) declare(node.name, { parameter: node })
      else if (isBindingElement(node) && node.name) declare(node.name, {})
      else if (isImportSpecifier(node)) {
        const from = node.parent.parent.parent
        if (isImportDeclaration(from) && isStringLiteralLikeNode(from.moduleSpecifier) && from.moduleSpecifier.text.startsWith('.')) {
          declare(node.name, { imported: [resolve(dirname(file), from.moduleSpecifier.text), (node.propertyName ?? node.name).text] })
        }
      }
      const inside = isBlock(node) || isFunctionLikeDeclaration(node) ? node : scope
      node.forEachChild((child) => {
        visit(child, inside)
      })
    }
    visit(source, source)
    const parsed = { source, paths, calls, declared }
    sources.set(file, parsed)
    return parsed
  }

  const open = new Set<Node>()
  /** Each text that an expression can be, none when it is not known. A `file:` URL counts as its path. */
  const values = (file: string, node: Node | undefined): string[] => {
    if (!node || open.has(node)) return []
    open.add(node)
    try {
      return [...new Set(valuesOf(file, node))]
    } finally {
      open.delete(node)
    }
  }
  const combined = (file: string, parts: readonly Node[]) =>
    parts.reduce<string[][]>((all, part) => all.flatMap((before) => values(file, part).map((one) => [...before, one])), [[]])
  const identified = (file: string, node: Identifier): string[] => {
    const { source, calls, declared } = parse(file)
    for (let scope: Node = node; ; scope = scope.parent) {
      const found = declared.get(scope)?.get(node.text)
      if (found?.imported) {
        const [from, name] = found.imported
        return existsSync(from) ? values(from, parse(from).declared.get(parse(from).source)?.get(name)?.value) : []
      }
      if (found?.parameter) {
        const called = scope as Node & { name?: Node; parameters: readonly Node[] }
        const name = called.name ?? (isVariableDeclaration(scope.parent) ? scope.parent.name : undefined)
        const at = called.parameters.indexOf(found.parameter)
        return !name || !isIdentifier(name) ? [] : (calls.get(name.text) ?? []).flatMap((one) => values(file, one.arguments[at]))
      }
      if (found) return values(file, found.value)
      if (scope === source) return []
    }
  }
  const valuesOf = (file: string, node: Node): string[] => {
    if (isStringLiteralLikeNode(node)) return [node.text]
    if (isIdentifier(node)) return identified(file, node)
    if (isParenthesizedExpression(node) || isAsExpression(node) || isNonNullExpression(node)) return values(file, node.expression)
    if (isTemplateExpression(node))
      return combined(
        file,
        node.templateSpans.map((span) => span.expression),
      ).map((parts) => node.head.text + parts.map((part, at) => part + node.templateSpans[at]!.literal.text).join(''))
    if (isBinaryExpression(node))
      return node.operatorToken.kind === SyntaxKind.PlusToken ? combined(file, [node.left, node.right]).map((parts) => parts.join('')) : []
    if (isPropertyAccessExpression(node)) {
      if (node.expression.kind === SyntaxKind.MetaProperty)
        return node.name.text === 'dirname' ? [dirname(file)] : ['filename', 'url'].includes(node.name.text) ? [file] : []
      return ['href', 'pathname'].includes(node.name.text) ? values(file, node.expression) : []
    }
    if (isNewExpression(node))
      return combined(file, node.arguments ?? []).flatMap(([path, base]) =>
        path === undefined || base === undefined ? [] : [resolve(base.endsWith('/') ? base : dirname(base), path)],
      )
    if (!isCallExpression(node)) return []
    const name = isIdentifier(node.expression) ? node.expression.text : isPropertyAccessExpression(node.expression) ? node.expression.name.text : ''
    if (/^join/.test(name))
      return combined(file, node.arguments)
        .filter((parts) => parts.length > 0)
        .map((parts) => join(...parts))
    if (/^resolve/.test(name)) return combined(file, node.arguments).map((parts) => resolve(root, ...parts))
    if (name === 'dirname') return values(file, node.arguments[0]).map(dirname)
    return ['fileURLToPath', 'pathToFileURL', 'realpathSync', 'String'].includes(name) ? values(file, node.arguments[0]) : []
  }

  return (file) => {
    if (!/\.(?:ts|mjs|js)$/.test(file) || !readFileSync(join(root, file), 'utf8').includes('.md')) return []
    const path = join(root, file)
    const found = parse(path).paths.flatMap((node) => {
      const reads = isCallExpression(node) && /(?:^|\.)readFile(?:Sync)?$/.test(node.expression.getText())
      return [...values(path, node).filter((one) => one.startsWith(sep)), ...(reads ? values(path, node.arguments[0]).map((one) => resolve(root, one)) : [])]
    })
    return [...new Set(found)].filter((one) => one.endsWith('.md') && one.startsWith(root + sep) && existsSync(one)).map((one) => relative(root, one))
  }
}

test('each page that install.sh names is there, with the heading', () => {
  const system = resolve(packages, '..')
  const named = [...readFileSync(join(system, 'install.sh'), 'utf8').matchAll(/(?:\$GUIDE|%s|docs\/operations)\/([a-z-]+\.md)(?:#([a-z-]+))?/g)]
  assert.ok(named.length >= 10, 'the links are found')
  const missing = named.flatMap(([link, page, heading]) => {
    const path = join(system, 'docs/operations', page!)
    const headings = existsSync(path) ? [...readFileSync(path, 'utf8').matchAll(/^#+ (.+)$/gm)].map(([, text]) => text!.toLowerCase().replaceAll(' ', '-')) : []
    return existsSync(path) && (!heading || headings.includes(heading)) ? [] : [link]
  })
  assert.deepEqual(missing, [])
})

test('a test file that reads a document of this repository is chosen when that document changes', (t) => {
  const root = resolve(packages, '..')
  const api = new API()
  t.after(() => api.close())
  const named = documentsNamed(api, root)
  const known = new Map<string, string[]>()
  const documents = (file: string) => known.get(file) ?? known.set(file, named(file)).get(file)!
  // What is read in each of these ways is found, so that an empty answer below says something.
  for (const [file, document] of [
    ['packages/ui/tests/approve.test.ts', 'packages/ui/docs/merge-command.md'],
    ['packages/host/tests/layers.test.ts', 'packages/README.md'],
    ['packages/website/tests/muse.test.ts', '.agents/shared/AGENTS.md'],
    ['packages/mcp/tests/mcp.test.ts', 'packages/mcp/skills/intent/SKILL.md'],
    ['packages/work/src/shared.ts', '.agents/shared/AGENTS.md'],
  ] as const)
    assert.ok(documents(file).includes(document), `${file} reads ${document}`)

  const unseen = testFiles()
    .filter((test) => !EVERYTHING.includes(test))
    .flatMap((test) => {
      const reach = reached(test)
      return [...reach]
        .filter((file) => existsSync(join(root, file)))
        .flatMap((file) =>
          documents(file)
            .filter((document) => !reach.has(document))
            .map((document) => `${test} reads ${document}${file === test ? '' : ` through ${file}`}`),
        )
    })
  assert.deepEqual(unseen, [], 'the choice of scripts/tests.ts does not see that a test reads a document: name it in ALSO')

  // Read by no path that stands in a source: what the skills of a Coordinator name with a heading, the files of a directory, and the skills that a Workflow gives.
  const skills = ['intent', 'system'].map((name) => readFileSync(join(packages, 'mcp', 'skills', name, 'SKILL.md'), 'utf8'))
  const places = skills.flatMap((skill) => [...skill.matchAll(/`([^`\s]+\.md)`,\s+"/g)].map(([, path]) => path!))
  const workflows = join(packages, 'work', 'workflows')
  const given = readdirSync(workflows)
    .flatMap((name) => [...readFileSync(join(workflows, name), 'utf8').matchAll(/^ +skills: \[(.+)\]$/gm)])
    .flatMap(([, names]) => names!.split(', '))
    .map((name) => `.agents/skills/${name}/SKILL.md`)
  assert.ok(places.length > 0 && given.length > 0)
  for (const [test, read] of [
    ['packages/mcp/tests/mcp.test.ts', places],
    ['packages/gate/tests/workflow.test.ts', ['.github/pull_request_template.md']],
    ['packages/work/tests/rounds.test.ts', given],
  ] as const) {
    for (const document of read) assert.ok(reached(test).has(document), `${test} reads ${document}, which the choice does not see: name it in ALSO`)
  }
})

test('the tests of `pnpm check` are those that the documents can reach when only documents differ from origin/dev, and every test otherwise', (t) => {
  const system = resolve(packages, '..')
  const { scripts } = JSON.parse(readFileSync(join(system, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
  const root = mkdtempSync(join(tmpdir(), 'system-check-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
  const commit = () => {
    git('add', '.')
    git('commit', '--quiet', '-m', 'change')
  }
  write('package.json', JSON.stringify({ type: 'module', scripts: { test: scripts.test } }))
  write('.gitignore', 'node_modules\n')
  write('packages/a/package.json', '{"type":"module"}')
  write('packages/a/src/one.ts', 'export const one = 1\n')
  write('docs/guide.md', 'green\n')
  write('docs/unread.md', 'green\n')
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
  for (const name of ['tests.ts', 'check-tests.ts']) {
    mkdirSync(join(root, 'scripts'), { recursive: true })
    copyFileSync(join(system, 'scripts', name), join(root, 'scripts', name))
  }
  git('init', '--quiet')
  commit()
  const base = git('rev-parse', 'HEAD').trim()
  // `dev` went on with a source that this change does not have.
  write('packages/a/src/later.ts', '')
  commit()
  const later = git('rev-parse', 'HEAD').trim()

  const part = scripts.check!.split(' && ').at(-1)!
  const { NODE_TEST_CONTEXT: _, NODE_DISABLE_COMPILE_CACHE: _off, ...env } = process.env
  /** What the last part of the Check ran and said of it, after `change` of the base. */
  const after = (change: () => void, dev = later) => {
    git('reset', '--quiet', '--hard', base)
    git('clean', '--quiet', '-fd')
    git('update-ref', 'refs/remotes/origin/dev', dev)
    change()
    const { status, stdout, stderr } = spawnSync('bash', ['-c', part], { cwd: root, env, encoding: 'utf8', timeout: 120_000 })
    const lines = stdout.trimEnd().split('\n')
    // A Check keeps the end of a long output.
    assert.match(lines.at(-1)!, /^tests: /, `the last line, after the output of the tests: ${stdout}${stderr}`)
    assert.equal(lines.at(-1), lines[0], 'the line before the tests and the one after them')
    return { status, ran: [...stdout.matchAll(/ran (\w+)/g)].map(([, name]) => name).sort(), said: lines.at(-1)!, output: stdout + stderr }
  }
  const document = () => write('docs/guide.md', 'changed\n')

  const chosen = after(() => {
    document()
    commit()
    write('docs/new.md', '')
    rmSync(join(root, 'docs/unread.md'))
  })
  assert.deepEqual([chosen.status, chosen.ran], [0, ['guide']], chosen.output)
  assert.equal(chosen.said, 'tests: a choice, 1 of 3 test files: only documents differ from the common ancestor with origin/dev')
  assert.ok(chosen.output.includes(join(root, 'node_modules')), `the compile cache is that of \`pnpm test\`: ${chosen.output}`)
  const red = after(() => write('docs/guide.md', 'red\n'))
  assert.deepEqual([red.status, red.ran], [1, ['guide']], `a chosen test that fails: ${red.output}`)
  assert.match(red.said, /^tests: a choice, /)
  const killed = after(() => write('docs/guide.md', 'killed\n'))
  assert.equal(killed.status, 1, `a signal ends the run of the tests: ${killed.output}`)
  assert.match(killed.said, /^tests: a choice, /)

  const every: [string, RegExp, () => void][] = [
    [
      'one other file differs',
      /: packages\/a\/src\/new\.ts differs/,
      () => {
        document()
        write('packages/a/src/new.ts', '')
      },
    ],
    [
      'a source is renamed to a document',
      /: packages\/a\/src\/one\.ts differs/,
      () => {
        document()
        git('mv', 'packages/a/src/one.ts', 'docs/one.md')
        commit()
      },
    ],
    [
      'a source is deleted',
      /: packages\/a\/src\/one\.ts differs/,
      () => {
        document()
        rmSync(join(root, 'packages/a/src/one.ts'))
      },
    ],
    ['nothing differs', /: nothing differs/, () => {}],
    [
      'origin/dev is missing',
      /: the choice failed: .*origin\/dev/,
      () => {
        document()
        git('update-ref', '-d', 'refs/remotes/origin/dev')
      },
    ],
    ['the choice is empty', /: no test file reaches/, () => write('docs/unread.md', 'changed\n')],
  ]
  for (const [name, why, change] of every) {
    const { status, ran, said, output } = after(change)
    assert.deepEqual([status, ran], [0, ['guide', 'one', 'two']], `${name}: ${output}`)
    assert.match(said, /^tests: every test: /, name)
    assert.match(said, why, name)
  }
  const redAmong = after(() => {
    write('docs/guide.md', 'red\n')
    write('packages/a/src/new.ts', '')
  })
  assert.deepEqual([redAmong.status, redAmong.ran], [1, ['guide', 'one', 'two']], `a test that fails among every test: ${redAmong.output}`)
  assert.match(redAmong.said, /^tests: every test: /)

  // The script of the choice does not even load.
  git('reset', '--quiet', '--hard', base)
  write('scripts/tests.ts', 'throw new Error("broken")\n')
  commit()
  const broken = git('rev-parse', 'HEAD').trim()
  const failed = after(() => {
    git('reset', '--quiet', '--hard', broken)
    document()
  }, broken)
  assert.deepEqual([failed.status, failed.ran], [0, ['guide', 'one', 'two']], failed.output)
  assert.match(failed.said, /^tests: every test: the choice failed: broken$/)
})
