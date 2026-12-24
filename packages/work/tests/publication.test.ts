/** What the Work Controller publishes, the reviews, repairs and reports of that, and the pools of a research Work, on the Host of `support/controller.ts`. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { homedir, tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { test } from 'node:test'
import { ApiError, operations } from '@system/api'
import { canonicalJson } from '@system/artifacts'
import { git, resolve, snapshot, type GitTree } from '@system/git'
import { citationWorkers } from '../../verification/src/index.ts'
import { inertMentions, publicationBody, rendersMention, repositoryPaths, roundComment } from '../src/publish.ts'
import { fold, type WorkRecord } from '../src/record.ts'
import { expandPools, workflows } from '../src/workflows.ts'
import type { WorkerResult, Worker } from '../src/index.ts'
import { scratch, home, repo, stranger, unapproved, CHECK, ctx, work, seen, unregister, behave, change, passing, start, registerWorker, taskObject, report, submit, listPage, every, finished, refused, read, branch, head, until, github, setGithub, publication, gitHost } from './support/controller.ts'

/** One real commit on `parent` whose tree is only these empty files, and a submodule for a name that ends in a slash. */
async function crafted(parent: string, names: string[], { message = 'safe', env = {}, encoding = 'UTF-8' }: { message?: string; env?: Record<string, string>; encoding?: string } = {}): Promise<string> {
  // West of UTC: git decodes a commit as a whole, and leaves one in UTF-7 as it is where the `+` of a time zone is no UTF-7.
  const date = '1700000000 -0500'
  const blob = (await git(repo, ['hash-object', '-w', '--stdin'], {}, { input: '' })).trim()
  const tree = await git(repo, ['mktree', '-z'], {}, { input: names.map(name => name.endsWith('/') ? `160000 commit ${parent}\t${name.slice(0, -1)}\0` : `100644 blob ${blob}\t${name}\0`).join('') })
  return (await git(repo, ['-c', `i18n.commitEncoding=${encoding}`, 'commit-tree', tree.trim(), '-p', parent, '-m', message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, ...env })).trim()
}

/** Run `submit` while others fetch: a `git` first on the PATH follows each fetch of the Host, before it returns, with a fetch of `branch` in the same repository. */
async function whileOthersFetch<T>(branch: string, submit: () => Promise<T>): Promise<T> {
  const executable = join(home, 'bin', 'git')
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  const fetched = join(home, 'others-fetched')
  writeFileSync(executable, `#!/bin/sh
${realGit} "$@" || exit
case " $* " in *' fetch '*) ${realGit} -C '${repo}' fetch --quiet --refmap= origin 'refs/heads/${branch}' && echo fetched >>'${fetched}';; esac
`, { mode: 0o755 })
  try {
    const result = await submit()
    assert.ok(existsSync(fetched), 'another fetch completed during the admission')
    return result
  } finally { rmSync(executable); rmSync(fetched, { force: true }) }
}

test('the stand-in gh keeps every update of calls that run at once, reads whole, and is not stopped by a dead lock', { timeout: 300_000 }, async t => {
  await gitHost(t)
  const state = join(home, 'github.json')
  const gh = fileURLToPath(new URL('./fixtures/gh.mjs', import.meta.url))
  const run = (...args: string[]) => new Promise<number | null>(done => { const child = spawn(process.execPath, [gh, ...args], { env: process.env, stdio: 'ignore' }); child.on('close', done) })
  const kept = github()
  t.after(() => setGithub(s => { s.prs = kept.prs; s.calls = kept.calls }))
  setGithub(s => { s.prs = [{ number: 1, url: 'https://github.com/test/project/pull/1', title: 't', body: '', state: 'OPEN', isDraft: false, baseRefName: 'dev', headRefName: 'x', headRefOid: '', comments: [] }]; s.calls = [] })
  const bodies = Array.from({ length: 24 }, (_, i) => { const file = join(home, `comment-${i}.txt`); writeFileSync(file, `comment ${i}`); return file })
  let running = true
  let reads = 0
  const reader = (async () => { while (running) { github(); reads++; await new Promise(done => setTimeout(done, 1)) } })()
  const codes = await Promise.all(bodies.map(file => run('pr', 'comment', '1', '--repo', 'test/project', '--body-file', file)))
  running = false
  await reader
  assert.deepEqual(codes, bodies.map(() => 0))
  assert.ok(reads > 0)
  const after = github()
  assert.deepEqual(after.prs[0].comments.map((c: any) => c.body).sort(), bodies.map((_, i) => `comment ${i}`).sort())
  assert.equal(after.calls.length, bodies.length)

  // A lock whose holder is gone does not stop the next call.
  const dead = spawnSync(process.execPath, ['-e', ''])
  writeFileSync(`${state}.lock`, String(dead.pid))
  assert.equal(await run('pr', 'view', '1', '--repo', 'test/project', '--json', 'number'), 0)
  assert.equal(github().calls.length, bodies.length + 1)
})

