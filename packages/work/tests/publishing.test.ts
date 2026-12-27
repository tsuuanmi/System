/** Publishing a Work to the git host, on the Host of [work-host.ts](support/work-host.ts). */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { test } from 'node:test'
import { git, resolve, snapshot } from '@system/git'
import { destinationRepository, findingsOf, ghRun, postRound, postSummary, REMOTE_LIMIT, rendersMention, SUMMARY, summaryBody } from '../src/publish.ts'
import { scratch, home, repo, stranger, work, seen, behave, change, passing, taskObject, report, registerWorker, submit, finished, refused, github, setGithub, publication, crafted, gitHost, until, outline, folded } from './support/work-host.ts'

test('a remote names its GitHub repository by an HTTPS or an SSH address, and no other address does', async () => {
  const at = join(scratch, 'addresses')
  await git(scratch, ['init', '--quiet', at])
  const named = async (url: string) => {
    await git(at, ['config', 'remote.origin.url', url])
    return destinationRepository(at, { remote: 'origin' })
  }
  for (const url of ['https://github.com/test/project.git', 'git@github.com:test/project.git', 'ssh://git@github.com/test/project']) assert.equal(await named(url), 'test/project', url)
  await assert.rejects(named('git@example.com:test/project.git'), /remote origin has no supported GitHub repository URL/)
})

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
  await t.test('does not read a commit again that the destination holds behind a tip whose fetch by another Work is halfway', async t => {
    const dev = await snapshot(repo, (await resolve(remote, 'refs/heads/dev'))!)
    const held = await change(dev, 'halfway.txt', credential)
    await git(repo, ['push', 'origin', `${held.commit}:refs/heads/halfway`])
    const between = (await git(remote, ['commit-tree', held.tree, '-p', held.commit, '-m', 'between'])).trim()
    const tip = (await git(remote, ['commit-tree', held.tree, '-p', between, '-m', 'tip'])).trim()
    await git(remote, ['update-ref', 'refs/heads/halfway', tip])
    // Its object and the commit it names are two lines of what the destination lists, and only the first can be fetched. The held commit is not behind it.
    await git(remote, ['tag', '-a', '-m', 'note', 'halfway-note', dev.commit])
    // The tip is in place, and the commit behind it is not yet.
    await git(repo, ['hash-object', '-w', '-t', 'commit', '--stdin'], {}, { input: await git(remote, ['cat-file', 'commit', tip]) })
    assert.deepEqual([await resolve(repo, tip), await resolve(repo, between)], [tip, undefined])
    const before = github().prs
    t.after(async () => {
      // The tests after this one count the pull requests.
      setGithub(s => { s.prs = before })
      await git(remote, ['update-ref', '-d', 'refs/heads/halfway'])
      await git(remote, ['update-ref', '-d', 'refs/tags/halfway-note'])
    })
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const published = await publication((await work.submit({ workflow: 'development', repository: repo, ref: held.commit, task: taskObject('Start behind a tip that is halfway.') })).work)
    assert.equal(published.publication!.attempts[0]!.outcome, 'opened', published.publication!.attempts[0]!.reason)
    await git(remote, ['update-ref', '-d', `refs/heads/system/${published.id}`])
  })
  await t.test('publishes from a repository with a local ref to an object that is missing', async t => {
    const broken = join(repo, '.git', 'refs', 'heads', 'broken')
    const before = github().prs
    const checks = behave.check
    t.after(() => {
      rmSync(broken, { force: true })
      behave.check = checks
      // The tests after this one count the pull requests.
      setGithub(s => { s.prs = before })
    })
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    behave.check = async request => { writeFileSync(broken, `${'1'.repeat(40)}\n`); return passing(request) }
    const published = await publication((await submit({ ref: (await resolve(remote, 'refs/heads/dev'))! })).work)
    assert.equal(published.publication!.attempts[0]!.outcome, 'opened', published.publication!.attempts[0]!.reason)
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
    ['a tip of the destination that is lacking', 'fetch', /destination holds could not be read/, false],
    ['a candidate diff over the bound', '-p', /larger than the 32 MiB.*publication refused/, 'large'],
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
    if (argument === 'fetch') await git(remote, ['update-ref', 'refs/heads/lacking', (await git(remote, ['commit-tree', 'refs/heads/dev^{tree}', '-m', 'lacking'])).trim()])
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    behave.check = async request => {
      writeFileSync(answer, `import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (${partial === 'large'}) { process.stdout.write(Buffer.alloc(33 * 1024 * 1024)); await new Promise(done => setTimeout(done, 60_000)) }
if (!${Boolean(partial)}) { process.stderr.write(${JSON.stringify(credential)}); process.exit(1) }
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
    } finally {
      rmSync(executable, { force: true })
      behave.check = checks
      if (argument === 'fetch') await git(remote, ['update-ref', '-d', 'refs/heads/lacking'])
    }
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
  const noMention = (text: string) => assert.ok(!/(user|team)-mention/.test(spawnSync(process.execPath, [resolvePath(import.meta.dirname, 'fixtures/gh.mjs'), 'api', 'markdown', '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ text }), env: process.env }).stdout), text)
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
  setGithub(s => { delete s.users; s.teams = ['test/reviewers'] })
  await publication((await submit({ task: { ...taskObject('Name a team.'), goal: 'Ask @test/reviewers to look.' } })).work)
  const teamBody: string = github().prs.at(-1).body
  assert.ok(teamBody.includes(sentence), teamBody)
  noMention(teamBody)
  // The steps below count the pull requests the stand-in holds.
  setGithub(s => { s.prs.pop(); delete s.teams })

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
      const { outcome, reason } = (await work.publish(view.id)).publication!.attempts.at(-1)!
      if (state === 'MERGED') assert.equal(outcome, 'found', reason)
      else assert.match(reason!, /is closed; it will not be replaced/)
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
  assert.ok(pr.comments[0].body.startsWith(`${SUMMARY}\n\n**Not reviewed:** no review has read the newest head \`${repaired.candidate!.commit}\`.\n\n- Repair \`${repaired.id}\`, head \`${repaired.candidate!.commit.slice(0, 12)}\`\n\n`), pr.comments[0].body)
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
  // The comment names a repair, and holds nothing of its Task. A failed rendering leaves it as it was.
  setGithub(s => { s.users = ['alice']; s.mode = 'fail-render' })
  const naming2 = await publication((await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal: 'Ask @alice to look.' } })).work)
  assert.match(naming2.publication!.attempts[0]!.reason!, /rendering failed/)
  const comments = () => github().prs.find((p: any) => p.number === pr.number).comments
  assert.deepEqual(comments(), pr.comments, 'the comment is not changed when the rendering fails')
  setGithub(s => { delete s.mode })
  await work.publish(naming2.id)
  assert.equal(comments().length, 1)
  assert.ok(comments()[0].body.includes(`- Repair \`${naming2.id}\``) && !comments()[0].body.includes('to look'), comments()[0].body)
  const askedRepair = rendered()
  await work.publish(naming2.id)
  assert.equal(rendered(), askedRepair, 'a comment that says all already is not rendered again')
  setGithub(s => { delete s.users })
  const normalWorker = behave.worker
  let release = () => {}
  t.after(() => release())
  // Somebody adds a commit, or takes the last one off.
  for (const [goal, to] of [
    ['Repair while branch moves.', (await change(naming2.candidate!, 'moved.txt', 'remote moved')).commit],
    ['Repair while branch moves back.', naming2.candidate!.commit],
  ] as const) {
    const gate = new Promise<void>(done => { release = done })
    behave.worker = async (request, ref) => { await gate; return normalWorker(request, ref) }
    const moving = await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, goal } })
    await until(() => seen.worker.some(request => request.work === moving.work))
    assert.notEqual(moving.base!.commit, to)
    await git(repo, ['push', '--force', 'origin', `${to}:system/${original.id}`])
    release()
    const refusedPush = await publication(moving.work)
    assert.equal(refusedPush.status, 'succeeded')
    assert.equal(refusedPush.check?.verdict, 'pass')
    const { outcome, reason } = refusedPush.publication!.attempts[0]!
    assert.equal(outcome, 'failed', goal)
    assert.match(reason!, /branch moved.*new repair is needed/)
    assert.equal(await git(repo, ['ls-remote', 'origin', `refs/heads/system/${original.id}`]).then(s => s.split(/\s/)[0]), to)
    assert.ok(comments().length === 1 && !comments()[0].body.includes(refusedPush.id), 'a repair that was not pushed is not named')
  }
  // A line of the Memory in a Worker's report is not posted in a body; a Task field is posted as written. A title is mapped like the body.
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

