/** The client contract carried out by a booted Host: each operation of `@system/api` answered from the rows' services. */
import type { Context } from '@deepseek-ai/cordis'
import { ApiError, type Handlers, type Result } from '@system/api'
import { topicIn } from '@system/api/questions'
import { hostHome } from '@system/api/socket'
import type {} from '@system/artifacts'
import type {} from '@system/work'
import type {} from '@system/research'
import type {} from '@system/research/flow'
import type {} from '@system/schedule'
import { readiness, sandboxes, type LoaderView } from './index.ts'
import { listEvents } from './events.ts'
import { asking, listWrites, submitFor } from './items.ts'
import { acquireLock, LockHeld } from './lock.ts'
import { addNote, changeNote, showNotes } from './notes.ts'
import { addProject, addTopic, listProjects } from './projects.ts'
import { readSkill } from './skills.ts'
import { status, todoList } from './status.ts'
import type { Tasks } from './tasks.ts'

/** The service of a row that the settings may disable, or the refusal that says so. */
export const mountedOf =
  (ctx: Context) =>
  <N extends 'research' | 'schedule' | 'tasks'>(row: N) => {
    const service = ctx.get(row)
    if (!service) throw new ApiError('refused', `the row ${row} is not mounted; see host.status`)
    return service
  }

/** Refuses a goal, `<project>/<direction>`, that is no direction of the Project, or of which that is not known. */
export const goals = (ctx: Context) => async (goal: string) => {
  const [project, direction] = goal.split('/') as [string, string]
  try {
    await mountedOf(ctx)('research').requireDirection(project, direction)
  } catch (error) {
    throw error instanceof ApiError ? new ApiError(error.code, `goal: ${error.message}`) : error
  }
}

type SettingsStatus = () => NonNullable<Result<'host.status'>['settings']>

/** The answers that rest on the work lists, from the lists that the asker may see. */
export const listReads =
  (ctx: Context, root: string, settings: SettingsStatus) =>
  (tasks: () => Tasks): Pick<Handlers, 'status' | 'todo.list' | 'todo.history' | 'event.list'> => ({
    status: ({ hours }) => {
      const loader = ctx.get('loader') as LoaderView | undefined
      return status(
        {
          home: hostHome(),
          root,
          readiness: readiness(loader),
          sandbox: sandboxes(loader),
          settings: settings(),
          schedules: ctx.get('schedule')?.status() ?? [],
          work: ctx.work,
          tasks: tasks(),
        },
        hours,
      )
    },
    'todo.list': (params) => todoList({ home: hostHome(), root, work: ctx.work, tasks: tasks() }, params),
    'todo.history': (params) => tasks().history(params),
    'event.list': (params) => listEvents({ home: hostHome(), work: ctx.work, tasks }, params),
  })

/** `root` is the directory the Host's code runs from: a checkout, or a release of the install. */
export function handlers(ctx: Context, root: string, settings: SettingsStatus): Handlers {
  const { work, artifacts } = ctx
  const loader = () => ctx.get('loader') as LoaderView | undefined
  const mounted = mountedOf(ctx)
  const research = () => mounted('research')
  const tasks = () => mounted('tasks')
  /** The topics that the Schedules of a Project name; none where these cannot be read, as for the dashboard. */
  const scheduled = async (project: string) => {
    const schedule = ctx.get('schedule')
    if (!schedule) return []
    let listed: Result<'schedule.list'>
    try {
      listed = await schedule.operations['schedule.list']({ project })
    } catch {
      return []
    }
    return listed.schedules.flatMap(({ name, questions }) => {
      const asked = questions.filter(({ resting }) => !resting)
      return asked.length ? asked.map(({ file }) => topicIn(file) ?? name) : [name]
    })
  }
  return {
    ...listReads(ctx, root, settings)(tasks),
    ...asking(hostHome(), root, work, tasks),
    'host.status': () => ({
      ...readiness(loader()),
      holdAt: ctx.get('researchFlow')?.holdAt,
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
    'todo.add': (params) => listWrites(hostHome(), root, work, tasks, goals(ctx))['todo.add'](params),
    'todo.change': (params) => listWrites(hostHome(), root, work, tasks, goals(ctx))['todo.change'](params),
    'schedule.list': (params) => mounted('schedule').operations['schedule.list'](params),
    'schedule.change': (params) => mounted('schedule').operations['schedule.change'](params),
    'question.change': (params) => mounted('schedule').operations['question.change'](params),
    'work.submit': (params) => submitFor(root, work, tasks, params),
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
    'direction.list': (params, signal) => research().directions(params, signal),
    'topic.show': (params, signal) => research().topic(params, signal),
    'research.say': async (params, signal) =>
      research().say(params, params.kind === 'feedback' && params.topic !== undefined ? await scheduled(params.project) : [], signal),
    'notes.show': (params) => showNotes(hostHome(), work.facts().projects, params),
    'notes.add': (params) => addNote(hostHome(), work.facts().projects, params),
    'notes.change': (params) => changeNote(hostHome(), work.facts().projects, params),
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
    'skill.read': (params) => readSkill(root, params),
  }
}
