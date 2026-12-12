/**
 * M4 gate on the real profile: both repository Workflow files run through one
 * controller with Workers on a fake CLI and the real verifiers
 * (code.required-checks on a real git repository, research.citation-check
 * against a local HTTP server). Verdicts are Artifacts bound to exact IDs.
 */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fakeAgent, repo, systemCli } from '../support/cli.ts'
import { stringify } from 'yaml'
import { createPublishEnv } from '../support/publish.ts'
import { git, makeRepo } from '../support/repo.ts'
import { seedTask } from '../support/seed-task.ts'

const cli = systemCli('system-verify')
const home = cli.home
let server: ChildProcess
let site = ''

/** The test process blocks in spawnSync while the Host fetches, so the site runs in its own process. */
const SITE = `
const { createServer } = require('node:http')
const server = createServer((req, res) => {
  if (req.url === '/plain') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
    return res.end('if (a < b) {\\n  // System verifies citations exactly\\n  run()\\n} else if (c > d) {}\\n')
  }
  res.writeHead(req.url === '/article' || req.url === '/other' ? 200 : 404, { 'content-type': 'text/html' })
  res.end(req.url === '/article' ? '<p>System <i>verifies</i> citations exactly.</p>' : req.url === '/other' ? '<p>Nothing relevant here at all.</p>' : 'gone')
})
server.listen(0, '127.0.0.1', () => console.log(server.address().port))
`

const system = (args: string[]) => cli.runAsync(args).done

type Verified = { type: string; stepId?: string; subject?: string; criteria?: string; verdict?: string; verdictId?: string; evidence?: string[] }
const show = async (workId: string) =>
  JSON.parse((await system(['work', 'show', workId])).stdout) as {
    events: Verified[]
    state: { status: string; reason?: string; criteria: Record<string, string>; steps: Record<string, { outputs: Record<string, string> }> }
  }
const artifact = async (id: string) =>
  JSON.parse((await system(['artifact', 'show', id])).stdout) as { envelope: { kind: string; content: Record<string, unknown> } }

/**
 * `.system/items/<id>.yaml` for an Item anchored on the README `base` the repositories here start with. A file Item's Task carries its YAML as the
 * Worker's instructions, so the fake agent's `FAKE:` markers go in `goal`.
 */
const itemFile = (id: string, title: string, goal: string, more: Record<string, unknown> = {}): Record<string, string> => ({
  [`.system/items/${id}.yaml`]: stringify({
    id,
    title,
    goal,
    anchors: [{ path: 'README.md', excerpt: 'base' }],
    files: [{ path: 'README.md', why: 'already there' }],
    tests: [],
    entryNone: 'smoke fixture',
    doneWhen: [{ text: 'it runs' }],
    ...more,
  }),
})

function gitRepo(checks?: string, files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(home, 'repo-'))
  git(dir, 'init', '--quiet')
  writeFileSync(join(dir, 'README.md'), 'base\n')
  if (checks) {
    mkdirSync(join(dir, '.system'))
    writeFileSync(join(dir, '.system', 'checks.yaml'), checks)
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  git(dir, 'add', '.')
  git(dir, 'commit', '--quiet', '-m', 'base')
  return dir
}