// Uses the same controller, storage, Worker and Check ports as the other Work tests.
test('publishing renders the pinned Task and inert Worker statements, and records retries and git-host refusals', { timeout: 900_000 }, async t => {
  const remote = await gitHost(t)
  const credential = 'made-up-worker-login-value-1234567890'
  let loginValues = [credential, 'Task']
  const removeEmpty = work.registerWorker({ ref: 'empty/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [], run: async () => ({ status: 'failed' }) })
  const removeLogin = work.registerWorker({ ref: 'other/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => loginValues, run: async () => ({ status: 'failed' }) })
  // An encoding of the user's for a log changes nothing of what is found.
  for (const encoding of [undefined, 'UTF-16', 'UTF-7']) for (const location of ['changes', 'commit message']) await t.test(`refuses a credential in candidate ${location}${encoding === undefined ? '' : ` where a log is ${encoding}`}`, async t => {
    if (encoding !== undefined) {
      await git(repo, ['config', 'i18n.logOutputEncoding', encoding])
      t.after(() => git(repo, ['config', '--unset', 'i18n.logOutputEncoding']))
    }
    const prs = github().prs.length
    const calls = github().calls.length
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`, location === 'changes' ? '\0' + 'x'.repeat(5 * 1024 * 1024) + credential : 'safe', location === 'commit message' ? credential : 'safe') })
    const refused = await publication((await submit()).work)
    for (const view of [refused, await work.publish(refused.id)]) {
      assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
      assert.match(view.publication!.attempts.at(-1)!.reason!, new RegExp(`${location}.*other/login.*replace`))
      assert.equal(JSON.stringify(work.show(view.id)).includes(credential), false, 'the refusal never records the credential')
      assert.equal(await resolve(remote, `refs/heads/system/${view.id}`), undefined)
      assert.equal(view.status, 'succeeded')
      assert.ok(view.candidate)
    }
    assert.equal(github().prs.length, prs)
    assert.equal(github().calls.slice(calls).some((c: any) => c.args[0] === 'api' || ['create', 'comment'].includes(c.args[1])), false)
  })
  // The Work starts from a commit that the destination does not hold; the Worker's own change is safe.
  for (const [from, location] of [['one commit', 'changes'], ['a commit that a later one undoes', 'changes'], ['the message of a commit', 'commit message'], ['a merge', 'changes'], ['a commit with a local replacement', 'changes']] as const) await t.test(`refuses a credential in ${from} before the Worker's change`, async t => {
    const held = await snapshot(repo, (await resolve(remote, 'refs/heads/dev'))!)
    const clean = await change(held, 'clean.txt')
    let added = await change(held, 'from.txt', location === 'changes' ? credential : 'safe', location === 'commit message' ? credential : 'safe')
    if (from === 'a commit that a later one undoes') added = await change(added, 'from.txt', 'safe')
    let ref = added.commit
    if (from === 'a merge') {
      const other = await change(held, 'other.txt')
      const tree = (await change(clean, 'merged.bin', '\0' + credential)).tree
      ref = (await git(repo, ['commit-tree', tree, '-p', clean.commit, '-p', other.commit, '-m', 'merge'])).trim()
    }
    if (from === 'a commit with a local replacement') {
      await git(repo, ['replace', ref, clean.commit])
      t.after(() => git(repo, ['replace', '-d', ref]))
    }
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const refused = await publication((await work.submit({ workflow: 'development', repository: repo, ref, task: taskObject(`Start from ${from}.`) })).work)
    assert.equal(refused.publication!.attempts[0]!.outcome, 'failed')
    assert.match(refused.publication!.attempts[0]!.reason!, new RegExp(`${location}.*other/login.*replace`))
    assert.equal(JSON.stringify(refused.publication).includes(credential), false)
    assert.equal(await resolve(remote, `refs/heads/system/${refused.id}`), undefined)
  })
  // The other parts of a commit, the Worker's own change again safe.
  const encoded = credential.replaceAll('-', '+AC0-')
  const decodable = 'made-up+AGE-worker-login-value-1234567890'
  loginValues = [credential, decodable]
  const people = ['AUTHOR_NAME', 'AUTHOR_EMAIL', 'COMMITTER_NAME', 'COMMITTER_EMAIL']
  const cases: [string, string, (held: string) => Promise<string>][] = [
    ['the name of an empty file', 'name of a file', held => crafted(held, [credential])],
    ['the new name of an empty file', 'name of a file', async held => crafted(await crafted(held, ['before.txt']), [credential])],
    ['the name of a submodule that a diff ignores', 'name of a file', held => crafted(held, [`${credential}/`])],
    ...people.map((part): (typeof cases)[number] => [`the ${part} of a commit`, 'author or committer', held => crafted(held, [], { env: { [`GIT_${part}`]: credential } })]),
    ...people.map((part): (typeof cases)[number] => [`the ${part} of a commit in UTF-7`, 'author or committer', held => crafted(held, [], { env: { [`GIT_${part}`]: encoded }, encoding: 'UTF-7' })]),
    ['the message of a commit in UTF-7', 'commit message', held => crafted(held, [], { message: encoded, encoding: 'UTF-7' })],
    ['a message that is not in the encoding its commit declares', 'commit message', held => crafted(held, [], { message: decodable, encoding: 'UTF-7' })],
  ]
  await git(repo, ['config', 'diff.ignoreSubmodules', 'all'])
  for (const [from, location, made] of cases) await t.test(`refuses a credential in ${from}`, async () => {
    const ref = await made((await resolve(remote, 'refs/heads/dev'))!)
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const refused = await publication((await work.submit({ workflow: 'development', repository: repo, ref, task: taskObject(`Start from ${from}.`) })).work)
    assert.equal(refused.publication!.attempts[0]!.outcome, 'failed')
    assert.match(refused.publication!.attempts[0]!.reason!, new RegExp(`${location}.*other/login.*replace`))
    for (const value of loginValues) assert.equal(JSON.stringify(refused.publication).includes(value), false)
    assert.equal(await resolve(remote, `refs/heads/system/${refused.id}`), undefined)
  })
  await git(repo, ['config', '--unset', 'diff.ignoreSubmodules'])
  loginValues = [credential, 'Task']
  await t.test('does not read a commit again that the destination holds, also one behind a branch that moved there or only behind a tag', async t => {
    const dev = await snapshot(repo, (await resolve(remote, 'refs/heads/dev'))!)
    const held = await change(dev, 'old.txt', credential, credential)
    const tagged = await change(dev, `${credential}.txt`, credential, credential)
    await git(repo, ['push', 'origin', `${tagged.commit}:refs/tags/kept`])
    // Each parent brings the merge a line and a file that only the other parent lacks.
    const tree = (await change(await change(dev, 'old.txt', credential), `${credential}.txt`, credential)).tree
    const merged = (await git(repo, ['commit-tree', tree, '-p', tagged.commit, '-p', held.commit, '-m', 'merge'])).trim()
    await git(repo, ['push', 'origin', `${held.commit}:refs/heads/old`])
    // Only the destination has the new tip of the branch.
    const tip = (await git(remote, ['commit-tree', held.tree, '-p', held.commit, '-m', 'moved there'])).trim()
    await git(remote, ['update-ref', 'refs/heads/old', tip])
    await git(repo, ['tag', '-a', '-m', credential, 'local-note', held.commit])
    // With the last one a push sends the commits of submodules, which nothing looked at, and not the branch.
    const settings = [['push.followTags', 'true'], ['fetch.prune', 'true'], ['fetch.pruneTags', 'true'], ['push.recurseSubmodules', 'only']] as const
    for (const [setting, value] of settings) await git(repo, ['config', setting, value])
    const before = github().prs
    t.after(async () => {
      // The tests after this one count the pull requests.
      setGithub(s => { s.prs = before })
      for (const [setting] of settings) await git(repo, ['config', '--unset', setting])
      await git(repo, ['tag', '-d', 'local-note'])
      await git(remote, ['update-ref', '-d', 'refs/heads/old'])
      await git(remote, ['update-ref', '-d', 'refs/tags/kept'])
    })
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const published = await publication((await work.submit({ workflow: 'development', repository: repo, ref: merged, task: taskObject('Start from a held commit.') })).work)
    assert.equal(published.publication!.attempts[0]!.outcome, 'opened', published.publication!.attempts[0]!.reason)
    assert.equal(await resolve(remote, 'refs/tags/local-note', 'tree'), undefined, 'the push sends the commits only')
    assert.equal(await resolve(repo, 'refs/tags/local-note'), held.commit, 'the fetch removes no tag')
    await git(remote, ['update-ref', '-d', `refs/heads/system/${published.id}`])
  })
  await t.test('refuses a credential of an Account that was removed', async () => {
    const removed = 'made-up-removed-login-value-1234567890'
    const remove = work.registerWorker({ ref: 'removed/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [removed], run: async () => ({ status: 'failed' }) })
    await work.replaceWorkers(async () => remove())
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`, removed) })
    assert.match((await publication((await submit()).work)).publication!.attempts.at(-1)!.reason!, /changes.*removed\/login.*replace/)
  })
  // A partial answer lacks one commit of the two that the push would send, and git says nothing of it.
  const unread = /diff.*could not be read/
  for (const [unreadable, argument, reason, partial] of [
    ['an unreadable candidate diff', '-p', unread, false],
    ['an unreadable list of what the destination holds', 'ls-remote', /destination holds could not be read/, false],
    ['a partial candidate diff', '-p', unread, true],
    ['a partial list of file names', '--name-status', unread, true],
    ['a partial answer of the commits', '--batch', unread, true],
    ['a partial log of the messages', '%B', unread, true],
  ] as const) await t.test(`refuses ${unreadable} without retaining git output`, async () => {
    const executable = join(home, 'bin', 'git')
    const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    const checks = behave.check
    const calls = github().calls.length
    const ref = await crafted((await resolve(remote, 'refs/heads/dev'))!, ['first.txt'])
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    behave.check = async request => {
      writeFileSync(executable, `#!${process.execPath}
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const args = process.argv.slice(2)
const asked = args.some(one => one.endsWith(${JSON.stringify(argument)}))
if (asked && !${partial}) { process.stderr.write(${JSON.stringify(credential)}); process.exit(1) }
const input = asked ? readFileSync(0, 'utf8') : ''
const result = spawnSync(${JSON.stringify(realGit)}, args, asked ? { input: args.includes('--batch') ? input.replace('${ref}\\n', '') : input + '^${ref}\\n', stdio: ['pipe', 'inherit', 'inherit'] } : { stdio: 'inherit' })
process.exit(result.status ?? 1)
`, { mode: 0o755 })
      return passing(request)
    }
    try {
      const refused = await publication((await submit({ ref })).work)
      for (const view of [refused, await work.publish(refused.id)]) {
        assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
        assert.match(view.publication!.attempts.at(-1)!.reason!, reason)
        assert.equal(JSON.stringify(work.show(view.id)).includes(credential), false)
        assert.equal(await resolve(remote, `refs/heads/system/${view.id}`), undefined)
      }
      assert.equal(github().calls.slice(calls).some((c: any) => c.args[0] === 'api' || ['create', 'comment'].includes(c.args[1])), false)
    } finally { rmSync(executable, { force: true }); behave.check = checks }
  })
  // A table cell holds a requirement on one line with its pipes escaped: the value is looked for in the requirement itself.
  const split = 'made-up|login\nvalue-1234567890'
  // A Worker's long line is broken at a space, here one inside the value.
  const spaced = 'session=made-up; other=login-value'
  loginValues = [credential, split, spaced]
  for (const location of ['title', "Worker's statement", 'Task']) await t.test(`refuses a credential in the ${location}`, async () => {
    const before = github()
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, reason: location === "Worker's statement" ? `${'x'.repeat(80)} ${spaced}` : 'safe' } })
    const refused = await publication((await submit({ task: { ...taskObject(`Refuse ${location}`), title: location === 'title' ? credential : 'Safe title', acceptance: [{ id: 'add-file', requirement: location === 'Task' ? `Add ${split}.` : 'Add the file.' }] } })).work)
    for (const view of [refused, await work.publish(refused.id)]) {
      assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
      assert.match(view.publication!.attempts.at(-1)!.reason!, new RegExp(`${location}.*other/login.*replace`))
      assert.equal(JSON.stringify(view.publication).includes(credential), false)
      assert.equal(await resolve(remote, `refs/heads/system/${view.id}`), undefined)
    }
    assert.equal(github().prs.length, before.prs.length)
    assert.equal(github().calls.slice(before.calls.length).some((c: any) => c.args[0] === 'api' || ['create', 'comment'].includes(c.args[1])), false, 'no value reaches even the Markdown API')
  })
  loginValues = ['Task']
  t.after(() => { removeLogin(); removeEmpty() })
  const oldPath = process.env.PATH!.slice(join(home, 'bin').length + 1)
  const attemptRoot = '/tmp/publication-attempt'
  const statement = `${attemptRoot}/added.txt:1 ${repo}/tracked.txt /private/elsewhere @someone #12 fixes #12 [link](https://example.com/path) <b>hello</b> | </details>\n\`\`\`\nfixes #12`
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, reason: statement, criteria: [{ ...report.criteria[0]!, evidence: statement }] }, prompt: `PRIVATE MEMORY NEVER PUBLISHED\nYour working directory is ${attemptRoot}.\n`, usage: { inputTokens: 10, outputTokens: 20, durationMs: 1520600, costUsd: 0.25 } })
  const instructions = { ...taskObject('Publish paragraphs.'), context: `First paragraph.\n\nSecond paragraph: /proc/<pid>/environ ${attemptRoot}/file @someone #12`, constraints: ['First constraint.', 'Second constraint.'] }
  const view = await publication((await submit({ task: instructions })).work)
  assert.equal(view.publication!.attempts[0]!.outcome, 'opened', view.publication!.attempts[0]!.reason)
  const body: string = github().prs[0].body
  assert.ok(body.startsWith(`System Host: Work ${view.id}\n\n## What changes\n\n**goal**\n\n${instructions.goal}\n\n`), body)
  assert.deepEqual(outline(body), ['## What changes', '## Acceptance criteria', '## Check', '## Details', ...folded('The other fields of the Task: context, constraints'), ...folded("The Worker's evidence for each criterion"), ...folded('The record of the Work: Workflow, base commit, Attempts, Check')])
  const [changes, criteriaPart, checkPart, details] = body.split(/^## .*$/m).slice(1) as [string, string, string, string]
  const mapped = statement.replaceAll(`${attemptRoot}/`, '').replaceAll(`${repo}/`, '').replace('/private/elsewhere', '[path outside repository]').replace(' [link]', '\n[link]')
  const inert = `\n\n\`\`\`\`\n${mapped}\n\`\`\`\`\n`
  assert.ok(changes.endsWith(`**Worker's summary**: the Worker's own statement, not a Verdict.${inert}\n`), changes)
  assert.equal(criteriaPart.trim(), '| Criterion | Status the Worker reported | Requirement |\n| --- | --- | --- |\n| `add-file` | met | Add the file. |')
  assert.equal(checkPart.trim(), `**${view.check!.name}** — ${view.check!.verdict} on commit \`${view.check!.subject}\` in 0.0 min`)
  // `<pid>` would be a tag, so this one field is fenced; the other is rendered.
  assert.ok(details.includes(`**context**\n\n\`\`\`\n${instructions.context}\n\`\`\`\n\n**constraints**\n\n- First constraint.\n- Second constraint.\n\n</details>`), details)
  assert.ok(details.includes(`The Worker's own statement, not a Verdict.\n\n\`add-file\` — met${inert}`), details)
  assert.ok(!body.includes('**title**'))
  assert.ok(!body.replace(instructions.context, '').includes(attemptRoot) && !body.includes(repo))
  assert.ok(!body.includes('PRIVATE MEMORY'))
  for (const value of [
    `Check: ${view.check!.name}, ${view.check!.verdict}`, `Commit: \`${view.check!.subject}\``,
    `Command: \`${view.check!.run}\``, 'Duration: 0.005 s', 'Exit status: 0; timed out: false',
    ...(['stdout', 'stderr'] as const).flatMap(key => view.check![key] ? [view.check![key]!] : []),
    `Work: \`${view.id}\``, `Workflow: development, version ${view.workflow.version}`, 'Tier: standard',
    `Base commit: \`${view.base!.commit}\``,
    `${view.steps[0]!.id}, ${view.steps[0]!.attempts[0]!.id}: fake/1; input tokens: 10; output tokens: 20; 25.3 min; $0.25`,
  ]) assert.ok(details.includes(value), value)

  // A Work whose status is `succeeded` is counted as running while its publication try is in flight: the stand-in `gh` waits for its state lock.
  const lock = `${join(home, 'github.json')}.lock`
  const quiet = work.counts().running
  setGithub(s => { s.mode = 'fail-create' })
  writeFileSync(lock, String(process.pid), { flag: 'wx' })
  let held = true
  try {
    const flying = (await submit({ task: taskObject('Count the try in flight.') })).work
    while (work.show(flying)?.status === 'running') await new Promise(done => setTimeout(done, 10))
    assert.equal(work.show(flying)!.status, 'succeeded')
    assert.equal(work.counts().running, quiet + 1, 'a succeeded Work whose publication try is in flight is running')
    assert.equal(work.facts().works.find(({ view }) => view.id === flying)!.publishing, true)
    rmSync(lock); held = false
    assert.equal((await publication(flying)).publication!.attempts[0]!.outcome, 'failed')
    assert.equal(work.counts().running, quiet, 'the outcome is recorded: the Work is no longer counted')
    assert.equal(work.facts().works.find(({ view }) => view.id === flying)!.publishing, false)
  } finally { if (held) rmSync(lock, { force: true }); setGithub(s => { delete s.mode }) }

  // A Task that names a user, outside a code span, is posted with its fields fenced; a failed rendering posts nothing.
  const rendered = () => github().calls.filter((c: any) => c.args[0] === 'api').length
  const sentence = 'The fields of the Task are shown as written, because rendered they would notify a user or a team.'
  const naming = { ...taskObject('Name a user.'), goal: 'Ask @alice to look, with ```` inside.', acceptance: [{ id: 'add-file', requirement: 'Tell @alice: a|b.' }] }
  const noMention = (text: string) => assert.ok(!/user-mention/.test(spawnSync(process.execPath, [resolvePath(import.meta.dirname, 'fixtures/gh.mjs'), 'api', 'markdown', '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ text }), env: process.env }).stdout), text)
  setGithub(s => { s.users = ['alice']; s.mode = 'fail-render' })
  const prs = github().prs.length
  const unrendered = await publication((await submit({ task: naming })).work)
  assert.equal(unrendered.publication!.attempts[0]!.outcome, 'failed')
  assert.match(unrendered.publication!.attempts[0]!.reason!, /rendering failed/)
  assert.equal(github().prs.length, prs, 'nothing is opened when the rendering fails')
  setGithub(s => { delete s.mode })
  await work.publish(unrendered.id)
  assert.equal(github().prs.length, prs + 1)
  const fencedBody: string = github().prs.at(-1).body
  assert.ok(fencedBody.includes(`\n\n${sentence}\n\n## What changes\n\n**goal**\n\n\`\`\`\`\`\n${naming.goal}\n\`\`\`\`\`\n`), fencedBody)
  assert.ok(fencedBody.includes('| `add-file` | met | `Tell @alice: a\\|b.` |'), fencedBody)
  noMention(fencedBody)
  const asked = rendered()
  await work.publish(unrendered.id)
  assert.equal(rendered(), asked, 'a pull request already open is not rendered again')
  setGithub(s => { delete s.users })

  const hook = join(remote, 'hooks/pre-receive')
  writeFileSync(hook, '#!/bin/sh\necho unexpected-push >&2\nexit 1\n', { mode: 0o755 })
  const creates = github().calls.filter((c: any) => c.args[1] === 'create').length
  const again = await work.publish(view.id)
  assert.deepEqual({ ...again.publication!.attempts.at(-1), at: '' }, { at: '', outcome: 'found', number: 1, url: github().prs[0].url })
  assert.equal(github().calls.filter((c: any) => c.args[1] === 'create').length, creates)
  rmSync(hook)
  for (const [state, expected] of [['OPEN', 'open'], ['CLOSED', 'closed'], ['MERGED', 'merged']] as const) {
    setGithub(s => { s.prs[0].state = state; s.prs[0].isDraft = false })
    if (state === 'CLOSED' || state === 'MERGED') {
      const flags = state === 'MERGED' ? ['--state', 'merged'] : []
      const answer = spawnSync(process.execPath, [resolvePath(import.meta.dirname, 'fixtures/gh.mjs'), 'pr', 'list', '--repo', 'test/project', '--head', `system/${view.id}`, '--json', 'number', ...flags], { encoding: 'utf8', env: process.env })
      assert.equal(answer.status, 0, answer.stderr)
      assert.deepEqual(JSON.parse(answer.stdout), state === 'CLOSED' ? [] : [{ number: 1 }], 'gh defaults to open and honors an explicit state')
    }
    assert.equal((await work.inspect(view.id))!.publication?.state, expected)
    if (state !== 'OPEN') {
      assert.match((await work.publish(view.id)).publication!.attempts.at(-1)!.reason!, /closed|merged/)
      assert.equal(github().prs.length, 2)
    }
  }
  setGithub(s => { s.mode = 'unreachable' })
  const unknown = (await work.inspect(view.id))!
  assert.equal(unknown.publication?.state, 'unknown')
  assert.match(unknown.publication!.reason!, /could not reach/)
  assert.equal(unknown.publication?.number, 1)
  setGithub(s => { delete s.mode; s.prs[0].state = 'OPEN' })
  for (const mode of ['fail-create', 'lost-create', 'signed-out']) {
    setGithub(s => { s.mode = mode })
    const failed = await publication((await submit()).work)
    assert.equal(failed.status, 'succeeded')
    assert.equal(failed.integration.state, 'done')
    assert.equal(failed.publication?.attempts[0]?.outcome, 'failed')
    assert.match(failed.publication!.attempts[0]!.reason!, /opening failed|answer was lost|gh auth login/)
    assert.equal(failed.publication?.attempts[0]?.commit, mode === 'signed-out' ? undefined : failed.candidate?.commit)
    setGithub(s => { delete s.mode })
    if (mode === 'signed-out') {
      process.env.PATH = ''
      assert.match((await work.publish(failed.id)).publication!.attempts.at(-1)!.reason!, /gh is not installed/)
      process.env.PATH = `${join(home, 'bin')}:${oldPath}`
    }
    const before = work.show(failed.id)!.publication!.attempts.length
    if (mode === 'lost-create') writeFileSync(hook, '#!/bin/sh\necho unexpected-push >&2\nexit 1\n', { mode: 0o755 })
    const results = await Promise.all([work.publish(failed.id), work.publish(failed.id)])
    assert.ok(results.every(r => r.publication!.attempts.length === before + 1))
    const pr = github().prs.find((p: any) => p.headRefName === `system/${failed.id}`)
    assert.equal(results[0]!.publication!.attempts.at(-1)!.outcome, mode === 'lost-create' ? 'found' : 'opened')
    assert.equal(results[0]!.publication!.number, pr.number)
    assert.equal(results[0]!.publication!.url, pr.url)
    if (mode === 'lost-create') rmSync(hook)
    if (mode === 'fail-create') {
      setGithub(s => { s.prs.find((p: any) => p.number === pr.number).baseRefName = 'other' })
      assert.match((await work.publish(failed.id)).publication!.attempts.at(-1)!.reason!, /base/)
      setGithub(s => { const p = s.prs.find((p: any) => p.number === pr.number); p.baseRefName = 'dev'; s.prs.push({ ...p, number: 100 }) })
      assert.match((await work.publish(failed.id)).publication!.attempts.at(-1)!.reason!, /more than one/)
      setGithub(s => { s.prs = s.prs.filter((p: any) => p.number !== 100) })
    }
  }
  // A refused push is retryable; repairs fetch and pin a human's remote commit.
  writeFileSync(hook, '#!/bin/sh\necho push-refused >&2\nexit 1\n', { mode: 0o755 })
  const failed = await publication((await submit()).work)
  assert.match(failed.publication!.attempts[0]!.reason!, /push-refused/)
  rmSync(hook)
  const original = await work.publish(failed.id)
  const human = await change(original.candidate!, 'human.txt', 'human contribution')
  await git(repo, ['push', 'origin', `${human.commit}:system/${original.id}`])
  const repairTask = { ...taskObject('Repair with lost comment.'), title: 'Repair with lost comment.', repairs: original.id }
  setGithub(s => { s.mode = 'lost-comment' })
  const receipt = await work.submit({ workflow: 'development', repository: repo, task: repairTask })
  assert.equal(receipt.base?.commit, human.commit)
  const repaired = await publication(receipt.work)
  assert.equal(repaired.candidate?.parent, human.commit)
  assert.equal(repaired.status, 'succeeded')
  assert.match(repaired.publication!.attempts[0]!.reason!, /answer was lost/)
  setGithub(s => { delete s.mode })
  await work.publish(repaired.id)
  const pr = github().prs.find((p: any) => p.number === original.publication!.number)
  assert.equal(pr.comments.length, 1)
  assert.ok(pr.comments[0].body.startsWith(`System Host: Work ${repaired.id}\n\n## What changes\n\n**title**\n\nRepair with lost comment.\n\n**goal**\n\n`))
  const restoreWorker = behave.worker
  const removeRepairLogin = work.registerWorker({ ref: 'repair/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [credential], run: async () => ({ status: 'failed' }) })
  for (const location of ['changes', 'title', "Worker's statement"]) await t.test(`refuses a repair credential in ${location}`, async () => {
    const before = await resolve(remote, `refs/heads/system/${original.id}`)
    const calls = github().calls.length
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`, location === 'changes' ? credential : 'safe'), report: { ...report, reason: location === "Worker's statement" ? credential : 'safe' } })
    const refused = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: `Refuse repair ${location}`, title: location === 'title' ? credential : 'Safe repair' } })).work)
    for (const view of [refused, await work.publish(refused.id)]) {
      assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
      assert.match(view.publication!.attempts.at(-1)!.reason!, new RegExp(`${location}.*repair/login.*replace`))
      assert.equal(JSON.stringify(view.publication).includes(credential), false)
    }
    assert.equal(await resolve(remote, `refs/heads/system/${original.id}`), before, 'no repair commit was pushed')
    assert.equal(github().prs.find((p: any) => p.number === pr.number).comments.length, 1)
    assert.equal(github().calls.slice(calls).some((c: any) => c.args[0] === 'api' || ['create', 'comment'].includes(c.args[1])), false)
  })
  removeRepairLogin()
  behave.worker = restoreWorker
  for (const [repairs, ref, reason] of [['unknown', undefined, /unknown/], [repaired.id, undefined, new RegExp(original.id)], [original.id, 'HEAD', /ref/]] as const) {
    await assert.rejects(work.submit({ workflow: 'development', repository: repo, ...(ref ? { ref } : {}), task: { ...repairTask, repairs } }), (e: any) => /repairs/.test(e.message) && reason.test(e.message))
  }
  await assert.rejects(work.submit({ workflow: 'development', repository: stranger, task: repairTask }), /repairs:.*another repository/)
  setGithub(s => { s.prs.find((p: any) => p.number === pr.number).state = 'CLOSED' })
  await assert.rejects(work.submit({ workflow: 'development', repository: repo, task: repairTask }), /repairs:.*open pull request/)
  setGithub(s => { s.prs.find((p: any) => p.number === pr.number).state = 'OPEN' })
  // The comment of a repair that names a user is fenced too.
  setGithub(s => { s.users = ['alice']; s.mode = 'fail-render' })
  const naming2 = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: 'Ask @alice to look.' } })).work)
  assert.match(naming2.publication!.attempts[0]!.reason!, /rendering failed/)
  assert.equal(github().prs.find((p: any) => p.number === pr.number).comments.length, 1, 'no comment is posted when the rendering fails')
  setGithub(s => { delete s.mode })
  await work.publish(naming2.id)
  const comments = github().prs.find((p: any) => p.number === pr.number).comments
  assert.equal(comments.length, 2)
  assert.ok(comments[1].body.includes(`\n\n${sentence}\n\n## What changes\n\n**title**\n\n\`\`\`\nRepair with lost comment.\n\`\`\`\n\n**goal**\n\n\`\`\`\nAsk @alice to look.\n\`\`\``), comments[1].body)
  noMention(comments[1].body)
  const askedRepair = rendered()
  await work.publish(naming2.id)
  assert.equal(rendered(), askedRepair, 'a comment already posted is not rendered again')
  setGithub(s => { delete s.users })
  const normalWorker = behave.worker
  let release!: () => void
  const gate = new Promise<void>(done => { release = done })
  t.after(() => release())
  behave.worker = async (request, ref) => { await gate; return normalWorker(request, ref) }
  const moving = await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: 'Repair while branch moves.' } })
  const moved = await change(naming2.candidate!, 'moved.txt', 'remote moved')
  await git(repo, ['push', 'origin', `${moved.commit}:system/${original.id}`])
  release()
  const refusedPush = await publication(moving.work)
  assert.equal(refusedPush.status, 'succeeded')
  assert.equal(refusedPush.check?.verdict, 'pass')
  assert.match(refusedPush.publication!.attempts[0]!.reason!, /branch moved.*new repair is needed/)
  assert.equal(await git(repo, ['ls-remote', 'origin', `refs/heads/system/${original.id}`]).then(s => s.split(/\s/)[0]), moved.commit)
  assert.equal(github().prs.find((p: any) => p.number === pr.number).comments.length, 2)
  // A line of the Memory in a Worker's report is not posted in a body or in a repair comment; a Task field is posted as written. A title is mapped like the body.
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memoryFile, '- Never push to main directly.\n')
  const quoting = { ...report, reason: 'I recall: Never push to main directly.', criteria: [{ ...report.criteria[0]!, evidence: 'Never push to main directly. at added.txt:1' }] }
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: quoting })
  behave.check = async request => passing(request)
  const quoted = await publication((await submit({ task: { ...taskObject('Never push to main directly.'), title: `Fix ${homedir()}/secret now` } })).work)
  const quotedPr = github().prs.find((p: any) => p.headRefName === `system/${quoted.id}`)
  assert.ok(quotedPr.body.includes('I recall: [line of the Memory]') && quotedPr.body.includes('[line of the Memory] at added.txt:1'), quotedPr.body)
  assert.equal(quotedPr.body.split('Never push').length, 2, 'only the goal says it')
  assert.ok(quotedPr.body.includes('**goal**\n\nNever push to main directly.'), 'a Task field is posted as written')
  assert.equal(quotedPr.title, 'Fix [path outside repository] now')
  const quotedRepair = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: 'Never push to main directly.' } })).work)
  assert.equal(quotedRepair.publication!.attempts[0]!.outcome, 'found', quotedRepair.publication!.attempts[0]!.reason)
  const quotedComment: string = github().prs.find((p: any) => p.number === pr.number).comments.at(-1).body
  assert.ok(quotedComment.includes(`System Host: Work ${quotedRepair.id}`) && quotedComment.includes('I recall: [line of the Memory]') && quotedComment.includes('**goal**\n\nNever push to main directly.'), quotedComment)
  rmSync(memoryFile)
  behave.worker = normalWorker
  const calls = github().calls.length
  for (const failCheck of [true, false]) {
    behave.worker = async request => failCheck ? normalWorker(request, 'fake/1') : { status: 'failed', reason: 'blocked' }
    behave.check = async request => passing(request, { exitCode: 1 })
    const v = await finished((await submit()).work)
    await assert.rejects(work.publish(v.id), /candidate.*passed/)
    assert.equal(v.status, 'failed')
    assert.equal(await resolve(remote, `refs/heads/system/${v.id}`), undefined)
  }
  assert.equal(github().calls.length, calls)

  await t.test('publishes a candidate that only removes a login value, also from the name of a file', async () => {
    loginValues = [credential, 'Task']
    const base = await change(await change(view.base!, 'login.txt', `${credential}\n`), `${credential}.txt`)
    await git(repo, ['push', 'origin', `${base.commit}:refs/heads/login`])
    behave.worker = async request => ({ status: 'succeeded', change: { ...await snapshot(repo, await crafted(request.base!.commit, ['login.txt'])), parent: request.base!.commit } })
    behave.check = async request => passing(request)
    const published = await publication((await submit({ ref: base.commit })).work)
    assert.equal(published.publication!.attempts[0]!.outcome, 'opened', published.publication!.attempts[0]!.reason)
    assert.equal(await resolve(remote, `refs/heads/system/${published.id}`), published.candidate!.commit)
    assert.ok(github().prs.some((pr: any) => pr.headRefName === `system/${published.id}`), 'a pull request was opened')
  })

  // A `gh` that exits before it reads its input fails that one call and does not stop the process.
  setGithub(s => { s.mode = 'exit-before-read' })
  let uncaught = 0
  const listeners = process.listeners('uncaughtException')
  process.removeAllListeners('uncaughtException')
  process.on('uncaughtException', () => { uncaught++ })
  try {
    await assert.rejects(rendersMention('test/project', 'x'.repeat(300_000)), /gh auth login/)
    await new Promise(done => setTimeout(done, 100))
  } finally {
    process.removeAllListeners('uncaughtException')
    for (const listener of listeners) process.on('uncaughtException', listener)
  }
  assert.equal(uncaught, 0, 'no EPIPE reaches the process')
  setGithub(s => { delete s.mode })
})

test('a publication that is pending at a start waits until every row is mounted, and asks a Worker registered last for its login values', { timeout: 300_000 }, async t => {
  const remote = await gitHost(t)
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  const credential = 'made-up-late-login-value-1234567890'
  const next = async (allMounted: boolean) => { await ctx.fiber.dispose(); await start(undefined, [], true, undefined, 'fake/1', undefined, allMounted) }
  const late = () => work.registerWorker({ ref: 'late/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [credential], run: async () => ({ status: 'failed' }) })
  const said: string[] = []
  const write = process.stderr.write.bind(process.stderr)
  t.mock.method(process.stderr, 'write', ((text: string, ...rest: []) => { said.push(String(text)); return write(text, ...rest) }) as typeof process.stderr.write)
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`, credential) })
  await next(true)
  late()
  const { work: id } = await submit()
  await publication(id)
  // As if the Host was killed before it recorded the try: the next one finds the publication pending as it starts.
  const works = ctx.storageDomain.get('system_work')!.table('work')
  const record = works.get(id) as WorkRecord
  await works.put(id, { ...record, events: record.events.filter(event => event.type !== 'published') } as never)
  await next(false)
  await assert.rejects(work.publish(id), refused(/once every row .* is mounted/))
  await new Promise(done => setTimeout(done, 100))
  assert.equal(work.show(id)!.publication?.attempts.length ?? 0, 0)
  late()
  work.rowsMounted()
  const { attempts } = (await publication(id)).publication!
  assert.match(attempts[0]!.reason!, /changes.*late\/login.*replace/)
  assert.equal(attempts[0]!.reason!.includes(credential), false)
  assert.equal(await resolve(remote, `refs/heads/system/${id}`), undefined)
  assert.deepEqual(said.filter(line => line.includes('publishing')), [], 'waiting is no failure to report')
})

test('repositoryPaths maps a path of the machine wherever it stands and leaves a path in the repository and a URL', () => {
  const out = '[path outside repository]'
  const machine = [homedir(), tmpdir()]
  for (const root of machine) {
    for (const [before, after] of [['**', '**'], ['a,', ''], ['ran;', ''], ['|', '|'], ['file://', ''], ['at ', '']]) {
      assert.equal(repositoryPaths(`${before}${root}/x/y${after}`, []), `${before}${out}${after}`, `${before}${root}`)
    }
  }
  assert.equal(repositoryPaths(`${join(scratch, 'repo')}/a.ts and ${join(scratch, 'w')}/b.ts`, ['Your working directory is ' + join(scratch, 'w') + '.\n'], join(scratch, 'repo')), 'a.ts and b.ts')
  assert.equal(repositoryPaths('https://example.org/a/b', []), 'https://example.org/a/b')
  assert.equal(repositoryPaths(`https://example.org${tmpdir()}/b`, []), `https://example.org${tmpdir()}/b`)
})

test('inertMentions puts a mention in running text in a code span and leaves code spans and fenced blocks as written', () => {
  const cases: [string, string, string][] = [
    ['running text', 'Thanks @alice, see @org/team now.', 'Thanks `@alice`, see `@org/team` now.'],
    ['inline code span after a space', 'run `git log --author @alice` now, @bob', 'run `git log --author @alice` now, `@bob`'],
    ['after a ~~~ block holding a line of three backticks', '~~~\n```\n@alice\n~~~\n@bob', '~~~\n```\n@alice\n~~~\n`@bob`'],
    ['inside a four-backtick block holding a line of three', '````\n```\n@alice\n````\n@bob', '````\n```\n@alice\n````\n`@bob`'],
    ['after a block with CRLF line ends', '```\r\n@alice\r\n```\r\n@bob', '```\r\n@alice\r\n```\r\n`@bob`'],
    ['after a fence line that a non-breaking space keeps from closing', '```\n```\u00a0\n```\n@bob', '```\n```\u00a0\n```\n`@bob`'],
    ['after a fence line that a non-breaking space keeps from opening', '\u00a0```\n@bob', '\u00a0```\n`@bob`'],
  ]
  for (const [name, text, expected] of cases) assert.equal(inertMentions(text), expected, name)
})

test('a review pins the head of a recorded open pull request while others fetch in the repository, goes to a Worker that did not write the change, and is posted once as one signed comment', { timeout: 900_000 }, async t => {
  await gitHost(t)

  const shape = workflows.review!
  assert.deepEqual(shape.steps.map(({ id, kind, capability, produces, repository }: any) => ({ id, kind, capability, produces, repository })), [{ id: 'review', kind: 'worker', capability: 'review.finding', produces: 'text', repository: 'read' }])
  const asked = (shape.steps[0] as { instructions: string }).instructions
  for (const part of [/Read the Task, then the change, then the reports/, /Leave out only what a merge of the base branch brought in without a conflict: a line resolved or edited in the merge is read/, /Never take a report's word/, /each acceptance criterion/, /holds, does not hold or cannot be told/, /each rule of the architecture[^.]*change touches and that no test already proves[^.]*`broken`, `kept` or `cannot be judged from what was read`[^.]*document and line[^.]*passage that only describes or proposes is no rule[^.]*passage that requires or forbids is one whatever the status of its document[^.]*change itself rewrites is judged as it stood before[^.]*rewriting is named[^.]*written none/, /read what changed since that head[^.]*answer about the written rules that this newer part touches/, /broken written rule[^]*`important`[^]*no written rule[^]*at most `minor`/, /Run things for real/, /break the code/, /what it printed/, /deleted, skipped, loosened or isolated/, /`important`[^]*`minor`/, /file and line/, /did not look at/, /published on the pull request/, /path in the repository/, /nothing of the Memory/, /Do not push, comment or open/, /last line[^]*`Merge evidence: important=<number>; tests-weakened=<number>; always-asked=<kinds>`/, /`credentials`[^]*`permissions`[^]*`check`[^]*`dependency`[^]*`none`/]) assert.match(asked, part)

  // A pull request the Host recorded, written by fake/1; a human then pushes one more commit to its branch.
  const original = await publication((await submit({ task: { ...taskObject('Make the change under review.'), context: 'Context of the reviewed Work.' } })).work)
  const number = original.publication!.number!
  const human = await change(original.candidate!, 'human.txt', 'human contribution')
  await git(repo, ['push', 'origin', `${human.commit}:system/${original.id}`])
  const base = original.base!.commit
  // The base branch moves on after the pull request's branch was made: the merge base is where the branch started, not the tip.
  const tip = await change(original.base!, 'dev-moved.txt')
  await git(repo, ['push', 'origin', `${tip.commit}:dev`])
  // Another branch is fetched while the review is admitted. It holds the candidate, so taking it for the head or for the base branch gives a wrong head or a wrong merge base.
  const other = await change(original.candidate!, 'other.txt')
  await git(repo, ['push', 'origin', `${other.commit}:refs/heads/other`])
  // The checkout has not seen the base branch move.
  await git(repo, ['update-ref', 'refs/remotes/origin/dev', base])
  const refs = await git(repo, ['for-each-ref'])
  const worktrees = await git(repo, ['worktree', 'list'])
  const remove = registerWorker('reviewer/1', ['review.finding'])
  t.after(remove)
  setGithub(s => { s.users = ['someone', 'alice'] })
  const checkout = '/tmp/review-checkout'
  const text = `The criterion holds. @someone please look. I ran ${checkout}/src/a.ts and read /home/someone/.config/x.\n\n\`\`\`\n@kept\n\`\`\`\n`
  const reviewer = async () => ({ status: 'succeeded' as const, text, model: 'model-r', prompt: `Your working directory is a git checkout of commit ${human.commit}; what you change there is thrown away.\nYour working directory is ${checkout}.\n` })
  behave.worker = reviewer
  const review = (over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => work.submit({ workflow: 'review', task: { title: 'Review it', reviews: original.id, ...over }, ...extra } as any)
  const checks = seen.check.length

  // Admission.
  await assert.rejects(work.submit({ workflow: 'review', task: { title: 'No target' } }), refused(/reviews: missing/))
  await assert.rejects(review({ goal: 'x' }), refused(/goal: not a field/))
  await assert.rejects(review({ reviews: 'w-unknown' }), refused(/reviews: unknown Work/))
  behave.worker = async () => ({ status: 'failed', reason: 'nothing' })
  const nothing = await finished((await submit()).work)
  await assert.rejects(review({ reviews: nothing.id }), refused(/reviews: .*no recorded pull request/))
  await assert.rejects(review({}, { repository: repo }), refused(/reviews: .*repository/))
  await assert.rejects(review({}, { ref: 'HEAD' }), refused(/reviews: .*ref/))
  setGithub(s => { s.prs.find((p: any) => p.number === number).state = 'CLOSED' })
  await assert.rejects(review(), refused(/reviews: .*closed/))
  setGithub(s => { s.prs.find((p: any) => p.number === number).state = 'OPEN' })

  // Admitted: the head as the remote has it, the merge base, no repository, no Check, no branch.
  behave.worker = reviewer
  const receipt = await whileOthersFetch('other', () => review({ context: 'Look at the tests.' }))
  assert.equal('base' in receipt, false)
  const done = await finished(receipt.work)
  assert.equal(done.status, 'succeeded', done.reason)
  assert.deepEqual(done.reviews, { work: original.id, number, url: original.publication!.url, head: human.commit, mergeBase: base })
  for (const key of ['repository', 'base', 'candidate', 'check']) assert.equal(key in done, false)
  assert.equal(seen.check.length, checks, 'no Check ran')
  assert.equal(await git(repo, ['for-each-ref']), refs, 'no ref is left, and no remote-tracking branch moved')
  assert.equal(await git(repo, ['worktree', 'list']), worktrees)

  // What the Worker was given.
  const request = seen.worker.findLast(r => r.step === 'review')!
  assert.equal(request.produces, 'text')
  assert.equal(request.base!.commit, human.commit)
  assert.equal('check' in request, false)
  assert.match(request.instructions, /context:\nLook at the tests\./)
  assert.match(request.stepInstructions!, /^You review a pull request you did not write/)
  for (const part of [`#${number}`, original.publication!.url!, `Head you read: ${human.commit}`, `Merge base of the head and dev: ${base}`, `git diff ${base} ${human.commit}`, CHECK.run, 'Make the change under review.', 'Context of the reviewed Work.', 'add-file: Add the file.', `Work ${original.id}`, 'added.txt:1', 'fake/1', `Check Verdict of the Host: pass on ${original.candidate!.commit}`]) assert.ok(request.evidence!.includes(part), `${part}\n${request.evidence}`)
  assert.equal(request.memory, undefined)
  assert.equal(done.steps[0]!.attempts[0]!.model, 'model-r')

  // The one signed comment.
  const pr = () => github().prs.find((p: any) => p.number === number)
  const mine = (id: string) => pr().comments.filter((c: any) => c.body.includes(`review Work ${id}`))
  const posted = async (id: string) => { await until(() => !!work.show(id)!.publication?.attempts.length); return work.show(id)! }
  const view = await posted(done.id)
  assert.equal(mine(done.id).length, 1)
  const comment = mine(done.id)[0]
  assert.equal(comment.body.split('\n')[0], `Reviewer: reviewer/1, model model-r; review Work ${done.id}; head ${human.commit}`)
  assert.ok(comment.body.includes('`@someone`'), 'a mention is shown and inert')
  assert.ok(comment.body.includes('I ran src/a.ts and read [path outside repository]'), 'paths are mapped')
  assert.ok(!comment.body.includes(checkout) && !comment.body.includes('/home/'), 'no path of the machine is posted')
  assert.ok(comment.body.includes('```\n@kept\n```'), 'a code block is left as written')
  assert.ok(!comment.body.includes('shown as written'), 'the usual case is posted rendered, without the sentence')
  const renders = () => github().calls.filter((c: any) => c.args[0] === 'api' && c.input.text.startsWith('Reviewer: '))
  assert.deepEqual(renders().map((c: any) => c.args), [['api', 'markdown', '--input', '-']], 'the comment is rendered once before it is posted')
  assert.deepEqual([renders()[0].input.mode, renders()[0].input.context], ['gfm', 'test/project'])
  assert.ok(renders()[0].input.text.includes('`@someone`'), 'the body that would be posted was rendered')
  assert.ok(renders().every((c: any) => c.args.every((a: string) => !a.includes('someone'))), 'the text is no argument')
  assert.equal(view.publication!.comment, comment.url)
  assert.equal(view.publication!.number, number)
  const before = pr().comments.length
  await Promise.all([work.publish(done.id), work.publish(done.id)])
  assert.equal(pr().comments.length, before, 'posting again posts nothing')

  // A mention the rewriting cannot make inert, which the git host renders as a link, is posted fenced as written; a failed rendering posts nothing.
  const live = 'A block:\n\n```ts\nconst x = 1\n```\n\nA stray `tick.\n\n@alice look\n\nAnother stray `tick.\n'
  const livePaths = `${live}\nRan ${checkout}/b.ts and /home/someone/y\n`
  const liveMapped = live + '\nRan b.ts and [path outside repository]\n'
  behave.worker = async () => { setGithub(s => { s.mode = 'fail-render' }); return { status: 'succeeded', text: livePaths, model: 'm', prompt: `Your working directory is ${checkout}.\n` } }
  const fenceLive = await finished((await review({ context: 'Fenced.' })).work)
  const unposted0 = await posted(fenceLive.id)
  assert.equal(unposted0.publication!.attempts[0]!.outcome, 'failed')
  assert.match(unposted0.publication!.reason!, /rendering failed/)
  assert.equal(mine(fenceLive.id).length, 0, 'nothing is posted when the rendering fails')
  setGithub(s => { delete s.mode })
  await work.publish(fenceLive.id) // the automatic post may still be finishing
  assert.notEqual((await work.publish(fenceLive.id)).publication!.attempts.at(-1)!.outcome, 'failed')
  assert.equal(mine(fenceLive.id).length, 1)
  const fencedBody: string = mine(fenceLive.id)[0].body
  assert.equal(fencedBody.split('\n')[0], `Reviewer: reviewer/1, model m; review Work ${fenceLive.id}; head ${human.commit}`)
  assert.ok(fencedBody.includes('shown as written, because rendered it would notify'))
  assert.ok(fencedBody.endsWith(`\n\n\`\`\`\`\n${liveMapped.trim()}\n\`\`\`\`\n`), 'the mapped text, inside a fence longer than any in it')
  await work.publish(fenceLive.id)
  assert.equal(mine(fenceLive.id).length, 1)
  const rendered = (await import('../src/publish.ts')).rendersMention
  assert.equal(await rendered('test/project', fencedBody), false, 'the fenced form renders no mention link')
  assert.equal(await rendered('test/project', live), true)
  assert.ok(!fencedBody.includes(checkout) && !fencedBody.includes('/home/'), 'the fenced form holds no path of the machine')

  // The same review of the same head is the same Work; after a push it is a new review of the new head, and its Worker is given the Memory of the reviewed Work's Project.
  const same = await review({ context: 'Look at the tests.' })
  assert.deepEqual([same.work, same.duplicate], [done.id, true])
  const pushed = await change(human, 'pushed.txt')
  await git(repo, ['push', 'origin', `${pushed.commit}:system/${original.id}`])
  const memory = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memory, 'Reviewers read the tests first.\n- Short line\n- Always run the tests for real.\n')
  behave.worker = async () => ({ status: 'succeeded', text: 'Quote: Reviewers read the tests first. And "Always run the tests for real." too.\nShort line stays.\nreviewers read the tests first.\n', model: 'm' })
  const newer = await review({ context: 'Look at the tests.' })
  assert.notEqual(newer.work, done.id)
  assert.equal((await finished(newer.work)).reviews!.head, pushed.commit)
  assert.equal(seen.worker.findLast(r => r.work === newer.work)!.memory, 'Reviewers read the tests first.\n- Short line\n- Always run the tests for real.\n')
  await posted(newer.work)
  assert.equal(mine(newer.work)[0].body.split('\n\n')[1].trimEnd(), 'Quote: [line of the Memory] And "[line of the Memory]" too.\nShort line stays.\nreviewers read the tests first.', 'a line of the Memory is not posted; a short line and a lookalike are')
  assert.ok((await read(work.show(newer.work)!.result))!.includes('Quote: Reviewers read the tests first.'), 'the record keeps the Worker text')
  rmSync(memory)

  // A lost answer, a failed post and a failed review.
  behave.worker = async () => { setGithub(s => { s.mode = 'lost-comment' }); return { status: 'succeeded', text: 'Second.', model: 'm' } }
  const lost = await finished((await review({ context: 'Again.' })).work)
  assert.equal((await posted(lost.id)).publication!.attempts[0]!.outcome, 'failed')
  setGithub(s => { delete s.mode })
  await work.publish(lost.id) // the automatic post may still be finishing
  const again = await Promise.all([work.publish(lost.id), work.publish(lost.id)])
  assert.equal(mine(lost.id).length, 1)
  assert.notEqual(again[0]!.publication!.attempts.at(-1)!.outcome, 'failed')
  behave.worker = async () => { setGithub(s => { s.mode = 'unreachable' }); return { status: 'succeeded', text: 'Third.', model: 'm' } }
  const down = await finished((await review({ context: 'Down.' })).work)
  const stuck = await posted(down.id)
  assert.equal(stuck.status, 'succeeded')
  assert.match(stuck.publication!.reason!, /could not reach/)
  setGithub(s => { delete s.mode })
  await work.publish(down.id)
  assert.notEqual((await work.publish(down.id)).publication!.attempts.at(-1)!.outcome, 'failed')
  assert.equal(mine(down.id).length, 1)
  const count = pr().comments.length
  behave.worker = async () => ({ status: 'failed', reason: 'nothing' })
  const broken = await finished((await review({ context: 'Broken.' })).work)
  assert.equal(broken.status, 'failed')
  await assert.rejects(work.publish(broken.id), /only a review that succeeded/)
  assert.equal(pr().comments.length, count)

  await t.test('refuses a credential in a review before rendering or posting', async () => {
    // The second value holds a mention that the usual form of the review splits with a code span: only the as-written form shows it whole.
    const credentials = ['made-up-review-login-value-1234567890', 'made-up-cookie-@alice-value-1234567890']
    const removeLogin = work.registerWorker({ ref: 'review/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => credentials, run: async () => ({ status: 'failed' }) })
    const saved = behave.worker
    setGithub(s => { s.users = ['alice'] })
    try {
      for (const [index, credential] of credentials.entries()) {
        behave.worker = async () => ({ status: 'succeeded', text: credential })
        const calls = github().calls.length
        const refused = await publication((await review({ context: `Refuse a credential ${index}.` })).work)
        for (const view of [refused, await work.publish(refused.id)]) {
          assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
          assert.match(view.publication!.attempts.at(-1)!.reason!, /review.*review\/login.*replace/)
          assert.equal(JSON.stringify(work.show(view.id)).includes(credential), false)
        }
        assert.equal(mine(refused.id).length, 0)
        assert.equal(github().calls.slice(calls).some((c: any) => c.args[0] === 'api' || c.args[1] === 'comment'), false)
      }
    } finally { removeLogin(); behave.worker = saved; setGithub(s => { delete s.users }) }
  })

  // A pull request with a repair by another Worker, begun by a Worker that was cut off: every writer is barred, a review may name the repair, and the reviewer reads both Tasks and reports in the order they ran.
  unregister.worker()
  remove()
  const both = ['develop.implement', 'review.finding']
  const cutWriter = registerWorker('cut/1', both)
  const firstWriter = registerWorker('first/1', both)
  behave.worker = async (request, ref) => ref === 'cut/1'
    ? { status: 'failed', reason: 'signed out', unavailable: 'signed-out', change: await change(request.base!, 'cut.txt') }
    : { status: 'succeeded', change: await change(request.base!, 'first.txt'), report }
  const written = await publication((await submit({ task: taskObject('Written by the first Worker.') })).work)
  assert.deepEqual(written.steps[0]!.attempts.map(attempt => [attempt.worker, attempt.change !== undefined]), [['cut/1', true], ['first/1', false]])
  cutWriter()
  firstWriter()
  let secondWriter = registerWorker('second/1', both)
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, 'second.txt'), report: { ...report, criteria: [{ id: 'fix-it', status: 'met', evidence: 'fixed.txt:1' }] } })
  const repairTask = { title: 'Repair it.', goal: 'Repair what the review found.', acceptance: [{ id: 'fix-it', requirement: 'Fix what the review found.' }], repairs: written.id }
  const repaired = await publication((await work.submit({ workflow: 'development', repository: repo, task: repairTask })).work)
  assert.equal(repaired.status, 'succeeded')
  const cutAgain = registerWorker('cut/1', both)
  const firstAgain = registerWorker('first/1', both)
  behave.worker = async (request, ref) => ({ status: 'succeeded', text: `Read by ${ref}.`, model: 'm' })
  const barred = await finished((await review({ reviews: repaired.id, context: 'Barred.' })).work)
  assert.equal(barred.status, 'failed')
  assert.match(barred.reason!, /cut\/1 \(wrote the change/)
  assert.match(barred.reason!, /first\/1 \(wrote the change/)
  assert.match(barred.reason!, /second\/1 \(wrote the change/)
  assert.deepEqual([barred.reviews!.work, barred.reviews!.number], [repaired.id, written.publication!.number], 'a review that names the repair reads the pull request of the Work it repaired')
  const reader = registerWorker('third/1', ['review.finding'])
  const clear = await finished((await review({ reviews: repaired.id, context: 'Clear.' })).work)
  assert.equal(clear.steps[0]!.attempts[0]!.worker, 'third/1')
  const evidence = seen.worker.findLast(r => r.work === clear.id)!.evidence!
  for (const part of ['Written by the first Worker.', 'add-file: Add the file.', 'Repair what the review found.', 'fix-it: Fix what the review found.', 'added.txt:1', 'fixed.txt:1', 'first/1', 'second/1']) assert.ok(evidence.includes(part), `${part}\n${evidence}`)
  const order = [`Work ${written.id}:`, 'added.txt:1', `Work ${repaired.id} (a repair of Work ${written.id}):`, 'fixed.txt:1'].map(part => evidence.indexOf(part))
  assert.deepEqual(order, [...order].sort((x, y) => x - y), 'the Work, then its repair')
  assert.ok(!order.includes(-1))
  reader()
  cutAgain()

  // A repair goes back to the login that changed the pull request last, before one that runs as little and was used longer ago.
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, criteria: [{ id: 'fix-it', status: 'met', evidence: 'fixed.txt:1' }] } })
  const repairAgain = async (title: string, tier?: 'economy') => {
    const view = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, title }, ...(tier ? { tier } : {}) })).work)
    return [view, seen.worker.findLast(r => r.work === view.id)!.continues] as const
  }
  const [back, carried] = await repairAgain('Repair it again.')
  assert.equal(back.steps[0]!.attempts[0]!.worker, 'second/1')
  assert.deepEqual(carried, { attempt: repaired.steps[0]!.attempts[0]!.id, commit: repaired.candidate!.commit }, 'it goes on from the last change, not from the first')
  assert.equal(seen.worker.find(r => r.work === repaired.id)!.continues, undefined, 'another login has nothing to go on from')
  secondWriter()
  secondWriter = registerWorker('second/1', [...both, 'tier.economy'])
  const [cheap, otherModel] = await repairAgain('Repair it at another tier.', 'economy')
  assert.deepEqual([cheap.steps[0]!.attempts[0]!.worker, otherModel], ['second/1', undefined], 'another tier reads the session anew')
  const [warm, fresh] = await repairAgain('Repair it after the tier.')
  assert.deepEqual([warm.steps[0]!.attempts[0]!.worker, fresh], ['second/1', undefined])
  // Somebody else pushes while the first login repairs, so its change never reaches the pull request.
  secondWriter()
  const repairs = behave.worker
  behave.worker = async (request, ref) => {
    const human = await change(request.base!, 'human-late.txt')
    await git(repo, ['push', 'origin', `${human.commit}:system/${written.id}`])
    return repairs(request, ref)
  }
  const [unlanded] = await repairAgain('Repair a branch that moves.')
  behave.worker = repairs
  secondWriter = registerWorker('second/1', both)
  assert.deepEqual([unlanded.steps[0]!.attempts[0]!.worker, unlanded.status, unlanded.publication!.attempts.at(-1)!.outcome], ['first/1', 'succeeded', 'failed'])
  const [landed, from] = await repairAgain('Repair the moved branch.')
  assert.deepEqual([landed.steps[0]!.attempts[0]!.worker, from?.commit], ['second/1', warm.candidate!.commit], 'only a change that is on the pull request counts')
  const hour = Date.now() + 60 * 60_000
  const clock = t.mock.method(Date, 'now', () => hour)
  const [late, old] = await repairAgain('Repair it an hour later.')
  clock.mock.restore()
  assert.deepEqual([late.steps[0]!.attempts[0]!.worker, old?.commit], ['second/1', landed.candidate!.commit], 'the session is gone on in whatever its age')

  // An Account that is recorded to have left nothing of the change may review it. Any other ending of its Attempt bars it.
  behave.worker = async request => request.attempt.endsWith('.1')
    ? { status: 'failed', reason: 'out of quota', unavailable: 'quota', change: request.base }
    : { status: 'succeeded', change: await change(request.base!, 'taken-over.txt') }
  const takenOver = await publication((await submit({ task: taskObject('Written by the second Account asked.') })).work)
  const [leftNothing, wrote] = takenOver.steps[0]!.attempts
  assert.deepEqual([leftNothing!.status, leftNothing!.change, wrote!.status], ['failed', undefined, 'succeeded'], 'an Attempt that changed nothing shows no commit')
  assert.notEqual(leftNothing!.worker, wrote!.worker)
  // Registered under another ref, an Account is asked afresh: the login is what counts.
  const returned = work.registerWorker({ ref: 'returned/1', login: leftNothing!.worker!, runtime: 'fake', capabilities: ['review.finding'], run: async () => ({ status: 'succeeded', text: 'Read.', model: 'm' }) })
  firstAgain()
  secondWriter()
  const free = await finished((await review({ reviews: takenOver.id, context: 'Nothing left.' })).work)
  assert.deepEqual([free.status, free.steps[0]!.attempts[0]?.worker], ['succeeded', 'returned/1'], free.reason)
  const works = ctx.storageDomain.get('system_work')!.table('work')
  const asRecorded = works.get(takenOver.id) as { events: { type: string; step?: string; attempt?: string; at: string; change?: GitTree }[] }
  const keptChange = await change(takenOver.base!, 'kept.txt')
  const ending = asRecorded.events.find(event => event.type === 'observed')!
  const { change: _left, ...untold } = ending
  for (const [name, events] of [
    ['a kept change', [{ ...ending, change: keptChange }]],
    // Also what a record says that was written before an unchanged worktree was told from a failed capture.
    ['a change that could not be captured', [untold]],
    ['a cancelled Attempt', [{ ...untold, status: 'cancelled' }]],
    ['a lost Attempt', [{ type: 'attempt-lost', at: ending.at, step: ending.step, attempt: ending.attempt }]],
    ['no recorded end', []],
  ] as const) {
    await works.put(takenOver.id, { ...asRecorded, events: asRecorded.events.flatMap(event => event === ending ? events : [event]) })
    const still = await finished((await review({ reviews: takenOver.id, context: `After ${name}.` })).work)
    assert.equal(still.status, 'failed', name)
    assert.match(still.reason!, /returned\/1 \(wrote the change/, name)
  }
  await works.put(takenOver.id, asRecorded)
  returned()

  // A review that succeeded and whose comment was not posted before the Host stopped is posted when it starts again.
  const record = ctx.storageDomain.get('system_work')!.table('work').get(done.id) as { events: { type: string }[] }
  const unposted = 'w-unposted-review'
  await ctx.storageDomain.get('system_work')!.table('work').put(unposted, { id: unposted, events: record.events.filter(event => event.type !== 'published') })
  await ctx.fiber.dispose()
  await start(undefined, [], true)
  assert.equal((await posted(unposted)).publication!.attempts[0]!.outcome, 'opened')
  assert.equal(mine(unposted).length, 1)

  await t.test('a named branch holds the candidate, is published, repaired and read by a review', async namedTest => {
    const originalWorker = behave.worker
    namedTest.after(() => { behave.worker = originalWorker })
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const task = { ...taskObject('Make a change on a named branch.'), branch: 'feat/some-words' }
    const named = await publication((await submit({ task })).work)
    const name = `feat/some-words-w${named.id.slice(2, 10)}`
    assert.deepEqual(named.integration, { state: 'done', branch: name })
    assert.equal(await resolve(repo, `refs/heads/${name}`), named.candidate!.commit)
    assert.equal(await resolve(github().remote, `refs/heads/${name}`), named.candidate!.commit)
    const pr = github().prs.find((p: any) => p.number === named.publication!.number)
    assert.equal(pr.headRefName, name)
    const other = await publication((await submit({ key: `another-${named.id}`, task })).work)
    assert.notEqual(other.integration.branch, name, 'two Works with the same requested branch stay apart')

    // Reopen the records before admitting the repair: its branch comes from integration.
    await ctx.fiber.dispose()
    await start(undefined, [], true)
    const repaired = await publication((await work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('Repair the named Work.'), repairs: named.id } })).work)
    assert.equal(repaired.status, 'succeeded', repaired.reason)
    assert.equal(repaired.base!.commit, named.candidate!.commit)
    assert.equal(repaired.candidate!.parent, named.candidate!.commit)
    assert.equal(await resolve(github().remote, `refs/heads/${name}`), repaired.candidate!.commit)
    assert.equal(repaired.publication!.number, pr.number)
    assert.equal(github().prs.find((p: any) => p.number === pr.number).comments.length, 1)

    const restore = behave.worker
    const remove = registerWorker('named-reviewer/1', ['review.finding'])
    try {
      behave.worker = async () => ({ status: 'succeeded', text: 'Read the repaired head.' })
      const reviewed = await finished((await work.submit({ workflow: 'review', task: { title: 'Review named branch', reviews: repaired.id } })).work)
      assert.equal(reviewed.status, 'succeeded', reviewed.reason)
      assert.equal(reviewed.reviews!.head, repaired.candidate!.commit)
      assert.equal(seen.worker.findLast(r => r.step === 'review')!.base!.commit, repaired.candidate!.commit)
    } finally { remove(); behave.worker = restore }
  })
})

