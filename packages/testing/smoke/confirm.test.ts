/** ms-2: MCP `artifact.confirm` stores a `confirmation@1`; `intent.new` with `settledByOperator` marks an Intent; `work report` counts both as operator acts, through a real Host. */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { connectMcp, type McpClient } from '../support/mcp.ts'
import { entryOf, repo, systemCli } from '../support/cli.ts'
import { mergedWork } from '../support/records.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-confirm', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
let client: McpClient

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  await cli.start()
  client = (await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'confirm' })).client
})

after(async () => {
  await client.close()
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

const call = async (name: string, args: Record<string, unknown>) => {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { text: string }[])[0]!.text
  return { failed: result.isError === true, text }
}
/** A tool call that must succeed: its JSON result. */
const ok = async (name: string, args: Record<string, unknown>) => {
  const done = await call(name, args)
  assert.equal(done.failed, false, done.text)
  return JSON.parse(done.text)
}

const shown = (id: string) => {
  const ran = cli.run(['artifact', 'show', id])
  assert.equal(ran.status, 0, ran.stderr)
  const out = JSON.parse(ran.stdout)
  return out.envelope ?? out
}
const headline = () => {
  const ran = cli.run(['work', 'report', '--since', '2000-01-01'])
  assert.equal(ran.status, 0, ran.stderr)
  return JSON.parse(ran.stdout).headline
}

test('artifact.confirm stores a confirmation@1 and the report counts it, with a settled Intent and not an unsettled one', async () => {
  assert.deepEqual(headline().parts, { intentsSettled: 0, confirmations: 0, releases: 0, humanTouches: 0 })
  const settled = (await ok('intent.new', { title: 'Settled', body: 'x', settledByOperator: true })).intent as string
  assert.equal(shown(settled).content.settledBy, 'operator')
  const plain = (await ok('intent.new', { title: 'Plain', body: 'x' })).intent as string
  assert.equal(shown(plain).content.settledBy, undefined)

  const confirmed = await ok('artifact.confirm', { subject: settled, note: 'labelled set checked', date: '2026-11-17' })
  const envelope = shown(confirmed.confirmation)
  assert.equal(envelope.kind, 'confirmation')
  assert.deepEqual(envelope.content, { subject: settled, by: 'operator', date: '2026-11-17', note: 'labelled set checked' })
  assert.equal((await call('artifact.confirm', { subject: `sha256:${'0'.repeat(64)}`, note: 'x' })).failed, true, 'an unknown Artifact is refused')

  assert.equal(shown((await ok('artifact.confirm', { subject: plain, note: 'second' })).confirmation).kind, 'confirmation')

  // The unsettled Intent is not counted; the confirmation dated 2026-11-17 and the one made now are.
  assert.deepEqual(headline(), {
    itemsMerged: 0,
    parts: { intentsSettled: 1, confirmations: 2, releases: 0, humanTouches: 0 },
    operatorActs: 3,
    itemsPerAct: 0,
    releasesByCaller: 0,
  })
  const before = JSON.parse(cli.run(['work', 'report', '--since', '2000-01-01', '--until', '2001-01-01']).stdout).headline
  assert.equal(before.operatorActs, 0, 'acts outside the range are not counted')
})

test('through a real Host, work report counts a release whose merge commit carries the trailer Released-By: caller as releasesByCaller', async () => {
  await cli.stop()
  const project = realpathSync(mkdtempSync(join(home, 'repo-')))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '--quiet', '-b', 'main')
  writeFileSync(join(project, 'a'), '1')
  git('add', '.')
  git('commit', '--quiet', '-m', 'base')
  git('checkout', '--quiet', '-b', 'dev')
  const release = (name: string, message: string) => {
    git('checkout', '--quiet', 'dev')
    writeFileSync(join(project, name), name)
    git('add', '.')
    git('commit', '--quiet', '-m', name)
    git('checkout', '--quiet', 'main')
    git('merge', '--quiet', '--no-ff', '-m', message, 'dev')
  }
  release('one', 'Release one\n\nReleased-By: caller')
  release('two', 'Release two\n\nThe marker is\nReleased-By: caller\nbut here it is prose, not a trailer.\n\nMore prose.')
  const db = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  const work = mergedWork('work:rel', { item: { id: 'rel-1', repository: project } })
  db.prepare('INSERT OR REPLACE INTO u_system_work_work (key, value) VALUES (?, ?)').run(work.id, JSON.stringify(work))
  db.close()
  await cli.start()
  const report = headline()
  assert.equal(report.releasesByCaller, 1)
  assert.equal(report.parts.releases, 1, 'the release that only mentions the marker in prose is the operator’s')
})
