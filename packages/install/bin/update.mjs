// `system update`: switch the install to the newest commit of `main`, and only to code that
// passed its own required checks on this machine. Plain JavaScript that needs no build, like service.mjs.
//
// The install (`~/.system`): `release/`, a clone of the origin; `releases/<commit>/`, one worktree of it per
// commit, installed and built, never edited by hand; `current`, the link to the release the Host runs.
// The steps, each stopping the update when it fails, with `current` left where it was:
//   1. fetch `main`; the commit already current is nothing to do; else ask the Host to start no new Worker attempt until the update
//      ends (`records.mjs`, Item inst-2), so the drain of step 5 overlaps the build and the check;
//   2. add its release and build it (`pnpm install --frozen-lockfile`, `pnpm build`);
//   3. check it by a System Work: `packages/workflows/verify.yaml` on a task whose base is that commit, so
//      the evidence is a Work bound to the exact commit (the Host's `code.required-checks`). With a
//      `current`, the commit is a change from it (`task new --against`, the base's `parent`): the
//      verifier runs the checks `paths` selects for the files that differ between the two releases, from
//      the new commit's own `.system/checks.yaml`; the first install checks the whole commit. As the event `release` (a check's
//      `on:`, Item ct-1) when the running release's verifiers know `repo-checks-release-v1`, else as `pull_request`;
//   4. switch `current` (a new link renamed over it, so the switch is atomic);
//   5. ask the Host, as a client of the new code, until it runs it: a hello of other code makes a Host
//      whose `current` changed drain and exit 75, and the unit starts the new code (D). If it does not
//      come up in time, switch `current` back; the unit's next start runs the code before.
//   6. verify it on the install (Item fl-5): when the commit's `.system/checks.yaml` lists `afterInstall` checks, run them
//      as a Work of the verifier `release.install-check` (the Host runs the new code, so it knows the verifier; its workflow
//      is written here, not pinned by a file of the repository, the Q0 rule), bound to the commit. A failed check switches
//      `current` back and the Host is asked to run the release before; the failed check is named.
// Step 2 copies from `build-cache/<commit>-<lockfile hash>`, the last build, when it is there (Item inst-5).
// Each step passed is kept in the Install record (`records.mjs`, Item inst-3), so `system update` run again for the same commit goes on
// from the first step not yet passed. The releases other than the current one and the one before are removed.
// `system update --to <release>` (Item revert-1) is the way back: it switches `current` to a kept release through steps 4-6 only.
import { createHash } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { installCheckPending, readInstallRecord, removeHold, removeInstallRecord, updateAlive, writeHold, writeInstallRecord } from './records.mjs'
import { launcherText, linkItemSkill, releaseEntry, releaseWorkflow, unitOverlays } from './service.mjs'

/**
 * Whether a `.system/checks.yaml` has an `afterInstall` key, read with the YAML parser (the `yaml` package of the verifiers row, in this
 * release's node_modules: this file is plain JavaScript with no build, so it reaches it by path), not by a line pattern: a quoted key or
 * one after a comment is the same key to the verifiers.
 * It reads the YAML itself rather than through `parseChecksFile` of `@system/work`: this script runs unbuilt, so no workspace package is loaded.
 */
export async function hasAfterInstall(yamlText) {
  const { parse } = await import('yaml')
  const doc = parse(yamlText)
  return doc !== null && typeof doc === 'object' && !Array.isArray(doc) && Object.hasOwn(doc, 'afterInstall')
}

/** The Work of the install check: a verify step of `release.install-check`, its input the release commit's task. */
const INSTALL_CHECK_WORKFLOW = `# Written by \`system update\` (Item fl-5); not a file of the repository, so no Workflow pins the verifier (Q0).
schema: system.workflow/v1
id: install-check
version: 1
steps:
  - id: install
    verify:
      capability: release.install-check
      subject: $work.input
      criteria: install-check-v1
`

/**
 * The Work of the release check when the running Host knows the criteria `repo-checks-release-v1` (Item ct-1): the checks that name
 * `on: [release]` run, and those that name only other events do not. Written here, not a file of the repository, so no Workflow pins
 * the new criteria before the running release knows it (the Q0 rule); an older running Host gets `verify.yaml`, as before.
 */