test('a research round is asked for with a Project that names a destination, and each succeeded Work posts its stored result once on the round\'s pull request', { timeout: 300_000 }, async t => {
  await gitHost(t)
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memoryFile, 'Never quote the private line of the Memory.\n')
  t.after(() => rmSync(memoryFile, { force: true }))
  const round = 77
  setGithub(s => { s.prs.push({ number: round, url: `https://github.com/test/project/pull/${round}`, title: 'Round', body: '', state: 'OPEN', isDraft: false, baseRefName: 'dev', headRefName: 'research/round', headRefOid: 'a'.repeat(40), comments: [] }) })
  const credential = 'made-up-research-login-value-1234567890'
  const task = (goal: string, over: Record<string, unknown> = {}) => Object.fromEntries(Object.entries({ title: 'Which interface', goal, decides: 'Which interface.', evidence: 'The endpoints.', round: String(round), ...over }).filter(([, value]) => value !== undefined))
  const ask = (goal: string, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => work.submit({ workflow: 'research', project: 'named', task: task(goal, over), ...extra } as any)

  // Admission.
  for (const bad of ['0', '012', '7 7', '#77', 'one', '', 0, -1, 1.5, 1e21]) await assert.rejects(ask('Bad round.', { round: bad }), refused(/round: expected the number of the round's pull request, such as 61/))
  await assert.rejects(work.submit({ workflow: 'research', task: task('No project.') }), refused(/round.*project/))
  await assert.rejects(ask('Repository.', {}, { project: undefined, repository: repo }), refused(/repository/))
  await assert.rejects(work.submit({ workflow: 'investigate', project: 'named', task: { title: 'T', goal: 'G', round: '1' } }), refused(/round: not a field/))
  await ctx.fiber.dispose()
  await start(undefined, [], false)
  await assert.rejects(ask('No destination.'), refused(/round.*destination/))
  await ctx.fiber.dispose()
  await start(undefined, [], true)
  const again = registerWorker('research/1', ['research.investigate', 'citations.note', 'research.synthesis', 'citations.quote', 'citations.gate'])
  t.after(again)
  let pages = registerWorker('pages/1', ['research.investigate'])
  t.after(() => pages())

  const text = `Result: GET /v1/messages works.\nRead ${homedir()}/notes/x.txt and /v1/models.\nNever quote the private line of the Memory.\n`
  behave.worker = async request => ({ status: 'succeeded', text, model: 'model-x' })
  const receipt = await ask('Which endpoints exist?')
  assert.equal('base' in receipt, false)
  const done = await finished(receipt.work)
  assert.equal(done.status, 'succeeded', done.reason)
  const record = ctx.storageDomain.get('system_work')!.table('work').get(done.id) as { events: { type: string; [key: string]: unknown }[] }
  const admitted = record.events[0]!
  assert.equal(admitted.project, 'named')
  assert.deepEqual(admitted.destination, { remote: 'origin', base: 'dev' })
  for (const key of ['repository', 'base', 'check']) assert.equal(key in admitted, false)
  const pr = () => github().prs.find((p: any) => p.number === round)
  const mine = (id: string) => pr().comments.filter((c: any) => c.body.startsWith(`System Host: research Work ${id} `))
  const posted = async (id: string) => { await until(() => !!work.show(id)!.publication?.attempts.length); return work.show(id)! }
  const view = await posted(done.id)
  assert.equal(mine(done.id).length, 1)
  const body: string = mine(done.id)[0].body
  assert.equal(body.split('\n')[0], `System Host: research Work ${done.id} (research version ${done.workflow.version})`)
  assert.ok(body.includes('**Which interface**'))
  assert.ok(body.includes(`- Task: \`${done.task}\``))
  for (const step of done.steps) {
    const attempt = step.attempts.findLast(a => a.output)
    if (attempt) assert.ok(body.includes(`- ${step.id} (${attempt.worker}, model-x): \`${attempt.output}\`${step.writer === undefined || step.writer === attempt.worker ? '' : `, for the report by ${step.writer}`}\n`), step.id)
  }
  assert.ok(body.includes(', for the report by pages/1\n'), 'a citation note says whose report it is about')
  assert.ok(body.includes(`- Result: \`${done.result}\``))
  assert.ok(!body.includes('one provider'), 'reports of two providers are not said to be of one')
  assert.ok(body.includes(`\`system work show --work ${done.id}\` and \`system artifact read --artifact <Artifact ID>\``))
  assert.ok(body.includes('GET /v1/messages works.') && body.includes('and /v1/models.'), 'a word that begins with a slash stays')
  assert.ok(!body.includes(homedir()) && body.includes('Read [path outside repository] and'), 'a path under the home directory is replaced')
  assert.ok(!body.includes('private line'), 'a line of the Memory is replaced')
  assert.equal(view.publication!.comment, mine(done.id)[0].url)
  assert.deepEqual([view.publication!.number, view.publication!.attempts[0]!.outcome], [round, 'opened'])
  await Promise.all([work.publish(done.id), work.publish(done.id)])
  assert.equal(mine(done.id).length, 1, 'posting again posts nothing')
  pages()
  pages = registerWorker('research/2', ['research.investigate'])
  const second = await finished((await ask('Which other endpoints exist?')).work)
  await posted(second.id)
  assert.ok(mine(second.id)[0].body.includes('\n\n**Note:** all reports are by one provider: research.\n\n'), 'the comment says that one provider wrote every report')
  pages()
  pages = registerWorker('pages/1', ['research.investigate'])
  assert.equal(pr().comments.length, 2, 'a second Work of the round adds a second comment')

  // A round written as a number is admitted. A comment refers to no issue: an address is written in code, a short form is shown as written.
  const address = 'https://github.com/other/project/issues/66'
  const mixedText = `See ${address} and other/project#12 for it.`
  behave.worker = async () => ({ status: 'succeeded', text: mixedText })
  const mixed = await finished((await ask('Address and short reference.')).work)
  await posted(mixed.id)
  assert.equal(mine(mixed.id).length, 1)
  const mixedBody: string = mine(mixed.id)[0].body
  assert.ok(mixedBody.includes('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n```\n'), 'a short reference surviving the address code span makes the result shown as written')
  assert.ok(mixedBody.includes(`\n${mixedText}\n`), 'the mixed references stay as written inside the fence')
  assert.ok(!mixedBody.includes(`\`${address}\``), 'the as-written result has no address code span made by the Host')

  behave.worker = async () => ({ status: 'succeeded', text: `See ${address} for it.` })
  const numeric = await finished((await ask('Numeric round.', { round })).work)
  await posted(numeric.id)
  assert.equal(mine(numeric.id).length, 1)
  const coded: string = mine(numeric.id)[0].body
  assert.ok(coded.includes(`\`${address}\``) && !coded.includes('shown as written'))
  const asked = github().calls.filter((c: any) => c.args[1] === 'markdown').map((c: any) => c.input.text as string)
  assert.ok(asked.length >= 2 && asked.at(-1)!.includes(`\`${address}\``) && coded.includes(asked.at(-1)!.trim()), 'the host rendered the code form again, and posted it')
  behave.worker = async () => ({ status: 'succeeded', text: 'See other/project#12 for it.' })
  const short = await finished((await ask('Short reference.')).work)
  await posted(short.id)
  assert.equal(mine(short.id).length, 1)
  assert.ok(mine(short.id)[0].body.includes('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n```\n'))

  setGithub(s => { s.users = ['someone'] })
  const mentionText = 'Ask &#64;someone for it.'
  behave.worker = async () => ({ status: 'succeeded', text: mentionText })
  const mention = await finished((await ask('Surviving mention.')).work)
  await posted(mention.id)
  assert.equal(mine(mention.id).length, 1)
  const mentionBody: string = mine(mention.id)[0].body
  assert.ok(mentionBody.includes('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n```\n'), 'a mention surviving the usual form makes the result shown as written')
  assert.ok(mentionBody.includes(`\n${mentionText}\n`), 'the surviving mention stays as written inside the fence')
  setGithub(s => { delete s.users })

  // A result too long for a comment is cut at a line end, with its note before it.
  const lines = Array.from({ length: 7000 }, (_, i) => `line ${i} of the result`).join('\n')
  const cut = roundComment({ admitted, view: done } as any, 'T', { id: 'artifact-r', text: `\`\`\`\n${lines}` })
  assert.ok(cut.line.length + 2 + cut.text.length <= 60_000)
  const note = 'The result is longer than a comment holds: what follows is its beginning, and the whole is in the result Artifact artifact-r.'
  assert.ok(cut.text.indexOf(note) !== -1 && cut.text.indexOf(note) < cut.text.indexOf('```'))
  const tail = cut.text.slice(cut.text.indexOf('```'))
  assert.ok(tail.split('\n').at(-1)!.startsWith('line ') && /^line \d+ of the result$/.test(tail.split('\n').at(-1)!))

  // A credential is not posted; a closed pull request is `failed` until it is open again; a failed Work posts nothing.
  const removeLogin = work.registerWorker({ ref: 'research/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [credential], run: async () => ({ status: 'failed' }) })
  behave.worker = async () => ({ status: 'succeeded', text: `Holds ${credential}` })
  const leaked = await finished((await ask('Leak it.')).work)
  const refusedView = await posted(leaked.id)
  assert.match(refusedView.publication!.reason!, /research\/login.*replace/)
  assert.equal(refusedView.publication!.attempts.at(-1)!.outcome, 'failed')
  assert.equal(mine(leaked.id).length, 0)
  assert.equal(JSON.stringify(work.show(leaked.id)).includes(credential), false)
  removeLogin()
  behave.worker = async () => { setGithub(s => { s.prs.find((p: any) => p.number === round).state = 'CLOSED' }); return { status: 'succeeded', text: 'Closed.' } }
  const closed = await finished((await ask('Closed round.')).work)
  assert.match((await posted(closed.id)).publication!.reason!, /round's pull request is not open/)
  assert.equal(mine(closed.id).length, 0)
  setGithub(s => { s.prs.find((p: any) => p.number === round).state = 'OPEN' })
  await work.publish(closed.id) // the automatic post may still be finishing
  await work.publish(closed.id)
  assert.equal(mine(closed.id).length, 1)
  assert.notEqual((await work.publish(closed.id)).publication!.attempts.at(-1)!.outcome, 'failed')
  assert.equal(mine(closed.id).length, 1)
  const count = pr().comments.length
  behave.worker = async () => ({ status: 'failed', reason: 'nothing' })
  const broken = await finished((await ask('Broken.')).work)
  assert.equal(broken.status, 'failed')
  await assert.rejects(work.publish(broken.id), /only a research Work that succeeded/)
  assert.equal(pr().comments.length, count)

  // Without a round nothing is posted, and a replay with a round is admitted and never published.
  behave.worker = async () => ({ status: 'succeeded', text: 'Plain.' })
  const plain = await finished((await ask('Plain.', { round: undefined })).work)
  assert.equal(plain.publication, undefined)
  const replayed = await finished((await ask('Replayed.', {}, { replay: 'trial' })).work)
  assert.equal(replayed.publication, undefined)
  await assert.rejects(work.publish(replayed.id), refused(/replay/))
})

test('destination reasons describe only a publishable candidate and name an unpublished repair target', async () => {
  await ctx.fiber.dispose()
  await start()
  behave.worker = async () => ({ status: 'failed', reason: 'nothing produced' })
  const failed = await finished((await submit()).work)
  assert.equal(failed.publication?.reason, undefined)
  await assert.rejects(work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair unpublished.'), repairs: failed.id } }), /repairs:.*Host never published/)
})

test('a replay is never published, whatever the workspace names, and a review or a repair cannot be one', { timeout: 300_000 }, async t => {
  const remote = await gitHost(t)
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, criteria: [{ id: 'add-file', status: 'met', evidence: 'x.txt:1' }] } })
  const calls = github().calls.length
  const opened = github().prs.length
  const replay = await submit({ replay: 'rehearsal' })
  // The control is published, and was admitted after the replay: by then the replay would have been.
  const control = await publication((await submit()).work)
  const done = await finished(replay.work)
  assert.equal(done.status, 'succeeded')
  assert.equal(done.replay, 'rehearsal')
  assert.equal(done.integration.state, 'done', 'the branch in the repository is made as for any Work')
  assert.ok(await branch(done.id))
  assert.equal((await git(repo, ['ls-remote', remote, `refs/heads/system/${done.id}`])).trim(), '', 'no branch is pushed')
  assert.deepEqual(github().calls.slice(calls).filter((call: any) => JSON.stringify(call.args).includes(done.id)), [], 'the git host is not asked about it')
  assert.equal(github().prs.length, opened + 1, `only the control ${control.id} has a pull request`)
  assert.equal(done.publication?.attempts.length, 0)
  assert.equal(done.publication?.reason, 'no pull request is opened because the Work is a replay')
  await assert.rejects(work.publish(done.id), refused(/replay is never published/))
  assert.equal(github().prs.length, opened + 1)

  await assert.rejects(work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair.'), repairs: control.id }, replay: 'x' }), refused(/replay:.*repair/))
  await assert.rejects(work.submit({ workflow: 'review', task: { title: 'Review.', reviews: control.id }, replay: 'x' }), refused(/replay:.*review/))
})

/** The headings and the raw tags of a body that stand outside its fences and code spans, in order. */
const outline = (body: string): string[] => body.replace(/^(`{3,}).*\n[^]*?\n\1$/gm, '').replace(/(`+)[^`].*?\1/g, '').match(/^## .*|<summary>.*|<\/?(?!summary)[a-z]+>/gm) ?? []
const folded = (summary: string) => ['<details>', `<summary>${summary}</summary>`, '</details>']

test('a publication leaves an empty part out, names the step of each of several statements, and keeps what would break out of its place inside', async t => {
  const at = '2026-12-20T00:00:00.000Z'
  const observed = (step: string, extra: object) => [
    { type: 'dispatched', at, step, attempt: `${step}-1`, worker: 'fake/1' },
    { type: 'observed', at, step, attempt: `${step}-1`, status: 'succeeded', ...extra },
  ]
  const state = (workflow: string, ...events: object[]) => fold({ id: 'w-summary', events: [{ type: 'admitted', at, key: 'key', request: 'request', workflow: expandPools(workflows[workflow]!, () => []), task: 'task' }, ...events] as any })
  const record = folded('The record of the Work: Workflow, base commit, Attempts, Check').map(line => line.replace(', base commit, Attempts, Check', ', Attempts'))

  await t.test('without criteria and Check, with two steps', () => {
    const body = publicationBody(state('brainstorm', ...observed('idea-a', { summary: '@someone fixes #12 <b>summary</b>' }), ...observed('idea-b', { summary: 'Another.' })), { title: 'A summary', goal: 'Choose a course.' }, [])
    assert.deepEqual(outline(body), ['## What changes', '## Details', ...record])
    assert.ok(body.includes('(idea-a, idea-a-1)\n\n```\n@someone fixes #12 <b>summary</b>\n```\n') && body.includes('(idea-b, idea-b-1)\n\n```\nAnother.\n```\n'), body)
    assert.ok(!body.includes('undefined'), body)
  })
  await t.test('a long line of a statement is broken at spaces, and nothing else in it changes', () => {
    const word = 'w'.repeat(120)
    const summary = `${'a'.repeat(49)} ${'b'.repeat(50)} c  d\n\n- ${word} \`\`\` e\n${'f'.repeat(50)} ${'g'.repeat(50)}`
    const body = publicationBody(state('brainstorm', ...observed('idea-a', { summary })), { title: 'T', goal: 'G' }, [])
    assert.ok(body.includes(`\n\n\`\`\`\`\n${'a'.repeat(49)} ${'b'.repeat(50)}\nc  d\n\n-\n${word}\n\`\`\` e\n${'f'.repeat(50)}\n${'g'.repeat(50)}\n\`\`\`\`\n`), body)
  })
  await t.test('without a goal and a statement', () => {
    assert.deepEqual(outline(publicationBody(state('brainstorm', ...observed('idea-a', {})), { title: 'Nothing said' }, [])), ['## Details', ...record])
  })
  await t.test('a criterion no report names, and a requirement that would leave its cell', () => {
    const body = publicationBody(state('development'), { title: 'T', goal: 'G', acceptance: [{ id: 'plain', requirement: 'Keep `a|b`\nand **c**.' }, { id: 'raw', requirement: 'Close </details> |\n```\nnow' }] }, [])
    assert.ok(body.includes('\n| `plain` | not reported | Keep `a\\|b` and **c**. |\n| `raw` | not reported | ```` Close </details> \\| ``` now ```` |\n\n'), body)
  })
  for (const [name, text, inside] of [
    ['a tag', 'Close </details> here.', false],
    ['a comment', 'Open <!-- here.', false],
    ['a fence left open', '~~~\n```', false],
    ['a fence that opens beside a list marker', '- ~~~\n  ```\n  ~~~\n  </details>\n  ```', false],
    ['a fence too far in to be one', 'a\n    ~~~\n    </details>\n    ~~~', false],
    ['a fence its list item ends', '- a\n  ```\n</details>\n  ```', false],
    ['a fence line too far in to end the fence', '```\n    ```\n```\n</details>\n```', false],
    ['a fence line that a non-breaking space keeps from closing', '```\n```\u00a0', false],
    ['a fence whose list item ends at a line of a non-breaking space', '- a\n\n  ```\n\u00a0\n  ```', false],
    ['a code span over two lines', '`a\nb` </details> `c`', false],
    ['a backtick that opens no code span', '\\` </details> `', false],
    ['a cell that ends in a code span', 'a | b\n--- | ---\n` | </details> `', false],
    ['a tag in a code span', 'Keep `</details>` *here*.', true],
    ['a tag in a whole fence', 'See:\n\n```html\n</details>\n```\n\n*Then* go.', true],
  ] as const) await t.test(`a Task field with ${name} is ${inside ? 'rendered' : 'fenced'}`, () => {
    const body = publicationBody(state('development'), { title: 'T', goal: 'G', context: text, constraints: ['*Last.*'] }, [])
    const fence = text.includes('```') ? '````' : '```'
    assert.ok(body.includes(`\n\n**context**\n\n${inside ? text : `${fence}\n${text}\n${fence}`}\n\n**constraints**\n\n- *Last.*\n\n</details>\n`), body)
  })
})

test('the report asks the git host once for a repository, stores nothing, and gives a pull request it cannot read as unknown', { timeout: 300_000 }, async t => {
  await gitHost(t)
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, criteria: [{ id: 'add-file', status: 'met', evidence: 'x.txt:1' }] }, usage: { inputTokens: 7, outputTokens: 3 } })
  const first = await publication((await submit()).work)
  const since = first.admittedAt
  const second = await publication((await submit()).work)
  const repair = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair the first.'), title: 'Repair the first.', repairs: first.id } })).work)
  assert.equal(repair.repairs, first.id)
  // Earlier tests moved the clock: the period ends with the repair.
  const period = { since, until: new Date(Date.parse(repair.admittedAt) + 1).toISOString() }
  setGithub(s => { s.prs.find((p: any) => p.number === second.publication!.number).state = 'MERGED'; s.prs.find((p: any) => p.number === second.publication!.number).mergedAt = '2026-12-05T00:00:00Z' })
  const puts: unknown[] = []
  const put = ctx.artifacts.putText
  ctx.artifacts.putText = (input) => { puts.push(input); return put(input) }
  const reads: unknown[] = []
  const read = ctx.artifacts.readText
  ctx.artifacts.readText = (...input: Parameters<typeof read>) => { reads.push(input); return read(...input) }
  t.after(() => { ctx.artifacts.putText = put; ctx.artifacts.readText = read })
  const listed = (await every()).map(one => one.id)
  reads.length = 0
  const events = () => listed.map(id => [id, work.show(id)!.events])
  const before = events()
  const calls = () => github().calls.filter((c: any) => c.args[0] === 'pr').length
  const viewed = calls()
  // More newer pull requests than `gh` lists by itself: the recorded ones are still found.
  const others = Array.from({ length: 40 }, (_, index) => ({ number: 1000 + index, state: 'OPEN', headRefName: `other-${index}` }))
  setGithub(s => { s.prs.push(...others) })
  const result = await work.report(period)
  assert.deepEqual([calls() - viewed, puts.length, reads.length, events()], [1, 0, 0, before], 'one call of the git host for two pull requests, no Task read, and no event or Artifact written')
  setGithub(s => { s.prs = s.prs.filter((p: any) => p.number < 1000) })
  assert.equal(result.works.total, 3)
  assert.deepEqual(result.pullRequests, { recorded: 2, open: 1, merged: 1, closed: 0, mergedWithoutRepair: 1, mergedRepairedInside: 0, repairWorks: 1, repairsPerPullRequest: 0.5, unknown: [] })
  assert.deepEqual([result.acceptedOutcomes.count, result.acceptedOutcomes.inputTokens, result.timeToMerge.count], [1, 7, 1])
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  // From the ledger: each Work dispatched its Worker step first and its Check later.
  const waits = [first, second, repair].map(one => Date.parse((ledger.get(one.id) as import('../src/record.ts').WorkRecord).events.filter(event => event.type === 'dispatched')[0]!.at) - Date.parse(one.admittedAt)).sort((a, b) => a - b)
  assert.deepEqual(result.projects?.map((one) => [one.direct.works, one.direct.toFirstDispatch, one.providers.map((spent) => spent.inputTokens)]), [[3, { count: 3, medianMs: waits[1], p95Ms: waits[2], longestMs: waits[2] }, [21]]], 'the Host gives the report the time of each first dispatch')
  assert.deepEqual(result.criteria, { declared: 2, met: 2, worksWithoutReport: 0 }, 'the two first Works; the repair is no first Work')
  assert.equal(result.timeToMerge.longestMs, Date.parse('2026-12-05T00:00:00Z') - Date.parse(second.admittedAt))
  // Bounds: a Work is in the period by its admission time.
  const unasked = calls()
  assert.deepEqual((await work.report({ ...period, since: repair.admittedAt })).works.byWorkflow, { development: 1 })
  assert.equal(calls() - unasked, 0, 'the git host is read only for the pull requests of the period, and this one holds none')
  assert.equal((await work.report({ ...period, until: repair.admittedAt })).works.total, result.works.total - 1, 'the end of the period is excluded')
  assert.equal((await work.report({ until: '2000-01-01T00:00:00Z' })).works.total, 0)

  // A group keeps its repairs whatever the period: the repair is admitted after the end, and the merged pull request still holds it.
  setGithub(s => { const pr = s.prs.find((p: any) => p.number === first.publication!.number); pr.state = 'MERGED'; pr.mergedAt = '2026-12-04T00:00:00Z' })
  const cut = await work.report({ since, until: repair.admittedAt })
  assert.equal(cut.works.total, 2, 'the repair is not a Work of the period')
  assert.deepEqual(cut.pullRequests, { recorded: 2, open: 0, merged: 2, closed: 0, mergedWithoutRepair: 1, mergedRepairedInside: 0, repairWorks: 1, repairsPerPullRequest: 0.5, unknown: [] })
  assert.deepEqual([cut.acceptedOutcomes.count, cut.acceptedOutcomes.inputTokens], [2, 21], 'the repair costs into the accepted outcome of the first Work')
  // A repair in the period whose first Work is before it is in the Works and in no group.
  const late = await work.report({ since: second.admittedAt, until: period.until })
  assert.equal(late.works.total, 2)
  assert.deepEqual([late.pullRequests.recorded, late.pullRequests.repairWorks, late.pullRequests.unknown], [1, 0, []])
  // A pull request the git host gives as closed is closed, and no accepted outcome.
  setGithub(s => { s.prs.find((p: any) => p.number === second.publication!.number).state = 'CLOSED' })
  const closed = await work.report(period)
  assert.deepEqual([closed.pullRequests.open, closed.pullRequests.closed, closed.pullRequests.merged, closed.acceptedOutcomes.count], [0, 1, 1, 1])

  // A date alone is the start of that day in UTC, whatever the zone of the machine.
  const zone = process.env.TZ
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })
  const day = first.admittedAt.slice(0, 10)
  const nextDay = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    process.env.TZ = tz
    const inDay = await work.report({ since: day, until: nextDay })
    assert.deepEqual(inDay.works, (await work.report({ since: `${day}T00:00:00Z`, until: `${nextDay}T00:00:00Z` })).works, `a date alone is read in UTC in ${tz}`)
  }
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone
  // A merge time that is no time leaves the pull request unknown, and the rest of the report is given.
  setGithub(s => { const pr = s.prs.find((p: any) => p.number === first.publication!.number); pr.state = 'MERGED'; pr.mergedAt = 'not a time' })
  const odd = await work.report(period)
  operations['work.report'].result.parse(odd)
  assert.deepEqual([odd.pullRequests.merged, odd.pullRequests.closed, odd.pullRequests.unknown.map(one => one.work)], [0, 1, [first.id]])
  assert.match(odd.pullRequests.unknown[0]!.reason, /no time/)
  assert.equal(odd.acceptedOutcomes.count, 0)
  assert.equal(odd.timeToMerge.count, 0)

  // A pull request the git host does not name is unknown, and the others are read.
  const kept = github().prs
  setGithub(s => { s.prs = s.prs.filter((p: any) => p.number !== first.publication!.number) })
  const unnamed = await work.report(period)
  assert.deepEqual([unnamed.pullRequests.merged, unnamed.pullRequests.closed, unnamed.pullRequests.unknown.map(one => one.work)], [0, 1, [first.id]])
  assert.match(unnamed.pullRequests.unknown[0]!.reason, /did not name/)
  setGithub(s => { s.prs = kept })

  setGithub(s => { s.mode = 'unreachable' })
  const unreached = await work.report(period)
  assert.deepEqual([unreached.works.total, unreached.pullRequests.unknown.map(one => one.reason)], [3, ['could not reach github.com', 'could not reach github.com']])

  setGithub(s => { s.mode = 'signed-out' })
  const unread = await work.report(period)
  assert.deepEqual([unread.pullRequests.recorded, unread.pullRequests.merged, unread.acceptedOutcomes.count, unread.pullRequests.unknown.map(one => one.work).sort()], [2, 0, 0, [first.id, second.id].sort()])
  assert.match(unread.pullRequests.unknown[0]!.reason, /gh auth login/)
  const record = ledger.get(first.id)! as import('../src/record.ts').WorkRecord
  const terminal = record.events.findLast(event => event.type === 'terminal')!
  await ledger.put(first.id, { ...record, events: [
    { ...record.events[0], key: 'schedule/report-watch/0' }, ...record.events.slice(1),
    { type: 'published', at: new Date(Date.parse(terminal.at) + 60_000).toISOString(), outcome: 'failed', reason: 'publication later than termination' },
  ] })
  try {
    const timed = await work.report({ since: first.admittedAt, until: second.admittedAt })
    assert.equal(timed.scheduleDuration.p95Ms, Date.parse(terminal.at) - Date.parse(first.admittedAt), 'duration ends at the last terminal event, not later publication')
  } finally {
    await ledger.put(first.id, record)
  }
})


