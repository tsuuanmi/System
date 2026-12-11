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
import { stringify } from 'yaml'
import { git, makeRepo } from '../support/repo.ts'

const { SE_MERGE, system, restart, github, home, show, commitOf } = publishHarness('system-publish-milestone')

/** A repository on `dev` with checks and an Item file a-1 with the fields `extra`, and its bare origin. */
function project(extra: { branch: string; title: string }) {
  const bare = makeRepo({ tmp: home, bare: true, branch: 'dev' }).dir
  const made = makeRepo({
    tmp: home,
    branch: 'dev',
    files: {
      '.system/checks.yaml': 'checks:\n  - name: note-exists\n    run: test -f NOTE.md\n',
      'README.md': 'smoke\n',
      '.system/items/a-1.yaml': stringify({
        id: 'a-1',
        title: extra.title,
        // A file Item's Task carries its YAML as the Worker's instructions, so the fake agent's marker is in the goal.
        goal: 'FAKE:edit',
        anchors: [{ path: 'README.md', excerpt: 'smoke' }],
        files: [{ path: 'README.md', why: 'already there' }],
        tests: [],
        entryNone: 'smoke fixture',
        doneWhen: [{ text: 'it merges' }],
        branch: extra.branch,
      }),
    },
  })
  const work = made.dir
  made.git('remote', 'add', 'origin', `file://${bare}`)
  made.git('push', '--quiet', 'origin', 'dev')
  const ref = (branch: string) => git(bare, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)
  return { bare, work, ref }
}

test('a Work of an Item with (branch: m/demo) merges into m/demo, created from dev, and leaves dev unchanged', async () => {
  const p = project({ title: 'Milestone item', branch: 'm/demo' })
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
  const other = project({ title: 'Wrong branch', branch: 'main' })
  const refused = system(['task', 'new', '--text', 'FAKE:edit', '--repo', other.work, '--item', 'a-1'])
  assert.notEqual(refused.status, 0)
  assert.match(refused.stdout + refused.stderr, /other than m\/<name>/)
})
