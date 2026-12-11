/**
 * `system items migrate` is retired (Item i-28; ADR-0033 decision 7): through a real Host CLI, `items --help` no longer lists it,
 * invoking it exits nonzero, and no Item file is written, not even for a STATUS.md whose lines are all checked (the shape of DNA's).
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { systemCli } from '../support/cli.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-items-migrate', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
let project = ''

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  await cli.start()
  project = realpathSync(mkdtempSync(join(home, 'repo-')))
  gitIn(project, ['init', '--quiet', '-b', 'dev'])
  writeFileSync(join(project, 'STATUS.md'), '# Project\n\nAim: retired\n\n## Items\n\n- [x] m-1 Done one `STATUS.md`: "Aim"\n- [x] m-2 Done two (after: m-1)\n')
  gitIn(project, ['add', '.'])
  gitIn(project, ['commit', '--quiet', '-m', 'init'])
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('items migrate is absent from help and refuses without writing files through a real Host CLI', () => {
  const help = cli.run(['items', '--help'])
  assert.equal(help.status, 0, help.stderr)
  assert.match(help.stdout, /carry/)
  assert.doesNotMatch(help.stdout, /migrate/)
  const migrated = cli.run(['items', 'migrate', '--repo', project])
  assert.notEqual(migrated.status, 0)
  assert.match(migrated.stderr, /unknown command 'migrate'/)
  assert.equal(existsSync(join(project, '.system')), false, 'no Item file or directory is written')
})
