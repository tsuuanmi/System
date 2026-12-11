import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { launcherText } from '../bin/service.mjs'
import { HOLD, PENDING } from '../bin/records.mjs'
import { finishPending, hasAfterInstall, update } from '../bin/update.mjs'
import { initInstall } from '../src/init.ts'

const SHA = 'b'.repeat(40)
const OLD = 'a'.repeat(40)

/** A fake machine: a filesystem of paths and links, the commands run and their answers, the Host's probes. */
function machine(
  options: {
    current?: string
    checks?: number
    build?: number
    hostUp?: boolean
    releases?: string[]
    afterInstall?: boolean
    installCheck?: number
    skew?: boolean
    unitFailed?: boolean
    unregistered?: string[]
    /** What `<home>/.claude/skills/item-line` is before the update: a link to this target, or a directory. */
    skillLink?: string
    skillDir?: boolean
  } = {},
) {
  const ran: string[] = []
  const links = new Map<string, string>(options.current ? [['/i/current', `releases/${options.current}`]] : [])
  if (options.skillLink) links.set('/h/.claude/skills/item-line', options.skillLink)
  const made: string[] = []
  const dirs = new Set<string>([
    ...(options.skillDir ? ['/h/.claude/skills/item-line'] : []),
    '/i/source',
    ...(options.releases ?? (options.current ? [options.current] : [])).map((r) => `/i/releases/${r}`),
  ])
  const log: string[] = []
  const written = new Map<string, string>()
  const modes = new Map<string, number | undefined>()
  let probes = 0
  let clock = 0
  const deps = {
    install: '/i',
    cli: '/cli/bin/system',
    origin: 'git@example:o/System.git',
    waitMs: 60_000,
    home: '/h',
    mkdir: (path: string) => {
      made.push(path)
    },
    log: (line: string) => {
      log.push(line)
    },
    write: (path: string, text: string, mode?: number) => {
      written.set(path, text)
      modes.set(path, mode)
    },
    // Every release directory is one with a bin field and a built entry, as a release of ADR-0024 is.
    read: (path: string) =>
      /^\/i\/releases\/[^/]+\/\.git$/.test(path)
        ? `gitdir: /i/source/.git/worktrees/${path.split('/')[3]}\n`
        : /^\/i\/releases\/[^/]+\/packages\/cli\/package\.json$/.test(path)
          ? '{"bin":{"system":"./lib/bin.js"}}'
          : written.get(path),
    remove: (path: string) => {
      written.delete(path)
    },
    exists: (path: string) =>
      (path.startsWith('/i/source/.git/worktrees/') ? !options.unregistered?.includes(path.split('/')[5]!) : false) ||
      dirs.has(path) ||
      links.has(path) ||
      (/^\/i\/releases\/[^/]+\/packages\/cli\/lib\/bin\.js$/.test(path) && dirs.has(path.slice(0, path.indexOf('/packages/')))),
    readlink: (path: string) => links.get(path),
    switchLink: (path: string, target: string) => {
      links.set(path, target)
    },
    releases: () => [...dirs].filter((d) => d.startsWith('/i/releases/')).map((d) => d.slice('/i/releases/'.length)),
    now: () => clock,
    sleep: async (ms: number) => {
      clock += ms
    },
    probe: async () => {
      probes++
      return options.hostUp ?? true
    },
    run: async (command: string, args: string[], cwd?: string) => {
      // corepack is run by the path beside this Node (Item ns-2); the log keeps its name.
      const line = [command === join(dirname(process.execPath), 'corepack') ? 'corepack' : command, ...args].join(' ') + (cwd ? ` @${cwd}` : '')
      ran.push(line)
      if (command === 'systemctl') {
        if (args.includes('is-failed')) return { status: options.unitFailed ? 0 : 1, stdout: options.unitFailed ? 'failed\n' : 'active\n' }
        return { status: 0, stdout: '' }
      }
      if (command === 'journalctl') return { status: 0, stdout: 'May 1 system[1]: boom: cannot load plugin\nMay 1 system[1]: exited\n' }
      if (args.includes('rev-parse')) return { status: 0, stdout: `${SHA}\n` }
      if (args.includes('worktree') && args.includes('prune')) return { status: 0, stdout: '' }
      if (command === 'rm') {
        dirs.delete(args.at(-1)!)
        return { status: 0, stdout: '' }
      }
      if (args.includes('worktree') && args.includes('remove')) {
        if (options.unregistered?.includes(args.at(-1)!.slice(12))) return { status: 128, stdout: `fatal: '${args.at(-1)}' is not a working tree\n` }
        dirs.delete(args.at(-1)!)
        return { status: 0, stdout: '' }
      }
      if (args.includes('worktree')) {
        dirs.add(`/i/releases/${SHA}`)
        return { status: 0, stdout: '' }
      }
      if (args[0] === 'task') return { status: 0, stdout: 'sha256:task\n' }
      if (args.includes('show') && args.some((a) => a.endsWith(':checks.yaml') || a.includes('.system/checks.yaml'))) {
        return options.afterInstall
          ? { status: 0, stdout: 'checks:\n  - name: x\n    run: "true"\nafterInstall:\n  - name: answers\n    run: system ping\n' }
          : { status: 0, stdout: 'checks:\n  - name: x\n    run: "true"\n' }
      }
      // Version skew: once the Host runs the new release, it refuses the old release's client (`cli`).
      if (options.skew && links.get('/i/current') === `releases/${SHA}` && command === '/cli/bin/system' && args[0] === 'work')
        return { status: 1, stdout: 'the client is older: restart the client\n' }
      // The first `node` on PATH is an old Node (below MIN_NODE) that fails; only process.execPath works.
      if (command === 'node') return { status: 1, stdout: 'node: too old\n' }
      if (command === process.execPath && /^\/i\/releases\/[a-f0-9]+\/packages\/cli\/lib\/bin\.js$/.test(args[0] ?? '')) {
        command = '/cli/bin/system'
        args = args.slice(1)
      }
      if (args[0] === 'work' && args.some((a) => a.endsWith('install-check.yaml'))) return { status: options.installCheck ?? 0, stdout: 'work:installed\n' }
      if (args[0] === 'work' && args[1] === 'show' && args[2] === 'work:installed')
        return {
          status: 0,
          stdout: JSON.stringify({ state: { status: (options.installCheck ?? 0) === 0 ? 'succeeded' : 'failed', reason: 'failed: answers: no such command' } }),
        }
      if (args[0] === 'work' && args[1] === 'show' && args[2] === 'work:checked')
        return { status: 0, stdout: JSON.stringify({ state: { status: (options.checks ?? 0) === 0 ? 'succeeded' : 'failed' } }) }
      if (args[0] === 'work') return { status: options.checks ?? 0, stdout: 'work:checked\n' }
      if (command === join(dirname(process.execPath), 'corepack') && args.includes('build')) return { status: options.build ?? 0, stdout: '' }
      return { status: 0, stdout: '' }
    },
  }
  return { deps, made, ran, links, dirs, log, written, modes, probes: () => probes }
}

/** Whether the Install record names an install check still to run (a failed Install keeps its record, without one). */
function pendingIn(written: Map<string, string>): boolean {
  const text = written.get(`/i/${PENDING}`)
  return text !== undefined && typeof JSON.parse(text).previous === 'string'
}