const RELEASE_CHECK_WORKFLOW = `# Written by \`system update\` (Item ct-1); not a file of the repository, so no Workflow pins the criteria (Q0).
schema: system.workflow/v1
id: release-check
version: 1
steps:
  - id: checks
    verify:
      capability: code.required-checks
      subject: $work.input
      criteria: repo-checks-release-v1
`

const DEFAULT_WAIT_MS = 75 * 60_000
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'held'])

/**
 * Wait for `workId` by polling `work show` until it reaches a terminal state (`succeeded`, `failed`, `cancelled`, `held`)
 * or its record has not changed for `waitMs`: a Work that keeps adding events is progressing and is waited for, however long it
 * takes (AGENTS.md, "No petty failures"). Fails closed (no terminal status, with `error`) when the Work cannot be read or goes quiet.
 */
async function waitForWork({ show, workId, sleep, now, waitMs }) {
  let until = now() + waitMs
  let seen = -1
  for (;;) {
    const shown = await show()
    if (shown.status !== 0) {
      return { status: undefined, stdout: shown.stdout, error: `cannot read ${workId}: status ${shown.status}` }
    }
    let record
    try {
      record = JSON.parse(shown.stdout)
    } catch {
      return { status: undefined, stdout: shown.stdout, error: `cannot read ${workId}: invalid JSON` }
    }
    const status = record?.state?.status
    if (typeof status !== 'string') {
      return { status: undefined, stdout: shown.stdout, error: `cannot read ${workId}: missing state.status` }
    }
    if (TERMINAL.has(status)) {
      return { status, record, stdout: shown.stdout, reason: typeof record.state.reason === 'string' ? record.state.reason : undefined }
    }
    const events = Array.isArray(record.events) ? record.events.length : 0
    if (events !== seen) {
      seen = events
      until = now() + waitMs
    }
    if (now() >= until) {
      return {
        status: undefined,
        stdout: shown.stdout,
        error: `timed out waiting for ${workId} (${status}): no new event for ${Math.round(waitMs / 60_000)} min`,
      }
    }
    await sleep(5000)
  }
}

/**
 * Complete the install check the record names: submit the install-check Work with the NEW release's client (the Host runs it, and
 * refuses an older client), remove the record on a pass, and on a failure switch `current` back to the release before and remove it
 * (the Host then upgrades to that code). Called by `system update` once the Host runs the release, and by the Host that starts on it
 * when the update was killed (`system update --finish-pending`). Resolves whether the check passed (true when no record).
 */
export async function finishInstallCheck({
  install,
  run,
  read,
  write,
  remove,
  exists,
  switchLink,
  log,
  sleep = defaultSleep,
  now = Date.now,
  waitMs = DEFAULT_WAIT_MS,
}) {
  const io = { read, write, remove }
  const { record, invalid } = readInstallRecord(io, install)
  if (invalid) log(`${invalid}; no install check to finish`)
  if (!record || !installCheckPending(record)) return true
  const { commit, previous, task, workflow } = record
  // A failed check switches back; the record keeps the steps that passed, so the Install of this commit can resume (Item inst-3).
  const failed = (work) => writeInstallRecord(io, install, { ...record, previous: undefined, workflow: undefined, installCheck: { work, verdict: 'failed' } })
  const newCli = releaseEntry(join(install, 'releases', commit), exists, read)
  // The workflow file is written by the update; a killed one may not have left it intact, so write it again.
  write(workflow, INSTALL_CHECK_WORKFLOW)
  log(`verifying the install of ${commit.slice(0, 12)} with its afterInstall checks, as a System Work`)
  const installed = await run(process.execPath, [newCli, 'work', 'submit', '--workflow', workflow, '--input', task])
  const installWork = installed.stdout
    .split('\n')
    .find((line) => line.startsWith('work:'))
    ?.trim()
  if (!installWork) {
    const reason = lastLine(installed.stdout) || 'no Work ID printed'
    switchLink(join(install, 'current'), previous)
    failed(null)
    log(`the install checks of ${commit.slice(0, 12)} failed (no Work ID printed): ${reason}; switched back to ${previous}, asking the Host to run it`)
    return false
  }
  const result = await waitForWork({ show: () => run(process.execPath, [newCli, 'work', 'show', installWork]), workId: installWork, sleep, now, waitMs })
  if (result.status !== 'succeeded') {
    const reason = result.error ?? result.reason ?? /"reason":\s*"((?:[^"\\]|\\.)*)"/.exec(result.stdout)?.[1] ?? (lastLine(result.stdout) || result.status)
    switchLink(join(install, 'current'), previous)
    failed(installWork)
    log(`the install checks of ${commit.slice(0, 12)} failed (${installWork}): ${reason}; switched back to ${previous}, asking the Host to run it`)
    return false
  }
  removeInstallRecord(io, install)
  log(`the install checks of ${commit.slice(0, 12)} passed: ${installWork}`)
  return true
}

