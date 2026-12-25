/** Publishing a Work to the git host, on the Host of [work-host.ts](support/work-host.ts). */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { test } from 'node:test'
import { git, resolve, snapshot } from '@system/git'
import { rendersMention } from '../src/publish.ts'
import { scratch, home, repo, stranger, work, seen, behave, change, passing, taskObject, report, nextSerial, submit, finished, refused, github, setGithub, publication, crafted, gitHost, until, outline, folded } from './support/work-host.ts'

// Uses the same controller, storage, Worker and Check ports as the other Work tests.
test('publishing renders the pinned Task and inert Worker statements, and records retries and git-host refusals', { timeout: 900_000 }, async t => {
  const remote = await gitHost(t)
  const credential = 'made-up-worker-login-value-1234567890'
  let loginValues = [credential, 'Task']
  const removeEmpty = work.registerWorker({ ref: 'empty/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [], run: async () => ({ status: 'failed' }) })
  const removeLogin = work.registerWorker({ ref: 'other/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => loginValues, run: async () => ({ status: 'failed' }) })
  // An encoding of the user's for a log changes nothing of what is found.
  for (const location of ['changes', 'commit message']) await t.test(`refuses a credential in candidate ${location} where a log is UTF-7`, async t => {
    await git(repo, ['config', 'i18n.logOutputEncoding', 'UTF-7'])
    t.after(() => git(repo, ['config', '--unset', 'i18n.logOutputEncoding']))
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
  for (const [from, location] of [['a commit that a later one undoes', 'changes'], ['the message of a commit', 'commit message'], ['a merge', 'changes'], ['a commit with a local replacement', 'changes'], ['a commit that a textconv shows as empty', 'changes']] as const) await t.test(`refuses a credential in ${from} before the Worker's change`, async t => {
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
    if (from === 'a commit that a textconv shows as empty') {
      const attributes = join(repo, '.git', 'info', 'attributes')
      writeFileSync(attributes, 'from.txt diff=hidden\n')
      await git(repo, ['config', 'diff.hidden.textconv', 'true'])
      t.after(async () => { rmSync(attributes); await git(repo, ['config', '--unset', 'diff.hidden.textconv']) })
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
    ['the new name of an empty file', 'name of a file', async held => crafted(await crafted(held, ['before.txt']), [credential])],
    ['the name of a submodule that a diff ignores', 'name of a file', held => crafted(held, [`${credential}/`])],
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
  await t.test('refuses a credential in a commit that one of the push addresses lacks, though the fetch address holds it', async t => {
    const lacking = join(scratch, 'lacking.git')
    await git(repo, ['init', '--bare', lacking])
    const held = await change(await snapshot(repo, (await resolve(remote, 'refs/heads/dev'))!), 'held.txt', credential)
    await git(repo, ['push', 'origin', `${held.commit}:refs/heads/held`])
    for (const url of [remote, lacking]) await git(repo, ['config', '--add', 'remote.origin.pushurl', url])
    t.after(async () => {
      await git(repo, ['config', '--unset-all', 'remote.origin.pushurl'])
      await git(remote, ['update-ref', '-d', 'refs/heads/held'])
    })
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const refused = await publication((await work.submit({ workflow: 'development', repository: repo, ref: held.commit, task: taskObject('Start from a commit held at one address.') })).work)
    assert.equal(refused.publication!.attempts[0]!.outcome, 'failed')
    assert.match(refused.publication!.attempts[0]!.reason!, /changes.*other\/login.*replace/)
    for (const address of [remote, lacking]) assert.equal(await resolve(address, `refs/heads/system/${refused.id}`), undefined)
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
    const answer = join(scratch, 'unreadable-git.mjs')
    const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    const checks = behave.check
    const calls = github().calls.length
    const ref = await crafted((await resolve(remote, 'refs/heads/dev'))!, ['first.txt'])
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    behave.check = async request => {
      writeFileSync(answer, `import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (!${partial}) { process.stderr.write(${JSON.stringify(credential)}); process.exit(1) }
const input = readFileSync(0, 'utf8')
const result = spawnSync(${JSON.stringify(realGit)}, args, { input: args.includes('--batch') ? input.replace('${ref}\\n', '') : input + '^${ref}\\n', stdio: ['pipe', 'inherit', 'inherit'] })
process.exit(result.status ?? 1)
`)
      // Only the call under test starts Node: a publication makes many others.
      writeFileSync(executable, `#!/bin/sh
for one; do case "$one" in *'${argument}') exec '${process.execPath}' '${answer}' "$@";; esac; done
exec '${realGit}' "$@"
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
  // The Host inherited a selector of another repository: the push does not follow it.
  process.env.GIT_DIR = join(stranger, '.git')
  t.after(() => { delete process.env.GIT_DIR })
  const view = await publication((await submit({ task: instructions })).work)
  delete process.env.GIT_DIR
  assert.equal(view.publication!.attempts[0]!.outcome, 'opened', view.publication!.attempts[0]!.reason)
  const body: string = github().prs[0].body
  assert.ok(body.startsWith(`System Host: Work ${view.id}\n\n## What changes\n\n### Goal\n\n${instructions.goal}\n\n`), body)
  assert.deepEqual(outline(body), ['## What changes', '### Goal', "### Worker's summary", '## Acceptance criteria', '## Check', '## Details', ...folded('The other fields of the Task: context, constraints', '### Context', '### Constraints'), ...folded("The Worker's evidence for each criterion"), ...folded('The record of the Work: Workflow, base commit, Attempts, Check')])
  const [changes, criteriaPart, checkPart, details] = body.split(/^## .*$/m).slice(1) as [string, string, string, string]
  const mapped = statement.replaceAll(`${attemptRoot}/`, '').replaceAll(`${repo}/`, '').replace('/private/elsewhere', '[path outside repository]').replace(' [link]', '\n[link]')
  const inert = `\n\n\`\`\`\`\n${mapped}\n\`\`\`\`\n`
  assert.ok(changes.endsWith(`### Worker's summary\n\nThe Worker's own statement, not a Verdict.${inert}\n`), changes)
  assert.equal(criteriaPart.trim(), '| Criterion | Status the Worker reported | Requirement |\n| --- | --- | --- |\n| `add-file` | met | Add the file. |')
  assert.equal(checkPart.trim(), `**${view.check!.name}** — ${view.check!.verdict} on commit \`${view.check!.subject}\` in 0.0 min`)
  // `<pid>` would be a tag, so this one field is fenced; the other is rendered.
  assert.ok(details.includes(`### Context\n\n\`\`\`\n${instructions.context}\n\`\`\`\n\n### Constraints\n\n- First constraint.\n- Second constraint.\n\n</details>`), details)
  assert.ok(details.includes(`The Worker's own statement, not a Verdict.\n\n\`add-file\` — met${inert}`), details)
  assert.ok(!body.includes('### Title'))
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
    await until(() => work.show(flying)?.status !== 'running')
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
  assert.ok(fencedBody.includes(`\n\n${sentence}\n\n## What changes\n\n### Goal\n\n\`\`\`\`\`\n${naming.goal}\n\`\`\`\`\`\n`), fencedBody)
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
  assert.deepEqual({ ...again.publication!.attempts.at(-1), at: '' }, { at: '', outcome: 'found', commit: view.candidate!.commit, number: 1, url: github().prs[0].url })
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
      assert.equal((await work.publish(view.id)).publication!.attempts.at(-1)!.outcome, 'found', 'it holds the commit')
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
  assert.ok(pr.comments[0].body.startsWith(`System Host: Work ${repaired.id}\n\n## What changes\n\n### Title\n\nRepair with lost comment.\n\n### Goal\n\n`))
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
  assert.ok(comments[1].body.includes(`\n\n${sentence}\n\n## What changes\n\n### Title\n\n\`\`\`\nRepair with lost comment.\n\`\`\`\n\n### Goal\n\n\`\`\`\nAsk @alice to look.\n\`\`\``), comments[1].body)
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
  await until(() => seen.worker.some(request => request.work === moving.work))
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
  assert.ok(quotedPr.body.includes('### Goal\n\nNever push to main directly.'), 'a Task field is posted as written')
  assert.equal(quotedPr.title, 'Fix [path outside repository] now')
  const quotedRepair = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: 'Never push to main directly.' } })).work)
  assert.equal(quotedRepair.publication!.attempts[0]!.outcome, 'found', quotedRepair.publication!.attempts[0]!.reason)
  const quotedComment: string = github().prs.find((p: any) => p.number === pr.number).comments.at(-1).body
  assert.ok(quotedComment.includes(`System Host: Work ${quotedRepair.id}`) && quotedComment.includes('I recall: [line of the Memory]') && quotedComment.includes('### Goal\n\nNever push to main directly.'), quotedComment)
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
  // The Check passes, and the Work's branch is taken while it runs: the integration fails.
  behave.worker = normalWorker
  behave.check = async request => {
    await git(repo, ['update-ref', `refs/heads/system/${request.work}`, 'HEAD'])
    return passing(request)
  }
  const unintegrated = await finished((await submit()).work)
  assert.deepEqual([unintegrated.status, unintegrated.check?.verdict, unintegrated.integration.state], ['failed', 'pass', 'pending'])
  assert.match(unintegrated.reason!, new RegExp(`system/${unintegrated.id}`), 'its own branch was taken')
  await assert.rejects(work.publish(unintegrated.id), /candidate.*passed/)
  assert.equal(await resolve(remote, `refs/heads/system/${unintegrated.id}`), undefined)
  behave.check = async request => passing(request)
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

test('a try made again records the commit an earlier try pushed where git finds it there, and refuses it where git does not', { timeout: 300_000 }, async t => {
  const remote = await gitHost(t)
  const ref = (id: string) => `refs/heads/system/${id}`
  const pull = (id: string) => github().prs.find((pr: any) => pr.headRefName === `system/${id}`)
  const editPull = (id: string, over: object) => setGithub(s => { Object.assign(s.prs.find((pr: any) => pr.headRefName === `system/${id}`), over) })
  /** One try made while the git host fails in this way. */
  const broken = async (mode: string, submitted: Promise<{ work: string }>) => {
    setGithub(s => { s.mode = mode })
    const { work: id } = await submitted
    assert.equal((await finished(id)).status, 'succeeded')
    await until(() => !!work.show(id)!.publication?.attempts.length && !work.facts().works.find(({ view }) => view.id === id)!.publishing)
    setGithub(s => { delete s.mode })
    const view = work.show(id)!
    assert.deepEqual([view.publication!.attempts[0]!.outcome, view.publication!.attempts[0]!.commit], ['failed', view.candidate!.commit], mode)
    return view
  }
  const repair = (of: string) => work.submit({ workflow: 'development', repository: repo, task: { ...taskObject(`Repair ${nextSerial()}.`), repairs: of } })
  const opened = async () => (await publication((await submit()).work)).id
  // Each case asks for this Worker: the hook of the Host sets the usual one again before each.
  const each = (name: string, run: () => Promise<void>) => t.test(name, () => { behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) }); return run() })
  /** A commit on top that only the remote has. */
  const onTop = async (parent: string) => (await git(remote, ['commit-tree', `${parent}^{tree}`, '-p', parent, '-m', 'by a person'])).trim()
  const again = async (id: string) => {
    const { outcome, commit, reason } = (await work.publish(id)).publication!.attempts.at(-1)!
    return { outcome, commit, reason }
  }
  const there = (id: string, outcome = 'found') => ({ outcome, commit: work.show(id)!.candidate!.commit, reason: undefined })
  const comments = (of: string, id: string) => pull(of).comments.filter((one: any) => one.body.startsWith(`System Host: Work ${id}\n`)).length
  /** The pull request ends at a head, and its branch is deleted: the remote keeps the head under the number. */
  const end = async (of: string, state: string, head: string) => {
    editPull(of, { state, headRefOid: head })
    await git(remote, ['update-ref', `refs/pull/${pull(of).number}/head`, head])
    await git(remote, ['update-ref', '-d', ref(of)])
  }

  await each('a repair, after another repair landed on it', async () => {
    const of = await opened()
    const { id } = await broken('fail-render', repair(of))
    const later = await publication((await repair(of)).work)
    assert.equal(later.publication!.attempts[0]!.outcome, 'found')
    assert.deepEqual([await again(id), comments(of, id)], [there(id), 1], 'the comment that was missing is posted')
    assert.deepEqual([await again(id), comments(of, id)], [there(id), 1], 'and once only')
    assert.equal(await resolve(remote, ref(of)), later.candidate!.commit, 'the branch stays where it is')
  })
  for (const state of ['MERGED', 'CLOSED']) await each(`a repair, after its pull request is ${state.toLowerCase()} and the branch deleted`, async () => {
    const of = await opened()
    const { id, candidate } = await broken('fail-render', repair(of))
    await end(of, state, await onTop(candidate!.commit))
    assert.deepEqual([await again(id), comments(of, id)], [there(id), 0], 'nothing is posted on it')
  })
  await each('a first publication: its pull request is merged, or was never opened and the branch went on', async () => {
    const lost = await broken('lost-create', submit())
    await git(remote, ['update-ref', ref(lost.id), await onTop(lost.candidate!.commit)])
    assert.deepEqual(await again(lost.id), there(lost.id), 'open')
    await end(lost.id, 'MERGED', (await resolve(remote, ref(lost.id)))!)
    assert.deepEqual(await again(lost.id), there(lost.id), 'merged')
    const unopened = await broken('fail-create', submit())
    const tip = await onTop(unopened.candidate!.commit)
    await git(remote, ['update-ref', ref(unopened.id), tip])
    assert.deepEqual(await again(unopened.id), there(unopened.id, 'opened'))
    assert.equal(await resolve(remote, ref(unopened.id)), tip)
  })
  await each('a commit that is not there is refused, and so is a branch that cannot be read', async () => {
    const of = await opened()
    const { id, candidate } = await broken('fail-render', repair(of))
    const { commit } = candidate!
    // Somebody took the commit out of the branch and went on from the one before it.
    const other = await onTop(work.show(of)!.candidate!.commit)
    await git(remote, ['update-ref', ref(of), other])
    const absent = { outcome: 'failed', commit: undefined }
    assert.deepEqual(await again(id), { ...absent, reason: `the pull request branch moved; a new repair is needed (it is at ${other}, which does not hold the commit ${commit} that an earlier try pushed)` })
    const executable = join(home, 'bin', 'git')
    const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    writeFileSync(executable, `#!/bin/sh\ncase " $* " in *' ls-remote '*|*' fetch '*) echo 'fatal: no route to the remote' >&2; exit 128;; esac\nexec '${realGit}' "$@"\n`, { mode: 0o755 })
    try {
      const { reason, ...seen } = await again(id)
      assert.deepEqual(seen, absent)
      assert.match(reason!, new RegExp(`^whether the branch system/${of} holds the commit ${commit} that an earlier try pushed could not be read: .*no route to the remote`))
    } finally { rmSync(executable) }
    // The commit came to the branch after the merge: the branch holds it and the pull request does not.
    await end(of, 'MERGED', other)
    await git(remote, ['update-ref', ref(of), commit])
    setGithub(s => { s.frozen = true })
    try {
      assert.deepEqual(await again(id), { ...absent, reason: `pull request ${pull(of).url} is merged; it will not be replaced (it is at ${other}, which does not hold the commit ${commit} that an earlier try pushed)` })
    } finally { setGithub(s => { delete s.frozen }) }
    assert.equal(comments(of, id), 0)
  })
})
