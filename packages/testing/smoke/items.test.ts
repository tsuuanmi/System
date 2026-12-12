/**
 * Items as files through a real Host and a real `system mcp` (ADR-0033 decisions 4 and 5, Item itemf-5): `item.new`
 * and `item.update` write `.system/items/<id>.yaml` into the checkout, and `item.release` ends a Claim.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { parse } from 'yaml'
import { connectMcp, type McpClient } from '../support/mcp.ts'
import { entryOf, repo, systemCli } from '../support/cli.ts'
import { gitIn } from '../support/repo.ts'
import { mergedWork } from '../support/records.ts'

const cli = systemCli('system-items', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
let project = ''

/** One MCP tool call through a short-lived `system mcp`: the text of its result and whether it is an error. */
async function tool(call: (client: McpClient) => Promise<unknown>): Promise<{ isError: boolean; text: string }> {
  const { client } = await connectMcp({ args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string>, name: 'items' })
  try {
    const result = (await call(client)) as { isError?: boolean; content: { text: string }[] }
    return { isError: result.isError === true, text: result.content[0]!.text }
  } finally {
    await client.close()
  }
}
type Args = Record<string, unknown>
const itemNew = (arguments_: Args) => tool((c) => c.callTool({ name: 'item.new', arguments: arguments_ }))
const itemUpdate = (arguments_: Args) => tool((c) => c.callTool({ name: 'item.update', arguments: arguments_ }))
const itemClaim = (arguments_: Args) => tool((c) => c.callTool({ name: 'item.claim', arguments: arguments_ }))
const itemRelease = (arguments_: Args) => tool((c) => c.callTool({ name: 'item.release', arguments: arguments_ }))
const done = (r: { isError: boolean; text: string }) => {
  assert.equal(r.isError, false, r.text)
  return JSON.parse(r.text) as Record<string, unknown>
}

const item = (over: Record<string, unknown> = {}) => ({
  id: 'w-1',
  title: 'Write the greeting',
  goal: 'The greeting says hello.',
  anchors: [{ path: 'README.md', excerpt: 'hello world' }],
  files: [{ path: 'README.md', why: 'holds the greeting' }],
  tests: [{ path: 'greet.test.ts', name: 'greets' }],
  entryNone: 'a data file',
  doneWhen: [{ text: 'it greets' }],
  ...over,
})

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  await cli.start()
  project = realpathSync(mkdtempSync(join(home, 'repo-')))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(project, 'README.md'), 'hello world\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('itemf-5: item.new writes a valid file, refuses a bad one by field and an existing ID; item.update replaces it', async () => {
  const made = done(await itemNew({ repository: project, item: item() }))
  const file = join(project, '.system', 'items', 'w-1.yaml')
  assert.equal(made.path, '.system/items/w-1.yaml')
  assert.equal(readFileSync(file, 'utf8'), made.yaml)
  assert.equal((parse(made.yaml as string) as { title: string }).title, 'Write the greeting')

  const bad = await itemNew({ repository: project, item: item({ id: 'w-2', goal: '' }) })
  assert.equal(bad.isError, true)
  assert.match(bad.text, /goal/)
  assert.equal(existsSync(join(project, '.system', 'items', 'w-2.yaml')), false)

  const anchor = await itemNew({ repository: project, item: item({ id: 'w-3', anchors: [{ path: 'README.md', excerpt: 'absent text' }] }) })
  assert.equal(anchor.isError, true)
  assert.match(anchor.text, /absent text/)

  const again = await itemNew({ repository: project, item: item() })
  assert.equal(again.isError, true)
  assert.match(again.text, /w-1.*exists/i)

  const updated = done(await itemUpdate({ repository: project, item: item({ title: 'A new title' }) }))
  assert.match(readFileSync(file, 'utf8'), /A new title/)
  assert.equal(updated.path, '.system/items/w-1.yaml')
  const missing = await itemUpdate({ repository: project, item: item({ id: 'w-9' }) })
  assert.equal(missing.isError, true)
})

test('itemf-5: a claim then item.release leaves the Item todo and a second release is refused', async () => {
  const git = (...args: string[]) => gitIn(project, args)
  git('add', '.')
  git('commit', '--quiet', '-m', 'item w-1')
  done(await itemClaim({ repository: project, item: 'w-1' }))
  const claimed = JSON.parse(cli.run(['status', '--repo', project, '--item', 'w-1', '--json']).stdout) as { items: { state: string }[] }
  assert.equal(claimed.items[0]!.state, 'doing')
  done(await itemRelease({ repository: project, item: 'w-1' }))
  const released = JSON.parse(cli.run(['status', '--repo', project, '--item', 'w-1', '--json']).stdout) as { items: { state: string }[] }
  assert.equal(released.items[0]!.state, 'todo')
  const none = await itemRelease({ repository: project, item: 'w-1' })
  assert.equal(none.isError, true)
})

const noId = () => {
  const { id: _id, ...rest } = item()
  return rest
}
const itemsDir = () => join(project, '.system', 'items')

