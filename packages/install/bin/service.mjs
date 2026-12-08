// What `system` decides before it runs DSH: which Node to use, and whether
// `system init` installs the systemd user unit. Plain JavaScript that needs no
// build, so it also runs under the Node it replaces.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

/**
 * The `system` entry a package.json declares: its `bin` field (npm's standard), a string or `{ system }`, resolved against the
 * package directory. A text that is not JSON, or has no such field, has none.
 */
export function binField(manifest, dir) {
  try {
    const bin = JSON.parse(manifest)?.bin
    const path = typeof bin === 'string' ? bin : bin?.system
    return typeof path === 'string' ? join(dir, path) : undefined
  } catch {
    return undefined
  }
}

const readText = (path) => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/** The entry of the System code at `root` (a checkout or a release): the `bin` field of `packages/cli/package.json`, whose file must exist; else undefined. */
export function cliEntry(root, exists = existsSync, read = readText) {
  const dir = join(root, 'packages', 'cli')
  const text = read(join(dir, 'package.json'))
  const entry = text === undefined ? undefined : binField(text, dir)
  return entry !== undefined && exists(entry) ? entry : undefined
}

export const MIN_NODE = '24.9.0'

const parse = (version) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number)
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** Whether `current` (such as `process.versions.node`) will do, else the newest installed Node 24 that will; `installed` are directory names like `v24.21.0`. */
export function nodeChoice(current, installed) {
  const min = parse(MIN_NODE)
  if (compare(parse(current), min) >= 0) return { use: 'current' }
  const best = installed
    .map((name) => ({ name, v: parse(name) }))
    .filter((c) => c.v && c.v[0] === 24 && compare(c.v, min) >= 0)
    .sort((a, b) => compare(b.v, a.v))[0]
  return best ? { use: 'other', version: best.name } : { use: 'none' }
}

/** The exit status of a Host that stopped to run new code (EX_TEMPFAIL): the same as `UPGRADE_EXIT` in packages/host-protocol, which a test holds equal. */
export const UPGRADE_EXIT = 75

/** The options of `dsh` that take a value (`dsh --help`); the others stand alone. */
const VALUE_OPTIONS = ['--profile', '--patch', '--from-default-profile']

/** Whether the command is `host`: the first argument that is not a global option of dsh nor the value of one. */
export function hostCommand(args) {
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith('-')) return args[i] === 'host'
    if (VALUE_OPTIONS.includes(args[i])) i++
  }
  return false
}

export const unitPath = (homedir) => join(homedir, '.config', 'systemd', 'user', 'system.service')

/** One word of a unit line: systemd expands `%` and `$`, and splits on spaces unless quoted. */
function word(text) {
  const escaped = text.replace(/\\/g, '\\\\').replace(/%/g, '%%').replace(/\$/g, '$$$$')
  return /[\s"']/.test(text) ? `"${escaped.replace(/"/g, '\\"')}"` : escaped
}

/** Unquote and unescape the `ExecStart=` words of a systemd unit and return the `--patch` overlay paths in order. */
export function unitOverlays(text) {
  const line = /^ExecStart=(.*)$/m.exec(text)?.[1]
  if (!line) return []
  const words = []
  let current = ''
  let inWord = false
  let quote = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === quote) {
        quote = ''
        continue
      }
      if (quote === '"' && ch === '\\' && i + 1 < line.length) {
        current += line[++i]
        continue
      }
    } else {
      if (/\s/.test(ch)) {
        if (inWord) {
          words.push(current)
          current = ''
          inWord = false
        }
        continue
      }
      inWord = true
      if (ch === '"' || ch === "'") {
        quote = ch
        continue
      }
      if (ch === '\\' && i + 1 < line.length) {
        current += line[++i]
        continue
      }
    }
    if ((ch === '%' || ch === '$') && line[i + 1] === ch) i++
    current += ch
  }
  if (inWord) words.push(current)
  const overlays = []
  for (let i = 0; i < words.length; i++) {
    if (words[i] === '--patch' && i + 1 < words.length) overlays.push(words[++i])
    else if (words[i].startsWith('--patch=')) overlays.push(words[i].slice('--patch='.length))
  }
  return overlays
}

