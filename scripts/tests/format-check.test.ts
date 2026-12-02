/**
 * The `format` check (`corepack pnpm format:check`, biome.json): it fails on an unformatted file of an included path, naming the file,
 * and passes on a formatted one. Runs the package.json script's own command on a throwaway project with the repository's biome.json,
 * so nothing in the repository is touched and the check is shown to catch the one thing it exists for.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'

const script = (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }).scripts['format:check']
let dir: string

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'format-check-'))
  copyFileSync('biome.json', join(dir, 'biome.json'))
  writeFileSync(join(dir, '.gitignore'), 'lib/\n') // vcs.useIgnoreFile needs one
  mkdirSync(join(dir, 'packages', 'x'), { recursive: true })
})
after(() => rmSync(dir, { recursive: true, force: true }))

// The script is `biome <command>`; run it with the repository's pinned Biome.
const check = () => {
  assert.match(script ?? '', /^biome /, 'package.json has a format:check script that runs biome')
  const bin = resolve('node_modules/.bin')
  return spawnSync('/bin/sh', ['-c', script!], { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', PATH: `${bin}:${process.env.PATH}` } })
}

test('format:check passes on a formatted file of an included path', () => {
  writeFileSync(join(dir, 'packages', 'x', 'ok.ts'), "export const a = 'b'\n")
  const r = check()
  assert.equal(r.status, 0, r.stdout + r.stderr)
})

test('format:check fails on an unformatted file, naming it', () => {
  writeFileSync(join(dir, 'packages', 'x', 'bad.ts'), 'export const a = "b";\n')
  const r = check()
  assert.notEqual(r.status, 0)
  assert.match(r.stdout + r.stderr, /bad\.ts/)
})

test('a file outside the included paths is not checked', () => {
  rmSync(join(dir, 'packages', 'x', 'bad.ts'))
  mkdirSync(join(dir, 'docs'), { recursive: true })
  writeFileSync(join(dir, 'docs', 'loose.ts'), 'export const a = "b";\n')
  assert.equal(check().status, 0)
})