test('a new commit of main is built, checked by a System Work on that commit, then made current; the Host is asked until it runs it', async () => {
  const m = machine({ current: OLD })
  assert.equal(await update(m.deps), 0)
  const order = m.ran.map((line) => line.split(' ').slice(0, 4).join(' '))
  assert.deepEqual(order, [
    'git -C /i/source fetch',
    'git -C /i/source rev-parse',
    `git -C /i/source worktree`,
    // The lockfile names the build cache entry (inst-5); this build is kept there.
    'git -C /i/source show',
    'corepack pnpm install --frozen-lockfile',
    'corepack pnpm build @/i/releases/' + SHA,
    'rm -rf /i/build-cache',
    `mkdir -p /i/build-cache/${SHA}-e3b0c44298fc1c14.partial`,
    `cp -al /i/releases/${SHA}/node_modules /i/build-cache/${SHA}-e3b0c44298fc1c14.partial/`,
    `cp -a /i/releases/${SHA}/packages /i/build-cache/${SHA}-e3b0c44298fc1c14.partial/`,
    `mv /i/build-cache/${SHA}-e3b0c44298fc1c14.partial /i/build-cache/${SHA}-e3b0c44298fc1c14`,
    '/cli/bin/system task new --text',
    '/cli/bin/system work submit --workflow',
    '/cli/bin/system work show work:checked',
    'git -C /i/source show',
  ])
  assert.ok(m.ran.some((line) => line.includes(`--repo /i/source --ref ${SHA}`)))
  assert.ok(m.ran.some((line) => line.includes(`--workflow /i/releases/${SHA}/packages/workflows/verify.yaml --input sha256:task`)))
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.ok(m.probes() >= 1)
  assert.ok(m.log.some((line) => line.includes('work:checked')))
})

test('when the checks fail, current stays where it was and the Host is not asked', async () => {
  const m = machine({ current: OLD, checks: 1 })
  assert.equal(await update(m.deps), 1)
  assert.equal(m.links.get('/i/current'), `releases/${OLD}`)
  assert.equal(m.probes(), 0)
  assert.ok(m.log.some((line) => line.includes('work:checked') && line.includes('failed')))
})

test('when the build fails, nothing is checked and current stays', async () => {
  const m = machine({ current: OLD, build: 2 })
  assert.equal(await update(m.deps), 1)
  assert.ok(!m.ran.some((line) => line.includes('task new')))
  assert.equal(m.links.get('/i/current'), `releases/${OLD}`)
})

test('when the Host does not come up on the new code in time, current is switched back', async () => {
  const m = machine({ current: OLD, hostUp: false })
  assert.equal(await update(m.deps), 1)
  assert.equal(m.links.get('/i/current'), `releases/${OLD}`)
  assert.ok(m.log.some((line) => /switched back/.test(line)))
})

test('updwait-1: an old Host that answers for longer than --wait and then gives way to the new one is waited for', async () => {
  const m = machine({ current: OLD })
  const wait = 15 * 60_000
  const start = m.deps.now()
  // The old Host drains for three times --wait; then nothing answers for one minute; then the new Host answers.
  const goneAt = start + 3 * wait
  m.deps.probe = async (_release?: string, other?: () => void) => {
    const t = m.deps.now()
    if (t < goneAt) other?.()
    return t >= goneAt + 60_000
  }
  assert.equal(await update({ ...m.deps, waitMs: wait }), 0)
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.ok(!m.log.some((line) => /switched back/.test(line)))
})

test('updwait-1: with no Host answering at all, --wait still bounds the wait', async () => {
  const m = machine({ current: OLD })
  m.deps.probe = async () => false
  assert.equal(await update({ ...m.deps, waitMs: 60_000 }), 1)
  assert.equal(m.links.get('/i/current'), `releases/${OLD}`)
})

test('a Host unit that has failed switches current back at once, restarts the unit and prints its journal', async () => {
  const m = machine({ current: OLD, hostUp: false, unitFailed: true })
  assert.equal(await update({ ...m.deps, unit: '/u/system.service', waitMs: 75 * 60_000 }), 1)
  assert.equal(m.links.get('/i/current'), `releases/${OLD}`)
  assert.ok(m.ran.some((line) => line.startsWith('systemctl --user is-failed system')))
  const reset = m.ran.findIndex((line) => line.startsWith('systemctl --user reset-failed system'))
  const start = m.ran.findIndex((line) => line.startsWith('systemctl --user start system'))
  assert.ok(reset >= 0 && start > reset)
  assert.ok(m.log.some((line) => /switched back/.test(line) && line.includes('boom: cannot load plugin')))
  assert.ok(m.probes() <= 1)
})

test('the commit already current is nothing to do', async () => {
  const m = machine({ current: SHA })
  assert.equal(await update(m.deps), 0)
  assert.ok(!m.ran.some((line) => line.includes('corepack') || line.includes('task new')))
})

test('the first install makes current and says how to start the Host, without asking one', async () => {
  const m = machine()
  assert.equal(await update(m.deps), 0)
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.equal(m.probes(), 0)
  assert.ok(m.log.some((line) => line.includes('system init')))
  assert.ok(m.log.some((line) => line.includes('/i/bin/system') && !line.includes('current/bin/system')))
})

test('the switch of current writes the install-owned launcher <install>/bin/system, executable', async () => {
  const m = machine({ current: OLD })
  assert.equal(await update(m.deps), 0)
  assert.equal(m.written.get('/i/bin/system'), launcherText())
  assert.equal(m.modes.get('/i/bin/system'), 0o755)
  const first = machine()
  assert.equal(await update(first.deps), 0)
  assert.equal(first.written.get('/i/bin/system'), launcherText())
})

const SKILL = '/h/.claude/skills/item-line'
const SKILL_TARGET = '/i/current/.agents/skills/item-line'

test('the switch of current links the skill item-line into the home through current: made, a foreign directory or link kept, a link into the install replaced', async () => {
  const made = machine({ current: OLD })
  assert.equal(await update(made.deps), 0)
  assert.equal(made.links.get(SKILL), SKILL_TARGET)
  assert.ok(made.made.includes('/h/.claude/skills'))
  const first = machine()
  assert.equal(await update(first.deps), 0)
  assert.equal(first.links.get(SKILL), SKILL_TARGET)

  const dir = machine({ current: OLD, skillDir: true })
  assert.equal(await update(dir.deps), 0)
  assert.equal(dir.links.get(SKILL), undefined)
  assert.ok(dir.log.some((line) => line.includes(SKILL)))

  const foreign = machine({ current: OLD, skillLink: '/elsewhere/item-line' })
  assert.equal(await update(foreign.deps), 0)
  assert.equal(foreign.links.get(SKILL), '/elsewhere/item-line')
  assert.ok(foreign.log.some((line) => line.includes(SKILL)))

  const mine = machine({ current: OLD, skillLink: '/i/releases/old/.agents/skills/item-line' })
  assert.equal(await update(mine.deps), 0)
  assert.equal(mine.links.get(SKILL), SKILL_TARGET)
})

test('a revert links the skill too', async () => {
  const m = machine({ current: SHA, releases: [SHA, OLD] })
  assert.equal(await update({ ...m.deps, to: OLD }), 0)
  assert.equal(m.links.get(SKILL), SKILL_TARGET)
})

test('a revert writes the launcher too', async () => {
  const m = machine({ current: SHA, releases: [SHA, OLD] })
  assert.equal(await update({ ...m.deps, to: OLD }), 0)
  assert.equal(m.written.get('/i/bin/system'), launcherText())
})

