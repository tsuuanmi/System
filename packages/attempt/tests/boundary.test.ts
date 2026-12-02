/**
 * @system/attempt is the layer below the Runtimes and the verifiers (ADR-0017): the web Runtime and the verifiers run an attempt through it and
 * do not depend on the CLI agents' row, and it depends on nothing above the work layer.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const packages = join(import.meta.dirname, '..', '..')
const manifest = (name: string) => JSON.parse(readFileSync(join(packages, name, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []))

for (const name of ['runtime-web', 'verifiers']) {
  test(`${name} depends on @system/attempt and not on @system/runtime-cli`, () => {
    const dependencies = Object.keys(manifest(name).dependencies ?? {})
    assert.ok(dependencies.includes('@system/attempt'))
    assert.ok(!dependencies.includes('@system/runtime-cli'))
    for (const file of sources(join(packages, name, 'src'))) assert.doesNotMatch(readFileSync(file, 'utf8'), /@system\/runtime-cli/, file)
  })
}

test('@system/attempt depends only on the layers below it (artifacts, git, work) and the DSH subprocess types', () => {
  assert.deepEqual(Object.keys(manifest('attempt').dependencies ?? {}).sort(), ['@deepseek-ai/dsh-subprocess', '@system/artifacts', '@system/git', '@system/work'])
  for (const file of sources(join(packages, 'attempt', 'src'))) assert.doesNotMatch(readFileSync(file, 'utf8'), /from '(@system\/(runtime-cli|verifiers|host|runtime-web)|\.\.\/\.\.\/)/, file)
})
