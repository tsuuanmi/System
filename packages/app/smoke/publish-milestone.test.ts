/**
 * ckt-7 through a real Host: a Work of an Item with `(branch: m/<name>)` takes its base from that branch (created from `dev` on the origin
 * when missing) and merges into it; `dev` does not move. Remote: a real bare git repository (file://) and the fake GitHub API.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeAgent } from '../../test-support/cli.ts'
import { publishHarness } from '../../test-support/publish.ts'

const { SE_MERGE, system, restart, github, home, show, commitOf } = publishHarness('system-publish-milestone')

const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }

/** A repository on `dev` with checks and a STATUS.md whose Item a-1 carries `line`, and its bare origin. */
function project(line: string) {
  const bare = mkdtempSync(join(home, 'remote-'))
  execFileSync('git', ['init', '--bare', '--quiet', bare])
  const work = mkdtempSync(join(home, 'repo-'))
  const git = (...args: string[]) => execFileSync('git', ['-C', work, ...args], { env, encoding: 'utf8' }).trim()
  git('init', '--quiet', '-b', 'dev')
  mkdirSync(join(work, '.system'))
  writeFileSync(join(work, '.system', 'checks.yaml'), 'checks:\n  - name: note-exists\n    run: test -f NOTE.md\n')
  writeFileSync(join(work, 'STATUS.md'), `Aim: smoke\n\n- [ ] a-1 ${line}\n`)
  git('add', '.')
  git('commit', '--quiet', '-m', 'base')
  git('remote', 'add', 'origin', `file://${bare}`)
  git('push', '--quiet', 'origin', 'dev')
  const ref = (branch: string) => execFileSync('git', ['-C', bare, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { encoding: 'utf8' }).trim()
  return { bare, work, ref }
}

test('a Work of an Item with (branch: m/demo) merges into m/demo, created from dev, and leaves dev unchanged', async () => {
  const p = project('Milestone item (branch: m/demo)')
  const gh = await github('--bare', p.bare)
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
  assert.deepEqual((await gh.state()).pulls.map((pr) => pr.head), [`system/${ran.stdout.trim().replace('work:', '')}`])
  // Another branch name is refused when the Task is made, and creates nothing.
  const other = project('Wrong branch (branch: main)')
  const refused = system(['task', 'new', '--text', 'FAKE:edit', '--repo', other.work, '--item', 'a-1'])
  assert.notEqual(refused.status, 0)
  assert.match(refused.stdout + refused.stderr, /other than m\/<name>/)
})
