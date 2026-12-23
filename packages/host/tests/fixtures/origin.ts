/** A scratch origin whose commits are fake releases (`release/`), for the tests of `host update` and `install.sh`. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const GIT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }

export function git(dir: string, ...args: string[]): string {
  const run = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT } })
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

let counter = 0
/** A new commit on the origin's `main`: the fake release, plus the marker files asked for. */
export function commit(origin: string, ...markers: string[]): string {
  for (const name of readdirSync(origin)) if (name !== '.git') rmSync(join(origin, name), { recursive: true })
  cpSync(resolve(import.meta.dirname, 'release'), origin, { recursive: true })
  writeFileSync(join(origin, 'version'), String(++counter))
  for (const marker of markers) writeFileSync(join(origin, marker), '')
  const releaseModule = join(origin, 'packages', 'host', 'src', 'release.ts')
  if (markers.includes('missing-launcher-module')) rmSync(releaseModule)
  if (markers.includes('missing-launcher-export')) writeFileSync(releaseModule, 'export {}\n')
  if (markers.includes('throwing-launcher')) writeFileSync(releaseModule, 'export function launcherText() { throw new Error("no launcher") }\n')
  if (markers.includes('empty-launcher')) writeFileSync(releaseModule, 'export function launcherText() { return "" }\n')
  git(origin, 'add', '--all')
  git(origin, 'commit', '--quiet', '-m', `release ${counter}`)
  return git(origin, 'rev-parse', 'HEAD')
}