test('each lane of a pool goes to an able Account no other lane has, of an unused provider first, and the pool needs `min` reports, of any provider', { timeout: 300_000 }, async t => {
  await ctx.fiber.dispose()
  await start(6)
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  t.after(registerWorker('steps/1', ['research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']))
  const task = (title: string) => ({ title, goal: 'Outside sources', decides: 'A course', evidence: 'Opened pages' })
  type Account = string | (Partial<Worker> & { ref: string; answer?: WorkerResult; joining?: Account[] })
  const quotaAt = (percentUsed: number, resetsIn = 3_600_000): Worker['quota'] => async () => ({ quota: { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed, resetsAt: new Date(Date.now() + resetsIn).toISOString() } } } })
  const out = (unavailable: 'quota' | 'signed-out' | 'overloaded' | 'too-long'): WorkerResult => ({ status: 'failed', reason: unavailable, unavailable })
  let number = 0
  /** One research over these Accounts: which wrote a report, in name order, what the synthesis read, and which were asked. */
  const research = async (accounts: Account[], reports?: number, before = async () => {}) => {
    const asked: string[] = []
    const removes: (() => void)[] = []
    // `joining` are Accounts that register while this one works, so that no earlier lane has read them.
    const register = (one: Account): void => {
      const { answer, joining = [], ...worker } = typeof one === 'string' ? { ref: one } as Exclude<Account, string> : one
      removes.push(work.registerWorker({
        runtime: 'fake', capabilities: ['research.investigate'], ...worker,
        run: async request => (asked.push(worker.ref), joining.forEach(register), answer ?? { status: 'succeeded', text: `Report ${request.step}` }),
      }))
    }
    accounts.forEach(register)
    behave.worker = async request => ({ status: 'succeeded', text: `Text of ${request.step}` })
    seen.worker = []
    try {
      await before()
      const receipt = await work.submit({ key: `schedule/lanes/${++number}`, workflow: 'research', task: task(`Lanes ${number}`), ...(reports === undefined ? {} : { reports }) })
      const view = await finished(receipt.work)
      const lanes = view.steps.filter(step => step.id.endsWith('.report'))
      return {
        view, lanes, asked: asked.sort(),
        wrote: lanes.flatMap(step => step.attempts.filter(one => one.status === 'succeeded').map(one => one.worker!)).sort(),
        read: seen.worker.find(request => request.work === view.id && request.step === 'synthesis')?.inputs?.map(one => one.step).sort(),
      }
    } finally { removes.forEach(remove => remove()) }
  }
  const succeeded = (run: Awaited<ReturnType<typeof research>>, wrote: string[], reason?: RegExp) => {
    assert.equal(run.view.status, 'succeeded', run.view.reason)
    assert.deepEqual(run.wrote, wrote)
    assert.deepEqual(run.read, wrote.map(ref => `${ref}.citations`), 'the synthesis reads each checked report under the name of who wrote it')
    if (reason === undefined) assert.equal(run.view.reason, undefined)
    else assert.match(run.view.reason!, reason)
  }

  await t.test('two reports of one provider beside two others', async () => {
    const four = await research(['a/1', 'b/1', 'c/1', 'c/2'], 4)
    succeeded(four, ['a/1', 'b/1', 'c/1', 'c/2'])
    for (const step of four.view.steps.filter(step => step.id.endsWith('.citations'))) {
      const report = four.lanes.find(lane => lane.id === step.id.replace('citations', 'report'))!
      assert.equal(step.writer, report.attempts[0]!.worker, 'a later step of the lane says who wrote its report')
      assert.deepEqual(seen.worker.find(request => request.step === step.id)!.inputs?.map(one => one.step), [`${step.writer}.report`], 'the citation check labels passages by who wrote them')
    }
  })
  for (const unavailable of ['quota', 'signed-out', 'overloaded'] as const) await t.test(`an Account that ends ${unavailable} is replaced, also by one of a provider that has a report`, async () => {
    const run = await research(['a/1', { ref: `b-${unavailable}/1`, answer: out(unavailable) }, 'c/1', 'c/2'])
    succeeded(run, ['a/1', 'c/1', 'c/2'])
    assert.deepEqual(run.lanes.map(step => step.attempts.length).sort(), [1, 1, 2], 'the lane goes on in the same Work')
  })
  await t.test('a provider that refused the text as too long is no unused provider: the lane goes to one that has a report', async () => {
    const long = out('too-long')
    const run = await research([{ ref: 'b/1', answer: long }, { ref: 'b/2', answer: long }, 'c/1', 'c/2'], 2)
    succeeded(run, ['c/1', 'c/2'], /^all reports are by one provider: c$/)
  })
  await t.test('an unused provider whose only Account is over the ceiling is not free, and an Account of a used one is read before it is chosen', async () => {
    const run = await research(['a/1', { ref: 'b/1', answer: out('quota'), joining: [{ ref: 'd/1', quota: quotaAt(100) }, { ref: 'c/2', quota: quotaAt(100) }, { ref: 'c/3', quota: quotaAt(5) }] }, 'c/1'])
    succeeded(run, ['a/1', 'c/1', 'c/3'])
    assert.deepEqual(run.asked, ['a/1', 'b/1', 'c/1', 'c/3'])
  })
  await t.test('two reports of one provider are enough, and the reason names it', async () => {
    succeeded(await research(['a/1', 'a/2', { ref: 'b/1', answer: out('quota') }]), ['a/1', 'a/2'], /^all reports are by one provider: a$/)
    succeeded(await research(['a/1', 'a/2']), ['a/1', 'a/2'], /^all reports are by one provider: a$/)
    const dropped = await research(['a/1', 'a/2', 'b/1'], 3, async () => {
      behave.worker = async request => request.inputs?.[0]?.step === 'b/1.report' ? { status: 'failed', reason: 'no block' } : { status: 'succeeded', text: `Text of ${request.step}` }
    })
    assert.deepEqual(dropped.read, ['a/1.citations', 'a/2.citations'])
    assert.match(dropped.view.reason!, /^the pool reports went on with 2 of 3 reports, 1 missing: reports-\d; all reports are by one provider: a$/, 'a report that dropped out is not counted')
    await assert.rejects(research([{ ref: 'a/1', login: 'one' }, { ref: 'b/1', login: 'one' }]), refused(/the pool reports needs 2 Accounts with research\.investigate; this Host has 1: one/))
  })
  await t.test('more lanes than able Accounts, and one Account asked once, whatever its answer or its refs', async () => {
    succeeded(await research(['a/1', 'b/1'], 5), ['a/1', 'b/1'], /the pool reports went on with 2 of 5 reports, 3 missing: reports-3, reports-4, reports-5/)
    succeeded(await research(['a/1', { ref: 'c/1', login: 'one', concurrency: 2 }, { ref: 'c/2', login: 'one', concurrency: 2 }], 3), ['a/1', 'c/1'], /1 missing/)
    const failing = await research(['a/1', 'b/1', { ref: 'c/1', answer: { status: 'failed', reason: 'no page opened' } }], 4)
    succeeded(failing, ['a/1', 'b/1'], /2 missing/)
    assert.deepEqual(failing.asked, ['a/1', 'b/1', 'c/1'])
    // A lane waits for no Account to be back: the other reports go on.
    succeeded(await research(['a/1', 'b/1', { ref: 'soon/1', quota: quotaAt(100, 1_800_000) }], 3), ['a/1', 'b/1'], /1 missing/)
  })
  await t.test('a Work that went on without a lane and failed later is reported under the step that ended it', async () => {
    const { view } = await research(['a/1', 'b/1', { ref: 'c/1', answer: { status: 'failed', reason: 'no page opened' } }], 3, async () => {
      behave.worker = async request => request.step === 'synthesis' ? { status: 'failed', reason: 'no text' } : { status: 'succeeded', text: `Text of ${request.step}` }
    })
    assert.equal(view.reason, 'step synthesis failed: no text')
    assert.deepEqual(view.steps.filter(step => step.state === 'failed').map(step => step.id.replace(/\d/, 'n')), ['reports-n.report', 'synthesis'])
    assert.deepEqual((await work.report({ since: view.admittedAt })).schedules[0]!.otherSteps, { synthesis: 1 })
  })
  await t.test('a stand-by takes a lane only when no regular Account is left', async () => {
    const standby = { ref: 'z/1', capabilities: ['other'], standby: ['research.investigate'] }
    succeeded(await research([standby, 'a/1', 'b/1', 'b/2'], 3), ['a/1', 'b/1', 'b/2'])
    succeeded(await research([standby, 'a/1', 'b/1'], 3), ['a/1', 'b/1', 'z/1'])
    succeeded(await research([standby, 'a/1', 'a/2', 'a/3'], 3), ['a/1', 'a/2', 'a/3'], /^all reports are by one provider: a$/)
  })
  await t.test('with one provider writing, a lane waits for the busy regular Account of a second provider', async () => {
    let release = () => {}
    const gate = new Promise<void>(open => { release = open })
    const holder = work.registerWorker({ ref: 'b/holder', login: 'b', runtime: 'fake', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: async () => { await gate; return { status: 'succeeded', text: 'An idea.' } } })
    t.after(() => { release(); holder() })
    let held = ''
    const run = research(['a/1', 'a/2', { ref: 'b/1', login: 'b' }], undefined, async () => {
      held = (await work.submit({ workflow: 'brainstorm', task: { title: 'Hold b', goal: 'Hold it.' } })).work
      await until(() => work.show(held)!.steps[0]!.state === 'running')
      void until(async () => (await every()).some(one => one.status === 'running' && one.id !== held && /b runs 1 of 1/.test(work.show(one.id)!.waiting ?? ''))).finally(release)
    })
    succeeded(await run, ['a/1', 'b/1'])
    await finished(held)
  })
  await t.test('with two providers writing, a lane uses an idle Account of a used provider without waiting for a busy third provider', async t => {
    let release = () => {}
    const reports = new Promise<void>(open => { release = open })
    t.after(async () => { release(); await ctx.fiber.dispose(); await start(6) })
    t.after(work.registerWorker({
      ref: 'c/1', runtime: 'fake', capabilities: ['brainstorm.idea', 'brainstorm.synthesis', 'research.investigate'],
      run: request => new Promise(resolve => request.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true })),
    }))
    const held = (await work.submit({ workflow: 'brainstorm', task: { title: 'Hold c', goal: 'Never finish.' } })).work
    await until(() => work.show(held)!.steps[0]!.state === 'running')
    for (const ref of ['a/1', 'b/1', 'a/2']) t.after(registerWorker(ref, ['research.investigate']))
    behave.worker = async (request, ref) => {
      if (request.step.endsWith('.report') && ref !== 'a/2') await reports
      return { status: 'succeeded', text: `Text of ${request.step}` }
    }
    const receipt = await work.submit({ workflow: 'research', task: task('Do not wait for c'), reports: 3 })
    const lanes = () => work.show(receipt.work)!.steps.filter(step => step.id.endsWith('.report'))
    await until(() => lanes().slice(0, 2).every(step => step.state === 'running') && (lanes()[2]!.attempts.length > 0 || /c\/1 runs 1 of 1/.test(work.show(receipt.work)!.waiting ?? '')))
    assert.deepEqual(lanes().slice(0, 2).map(step => [step.state, step.attempts[0]?.worker]), [['running', 'a/1'], ['running', 'b/1']])
    assert.equal(lanes()[2]!.attempts[0]?.worker, 'a/2', 'the idle Account takes the lane while c/1 stays busy')
    release()
    assert.equal((await finished(receipt.work)).status, 'succeeded')
    assert.equal(work.show(held)!.steps[0]!.state, 'running', 'the third provider never became free')
  })
  await t.test('after a restart a lane goes to a second provider that registers last', async () => {
    const investigates = ['research.investigate']
    const steps = () => registerWorker('steps/1', ['research.synthesis', 'citations.note', 'citations.quote', 'citations.gate'])
    await ctx.fiber.dispose()
    await start(6, [], false, undefined, 'a/1', investigates)
    behave.worker = async request => ({ status: 'succeeded', text: `Text of ${request.step}` })
    work.registerWorker({ ref: 'b/holder', login: 'b', runtime: 'fake', capabilities: ['develop.implement'], run: request => new Promise(resolve => request.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true })) })
    const held = (await submit()).work
    await until(() => work.show(held)!.steps[0]!.state === 'running')
    registerWorker('a/2', investigates)
    const second = () => work.registerWorker({ ref: 'b/1', login: 'b', runtime: 'fake', capabilities: investigates, run: request => behave.worker(request, 'b/1') })
    second()
    steps()
    const { work: id } = await work.submit({ workflow: 'research', task: task('Restarted'), reports: 2 })
    const wrote = () => work.show(id)!.steps.filter(step => step.id.endsWith('.report')).flatMap(step => step.attempts.map(one => one.worker!.split('/')[0]))
    await until(() => work.show(id)!.steps.some(step => step.id.endsWith('.report') && step.state === 'succeeded'))
    assert.deepEqual(wrote(), ['a'], 'the other lane waits for the busy Account of b')
    await ctx.fiber.dispose()
    await start(6, [], false, undefined, 'a/1', investigates, false)
    registerWorker('a/2', investigates)
    await new Promise(done => setTimeout(done, 100))
    second()
    steps()
    work.rowsMounted()
    assert.equal((await finished(id)).status, 'succeeded')
    assert.deepEqual(wrote(), ['a', 'b'])
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!) })
    registerWorker('b/holder')
    await finished(held)
  })
})

