/** A caller's view of `dev` is fresh: `task.new` and `status` fetch `origin dev` (temporary repositories with a bare origin). */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { Artifacts } from '@system/artifacts'
import { git, makeRepo } from '../../testing/support/repo.ts'
import { memoryBlobStore, memoryRecordTable } from '../../testing/support/memory.ts'
import { readStatus } from '../src/gate.ts'
import { WorkService } from '../src/index.ts'
import { ITEM_KIND, itemSchema } from '../src/item.ts'
import { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, taskSchema } from '../src/kinds.ts'

const caller = { type: 'human', operatorId: 'tan' } as const
/** An Item file, `.system/items/<id>.yaml`, as the files of a commit. */
const itemFile = (id: string, title: string, branch?: string): Record<string, string> => ({
  [`.system/items/${id}.yaml`]: [
    `id: ${id}`,
    `title: ${title}`,
    `goal: Carry out ${id}`,
    'anchors:',
    '  - path: src/a.ts',
    '    excerpt: export const a = 1',
    'files: []',
    'tests: []',
    'entryNone: unit only',
    'doneWhen: []',
    ...(branch ? [`branch: ${branch}`] : []),
    '',
  ].join('\n'),
})
const ITEMS_V1 = { 'src/a.ts': 'export const a = 1\n', ...itemFile('a-1', 'First') }
const ITEMS_V2 = { ...ITEMS_V1, ...itemFile('a-2', 'Second') }

/** A bare origin with `dev`, a clone `local` of it, and a second clone `other` that can push to it. */
function setup() {
  const seed = makeRepo({ branch: 'dev', remote: true, files: ITEMS_V1 })
  const local = seed.clone('local').dir
  const other = seed.clone('other').dir
  /** A commit lands on the origin (pushed from `other`); returns its ID. */
  const land = (files: Record<string, string> = ITEMS_V2) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(other, path, '..'), { recursive: true })
      writeFileSync(join(other, path), text)
    }
    git(other, 'add', '.')
    git(other, 'commit', '-qm', 'two')
    git(other, 'push', '-q', 'origin', 'dev')
    return git(other, 'rev-parse', 'HEAD')
  }
  return { root: seed.root, origin: seed.origin!, local, other, land, cleanup: seed.cleanup }
}

function service() {
  const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
  artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
  artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
  artifacts.registerKind({ ...ITEM_KIND, content: itemSchema })
  return new WorkService(undefined as never, artifacts, undefined as never)
}

test('task.new with dev behind origin/dev is refused, naming both commits; equal, it is admitted', async () => {
  const s = setup()
  try {
    const stale = git(s.local, 'rev-parse', 'dev')
    const landed = s.land()
    // The local origin/dev still says `stale`: only a fetch shows the commit.
    await assert.rejects(service().newTask('x', s.local, 'dev', caller), (e: Error) => {
      assert.ok(e.message.includes(stale.slice(0, 12)), e.message)
      assert.ok(e.message.includes(landed.slice(0, 12)), e.message)
      assert.match(e.message, /origin\/dev/)
      return true
    })
    // A commit is taken as given.
    assert.equal((await service().newTask('x', s.local, stale, caller)).note, undefined)
    git(s.local, 'merge', '-q', '--ff-only', 'origin/dev')
    const equal = await service().newTask('x', s.local, 'dev', caller)
    assert.ok(equal.task)
    assert.equal(equal.note, undefined)
  } finally {
    s.cleanup()
  }
})

test('task.new goes on when the fetch fails, and says so in its result', async () => {
  const s = setup()
  try {
    git(s.local, 'remote', 'set-url', 'origin', join(s.root, 'missing.git'))
    const made = await service().newTask('x', s.local, 'dev', caller)
    assert.ok(made.task)
    assert.match(made.note!, /fetch of origin dev failed/)
  } finally {
    s.cleanup()
  }
})

test('task.new in a repository with no origin is as before', async () => {
  const s = setup()
  try {
    git(s.local, 'remote', 'remove', 'origin')
    const made = await service().newTask('x', s.local, 'dev', caller)
    assert.equal(made.note, undefined)
  } finally {
    s.cleanup()
  }
})