test('skillfix-1: initInstall against a real temporary home never fails or deletes item-line.new, keeps a foreign link, and recognises install paths with a trailing slash', async () => {
  const prevHome = process.env.HOME
  const root = mkdtempSync(join(tmpdir(), 'skillfix-init-'))
  try {
    const install = join(root, 'install')
    const release = join(install, 'releases', 'old')
    mkdirSync(join(release, 'packages', 'cli', 'lib'), { recursive: true })
    writeFileSync(join(release, 'packages', 'cli', 'package.json'), '{"bin":{"system":"./lib/bin.js"}}')
    writeFileSync(join(release, 'packages', 'cli', 'lib', 'bin.js'), '')
    mkdirSync(join(install, 'packages', 'bundle'), { recursive: true })
    symlinkSync(`releases/old`, join(install, 'current'))
    const dshHome = join(root, 'dsh')
    const initAt = (userHome: string, installPath = install) => {
      process.env.HOME = userHome
      return initInstall({
        repo: release,
        install: installPath,
        entry: join(install, 'bin', 'system'),
        home: dshHome,
        args: ['--no-service'],
        profile: 'system',
        dsh: async () => 0,
        readSchedule: () => ({ at: [] }),
      })
    }

    // 1. A file at <home>/.claude: init goes on without throwing.
    const fileHome = join(root, 'home-file')
    mkdirSync(fileHome)
    writeFileSync(join(fileHome, '.claude'), 'not a directory')
    assert.equal(await initAt(fileHome), 0)
    assert.equal(lstatSync(join(fileHome, '.claude')).isFile(), true)

    // 2. A directory named item-line.new in skills: init links item-line and leaves item-line.new untouched.
    const newDirHome = join(root, 'home-new-dir')
    mkdirSync(join(newDirHome, '.claude', 'skills', 'item-line.new'), { recursive: true })
    assert.equal(await initAt(newDirHome), 0)
    assert.equal(lstatSync(join(newDirHome, '.claude', 'skills', 'item-line.new')).isDirectory(), true)
    assert.equal(readlinkSync(join(newDirHome, '.claude', 'skills', 'item-line')), join(install, 'current', '.agents', 'skills', 'item-line'))

    // 3. A foreign link at item-line: kept untouched.
    const foreignHome = join(root, 'home-foreign')
    mkdirSync(join(foreignHome, '.claude', 'skills'), { recursive: true })
    symlinkSync('/elsewhere/item-line', join(foreignHome, '.claude', 'skills', 'item-line'))
    assert.equal(await initAt(foreignHome), 0)
    assert.equal(readlinkSync(join(foreignHome, '.claude', 'skills', 'item-line')), '/elsewhere/item-line')

    // 4. An install path ending in a slash: an existing link into releases/old is recognised and updated to current.
    const slashHome = join(root, 'home-slash')
    mkdirSync(join(slashHome, '.claude', 'skills'), { recursive: true })
    symlinkSync(join(release, '.agents', 'skills', 'item-line'), join(slashHome, '.claude', 'skills', 'item-line'))
    assert.equal(await initAt(slashHome, `${install}/`), 0)
    assert.equal(readlinkSync(join(slashHome, '.claude', 'skills', 'item-line')), join(install, 'current', '.agents', 'skills', 'item-line'))
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    rmSync(root, { recursive: true, force: true })
  }
})

test('skillfix-1: update and revert against a real temporary home never fail on a blocked .claude and recognise install paths with a trailing slash', async () => {
  const root = mkdtempSync(join(tmpdir(), 'skillfix-update-'))
  try {
    const fileHome = join(root, 'home-file')
    mkdirSync(fileHome)
    writeFileSync(join(fileHome, '.claude'), 'not a directory')

    const up = machine({ current: OLD })
    assert.equal(
      await update({
        ...up.deps,
        home: fileHome,
        mkdir: (path) => mkdirSync(path, { recursive: true }),
        exists: (path) => (path.startsWith(fileHome) ? existsSync(path) : up.deps.exists(path)),
        readlink: (path) => {
          if (!path.startsWith(fileHome)) return up.deps.readlink(path)
          try {
            return readlinkSync(path)
          } catch {
            return undefined
          }
        },
      }),
      0,
    )
    assert.ok(up.log.some((line) => line.includes('item-line')))

    const rev = machine({ current: SHA, releases: [SHA, OLD] })
    assert.equal(
      await update({
        ...rev.deps,
        to: OLD,
        home: fileHome,
        mkdir: (path) => mkdirSync(path, { recursive: true }),
        exists: (path) => (path.startsWith(fileHome) ? existsSync(path) : rev.deps.exists(path)),
        readlink: (path) => {
          if (!path.startsWith(fileHome)) return rev.deps.readlink(path)
          try {
            return readlinkSync(path)
          } catch {
            return undefined
          }
        },
      }),
      0,
    )
    assert.ok(rev.log.some((line) => line.includes('item-line')))

    const slashHome = join(root, 'home-slash')
    mkdirSync(join(slashHome, '.claude', 'skills'), { recursive: true })
    symlinkSync('/i/releases/old/.agents/skills/item-line', join(slashHome, '.claude', 'skills', 'item-line'))
    const slash = machine({ current: OLD })
    assert.equal(
      await update({
        ...slash.deps,
        install: '/i/',
        home: slashHome,
        mkdir: (path) => mkdirSync(path, { recursive: true }),
        exists: (path) => (path.startsWith(slashHome) ? existsSync(path) : slash.deps.exists(path)),
        readlink: (path) => {
          if (!path.startsWith(slashHome)) return slash.deps.readlink(path)
          try {
            return readlinkSync(path)
          } catch {
            return undefined
          }
        },
        switchLink: (path, target) => {
          if (!path.startsWith(slashHome)) return slash.deps.switchLink(path, target)
          symlinkSync(target, `${path}.tmp`)
          rmSync(path, { force: true })
          // renameSync is tested in initInstall; here just verify target is updated
          rmSync(`${path}.tmp`, { force: true })
          symlinkSync(target, path)
        },
      }),
      0,
    )
    assert.equal(readlinkSync(join(slashHome, '.claude', 'skills', 'item-line')), SKILL_TARGET)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ADR-0024: the launcher runs the bin-field entry of current as node <entry> (no executable bit), and only that', () => {
  const dir = mkdtempSync(join(tmpdir(), 'launcher-bin-'))
  try {
    mkdirSync(join(dir, 'bin'))
    writeFileSync(join(dir, 'bin', 'system'), launcherText(), { mode: 0o755 })
    const release = join(dir, 'releases', 'new')
    mkdirSync(join(release, 'packages', 'cli', 'lib'), { recursive: true })
    mkdirSync(join(release, 'packages', 'app', 'bin'), { recursive: true })
    mkdirSync(join(release, 'bin'))
    writeFileSync(join(release, 'bin', 'system'), 'console.log("root")\n')
    writeFileSync(join(release, 'packages', 'cli', 'package.json'), '{"bin":{"system":"./lib/bin.js"}}')
    writeFileSync(join(release, 'packages', 'cli', 'lib', 'bin.js'), 'console.log("bin", process.argv.slice(2).join(" "));process.exit(4)\n', { mode: 0o644 })
    writeFileSync(join(release, 'packages', 'app', 'bin', 'system'), 'console.log("forwarder")\n')
    symlinkSync('releases/new', join(dir, 'current'))
    const ran = spawnSync(process.execPath, [join(dir, 'bin', 'system'), 'work', 'list'], { encoding: 'utf8' })
    assert.equal(ran.stdout, 'bin work list\n')
    assert.equal(ran.status, 4)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a missing repository is cloned from the origin first', async () => {
  const m = machine({ current: OLD })
  m.dirs.delete('/i/source')
  assert.equal(await update(m.deps), 0)
  assert.equal(m.ran[0], 'git clone --no-checkout git@example:o/System.git /i/source')
})

test('after a switch, only the current release and the one before stay', async () => {
  const m = machine({ current: OLD, releases: [OLD, 'c'.repeat(40), 'd'.repeat(40)] })
  assert.equal(await update(m.deps), 0)
  assert.deepEqual(m.deps.releases().sort(), [OLD, SHA].sort())
  assert.ok(m.ran.some((line) => line.startsWith(`git -C /i/source worktree remove --force /i/releases/${'c'.repeat(40)}`)))
})

test('a release the repository no longer registers as a worktree is removed as a directory, without a fatal line', async () => {
  const gone = 'c'.repeat(40)
  const m = machine({ current: OLD, releases: [OLD, gone], unregistered: [gone] })
  assert.equal(await update(m.deps), 0)
  assert.deepEqual(m.deps.releases().sort(), [OLD, SHA].sort())
  assert.ok(!m.ran.some((line) => line.includes(`worktree remove --force /i/releases/${gone}`)), 'it is not asked to remove what it does not know')
  assert.deepEqual(
    m.log.filter((line) => line.includes(gone) || line.includes('fatal')),
    [],
  )
})

test('with a current release, the new commit is checked as a change from it, and the log says what it was compared with and what was skipped', async () => {
  const m = machine({ current: OLD })
  const run = m.deps.run
  m.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[0] === 'work' && args[1] === 'show') {
      m.ran.push(args.join(' '))
      return {
        status: 0,
        stdout: JSON.stringify({
          events: [{ type: 'verified', verdict: 'pass', reason: 'any words', skipped: ['web', 'smoke'] }],
          state: { status: 'succeeded' },
        }),
      }
    }
    return run(command, args, cwd)
  }
  assert.equal(await update(m.deps), 0)
  assert.ok(m.ran.some((line) => line.includes(`task new --text`) && line.includes(`--ref ${SHA} --against ${OLD}`)))
  assert.ok(m.log.some((line) => line.includes('passed') && line.includes(`compared with ${OLD.slice(0, 12)}; skipped: web, smoke`)))
})

