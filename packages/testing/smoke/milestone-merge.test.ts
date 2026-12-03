/**
 * ckt-8 through a real Host with a fake Worker: `system milestone merge m/<name>` submits the bundled `merge` Workflow. A milestone
 * branch whose change passes lands on `dev`; one whose checks fail leaves `dev` unchanged and names its Items. Remote: a real bare git
 * repository (file://) and the fake GitHub API.
 */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeAgent } from '../support/cli.ts'
import { publishHarness } from '../support/publish.ts'
import { gitIn, makeRepo } from '../support/repo.ts'

const { system, restart, github, home, show } = publishHarness('system-milestone-merge')

test('a milestone branch whose change passes lands on dev; one whose checks fail leaves dev unchanged and names its Items', async () => {
  const bare = makeRepo({ tmp: home, bare: true, branch: 'dev' }).dir
  const made = makeRepo({ tmp: home, branch: 'dev', files: { '.system/checks.yaml': 'checks:\n  - name: no-bad\n    run: test ! -f BAD.md\n' } })
  const work = made.dir
  const git = made.git
  const ref = (branch: string) => gitIn(bare, ['rev-parse', '--verify', `refs/heads/${branch}`])
  const tracked = (branch: string) => gitIn(bare, ['ls-tree', '-r', '--name-only', branch]).split('\n').filter(Boolean)
  git('remote', 'add', 'origin', `file://${bare}`)
  git('push', '--quiet', 'origin', 'dev')
  /** A milestone branch cut from dev with one commit adding `file`, carrying the Items as trailers, pushed to the origin. */
  const milestone = (branch: string, file: string, items: string[]) => {
    git('checkout', '--quiet', '-b', branch, 'dev')
    writeFileSync(join(work, file), `${file}\n`)
    git('add', '.')
    git('commit', '--quiet', '-m', `${file}\n\n${items.map((i) => `Item: ${i}`).join('\n')}\nWork: work:x`)
    git('push', '--quiet', 'origin', branch)
    git('checkout', '--quiet', 'dev')
  }
  milestone('m/bad', 'BAD.md', ['b-1', 'b-2'])
  milestone('m/ok', 'NOTE.md', ['a-1'])

  const gh = await github('--bare', bare)
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: claude-code/default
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
  const dev = ref('dev')

  // Its checks fail: dev does not move, and the Items of the branch are named.
  const failing = system(['milestone', 'merge', 'm/bad', '--repo', work])
  assert.equal(failing.status, 1, failing.stdout + failing.stderr)
  assert.match(failing.stderr, /m\/bad was not merged into dev\. Items merged into m\/bad since it was cut: b-1, b-2/)
  const failed = show(failing.stdout.trim().split('\n')[0]!)
  assert.equal(failed.state.status, 'failed')
  const verdict = failed.events.find((e) => e.type === 'verified')!
  assert.match(String((verdict as { reason?: string }).reason), /no-bad/)
  assert.equal(ref('dev'), dev, 'dev did not move')

  // Its checks pass: dev takes the change, and the pull request merged.
  const passing = system(['milestone', 'merge', 'm/ok', '--repo', work])
  assert.equal(passing.status, 0, passing.stdout + passing.stderr)
  assert.equal(passing.stderr, '')
  const record = show(passing.stdout.trim().split('\n')[0]!)
  const published = record.events.find((e) => e.type === 'effect-observed')!
  assert.equal(published.state, 'applied', published.reason)
  assert.equal(published.detail!.merged, 'true')
  assert.notEqual(ref('dev'), dev)
  assert.ok(tracked('dev').includes('NOTE.md'), "dev has the milestone's change")
  assert.ok(!tracked('dev').includes('BAD.md'), "and not the other milestone's")

  // Not a milestone branch, or not on the origin: refused, nothing admitted.
  const wrong = system(['milestone', 'merge', 'main', '--repo', work])
  assert.notEqual(wrong.status, 0)
  assert.match(wrong.stdout + wrong.stderr, /m\/<name>/)
  const absent = system(['milestone', 'merge', 'm/none', '--repo', work])
  assert.notEqual(absent.status, 0)
  assert.match(absent.stdout + absent.stderr, /m\/none does not exist on origin/)
})