test('the number of reports is refused below the pool\'s minimum, when it is not a whole number, and for a Workflow without a pool', async t => {
  for (const ref of ['a/1', 'b/1']) t.after(registerWorker(ref, ['research.investigate', 'research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']))
  const count = work.counts().total
  const task = { title: 'Question', goal: 'Sources', decides: 'A course', evidence: 'Pages' }
  for (const reports of [1, 0, -2, 2.5, '3', 101] as number[]) await assert.rejects(work.submit({ workflow: 'research', task, reports }), refused(/^reports: expected a whole number from 2 to 100/))
  await assert.rejects(work.submit({ workflow: 'brainstorm', task: { title: 'Idea', goal: 'One' }, reports: 3 }), refused(/^reports: the Workflow brainstorm has no pool/))
  assert.equal(work.counts().total, count)
  const [three, two] = [await work.submit({ workflow: 'research', task, reports: 3 }), await work.submit({ workflow: 'research', task, reports: 2 })]
  assert.notEqual(three.work, two.work, 'another number is another request')
  await Promise.all([finished(three.work), finished(two.work)])
})

test('a stored research version 7 is read, and one stopped halfway is resumed by the providers in its step names', { timeout: 300_000 }, async t => {
  const workflow = JSON.parse(readFileSync(new URL('./fixtures/research-v7.json', import.meta.url), 'utf8'))
  const artifacts = ctx.get('artifacts')!
  const put = async (kind: string, text: string) => (await artifacts.putText({ kind, text, work: 'w-v7' })).id
  const task = await put('task', JSON.stringify({ title: 'Question', goal: 'Sources', decides: 'A course', evidence: 'Pages' }))
  const at = '2026-01-01T00:00:00.000Z'
  const done = async (step: string, worker: string) => [
    { type: 'dispatched', at, step, attempt: `w-v7.${step}.1`, worker },
    { type: 'observed', at, step, attempt: `w-v7.${step}.1`, status: 'succeeded', output: await put('worker-output', `Text of ${step}`) },
  ]
  const half = [{ type: 'admitted', at, key: 'v7', request: 'v7', task, workflow }, ...await done('pages-a.report', 'pages-a/1'), ...await done('pages-a.citations', 'steps/1')]
  const whole = [...half]
  for (const [step, worker] of [['pages-b.report', 'pages-b/1'], ['pages-b.citations', 'steps/1'], ['pages-c.report', 'pages-c/1'], ['pages-c.citations', 'steps/1'], ['synthesis', 'steps/1'], ['quotations', 'steps/1'], ['citations', 'steps/1']] as const) whole.push(...await done(step, worker))
  const table = ctx.storageDomain.get('system_work')!.table('work')
  await table.put('w-v7-whole', { id: 'w-v7-whole', events: [...whole, { type: 'terminal', at, status: 'succeeded' }] } as never)
  await table.put('w-v7', { id: 'w-v7', events: half } as never)
  await ctx.fiber.dispose()
  await start(3)
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  behave.worker = async (request, ref) => ref === 'pages-c/1' ? { status: 'failed', reason: 'out of quota', unavailable: 'quota' } : { status: 'succeeded', text: `Text of ${request.step}` }
  for (const ref of ['pages-d/1', 'pages-a/2', 'pages-b/1', 'pages-c/1']) registerWorker(ref, ['research.investigate'])
  registerWorker('steps/1', ['research.synthesis', 'citations.note', 'citations.quote'])
  registerWorker('gate/1', ['citations.gate'])
  const read = work.show('w-v7-whole')!
  assert.deepEqual([read.status, read.workflow.version, (await ctx.get('artifacts')!.readText(read.result!))?.text], ['succeeded', 7, 'Text of citations'])
  const resumed = await finished('w-v7')
  assert.equal(resumed.status, 'succeeded', resumed.reason)
  assert.match(resumed.reason!, /the pool reports went on without pages-c/)
  assert.deepEqual(resumed.steps.filter(step => step.id.endsWith('.report')).map(step => step.attempts.map(one => one.worker)), [['pages-a/1'], ['pages-b/1'], ['pages-c/1']])
  assert.deepEqual(seen.worker.find(request => request.step === 'synthesis')!.inputs?.map(one => one.step), ['pages-a.citations', 'pages-b.citations'])
  assert.deepEqual(resumed.steps.at(-1)!.attempts.map(one => one.worker), ['gate/1'], 'its last step is the gate it pinned')
})

