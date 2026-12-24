/** The client contract carried out by a booted Host: each operation of `@system/api` answered from the rows' services. */
import type { Context } from '@deepseek-ai/cordis'
import { ApiError, type Handlers, type Result } from '@system/api'
import { hostHome } from '@system/api/socket'
import type {} from '@system/artifacts'
import type {} from '@system/work'
import type {} from '@system/schedule'
import { readiness, sandboxes, type LoaderView } from './index.ts'
import { listResearch, showResearch } from './research.ts'
import { itemState, status, todoList } from './status.ts'
import { addItem, changeItem, type Edited } from './todo-edit.ts'

/** `root` is the directory the Host's code runs from: a checkout, or a release of the install. */
export function handlers(ctx: Context, root: string, settings: () => NonNullable<Result<'host.status'>['settings']>): Handlers {
  const { work, artifacts } = ctx
  const loader = () => ctx.get('loader') as LoaderView | undefined
  const stated = async (project: string, { item, ...edited }: Edited) => ({ ...edited, item: { ...item, ...(await itemState(work.facts(), project, item)) } })
  return {
    status: ({ hours }) => status({ home: hostHome(), root, readiness: readiness(loader()), sandbox: sandboxes(loader()), settings: settings(), schedules: ctx.get('schedule')?.status() ?? [], work }, hours),
    'host.status': () => ({ ...readiness(loader()), root, pid: process.pid, works: work.counts(), schedules: ctx.get('schedule')?.status() ?? [], settings: settings(), ...work.capacity() }),
    'todo.list': (params) => todoList({ home: hostHome(), root, work }, params),
    'todo.add': (params) => stated(params.project, addItem(hostHome(), params)),
    'todo.change': (params) => stated(params.project, changeItem(hostHome(), params)),
    'work.submit': (params) => work.submit(params),
    'work.publish': ({ work: id }) => work.publish(id),
    'work.show': async ({ work: id }) => {
      const view = await work.inspect(id)
      if (!view) throw new ApiError('not_found', `this Host holds no Work ${id}`)
      return view
    },
    'work.wait': ({ work: id, limit }, signal) => work.wait(id, limit, signal),
    'work.list': (params) => work.list(params),
    'research.list': (params) => listResearch(work.facts().works, artifacts, params),
    'research.show': ({ work: id }) => showResearch(work.facts().works, artifacts, id),
    'work.report': async (params) => {
      const [report, dueTimes] = await Promise.all([work.report(params), ctx.get('schedule')?.history(params)])
      return { ...report, ...(dueTimes === undefined ? {} : { dueTimes }) }
    },
    'worker.list': () => ({ workers: work.workers() }),
    'account.list': async () => ({ accounts: await work.accounts() }),
    'artifact.read': async ({ artifact, offset, maxBytes }) => {
      const part = await artifacts.readText(artifact, { offset, maxBytes })
      if (!part) throw new ApiError('not_found', `this Host holds no Artifact ${artifact}`)
      return part
    },
  }
}