test('the first install checks the whole commit: no --against', async () => {
  const m = machine()
  assert.equal(await update(m.deps), 0)
  assert.ok(m.ran.some((line) => line.includes('task new') && !line.includes('--against')))
  assert.ok(m.log.some((line) => line.includes('whole commit, none skipped')))
})

test('without afterInstall in the release checks file, nothing more is run or written', async () => {
  const m = machine({ current: OLD })
  assert.equal(await update(m.deps), 0)
  assert.deepEqual([...m.written.keys()], ['/i/bin/system'])
  assert.ok(!m.ran.some((line) => line.includes('install-check')))
})

test('a passing afterInstall check leaves the new release current, with its Work named', async () => {
  const m = machine({ current: OLD, afterInstall: true })
  assert.equal(await update(m.deps), 0)
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.ok(m.ran.some((line) => line.includes('work submit --workflow /i/install-check.yaml --input sha256:task')))
  assert.match(m.written.get('/i/install-check.yaml') ?? '', /capability: release\.install-check[\s\S]*criteria: install-check-v1/)
  assert.ok(m.log.some((line) => line.includes('work:installed') && line.includes('passed')))
  assert.deepEqual(m.deps.releases().sort(), [OLD, SHA].sort())
})

test('a failing afterInstall check switches back to the release before, names the failed check and its Work', async () => {
  const m = machine({ current: OLD, afterInstall: true, installCheck: 1 })
  assert.equal(await update(m.deps), 1)
  assert.equal(m.links.get('/i/current'), `releases/${OLD}`)
  assert.ok(m.log.some((line) => line.includes('work:installed') && line.includes('failed: answers') && line.includes('switched back')))
  assert.ok(m.dirs.has(`/i/releases/${OLD}`))
})

test("the afterInstall Work is submitted with the new release's client, which the new Host accepts, and the release stays", async () => {
  const m = machine({ current: OLD, afterInstall: true, skew: true })
  assert.equal(await update(m.deps), 0)
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.ok(
    m.ran.some((line) => line.startsWith(`${process.execPath} /i/releases/${SHA}/packages/cli/lib/bin.js work submit --workflow /i/install-check.yaml`)),
  )
  assert.ok(!m.ran.some((line) => line.startsWith('/cli/bin/system work submit --workflow /i/install-check.yaml')))
  assert.ok(!m.ran.some((line) => line.startsWith('node ')))
})

test("a real afterInstall failure still switches back when the new release's client is used", async () => {
  const m = machine({ current: OLD, afterInstall: true, skew: true, installCheck: 1 })
  assert.equal(await update(m.deps), 1)
  assert.equal(m.links.get('/i/current'), `releases/${OLD}`)
  assert.ok(m.log.some((line) => line.includes('failed: answers')))
})

test('with afterInstall checks, the switch leaves a pending record naming the commit, the release before and the task, and a passed check removes it', async () => {
  const m = machine({ current: OLD, afterInstall: true })
  let atSwitch: string | undefined
  const switchLink = m.deps.switchLink
  m.deps.switchLink = (path: string, target: string) => {
    atSwitch ??= m.written.get(`/i/${PENDING}`)
    switchLink(path, target)
  }
  assert.equal(await update(m.deps), 0)
  assert.deepEqual(
    { ...JSON.parse(atSwitch!), updatePid: undefined },
    {
      commit: SHA,
      built: true,
      task: 'sha256:task',
      releaseCheck: { work: 'work:checked', verdict: 'succeeded', criteria: { event: 'pull_request', against: OLD } },
      previous: `releases/${OLD}`,
      workflow: '/i/install-check.yaml',
      installCheck: 'pending',
      updatePid: undefined,
    },
  )
  assert.equal(m.written.has(`/i/${PENDING}`), false)
})

test('a failed install check switches back and leaves no pending check; a Host that never comes up leaves none either', async () => {
  const failed = machine({ current: OLD, afterInstall: true, installCheck: 1 })
  assert.equal(await update(failed.deps), 1)
  assert.equal(failed.links.get('/i/current'), `releases/${OLD}`)
  assert.equal(pendingIn(failed.written), false)
  const down = machine({ current: OLD, afterInstall: true, hostUp: false })
  assert.equal(await update(down.deps), 1)
  assert.equal(pendingIn(down.written), false)
})

test('without afterInstall checks, or on the first install, no record is left', async () => {
  const plain = machine({ current: OLD })
  assert.equal(await update(plain.deps), 0)
  assert.equal(plain.written.has(`/i/${PENDING}`), false)
  const first = machine({ afterInstall: true })
  assert.equal(await update(first.deps), 0)
  assert.equal(first.written.has(`/i/${PENDING}`), false)
})

