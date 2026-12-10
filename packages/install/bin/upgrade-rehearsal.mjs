#!/usr/bin/env node
// Runs git directly, not through @system/git: this file is plain JS that runs before any build, so the built package may not exist.
// The `upgrade` check of .system/checks.yaml (Item rb-1): rehearse a release before it is merged. Escaped defects 3, 7, 8 and the
// install assumptions of fl-6 showed only on an update from the previous release, so this runs one, with temporary homes only:
//   1. the last release (`origin/main`, else `main`; `--release <ref>`) is built as the install's first release, with a Host running it;
//   2. the commit under check (the working tree of this repository on top of HEAD; `--commit <ref>` uses a commit as it is) becomes
//      `main` of a local bare `origin`, with `dev` beside it (the afterInstall checks fetch it);
//   3. THAT install's `system update` runs (its Host drains and the supervisor starts the new code, as the user unit would).
// It passes only when the update ends with `current` on the new release and its afterInstall Verdict passed, and then a revert
// (`system update --to <last release>`, Item revert-1) ends with `current` back on the last release (its afterInstall Verdict passed).
// Item revertstore-1: after the revert the previous release's `work show` reads the Work the new release's afterInstall check wrote (a release
// that cannot read a record fails there, naming the Work). `--add-record-key <name>` adds that key to the stored record before the revert:
// neither release knows it, so the revert must end non-zero with `current` back on the new release and every row of the Work table as it was,
// and the rehearsal then fails naming the refusal and the record (a rollback never touches the store; a release that cannot read it is refused).
// What differs from a real update, so the rehearsal needs no network and stays short: the commit it installs has the `run` of each check
// of `.system/checks.yaml` replaced by `true` (the update's own run of the whole suite, `upgrade` included, would recurse). Every key,
// every `paths` and the `afterInstall` list are kept, so the old Host still reads the file as it would. `--add-check-key <name>` adds
// that key to the first check: the shape of Escaped defect 7, a key the running release refuses.
//   node packages/install/bin/upgrade-rehearsal.mjs [--release <ref>] [--commit <ref>] [--add-check-key <name>] [--add-record-key <name>] [--release-cache <dir>] [--keep]
//   `--release-cache <dir>` builds the last release once per commit in <dir>; a later rehearsal against the same commit copies the built
//   tree (and the pnpm store it filled) and runs no `pnpm install` or `pnpm build` for it. Both installs use one pnpm store in the scratch directory.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { releaseEntry } from './service.mjs'
import { parse, stringify } from 'yaml'
import { PENDING } from './records.mjs'
import { releaseLock, takeLock } from './build-lock.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const argv = process.argv.slice(2)
const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const keep = argv.includes('--keep')
const log = (line) => process.stdout.write(`upgrade-rehearsal: ${line}\n`)
class Failed extends Error {}

// The install's origin must look like GitHub (`system bootstrap check` refuses another), yet nothing may touch the network: git reaches
// `git@github.com:...` through this ssh stand-in, which runs the remote command (`git-upload-pack '<path>'`) on the local bare origin.
const ORIGIN_URL = 'git@github.com:rehearsal/system.git' // a stand-in: the rehearsal's own origin, named for no real owner
const SSH_STANDIN = (origin) =>
  [
    "import { spawnSync } from 'node:child_process'",
    `const origin = ${JSON.stringify(origin)}`,
    "const command = process.argv.at(-1).replace(/'[^']*'/, () => `'${origin}'`)",
    "process.exit(spawnSync('/bin/sh', ['-c', command], { stdio: 'inherit' }).status ?? 1)",
    '',
  ].join('\n')

