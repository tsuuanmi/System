/**
 * The two client routes give the same answers and errors. Both are driven as the child processes a caller starts: the
 * MCP server and the command line, against one stand-in Host on a real socket.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError, perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { connect } from '../../mcp/tests/support/client.ts'

const ENTRY = join(import.meta.dirname, '..', 'bin', 'system.ts')
const SHA = 'a'.repeat(40)
/** Options of Node that make the 30 s a client waits for an answer 5 s in one process, so that a late answer is soon late. The message still names 30 s. */
const HURRIED = [
  '--import',
  'data:text/javascript,const set = setTimeout; globalThis.setTimeout = (act, ms, ...more) => set(act, ms === 30000 ? 5000 : ms, ...more)',
]

let late = 0
const handlers = {
  // `hang` is a Host that does not answer in time.
  'work.submit': ({ task }) =>
    task.title === 'hang'
      ? (late++, new Promise(() => {}))
      : { work: String(task.title), status: 'running', base: { repository: '/r', commit: SHA, tree: SHA }, key: 'k', duplicate: false },
  'work.show': ({ work }) => {
    throw new ApiError('not_found', `this Host holds no Work ${work}`)
  },
  'work.publish': () => {
    throw new ApiError('refused', 'no passed candidate')
  },
  'work.list': ({ limit }) => ({
    works: [{ id: 'w-1', status: 'running', title: `A title, asked ${limit}`, admittedAt: '2026-12-01T00:00:00.000Z' }],
    next: 'w-1',
  }),
  'worker.list': () => {
    throw new Error('a row broke:\n  in two lines')
  },
  'artifact.read': ({ artifact, offset }) => ({ id: artifact, kind: 'text', bytes: 9, offset, text: 'text', more: false }),
} as Partial<Handlers> as Handlers

async function temporaryHome(t: TestContext): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), 'system-sync-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}

function system(home: string, args: string[], stdin = '', node: string[] = []): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...node, ENTRY, ...args], { env: { PATH: process.env.PATH, SYSTEM_HOME: home }, stdio: 'pipe' })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
    child.stdin.end(stdin)
  })
}

test('the same call gives the same answer through both routes, and a failed one the same error code and message', { timeout: 300_000 }, async (t) => {
  const home = await temporaryHome(t)
  const served = await serve(socketPath(home), (name, params) => perform(handlers, name, params))
  t.after(() => served.close())
  const client = await connect(t, home)

  const answers: [string, object, string[], string?][] = [
    ['work_submit', { task: { title: 'w-2' } }, ['work', 'submit', '--task', '-'], 'title: w-2\n'],
    ['work_list', {}, ['work', 'list']],
    ['work_list', { limit: 3, after: 'w-9' }, ['work', 'list', '--limit', '3', '--after', 'w-9']],
    ['artifact_read', { artifact: 'a', offset: 5 }, ['artifact', 'read', '--artifact', 'a', '--offset', '5']],
  ]
  for (const [tool, args, argv, stdin] of answers) {
    const [mcp, cli] = await Promise.all([client.call(tool, args), system(home, argv, stdin)])
    assert.equal(cli.status, 0, cli.stderr)
    assert.equal(mcp.isError, undefined, JSON.stringify(mcp.content))
    assert.deepEqual(mcp.structuredContent, JSON.parse(cli.stdout), tool)
    assert.equal(`${mcp.content[0].text}\n`, cli.stdout, tool)
  }

  const failsAlike = async (code: string, tool: string, args: object, argv: string[], at = client, from = home, stdin = '', node: string[] = []) => {
    // Longer than two answers that are late, so that a call sent again is counted below.
    const [mcp, cli] = await Promise.all([at.call(tool, args, 120_000), system(from, argv, stdin, node)])
    assert.equal(mcp.isError, true, `${tool}: ${JSON.stringify(mcp)}`)
    // The command line says `not connected` in words and exits 3; every other code starts its one line.
    const [status, start] = code === 'not_connected' ? [3, 'not connected: '] : [1, `${code}: `]
    assert.equal(cli.status, status, cli.stderr)
    assert.equal(cli.stdout, '')
    assert.match(cli.stderr, new RegExp(`^${start}\\S`))
    // A late submit names the time it was sent, which each route has of its own.
    const [ofMcp, ofCli] = [`${mcp.content[0].text.split('\n')[0]}\n`, cli.stderr].map((line) => line.replace(/ since \S+Z /, ' '))
    assert.equal(ofMcp, ofCli, tool)
    assert.equal(mcp._meta?.['system/errorCode'], code, tool)
  }
  const nowhere = await temporaryHome(t)
  await Promise.all([
    failsAlike('not_found', 'work_show', { work: 'w-0' }, ['work', 'show', '--work', 'w-0']),
    failsAlike('refused', 'work_publish', { work: 'w-0' }, ['work', 'publish', '--work', 'w-0']),
    failsAlike('invalid_params', 'artifact_read', {}, ['artifact', 'read']),
    failsAlike('invalid_params', 'work_list', { limit: 0 }, ['work', 'list', '--limit', '0']),
    failsAlike('internal', 'worker_list', {}, ['worker', 'list']),
    connect(t, home, [], HURRIED).then((hurried) =>
      failsAlike('not_answering', 'work_submit', { task: { title: 'hang' } }, ['work', 'submit', '--task', '-'], hurried, home, 'title: hang\n', HURRIED),
    ),
    connect(t, nowhere).then((alone) => failsAlike('not_connected', 'work_show', { work: 'w-0' }, ['work', 'show', '--work', 'w-0'], alone, nowhere)),
  ])
  assert.equal(late, 2, 'each route sends a work.submit once, also when its answer is late')
})
