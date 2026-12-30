/** The client contract carried out by a booted Host: each operation of `@system/api` answered from the rows' services. */
import type { Context } from '@deepseek-ai/cordis'
import { ApiError, type Handlers, type Result } from '@system/api'
import { hostHome } from '@system/api/socket'
import type {} from '@system/artifacts'
import type {} from '@system/work'
import { withoutEmails } from '@system/work/report'
import type {} from '@system/research'
import type {} from '@system/schedule'
import { readiness, sandboxes, type LoaderView } from './index.ts'
import { placeOf } from './items.ts'
import { acquireLock, LockHeld } from './lock.ts'
import { addProject, addTopic, listProjects } from './projects.ts'
import { itemState, status, todoList } from './status.ts'
import { addItem, changeItem, type Edited } from './todo-edit.ts'

/** `root` is the directory the Host's code runs from: a checkout, or a release of the install. */
export function handlers(ctx: Context, root: string, settings: () => NonNullable<Result<'host.status'>['settings']>): Handlers {
  const { work, artifacts } = ctx
  const loader = () => ctx.get('loader') as LoaderView | undefined
  const mounted = <N extends 'research' | 'schedule'>(row: N) => {
    const service = ctx.get(row)
    if (!service) throw new ApiError('refused', `the row ${row} is not mounted; see host.status`)
    return service
  }
  const research = () => mounted('research')
  /** The answer of a write of the work list: another device reads it, so no text of the item shows an email. The file keeps them. */
  const stated = async (project: string, { item, ...edited }: Edited) => {
    const whole = { ...item, ...(await itemState(work.facts(), project, item)) }
    return {
      ...edited,
      item: Object.fromEntries(Object.entries(whole).map(([key, value]) => [key, typeof value === 'string' ? withoutEmails(value) : value])) as typeof whole,
    }
  }
  return {
    status: ({ hours }) =>
      status(
        {
          home: hostHome(),
          root,
          readiness: readiness(loader()),
          sandbox: sandboxes(loader()),
          settings: settings(),
          schedules: ctx.get('schedule')?.status() ?? [],
          work,
        },
        hours,
      ),
    'host.status': () => ({
      ...readiness(loader()),
      root,
      pid: process.pid,
      works: work.counts(),
      schedules: ctx.get('schedule')?.status() ?? [],
      settings: settings(),
      ...work.capacity(),
    }),
    'project.list': (params) => listProjects(hostHome(), work.facts().projects, research().topics(), params),
    'project.add': (params) => addProject(hostHome(), work.facts().projects, params),
    'topic.add': (params) => addTopic(hostHome(), work.facts().projects, params),
    'todo.list': (params) => todoList({ home: hostHome(), root, work }, params),
    'todo.add': (params) => stated(params.project, addItem(hostHome(), params)),
    'todo.change': (params) => stated(params.project, changeItem(hostHome(), params)),
    'schedule.list': (params) => mounted('schedule').operations['schedule.list'](params),
    'schedule.change': (params) => mounted('schedule').operations['schedule.change'](params),
    'question.change': (params) => mounted('schedule').operations['question.change'](params),
    'work.submit': (params) => work.submit(params, { place: placeOf(hostHome(), params) }),
    'work.cancel': ({ work: id }) => work.cancel(id),
    'work.publish': ({ work: id }) => work.publish(id),
    'work.show': async ({ work: id }) => {
      const view = await work.inspect(id)
      if (!view) throw new ApiError('not_found', `this Host holds no Work ${id}`)
      return view
    },
    'work.wait': ({ work: id, limit }, signal) => work.wait(id, limit, signal),
    'work.list': (params) => work.list(params),
    'research.list': (params) => research().list(params),
    'research.show': ({ work: id }) => research().show(id),
    'research.change': (params) => research().change(params),
    'research.cleanable': () => research().clean({ delete: false, limit: 0 }),
    'research.clean': async (params) => {
      if (!params.delete) return research().clean(params)
      // A backup copies the records first and the bytes after, so it fails when bytes go in between.
      const lock = await acquireLock(hostHome(), 'Host backup').catch((error: unknown) => {
        throw error instanceof LockHeld ? new ApiError('refused', 'a backup or another cleaning of this Host is running; clean when it has ended') : error
      })
      try {
        return await research().clean(params)
      } finally {
        await lock.release()
      }
    },
    'work.report': async (params) => {
      const [report, dueTimes] = await Promise.all([work.report(params), ctx.get('schedule')?.history(params)])
      return { ...report, ...(dueTimes === undefined ? {} : { dueTimes }) }
    },
    'worker.list': () => ({ workers: work.workers() }),
    'account.list': async () => ({ accounts: await work.accounts() }),
    'artifact.read': async ({ artifact, offset, maxBytes }) => {
      const gone = artifacts.removed(artifact)
      if (gone) throw new ApiError('not_found', `the text of Artifact ${artifact} was removed at ${gone.at}: ${gone.rule}`)
      const part = await artifacts.readText(artifact, { offset, maxBytes })
      if (!part) throw new ApiError('not_found', `this Host holds no Artifact ${artifact}`)
      return part
    },
  }
}
