/** The answers of `schedule.list`, `schedule.change` and `question.change`. They change the files of the home; the running Host takes them up as it does an edit by hand. */
import { lstatSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { ApiError, type Params, type Result } from '@system/api'
import { hasNotes } from '@system/work'
import { withoutEmails } from '@system/work/report'
import { validateSchedules } from './declaration.ts'
import { below, question as questionOf, questionFiles, refusal, sameTitle, titled, undo, written, ymls, type Made } from './question-files.ts'
import {
  codeOf,
  place,
  read,
  Refused,
  refused,
  settingsFile,
  shown,
  take,
  withEntry,
  withFields,
  workspacesOf,
  write,
  type Settings,
  type Step,
} from './settings-file.ts'

/** The most Questions of one answer, and the most bytes of a deleted text: a longer answer would not reach the caller. */
const MOST_ANSWERED = 500
const MOST_DELETED = 900 * 1024

interface Io {
  home: string
  /** The Projects that are workspaces of the running Host. */
  workspaces(): string[]
  step?: Step
}
type Entry = Record<string, unknown>
type Listed = Result<'schedule.list'>['schedules'][number]

/** Refuses a list that the running Host would refuse. The reason of that can repeat a name or key of the file, so it is left to the Host. */
function fits(entries: Entry[]): void {
  try {
    validateSchedules({ schedules: entries })
  } catch {
    throw refused('the settings file holds a Schedule that the Host refuses, and with it the whole list: settings.reason of host.status says which')
  }
}

/** The fields of an entry that fits. */
const fieldsOf = ({ project, name, workflow, at, tier, round, reports, paused }: Entry) =>
  ({
    project,
    name,
    workflow,
    at: withoutEmails(shown(at)!),
    ...(tier === undefined ? {} : { tier }),
    ...(round === undefined ? {} : { round }),
    ...(reports === undefined ? {} : { reports }),
    paused: paused === true,
  }) as Omit<Listed, 'questions'>

/** The text of what is to be deleted, which the answer has to hold. */
function sendable(text: string): string {
  if (Buffer.byteLength(JSON.stringify(text)) > MOST_DELETED)
    throw refused('it is too long for the answer, which has to hold what was deleted: delete it by hand')
  return text
}

/** A refusal of the files as one of the contract. */
async function answered<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof Refused) throw new ApiError('refused', error.message)
    if (error instanceof ApiError || (error as NodeJS.ErrnoException).code === undefined) throw error
    throw new ApiError('refused', `a file of the Schedules could not be read or written (${codeOf(error)})`)
  }
}

