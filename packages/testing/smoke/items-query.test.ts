/**
 * `items.query` through a real Host (ADR-0033 decisions 3 and 5, Item itemf-6): Items as files, their Works, the totals, and the `stale`
 * flag of a todo Item whose Anchor no longer holds at the integration tip. Called as the MCP tool of the operation, through a real `system mcp`.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { stringify } from 'yaml'
import { Client } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import { StdioClientTransport } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js'
import { entryOf, repo, systemCli } from '../support/cli.ts'
import { mergedWork } from '../support/records.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-items-query', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
let project = ''

interface Queried {
  items: { id: string; state: string; stale?: boolean; staleReason?: string[]; works: { id: string; status: string }[]; idleClaim?: boolean }[]
  totals: {
    items: { done: number; doing: number; todo: number; stale: number }
    works: { ended: number; accepted: number; successRate: number | string; costUsd: number | string }
  }
}

async function query(args: Record<string, unknown>): Promise<Queried> {
  const client = new Client({ name: 'items-query', version: '0' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entryOf(repo), 'mcp'], env: cli.env as Record<string, string> }))
  try {
    const result = (await client.callTool({ name: 'items.query', arguments: { repository: project, ...args } })) as {
      isError?: boolean
      content: { text: string }[]
    }
    assert.equal(result.isError === true, false, result.content[0]!.text)
    return JSON.parse(result.content[0]!.text) as Queried
  } finally {
    await client.close()
  }
}

const file = (id: string, excerpt: string) =>
  stringify({
    id,
    title: `Item ${id}`,
    goal: `Carry out ${id}.`,
    anchors: [{ path: 'README.md', excerpt }],
    files: [{ path: 'README.md', why: 'the greeting' }],
    tests: [{ path: 'greet.test.ts', name: 'greets' }],
    entryNone: 'a data file',
    doneWhen: [{ text: 'it greets' }],
  })

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  await cli.start()
  await cli.stop()
  project = realpathSync(mkdtempSync(join(home, 'repo-')))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(project, 'README.md'), 'hello world\nsecond line\n')
  mkdirSync(join(project, '.system', 'items'), { recursive: true })
  writeFileSync(join(project, '.system', 'items', 'q-1.yaml'), file('q-1', 'hello world'))
  writeFileSync(join(project, '.system', 'items', 'q-2.yaml'), file('q-2', 'second line'))
  git('add', '.')
  git('commit', '--quiet', '-m', 'items')
  // q-1 has a Work that succeeded (merged); q-2's Anchor is changed on dev afterwards.
  const db = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  const work = mergedWork('work:q1', { item: { id: 'q-1', repository: project } })
  db.prepare('INSERT OR REPLACE INTO u_system_work_work (key, value) VALUES (?, ?)').run(work.id, JSON.stringify(work))
  db.close()
  writeFileSync(join(project, 'README.md'), 'hello world\nchanged line\n')
  git('commit', '--quiet', '-am', 'change the anchor')
  await cli.start()
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('itemf-6: items.query counts one Item done and one stale, and gives the success rate of the Works', async () => {
  const result = await query({})
  assert.deepEqual(result.totals.items, { done: 1, doing: 0, todo: 1, stale: 1 })
  assert.equal(result.totals.works.ended, 1)
  assert.equal(result.totals.works.accepted, 1)
  assert.equal(result.totals.works.successRate, 1)
  const q1 = result.items.find((i) => i.id === 'q-1')!
  const q2 = result.items.find((i) => i.id === 'q-2')!
  assert.equal(q1.state, 'done')
  assert.deepEqual(
    q1.works.map((w) => w.id),
    ['work:q1'],
  )
  assert.equal(q2.state, 'todo')
  assert.equal(q2.stale, true)
  assert.match(q2.staleReason!.join(' '), /second line/)
  assert.equal(q1.stale, undefined, 'a done Item is not stale')
})

test('itemf-6: items.query filters by state, and `status` shows the stale flag', async () => {
  const todo = await query({ state: 'todo' })
  assert.deepEqual(
    todo.items.map((i) => i.id),
    ['q-2'],
  )
  const status = cli.run(['status', '--repo', project])
  assert.match(status.stdout, /q-2.*todo.*stale/)
  assert.doesNotMatch(status.stdout, /q-1.*stale/)
})