test('finishPending: runs the check for a record of its own commit once the update that wrote it is gone, and a failure switches back', async () => {
  const record = (commit: string) =>
    JSON.stringify({ commit, previous: `releases/${OLD}`, task: 'sha256:task', workflow: '/i/install-check.yaml', updatePid: 4242 })
  for (const [status, current, left] of [
    [0, `releases/${SHA}`, false],
    [1, `releases/${OLD}`, false],
  ] as const) {
    const m = machine({ current: SHA, installCheck: status })
    m.written.set(`/i/${PENDING}`, record(SHA))
    const deps = {
      install: '/i',
      commit: SHA,
      alive: () => false,
      run: m.deps.run,
      read: m.deps.read,
      write: m.deps.write,
      remove: m.deps.remove,
      exists: m.deps.exists,
      switchLink: m.deps.switchLink,
      log: m.deps.log,
    }
    assert.equal(await finishPending(deps), status)
    assert.equal(m.links.get('/i/current'), current)
    assert.equal(pendingIn(m.written), left)
  }
  // A live update completes it itself; a record of another commit is not this Host's.
  for (const [commit, alive] of [
    [SHA, true],
    [OLD, false],
  ] as const) {
    const m = machine({ current: SHA })
    m.written.set(`/i/${PENDING}`, record(commit))
    const deps = {
      install: '/i',
      commit: SHA,
      alive: () => alive,
      run: m.deps.run,
      read: m.deps.read,
      write: m.deps.write,
      remove: m.deps.remove,
      exists: m.deps.exists,
      switchLink: m.deps.switchLink,
      log: m.deps.log,
    }
    assert.equal(await finishPending(deps), 0)
    assert.ok(!m.ran.some((line) => line.includes('work submit')))
    assert.equal(m.written.has(`/i/${PENDING}`), true)
  }
})

test('a running release that knows the release criteria is checked on the release event; an older one with the file verify.yaml (ct-1)', async () => {
  const known = machine({ current: OLD })
  known.written.set(`/i/releases/${OLD}/packages/verifiers/src/checks.ts`, "export const REPO_CHECKS_RELEASE = 'repo-checks-release-v1'\n")
  assert.equal(await update(known.deps), 0)
  const submit = known.ran.find((line) => line.includes('work submit'))!
  assert.ok(submit.includes('--workflow /i/release-check.yaml --input sha256:task'), submit)
  assert.match(known.written.get('/i/release-check.yaml')!, /criteria: repo-checks-release-v1/)
  assert.match(known.written.get('/i/release-check.yaml')!, /capability: code\.required-checks/)

  const moved = machine({ current: OLD })
  moved.written.set(`/i/releases/${OLD}/packages/work/src/checks-file.ts`, "export const REPO_CHECKS_RELEASE = 'repo-checks-release-v1'\n")
  assert.equal(await update(moved.deps), 0)
  assert.ok(moved.ran.find((line) => line.includes('work submit'))!.includes('--workflow /i/release-check.yaml'))

  const older = machine({ current: OLD })
  older.written.set(`/i/releases/${OLD}/packages/verifiers/src/checks.ts`, "export const REPO_CHECKS_V2 = 'repo-checks-v2'\n")
  assert.equal(await update(older.deps), 0)
  assert.ok(older.ran.some((line) => line.includes(`--workflow /i/releases/${SHA}/packages/workflows/verify.yaml`)))
  assert.ok(!older.written.has('/i/release-check.yaml'))
})

test('release check: non-zero work submit with a Work that succeeds still switches current (upd-2)', async () => {
  const m = machine({ current: OLD })
  const run = m.deps.run
  let shows = 0
  m.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[0] === 'work' && args[1] === 'submit') {
      m.ran.push(args.join(' '))
      return { status: 1, stdout: 'work:checked\n' }
    }
    if (args[0] === 'work' && args[1] === 'show' && args[2] === 'work:checked') {
      m.ran.push(args.join(' '))
      shows++
      return { status: 0, stdout: JSON.stringify({ state: { status: shows === 1 ? 'running' : 'succeeded' } }) }
    }
    return run(command, args, cwd)
  }
  assert.equal(await update(m.deps), 0)
  assert.equal(shows, 2)
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.ok(m.log.some((line) => line.includes('passed: work:checked')))
})

test('release check: work submit exiting 0 for a failed/cancelled/held Work fails the update and keeps current (upd-2)', async () => {
  for (const status of ['failed', 'cancelled', 'held'] as const) {
    const m = machine({ current: OLD })
    const run = m.deps.run
    m.deps.run = async (command: string, args: string[], cwd?: string) => {
      if (args[0] === 'work' && args[1] === 'submit') {
        m.ran.push(args.join(' '))
        return { status: 0, stdout: 'work:checked\n' }
      }
      if (args[0] === 'work' && args[1] === 'show' && args[2] === 'work:checked') {
        m.ran.push(args.join(' '))
        return { status: 0, stdout: JSON.stringify({ state: { status } }) }
      }
      return run(command, args, cwd)
    }
    assert.equal(await update(m.deps), 1, status)
    assert.equal(m.links.get('/i/current'), `releases/${OLD}`, status)
    assert.ok(
      m.log.some((line) => line.includes('failed (work:checked')),
      status,
    )
  }
})

test('release check: missing Work ID or unreadable Work fails closed naming what is missing (upd-2)', async () => {
  const noId = machine({ current: OLD })
  const runNoId = noId.deps.run
  noId.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[0] === 'work' && args[1] === 'submit') return { status: 0, stdout: '' }
    return runNoId(command, args, cwd)
  }
  assert.equal(await update(noId.deps), 1)
  assert.equal(noId.links.get('/i/current'), `releases/${OLD}`)
  assert.ok(noId.log.some((line) => line.includes('no Work ID printed')))

  const unreadable = machine({ current: OLD })
  const runUnreadable = unreadable.deps.run
  unreadable.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[0] === 'work' && args[1] === 'submit') return { status: 0, stdout: 'work:missing\n' }
    if (args[0] === 'work' && args[1] === 'show' && args[2] === 'work:missing') return { status: 1, stdout: 'no Work work:missing\n' }
    return runUnreadable(command, args, cwd)
  }
  assert.equal(await update(unreadable.deps), 1)
  assert.equal(unreadable.links.get('/i/current'), `releases/${OLD}`)
  assert.ok(unreadable.log.some((line) => line.includes('work:missing')))
})

test('install check: non-zero work submit with a Work that succeeds keeps current and removes pending record (upd-2)', async () => {
  const m = machine({ current: OLD, afterInstall: true })
  const run = m.deps.run
  let shows = 0
  m.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[1] === 'work' && args[2] === 'submit') {
      m.ran.push(args.join(' '))
      return { status: 1, stdout: 'work:installed\n' }
    }
    if (args[1] === 'work' && args[2] === 'show' && args[3] === 'work:installed') {
      m.ran.push(args.join(' '))
      shows++
      return { status: 0, stdout: JSON.stringify({ state: { status: shows === 1 ? 'running' : 'succeeded' } }) }
    }
    return run(command, args, cwd)
  }
  assert.equal(await update(m.deps), 0)
  assert.equal(shows, 2)
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.equal(pendingIn(m.written), false)
  assert.ok(m.log.some((line) => line.includes('install checks') && line.includes('passed: work:installed')))
})