/**
 * The code a Host runs and watches: for a release under `<install>/releases/<commit>`
 * (`system update`), the install's `current` link, so a switch of that link is new code;
 * for a checkout, the checkout itself.
 */
export function installRoot(repo, exists) {
  const install = dirname(dirname(repo))
  return basename(dirname(repo)) === 'releases' && exists(join(install, 'current')) ? join(install, 'current') : repo
}

/**
 * The entry a unit runs (lay-2): `<install>/bin/system`, the launcher the install owns, for a release of an install; for a checkout,
 * its own entry (the `bin` field of its `packages/cli/package.json`). A unit runs it as `node <entry>`, so it need not be executable.
 */
export function installEntry(repo, exists, read = readText) {
  return installRoot(repo, exists) === repo ? checkoutEntry(repo, read) : join(dirname(dirname(repo)), 'bin', 'system')
}

/** The entry of a checkout: the path its `bin` field names (the file is there once built). */
export function checkoutEntry(repo, read = readText) {
  const dir = join(repo, 'packages', 'cli')
  const text = read(join(dir, 'package.json'))
  return (text === undefined ? undefined : binField(text, dir)) ?? join(dir, 'lib', 'bin.js')
}

/**
 * The entry of the release directory `release` (lay-3): the `bin` field of its `packages/cli/package.json`, whose file must exist. A release without
 * it (one from before ADR-0024) is refused with an error that names it: only a release two or more back lacks the field.
 * The one function that runs a release by path; `exists` is the file test, `read` returns a file's text or undefined.
 */
export function releaseEntry(release, exists, read = readText) {
  const declared = cliEntry(release, exists, read)
  if (declared === undefined)
    throw new Error(
      `the release ${release} declares no \`bin\` entry of \`system\` in packages/cli/package.json (or its file is not built): it is from before ADR-0024, so install it through a release that has one`,
    )
  return declared
}

/** The Workflow file `name` of a release (lay-3): `packages/workflows/<name>`. */
export function releaseWorkflow(release, name) {
  return join(release, 'packages', 'workflows', name)
}