test('research asks by default one report for each provider at once, each from another provider, before synthesizing checked texts', async t => {
  await ctx.fiber.dispose()
  await start(3)
  const capabilities = ['research.investigate', 'research.synthesis', 'citations.note', 'citations.quote', 'citations.gate']
  const dispatched: [string, string[]][] = []
  const removers = capabilities.flatMap(capability => (capability === 'research.investigate' ? ['pages-c/1', 'pages-a/1', 'pages-a/2', 'pages-b/1'] : [`${capability}/1`]).map(ref => work.registerWorker({
    ref, runtime: 'fake', capabilities: [capability], run: request => {
      dispatched.push([request.step, [capability]])
      seen.worker.push(request)
      return behave.worker(request, ref)
    },
  })))
  t.after(() => removers.forEach(remove => remove()))
  let running = 0
  let most = 0
  const { promise: together, resolve: allRun } = Promise.withResolvers<void>()
  behave.worker = async request => {
    if (!request.step.endsWith('.report')) return { status: 'succeeded', text: `Text of ${request.step}` }
    most = Math.max(most, ++running)
    // No report ends before the third runs, so reports that do not run at once leave the Work unfinished.
    if (running === 3) allRun()
    await together
    running--
    return { status: 'succeeded', text: `Text of ${request.step}` }
  }
  const question = { title: 'Question', goal: 'Outside sources', decides: 'Choose a course', evidence: 'Opened pages' }
  const receipt = await work.submit({ workflow: 'research', task: question })
  const done = await finished(receipt.work)
  assert.equal(done.status, 'succeeded', done.reason)
  assert.equal(done.workflow.version, 10)
  assert.equal(most, 3, 'the three reports run at once')
  const lanes = ['reports-1', 'reports-2', 'reports-3']
  assert.deepEqual(new Set(dispatched.slice(0, 3).map(([step]) => step)), new Set(lanes.map(lane => `${lane}.report`)))
  assert.deepEqual(dispatched.slice(-3), [['synthesis', ['research.synthesis']], ['quotations', ['citations.quote']], ['citations', ['citations.note']]])
  const writers = lanes.map(lane => done.steps.find(step => step.id === `${lane}.report`)!.attempts[0]!.worker!)
  assert.deepEqual(writers.map(ref => ref.split('/')[0]).sort(), ['pages-a', 'pages-b', 'pages-c'])
  assert.deepEqual(seen.worker.find(request => request.step === 'synthesis')!.inputs?.map(({ step, text }) => ({ step, text })), lanes.map((lane, index) => ({ step: `${writers[index]}.citations`, text: `Text of ${lane}.citations` })))
  assert.deepEqual(seen.worker.find(request => request.step === 'quotations')!.inputs?.map(({ step }) => step), ['synthesis', ...writers.map(ref => `${ref}.citations`)])
  assert.deepEqual(seen.worker.find(request => request.step === 'citations')!.inputs?.map(({ step, text }) => ({ step, text })), [{ step: 'quotations', text: 'Text of quotations' }, ...lanes.map((lane, index) => ({ step: `${writers[index]}.citations`, text: `Text of ${lane}.citations` }))])

  // A lane that fails, or has no Worker left, drops out of the pool: the pool goes on while two reports can still come.
  behave.worker = async (request, ref) => {
    if (ref === 'pages-b/1') return { status: 'failed', reason: 'no page opened' }
    if (ref === 'pages-c/1' || ref === 'pages-a/2') return { status: 'failed', reason: 'out of quota', unavailable: 'quota' }
    await new Promise(resolve => setTimeout(resolve, request.step.endsWith('.report') ? 200 : 0))
    return { status: 'succeeded', text: `Text of ${request.step}` }
  }
  seen.worker.length = 0
  const failed = await finished((await work.submit({ workflow: 'research', task: { ...question, title: 'Another question' } })).work)
  assert.equal(failed.status, 'failed', 'one report is fewer than the pool needs')
  // Which lane has no Worker left decides whether the citations step of the one that wrote its report still ran.
  const whole = lanes.filter(lane => failed.steps.filter(step => step.id.startsWith(`${lane}.`)).every(step => step.state === 'succeeded')).length
  assert.match(failed.reason!, new RegExp(`^step reports-\\d\\.report failed: .+; the pool reports needs 2 reports and has ${whole}$`))
  assert.deepEqual(failed.steps.filter(step => step.id.endsWith('.report')).map(step => step.state).sort(), ['failed', 'failed', 'succeeded'], 'the Work ends once the reports still running have ended')
  const left = failed.steps.find(step => step.id.endsWith('.report') && step.reason)!
  assert.match(left.reason!, /no Worker is left for research\.investigate: pages-c\/1 \((?:out of quota|over the 80% ceiling(?: until [^)]+)?)\), pages-a\/1 \(asked by reports-\d\.report\), pages-a\/2 \([^)]+\), pages-b\/1 \(asked by reports-\d\.report\)/)
  assert.equal(seen.worker.filter(request => request.step === 'synthesis').length, 0)

  // attest checks a report written elsewhere: one Worker that opens pages ties its claims to passages, and the gate checks them.
  await assert.rejects(work.submit({ workflow: 'attest', task: { title: 'No report' } }), refused(/report: missing/))
  dispatched.length = 0
  seen.worker.length = 0
  behave.worker = async request => ({ status: 'succeeded', text: `Text of ${request.step}` })
  const given = 'A report from elsewhere.\n\nIts claim rests on https://example.org/page.'
  const attested = await finished((await work.submit({ workflow: 'attest', task: { title: 'Check a given report', report: given } })).work)
  assert.equal(attested.status, 'succeeded', attested.reason)
  assert.deepEqual(dispatched, [['attest', ['research.investigate']], ['citations', ['citations.gate']]])
  assert.ok(seen.worker[0]!.instructions.includes(`report:\n${given}\n`), 'the Worker reads the given report')
  assert.deepEqual(seen.worker[1]!.inputs?.map(({ step, text }) => ({ step, text })), [{ step: 'attest', text: 'Text of attest' }])
})

