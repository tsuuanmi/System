/** ckt-8: the Task of the integration Work (`WorkService.milestoneTask`): base `origin/dev`, the Items merged into `m/<name>` since it was cut named in its instructions. Temporary repositories with a bare origin. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { Artifacts } from '@system/artifacts'
import { git, makeRepo } from '../../testing/support/repo.ts'
import { memoryBlobStore, memoryRecordTable } from '../../testing/support/memory.ts'
import { WorkService } from '../src/index.ts'
import { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, taskSchema } from '../src/kinds.ts'

const caller = { type: 'human', operatorId: 'tan' } as const

/** A bare origin with `dev`, a clone `local` of it, and a clone `other` that pushes the milestone branch. */
function setup() {
  const seed = makeRepo({ branch: 'dev', remote: true, files: { 'a.txt': 'a\n' } })
  const local = seed.clone('local').dir
  const other = seed.clone('other').dir
  /** A commit on `branch` of the origin, its message ending with the trailers `Item: <id>` for each of `items`. */
  const land = (branch: string, file: string, items: string[]) => {
    if (git(other, 'branch', '--list', branch) === '') git(other, 'checkout', '-q', '-b', branch, 'origin/dev')
    else git(other, 'checkout', '-q', branch)
    writeFileSync(join(other, file), `${file}\n`)
    git(other, 'add', '.')
    git(other, 'commit', '-qm', `${file}: change\n\n${items.map((i) => `Item: ${i}`).join('\n')}\nWork: work:x`)
    git(other, 'push', '-q', 'origin', branch)
    return git(other, 'rev-parse', 'HEAD')
  }
  return { root: seed.root, origin: seed.origin!, local, land, cleanup: seed.cleanup }
}

function service() {
  const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
  artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
  artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
  return { artifacts, work: new WorkService(undefined as never, artifacts, undefined as never) }
}

test('the milestone Task has the tip of origin/dev as its base and names the Items merged into m/<name> since it was cut', async () => {
  const s = setup()
  try {
    s.land('m/demo', 'one.txt', ['a-1'])
    s.land('m/demo', 'two.txt', ['a-2', 'a-1'])
    git(s.local, 'checkout', '-q', '-b', 'topic') // the checkout in use is not dev, and has fetched nothing
    const tip = git(s.local, 'ls-remote', 'origin', 'refs/heads/dev').split(/\s/)[0]
    const { artifacts, work } = service()
    const made = await work.milestoneTask(s.local, 'm/demo', caller)
    assert.deepEqual(made.items, ['a-1', 'a-2'])
    const base = artifacts.get(made.base!)
    assert.equal(base.state === 'stored' && (base.envelope.content as { commit: string }).commit, tip)
    const task = artifacts.get(made.task)
    const text = task.state === 'stored' ? (task.envelope.content as { instructions: string }).instructions : ''
    assert.match(text, /Merge `origin\/m\/demo` into this tree/)
    assert.match(text, /Items merged into m\/demo since it was cut: a-1, a-2/)
  } finally {
    s.cleanup()
  }
})

test('a branch that is not m/<name> or is not on the origin is refused', async () => {
  const s = setup()
  try {
    const { work } = service()
    await assert.rejects(work.milestoneTask(s.local, 'main', caller), /m\/<name>/)
    await assert.rejects(work.milestoneTask(s.local, 'm/absent', caller), /m\/absent does not exist on origin/)
  } finally {
    s.cleanup()
  }
})
