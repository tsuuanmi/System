/**
 * Items wf-1 and wf-4: the bundled Workflow `maintain` (once `hygiene`) is admitted through a real Host by its new name;
 * the old name is refused, naming the new one.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fakeAgent, systemCli } from '../../test-support/cli.ts'

const cli = systemCli('system-wfnames')
const home = cli.home
const system = (args: string[]) => cli.runAsync(args).done

before(async () => {
  assert.equal((await system(['init'])).status, 0)
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: claude-code/default
        runtime: claude-code
        capabilities: [repo.read, repo.write, develop.implement, tier.standard, tier.economy]
        command: ${fakeAgent}
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN
        models: { standard: sonnet, economy: haiku }
        maxConcurrentAttempts: 4
`)
  await cli.start()
  const set = cli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake\n', terminal: true })
  assert.equal(set.status, 0, set.stderr)
  await cli.start()
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

const specOf = async (name: string) => {
  const dir = mkdtempSync(join(home, 'repo-'))
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } })
  git('init', '--quiet')
  writeFileSync(join(dir, 'README.md'), 'base\n')
  mkdirSync(join(dir, '.system'))
  writeFileSync(join(dir, '.system', 'checks.yaml'), 'checks:\n  - name: readme-exists\n    run: test -f README.md\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'base')
  const task = (await system(['task', 'new', '--text', 'tidy', '--repo', dir])).stdout.trim().split('\n').at(-1)!
  return system(['work', 'submit', '--workflow', name, '--input', task])
}

test('`--workflow maintain` admits maintain.yaml; `--workflow hygiene` is refused naming maintain', async () => {
  const fresh = await specOf('maintain')
  assert.match(fresh.stdout, /^work:/m, fresh.stderr)
  assert.doesNotMatch(fresh.stderr, /is now/)
  const old = await specOf('hygiene')
  assert.notEqual(old.status, 0, old.stdout)
  assert.doesNotMatch(old.stdout, /^work:/m)
  assert.match(old.stderr, /workflow "hygiene" is now "maintain"/)
})