test('a research keeps its report when a page no longer holds a passage at the last look, where an attest fails', async t => {
  await ctx.fiber.dispose()
  await start(3)
  let page = 'Prices fell in May. Sales rose in June.'
  const server = createServer((_request, response) => { response.setHeader('content-type', 'text/plain'); response.end(page) })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = `http://page.test:${(server.address() as AddressInfo).port}/`
  const quote = (words: string) => `> ${words}\n\nSource: ${address}`
  const removers = citationWorkers(async () => '127.0.0.1').map(worker => work.registerWorker(worker))
  for (const ref of ['a/1', 'b/1']) removers.push(registerWorker(ref, ['research.investigate', 'research.synthesis']))
  t.after(() => removers.forEach(remove => remove()))
  behave.worker = async request => {
    if (request.step !== 'synthesis') return { status: 'succeeded', text: `${quote('Prices fell in May.')}\n\n${quote('Sales rose in June.')}` }
    page = 'Prices fell in May. Another offer.'
    const lane = request.inputs![0]!.step.replace('citations', 'report')
    return { status: 'succeeded', text: `Prices fell.\n> [${lane}:1]\n\nSales rose.\n> [${lane}:2]\n\nCosts doubled.\n${quote('Costs doubled in July.')}\n\nThe end.` }
  }
  const done = await finished((await work.submit({ workflow: 'research', task: { title: 'Prices', goal: 'Prices', decides: 'A course', evidence: 'Pages' } })).work)
  assert.equal(done.status, 'succeeded', done.reason)
  const text = (await ctx.get('artifacts')!.readText(done.result!))!.text
  const report = `Prices fell.\n\n${quote('Prices fell in May.')}\n\nSales rose.\n\n${quote('Sales rose in June.')}\n\nLeft out: a statement, as it rests on a quotation no citation check found.\n\nThe end.`
  assert.equal(text.slice(0, text.indexOf('\n\n---\n')), report)
  assert.ok(text.includes(`- not found: [quotations:2] "Sales rose in June." at ${address}\nThe passages not found or not opened here were found by an earlier citation check of this Work.\n`), text)

  const attested = await finished((await work.submit({ workflow: 'attest', task: { title: 'Prices', report: 'Sales rose.' } })).work)
  assert.equal(attested.status, 'failed')
  assert.match(attested.reason!, /First not found: \[attest:2\] "Sales rose in June\."/)
})