const sh = (command, args, { cwd = repo, env = process.env, input } = {}) => {
  const ran = spawnSync(command, args, { cwd, env, input, encoding: 'utf8', maxBuffer: 1 << 28 })
  if (ran.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${ran.status ?? ran.signal}): ${ran.stderr || ran.stdout}`)
  return ran.stdout.trim()
}
const git = (...args) => sh('git', args)
const gitIn = (cwd, env, ...args) => sh('git', args, { cwd, env })

function releaseRef() {
  const wanted = option('--release')
  for (const ref of wanted ? [wanted] : ['origin/main', 'main']) {
    if (spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repo }).status === 0) return ref
  }
  throw new Error('no last release to rehearse from: no origin/main or main in this clone (pass --release <ref>)')
}

/** The commit under check, with each check's `run` replaced (see the header); a commit of the repository's own objects, in a scratch index. */
function rehearsalCommit(scratch) {
  const named = option('--commit')
  const head = git('rev-parse', 'HEAD')
  const index = { ...process.env, GIT_INDEX_FILE: join(scratch, 'index') }
  gitIn(repo, index, 'read-tree', named ?? head)
  if (!named) gitIn(repo, index, 'add', '-A') // the working tree as it is, so an uncommitted change is rehearsed too
  const file = parse(gitIn(repo, index, 'show', ':.system/checks.yaml'))
  file.checks = file.checks.map((check) => ({ ...check, run: 'true' }))
  const key = option('--add-check-key')
  if (key) file.checks[0][key] = 1
  const blob = sh('git', ['hash-object', '-w', '--stdin'], { input: stringify(file) })
  gitIn(repo, index, 'update-index', '--cacheinfo', `100644,${blob},.system/checks.yaml`)
  const tree = gitIn(repo, index, 'write-tree')
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'rehearsal',
    GIT_AUTHOR_EMAIL: 'rehearsal@localhost',
    GIT_COMMITTER_NAME: 'rehearsal',
    GIT_COMMITTER_EMAIL: 'rehearsal@localhost',
  }
  return gitIn(repo, env, 'commit-tree', tree, '-p', named ?? head, '-m', 'upgrade rehearsal: the commit under check')
}

/** Run `system host --supervise` of the install; resolves once the Host listens. */
function startHost(cli, env) {
  const child = spawn(process.execPath, [cli, 'host', '--supervise'], { env, stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  const exited = new Promise((done) => child.on('exit', (code) => done(code)))
  const listening = new Promise((ok, no) => {
    child.stderr.on('data', (data) => {
      stderr += data
      if (/listening on /.test(stderr)) ok()
    })
    void exited.then(() => no(new Error(`the Host exited before answering: ${stderr}`)))
  })
  return {
    listening,
    stderr: () => stderr,
    stop: async () => {
      child.kill('SIGTERM')
      const force = setTimeout(() => child.kill('SIGKILL'), 10_000)
      await exited
      clearTimeout(force)
    },
  }
}

async function rehearse(scratch) {
  const old = git('rev-parse', releaseRef())
  const next = rehearsalCommit(scratch)
  log(`the last release is ${old.slice(0, 12)}; the commit under check, as rehearsed, ${next.slice(0, 12)}`)
  const origin = join(scratch, 'origin.git')
  const install = join(scratch, 'i')
  const home = join(scratch, 'h')
  sh('git', ['init', '-q', '--bare', origin])
  const ssh = join(scratch, 'ssh.mjs')
  writeFileSync(ssh, SSH_STANDIN(origin))
  const gitEnv = { GIT_SSH_COMMAND: `${process.execPath} ${ssh}`, GIT_SSH_VARIANT: 'simple' }
  git('-c', 'core.hooksPath=/dev/null', 'push', '-q', origin, `${old}:refs/heads/main`)
  // The install `system update` leaves: source/, releases/<commit>, current.
  mkdirSync(join(install, 'releases'), { recursive: true })
  sh('git', ['clone', '-q', '--no-checkout', ORIGIN_URL, join(install, 'source')], { env: { ...process.env, ...gitEnv } })
  const release = join(install, 'releases', old)
  sh('git', ['-C', join(install, 'source'), 'worktree', 'add', '-q', '--detach', release, old])
  // corepack beside this Node, and that Node first on PATH for its shim (Item ns-2). One pnpm store in the scratch directory serves
  // this build and the install of the update (Item ckt-5).
  const corepack = join(dirname(process.execPath), 'corepack')
  const store = join(scratch, 'pnpm-store')
  const nodeEnv = { ...process.env, PATH: [dirname(process.execPath), process.env.PATH].filter(Boolean).join(':'), npm_config_store_dir: store }
  const build = () => {
    log(`building the last release in ${release}`)
    sh(corepack, ['pnpm', 'install', '--frozen-lockfile'], { cwd: release, env: nodeEnv })
    sh(corepack, ['pnpm', 'build'], { cwd: release, env: nodeEnv })
  }
  const cache = option('--release-cache')
  if (!cache) build()
  else {
    const entry = join(cache, old)
    const lock = `${entry}.lock`
    mkdirSync(cache, { recursive: true })
    for (;;) {
      const taken = await takeLock(lock, { ready: () => existsSync(join(entry, 'tree')) })
      if (taken === 'ready') {
        log(`reusing the built last release ${old.slice(0, 12)}`)
        sh('cp', ['-a', '--reflink=auto', `${join(entry, 'tree')}/.`, release])
        if (existsSync(join(entry, 'store'))) sh('cp', ['-a', '--reflink=auto', join(entry, 'store'), store])
        break
      }
      try {
        build()
        const partial = `${entry}.partial-${process.pid}`
        rmSync(partial, { recursive: true, force: true })
        mkdirSync(partial, { recursive: true })
        sh('cp', ['-a', '--reflink=auto', release, join(partial, 'tree')])
        rmSync(join(partial, 'tree', '.git'), { force: true })
        if (existsSync(store)) sh('cp', ['-a', '--reflink=auto', store, join(partial, 'store')])
        renameSync(partial, entry)
      } finally {
        releaseLock(lock)
      }
      break
    }
  }
  sh('ln', ['-s', `releases/${old}`, join(install, 'current')])
  // The entry of the release `current` points to NOW: the `bin` field of its packages/cli/package.json, else the older paths (the last release
  // may be from before the field; the old paths go with release B of ADR-0024). It is asked again after the update, which changes `current`.
  const cliNow = () => releaseEntry(join(install, 'current'), existsSync)
  const cli = cliNow()
  const env = {
    ...process.env,
    DSH_HOME: home,
    // The home of the user's skills (`system update` links the skill item-line there): a temporary one, never the real home.
    HOME: join(scratch, 'u'),
    SYSTEM_INSTALL: install,
    SYSTEM_NO_SERVICE: '1',
    SYSTEM_OPERATOR_ID: 'rehearsal',
    npm_config_store_dir: store,
    ...gitEnv,
  }
  delete env.SYSTEM_CODE
  sh(process.execPath, [cli, 'init'], { env })
  const host = startHost(cli, env)
  try {
    await host.listening
    log("the last release's Host is up; publishing the commit under check as main (and dev) of the local origin")
    git('-c', 'core.hooksPath=/dev/null', 'push', '-q', '--force', origin, `${next}:refs/heads/main`, `${next}:refs/heads/dev`)
    const updateWith = (extra) =>
      new Promise((done) => {
        const child = spawn(process.execPath, [cliNow(), 'update', ...extra, '--wait', '5'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
        let output = ''
        for (const stream of [child.stdout, child.stderr])
          stream.on('data', (data) => {
            output += data
            process.stdout.write(data)
          })
        child.on('exit', (code) => done({ code, output }))
      })
    const updateTo = (commit) => updateWith(['--to', commit])
    const updated = await updateWith([])
    const current = (() => {
      try {
        return readlinkSync(join(install, 'current'))
      } catch {
        return undefined
      }
    })()
    if (updated.code !== 0 || current !== `releases/${next}`) {
      const named = updated.output
        .trim()
        .split('\n')
        .filter((line) => /failed|invalid|refus|unknown|Unrecognized|error/i.test(line))
        .slice(-6)
        .join('\n')
      throw new Failed(
        `\`system update\` of the last release exited ${updated.code} with current ${current ?? 'unset'} (wanted releases/${next}):\n${named || updated.output.trim().split('\n').slice(-6).join('\n')}`,
      )
    }
    // A passed install check removes the Install record; a failed one switches back and leaves `installCheck: { verdict: 'failed' }` in it.
    if (existsSync(join(install, PENDING)))
      throw new Failed('the update kept the new release but its afterInstall Verdict did not pass (the Install record is still there)')
    log(`ok: current is ${next.slice(0, 12)} and its afterInstall checks passed`)
    // The Work the afterInstall check wrote: the update logs `...passed: <Work ID>` (its own format, update.mjs).
    const installWork = updated.output
      .split('\n')
      .map((line) => line.split('passed: ').at(1)?.trim())
      .findLast((id) => id?.startsWith('work:'))
    if (!installWork) throw new Failed('the update passed its afterInstall checks but named no Work for them')
    const rows = () => {
      const db = new DatabaseSync(join(home, 'system', 'state.sqlite'), { readOnly: true })
      try {
        return JSON.stringify(db.prepare('SELECT key, value FROM u_system_work_work ORDER BY key').all())
      } finally {
        db.close()
      }
    }
    const recordKey = option('--add-record-key')
    if (recordKey) {
      // The Work is terminal, so the running Host does not write it again.
      const db = new DatabaseSync(join(home, 'system', 'state.sqlite'))
      try {
        const row = db.prepare('SELECT value FROM u_system_work_work WHERE key = ?').get(installWork)
        if (!row) throw new Failed(`${installWork} is not in the Work table`)
        db.prepare('UPDATE u_system_work_work SET value = ? WHERE key = ?').run(JSON.stringify({ ...JSON.parse(row.value), [recordKey]: 1 }), installWork)
      } finally {
        db.close()
      }
    }
    const rowsBefore = rows()

    // Item revert-1: the way back. The new release's `system update --to` (cli follows `current`) switches to the previous release
    // through the same drain and afterInstall check; the supervisor starts the old code again.
    log(`reverting to the previous release ${old.slice(0, 12)} with \`system update --to\``)
    const reverted = await updateTo(old)
    const back = (() => {
      try {
        return readlinkSync(join(install, 'current'))
      } catch {
        return undefined
      }
    })()
    if (recordKey) {
      if (back === `releases/${old}`)
        throw new Failed(
          `the revert kept the previous release ${old.slice(0, 12)}, a release that cannot read the store: ${installWork} has the key ${recordKey}`,
        )
      if (reverted.code === 0 || back !== `releases/${next}`)
        throw new Failed(
          `\`system update --to ${old.slice(0, 12)}\` exited ${reverted.code} with current ${back ?? 'unset'} (wanted a refusal and releases/${next})`,
        )
      if (rows() !== rowsBefore) throw new Failed(`the revert changed the rows of the Work table (${installWork} had the key ${recordKey})`)
      const named = host
        .stderr()
        .split('\n')
        .filter((line) => line.includes(installWork))
        .slice(-3)
        .join('\n')
      throw new Failed(
        `the previous release ${old.slice(0, 12)} refused the revert: record ${installWork} with the key ${recordKey} does not match its schema; current is ${back}, the new release, and the rows of the Work table are unchanged${named ? `:\n${named}` : ''}`,
      )
    }
    if (reverted.code !== 0 || back !== `releases/${old}`) {
      const named = reverted.output
        .trim()
        .split('\n')
        .filter((line) => /failed|invalid|refus|unknown|not in|error/i.test(line))
        .slice(-6)
        .join('\n')
      throw new Failed(
        `\`system update --to ${old.slice(0, 12)}\` exited ${reverted.code} with current ${back ?? 'unset'} (wanted releases/${old}):\n${named || reverted.output.trim().split('\n').slice(-6).join('\n')}`,
      )
    }
    const hadChecks = Object.hasOwn(parse(git('show', `${old}:.system/checks.yaml`)) ?? {}, 'afterInstall')
    if (hadChecks && existsSync(join(install, PENDING)))
      throw new Failed('the revert switched to the previous release but its afterInstall Verdict did not pass (the Install record is still there)')
    // The revert ran the new release's `system update`, which links the skill item-line through `current` (ADR-0029 decision 5).
    const skill = join(env.HOME, '.claude', 'skills', 'item-line')
    const linked = (() => {
      try {
        return readlinkSync(skill)
      } catch {
        return undefined
      }
    })()
    if (linked !== join(install, 'current', '.agents', 'skills', 'item-line'))
      throw new Failed(`the update did not link the skill item-line: ${skill} is ${linked ?? 'missing'}`)
    // The previous release's own CLI (`current` is back on it): it reads the Work the new release wrote.
    const shown = spawnSync(process.execPath, [cliNow(), 'work', 'show', installWork], { env, encoding: 'utf8', maxBuffer: 1 << 28 })
    const record = (() => {
      try {
        return JSON.parse(shown.stdout)
      } catch {
        return undefined
      }
    })()
    if (shown.status !== 0 || record?.events?.at(-1)?.type !== 'terminal')
      throw new Failed(
        `the previous release ${old.slice(0, 12)} cannot show ${installWork} after the revert (exit ${shown.status}, last event ${record?.events?.at(-1)?.type ?? 'unreadable'}): ${shown.stderr.trim().split('\n').slice(-3).join('\n')}`,
      )
    log(`ok: the previous release read ${installWork} after the revert, with its terminal event`)
    log(`ok: reverted to ${old.slice(0, 12)}${hadChecks ? ' and its afterInstall checks passed' : ''}`)
  } finally {
    await host.stop()
  }
}

const scratch = mkdtempSync(join(tmpdir(), 'upg-'))
try {
  await rehearse(scratch)
  console.log('upgrade rehearsal passed')
} catch (error) {
  console.log(`upgrade rehearsal failed: ${error instanceof Failed ? error.message : (error.stack ?? error)}`)
  process.exitCode = 1
} finally {
  if (keep) log(`kept ${scratch}`)
  else {
    rmSync(scratch, { recursive: true, force: true })
  }
}
