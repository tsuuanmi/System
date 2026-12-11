/**
 * Seeds a stored `task@1` (and the `git-tree@1` base it names) straight into a stopped Host's state.sqlite: how a smoke test makes a Task in a
 * format the current `task new` no longer writes. The Host must be stopped while this runs.
 */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Artifacts, type RecordTable } from '@system/artifacts'
import { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, taskSchema } from '../../work/src/kinds.ts'
import type { WorkRecord } from '@system/work'
import { memoryBlobStore } from './memory.ts'

export interface SeedOptions {
  repository: string
  commit: string
  tree: string
  instructions: string
  item: string
  /** A Work record to store beside the Task; its admission is given `input` = the Task. */
  work?: WorkRecord
}

/** Returns the Task's Artifact ID. */
export async function seedTask(home: string, options: SeedOptions): Promise<string> {
  const db = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  try {
    const get = (key: string) => {
      const row = db.prepare('SELECT value FROM u_system_artifacts_artifacts WHERE key = ?').get(key) as { value: string } | undefined
      return row ? JSON.parse(row.value) : undefined
    }
    const put = async (key: string, value: unknown) => {
      db.prepare('INSERT OR REPLACE INTO u_system_artifacts_artifacts (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
    }
    const table: RecordTable = {
      get,
      put,
      update: async (key, fn) => {
        const next = fn(get(key))
        await put(key, next)
        return next
      },
      keys: () => (db.prepare('SELECT key FROM u_system_artifacts_artifacts').all() as { key: string }[]).map((r) => r.key).values(),
    }
    const artifacts = new Artifacts(table, memoryBlobStore())
    artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
    artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
    const producer = { type: 'operator' as const, ref: 'tester' }
    const base = (
      await artifacts.put({
        ...GIT_TREE_KIND,
        content: { repository: options.repository, commit: options.commit, tree: options.tree },
        classification: 'local-private',
        producer,
      })
    ).id
    const task = (
      await artifacts.put({
        ...TASK_KIND,
        content: { instructions: options.instructions, base, item: options.item },
        inputs: [base],
        classification: 'local-private',
        producer,
      })
    ).id
    if (options.work) {
      const w = options.work
      const record = { ...w, events: w.events.map((e, i) => (i === 0 ? { ...e, input: task } : e)), state: { ...w.state, input: task } }
      db.prepare('INSERT OR REPLACE INTO u_system_work_work (key, value) VALUES (?, ?)').run(record.id, JSON.stringify(record))
    }
    return task
  } finally {
    db.close()
  }
}
