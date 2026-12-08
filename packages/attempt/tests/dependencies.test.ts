/**
 * Item sysfix-6: a sandboxed Attempt starts with the base's built `node_modules`, from a cache keyed by the base's lockfile hash,
 * filled once outside the Sandbox. The install is a counting stand-in that builds a pnpm-shaped tree.
 */
import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { makeRepo } from '../../testing/support/repo.ts'
import { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, snapshot, taskSchema, type WorkerRequest } from '@system/work'
import { sandboxPolicy, attemptPolicy } from '../src/index.ts'
import { cleanup, prepare } from '../src/index.ts'

const root = mkdtempSync(join(tmpdir(), 'system-deps-'))
after(() => rmSync(root, { recursive: true, force: true }))

function repo(lock: string): string {
  return makeRepo({
    tmp: root,
    files: {
      'pnpm-lock.yaml': lock,
      '.gitignore': 'node_modules/\n',
      'packages/a/package.json': '{"name":"@s/a"}',
      'packages/b/package.json': '{"name":"@s/b"}',
    },
  }).dir
}

let installs = 0
/** What `pnpm install` leaves: a store in the root, a link to it, a workspace link to the sibling package, a `.bin` shim. */
async function install(dir: string): Promise<void> {
  installs++
  mkdirSync(join(dir, 'node_modules', '.pnpm', 'left-pad@1', 'node_modules', 'left-pad'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', '.pnpm', 'left-pad@1', 'node_modules', 'left-pad', 'index.js'), 'built')
  mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', '.bin', 'tool'), '#!/bin/sh\n')
  symlinkSync('.pnpm/left-pad@1/node_modules/left-pad', join(dir, 'node_modules', 'left-pad'))
  mkdirSync(join(dir, 'packages', 'a', 'node_modules', '@s'), { recursive: true })
  symlinkSync('../../../b', join(dir, 'packages', 'a', 'node_modules', '@s', 'b'))
  symlinkSync('../../../node_modules/.pnpm/left-pad@1/node_modules/left-pad', join(dir, 'packages', 'a', 'node_modules', 'left-pad'))
}

async function attempt(repository: string, name: string, cache: string) {
  const { artifacts } = memoryArtifacts({ ...TASK_KIND, content: taskSchema }, { ...GIT_TREE_KIND, content: gitTreeSchema })
  const producer = { type: 'operator' as const, ref: 'tester' }
  const base = (await artifacts.put({ ...GIT_TREE_KIND, content: await snapshot(repository), classification: 'local-private', producer })).id
  const task = (await artifacts.put({ ...TASK_KIND, content: { instructions: 'x', base }, inputs: [base], classification: 'local-private', producer })).id
  const req: WorkerRequest = {
    workId: 'work:t',
    attemptId: `attempt:${name}`,
    stepId: 'implement',
    capabilities: ['repo.write'],
    inputs: { task },
    outputs: ['change'],
    signal: new AbortController().signal,
  }
  return prepare(artifacts, req, join(root, name), { cache, install })
}

test('two Attempts on one base install no package the second time; their worktrees link the built node_modules, workspace links stay in the worktree', async () => {
  installs = 0
  const cache = join(root, 'cache')
  const repository = repo('lock: 1\n')
  const first = await attempt(repository, 'one', cache)
  const second = await attempt(repository, 'two', cache)
  try {
    assert.equal(installs, 1, 'the second Attempt installs nothing')
    for (const ws of [first, second]) {
      assert.equal(readFileSync(join(ws.work, 'node_modules', 'left-pad', 'index.js'), 'utf8'), 'built')
      assert.equal(readFileSync(join(ws.work, 'packages', 'a', 'node_modules', 'left-pad', 'index.js'), 'utf8'), 'built')
      assert.ok(existsSync(join(ws.work, 'node_modules', '.bin', 'tool')))
      // A workspace link resolves to the worktree's own source, not the cache's copy.
      assert.equal(realpathSync(join(ws.work, 'packages', 'a', 'node_modules', '@s', 'b')), realpathSync(join(ws.work, 'packages', 'b')))
      assert.ok(lstatSync(join(ws.work, 'node_modules')).isDirectory() && !lstatSync(join(ws.work, 'node_modules')).isSymbolicLink())
      assert.ok(ws.dependencies?.startsWith(cache))
    }
    // A change of the lockfile is a new cache entry.
    await attempt(repo('lock: 2\n'), 'three', cache)
    assert.equal(installs, 2)
  } finally {
    await cleanup(first)
    await cleanup(second)
  }
})

test('the Sandbox policy mounts the cache read-only', () => {
  const ws = {
    root: '/h/.dsh/system/attempts/a',
    work: '/h/.dsh/system/attempts/a/work',
    home: '/nonexistent-home-of-attempt',
    dependencies: '/h/.dsh/system/node-modules-cache/k/tree',
  } as never
  const policy = attemptPolicy(
    ws,
    { state: '/h/.dsh/system', command: '/bin/true', env: { PATH: '' }, writesRepository: true, release: undefined },
    { home: () => '/h', gitCommonDir: () => undefined, gitHelpers: () => [], release: () => undefined },
  )
  assert.ok(policy.readOnlyRoots.includes('/h/.dsh/system/node-modules-cache/k'))
  assert.equal(typeof sandboxPolicy, 'function')
})