test('install check: work submit exiting 0 for a failed/cancelled/held Work switches back; missing ID or unreadable Work fails closed (upd-2)', async () => {
  for (const status of ['failed', 'cancelled', 'held'] as const) {
    const m = machine({ current: OLD, afterInstall: true })
    const run = m.deps.run
    m.deps.run = async (command: string, args: string[], cwd?: string) => {
      if (args[1] === 'work' && args[2] === 'submit') return { status: 0, stdout: 'work:installed\n' }
      if (args[1] === 'work' && args[2] === 'show' && args[3] === 'work:installed')
        return { status: 0, stdout: JSON.stringify({ state: { status, reason: `ended ${status}` } }) }
      return run(command, args, cwd)
    }
    assert.equal(await update(m.deps), 1, status)
    assert.equal(m.links.get('/i/current'), `releases/${OLD}`, status)
    assert.equal(pendingIn(m.written), false, status)
    assert.ok(
      m.log.some((line) => line.includes('work:installed') && line.includes('switched back')),
      status,
    )
  }

  const noId = machine({ current: OLD, afterInstall: true })
  const runNoId = noId.deps.run
  noId.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[1] === 'work' && args[2] === 'submit') return { status: 0, stdout: '' }
    return runNoId(command, args, cwd)
  }
  assert.equal(await update(noId.deps), 1)
  assert.equal(noId.links.get('/i/current'), `releases/${OLD}`)
  assert.equal(pendingIn(noId.written), false)
  assert.ok(noId.log.some((line) => line.includes('no Work ID printed')))

  const unreadable = machine({ current: OLD, afterInstall: true })
  const runUnreadable = unreadable.deps.run
  unreadable.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[1] === 'work' && args[2] === 'submit') return { status: 0, stdout: 'work:missing-install\n' }
    if (args[1] === 'work' && args[2] === 'show' && args[3] === 'work:missing-install') return { status: 1, stdout: 'no Work work:missing-install\n' }
    return runUnreadable(command, args, cwd)
  }
  assert.equal(await update(unreadable.deps), 1)
  assert.equal(unreadable.links.get('/i/current'), `releases/${OLD}`)
  assert.equal(pendingIn(unreadable.written), false)
  assert.ok(unreadable.log.some((line) => line.includes('work:missing-install')))
})

// Item revert-1: `system update --to <release>` switches `current` to a kept earlier release.
test("revert: to the previous release switches current, asks the Host and runs the afterInstall check with the release's client", async () => {
  const m = machine({ current: SHA, releases: [OLD, SHA], afterInstall: true })
  assert.equal(await update({ ...m.deps, to: OLD }), 0)
  assert.equal(m.links.get('/i/current'), `releases/${OLD}`)
  assert.ok(m.probes() >= 1)
  assert.ok(
    m.ran.some((line) => line.startsWith(`${process.execPath} /i/releases/${OLD}/packages/cli/lib/bin.js work submit --workflow /i/install-check.yaml`)),
  )
  assert.ok(m.log.some((line) => line.includes('work:installed') && line.includes('passed')))
  assert.equal(pendingIn(m.written), false)
  // no fetch, build or release check: the kept release passed them when it was installed
  assert.ok(!m.ran.some((line) => line.includes('fetch') || line.includes('corepack') || line.includes('--against')))
  assert.deepEqual(m.deps.releases().sort(), [OLD, SHA].sort())
})

test('revert: an unknown release is refused and nothing changes', async () => {
  const m = machine({ current: SHA, releases: [OLD, SHA], afterInstall: true })
  assert.equal(await update({ ...m.deps, to: 'e'.repeat(40) }), 1)
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.equal(m.probes(), 0)
  assert.equal(m.written.size, 0)
  assert.deepEqual(m.ran, [])
  assert.ok(m.log.some((line) => line.includes('not in releases/')))
})

test('revert: a failing afterInstall check switches back to the release it left', async () => {
  const m = machine({ current: SHA, releases: [OLD, SHA], afterInstall: true, installCheck: 1 })
  assert.equal(await update({ ...m.deps, to: OLD }), 1)
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.equal(pendingIn(m.written), false)
})

test('revert: the release already current is nothing to do; a Host that never comes up switches back', async () => {
  const same = machine({ current: OLD, releases: [OLD, SHA] })
  assert.equal(await update({ ...same.deps, to: OLD }), 0)
  assert.deepEqual(same.ran, [])
  const down = machine({ current: SHA, releases: [OLD, SHA], afterInstall: true, hostUp: false })
  assert.equal(await update({ ...down.deps, to: OLD }), 1)
  assert.equal(down.links.get('/i/current'), `releases/${SHA}`)
  assert.equal(pendingIn(down.written), false)
})

// Item safeup-1: `system update` proves the new release starts on the Operator's profile before it switches.
test('safeup-1: an overlay that does not parse, or one the release refuses, leaves current unchanged and exits 1 with its output', async () => {
  const unit = '/h/.config/systemd/user/system.service'
  const unitText = '[Service]\nExecStart=/n /i/current/bin/system --patch /i/profile.yml host\n'
  for (const [label, output] of [
    ['unparseable overlay', 'YAMLParseError: unexpected scalar at line 1\n'],
    ['refused overlay', 'Error: unknown configuration key "mergeBatchSize"\n'],
  ] as const) {
    const m = machine({ current: OLD })
    m.written.set(unit, unitText)
    const run = m.deps.run
    m.deps.run = async (command: string, args: string[], cwd?: string) => {
      if (command === process.execPath && args[0] === `/i/releases/${SHA}/packages/cli/lib/bin.js` && args.includes('--dump-config')) {
        m.ran.push([command, ...args].join(' '))
        return { status: 1, stdout: output }
      }
      return run(command, args, cwd)
    }
    assert.equal(await update({ ...m.deps, unit }), 1, label)
    assert.equal(m.links.get('/i/current'), `releases/${OLD}`, label)
    assert.equal(m.probes(), 0, label)
    assert.ok(
      m.ran.some((line) => line === `${process.execPath} /i/releases/${SHA}/packages/cli/lib/bin.js --patch /i/profile.yml --dump-config`),
      label,
    )
    assert.ok(!m.ran.some((line) => line.includes('task new')), label)
    assert.ok(
      m.log.some((line) => line.includes(output.trim())),
      label,
    )
  }
})

test('safeup-1: when the new release composes with the Host unit overlays, the update proceeds and switches current', async () => {
  const unit = '/h/.config/systemd/user/system.service'
  const m = machine({ current: OLD })
  m.written.set(unit, '[Service]\nExecStart=/n /i/current/bin/system --patch /i/profile.yml host\n')
  const run = m.deps.run
  m.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (command === process.execPath && args[0] === `/i/releases/${SHA}/packages/cli/lib/bin.js` && args.includes('--dump-config')) {
      m.ran.push([command, ...args].join(' '))
      return { status: 0, stdout: '- id: storage\n' }
    }
    return run(command, args, cwd)
  }
  assert.equal(await update({ ...m.deps, unit }), 0)
  assert.ok(m.ran.some((line) => line === `${process.execPath} /i/releases/${SHA}/packages/cli/lib/bin.js --patch /i/profile.yml --dump-config`))
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
})

test('ADR-0024: the updater runs the new release through the bin field of its packages/cli/package.json, and --dump-config too', async () => {
  const unit = '/h/.config/systemd/user/system.service'
  const m = machine({ current: OLD, afterInstall: true })
  m.written.set(unit, '[Service]\nExecStart=/n /i/current/bin/system --patch /i/profile.yml host\n')
  const entry = `/i/releases/${SHA}/packages/cli/lib/bin.js`
  assert.equal(await update({ ...m.deps, unit }), 0)
  assert.ok(
    m.ran.some((line) => line === `${process.execPath} ${entry} --patch /i/profile.yml --dump-config`),
    m.ran.join('\n'),
  )
  assert.ok(
    m.ran.some((line) => line.startsWith(`${process.execPath} ${entry} work submit --workflow /i/install-check.yaml`)),
    m.ran.join('\n'),
  )
  assert.ok(!m.ran.some((line) => line.includes(`/i/releases/${SHA}/bin/system`) || line.includes('packages/app')), 'no old path is run')
})

test('a release Workflow is read from packages/workflows (lay-3)', async () => {
  const m = machine({ current: OLD })
  assert.equal(await update(m.deps), 0)
  assert.ok(m.ran.some((line) => line.includes(`/i/releases/${SHA}/packages/workflows/verify.yaml`)))
  assert.ok(!m.ran.some((line) => line.includes(`/i/releases/${SHA}/workflows/`) || line.includes('packages/app')))
})