export function scheduleOperations({ home, workspaces, step = () => {} }: Io) {
  const { open, there, saving, times } = settingsFile(home, { step })
  const { folder, pressed, stateOf, move, inTurn } = questionFiles(home, step)

  /** Where the Schedule is in the list; undefined when the settings have none of this name. */
  function find(settings: Settings, project: string, name: string): number | undefined {
    if (!settings.entries.some((entry) => entry?.name === name)) return undefined
    const n = place(settings, name)
    if (settings.entries[n]!.project !== project) throw refused(`project: the Schedule ${name} is of another Project`)
    return n
  }
  const absent = (name: string, more = '') => new ApiError('not_found', `the settings of this Host have no Schedule ${name}${more}`)

  async function list({ project }: Params<'schedule.list'>): Promise<Result<'schedule.list'>> {
    const entries = there()?.entries ?? []
    fits(entries)
    let left = MOST_ANSWERED
    const schedules: Listed[] = []
    for (const entry of entries) {
      if (project !== undefined && entry.project !== project) continue
      const { at, nextAt } = stateOf(entry.name as string)
      const items: Listed['questions']['items'] = []
      let omitted = 0
      let unknown: string | undefined
      try {
        const { within, directory } = folder(entry, false)
        const retired = directory && below(directory, 'retired', false)
        const files = [directory, retired].flatMap((from) => ymls(from).map((file) => ({ file, path: join(from!, file), resting: from === retired })))
        const some = files.slice(0, left)
        left -= some.length
        omitted = files.length - some.length
        for (const { file, path, resting } of some) {
          const one = await questionOf(within, path, entry.round !== undefined)
          items.push({
            file,
            ...('title' in one
              ? { title: withoutEmails(shown(one.title)!) }
              : { unknown: one.unread ? 'is over 1 MiB or a link out of the Schedules of this Project, and is not read here' : one.why }),
            resting,
          })
        }
      } catch (error) {
        unknown = error instanceof Refused ? error.message : `the Questions could not be read (${codeOf(error)})`
      }
      schedules.push({
        ...fieldsOf(entry),
        // Kept under the expression it was asked for; the Host asks anew after a change.
        ...(entry.paused !== true && at === entry.at && typeof nextAt === 'string' ? { nextAt } : {}),
        questions: { items, omitted },
        ...(unknown === undefined ? {} : { unknown }),
      })
    }
    return { schedules }
  }

  async function change({ project, name, at, reports, tier, paused, delete: remove }: Params<'schedule.change'>): Promise<Result<'schedule.change'>> {
    // What waits comes first, so that nothing gives way between the read of the settings and their write.
    if (at !== undefined) await times(at, 1)
    const noted = await hasNotes(home, project)
    const opened = open()
    const { settings } = opened
    const { entries } = settings
    const n = find(settings, project, name)
    if (remove) {
      if (n === undefined) throw absent(name)
      const { text, kept } = take(opened.text, settings, n)
      const deleted = sendable(kept.block)
      const left = entries.toSpliced(n, 1)
      fits(left)
      saving(opened, text, left)()
      return { project, name, deleted }
    }
    if (n === undefined) {
      if (at === undefined) throw absent(name, '; give at to make one')
      if (!noted && !workspaces().includes(project) && !workspacesOf(settings).includes(project))
        throw refused(
          `project: ${project} is not there: it is no workspace of this Host and has no directory under projects/ in the Host home, which project.add makes`,
        )
    }
    const workflow = n === undefined ? 'research' : entries[n]!.workflow
    // The values of the caller by themselves, so that the reason can name them.
    try {
      validateSchedules({ schedules: [{ name, project, workflow, at: at ?? 'daily', tier, reports }] })
    } catch (error) {
      throw refused((error as Error).message)
    }
    let made: { text: string; entry: Entry }
    if (n === undefined) {
      const entry = {
        name,
        project,
        workflow,
        at,
        ...(tier === undefined ? {} : { tier }),
        ...(reports === undefined ? {} : { reports }),
        ...(paused ? { paused } : {}),
      }
      made = { text: withEntry(opened, entry), entry }
    } else made = withFields(opened, n, { at, reports, tier, paused: paused === false ? null : paused })
    const after = n === undefined ? [...entries, made.entry] : entries.with(n, made.entry)
    fits(after)
    if (made.text !== opened.text) saving(opened, made.text, after)()
    return { project, name, schedule: fieldsOf(made.entry) }
  }

  async function question({ project, schedule, file, task, resting, delete: remove }: Params<'question.change'>): Promise<Result<'question.change'>> {
    const { settings } = open()
    const n = find(settings, project, schedule)
    if (n === undefined) throw absent(schedule, '; make it with schedule.change first')
    const entry = settings.entries[n]!
    if (task) {
      const why = entry.round !== undefined && 'round' in task ? 'round: the Schedule gives each of its Questions its own' : refusal(entry, task)
      if (why !== undefined) throw refused(why)
    }
    const { within, directory } = pressed(entry)
    const retired = directory && below(directory, 'retired', false)
    const from = [directory, retired].find((one) => ymls(one).includes(file))
    const answer = { project, schedule, file }
    if (from === undefined && !task) throw new ApiError('not_found', `the Schedule ${schedule} has no Question ${file}`)
    const path = from && join(from, file)
    const found = path === undefined ? undefined : lstatSync(path)
    if (found && !found.isFile()) throw refused(`file: ${file} is a link or no file: change it by hand`)
    const rests = from !== undefined && from === retired
    if (task) {
      const what = `the Question ${file}`
      const before = path === undefined ? undefined : read(path, what)
      const used = await titled(within, task.title as string, found)
      if (used !== undefined) throw sameTitle(used)
      const made: Made = { directories: [] }
      try {
        write(path ?? join(folder(entry, true, made.directories).directory!, file), what, written(task), before, before?.mode ?? 0o600, () => step('question'))
      } catch (error) {
        undo(made)
        throw error
      }
      return { ...answer, resting: rests }
    }
    if (remove) {
      const deleted = sendable(read(path!, `the Question ${file}`)!.bytes.toString())
      unlinkSync(path!)
      return { ...answer, resting: rests, deleted }
    }
    if (rests !== resting) await move(entry, file, resting ? 'rest' : 'wake')
    return { ...answer, resting: resting! }
  }

  return {
    list: (params: Params<'schedule.list'>) => answered(() => list(params)),
    change: (params: Params<'schedule.change'>) => answered(() => change(params)),
    question: (params: Params<'question.change'>) => answered(() => inTurn(() => question(params))),
  }
}