test("i-1: item.new without an id gives i-1, then i-2; a deleted uncommitted file's ID is not given again; two calls at once get different IDs", async () => {
  const first = done(await itemNew({ repository: project, item: noId() }))
  assert.equal(first.id, 'i-1')
  assert.equal(first.path, '.system/items/i-1.yaml')
  assert.equal((parse(readFileSync(join(itemsDir(), 'i-1.yaml'), 'utf8')) as { id: string }).id, 'i-1')
  const second = done(await itemNew({ repository: project, item: noId() }))
  assert.equal(second.id, 'i-2')
  rmSync(join(itemsDir(), 'i-2.yaml'))
  assert.equal(done(await itemNew({ repository: project, item: noId() })).id, 'i-3')
  const both = await Promise.all([itemNew({ repository: project, item: noId() }), itemNew({ repository: project, item: noId() })])
  const ids = both.map((r) => done(r).id)
  assert.equal(new Set(ids).size, 2)
  for (const id of ids) assert.match(id as string, /^i-[0-9]+$/)
  assert.equal((await itemUpdate({ repository: project, item: noId() })).isError, true)
})

test('i-1: item.new with an id is as before, and a hand-picked i-<n> raises the count', async () => {
  assert.equal(done(await itemNew({ repository: project, item: item({ id: 'lockkind-5' }) })).id, 'lockkind-5')
  assert.equal(done(await itemNew({ repository: project, item: item({ id: 'i-20' }) })).id, 'i-20')
  const again = await itemNew({ repository: project, item: item({ id: 'i-20' }) })
  assert.equal(again.isError, true)
  assert.match(again.text, /i-20.*exists/i)
  assert.equal(done(await itemNew({ repository: project, item: noId() })).id, 'i-21')
})

test('i-2: item.new warns naming a todo Item that shares a file, not a done one nor one it comes after, and still writes the file', async () => {
  const files = (...paths: string[]) => paths.map((path) => ({ path, why: 'edited', new: true }))
  const base = noId()
  const other = done(await itemNew({ repository: project, item: { ...base, files: files('src/a.ts', 'src/z.ts') } }))
  const otherId = other.id as string
  assert.deepEqual(other.warnings, [])

  const made = done(await itemNew({ repository: project, item: { ...base, files: files('./src/a.ts') } }))
  const warnings = made.warnings as string[]
  assert.equal(warnings.length, 1)
  assert.ok(warnings[0]!.includes(otherId) && warnings[0]!.includes('src/a.ts'), warnings[0])
  assert.equal(existsSync(join(itemsDir(), `${made.id}.yaml`)), true)

  const after = done(await itemNew({ repository: project, item: { ...base, files: files('src/z.ts'), after: [otherId] } }))
  assert.deepEqual(after.warnings, [])
  assert.deepEqual((parse(after.yaml as string) as { after: string[] }).after, [otherId])

  const none = done(await itemNew({ repository: project, item: { ...base, files: files('src/other.ts') } }))
  assert.deepEqual(none.warnings, [])

  const updated = done(await itemUpdate({ repository: project, item: { ...base, id: made.id, files: files('src/a.ts') } }))
  assert.equal((updated.warnings as string[]).length, 1)
  assert.ok((updated.warnings as string[])[0]!.includes(otherId))
})

test('item.new can write the first real Item when .system/items/ is absent', async () => {
  const fresh = realpathSync(mkdtempSync(join(home, 'fresh-')))
  const git = (...args: string[]) => gitIn(fresh, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(fresh, 'README.md'), 'hello world\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
  assert.equal(existsSync(join(fresh, '.system')), false)
  const made = done(await itemNew({ repository: fresh, item: item() }))
  assert.equal(made.id, 'w-1')
  assert.equal(existsSync(join(fresh, '.system', 'items', 'w-1.yaml')), true)
  const auto = done(await itemNew({ repository: fresh, item: (({ id: _id, ...rest }) => rest)(item()) }))
  assert.equal(auto.id, 'i-1')
})

test('through a real Host, item.new does not warn about an Item that shares a file and was done by a merged Work, and still warns about one that is todo', async () => {
  const repoDir = realpathSync(mkdtempSync(join(home, 'overlap-')))
  const git = (...args: string[]) => gitIn(repoDir, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(repoDir, 'README.md'), 'hello world\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
  const files = (...paths: string[]) => paths.map((path) => ({ path, why: 'edited', new: true }))
  for (const id of ['a-1', 'b-1']) done(await itemNew({ repository: repoDir, item: item({ id, files: files('src/shared.ts') }) }))
  git('add', '.')
  git('commit', '--quiet', '-m', 'items')
  // a-1 is done by a merged Work, not by a mark in its file: the Host is stopped while the record is written.
  await cli.stop()
  const db = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  const merged = mergedWork('work:a1', { item: { id: 'a-1', repository: repoDir } })
  db.prepare('INSERT OR REPLACE INTO u_system_work_work (key, value) VALUES (?, ?)').run(merged.id, JSON.stringify(merged))
  db.close()
  await cli.start()
  const made = done(await itemNew({ repository: repoDir, item: item({ id: 'c-1', files: files('src/shared.ts') }) }))
  const warnings = made.warnings as string[]
  assert.equal(warnings.length, 1, warnings.join('\n'))
  assert.ok(warnings[0]!.includes('b-1') && !warnings[0]!.includes('a-1'), warnings[0])
})