/**
 * `system update --finish-pending`, run by a Host that started on `commit` (its own release): complete the pending install check
 * when the record is for that commit and the `system update` that wrote it is gone (a live one completes it itself).
 */
export async function finishPending({ install, commit, alive, ...deps }) {
  const { record, invalid } = readInstallRecord(deps, install)
  if (invalid) deps.log(`${invalid}; no install check to finish`)
  if (!record || !installCheckPending(record)) return 0
  if (record.commit !== commit) return 0
  if (updateAlive(record, alive)) return 0
  return (await finishInstallCheck({ install, ...deps })) ? 0 : 1
}

/**
 * Wait until a Host runs `release` (Item safeup-2). Resolves undefined when it does, else `{ failed, journal }` once `waitMs` is
 * over or, sooner, once the systemd unit `system` has failed (`systemctl --user is-failed`), with the last lines of its journal.
 * Without a `unit` (no systemd) only the time limit applies. The clock counts only while no Host answers (Item updwait-1): a look
 * at which a Host of another release answers (`probe` calls its second argument) is that Host draining, and starts the count again.
 */
async function waitForHost({ unit, run, probe, release, sleep, now, waitMs, log }) {
  let until = now() + waitMs
  let said = false
  for (;;) {
    let other = false
    if (await probe(release, () => (other = true))) return undefined
    if (other) {
      until = now() + waitMs
      if (!said) {
        said = true
        log('the Host of the release before is finishing its attempts; it restarts on the new code when they are done, and the wait counts from its exit')
      }
    }
    if (unit !== undefined) {
      const state = await run('systemctl', ['--user', 'is-failed', 'system'])
      if (state.status === 0 && state.stdout.trim() === 'failed') {
        const journal = (await run('journalctl', ['--user', '-u', 'system', '-n', '20', '--no-pager'])).stdout.trim()
        return { failed: true, journal }
      }
    }
    if (now() >= until) return { failed: false }
    await sleep(5000)
  }
}

/**
 * Copy `from` into the directory `to` with hardlinks (`cp -al`), else, across devices, as a copy: for `node_modules`, whose files
 * pnpm already links from its store and nothing changes in place. Resolves the copy's result.
 */
async function linkInto(run, from, to) {
  const linked = await run('cp', ['-al', from, `${to}/`])
  if (linked.status === 0) return linked
  await run('rm', ['-rf', join(to, basename(from))])
  return run('cp', ['-a', from, `${to}/`])
}

/**
 * Item inst-5: fill a new release from the build cache: `node_modules` linked, `packages` (with each package's `lib/` and
 * `*.tsbuildinfo`) copied, so the release shares no file it builds; `pnpm install --frozen-lockfile --offline` confirms the
 * dependencies. Resolves false when a step fails, and the release is then built as before.
 */
async function fromCache({ run, corepack, cache, release, commit, log }) {
  log(`copying the build of ${commit.slice(0, 12)} from the build cache ${cache} into ${release}; no pnpm build`)
  for (const step of [
    () => linkInto(run, join(cache, 'node_modules'), release),
    () => run('cp', ['-a', join(cache, 'packages'), `${release}/`]),
    () => run(corepack, ['pnpm', 'install', '--frozen-lockfile', '--offline'], release),
  ]) {
    const result = await step()
    if (result.status !== 0) {
      log(`the copy from the build cache failed (status ${result.status}); building instead`)
      return false
    }
  }
  return true
}

/**
 * Keep this build as the cache (Item inst-5): only the last build is kept, so `build-cache/` is removed first; the entry is written
 * as `<entry>.partial` and renamed when whole, so a half-written one is never used. A failure is logged, never the update's.
 */
