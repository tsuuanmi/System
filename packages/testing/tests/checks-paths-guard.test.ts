/**
 * Item i-35 (RES-0048): the `paths` of `upgrade` and `typecheck` in .system/checks.yaml must not miss a file.
 *
 * (a) `upgrade` rehearses the update path, which reads stored records, so every file under packages/*\/src that defines a stored schema must select it.
 * With the TypeScript compiler API the test finds the value expressions passed to `domainTable(...)` and `registerKind({...})` and follows them through
 * identifiers (across packages, to the source), spreads, property accesses and a callback parameter's receiver (`Object.values(RECORDS).map((r) => ...)`),
 * never into function bodies. The file of the call and the file of every declaration reached are the files that define the schema. Each must be selected
 * by `upgrade` on `merge_group` (the verifier's own `checkSelected`), or be listed with a reason in checks-paths-exemptions.json, which may only shrink.
 * Not found: a stored shape built by a helper other than zod and the kind specs (today there is none).
 * (b) `typecheck` must select every file tsconfig.json includes.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkSelected } from '@system/work/contract'
import ts from 'typescript'
import { parse } from 'yaml'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..', '..')
const checks = (
  parse(readFileSync(join(root, '.system/checks.yaml'), 'utf8')) as {
    checks: { name: string; paths?: string[]; on?: ('merge_group' | 'pull_request' | 'release')[] }[]
  }
).checks
const named = (name: string) => {
  const check = checks.find((c) => c.name === name)
  assert.ok(check, `check ${name} exists`)
  return check
}
const exemptions = JSON.parse(readFileSync(join(here, 'checks-paths-exemptions.json'), 'utf8')) as Record<string, string>

const config = ts.parseJsonConfigFileContent(ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, root)
const rel = (file: string): string => relative(root, file).split('\\').join('/')

const options = config.options
const host = ts.createCompilerHost(options)
// `@system/<pkg>[/<sub>]` resolves to the source (the package exports point at lib/, which is built output).
host.resolveModuleNames = (names, containing) =>
  names.map((name) => {
    const m = /^@system\/([^/]+)(?:\/(.+))?$/.exec(name)
    const src = m && join(root, 'packages', m[1]!, 'src', `${m[2] ?? 'index'}.ts`)
    if (src && existsSync(src)) return { resolvedFileName: src, extension: ts.Extension.Ts }
    return ts.resolveModuleName(name, containing, options, host).resolvedModule
  })

const sources = config.fileNames.filter((f) => /\/packages\/[^/]+\/src\//.test(f))
const program = ts.createProgram(sources, options, host)
const checker = program.getTypeChecker()

const calleeName = (call: ts.CallExpression): string | undefined =>
  ts.isIdentifier(call.expression) ? call.expression.text : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined

/** The source files (under packages/*\/src) that define the stored schema behind the arguments of every `domainTable`/`registerKind` call. */
function schemaFiles(): Set<string> {
  const files = new Set<string>()
  const seen = new Set<ts.Node>()
  const add = (node: ts.Node): void => {
    const file = rel(node.getSourceFile().fileName)
    if (/^packages\/[^/]+\/src\//.test(file)) files.add(file)
  }
  const visit = (node: ts.Node): void => {
    if (seen.has(node)) return
    seen.add(node)
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return
    add(node)
    if (ts.isIdentifier(node)) return identifier(node)
    if (ts.isPropertyAccessExpression(node)) {
      visit(node.expression)
      for (const d of checker.getSymbolAtLocation(node.name)?.declarations ?? []) visit(d)
      return
    }
    if (ts.isCallExpression(node)) {
      if (ts.isPropertyAccessExpression(node.expression)) visit(node.expression.expression)
      for (const a of node.arguments) visit(a)
      return
    }
    if (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) return void (node.initializer && visit(node.initializer))
    if (ts.isShorthandPropertyAssignment(node)) return identifier(node.name)
    if (ts.isParameter(node)) return parameter(node)
    ts.forEachChild(node, visit)
  }
  const identifier = (id: ts.Identifier): void => {
    let symbol = checker.getSymbolAtLocation(id)
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
    for (const d of symbol?.declarations ?? []) visit(d)
  }
  const parameter = (p: ts.ParameterDeclaration): void => {
    const fn = p.parent
    if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
      const call = fn.parent
      if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)) visit(call.expression.expression)
    }
  }
  const scan = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = calleeName(node)
      if (name === 'domainTable' || name === 'registerKind') for (const a of node.arguments) visit(a)
    }
    ts.forEachChild(node, scan)
  }
  for (const file of program.getSourceFiles()) if (sources.includes(file.fileName)) scan(file)
  return files
}

const stored = schemaFiles()
const uncovered = (): string[] => [...stored].filter((f) => !checkSelected({ ...named('upgrade'), paths: named('upgrade').paths }, [f], 'merge_group')).sort()

test('every file that defines a stored schema is selected by upgrade or exempted with a reason', () => {
  assert.ok(stored.size > 10, `found the stored schemas (${stored.size} files)`)
  const missing = uncovered().filter((f) => !(f in exemptions))
  assert.deepEqual(
    missing,
    [],
    `add to the upgrade paths of .system/checks.yaml, or exempt with a reason in checks-paths-exemptions.json: ${missing.join(', ')}`,
  )
  for (const [file, reason] of Object.entries(exemptions)) assert.ok(reason.trim().length > 0, `${file} has a reason`)
})

test('an exemption that no longer applies fails', () => {
  const stillUncovered = new Set(uncovered())
  for (const file of Object.keys(exemptions)) {
    assert.ok(stored.has(file), `${file} no longer defines a stored schema: remove it from checks-paths-exemptions.json`)
    assert.ok(stillUncovered.has(file), `${file} is selected by upgrade now: remove it from checks-paths-exemptions.json`)
  }
})

test('every file tsconfig.json includes is selected by typecheck', () => {
  const files = config.fileNames.map(rel)
  assert.ok(files.length > 100)
  const missing = files.filter((f) => !checkSelected(named('typecheck'), [f]))
  assert.deepEqual(missing, [], `typecheck paths miss: ${missing.join(', ')}`)
})
