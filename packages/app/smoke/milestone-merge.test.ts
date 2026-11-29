/**
 * ckt-8 through a real Host with a fake Worker: `system milestone merge m/<name>` submits the bundled `integrate` Workflow. A milestone
 * branch whose change passes lands on `dev`; one whose checks fail leaves `dev` unchanged and names its Items. Remote: a real bare git
 * repository (file://) and the fake GitHub API.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeAgent } from '../../test-support/cli.ts'
import { publishHarness } from '../../test-support/publish.ts'

const { system, restart, github, home, show } = publishHarness('system-milestone-merge')

const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }

test('a milestone branch whose change passes lands on dev; one whose checks fail leaves dev unchanged and names its Items', async () => {
  const bare = mkdtempSync(join(home, 'remote-'))
  execFileSync('git', ['init', '--bare', '--quiet', bare])
  const work = mkdtempSync(join(home, 'repo-'))
  const git = (...args: string[]) => execFileSync('git', ['-C', work, ...args], { env, encoding: 'utf8' }).trim()
  const ref = (branch: string) => execFileSync('git', ['-C', bare, 'rev-parse', '--verify', `refs/heads/${branch}`], { encoding: 'utf8' }).trim()
  const tracked = (branch: string) => execFileSync('git', ['-C', bare, 'ls-tree', '-r', '--name-only', branch], { encoding: 'utf8' }).split('\n').filter(Boolean)
  git('init', '--quiet', '-b', 'dev')
  mkdirSync(join(work, '.system'))
  writeFileSync(join(work, '.system', 'checks.yaml'), 'checks:\n  - name: no-bad\n    run: test ! -f BAD.md\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'base')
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
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), `- id: runtime-cli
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
`)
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
  assert.ok(tracked('dev').includes('NOTE.md'), 'dev has the milestone\'s change')
  assert.ok(!tracked('dev').includes('BAD.md'), 'and not the other milestone\'s')

  // Not a milestone branch, or not on the origin: refused, nothing admitted.
  const wrong = system(['milestone', 'merge', 'main', '--repo', work])
  assert.notEqual(wrong.status, 0)
  assert.match(wrong.stdout + wrong.stderr, /m\/<name>/)
  const absent = system(['milestone', 'merge', 'm/none', '--repo', work])
  assert.notEqual(absent.status, 0)
  assert.match(absent.stdout + absent.stderr, /m\/none does not exist on origin/)
})
