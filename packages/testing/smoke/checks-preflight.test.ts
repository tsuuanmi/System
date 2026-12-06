/**
 * `system checks preflight` (ADR-0027 decision 4) through the real `system`, against a temporary git repository, with no Host and no
 * profile: it reads git and the checks file of the working directory, so a throwaway DSH home with nothing in it is enough.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { systemCli } from '../support/cli.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-preflight')
const dir = mkdtempSync(join(tmpdir(), 'preflight-smoke-'))
after(() => {
  rmSync(cli.home, { recursive: true, force: true })
  rmSync(dir, { recursive: true, force: true })
})
const git = (...args: string[]) => gitIn(dir, args)
/** The command runs in the current working directory, so the fixture is the child's cwd. */
const run = (...args: string[]) => cli.run(['checks', 'preflight', ...args], { cwd: dir })

test('checks preflight runs the Preflight checks that the changed files select, in the working directory', () => {
  git('init', '-q', '-b', 'dev')
  mkdirSync(join(dir, '.system'))
  mkdirSync(join(dir, 'src'))
  writeFileSync(
    join(dir, '.system', 'checks.yaml'),
    [
      'checks:',
      '  - name: lintish',
      '    preflight: true',
      '    run: "! grep -q BAD src/a.txt"',
      '    paths: [src/**]',
      '  - name: other',
      '    preflight: true',
      '    run: "false"',
      '    paths: [docs/**]',
      '  - name: heavy',
      '    run: "false"',
      '',
    ].join('\n'),
  )
  writeFileSync(join(dir, 'src', 'a.txt'), 'fine\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')

  // Nothing changed: no Preflight check is selected.
  const none = run('--base', 'dev')
  assert.equal(none.status, 0, none.stdout + none.stderr)
  assert.match(none.stdout, /no Preflight check/)

  // An uncommitted change to a covered path that breaks the check: exit 1 naming it; the check outside the change and the non-Preflight check do not run.
  writeFileSync(join(dir, 'src', 'a.txt'), 'BAD\n')
  const failed = run('--base', 'dev')
  assert.equal(failed.status, 1, failed.stdout + failed.stderr)
  assert.match(failed.stdout, /lintish: fail/)
  assert.doesNotMatch(failed.stdout, /other|heavy/)

  // Fixed: passes. An untracked covered file counts as changed too.
  writeFileSync(join(dir, 'src', 'a.txt'), 'fine\n')
  writeFileSync(join(dir, 'src', 'new.txt'), 'x\n')
  const fixed = run('--base', 'dev')
  assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr)
  assert.match(fixed.stdout, /lintish: ok/)

  // A staged change counts as well, and the default base is the integration branch of the repository.
  writeFileSync(join(dir, 'src', 'a.txt'), 'BAD\n')
  git('add', '-A')
  assert.equal(run().status, 1)
  // A committed change against the base counts: on a branch, with the working tree clean.
  git('checkout', '-q', '-b', 'work')
  git('commit', '-q', '-m', 'bad')
  const committed = run()
  assert.equal(committed.status, 1, committed.stdout + committed.stderr)
  assert.match(committed.stdout, /lintish: fail/)
})