test('ADR-0024 release B: a release without a bin field is refused naming it, before anything is switched', async () => {
  const unit = '/h/.config/systemd/user/system.service'
  const m = machine({ current: OLD })
  m.written.set(unit, '[Service]\nExecStart=/n /i/current/bin/system --patch /i/profile.yml host\n')
  const read = m.deps.read
  m.deps.read = (path: string) => (path === `/i/releases/${SHA}/packages/cli/package.json` ? '{"name":"@system/cli"}' : read(path))
  assert.equal(await update({ ...m.deps, unit }), 1)
  assert.ok(
    m.log.some((line) => line.includes(`the release /i/releases/${SHA} declares no \`bin\``) && line.includes('current stays')),
    m.log.join('\n'),
  )
  assert.equal(m.links.get('/i/current'), `releases/${OLD}`)
})

// Item inst-2: the update asks the Host to start no new Worker attempt from its first step, so the drain overlaps the build and the check.
test('inst-2: a running update holds new Worker attempts before its build starts, lifts the hold when the check fails, and logs when it began', async () => {
  const m = machine({ current: OLD, checks: 1 })
  const timeline: string[] = []
  let held: unknown
  const { write, remove, run } = m.deps
  m.deps.write = (path: string, text: string, mode?: number) => {
    timeline.push(`write ${path}`)
    if (path === `/i/${HOLD}`) held = JSON.parse(text)
    write(path, text, mode)
  }
  m.deps.remove = (path: string) => {
    timeline.push(`remove ${path}`)
    remove(path)
  }
  m.deps.run = async (command: string, args: string[], cwd?: string) => {
    timeline.push(`run ${args.slice(0, 2).join(' ')}`)
    return run(command, args, cwd)
  }
  assert.equal(await update(m.deps), 1)
  const hold = timeline.indexOf(`write /i/${HOLD}`)
  const build = timeline.indexOf('run pnpm build')
  assert.ok(hold >= 0 && hold < build, `the hold is asked before the build: ${timeline.join(', ')}`)
  assert.deepEqual(held, { commit: SHA, pid: process.pid, since: new Date(0).toISOString() })
  assert.ok(timeline.lastIndexOf(`remove /i/${HOLD}`) > timeline.indexOf('run work show'), 'the failed check lifts the hold')
  assert.equal(m.written.has(`/i/${HOLD}`), false)
  assert.ok(
    m.log.some((line) => line.includes('no new Worker attempt') && line.includes(new Date(0).toISOString())),
    m.log.join('\n'),
  )
})

test('inst-2: a failed build lifts the hold; a passed update lifts it and logs how long the drain waited; nothing to install holds nothing', async () => {
  const failed = machine({ current: OLD, build: 2 })
  assert.equal(await update(failed.deps), 1)
  assert.equal(failed.written.has(`/i/${HOLD}`), false)
  const ok = machine({ current: OLD })
  let probes = 0
  ok.deps.probe = async () => ++probes > 2
  assert.equal(await update(ok.deps), 0)
  assert.equal(ok.written.has(`/i/${HOLD}`), false)
  assert.ok(
    ok.log.some((line) => /the drain waited 10 s/.test(line) && /hold began at/.test(line)),
    ok.log.join('\n'),
  )
  const same = machine({ current: SHA })
  assert.equal(await update(same.deps), 0)
  assert.equal(same.written.size, 0)
})

// Item inst-3: an Install resumes by commit from the record of its steps.
/** Make the switch fail as a killed update would leave it: nothing after the release check runs, nothing is cleaned up. */
function killAtSwitch(m: ReturnType<typeof machine>): () => void {
  const switchLink = m.deps.switchLink
  m.deps.switchLink = () => {
    throw new Error('killed')
  }
  return () => {
    m.deps.switchLink = switchLink
  }
}

test('inst-3: an update killed after its release check passed, run again, builds nothing and starts no second release check Work', async () => {
  const m = machine({ current: OLD, afterInstall: true })
  const revive = killAtSwitch(m)
  assert.equal(await update(m.deps), 1)
  const record = JSON.parse(m.written.get(`/i/${PENDING}`)!)
  assert.equal(record.commit, SHA)
  assert.equal(record.built, true)
  assert.deepEqual(record.releaseCheck, { work: 'work:checked', verdict: 'succeeded', criteria: { event: 'pull_request', against: OLD } })
  revive()
  const before = m.ran.length
  assert.equal(await update(m.deps), 0)
  const again = m.ran.slice(before)
  assert.ok(!again.some((line) => line.includes('work submit --workflow') && line.includes('verify.yaml')), again.join('\n'))
  assert.ok(!again.some((line) => line.includes('pnpm build') || line.includes('task new')), again.join('\n'))
  assert.ok(
    again.some((line) => line.includes('install-check.yaml --input sha256:task')),
    'the install check still runs, with the stored task',
  )
  assert.equal(m.links.get('/i/current'), `releases/${SHA}`)
  assert.ok(
    m.log.some((line) => line.includes('work:checked') && line.includes('stored verdict')),
    m.log.join('\n'),
  )
  assert.equal(m.written.has(`/i/${PENDING}`), false, 'a finished Install leaves no record')
})

test('inst-3: the stored release check counts only for the same criteria; a failed one, or another running release, checks again', async () => {
  const failed = machine({ current: OLD, checks: 1 })
  assert.equal(await update(failed.deps), 1)
  assert.equal(JSON.parse(failed.written.get(`/i/${PENDING}`)!).releaseCheck.verdict, 'failed')
  const run = failed.deps.run
  let submits = 0
  failed.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[0] === 'work' && args[1] === 'submit') submits++
    return run(command, args, cwd)
  }
  assert.equal(await update(failed.deps), 1)
  assert.equal(submits, 1, 'a failed verdict is not a pass to skip')

  const moved = machine({ current: OLD })
  const revive = killAtSwitch(moved)
  assert.equal(await update(moved.deps), 1)
  revive()
  // The install now runs another release: the change is checked against it.
  const OTHER = 'c'.repeat(40)
  moved.links.set('/i/current', `releases/${OTHER}`)
  moved.dirs.add(`/i/releases/${OTHER}`)
  const before = moved.ran.length
  assert.equal(await update(moved.deps), 0)
  assert.ok(moved.ran.slice(before).some((line) => line.includes(`--against ${OTHER}`)))
})

test('inst-3: a different commit starts a new record', async () => {
  const m = machine({ current: OLD })
  m.written.set(
    `/i/${PENDING}`,
    JSON.stringify({
      commit: 'c'.repeat(40),
      built: true,
      releaseCheck: { work: 'work:old', verdict: 'succeeded', criteria: { event: 'pull_request', against: OLD } },
    }),
  )
  killAtSwitch(m)
  assert.equal(await update(m.deps), 1)
  const record = JSON.parse(m.written.get(`/i/${PENDING}`)!)
  assert.equal(record.commit, SHA)
  assert.equal(record.releaseCheck.work, 'work:checked')
  assert.ok(m.ran.some((line) => line.includes('pnpm build')))
})

// Item inst-5: the build of a commit is cached as a source to copy from.
const LOCK = 'lockfile: 9\n'
const CACHE = `/i/build-cache/${SHA}-${createHash('sha256').update(LOCK).digest('hex').slice(0, 16)}`