test('status shows a commit that landed on the origin after the fetch, and fetches again only when the last fetch is old', async () => {
  const s = setup()
  try {
    s.land()
    const first = await readStatus(s.local)
    assert.deepEqual(
      first.items.map((i) => i.id),
      ['a-1', 'a-2'],
    )
    assert.match(first.note, /^read origin\/dev \(.*fetched/)
    assert.doesNotMatch(first.note, /not fetched/)

    const landed = s.land({ ...ITEMS_V2, ...itemFile('a-3', 'Third') })
    const recent = await readStatus(s.local)
    assert.deepEqual(
      recent.items.map((i) => i.id),
      ['a-1', 'a-2'],
      'a fetch a moment ago is not repeated',
    )
    const old = await readStatus(s.local, { fetchAfterMs: 0 })
    assert.equal(old.commit, landed)
    assert.deepEqual(
      old.items.map((i) => i.id),
      ['a-1', 'a-2', 'a-3'],
    )
  } finally {
    s.cleanup()
  }
})

test('status whose fetch fails reads the ref it has and says the fetch failed', async () => {
  const s = setup()
  try {
    git(s.local, 'remote', 'set-url', 'origin', join(s.root, 'missing.git'))
    const read = await readStatus(s.local)
    assert.equal(read.ref, 'origin/dev')
    assert.match(read.note, /^read origin\/dev \(.*fetch failed/)
  } finally {
    s.cleanup()
  }
})

test('the DNA incident: dev 22 commits behind origin/dev is refused by task.new, and status and task.new (origin/dev) read the same commit', async () => {
  const s = setup()
  try {
    const stale = git(s.local, 'rev-parse', 'dev')
    let tip = ''
    for (let n = 0; n < 22; n++) tip = s.land({ ...ITEMS_V2, ...itemFile(`c-${n}`, `Commit ${n}`) })
    await assert.rejects(
      service().newTask('x', s.local, 'dev', caller),
      (e: Error) => e.message.includes(stale.slice(0, 12)) && e.message.includes(tip.slice(0, 12)) && /use origin\/dev/.test(e.message),
    )
    const status = await readStatus(s.local, { fetchAfterMs: 0 })
    const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
    artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
    artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
    artifacts.registerKind({ ...ITEM_KIND, content: itemSchema })
    const made = await new WorkService(undefined as never, artifacts, undefined as never).newTask('x', s.local, 'origin/dev', caller)
    const got = artifacts.get(made.base!)
    assert.equal(got.state, 'stored')
    const base = (got as { envelope: { content: unknown } }).envelope.content as { commit: string }
    assert.equal(status.commit, tip)
    assert.equal(base.commit, status.commit)
  } finally {
    s.cleanup()
  }
})

test("b684f18 broke `system update`: status's fetch must reach the same origin as the afterInstall `git fetch origin dev:refs/remotes/origin/dev` (ssh settings kept), which then still succeeds", async () => {
  const s = setup()
  const standIn = join(s.root, 'ssh.sh')
  // A stand-in for ssh as packages/install/bin/upgrade-rehearsal.mjs has it: `git@github.com:...` reaches the local bare origin.
  writeFileSync(standIn, `#!/bin/sh\ncmd=$(printf '%s' "$2" | sed "s|'[^']*'|'${s.origin}'|")\nexec /bin/sh -c "$cmd"\n`, { mode: 0o755 })
  const saved = { ssh: process.env.GIT_SSH_COMMAND, variant: process.env.GIT_SSH_VARIANT }
  try {
    git(s.local, 'remote', 'set-url', 'origin', 'git@github.com:tsuuanmi/System.git')
    git(s.local, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main') // an install repository fetches only main
    process.env.GIT_SSH_COMMAND = standIn
    process.env.GIT_SSH_VARIANT = 'simple'
    const landed = s.land()
    const read = await readStatus(s.local, { fetchAfterMs: 0 })
    assert.equal(read.commit, landed, read.note)
    git(s.local, 'fetch', '-q', 'origin', 'dev:refs/remotes/origin/dev') // not forced: it must not find origin/dev diverged
    assert.equal(git(s.local, 'rev-parse', 'origin/dev'), landed)
  } finally {
    for (const [key, value] of [
      ['GIT_SSH_COMMAND', saved.ssh],
      ['GIT_SSH_VARIANT', saved.variant],
    ] as const) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    s.cleanup()
  }
})

test("task.new with origin/dev reads the origin, not the clone's stale refs/remotes/origin/dev", async () => {
  const s = setup()
  try {
    const landed = s.land()
    const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
    artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
    artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
    artifacts.registerKind({ ...ITEM_KIND, content: itemSchema })
    const made = await new WorkService(undefined as never, artifacts, undefined as never).newTask('x', s.local, 'origin/dev', caller)
    assert.equal(made.note, undefined)
    const got = artifacts.get(made.base!) as { envelope: { content: { commit: string } } }
    assert.equal(got.envelope.content.commit, landed)
    assert.equal(git(s.local, 'rev-parse', 'refs/remotes/origin/dev'), landed)
  } finally {
    s.cleanup()
  }
})

test('task.new with origin/dev goes on with a note when the fetch fails', async () => {
  const s = setup()
  try {
    git(s.local, 'remote', 'set-url', 'origin', join(s.root, 'missing.git'))
    const made = await service().newTask('x', s.local, 'origin/dev', caller)
    assert.ok(made.base)
    assert.match(made.note ?? '', /fetch of origin dev failed/)
  } finally {
    s.cleanup()
  }
})

test('ckt-7: task.new for an Item with (branch: m/<name>) creates the branch from origin/dev when it is missing, takes the base from it and records it in the Task', async () => {
  const s = setup()
  try {
    s.land(itemFile('a-1', 'First', 'm/demo'))
    const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
    artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
    artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
    artifacts.registerKind({ ...ITEM_KIND, content: itemSchema })
    const work = new WorkService(undefined as never, artifacts, undefined as never)
    const dev = git(s.origin, 'rev-parse', 'dev')
    const made = await work.newTask('x', s.local, 'origin/dev', caller, [], 'a-1')
    assert.equal(git(s.origin, 'rev-parse', 'refs/heads/m/demo'), dev, 'created from dev on the origin')
    const task = (artifacts.get(made.task) as { envelope: { content: { branch?: string } } }).envelope.content
    assert.equal(task.branch, 'm/demo')
    assert.equal((artifacts.get(made.base!) as { envelope: { content: { commit: string } } }).envelope.content.commit, dev)
    // A commit on the milestone branch is the next Task's base, and dev stays where it was.
    git(s.other, 'fetch', '-q', 'origin')
    git(s.other, 'switch', '-q', '-c', 'm/demo', 'origin/m/demo')
    writeFileSync(join(s.other, 'f.txt'), 'x')
    git(s.other, 'add', '.')
    git(s.other, 'commit', '-qm', 'on demo')
    git(s.other, 'push', '-q', 'origin', 'm/demo')
    const again = await work.newTask('x', s.local, 'origin/dev', caller, [], 'a-1')
    assert.equal((artifacts.get(again.base!) as { envelope: { content: { commit: string } } }).envelope.content.commit, git(s.other, 'rev-parse', 'HEAD'))
    assert.equal(git(s.origin, 'rev-parse', 'refs/heads/dev'), dev)
  } finally {
    s.cleanup()
  }
})

test('tmo-2: task.new creates a Batch branch on an origin whose push takes 7 s (every git call has its own bound; none shares one budget of a few seconds)', async () => {
  const s = setup()
  try {
    s.land(itemFile('a-1', 'First', 'm/demo'))
    // git's template may be hidden (the Sandbox hides the home of a git built there), so hooks/ is made here.
    mkdirSync(join(s.origin, 'hooks'), { recursive: true })
    const hook = join(s.origin, 'hooks', 'pre-receive')
    writeFileSync(hook, '#!/bin/sh\nsleep 7\n')
    chmodSync(hook, 0o755)
    const dev = git(s.origin, 'rev-parse', 'dev')
    const made = await service().newTask('x', s.local, 'origin/dev', caller, [], 'a-1')
    assert.equal(git(s.origin, 'rev-parse', 'refs/heads/m/demo'), dev, 'created from dev on the origin')
    assert.equal(made.note, undefined)
  } finally {
    s.cleanup()
  }
})

test("tmo-2: task.new waits for a slow fetch and takes the origin's new tip", async () => {
  const s = setup()
  try {
    s.land(itemFile('a-1', 'First', 'm/demo'))
    const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
    artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
    artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
    artifacts.registerKind({ ...ITEM_KIND, content: itemSchema })
    const work = new WorkService(undefined as never, artifacts, undefined as never)
    await work.newTask('x', s.local, 'origin/dev', caller, [], 'a-1') // creates m/demo; the clone has fetched it just now
    git(s.other, 'fetch', '-q', 'origin')
    git(s.other, 'switch', '-q', '-c', 'm/demo', 'origin/m/demo')
    writeFileSync(join(s.other, 'f.txt'), 'x')
    git(s.other, 'add', '.')
    git(s.other, 'commit', '-qm', 'on demo')
    git(s.other, 'push', '-q', 'origin', 'm/demo')
    const tip = git(s.other, 'rev-parse', 'HEAD')
    const slow = join(s.root, 'slow-upload-pack.sh')
    writeFileSync(slow, '#!/bin/sh\nsleep 4\nexec git-upload-pack "$@"\n')
    chmodSync(slow, 0o755)
    git(s.local, 'config', 'remote.origin.uploadpack', slow)
    const made = await work.newTask('x', s.local, 'origin/dev', caller, [], 'a-1')
    assert.equal((artifacts.get(made.base!) as { envelope: { content: { commit: string } } }).envelope.content.commit, tip)
    assert.equal(made.note, undefined)
  } finally {
    s.cleanup()
  }
})

test('ckt-7: task.new refuses an Item whose (branch: ) is not m/<name>, and creates nothing', async () => {
  const s = setup()
  try {
    s.land(itemFile('a-1', 'First', 'main'))
    const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
    artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
    artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
    artifacts.registerKind({ ...ITEM_KIND, content: itemSchema })
    await assert.rejects(
      new WorkService(undefined as never, artifacts, undefined as never).newTask('x', s.local, 'origin/dev', caller, [], 'a-1'),
      /branch: main.*other than m\/<name>/,
    )
  } finally {
    s.cleanup()
  }
})

test('carrybase-1: task.new with an Item and no ref starts from the remote integration tip; without an Item the same; with a ref it keeps the ref (HEAD is the checkout)', async () => {
  const s = setup()
  try {
    const stale = git(s.local, 'rev-parse', 'HEAD')
    const landed = s.land()
    const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
    artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
    artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
    artifacts.registerKind({ ...ITEM_KIND, content: itemSchema })
    const svc = new WorkService(undefined as never, artifacts, undefined as never)
    const commitOf = (id: string) => (artifacts.get(id) as { envelope: { content: { commit: string } } }).envelope.content.commit
    // a-2 has a line only on the remote tip: the checkout's HEAD would refuse it.
    assert.equal(commitOf((await svc.newTask('x', s.local, undefined, caller, [], 'a-2')).base!), landed)
    // taskbase-1: no Item and no ref also starts from the remote tip; an explicit HEAD is the checkout.
    assert.equal(commitOf((await svc.newTask('x', s.local, undefined, caller)).base!), landed)
    assert.equal(commitOf((await svc.newTask('x', s.local, 'HEAD', caller)).base!), stale)
    assert.equal(commitOf((await svc.newTask('x', s.local, stale, caller, [], 'a-1')).base!), stale)
  } finally {
    s.cleanup()
  }
})

function carrySvc() {
  const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
  artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
  artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
  artifacts.registerKind({ ...ITEM_KIND, content: itemSchema })
  const svc = new WorkService(undefined as never, artifacts, undefined as never)
  const commitOf = (id: string) => (artifacts.get(id) as { envelope: { content: { commit: string } } }).envelope.content.commit
  return { svc, commitOf }
}

test('carrybase-3: task.new with an Item and no ref reads fresh: a remote tip that moved after a readStatus is the base, and the note is that read', async () => {
  const s = setup()
  try {
    const { svc, commitOf } = carrySvc()
    const atRead = s.land()
    const read = await readStatus(s.local)
    assert.equal(read.commit, atRead)
    const moved = s.land({ ...ITEMS_V2, ...itemFile('a-3', 'Third') })
    assert.notEqual(moved, atRead)
    const made = await svc.newTask('x', s.local, undefined, caller, [], 'a-3')
    assert.equal(commitOf(made.base!), moved)
    assert.match(made.note!, new RegExp(`origin/dev \\(${moved.slice(0, 12)}\\), fetched just now`))
  } finally {
    s.cleanup()
  }
})

test('carrybase-2: task.new with an Item in a repository with no remote keeps its integration branch commit as base', async () => {
  const noRemote = makeRepo({ branch: 'dev', files: ITEMS_V1 })
  try {
    const { svc, commitOf } = carrySvc()
    const localDev = git(noRemote.dir, 'rev-parse', 'dev')
    const localMade = await svc.newTask('x', noRemote.dir, undefined, caller, [], 'a-1')
    assert.equal(commitOf(localMade.base!), localDev)
    assert.match(localMade.note!, /no origin\/dev here/)
  } finally {
    noRemote.cleanup()
  }
})

test('carrybase-2: task.new with an Item on a Batch branch and no ref keeps the Batch branch tip as base', async () => {
  const batch = setup()
  try {
    const { svc, commitOf } = carrySvc()
    const batchDev = batch.land(itemFile('a-1', 'First', 'm/demo'))
    await svc.newTask('x', batch.local, undefined, caller, [], 'a-1')
    git(batch.other, 'fetch', '-q', 'origin')
    git(batch.other, 'switch', '-q', '-c', 'm/demo', 'origin/m/demo')
    writeFileSync(join(batch.other, 'f.txt'), 'x')
    git(batch.other, 'add', '.')
    git(batch.other, 'commit', '-qm', 'on demo')
    git(batch.other, 'push', '-q', 'origin', 'm/demo')
    const onBatch = git(batch.other, 'rev-parse', 'HEAD')
    assert.notEqual(onBatch, batchDev)
    const batchMade = await svc.newTask('x', batch.local, undefined, caller, [], 'a-1')
    assert.equal(commitOf(batchMade.base!), onBatch)
  } finally {
    batch.cleanup()
  }
})