async function keepBuild({ run, cache, release, log }) {
  const partial = `${cache}.partial`
  for (const step of [
    () => run('rm', ['-rf', dirname(cache)]),
    () => run('mkdir', ['-p', partial]),
    () => linkInto(run, join(release, 'node_modules'), partial),
    () => run('cp', ['-a', join(release, 'packages'), `${partial}/`]),
    () => run('mv', [partial, cache]),
  ]) {
    const result = await step()
    if (result.status !== 0) {
      await run('rm', ['-rf', partial])
      log(`could not keep the build in the build cache (status ${result.status}); the next Install of this commit builds again`)
      return
    }
  }
}

/** The last line of a command's output. */
const lastLine = (text) => text.trim().split('\n').at(-1) ?? ''

/**
 * `system update --to <release>` (Item revert-1): switch `current` to a release kept in `releases/` (the one before, normally) through
 * the same switch, drain and afterInstall check as an update; no fetch, build or release check, the kept release passed them when it
 * was installed. A release not in `releases/` is refused and nothing changes. A failed afterInstall check, or a Host that does not come
 * up, switches back to the release the revert left. `to` is a commit or a unique prefix of one.
 */
/** The install's entry `<install>/bin/system` (lay-2), written before `current` is switched, so it is there for the new code. */
function writeLauncher(write, install) {
  write(join(install, 'bin', 'system'), launcherText(), 0o755)
}