test('a publication records what became of its push and its pull request', { timeout: 300_000 }, async t => {
  const remote = await gitHost(t)
  t.after(() => setGithub(s => { delete s.mode; delete s.staleHead }))
  // Each subtest begins with the stand-ins as they were.
  const published = async (task: object) => {
    behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report })
    return publication((await work.submit({ workflow: 'development', repository: repo, task } as any)).work)
  }
  const repairOf = (id: string) => published({ ...taskObject(`Repair ${id}.`), repairs: id })
  const hook = (name: string, text: string) => {
    const file = join(remote, 'hooks', name)
    writeFileSync(file, text, { mode: 0o755 })
    return () => rmSync(file)
  }

  for (const [state, held, said] of [
    ['MERGED', false, /is merged, and the pushed commit [0-9a-f]{40} is not in it/], ['MERGED', true, undefined],
    ['CLOSED', true, /is closed, not merged; the commit [0-9a-f]{40} was pushed to its branch/],
  ] as const) await t.test(`a pull request ${state.toLowerCase()} during the push ${held ? 'with' : 'without'} the repair`, async () => {
    const original = await published(taskObject(`${state} ${held}.`))
    const script = join(scratch, 'merge.mjs')
    writeFileSync(script, `import { updateState } from ${JSON.stringify(resolvePath(import.meta.dirname, 'fixtures/ghstate.ts'))}
updateState(${JSON.stringify(join(home, 'github.json'))}, s => { s.prs.find(p => p.number === ${original.publication!.number}).state = '${state}'; ${held ? '' : `s.staleHead = '${original.candidate!.commit}'`} })
`)
    const unhook = hook('post-receive', `#!/bin/sh\nexec '${process.execPath}' '${script}'\n`)
    const repaired = await repairOf(original.id).finally(unhook)
    setGithub(s => { delete s.staleHead })
    const [first] = repaired.publication!.attempts
    assert.deepEqual([first!.outcome, first!.commit], [said ? 'failed' : 'found', repaired.candidate!.commit], first!.reason)
    if (said) assert.match(first!.reason!, said)
  })

  await t.test('a push of a repair that a rule of the remote refuses', async () => {
    const original = await published(taskObject('Ruled.'))
    const unhook = hook('pre-receive', '#!/bin/sh\necho a rule refuses this >&2\nexit 1\n')
    const [first] = (await repairOf(original.id).finally(unhook)).publication!.attempts
    assert.equal(first!.outcome, 'failed')
    assert.match(first!.reason!, /a rule refuses this[^]*pre-receive hook declined/)
  })

  // A push whose answer is lost leaves no commit in the record, so the next try pushes again.
  await t.test('a push of a repair that arrived and never answers ends at the time limit, and the next try finds it behind a commit added since', async t => {
    const original = await published(taskObject('Push without an answer.'))
    const executable = join(home, 'bin', 'git')
    const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    const limit = REMOTE_LIMIT.timeoutMs
    t.after(() => { rmSync(executable, { force: true }); REMOTE_LIMIT.timeoutMs = limit })
    writeFileSync(executable, `#!/bin/sh
case " $* " in *' push '*) '${realGit}' "$@" || exit; exec sleep 30;; esac
exec '${realGit}' "$@"
`, { mode: 0o755 })
    REMOTE_LIMIT.timeoutMs = 4_000
    const repaired = await repairOf(original.id)
    rmSync(executable)
    REMOTE_LIMIT.timeoutMs = limit
    const [first] = repaired.publication!.attempts
    assert.deepEqual([first!.outcome, first!.commit], ['failed', undefined])
    assert.match(first!.reason!, /git push .* took longer than 4 s/)
    const { commit } = repaired.candidate!
    assert.equal(await resolve(remote, `refs/heads/system/${original.id}`), commit, 'the push arrived')
    const tip = (await change(repaired.candidate!, 'added-since.txt')).commit
    await git(repo, ['push', 'origin', `${tip}:refs/heads/system/${original.id}`])
    const last = (await work.publish(repaired.id)).publication!.attempts.at(-1)!
    assert.deepEqual([last.outcome, last.commit], ['found', commit], last.reason)
    assert.equal(await resolve(remote, `refs/heads/system/${original.id}`), tip)
  })

  // The branch is gone, and only the git host has what others added to it.
  for (const held of [true, false]) await t.test(`a first publication asked for again after a merge ${held ? 'with' : 'without'} its commit`, async () => {
    setGithub(s => { s.mode = 'fail-create' })
    const failed = await published(taskObject(`Asked again ${held}.`))
    setGithub(s => { delete s.mode })
    assert.equal(failed.publication!.attempts[0]!.commit, failed.candidate!.commit)
    const from = held ? failed.candidate! : failed.base!
    const tip = (await git(remote, ['commit-tree', from.tree, '-p', from.commit, '-m', 'added there'])).trim()
    await git(remote, ['update-ref', '-d', `refs/heads/system/${failed.id}`])
    const number = github().prs.length + 1
    setGithub(s => { s.prs.push({ number, url: `https://github.com/test/project/pull/${number}`, title: 'T', body: '', state: 'MERGED', isDraft: false, baseRefName: 'dev', headRefName: `system/${failed.id}`, headRefOid: tip, comments: [] }) })
    const last = (await work.publish(failed.id)).publication!.attempts.at(-1)!
    assert.deepEqual([last.outcome, last.number], [held ? 'found' : 'failed', number], last.reason)
    if (!held) assert.match(last.reason!, /is merged; it will not be replaced/)
  })

  // 30 is what gh lists when it is given no limit, newest first.
  for (const state of ['OPEN', 'CLOSED']) await t.test(`pull requests of another repository with the branch of a Work, ${state.toLowerCase()}, are none of its own`, async () => {
    const others = (id: string, count: number) => setGithub(s => {
      for (let left = count; left > 0; left--) {
        const number = s.prs.length + 1
        s.prs.push({ number, url: `https://github.com/test/project/pull/${number}`, title: 'T', body: '', state, isDraft: false, isCrossRepository: true, baseRefName: 'dev', headRefName: `system/${id}`, headRefOid: 'a'.repeat(40), comments: [] })
      }
    })
    behave.worker = async request => {
      others(request.work, 1)
      return { status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report }
    }
    const original = await publication((await work.submit({ workflow: 'development', repository: repo, task: taskObject(`Beside ${state}.`) } as any)).work)
    const [first] = original.publication!.attempts
    const own = github().prs.find((pr: any) => pr.headRefName === `system/${original.id}` && !pr.isCrossRepository)
    assert.deepEqual([first!.outcome, first!.number], ['opened', own?.number], first!.reason)
    others(original.id, 30)
    const repaired = await repairOf(original.id)
    const [repair] = repaired.publication!.attempts
    assert.deepEqual([repair!.outcome, repair!.number, repair!.commit], ['found', own.number, repaired.candidate!.commit], repair!.reason)
    assert.equal(await resolve(remote, `refs/heads/system/${original.id}`), repaired.candidate!.commit)
  })

  await t.test('an answer of gh that does not say whether a pull request is from another repository is refused', async () => {
    const { id } = await published(taskObject('Not said.'))
    setGithub(s => { s.withheld = 'isCrossRepository' })
    const last = (await work.publish(id)).publication!.attempts.at(-1)!
    setGithub(s => { delete s.withheld })
    assert.equal(last.outcome, 'failed')
    assert.match(last.reason!, /isCrossRepository/)
  })

  await t.test('a body too long for the git host is cut, and is read whole for a login value', async () => {
    const goal = Array.from({ length: 7_000 }, (_, at) => `Line ${at} of the goal.`).join('\n')
    const credential = 'made-up-long-login-value-1234567890'
    const remove = work.registerWorker({ ref: 'long/login', runtime: 'fake', capabilities: ['unused'], secrets: async () => [credential], run: async () => ({ status: 'failed' }) })
    const leaking = await published({ ...taskObject(goal), title: 'Leaks.', constraints: [credential] })
    remove()
    assert.match(leaking.publication!.attempts[0]!.reason!, /the Task or Worker's statement holds a credential of Worker long\/login/)
    const long = await published({ ...taskObject(goal), title: 'Long.' })
    assert.equal(long.publication!.attempts[0]!.outcome, 'opened', long.publication!.attempts[0]!.reason)
    const { body } = github().prs.find((pr: any) => pr.headRefName === `system/${long.id}`)
    assert.ok(body.startsWith(`System Host: Work ${long.id}\n\nThis text is longer than a pull request holds: what follows is its beginning, and the whole is in the record: \`system work show --work ${long.id}\`.\n\n## What changes\n`), body.slice(0, 400))
    assert.match(body, /\nLine \d+ of the goal\.$/)
  })

  // The mentions alone make the first too long; the second only once its addresses are in code spans too.
  for (const text of ['@a\n'.repeat(19_000), '@a https://github.com/o/p/issues/1\n'.repeat(1_700)]) await t.test('a round whose code spans make it too long is shown as written', async () => {
    const { number } = github().prs.find((pr: any) => pr.state === 'OPEN')
    const line = `System Host: a long round of ${text.length}`
    // A comment of another login with that line is not the Host's.
    const other = `https://github.com/test/project/pull/${number}#issuecomment-of-another-login-${text.length}`
    setGithub(s => { s.prs.find((pr: any) => pr.number === number).comments.push({ body: `${line}\n\nnot the Host`, url: other, viewerDidAuthor: false }) })
    const posted = await postRound('test/project', number, line, text, () => {})
    assert.equal(posted.outcome, 'opened', posted.reason)
    assert.notEqual(posted.comment, other)
    assert.deepEqual(await postRound('test/project', number, line, text, () => {}), { ...posted, outcome: 'found' })
  })

  await t.test('a finding that refers to an issue is shown as written', async () => {
    const { number } = github().prs.find((pr: any) => pr.state === 'OPEN')
    const [head, finding] = ['a'.repeat(40), 'a.ts:1: as in other/project#12']
    const entry = { work: 'w-1', head, found: findingsOf(`Short findings:\n- important: ${finding}`), clean: (text: string) => text }
    await postSummary('test/project', number, async () => asWritten => summaryBody([entry], head, asWritten), () => {})
    const { body } = github().prs.find((pr: any) => pr.number === number).comments.at(-1)
    assert.ok(body.includes(`\n- \`w-1\`: \`${finding}\`\n`) && body.includes('refer to an issue'), body)
  })
})

