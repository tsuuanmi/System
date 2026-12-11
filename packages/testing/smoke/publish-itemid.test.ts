/**
 * itemid-1 through a real Host: an Item whose Work merged cannot take a new Task unless `--force`. Remote: a real bare git
 * repository (file://) and the fake GitHub API.
 */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeAgent } from '../support/cli.ts'
import { publishHarness } from '../support/publish.ts'
import { stringify } from 'yaml'
import { makeRepo } from '../support/repo.ts'

const { SE_MERGE, system, restart, github, home, show } = publishHarness('system-publish-itemid')

test('an Item whose earlier Work merged is refused by task new, and accepted with --force', async () => {
  const bare = makeRepo({ tmp: home, bare: true, branch: 'dev' }).dir
  const made = makeRepo({
    tmp: home,
    branch: 'dev',
    files: {
      '.system/checks.yaml': 'checks:\n  - name: note-exists\n    run: test -f NOTE.md\n',
      'README.md': 'smoke\n',
      '.system/items/a-1.yaml': stringify({
        id: 'a-1',
        title: 'Once',
        // A file Item's Task carries its YAML as the Worker's instructions, so the fake agent's marker is in the goal.
        goal: 'FAKE:edit',
        anchors: [{ path: 'README.md', excerpt: 'smoke' }],
        files: [{ path: 'README.md', why: 'already there' }],
        tests: [],
        entryNone: 'smoke fixture',
        doneWhen: [{ text: 'it merges' }],
      }),
    },
  })
  made.git('remote', 'add', 'origin', `file://${bare}`)
  made.git('push', '--quiet', 'origin', 'dev')
  const gh = await github('--bare', bare)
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
  const first = system(['task', 'new', '--text', 'FAKE:edit', '--repo', made.dir, '--item', 'a-1'])
  assert.equal(first.status, 0, first.stderr)
  const ran = system(['work', 'submit', '--workflow', SE_MERGE, '--input', first.stdout.trim().split('\n').at(-1)!])
  assert.equal(ran.status, 0, ran.stderr)
  const workId = ran.stdout.trim()
  assert.equal(show(workId).events.find((e) => e.type === 'effect-observed')!.detail!.merged, 'true')

  const again = system(['task', 'new', '--text', 'FAKE:edit', '--repo', made.dir, '--item', 'a-1'])
  assert.notEqual(again.status, 0)
  assert.ok((again.stdout + again.stderr).includes(workId), 'the refusal names the Work')
  const forced = system(['task', 'new', '--text', 'FAKE:edit', '--repo', made.dir, '--item', 'a-1', '--force'])
  assert.equal(forced.status, 0, forced.stderr)
})
