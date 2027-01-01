/** A work list without a Host: the real list over a table in memory, which stands for the storage domain. */
import { operations } from '@system/api'
import { parse } from 'yaml'
import { tasksIn, type Tasks, type TaskRecord } from '../../src/tasks.ts'

/** `stored` are records that the table holds from the start. */
export function memoryTasks(stored: TaskRecord[] = []): Tasks {
  const table = new Map(stored.map((record) => [JSON.stringify([record.project, record.id]), record]))
  return tasksIn({ get: (key) => table.get(key), entries: () => table.entries(), put: async (key, record) => void table.set(key, record) })
}

/** Make the list of a Project these items, written as YAML, in their order. */
export async function listed(tasks: Tasks, project: string, text: string): Promise<void> {
  for (const { id } of tasks.lists().get(project) ?? []) await tasks.change({ project, id, remove: true })
  let after: string | undefined
  // As the operations take them, but for `done`, which is no field of an addition.
  for (const { done, ...item } of parse(text).items as { id: string; done?: string }[]) {
    await tasks.add(operations['todo.add'].params.parse({ project, ...item, after }))
    if (done !== undefined) await tasks.change({ project, id: item.id, done })
    after = item.id
  }
}
