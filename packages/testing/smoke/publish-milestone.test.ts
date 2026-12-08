/**
 * ckt-7 through a real Host: a Work of an Item with `(branch: m/<name>)` takes its base from that branch (created from `dev` on the origin
 * when missing) and merges into it; `dev` does not move. Remote: a real bare git repository (file://) and the fake GitHub API.
 */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeAgent } from '../support/cli.ts'
import { publishHarness } from '../support/publish.ts'
import { git, makeRepo } from '../support/repo.ts'

const { SE_MERGE, system, restart, github, home, show, commitOf } = publishHarness('system-publish-milestone')

/** A repository on `dev` with checks and a STATUS.md whose Item a-1 carries `line`, and its bare origin. */
function project(line: string) {
  const bare = makeRepo({ tmp: home, bare: true, branch: 'dev' }).dir
  const made = makeRepo({
    tmp: home,
    branch: 'dev',
    files: {
      '.system/checks.yaml': 'checks:\n  - name: note-exists\n    run: test -f NOTE.md\n',
      'STATUS.md': `Aim: smoke\n\n- [ ] a-1 \`STATUS.md\`: "Aim:" ${line}\n`,
    },
  })
  const work = made.dir
  made.git('remote', 'add', 'origin', `file://${bare}`)
  made.git('push', '--quiet', 'origin', 'dev')
  const ref = (branch: string) => git(bare, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)
  return { bare, work, ref }
}

test('a Work of an Item with (branch: m/demo) merges into m/demo, created from dev, and leaves dev unchanged', async () => {
  const p = project('Milestone item (branch: m/demo)')
  const gh = await github('--bare', p.bare)
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: claude-code/1
        runtime: claude-code
        capabilities: [repo.write, develop.implement, tier.standard]
        command: ${fakeAgent}
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN
- id: effects
  config:
    remote: origin
    base: dev
    mergeInto: [dev]
    apiUrl: ${gh.url}
    repository: tester/scratch
    tokenRef: GITHUB_TOKEN
`,
  )
  await restart()
  const dev = p.ref('dev')
  assert.throws(() => p.ref('m/demo'))
  const made = system(['task', 'new', '--text', 'FAKE:edit', '--repo', p.work, '--item', 'a-1'])
  assert.equal(made.status, 0, made.stderr)
  assert.equal(p.ref('m/demo'), dev, 'created from dev on the origin')
  const ran = system(['work', 'submit', '--workflow', SE_MERGE, '--input', made.stdout.trim().split('\n').at(-1)!])
  assert.equal(ran.status, 0, ran.stderr)
  const record = show(ran.stdout.trim())
  const commit = commitOf(record.events.find((e) => e.type === 'verified')!.subject!)
  const published = record.events.find((e) => e.type === 'effect-observed')!
  assert.equal(published.state, 'applied', published.reason)
  assert.equal(published.detail!.merged, 'true')
  assert.equal(p.ref('m/demo'), commit)
  assert.equal(p.ref('dev'), dev, 'dev did not move')
  assert.deepEqual(
    (await gh.state()).pulls.map((pr) => pr.head),
    [`system/${ran.stdout.trim().replace('work:', '')}`],
  )
  // Another branch name is refused when the Task is made, and creates nothing.
  const other = project('Wrong branch (branch: main)')
  const refused = system(['task', 'new', '--text', 'FAKE:edit', '--repo', other.work, '--item', 'a-1'])
  assert.notEqual(refused.status, 0)
  assert.match(refused.stdout + refused.stderr, /other than m\/<name>/)
})