/** The skill `item-line` linked into the user's skills, before `current` is switched, so the link is there for the new code. */
const linkSkill = ({ install, home, readlink, exists, switchLink, mkdir, log }) => {
  try {
    linkItemSkill({ install, home, readlink, exists, switchLink, mkdir: mkdir ?? (() => {}), log })
  } catch (error) {
    log(`skill item-line was not linked: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function revert({
  install,
  home,
  mkdir,
  to,
  unit,
  cli,
  run,
  write,
  read,
  remove,
  exists,
  readlink,
  switchLink,
  releases,
  probe,
  sleep,
  now,
  log,
  waitMs,
}) {
  const repo = join(install, 'source')
  const link = join(install, 'current')
  const kept = releases().filter((name) => name === to || (to.length >= 7 && name.startsWith(to)))
  const exact = kept.find((name) => name === to)
  const commit = exact ?? (kept.length === 1 ? kept[0] : undefined)
  if (!commit) {
    log(`${to} is ${kept.length > 1 ? 'ambiguous' : 'not in releases/'} (kept: ${releases().join(', ') || 'none'}); current stays ${readlink(link) ?? 'unset'}`)
    return 1
  }
  const before = readlink(link)
  if (before === `releases/${commit}`) {
    log(`${commit.slice(0, 12)} is already current`)
    return 0
  }
  const release = join(install, 'releases', commit)
  try {
    const listed = (await run('git', ['-C', repo, 'show', `${commit}:.system/checks.yaml`])).stdout
    const pending = (await hasAfterInstall(listed)) && before !== undefined
    let task
    if (pending) {
      const made = await run(cli, ['task', 'new', '--text', `Revert check of ${commit} for the install`, '--repo', repo, '--ref', commit])
      if (made.status !== 0) throw new Error(`system task new failed with status ${made.status}`)
      task = made.stdout.trim()
      write(join(install, 'install-check.yaml'), INSTALL_CHECK_WORKFLOW)
      writeInstallRecord({ write }, install, { commit, previous: before, task, workflow: join(install, 'install-check.yaml'), updatePid: process.pid })
    }
    writeLauncher(write, install)
    linkSkill({ install, home, readlink, exists, switchLink, mkdir, log })
    switchLink(link, `releases/${commit}`)
    log(`reverted: current is ${commit.slice(0, 12)}; waiting for the Host to drain and start it`)
    if (before === undefined) return 0
    const down = await waitForHost({ unit, run, probe, release, sleep, now, waitMs, log })
    if (down) {
      switchLink(link, before)
      removeInstallRecord({ remove }, install)
      if (down.failed) await run('systemctl', ['--user', 'reset-failed', 'system']).then(() => run('systemctl', ['--user', 'start', 'system']))
      log(
        `the Host did not come up on ${commit.slice(0, 12)} (${down.failed ? `the unit failed:\n${down.journal}` : `not within ${Math.round(waitMs / 60_000)} min`}); switched back to ${before}`,
      )
      return 1
    }
    log(`the Host runs ${commit.slice(0, 12)}`)
    if (pending && !(await finishInstallCheck({ install, run, read, write, remove, exists, switchLink, log, sleep, now, waitMs }))) {
      const back = now() + waitMs
      while (!(await probe(join(install, before))) && now() < back) await sleep(5000)
      return 1
    }
    return 0
  } catch (error) {
    log(`${error.message}; current stays where it was`)
    return 1
  }
}

export async function update({ to, ...deps }) {
  if (to !== undefined) return revert({ to, ...deps })
  return upgrade(deps)
}

async function upgrade({
  install,
  home,
  mkdir,
  cli,
  origin,
  unit,
  run,
  write,
  read,
  remove,
  exists,
  readlink,
  switchLink,
  releases,
  probe,
  sleep,
  now,
  log,
  waitMs,
}) {
  const repo = join(install, 'source')
  const link = join(install, 'current')
  // corepack beside the Node running this (Item ns-2); its `pnpm` shim finds `node` on the PATH `run` is given, which starts with that Node's directory.
  const corepack = join(dirname(process.execPath), 'corepack')
  const git = (...args) => run('git', ['-C', repo, ...args])
  const must = async (what, ran) => {
    const result = await ran
    if (result.status !== 0) throw new Error(`${what} failed with status ${result.status}`)
    return result.stdout
  }
  let since
  try {
    if (!exists(repo)) await must('git clone', run('git', ['clone', '--no-checkout', origin, repo]))
    await must('git fetch', git('fetch', '--quiet', 'origin', 'main'))
    const commit = lastLine(await must('git rev-parse', git('rev-parse', 'FETCH_HEAD')))
    const before = readlink(link)
    const { record: stored, invalid } = readInstallRecord({ read }, install)
    if (invalid) log(`${invalid}; it is replaced by a new Install record`)
    if (before === `releases/${commit}`) {
      const waiting = stored?.commit === commit && installCheckPending(stored)
      log(
        `${commit.slice(0, 12)} is already current${waiting ? '; its install check is pending, and the Host that runs it finishes it (`system update --finish-pending`)' : ''}`,
      )
      return 0
    }
    // The Install record (Item inst-3): the steps this commit has passed; another commit's record is replaced.
    let record = stored?.commit === commit ? stored : { commit }
    const save = (fields) => {
      record = { ...record, ...fields, updatePid: process.pid }
      writeInstallRecord({ write }, install, record)
    }
    if (stored && stored.commit !== commit) log(`a new Install of ${commit.slice(0, 12)}: the record of ${String(stored.commit).slice(0, 12)} is replaced`)
    else if (stored)
      log(
        `resuming the Install of ${commit.slice(0, 12)}: ${['built', 'profile', 'releaseCheck'].filter((step) => record[step] !== undefined).join(', ') || 'no step'} recorded`,
      )
    save({})
    since = new Date(now()).toISOString()
    writeHold({ write }, install, { commit, pid: process.pid, since })
    log(
      `asked the Host to start no new Worker attempt from ${since} while this update builds and checks ${commit.slice(0, 12)} (verify and effect attempts still start); the hold ends with the update`,
    )
    const release = join(install, 'releases', commit)
    if (record.built === true && exists(release)) log(`${commit.slice(0, 12)} is built in ${release} (the Install record)`)
    else {
      if (!exists(release)) await must('git worktree add', git('worktree', 'add', '--detach', release, commit))
      // Item inst-5: the last build, by commit and lockfile, is a source to copy from; the release stays a directory of its own.
      const locked = await git('show', `${commit}:pnpm-lock.yaml`)
      const cache =
        locked.status === 0 ? join(install, 'build-cache', `${commit}-${createHash('sha256').update(locked.stdout).digest('hex').slice(0, 16)}`) : undefined
      if (!(cache && exists(cache) && (await fromCache({ run, corepack, cache, release, commit, log })))) {
        log(`building ${commit.slice(0, 12)} in ${release}`)
        await must('pnpm install', run(corepack, ['pnpm', 'install', '--frozen-lockfile'], release))
        await must('pnpm build', run(corepack, ['pnpm', 'build'], release))
        if (cache) await keepBuild({ run, cache, release, log })
      }
      save({ built: true })
    }

    // Item safeup-1: prove the new release composes with the installed Host unit's overlays before checking or switching.
    const installedUnit = unit ? read(unit) : undefined
    if (installedUnit !== undefined) {
      const overlays = unitOverlays(installedUnit)
      // The trial passed for this unit and these overlays as they are now; any change tries again.
      const profile = createHash('sha256')
        .update(JSON.stringify([installedUnit, ...overlays.map((overlay) => read(overlay) ?? null)]))
        .digest('hex')
      if (record.profile === profile) log(`${commit.slice(0, 12)} composed with this Host unit's profile before (the Install record)`)
      else {
        log(`checking ${commit.slice(0, 12)} against the Host unit's profile`)
        const composed = await run(process.execPath, [
          releaseEntry(release, exists, read),
          ...overlays.flatMap((overlay) => ['--patch', overlay]),
          '--dump-config',
        ])
        if (composed.status !== 0) {
          const output = composed.stdout.trim()
          log(
            `the new release ${commit.slice(0, 12)} failed to compose with the Host unit's profile (status ${composed.status})${output ? `:\n${output}` : ''}; current stays ${before ?? 'unset'}`,
          )
          return 1
        }
        save({ profile })
      }
    }

    // The commit `current` points to, when it is a release of this install; the new commit is checked as a change from it.
    const running = before?.startsWith('releases/') ? before.slice('releases/'.length) : undefined
    // The release event (ct-1) only when the Host that runs now knows its criteria: the checks-file module of work names it. A running release from
    // before that module (the last one with the criteria in verifiers' checks.ts) is read at its old path too; REMOVE the old path once no install runs such a release.
    const knowsRelease =
      running !== undefined &&
      ['work/src/checks-file.ts', 'verifiers/src/checks.ts'].some((file) =>
        (read(join(install, 'releases', running, 'packages', ...file.split('/'))) ?? '').includes('repo-checks-release-v1'),
      )
    // What the verdict depends on besides the commit: the event its checks are selected for and the release it is a change from.
    const criteria = { event: knowsRelease ? 'release' : 'pull_request', against: running ?? null }
    let task = record.task
    const passed =
      record.releaseCheck?.verdict === 'succeeded' && JSON.stringify(record.releaseCheck.criteria) === JSON.stringify(criteria) && typeof task === 'string'
    if (passed)
      log(
        `the checks of ${commit.slice(0, 12)} passed before: ${record.releaseCheck.work}, the stored verdict for the same criteria (${criteria.event}${running ? `, compared with ${running.slice(0, 12)}` : ''}); no second release check`,
      )
    else {
      log(
        `checking ${commit.slice(0, 12)} with its required checks, as a System Work${running ? `, as a change from the running release ${running.slice(0, 12)}` : ' (the first install: the whole commit)'}`,
      )
      task = (
        await must(
          'system task new',
          run(cli, [
            'task',
            'new',
            '--text',
            `Release check of ${commit} for the install`,
            '--repo',
            repo,
            '--ref',
            commit,
            ...(running ? ['--against', running] : []),
          ]),
        )
      ).trim()
      save({ task, releaseCheck: undefined })
      if (knowsRelease) write(join(install, 'release-check.yaml'), RELEASE_CHECK_WORKFLOW)
      const checked = await run(cli, [
        'work',
        'submit',
        '--workflow',
        knowsRelease ? join(install, 'release-check.yaml') : releaseWorkflow(release, 'verify.yaml'),
        '--input',
        task,
      ])
      const work = checked.stdout
        .split('\n')
        .find((line) => line.startsWith('work:'))
        ?.trim()
      if (!work) {
        const compared = running ? `compared with ${running.slice(0, 12)}; skipped: none` : 'whole commit, none skipped'
        log(`the checks of ${commit.slice(0, 12)} failed (no Work ID printed; ${compared}); current stays ${before ?? 'unset'}`)
        return 1
      }
      const result = await waitForWork({ show: () => run(cli, ['work', 'show', work]), workId: work, sleep, now, waitMs })
      // The verdict's `skipped` field names the checks it left out; a release before it recorded none says so.
      const recorded = result.record?.events?.findLast((e) => e.type === 'verified' && Array.isArray(e.skipped))?.skipped
      const skipped = recorded === undefined ? 'not recorded' : recorded.join(', ') || 'none'
      const compared = running ? `compared with ${running.slice(0, 12)}; skipped: ${skipped}` : 'whole commit, none skipped'
      // An unreadable Work is no verdict to store.
      if (result.status !== undefined) save({ releaseCheck: { work, verdict: result.status, criteria } })
      if (result.status !== 'succeeded') {
        log(`the checks of ${commit.slice(0, 12)} failed (${work}${result.error ? `: ${result.error}` : ''}; ${compared}); current stays ${before ?? 'unset'}`)
        return 1
      }
      log(`the checks of ${commit.slice(0, 12)} passed: ${work} (${compared})`)
    }

    // The afterInstall checks of this commit, run against the installed release (not the checkout). When there are any, the switch
    // leaves a record (Item upd-1): a killed update, or a Host that restarts, still finds the check to complete.
    const listed = (await git('show', `${commit}:.system/checks.yaml`)).stdout
    const pending = (await hasAfterInstall(listed)) && before !== undefined
    if (pending) {
      write(join(install, 'install-check.yaml'), INSTALL_CHECK_WORKFLOW)
      save({ previous: before, workflow: join(install, 'install-check.yaml'), installCheck: 'pending' })
    }
    writeLauncher(write, install)
    linkSkill({ install, home, readlink, exists, switchLink, mkdir, log })
    switchLink(link, `releases/${commit}`)
    if (!before) {
      removeInstallRecord({ remove }, install)
      log(
        `current is ${commit.slice(0, 12)}, the first install: link \`${join(install, 'bin', 'system')}\` as \`system\` on PATH, run \`system init\` and \`systemctl --user enable --now system\` (docs/operations/install-and-update.md, "Install and start")`,
      )
      return 0
    }
    log(`current is ${commit.slice(0, 12)}; waiting for the Host to drain and start it`)
    const switched = now()
    const down = await waitForHost({ unit, run, probe, release, sleep, now, waitMs, log })
    if (down) {
      switchLink(link, before)
      save({ previous: undefined, workflow: undefined, installCheck: undefined })
      if (down.failed) await run('systemctl', ['--user', 'reset-failed', 'system']).then(() => run('systemctl', ['--user', 'start', 'system']))
      log(
        `the Host did not come up on ${commit.slice(0, 12)} (${down.failed ? `the unit failed:\n${down.journal}` : `not within ${Math.round(waitMs / 60_000)} min`}); switched back to ${before}`,
      )
      return 1
    }
    log(
      `the Host runs ${commit.slice(0, 12)}: the drain waited ${Math.round((now() - switched) / 1000)} s after the switch; the hold began at ${since}, ${Math.round((switched - Date.parse(since)) / 1000)} s before it`,
    )

    if (pending) {
      if (!(await finishInstallCheck({ install, run, read, write, remove, exists, switchLink, log, sleep, now, waitMs }))) {
        const back = now() + waitMs
        while (!(await probe(join(install, before))) && now() < back) await sleep(5000)
        return 1
      }
    }
    // The Install is done: no step is left to resume.
    removeInstallRecord({ remove }, install)
    // A release is a registered worktree while its `.git` file names a gitdir that still exists; one the repository no longer
    // registers (pruned, or made by an older layout) is only a directory. Asking `git worktree list` would print into the update's output.
    const registered = (dir) => {
      const link = read(join(dir, '.git'))
      const gitdir = typeof link === 'string' && link.startsWith('gitdir: ') ? link.slice('gitdir: '.length).trim() : undefined
      return gitdir !== undefined && exists(gitdir)
    }
    let stale = false
    for (const old of releases()) {
      if (`releases/${old}` === before || old === commit) continue
      const dir = join(install, 'releases', old)
      const tree = registered(dir)
      stale ||= !tree
      const done = tree ? await git('worktree', 'remove', '--force', dir) : await run('rm', ['-rf', dir])
      if (done.status !== 0) log(`release ${old} was not removed (status ${done.status}): ${String(done.stdout ?? '').trim()}`)
    }
    if (stale) await git('worktree', 'prune')
    return 0
  } catch (error) {
    log(`${error.message}; current stays where it was`)
    return 1
  } finally {
    // However the update ends, the hold ends with it; a killed update leaves the file, which the Host ignores once its pid is gone.
    if (since !== undefined) removeHold({ remove }, install)
  }
}
