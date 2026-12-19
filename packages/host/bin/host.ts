#!/usr/bin/env node
/**
 * Start a Host from this checkout: `pnpm host <arguments>`.
 *
 * Creates the DSH profile `system` under the Host home on first use, then boots it with DSH's own launcher, so every
 * launcher option (`--patch <file>`, `--dump-config`) works unchanged.
 *
 * Ported from System v1 (tsuuanmi/system-version-1 at c6276472): the profile from packages/install/src/init.ts, the
 * launch from packages/cli/src/bin.ts.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'

const PROFILE = 'system'
const bundle = resolve(import.meta.dirname, '..')
const root = resolve(bundle, '..', '..')

/** `SYSTEM_HOME`, or the user's data directory. Never DSH's default home, which another DSH installation may own. */
function hostHome(): string {
  if (process.env.SYSTEM_HOME) return resolve(process.env.SYSTEM_HOME)
  return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'system')
}

const home = hostHome()
// `dsh plugin` runs the `pnpm` it finds on PATH: the workspace's pinned one comes first.
const env = { ...process.env, DSH_HOME: home, PATH: `${join(root, 'node_modules', '.bin')}${delimiter}${process.env.PATH ?? ''}` }
const require = createRequire(join(bundle, 'package.json'))
const dshBin = join(dirname(require.resolve('@deepseek-ai/dsh/package.json')), 'lib', 'bin.js')

/** Runs DSH's launcher. `stdout: 'stderr'` keeps this launcher's stdout for the Host's own output. */
function dsh(args: string[], stdout: 'inherit' | 'stderr' = 'inherit'): number {
  const result = spawnSync(process.execPath, [dshBin, ...args], { env, stdio: ['inherit', stdout === 'stderr' ? 2 : 'inherit', 'inherit'] })
  if (result.error) throw result.error
  return result.status ?? 1
}

/** The profile names one bundle, this package, by a link to the checkout. Returns true when the manifest was written. */
function writeProfile(profileDir: string): boolean {
  const manifestPath = join(profileDir, 'package.json')
  const manifest = `${JSON.stringify(
    {
      name: `dsh-profile-${PROFILE}`,
      private: true,
      dependencies: { '@system/host': `link:${bundle}` },
      dsh: { profile: { bundles: ['@system/host'] } },
    },
    null,
    2,
  )}\n`
  mkdirSync(profileDir, { recursive: true, mode: 0o700 })
  // The operator's patch layer is created once and never overwritten. DSH refuses an empty file, so it holds a list.
  const patchPath = join(profileDir, 'cordis.patch.yml')
  if (!existsSync(patchPath)) writeFileSync(patchPath, '# Operator overrides for the system profile.\n[]\n')
  if (existsSync(manifestPath) && readFileSync(manifestPath, 'utf8') === manifest) return false
  writeFileSync(manifestPath, manifest)
  return true
}

const profileDir = join(home, 'profiles', PROFILE)
if (writeProfile(profileDir) || !existsSync(join(profileDir, 'node_modules', '@system', 'host'))) {
  const status = dsh(['plugin', '--profile', PROFILE, 'install'], 'stderr')
  if (status !== 0) {
    process.stderr.write(`host: dsh plugin install failed with status ${status} in ${profileDir}\n`)
    process.exit(status)
  }
}
process.exit(dsh(['--profile', PROFILE, ...process.argv.slice(2)]))
