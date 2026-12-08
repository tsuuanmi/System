/**
 * `system init`: the `system` DSH profile, the install's launcher, the Host's user unit and the Schedule units. It is the
 * body of what `bin.ts` of `@system/cli` used to hold; `bin.ts` parses the arguments, finds the code root and calls this.
 * Nothing here enables or starts a unit.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  checkoutEntry,
  installProfile,
  launcherText,
  linkItemSkill,
  scheduleUnits,
  schedulesDir,
  serviceMode,
  switchLink,
  syncScheduleUnits,
  unitPath,
  unitText,
} from '../bin/service.mjs'

/** Where the code runs from: `install` is the release (`<install>/current` for an install, the checkout otherwise), `entry` what units run. */
export interface InstallContext {
  repo: string
  install: string
  entry: string
  /** The DSH home of the Host. */
  home: string
}

export interface InitDeps extends InstallContext {
  /** The `--no-service` and other flags of `system init`. */
  args: string[]
  profile: string
  /** Run `dsh <args>` with this terminal; resolves its exit status. */
  dsh(args: string[]): Promise<number>
  /** `readSchedule` of `@system/schedule`, handed in: this package is below it in the layering. */
  readSchedule(file: string): { at: string[]; checkAt?: string }
}

/** The user units of each Schedule file under `<install>/schedules` (ADR-0020 decision 6): written when new or changed, removed when their file is gone, never enabled. Returns 1 when a file does not parse (said on stderr; its earlier units stay). */
function installSchedules(context: InstallContext, readSchedule: InitDeps['readSchedule'], unitDir: string): number {
  const dir = schedulesDir(process.env.SYSTEM_INSTALL || join(homedir(), '.system'))
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.yaml'))
        .sort()
    : []
  const schedules: { name: string; file: string; at: string[]; checkAt?: string }[] = []
  const keep: string[] = []
  let status = 0
  for (const file of files) {
    const name = basename(file, '.yaml')
    try {
      const { at, checkAt } = readSchedule(join(dir, file))
      schedules.push({ name, file: join(dir, file), at, checkAt })
    } catch (error) {
      keep.push(name)
      process.stderr.write(`system: ${(error as Error).message}\n`)
      status = 1
    }
  }
  const wanted = scheduleUnits({ node: process.execPath, entry: context.entry, home: context.home, path: process.env.PATH ?? '', schedules })
  const { written, removed } = syncScheduleUnits(unitDir, wanted, keep)
  for (const file of written) process.stdout.write(`schedule unit written: ${join(unitDir, file)}\n`)
  for (const file of removed) process.stdout.write(`schedule unit removed: ${join(unitDir, file)}\n`)
  if (written.length) process.stdout.write('to run a Schedule: systemctl --user enable --now system-schedule-<name>.timer\n')
  return status
}

/** The Host's user unit (default home only), or why there is none; never enabled or started here. Returns the status of the Schedule units. */
function installService(deps: InitDeps): number {
  const { home, args, repo, entry } = deps
  const mode = serviceMode({ home, homedir: homedir(), platform: process.platform, args, env: process.env })
  if (mode === 'skip') return 0
  if (mode === 'foreground') {
    process.stdout.write(`no service for ${home} (only ~/.dsh gets one): run \`system host\` in the foreground, with DSH_HOME=${home}\n`)
    return 0
  }
  const unit = unitPath(homedir())
  mkdirSync(dirname(unit), { recursive: true })
  // An install's profile file (`~/.system/profile.yml`: the Accounts and Effects of this machine) is the Host's patch.
  const profile = installProfile(repo, existsSync)
  writeFileSync(
    unit,
    unitText({ node: process.execPath, entry, home, path: process.env.PATH ?? '', patch: profile && existsSync(profile) ? profile : undefined }),
  )
  process.stdout.write(`service unit written: ${unit}\n`)
  const status = installSchedules(deps, deps.readSchedule, dirname(unit))
  for (const [command, ...rest] of [
    ['systemctl', '--user', 'daemon-reload'],
    ['loginctl', 'enable-linger', userInfo().username],
  ] as [string, ...string[]][]) {
    const ran = spawnSync(command, rest, { stdio: 'inherit' })
    if (ran.error || ran.status !== 0)
      process.stderr.write(`system: \`${[command, ...rest].join(' ')}\` failed${ran.error ? `: ${ran.error.message}` : ` with status ${ran.status}`}\n`)
  }
  process.stdout.write('to run the Host as a service: systemctl --user enable --now system\n')
  return status
}

/** The install's launcher (lay-2), for a release of an install; a checkout runs its own entry. */
function installLauncher(repo: string, entry: string): void {
  if (entry === checkoutEntry(repo)) return
  mkdirSync(dirname(entry), { recursive: true })
  writeFileSync(entry, launcherText(), { mode: 0o755 })
  chmodSync(entry, 0o755)
  process.stdout.write(`launcher written: ${entry} (link it as \`system\` on PATH)\n`)
}

/** The skill `item-line` in the user's skills (ADR-0029 decision 5), for an install; a checkout has no `current`. */
function installSkill(install: string): void {
  if (basename(install) === 'current') install = dirname(install)
  else if (!existsSync(join(install, 'current'))) return
  const log = (line: string) => process.stderr.write(`system: ${line}\n`)
  try {
    linkItemSkill({
      install,
      home: process.env.HOME,
      readlink: (path) => {
        try {
          return readlinkSync(path)
        } catch {
          return undefined
        }
      },
      exists: existsSync,
      switchLink,
      mkdir: (path) => {
        mkdirSync(path, { recursive: true })
      },
      log,
    })
  } catch (error) {
    log(`skill item-line was not linked: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** `system init [--no-service]`. Resolves the exit status; throws an Error whose message `bin.ts` prints when `dsh plugin install` fails. */
export async function initInstall(deps: InitDeps): Promise<number> {
  const { install, home, profile } = deps
  const profileDir = join(home, 'profiles', profile)
  const manifestPath = join(profileDir, 'package.json')
  const current = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as { dependencies?: object; dsh?: { profile?: object } }) : {}
  // The bundle list is exactly the System bundle; other manifest fields are kept.
  const manifest = {
    ...current,
    name: `dsh-profile-${profile}`,
    private: true,
    dependencies: { ...current.dependencies, '@system/bundle': `link:${join(install, 'packages', 'bundle')}` },
    dsh: { ...current.dsh, profile: { ...current.dsh?.profile, bundles: ['@system/bundle'] } },
  }
  mkdirSync(profileDir, { recursive: true, mode: 0o700 })
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  try {
    // The operator's patch layer is created once and never overwritten.
    writeFileSync(join(profileDir, 'cordis.patch.yml'), '# Operator overrides for the system profile.\n[]\n', { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const status = await deps.dsh(['plugin', '--profile', profile, 'install'])
  if (status !== 0) throw new Error(`dsh plugin install failed with status ${status}`)
  process.stdout.write(`profile ready: ${profileDir}\n`)
  installLauncher(deps.repo, deps.entry)
  installSkill(install)
  return installService(deps)
}
