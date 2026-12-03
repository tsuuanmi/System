/**
 * ADR-0025: the packages' layer table, enforced. A package depends only on packages of a lower layer, in its package.json and in
 * every import of its files, by name or by a relative path into another package; the one same-layer edge is listed in SAME_LAYER.
 * Tests may also use the shared stand-ins of @system/testing (packages/testing/support). Code that runs (not a test) declares in its
 * package.json every package it imports. A new package fails here until the ADR and this table give it a layer.
 * Imports are read with the TypeScript compiler's own preprocessor (static, dynamic and type imports), not a pattern.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve, sep } from 'node:path'
import { test } from 'node:test'

const ROOT = process.cwd()
const PACKAGES = join(ROOT, 'packages')
const ts = createRequire(join(ROOT, 'package.json'))('typescript') as typeof import('typescript')

/** The layer table of ADR-0025: a package may depend on the packages of a lower layer only. */
const LAYERS: Record<string, number> = {
  artifacts: 0,
  git: 0,
  'web-driver': 0,
  workflows: 0,
  work: 1,
  'host-protocol': 2,
  attempt: 2,
  'runtime-cli': 3,
  'runtime-web': 3,
  verifiers: 3,
  effects: 3,
  doctor: 3,
  bootstrap: 3,
  install: 3,
  'host-server': 4,
  mcp: 4,
  schedule: 4,
  cli: 5,
  bundle: 6,
  testing: 6,
}

/** Same-layer edges the ADR allows: the bundle loads the smoke suite's fake-workers plugin (ADR-0024 decision 3). */
const SAME_LAYER = new Set(['bundle -> testing'])

const allowed = (from: string, to: string): boolean => LAYERS[to]! < LAYERS[from]! || SAME_LAYER.has(`${from} -> ${to}`)

const packageNames = (): string[] =>
  readdirSync(PACKAGES)
    .filter((name) => existsSync(join(PACKAGES, name, 'package.json')))
    .sort()

const manifest = (name: string): { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } =>
  JSON.parse(readFileSync(join(PACKAGES, name, 'package.json'), 'utf8'))

const systemDeps = (deps: Record<string, string> | undefined): string[] =>
  Object.keys(deps ?? {})
    .filter((dep) => dep.startsWith('@system/'))
    .map((dep) => dep.slice('@system/'.length))

/** The source files of a package: TypeScript and plain JavaScript modules, not its build output, declarations or installed dependencies. */
function sourcesOf(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === 'lib') return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourcesOf(path)
    const declaration = entry.name.endsWith('.d.ts') || entry.name.endsWith('.d.mts')
    return !declaration && ['.ts', '.mts', '.mjs'].some((ext) => entry.name.endsWith(ext)) ? [path] : []
  })
}

/** Whether a file is a test (or test support): it may use @system/testing's stand-ins and need not declare what it imports. */
const isTest = (file: string): boolean =>
  relative(PACKAGES, file)
    .split(sep)
    .some((part) => part === 'tests' || part === 'smoke') || relative(PACKAGES, file).startsWith(`testing${sep}`)

/** The other package an import specifier reaches, if any: `@system/<name>/...` or a relative path into `packages/<name>/`. */
function targetOf(file: string, specifier: string): string | undefined {
  if (specifier.startsWith('@system/')) return specifier.slice('@system/'.length).split('/')[0]
  if (!specifier.startsWith('.')) return undefined
  const inside = relative(PACKAGES, resolve(file, '..', specifier))
  return inside.startsWith('..') ? undefined : inside.split(sep)[0]
}

test('every package has a layer in ADR-0025', () => {
  assert.deepEqual(
    packageNames().filter((name) => LAYERS[name] === undefined),
    [],
  )
  assert.deepEqual(
    Object.keys(LAYERS).filter((name) => !packageNames().includes(name)),
    [],
    'a layer for a package that no longer exists',
  )
})

test('package.json lists only packages of a lower layer', () => {
  const wrong = packageNames().flatMap((name) => {
    const { dependencies, devDependencies } = manifest(name)
    return [...systemDeps(dependencies), ...systemDeps(devDependencies)]
      .filter((dep) => dep !== name && !allowed(name, dep))
      .map((dep) => `${name} (${LAYERS[name]}) -> ${dep} (${LAYERS[dep]})`)
  })
  assert.deepEqual(wrong, [])
})

test('every import into another package reaches a lower layer, and code that runs declares it', () => {
  const upward: string[] = []
  const undeclared: string[] = []
  for (const name of packageNames()) {
    const { dependencies, devDependencies } = manifest(name)
    const declared = new Set([...systemDeps(dependencies), ...systemDeps(devDependencies)])
    for (const file of sourcesOf(join(PACKAGES, name))) {
      const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true)
      for (const { fileName: specifier } of importedFiles) {
        const target = targetOf(file, specifier)
        if (target === undefined || target === name) continue
        const where = `${relative(ROOT, file)} -> ${specifier}`
        if (isTest(file) && target === 'testing') continue
        if (LAYERS[target] === undefined || !allowed(name, target)) upward.push(`${where} (${name} ${LAYERS[name]} -> ${target} ${LAYERS[target]})`)
        else if (!isTest(file) && !declared.has(target)) undeclared.push(where)
      }
    }
  }
  assert.deepEqual(upward, [], 'an import reaches a package of the same or a higher layer')
  assert.deepEqual(undeclared, [], 'code imports a package its package.json does not list')
})
