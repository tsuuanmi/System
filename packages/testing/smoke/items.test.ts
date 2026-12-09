/**
 * Items as files through a real Host and a real `system mcp` (ADR-0033 decisions 4 and 5, Item itemf-5): `item.new`
 * and `item.update` write `.system/items/<id>.yaml` into the checkout, and `item.release` ends a Claim.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { parse } from 'yaml'
import { Client } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import { StdioClientTransport } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js'
import { entryOf, repo, systemCli } from '../support/cli.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-items', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
let project = ''

/** One MCP tool call through a short-lived `system mcp`: the text of its result and whether it is an error. */
async function tool(call: (client: Client) => Promise<unknown>): Promise<{ isError: boolean; text: string }> {
  const client = new Client({ name: 'items', version: '0' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string> }))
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
