/** Holds the imports of every package to the table of layers in `packages/README.md`, which is the one home of the rule. */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { SyntaxKind } from 'typescript/ast'
import { isExportDeclaration, isImportDeclaration, isImportTypeNode, isStringLiteralLikeNode } from 'typescript/ast/is'
import { API } from 'typescript/sync'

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
