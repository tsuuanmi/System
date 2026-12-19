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
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const PROFILE = 'system'
const bundle = resolve(import.meta.dirname, '..')

/** `SYSTEM_HOME`, or `~/.system`. Never DSH's default home, which another DSH installation may own. */
function hostHome(): string {
  return process.env.SYSTEM_HOME ? resolve(process.env.SYSTEM_HOME) : join(homedir(), '.system')
}

const home = hostHome()
const env = { ...process.env, DSH_HOME: home }
const require = createRequire(join(bundle, 'package.json'))
const dshBin = join(dirname(require.resolve('@deepseek-ai/dsh/package.json')), 'lib', 'bin.js')

/** Runs DSH's launcher with the Host home as its home. */
function dsh(args: string[]): number {
  const result = spawnSync(process.execPath, [dshBin, ...args], { env, stdio: 'inherit' })
  if (result.error) throw result.error
  return result.status ?? 1
}

/** Exit status when the home belongs to another checkout's Host. */
const REFUSED = 3

/** The bundle directory a profile manifest links, when it links one. */
function linkedBundle(manifestPath: string): string | undefined {
  try {
    const spec = (JSON.parse(readFileSync(manifestPath, 'utf8')) as { dependencies?: Record<string, string> }).dependencies?.['@system/host']
    return spec?.startsWith('link:') ? spec.slice('link:'.length) : undefined
  } catch {
    return undefined
  }
}

/**
 * The profile names one bundle, this package, and resolves it through a link to this checkout. The link is what
 * `dsh plugin install` would make from the manifest; making it here means a boot needs no package manager.
 *
 * A home whose profile links another checkout that still exists is refused: a boot from a second checkout, such as a
 * Worker's worktree, would otherwise repoint the operator's Host at that checkout's code.
 */
function writeProfile(profileDir: string): void {
  const manifestPath = join(profileDir, 'package.json')
  const owner = existsSync(manifestPath) ? linkedBundle(manifestPath) : undefined
  if (owner !== undefined && owner !== bundle && existsSync(owner)) {
    process.stderr.write(
      `host: ${home} is the home of the Host in ${owner}.\n` +
        `To try this checkout without touching it, set SYSTEM_HOME to another directory.\n` +
        `To run this checkout's Host there instead, delete ${manifestPath} first.\n`,
    )
    process.exit(REFUSED)
  }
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
  if (!existsSync(manifestPath) || readFileSync(manifestPath, 'utf8') !== manifest) writeFileSync(manifestPath, manifest)
  const link = join(profileDir, 'node_modules', '@system', 'host')
  if (!existsSync(link) || realpathSync(link) !== realpathSync(bundle)) {
    mkdirSync(dirname(link), { recursive: true })
    rmSync(link, { recursive: true, force: true })
    symlinkSync(bundle, link, 'dir')
  }
}

writeProfile(join(home, 'profiles', PROFILE))
process.exit(dsh(['--profile', PROFILE, ...process.argv.slice(2)]))