/** Atomically replace `link` with a symlink to `target`, using a per-call temporary name so nothing beside it (such as `*.new`) is touched. */
export function switchLink(link, target) {
  const tmp = `${link}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  symlinkSync(target, tmp)
  try {
    renameSync(tmp, link)
  } finally {
    rmSync(tmp, { force: true })
  }
}

/**
 * The skill `item-line` in the user's skills (ADR-0029 decision 5): `<home>/.claude/skills/item-line` is a link to
 * `<install>/current/.agents/skills/item-line`, through `current` so it follows every switch and revert. Written only when nothing is
 * there or a link into the install is; anything else is left as it is with one log line. The skills directory is made when missing.
 */
export function linkItemSkill({ install, home, readlink, exists, switchLink, mkdir, log }) {
  if (!home) return
  const installRoot = resolve(install)
  const link = join(home, '.claude', 'skills', 'item-line')
  const target = join(installRoot, 'current', '.agents', 'skills', 'item-line')
  const present = readlink(link)
  const resolvedPresent = present === undefined ? undefined : resolve(dirname(link), present)
  if (resolvedPresent === target) return
  // Only nothing, or a link into this install, is ours to write; a directory or another link is the user's.
  const ours = resolvedPresent !== undefined && resolvedPresent.startsWith(installRoot === sep ? sep : `${installRoot}${sep}`)
  if (resolvedPresent === undefined ? exists(link) : !ours) {
    log(`${link} is not a link into ${installRoot}; left as it is, so the skill item-line is not linked`)
    return
  }
  mkdir(dirname(link))
  switchLink(link, target)
}

/**
 * The text of `<install>/bin/system` (lay-2): runs the entry `current` declares (the `bin` field of its `packages/cli/package.json`) with
 * the same arguments and exit status; a signal it gets goes to that child. It runs the entry as `node <entry>`, so the entry needs no
 * executable bit.
 */
export function launcherText() {
  return `#!/usr/bin/env node
// Written by \`system update\` and \`system init\`: the install's entry. It follows the \`current\` link, so a switch of it is new code.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const current = join(dirname(dirname(fileURLToPath(import.meta.url))), 'current')
const entry = (() => {
  try {
    const bin = JSON.parse(readFileSync(join(current, 'packages', 'cli', 'package.json'), 'utf8')).bin
    const path = typeof bin === 'string' ? bin : bin?.system
    return typeof path === 'string' ? join(current, 'packages', 'cli', path) : undefined
  } catch { return undefined }
})()
if (!entry || !existsSync(entry)) {
  process.stderr.write(\`system: no release with a \\\`bin\\\` entry is current under \${current}: run \\\`system update\\\`\\n\`)
  process.exit(1)
}
const child = spawn(process.execPath, [entry, ...process.argv.slice(2)], { stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))
child.on('error', (error) => { process.stderr.write(\`system: \${error.message}\\n\`); process.exit(127) })
child.on('exit', (code, signal) => {
  if (signal) { process.removeAllListeners(signal); process.kill(process.pid, signal) } else process.exit(code ?? 1)
})
`
}

/**
 * The install's profile file (`<install>/profile.yml`, beside `releases/` and `current`) for the release
 * directory `repo`, or undefined for a checkout. The one place that path is decided: the entry `system` (the
 * unit's patch) asks here.
 */
export function installProfile(repo, exists) {
  const install = installRoot(repo, exists)
  return install === repo ? undefined : join(dirname(install), 'profile.yml')
}

/** The `system.service` text: a plain user unit running `system host` (with the install's profile as a patch, if any), with no socket activation. */
export function unitText({ node, entry, home, path, patch }) {
  return `[Unit]
Description=System Host: the one process that owns this home's Work
StartLimitIntervalSec=300
StartLimitBurst=10

[Service]
ExecStart=${word(node)} ${word(entry)}${patch ? ` --patch ${word(patch)}` : ''} host
Environment=${word(`DSH_HOME=${home}`)}
Environment=${word(`PATH=${path}`)}
Restart=on-failure
RestartForceExitStatus=75
RestartSec=5

[Install]
WantedBy=default.target
`
}

/** How many times a Host that fails after an upgrade is started again, and the first wait (doubled each time). */
export const UPGRADE_RETRIES = 3
const RETRY_MS = 2000

/**
 * `system host --supervise`: run the Host with `run` (it resolves the exit status), and again after
 * `UPGRADE_EXIT`. The code it then starts may still be half built, so a failure that follows an upgrade is
 * tried again `UPGRADE_RETRIES` times, waiting 2, 4 and 8 s; a later upgrade starts the count again. Any
 * other status ends the supervisor with it, as does a stop asked of the supervisor itself (`stopped()`).
 */
export async function supervise({ run, stopped, log, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  let upgraded = false
  let tries = 0
  for (;;) {
    const code = await run()
    if (stopped()) return code
    if (code === UPGRADE_EXIT) {
      log('restarting: the Host stopped to upgrade to the code on disk')
      upgraded = true
      tries = 0
      continue
    }
    if (code === 0 || !upgraded) return code
    if (tries === UPGRADE_RETRIES) {
      log(`the Host exited ${code} after the upgrade ${UPGRADE_RETRIES + 1} times; gave up`)
      return code
    }
    const ms = RETRY_MS * 2 ** tries++
    log(`the Host exited ${code} after the upgrade; trying again in ${ms / 1000} s (${tries} of ${UPGRADE_RETRIES})`)
    await wait(ms)
  }
}

/**
 * What `system init` does about the service: `install` the unit (the default
 * home on Linux), `skip` it (asked not to, or not Linux), or `foreground` (any
 * other home runs `system host` by hand).
 */
export function serviceMode({ home, homedir, platform, args, env }) {
  if (args.includes('--no-service') || env.SYSTEM_NO_SERVICE === '1') return 'skip'
  if (platform !== 'linux') return 'skip'
  return home.replace(/\/+$/, '') === join(homedir, '.dsh') ? 'install' : 'foreground'
}

/** The Schedule files' directory of an install (`~/.system/schedules`, or under `SYSTEM_INSTALL`). */
export const schedulesDir = (installBase) => join(installBase, 'schedules')

const scheduleUnit = (name, kind) => `system-schedule-${name}.${kind}`

/** The `system-schedule-<name>.service` text (ADR-0020 decision 6): one pass of the install's `system items carry --schedule <file>`. */
export function scheduleServiceText({ name, node, entry, home, path, file }) {
  return `[Unit]
Description=${`System Scheduled session: Schedule ${name}`}

[Service]
Type=oneshot
Environment=${word(`DSH_HOME=${home}`)}
Environment=${word(`PATH=${path}`)}
ExecStart=${word(node)} ${word(entry)} items carry --schedule ${word(file)}
`
}

/** The `system-schedule-<name>.timer` text: one `OnCalendar=` for each `at`; a start missed while the machine was off is not run late. */
export function scheduleTimerText({ name, at }) {
  return `[Unit]
Description=${`System Scheduled session timer: Schedule ${name}`}

[Timer]
${at.map((expression) => `OnCalendar=${expression}`).join('\n')}
Persistent=false

[Install]
WantedBy=timers.target
`
}

/** The `system-schedule-<name>-check.service` text (sch-5): the check before a pass; no wait for the Host, since a Host that does not answer is what it reports. */
export function scheduleCheckServiceText({ name, node, entry, home, path, file }) {
  return `[Unit]
Description=${`System Scheduled session check: Schedule ${name}`}

[Service]
Type=oneshot
Environment=${word(`DSH_HOME=${home}`)}
Environment=${word(`PATH=${path}`)}
ExecStart=${word(node)} ${word(entry)} items carry --schedule ${word(file)} --check
`
}

/** File name to text of the units of each Schedule (`{ name, file, at, checkAt? }`); `checkAt` adds the check's service and timer. */
export function scheduleUnits({ node, entry, home, path, schedules }) {
  const units = new Map()
  for (const { name, file, at, checkAt } of schedules) {
    units.set(scheduleUnit(name, 'service'), scheduleServiceText({ name, node, entry, home, path, file }))
    units.set(scheduleUnit(name, 'timer'), scheduleTimerText({ name, at }))
    if (checkAt === undefined) continue
    units.set(scheduleUnit(`${name}-check`, 'service'), scheduleCheckServiceText({ name, node, entry, home, path, file }))
    units.set(scheduleUnit(`${name}-check`, 'timer'), scheduleTimerText({ name: `${name} check`, at: [checkAt] }))
  }
  return units
}

/**
 * Make `dir` hold `wanted` (file name to text) among its `system-schedule-*` units: write the new and changed ones,
 * remove those no Schedule wants any more. `keep` are names of Schedule files that exist but did not parse: their
 * earlier units stay as they are. Never enables or starts anything.
 */
export function syncScheduleUnits(dir, wanted, keep) {
  mkdirSync(dir, { recursive: true })
  const written = []
  const removed = []
  for (const [file, text] of wanted) {
    const path = join(dir, file)
    if (existsSync(path) && readFileSync(path, 'utf8') === text) continue
    writeFileSync(path, text)
    written.push(file)
  }
  for (const file of readdirSync(dir).sort()) {
    const stem = /^system-schedule-(.+)\.(?:service|timer)$/.exec(file)?.[1]
    if (stem === undefined || wanted.has(file) || keep.some((name) => stem === name || stem.startsWith(`${name}-`))) continue
    rmSync(join(dir, file))
    removed.push(file)
  }
  return { written, removed }
}