test('investigate requires an approved repository and decision evidence, while other text Workflows refuse repository inputs', async t => {
  const remove = registerWorker('checkout/1', ['investigate.report'])
  t.after(remove)
  const task = { title: 'Question', goal: 'Read files', decides: 'Choose a course', evidence: 'A passage' }
  const ask = (extra: Record<string, unknown> = {}, fields: Record<string, unknown> = {}) => work.submit({ workflow: 'investigate', task: Object.fromEntries(Object.entries({ ...task, ...fields }).filter(([, value]) => value !== undefined)), ...extra } as any)
  await t.test('a repository is required', () => assert.rejects(ask(), refused(/reads a repository.*repository.*required/)))
  await t.test('a ref must name a commit', () => assert.rejects(ask({ repository: repo, ref: 'no-such-ref' }), refused(/ref no-such-ref names no commit/)))
  await t.test('the repository must be approved', () => assert.rejects(ask({ repository: unapproved }), refused(/is not a workspace of this Host/)))
  for (const field of ['decides', 'evidence']) await t.test(`${field} is required`, () => assert.rejects(ask({ repository: repo }, { [field]: undefined }), refused(new RegExp(`${field}: missing`))))
  for (const workflow of ['research', 'brainstorm', 'review', 'sort'] as const) for (const extra of [{ repository: repo }, { ref: 'HEAD' }]) {
    await t.test(`${workflow} refuses ${Object.keys(extra)[0]}`, () => assert.rejects(work.submit({ workflow, task: workflow === 'review' ? { title: 'Review', reviews: 'w-none' } : workflow === 'research' ? task : workflow === 'sort' ? { title: task.title, goal: task.goal, known: 'None.', results: 'Export CSV.' } : { title: task.title, goal: task.goal }, ...extra }), refused(workflow === 'review' ? /reviews: .*repository and ref cannot be given/ : /changes no repository/)))
  }
  await t.test('a repository already identifies the Project', () => assert.rejects(ask({ repository: repo, project: 'named' }), refused(/project cannot be given together with repository/)))
  await t.test('the default ref and a replay pin HEAD without publication', async () => {
    behave.worker = async () => ({ status: 'succeeded', text: 'Repository findings' })
    const receipt = await ask({ repository: repo, replay: 'repository-question' })
    const done = await finished(receipt.work)
    assert.equal(done.status, 'succeeded', done.reason)
    assert.equal(done.source!.commit, await head())
    assert.equal(done.replay, 'repository-question')
    assert.equal(done.publication, undefined)
    assert.equal(done.base, undefined)
    assert.equal(seen.worker.at(-1)!.base!.commit, await head())
  })
})

test('work.list gives the newest 50 Works and what to pass for the next ones, and following it gives each Work once though one is admitted in between', async () => {
  await ctx.fiber.dispose()
  await start()
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  const task = await ctx.artifacts.putText({ kind: 'task', text: canonicalJson({ title: 'Listed', goal: 'List it.' }) })
  const workflow = { id: 'brainstorm', version: 1, task: { title: { kind: 'line', required: true }, goal: { kind: 'text', required: true } }, steps: [{ id: 'idea', kind: 'worker', capability: 'brainstorm.idea', produces: 'text' }] }
  const long = await ctx.artifacts.putText({ kind: 'task', text: canonicalJson({ title: 't'.repeat(100_000), goal: 'List it.' }) })
  const damaged = await ctx.artifacts.putText({ kind: 'task', text: '{' })
  // Sixty Works, many admitted at one time; the Task of the first is not in the store, and that of another cannot be parsed.
  const tasks: Record<number, string> = { 0: `sha256:${'0'.repeat(64)}`, 2: long.id, 3: damaged.id }
  for (let n = 0; n < 60; n++) {
    const at = `2001-01-01T00:00:0${n % 3}.000Z`
    const id = `listed-${n}`
    await ledger.put(id, { id, events: [{ type: 'admitted', at, key: id, request: id, task: tasks[n] ?? task.id, workflow }, { type: 'terminal', at, status: 'failed', reason: 'Stopped.' }] })
  }
  const held = work.counts().total
  const first = await listPage()
  assert.equal(first.works.length, 50)
  const between = (await submit()).work
  const rows = [...first.works]
  for (let after = first.next; after !== undefined;) {
    const page = await listPage({ after, limit: 7 })
    assert.ok(page.works.length <= 7)
    rows.push(...page.works)
    after = page.next
  }
  const ids = rows.map(row => row.id)
  assert.deepEqual([ids.length, new Set(ids).size, ids.includes(between)], [held, held, false])
  assert.deepEqual(rows.map(row => row.admittedAt), rows.map(row => row.admittedAt).toSorted().reverse(), 'newest first')
  assert.equal(rows.find(row => row.id === 'listed-1')?.title, 'Listed')
  assert.equal(rows.find(row => row.id === 'listed-0')?.title, undefined, 'a Task that cannot be read leaves its row without a title')
  assert.equal(rows.find(row => row.id === 'listed-3')?.title, undefined, 'a Task that cannot be parsed leaves its row without a title')
  assert.equal(rows.find(row => row.id === 'listed-2')?.title, 't'.repeat(200), 'a long title is cut')
  // The two edges of the last page: one Work is left after a page, and a page ends on the last Work.
  assert.equal((await listPage({ after: ids.at(-3)!, limit: 1 })).next, ids.at(-2))
  assert.deepEqual(await listPage({ after: ids.at(-2)!, limit: 1 }), { works: rows.slice(-1) })
  await assert.rejects(listPage({ after: 'w-none' }), (error: unknown) => error instanceof ApiError && error.code === 'not_found')
  await finished(between)
})
