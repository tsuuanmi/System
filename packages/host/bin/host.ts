#!/usr/bin/env node
/**
 * Start a Host from this checkout: `pnpm host <command>`.
 *
 * The Host is a Cordis application. This launcher hands the Profile, `cordis.yml` beside this package's manifest, to DSH's
 * boot library, which mounts the rows the file lists and nothing else. No DSH launcher, profile directory or bundle is
 * involved, so a boot writes only what the rows themselves store.
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { boot, loadOptionalPatches } from '@deepseek-ai/dsh-app-boot'
import { readiness, type LoaderView } from '../src/index.ts'

const NAME = 'host'
const USAGE = 'usage: host check    boot the Profile, print the state of every row as JSON, and exit\n'
const PROFILE = resolve(import.meta.dirname, '..', 'cordis.yml')

/** `SYSTEM_HOME`, or `~/.system`. Never DSH's default home, which another DSH installation may own. */
function hostHome(): string {
  return process.env.SYSTEM_HOME ? resolve(process.env.SYSTEM_HOME) : join(homedir(), '.system')
}

const args = process.argv.slice(2)
if (args.length !== 1 || args[0] !== 'check') {
  process.stderr.write(USAGE)
  process.exit(2)
}

const home = hostHome()
mkdirSync(home, { recursive: true, mode: 0o700 })
// DSH's plugins place their files with `dshHomePath`, which reads this variable.
process.env.DSH_HOME = home

// The operator's own layer over the Profile. A file that is present and cannot be applied stops the boot.
const overrides = loadOptionalPatches(NAME, join(home, 'cordis.patch.yml')) ?? []
const ctx = await boot(NAME, PROFILE, overrides)
const report = readiness(ctx.get('loader') as LoaderView | undefined)
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
await ctx.fiber.dispose()
process.exit(report.ready ? 0 : 1)