before(async () => {
  server = spawn(process.execPath, ['-e', SITE], { stdio: ['ignore', 'pipe', 'inherit'] })
  const port = await new Promise<string>((r) => server.stdout!.once('data', (d) => r(String(d).trim())))
  site = `http://127.0.0.1:${port}`
  assert.equal((await system(['init'])).status, 0)
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: claude-code/1
        runtime: claude-code
        capabilities: [repo.write, develop.implement, tier.standard, research, web.search]
        command: ${fakeAgent}
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN
        models: { standard: sonnet }
        maxConcurrentAttempts: 6
- id: verifiers
  config:
    citationInternalHosts: [127.0.0.1]
`,
  )
  // The Host reads its credentials when it starts: store the token, then start it again.
  await cli.start()
  const set = cli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake\n', terminal: true })
  assert.equal(set.status, 0, set.stderr)
  await cli.start()
})

after(async () => {
  await cli.stop()
  server.kill()
  rmSync(home, { recursive: true, force: true })
})

const task = async (text: string, repository?: string) =>
  (await system(['task', 'new', '--text', text, ...(repository ? ['--repo', repository] : [])])).stdout.trim().split('\n').at(-1)!
/** The Software Engineering file without its publish step: these tests are about verification (packages/testing/smoke/publish.test.ts covers the whole file). */
const SE = join(home, 'software-engineering-checks.yaml')
writeFileSync(
  SE,
  readFileSync(join(repo, 'packages', 'workflows', 'develop.yaml'), 'utf8')
    .replace('uses: integrate.yaml', 'uses: checks.yaml')
    .replace('    with: { event: pull_request }\n', '')
    .replace('integrate.checks, integrate.publish', 'integrate.checks'),
)
const RESEARCH = join(repo, 'packages', 'workflows', 'research.yaml')
const CANARY = join(repo, 'packages', 'workflows', 'canary.yaml')

describe('verify', { concurrency: true }, () => {
  test("Software Engineering: the exact changed commit passes the base commit's pinned checks", async () => {
    const repository = gitRepo('checks:\n  - name: note-exists\n    run: test -f NOTE.md\n')
    const ran = await system(['work', 'submit', '--workflow', SE, '--input', await task('FAKE:edit', repository)])
    assert.equal(ran.status, 0, ran.stderr)
    const record = await show(ran.stdout.trim())
    const verified = record.events.find((e) => e.type === 'verified')!
    assert.equal(verified.subject, record.state.steps.implement!.outputs.change)
    assert.equal(verified.criteria, record.state.criteria['integrate.checks'])
    const verdict = await artifact(verified.verdictId!)
    assert.equal(verdict.envelope.kind, 'verdict')
    assert.deepEqual(
      [verdict.envelope.content.subject, verdict.envelope.content.criteria, verdict.envelope.content.verdict],
      [verified.subject, verified.criteria, 'pass'],
    )
    const run = await artifact(verified.evidence![0]!)
    assert.deepEqual([run.envelope.kind, run.envelope.content.name, run.envelope.content.exitCode], ['check-run', 'note-exists', 0])
    assert.equal((await artifact(record.state.criteria['integrate.checks']!)).envelope.kind, 'checks')
  })

  test('Software Engineering: a change failing a check fails the Work with the check named', async () => {
    const repository = gitRepo('checks:\n  - name: no-env\n    run: test ! -f ENV.json\n')
    const ran = await system(['work', 'submit', '--workflow', SE, '--input', await task('FAKE:env', repository)])
    assert.equal(ran.status, 1)
    const record = await show(ran.stdout.trim())
    assert.match(record.events.find((e) => e.type === 'verified')!.verdict!, /^fail$/)
    assert.match(record.state.reason!, /checks=fail/)
  })

  // retryprev-1: a retry of the Worker step continues from its latest change.
  test("Software Engineering: work retry of the implement step records the step's last output as previous", async () => {
    const repository = gitRepo('checks:\n  - name: no-env\n    run: test ! -f ENV.json\n')
    const ran = await system(['work', 'submit', '--workflow', SE, '--input', await task('FAKE:env', repository)])
    assert.equal(ran.status, 1)
    const workId = ran.stdout.trim()
    const before = await show(workId)
    const last = before.state.steps.implement!.outputs.change
    assert.ok(last)
    const again = await system(['work', 'retry', workId, '--step', 'implement', '--reason', 'try again'])
    assert.equal(again.status, 1, 'the retried change fails the same check again')
    const record = JSON.parse((await system(['work', 'show', workId])).stdout) as { events: { type: string; stepId?: string; previous?: string }[] }
    const reopened = record.events.filter((e) => e.type === 'reopened' && e.stepId === 'implement').at(-1)!
    assert.equal(reopened.previous, last)
  })

  // reopenbase-1: a reopened implement starts from the Task's base, so a commit of the first attempt is dropped.
  test("reopenbase-1: Software Engineering: a reopened implement after a failing check captures a change whose parent is the Task's base, so a commit of the first attempt is not in base..HEAD", async () => {
    // The first attempt's NOTE.md has one line, so it fails; the second appends a line, and its change must sit directly on the base (two commits in all).
    const repository = gitRepo(
      'checks:\n  - name: on-base\n    run: test ! -f NOTE.md || { test "$(wc -l < NOTE.md)" = 2 && test "$(git rev-list --count HEAD)" = 2; }\n',
    )
    const ran = await system(['work', 'submit', '--workflow', SE, '--input', await task('FAKE:edit FAKE:append', repository)])
    assert.equal(ran.status, 0, 'the Work reopens implement after the first change fails the check, and the second passes')
    const record = await show(ran.stdout.trim())
    assert.deepEqual(
      record.events.filter((e) => e.type === 'verified').map((e) => e.verdict),
      ['fail', 'pass'],
    )
    assert.ok(record.events.some((e) => e.type === 'reopened' && e.stepId === 'implement'))
    const change = (await artifact(record.state.steps.implement!.outputs.change!)).envelope.content as { commit: string; parent: string }
    const base = git(repository, 'rev-list', '--max-parents=0', change.commit).trim()
    assert.equal(change.parent, base, "the change sits on the Task's base, not on the first attempt's change")
  })

  // retryfail-1: a caller's retry after a failing verdict hands the Worker that verdict's failing checks.
  test('Software Engineering: work retry of the implement step after a failing check hands the Worker the verdict as input failure', async () => {
    const repository = gitRepo('checks:\n  - name: no-env\n    run: test ! -f ENV.json\n')
    const ran = await system(['work', 'submit', '--workflow', SE, '--input', await task('FAKE:env', repository)])
    assert.equal(ran.status, 1)
    const workId = ran.stdout.trim()
    const verdictId = (await show(workId)).events.findLast((e) => e.type === 'verified')!.verdictId
    assert.ok(verdictId)
    await system(['work', 'retry', workId, '--step', 'implement', '--reason', 'try again'])
    const record = JSON.parse((await system(['work', 'show', workId])).stdout) as {
      events: { type: string; stepId?: string; failure?: string; inputs?: Record<string, string> }[]
    }
    assert.equal(record.events.findLast((e) => e.type === 'reopened' && e.stepId === 'implement')!.failure, verdictId)
    const attempt = record.events.findLast((e) => e.type === 'dispatched' && e.stepId === 'implement')!
    assert.equal(attempt.inputs!.failure, verdictId, 'the attempt lists the failure input, which the Runtime writes as in/failure-1-<check>.txt')
  })

  test('Software Engineering: a change whose checks file the Host cannot read fails the Work naming the file, and no check runs', async () => {
    const repository = gitRepo('checks:\n  - name: ran\n    run: touch "$(git rev-parse --git-common-dir)/ran-marker"\n')
    const marker = join(repository, '.git', 'ran-marker')
    rmSync(marker, { force: true })
    const ran = await system(['work', 'submit', '--workflow', SE, '--input', await task('FAKE:empty-reads', repository)])
    assert.equal(ran.status, 1)
    const record = await show(ran.stdout.trim())
    const verified = record.events.find((e) => e.type === 'verified')!
    assert.equal(verified.verdict, 'fail')
    assert.match(String((await artifact(verified.verdictId!)).envelope.content.reason), /\.system\/checks\.yaml/)
    assert.equal(existsSync(marker), false, 'no check ran')
  })

  test('Software Engineering: a check failed by the environment is verified again with work retry --step integrate.checks, on the same change', async () => {
    // The checks run in the Sandbox, which shows a check no file of the test's home: the marker is in the repository's git directory, which it opens.
    const repository = gitRepo('checks:\n  - name: environment\n    run: test ! -f NOTE.md || test -f "$(git rev-parse --git-common-dir)/environment-fixed"\n')
    const marker = join(repository, '.git', 'environment-fixed')
    rmSync(marker, { force: true })
    const ran = await system(['work', 'submit', '--workflow', SE, '--input', await task('FAKE:edit FAKE:append', repository)])
    assert.equal(ran.status, 1)
    const workId = ran.stdout.trim()
    writeFileSync(marker, '')
    const again = cli.run(['work', 'retry', workId, '--step', 'integrate.checks', '--reason', 'the environment is fixed'], {
      input: `${workId.replace(/^\w+:/, '').slice(0, 8)}\n`,
      terminal: true,
    })
    assert.equal(again.status, 0, again.stderr)
    const record = await show(workId)
    const verified = record.events.filter((e) => e.type === 'verified')
    assert.deepEqual(
      verified.map((e) => e.verdict),
      ['fail', 'fail', 'pass'],
      'the failed verdicts are kept: the first change and the automatic further attempt',
    )
    assert.notEqual(verified[0]!.subject, verified[1]!.subject)
    assert.equal(verified[1]!.subject, verified[2]!.subject)
    assert.equal(
      record.events.filter((e) => e.type === 'dispatched' && e.stepId === 'implement').length,
      2,
      'the automatic further attempt only, none for work retry --step integrate.checks',
    )
    assert.equal(record.state.status, 'succeeded')
  })

  test('Software Engineering: a Worker that writes `satisfied` on a base that already holds ends the Work Satisfied; the named tests ran on the base, and `system status` counts the Item done', async () => {
    const repository = gitRepo('checks:\n  - name: install\n    run: "true"\n  - name: unit\n    run: "false"\n', {
      't/ok.test.mjs': "import { test } from 'node:test'\ntest('holds', () => {})\n",
      ...itemFile('p-1', 'Already true', 'FAKE:satisfied'),
    })
    git(repository, 'branch', '-m', 'dev')
    const made = await system(['task', 'new', '--text', 'unused: a file Item carries its YAML', '--repo', repository, '--ref', 'dev', '--item', 'p-1'])
    assert.equal(made.status, 0, made.stderr)
    const ran = await system(['work', 'submit', '--workflow', SE, '--input', made.stdout.trim()])
    assert.equal(ran.status, 0, ran.stderr)
    const record = await show(ran.stdout.trim())
    assert.equal(record.state.status, 'succeeded')
    assert.equal((record.state as { result?: string }).result, 'satisfied')
    const verified = record.events.filter((e) => e.type === 'verified')
    assert.deepEqual(
      verified.map((e) => [e.stepId, e.verdict]),
      [['satisfied-check', 'pass']],
    )
    assert.equal((await artifact(verified[0]!.evidence!.at(-1)!)).envelope.content.name, 't/ok.test.mjs "holds"')
    assert.deepEqual(
      record.events.filter((e) => e.type === 'skipped').map((e) => e.stepId),
      ['integrate.checks', 'accept'],
    )
    const line = (await system(['status', '--repo', repository])).stdout.split('\n')[0]
    assert.match(line!, /^\[x\] p-1 Already true - done, satisfied; last work:/)
  })

  test('a Workflow file using checks.yaml, not beside it, gets it from workflows/ at the base commit of its input task', async () => {
    const dir = mkdtempSync(join(home, 'alone-'))
    const file = join(dir, 'maintain.yaml')
    writeFileSync(file, 'schema: system.workflow/v1\nid: maintain\nversion: 1\nsteps:\n  - id: c\n    uses: checks.yaml\n')
    const bundled = readFileSync(join(repo, 'packages', 'workflows', 'checks.yaml'), 'utf8')
    const repository = gitRepo('checks:\n  - name: readme-exists\n    run: test -f README.md\n', { 'workflows/checks.yaml': bundled })
    const ran = await system(['work', 'submit', '--workflow', file, '--input', await task('check it', repository)])
    assert.equal(ran.status, 0, ran.stderr)
    const record = await show(ran.stdout.trim())
    assert.equal(record.events.find((e) => e.type === 'verified')!.verdict, 'pass')
  })

  test('checks.yaml on its own checks the base commit of its input task, as it is', async () => {
    const repository = gitRepo('checks:\n  - name: readme-exists\n    run: test -f README.md\n')
    const ran = await system([
      'work',
      'submit',
      '--workflow',
      join(repo, 'packages', 'workflows', 'checks.yaml'),
      '--input',
      await task('check it', repository),
    ])
    assert.equal(ran.status, 0, ran.stderr)
    const record = await show(ran.stdout.trim())
    const verified = record.events.find((e) => e.type === 'verified')!
    assert.equal(verified.verdict, 'pass')
    const base = git(repository, 'rev-parse', 'HEAD')
    assert.equal((await artifact(verified.evidence![0]!)).envelope.content.commit, base)
  })

  test('Software Engineering: a base commit with no .system/checks.yaml is refused at admission', async () => {
    const ran = await system(['work', 'submit', '--workflow', SE, '--input', await task('FAKE:edit', gitRepo())])
    assert.equal(ran.status, 1)
    assert.match(ran.stderr, /cannot pin criteria satisfied-tests-v1: no \.system\/checks\.yaml at commit/)
  })

  test('Research: cited quotes found at their URLs pass, through the same controller', async () => {
    const ran = await system(['work', 'submit', '--workflow', RESEARCH, '--input', await task(`FAKE:outputs FAKE:cite=${site}/article`)])
    assert.equal(ran.status, 0, ran.stderr)
    const record = await show(ran.stdout.trim())
    const verified = record.events.find((e) => e.type === 'verified')!
    assert.equal(verified.subject, record.state.steps.investigate!.outputs.sources)
    const evidence = await artifact(verified.evidence![0]!)
    assert.equal(evidence.envelope.kind, 'citation-check')
    assert.deepEqual(
      (evidence.envelope.content.results as { found: boolean }[]).map((r) => r.found),
      [true],
    )
  })

  test('Research: a Task with a repository base passes citations with report bytes', async () => {
    const ran = await system(['work', 'submit', '--workflow', RESEARCH, '--input', await task(`FAKE:outputs FAKE:cite=${site}/article`, gitRepo())])
    const record = await show(ran.stdout.trim())
    const verified = record.events.find((e) => e.type === 'verified' && e.stepId === 'citations')
    assert.equal(record.state.status, 'succeeded', JSON.stringify(record))
    assert.equal(ran.status, 0, ran.stderr)
    assert.equal(verified?.verdict, 'pass')
    assert.equal((await artifact(record.state.steps.investigate!.outputs.report!)).envelope.kind, 'file')
    assert.equal(verified.subject, record.state.steps.investigate!.outputs.sources)
    const evidence = await artifact(verified.evidence![0]!)
    assert.deepEqual(
      (evidence.envelope.content.results as { found: boolean }[]).map((r) => r.found),
      [true],
    )
  })

  test('Research: a quote that cannot be confirmed now holds the Work for the operator', async () => {
    const ran = await system(['work', 'submit', '--workflow', RESEARCH, '--input', await task(`FAKE:outputs FAKE:cite=${site}/gone`)])
    assert.equal(ran.status, 3)
    assert.match((await show(ran.stdout.trim())).state.reason!, /inconclusive verification needs an operator decision: citations/)
  })

  test('i-4: a canary Work through a real Host runs research.investigate and research.citations, and an inconclusive citation check fails it', async () => {
    const text = `FAKE:outputs FAKE:cite=${site}/gone`
    const held = await system(['work', 'submit', '--workflow', RESEARCH, '--input', await task(text)])
    assert.equal(held.status, 3)
    const ran = await system(['work', 'submit', '--workflow', CANARY, '--input', await task(text)])
    assert.equal(ran.status, 1, ran.stderr)
    const record = await show(ran.stdout.trim())
    assert.equal(record.state.status, 'failed')
    assert.match(record.state.reason!, /inconclusive/)
    assert.match(record.state.reason!, /research\.citations/)
    assert.ok(record.state.steps['research.investigate'])
  })

  test('retry --held verifies again every Work held on a step of the repository, with one confirmation', async () => {
    const repository = gitRepo(undefined, {
      ...itemFile('rh-1', 'One', `FAKE:outputs FAKE:cite=${site}/gone`),
      ...itemFile('rh-2', 'Two', `FAKE:outputs FAKE:cite=${site}/gone`),
    })
    git(repository, 'branch', '--quiet', 'dev')
    const itemTask = async (item: string) => {
      const made = await system(['task', 'new', '--text', 'unused: a file Item carries its YAML', '--repo', repository, '--ref', 'HEAD', '--item', item])
      assert.equal(made.status, 0, made.stderr)
      return made.stdout.trim().split('\n').at(-1)!
    }
    const works: string[] = []
    for (const item of ['rh-1', 'rh-2']) {
      const ran = await system(['work', 'submit', '--workflow', RESEARCH, '--input', await itemTask(item)])
      assert.equal(ran.status, 3, ran.stderr)
      works.push(ran.stdout.trim())
    }
    const retry = cli.runAsync(['work', 'retry', '--held', '--repo', repository, '--step', 'citations'], { terminal: true })
    // The prompt names how many Works were listed: both of them.
    await new Promise<void>((resolve, reject) => {
      void retry.done.then((d) => reject(new Error(`ended before asking: ${d.stdout}${d.stderr}`)))
      if (retry.stdout().includes('> ')) resolve()
      else retry.child.stdout!.on('data', () => retry.stdout().includes('> ') && resolve())
    })
    assert.match(retry.stdout(), /Type 2 /)
    retry.child.stdin!.write('2\n')
    const done = await retry.done
    assert.equal(done.status, 0, done.stdout + done.stderr)
    for (const id of works) assert.match(done.stdout, new RegExp(`${id}: verifying citations again`))
  })

  test("citev5-1: through a real Host, the research Workflow's citation step pinned to citations-v5 fails a report one of whose two readable sources holds none of its quote's words", async () => {
    const ran = await system([
      'work',
      'submit',
      '--workflow',
      RESEARCH,
      '--input',
      await task(`FAKE:outputs FAKE:cite=${site}/article FAKE:cite2=${site}/other`),
    ])
    assert.equal(ran.status, 1, ran.stderr)
    const record = await show(ran.stdout.trim())
    assert.equal(record.state.status, 'failed', JSON.stringify(record))
    assert.equal((await artifact(record.state.criteria.citations!)).envelope.content.name, 'citations-v5')
    const verified = record.events.filter((e) => e.type === 'verified' && e.stepId === 'citations')
    assert.equal(verified.at(-1)!.verdict, 'fail')
    const verdict = await artifact(verified.at(-1)!.verdictId!)
    assert.match(String(verdict.envelope.content.reason), /s2/)
  })

  test("citetext-1: through a real Host, the research Workflow's citation step passes a source served as text/plain whose quote stands between a < and a later >", async () => {
    const ran = await system(['work', 'submit', '--workflow', RESEARCH, '--input', await task(`FAKE:outputs FAKE:cite=${site}/plain`)])
    assert.equal(ran.status, 0, ran.stderr)
    const record = await show(ran.stdout.trim())
    const verified = record.events.filter((e) => e.type === 'verified' && e.stepId === 'citations').at(-1)!
    assert.equal(verified.verdict, 'pass', JSON.stringify(record))
    const verdict = await artifact(verified.verdictId!)
    assert.equal((verdict.envelope.content.verifier as { version: string }).version, '8')
  })

  test('Research: an empty sources file fails', async () => {
    const ran = await system(['work', 'submit', '--workflow', RESEARCH, '--input', await task('FAKE:outputs')])
    assert.equal(ran.status, 1)
    assert.match((await show(ran.stdout.trim())).events.find((e) => e.type === 'verified')!.verdict!, /^fail$/)
  })

  test('Research: a report that says it answered in part, or does not say, fails its citation check', async () => {
    for (const [flag, pattern] of [
      ['FAKE:answered=partial', /answered.*partial/],
      ['FAKE:answered=omit', /answered/],
    ] as const) {
      const ran = await system(['work', 'submit', '--workflow', RESEARCH, '--input', await task(`FAKE:outputs FAKE:cite=${site}/article ${flag}`)])
      assert.equal(ran.status, 1, flag)
      const record = await show(ran.stdout.trim())
      assert.equal(record.state.status, 'failed', flag)
      const verified = record.events.filter((e) => e.type === 'verified' && e.stepId === 'citations')
      assert.equal(verified.length, 2, `${flag}: initial attempt and one further attempt`)
      assert.equal(verified[0]!.verdict, 'fail', flag)
      assert.equal(verified[1]!.verdict, 'fail', flag)
      const verdict = await artifact(verified[1]!.verdictId!)
      assert.match(String(verdict.envelope.content.reason), pattern, flag)
    }
    const ok = await system(['work', 'submit', '--workflow', RESEARCH, '--input', await task(`FAKE:outputs FAKE:cite=${site}/article FAKE:answered=full`)])
    assert.equal(ok.status, 0, ok.stderr)
  })

  // donetest-1: the change must touch each entry test the Item's Done when names.
  describe('an Item whose Done when names a test under entryTests', () => {
    const itemRepo = (goal: string) =>
      makeRepo({
        tmp: home,
        branch: 'dev',
        files: {
          '.system/checks.yaml': 'checks:\n  - name: note-exists\n    run: test -f NOTE.md\n',
          '.system/repository.yaml': 'entryTests: [t/]\n',
          'README.md': 'base\n',
          ...itemFile('d-1', 'Do', goal, {
            files: [{ path: 't/d.test.ts', why: 'the test that goes red first', new: true }],
            tests: [{ path: 't/d.test.ts', name: 'd', redFirst: true }],
            entryNone: undefined,
            entry: 't/d.test.ts',
            doneWhen: [{ text: 'a test goes red first', test: { path: 't/d.test.ts', name: 'd' } }],
          }),
        },
      })
    const item = async (dir: string) =>
      (await system(['task', 'new', '--text', 'unused: a file Item carries its YAML', '--repo', dir, '--item', 'd-1'])).stdout.trim().split('\n').at(-1)!

    test('a change that leaves the named test as it is fails the implement attempt with cause entry-test-unchanged, naming the file', async () => {
      const made = itemRepo('FAKE:edit')
      const ran = await system(['work', 'submit', '--workflow', SE, '--input', await item(made.dir)])
      assert.equal(ran.status, 1)
      const record = (await show(ran.stdout.trim())) as unknown as {
        events: { type: string; stepId?: string; status?: string; reason?: string; failure?: { kind: string; cause?: string } }[]
      }
      const observed = record.events.find((e) => e.type === 'observed' && e.stepId === 'implement')!
      assert.equal(observed.status, 'failed')
      assert.deepEqual(observed.failure, { kind: 'no-change', cause: 'entry-test-unchanged' })
      assert.match(observed.reason!, /t\/d\.test\.ts/)
    })

    test('unchangedEntryTests reads YAML bases and does not read STATUS for stored legacy bases', async () => {
      // A stored Task from before Item files: its base holds only a STATUS.md line whose Done when names t/d.test.ts. STATUS.md is never read, so no test is named.
      const made = makeRepo({
        tmp: home,
        branch: 'dev',
        files: {
          '.system/checks.yaml': 'checks:\n  - name: note-exists\n    run: test -f NOTE.md\n',
          '.system/repository.yaml': 'entryTests: [t/]\n',
          'README.md': 'base\n',
          'STATUS.md': '- [ ] d-1 Do `README.md`: "base" (Done when: `t/d.test.ts`)\n',
        },
      })
      await cli.stop()
      const old = await seedTask(home, {
        repository: realpathSync(made.dir),
        commit: made.git('rev-parse', 'HEAD'),
        tree: made.git('rev-parse', 'HEAD^{tree}'),
        instructions: 'FAKE:edit Carry out Item d-1 of STATUS.md',
        item: 'd-1',
      })
      await cli.start()
      const ran = await system(['work', 'submit', '--workflow', SE, '--input', old, '--force'])
      assert.equal(ran.status, 0, ran.stdout + ran.stderr)
    })

    test('a change that adds the named test is not refused', async () => {
      const made = itemRepo('FAKE:edit FAKE:write=t/d.test.ts')
      const ran = await system(['work', 'submit', '--workflow', SE, '--input', await item(made.dir)])
      assert.equal(ran.status, 0, ran.stderr)
    })
  })
})

/** i-29: the checks file is a Gate path, so a change to it is held for the operator after its checks pass; an agent cannot approve it. */
describe('gate', () => {
  const g = createPublishEnv('system-verify-gate')
  before(() => g.init())
  after(() => g.close())

  test('a checks-file rename remains held at the Gate until the operator approves through a real Host', async () => {
    // The merge goes through the merge queue onto main; a change to a gate path waits for `system approve`.
    const checks = 'gates:\n  - .system/checks.yaml\nchecks:\n  - name: statusmd\n    run: test -f NOTE.md\n'
    const p = g.project(checks)
    const task = g.system(['task', 'new', '--text', 'FAKE:edit FAKE:rename-check=statusmd:items', '--repo', p.work]).stdout.trim().split('\n').at(-1)!
    const gh = await g.github('--bare', p.bare)
    g.profile(gh.url, '[main]')
    await g.restart()
    const ran = g.system(['work', 'submit', '--workflow', g.SE_MERGE, '--input', task])
    assert.equal(ran.status, 3, ran.stdout + ran.stderr)
    const record = g.show(ran.stdout.trim())
    assert.equal(record.state.status, 'held')
    assert.match(record.state.reason!, /\.system\/checks\.yaml/)
    assert.equal(git(p.work, 'show', 'main:.system/checks.yaml').includes('name: statusmd'), true)
    assert.ok(
      record.events.some((e) => e.type === 'verified'),
      'the checks ran and passed first',
    )
    assert.equal(git(p.bare, 'rev-parse', 'refs/heads/main'), git(p.work, 'rev-parse', 'main'), 'main did not move')
    const piped = g.system(['approve', ran.stdout.trim(), '--reason', 'agent'])
    assert.equal(piped.status, 1)
    assert.match(piped.stderr, /needs a human at a terminal/)
    assert.equal(g.show(ran.stdout.trim()).state.status, 'held')
  })
})
