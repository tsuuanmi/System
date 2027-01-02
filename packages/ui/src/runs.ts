/**
 * What runs now, as a short read has it, laid over the last whole read. A pure function, as `view` is. Only a Work whose
 * row says so has ended: of one that was not read, and of all else, the view keeps what it had.
 */
import type { Result } from '@system/api'
import { alone, type View } from './view.ts'

/** The rows of `work.list` that were read, by the ID of their Work. */
export type Rows = Map<string, Result<'work.list'>['works'][number]>

/** What a Work waits for of which a row says that nothing runs, where the whole read did not say it: the page then says that it waits. */
const UNSAID = 'what the next whole read says'

export function lay(view: View, rows: Rows): View {
  /** How a Work ended, where its row says that it has. */
  const end = (id: string) => {
    const status = rows.get(id)?.status
    return status === 'running' ? undefined : status
  }
  /** An ended Work never runs again, and the lists of a whole read can be newer than these rows. */
  const over = new Set(view.tasks.flatMap(({ works = [] }) => works.flatMap(({ id, status }) => (status === 'running' ? [] : [id]))))
  const known = new Set(view.running.map(({ id }) => id))
  const running = [
    ...view.running
      .filter(({ id }) => !end(id))
      .map((work) => {
        const runs = rows.get(work.id)?.runs
        // A Host of an older release does not say it.
        if (runs === undefined) return work
        const workers = runs.step === work.step ? work.workers : []
        return { ...work, step: runs.step, stepSince: runs.since, workers, waiting: runs.step ? undefined : (work.waiting ?? UNSAID), atCheck: undefined }
      }),
    ...[...rows.values()]
      .filter(({ id, status }) => status === 'running' && !known.has(id) && !over.has(id))
      .map(({ id, title, project, workflow = '', admittedAt, runs }) => ({
        id,
        title,
        project,
        workflow,
        since: admittedAt,
        step: runs?.step,
        stepSince: runs?.since,
        workers: [],
        waiting: runs && !runs.step ? UNSAID : undefined,
        atCheck: undefined,
      })),
  ].sort((a, b) => a.since.localeCompare(b.since))

  const tasks = view.tasks.flatMap((task) =>
    'unlisted' in task
      ? []
      : [
          {
            ...task,
            because: said(task.because, (id) => !end(id)),
            runs: task.runs.filter((id) => !end(id)),
            works: task.works?.map((work) => ({ ...work, status: end(work.id) ?? work.status })),
          },
        ],
  )
  const held = new Set(tasks.flatMap(({ runs }) => runs))
  return {
    ...view,
    running,
    // `status` leaves out the newest, whose rows come before those of the Works that it names.
    runningLeft: 0,
    projects: [...new Set([...view.projects, ...running.flatMap(({ project }) => project ?? [])])],
    tasks: [...tasks, ...alone(running, held, (id) => rows.get(id)?.reviews?.url, view.pulls)],
    results: view.results.map((one) => ({ ...one, status: end(one.id) ?? one.status })),
  }
}

/** A reason in which the Host says which Works run, as `w-…, w-… run`, without those that have ended. */
const said = (because: string, runs: (id: string) => boolean) =>
  because
    .split('; ')
    .map((part) => {
      const named = /^(w-[0-9a-f]{16}(?:, w-[0-9a-f]{16})*) runs?$/.exec(part)?.[1]!.split(', ')
      if (!named || named.every(runs)) return part
      const left = named.filter(runs)
      return left.length ? `${left.join(', ')} ${left.length === 1 ? 'runs' : 'run'}` : `${named.join(', ')} ended`
    })
    .join('; ')