/** A machine whose `cp`, `mv` and `rm` change its directories, and whose `cp -al` may fail (another device). */
function cachingMachine(options: { linkFails?: boolean } = {}) {
  const m = machine({ current: OLD })
  const run = m.deps.run
  m.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (command === 'git' && args.includes('show') && args.includes(`${SHA}:pnpm-lock.yaml`)) {
      m.ran.push(['git', ...args].join(' '))
      return { status: 0, stdout: LOCK }
    }
    if (command === 'cp' || command === 'mv' || command === 'rm' || command === 'mkdir') {
      m.ran.push([command, ...args].join(' '))
      if (command === 'cp' && args[0] === '-al' && options.linkFails) return { status: 1, stdout: '' }
      if (command === 'mv') m.dirs.add(args[1]!)
      if (command === 'rm') for (const dir of [...m.dirs]) if (dir.startsWith(args.at(-1)!)) m.dirs.delete(dir)
      return { status: 0, stdout: '' }
    }
    return run(command, args, cwd)
  }
  return m
}

test('inst-5: a second Install of the same commit copies its release from the build cache and runs no pnpm build', async () => {
  const m = cachingMachine()
  assert.equal(await update(m.deps), 0)
  const first = m.ran.slice()
  const build = first.findIndex((line) => line.includes('pnpm build'))
  assert.ok(build >= 0)
  // Only the last build is kept, and it is written whole before it counts.
  assert.ok(
    first.slice(build).some((line) => line === 'rm -rf /i/build-cache'),
    first.join('\n'),
  )
  assert.ok(
    first.some((line) => line === `cp -al /i/releases/${SHA}/node_modules ${CACHE}.partial/`),
    first.join('\n'),
  )
  assert.ok(
    first.some((line) => line === `cp -a /i/releases/${SHA}/packages ${CACHE}.partial/`),
    first.join('\n'),
  )
  assert.ok(first.some((line) => line === `mv ${CACHE}.partial ${CACHE}`))

  // The same commit installed again in a release directory of its own (here: after it was removed).
  m.links.set('/i/current', `releases/${OLD}`)
  m.dirs.delete(`/i/releases/${SHA}`)
  const before = m.ran.length
  assert.equal(await update(m.deps), 0)
  const again = m.ran.slice(before)
  assert.ok(!again.some((line) => line.includes('pnpm build')), again.join('\n'))
  assert.ok(
    again.some((line) => line.startsWith('git -C /i/source worktree add')),
    'the release is its own worktree',
  )
  assert.ok(
    again.some((line) => line === `cp -al ${CACHE}/node_modules /i/releases/${SHA}/`),
    again.join('\n'),
  )
  assert.ok(
    again.some((line) => line === `cp -a ${CACHE}/packages /i/releases/${SHA}/`),
    again.join('\n'),
  )
  assert.ok(
    again.some((line) => line === `corepack pnpm install --frozen-lockfile --offline @/i/releases/${SHA}`),
    again.join('\n'),
  )
  assert.ok(m.log.some((line) => line.includes('build cache')))
})

test('inst-5: where hardlinks fail (another device), node_modules is copied', async () => {
  const m = cachingMachine({ linkFails: true })
  assert.equal(await update(m.deps), 0)
  assert.ok(
    m.ran.some((line) => line === `cp -a /i/releases/${SHA}/node_modules ${CACHE}.partial/`),
    m.ran.join('\n'),
  )
})

test('hasAfterInstall reads the YAML: a quoted key or one after a comment counts, a mention in a comment or a string does not', async () => {
  assert.equal(await hasAfterInstall('checks: []\nafterInstall:\n  - name: a\n    run: "true"\n'), true)
  assert.equal(await hasAfterInstall('checks: []\n# the install\n"afterInstall":\n  - name: a\n    run: "true"\n'), true)
  assert.equal(await hasAfterInstall("checks: []\n'afterInstall': []\n"), true)
  assert.equal(await hasAfterInstall('checks:\n  - name: a\n    run: echo\n# afterInstall:\n'), false)
  assert.equal(await hasAfterInstall('checks:\n  - name: a\n    run: |\n      echo\n      afterInstall:\n'), false)
})

test('the log says the skipped checks are not recorded when the verdict has no `skipped` field (a release before it)', async () => {
  const m = machine({ current: OLD })
  const run = m.deps.run
  m.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[0] === 'work' && args[1] === 'show')
      return {
        status: 0,
        stdout: JSON.stringify({ events: [{ type: 'verified', verdict: 'pass', reason: 'run: docs; skipped: web' }], state: { status: 'succeeded' } }),
      }
    return run(command, args, cwd)
  }
  assert.equal(await update(m.deps), 0)
  assert.ok(m.log.some((line) => line.includes('passed') && line.includes('skipped: not recorded')))
})

test('a check Work that keeps adding events is waited for past the --wait window; only a Work that goes quiet for the window is given up on', async () => {
  const m = machine({ current: OLD })
  const run = m.deps.run
  let shown = 0
  m.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[0] === 'work' && args[1] === 'show' && args[2] === 'work:checked') {
      shown++
      // 50 looks, 5 s apart, is 250 s: past the 60 s window, and each look finds one more event.
      const events = Array.from({ length: shown }, (_, i) => ({ type: 'attempt', n: i }))
      return { status: 0, stdout: JSON.stringify({ events, state: { status: shown < 50 ? 'running' : 'succeeded' } }) }
    }
    return run(command, args, cwd)
  }
  assert.equal(await update(m.deps), 0, m.log.join('\n'))
  assert.equal(shown, 50)
})

test('a check Work whose record stops changing for the --wait window is given up on', async () => {
  const m = machine({ current: OLD })
  const run = m.deps.run
  let shown = 0
  m.deps.run = async (command: string, args: string[], cwd?: string) => {
    if (args[0] === 'work' && args[1] === 'show' && args[2] === 'work:checked') {
      shown++
      return { status: 0, stdout: JSON.stringify({ events: [{ type: 'created' }], state: { status: 'running' } }) }
    }
    return run(command, args, cwd)
  }
  assert.equal(await update(m.deps), 1)
  assert.ok(shown > 1 && shown < 30, `${shown} looks`)
})

test('a Host that answers upgrading at its looks is said to be finishing its attempts, once', async () => {
  const m = machine({ current: OLD })
  let looks = 0
  const probe = async (_release: string, other?: () => void) => {
    if (++looks < 4) {
      other?.()
      return false
    }
    return true
  }
  assert.equal(await update({ ...m.deps, probe }), 0)
  assert.equal(looks, 4)
  assert.equal(m.log.filter((line) => /finishing its attempts/.test(line)).length, 1)
})

test('a Host that never answers upgrading is not said to be draining', async () => {
  const m = machine({ current: OLD })
  let looks = 0
  const probe = async () => ++looks >= 3
  assert.equal(await update({ ...m.deps, probe }), 0)
  assert.equal(m.log.filter((line) => /finishing its attempts/.test(line)).length, 0)
})

test("i-8: the update path reads verify.yaml of the release it installs, and a release still holds checks.yaml for the previous release's update", async () => {
  const m = machine({ current: OLD })
  assert.equal(await update(m.deps), 0)
  assert.ok(m.ran.some((line) => line.includes(`--workflow /i/releases/${SHA}/packages/workflows/verify.yaml --input`)))
  assert.ok(!m.ran.some((line) => line.includes('workflows/checks.yaml')))
  // The previous release's update.mjs reads checks.yaml of the release it installs (REMOVE with Item i-10).
  const kept = readFileSync(new URL('../../workflows/checks.yaml', import.meta.url), 'utf8')
  assert.match(kept, /Item i-10/)
  assert.match(kept, /^id: checks$/m)
})