test('a gh that ran out of time is told with the time, and that its work may have been done', async t => {
  await gitHost(t)
  t.after(() => setGithub(s => { delete s.mode }))
  setGithub(s => { s.mode = 'hang' })
  await assert.rejects(ghRun(['pr', 'comment', '1', '--repo', 'test/project']), /^Error: gh did not answer in 20 s; what it was asked to do may have been done$/)
})

test('a criterion that the Worker leaves to the Check is decided by the Check, and is shown as that and never as met', { timeout: 300_000 }, async t => {
  await gitHost(t)
  const criteria = [report.criteria[0]!, { id: 'check-passes', status: 'check' as const, evidence: 'ran added.test.ts alone: 3 pass' }]
  const task = (goal: string) => ({ ...taskObject(goal), acceptance: [...taskObject(goal).acceptance, { id: 'check-passes', requirement: 'The Check passes.' }] })
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, criteria } })
  const { work: left } = await submit({ task: task('Leave one to the Check.') })
  const ended = await finished(left)
  assert.equal(ended.status, 'succeeded', ended.reason)
  const passed = await publication(left)
  assert.equal(passed.publication!.attempts[0]!.outcome, 'opened', passed.publication!.reason)
  assert.deepEqual(passed.steps[0]!.attempts[0]!.report!.criteria, criteria, 'work show has the status and the evidence of the Worker')
  const body: string = github().prs.find((pr: any) => pr.number === passed.publication!.number).body
  const shown = 'check (answered by the Check, not by the Worker; Verdict of the Check: pass)'
  assert.ok(body.includes(`| \`add-file\` | met | Add the file. |\n| \`check-passes\` | ${shown} | The Check passes. |`), body)
  assert.ok(body.includes(`\`check-passes\` — ${shown}\n\n\`\`\`\nran added.test.ts alone: 3 pass\n`), body)

  t.after(registerWorker('reviewer/1', ['review.finding']))
  behave.worker = async () => ({ status: 'succeeded', text: 'Read.' })
  const review = await finished((await work.submit({ workflow: 'review', task: { title: 'Review it', reviews: passed.id } } as any)).work)
  const { evidence } = seen.worker.findLast(request => request.work === review.id)!
  assert.ok(evidence!.includes(`  - check-passes: ${shown}: ran added.test.ts alone: 3 pass`), evidence)

  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, criteria } })
  behave.check = async request => ({ ...passing(request), exitCode: 1 })
  const opened = github().prs.length
  const failed = await finished((await submit({ task: task('Leave one to a Check that fails.') })).work)
  assert.deepEqual([failed.status, failed.check?.verdict, failed.integration.state, failed.publication?.attempts], ['failed', 'fail', 'blocked', []])
  assert.equal(github().prs.length, opened)
})
