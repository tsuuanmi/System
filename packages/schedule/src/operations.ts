/**
 * The operations `schedule.list`, `schedule.change` and `question.change`. A Schedule is an entry of the row `schedule` of
 * `cordis.patch.yml`, changed in the document of the library `yaml`; a Question is a file of the directory of its Schedule.
 * Every file is read at each call, and the changes are carried out one after the other.
 */
import { isUtf8 } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { ApiError, type Handlers, type Params, type Result } from '@system/api'
import { questionEntries } from '@system/api/questions'
import { hasNotes, type WorkService } from '@system/work'
import { withoutEmails } from '@system/work/report'
import { taskErrors } from '@system/work/task'
import { workflows } from '@system/work/workflows'
import { isMap, isScalar, isSeq, parseDocument, stringify, type Document, type Node, type YAMLMap, type YAMLSeq } from 'yaml'
import { parseTimes, type Calendar } from './calendar.ts'
import { validateSchedules, type Declaration } from './declaration.ts'
import type { ScheduleService } from './index.ts'

interface Io {
  home: string
  work: Pick<WorkService, 'facts'>
  calendar: Calendar
  /** What the Host runs now. */
  status: ScheduleService['status']
  parseQuestion(contents: string): unknown
}
export type Operations = Pick<Handlers, 'schedule.list' | 'schedule.change' | 'question.change'>
type Listed = Result<'schedule.list'>['schedules'][number]

const refused = (why: string) => new ApiError('refused', why)
const byHand = (why: string) => refused(`cordis.patch.yml ${why}: change it by hand`)
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'
const words = (error: unknown) => withoutEmails(error instanceof Error ? error.message : String(error)).slice(0, 300)
const shown = ({ paused = false, ...entry }: Declaration) => ({ ...entry, paused })

/** How much of Questions a list tells, and of a file an answer, as JSON: a client takes a reply of 1 MiB. */
const MOST_LISTED = 500_000
const MOST_ANSWERED = 1_000_000

/** Keep the comments of what is taken out: above what follows it, else at the end of its list or map. */
function keep(taken: (string | null | undefined)[], next: Node | undefined, parent: YAMLMap | YAMLSeq): void {
  const joined = (after: string | null | undefined) => [...taken, after].filter(Boolean).join('\n') || undefined
  if (next) next.commentBefore = joined(next.commentBefore)
  else parent.comment = joined(parent.comment)
}

/** Put a whole file in its place; `ready` is asked in the last instant before. */
function put(path: string, text: string, mode: number, ready = () => {}): void {
  // Not a name that ends in .yml: a Firing may read the directory at any moment.
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, text, { mode: 0o600, flag: 'wx', flush: true })
    chmodSync(temporary, mode)
    ready()
    renameSync(temporary, path)
  } catch (error) {
    throw error instanceof ApiError ? error : refused(`the file could not be written (${codeOf(error)})`)
  } finally {
    rmSync(temporary, { force: true })
  }
}

/** The text of a file that is to be written again; one that is not UTF-8 would lose what it holds. */
const textOf = (bytes: Buffer, file: string): string => {
  if (!isUtf8(bytes)) throw refused(`${file} is not UTF-8 that can be read: change it by hand`)
  return bytes.toString()
}

/** The settings with their list of Schedules; `list` is absent where they have no row for them. No error quotes them. */
function open(home: string): { path: string; bytes: Buffer; document: Document; list?: YAMLSeq; entries: Declaration[] } {
  let path = join(home, 'cordis.patch.yml')
  let bytes = Buffer.alloc(0)
  try {
    // A link stays: the file it names is replaced.
    path = realpathSync(path)
    bytes = readFileSync(path)
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw refused(`cordis.patch.yml could not be read (${codeOf(error)})`)
  }
  const document = parseDocument(textOf(bytes, 'cordis.patch.yml'), { logLevel: 'error' }) as Document
  if (document.errors.length) throw byHand('is not YAML that can be read')
  const rows = isSeq(document.contents) ? document.contents.items.filter((row): row is YAMLMap => isMap(row) && row.get('id') === 'schedule') : []
  if (!rows.length) return { path, bytes, document, entries: [] }
  const list = rows[0]!.getIn(['config', 'schedules'])
  if (rows.length > 1 || !isSeq(list) || !list.items.every((entry) => isMap(entry))) throw byHand('does not have one row schedule with a list schedules')
  try {
    return { path, bytes, document, list, entries: validateSchedules({ schedules: list.toJS(document) }) }
  } catch {
    throw byHand('has a list of Schedules that does not pass the check of the row')
  }
}

/** The directory of a Schedule, or its `retired/`; undefined when there is none and `make` is not given. No part of it is a link. */
function directory(home: string, { project, name }: Declaration, resting: boolean, make = false): string | undefined {
  let path = realpathSync(home)
  for (const part of ['projects', project, 'schedules', name, ...(resting ? ['retired'] : [])]) {
    path = join(path, part)
    const found = lstatSync(path, { throwIfNoEntry: false })
    if (!found && !make) return undefined
    if (!found) mkdirSync(path, { mode: 0o700 })
    else if (!found.isDirectory()) throw refused(`the directory ${part} is a link or no directory`)
  }
  return path
}

/** The file of a Question, whether or not there is one. It is no link. */
function fileOf(directory: string | undefined, file: string): { path: string; mode?: number } | undefined {
  if (directory === undefined) return undefined
  const path = join(directory, file)
  const found = lstatSync(path, { throwIfNoEntry: false })
  if (found && !found.isFile()) throw refused(`${file} is a link or no file`)
  return { path, ...(found ? { mode: found.mode & 0o777 } : {}) }
}

/** The last change of the Host. An edit of the settings makes the row anew, which a change that waits outlives. */
let last: Promise<unknown> = Promise.resolve()
const inTurn =
  <P, R>(run: (params: P) => Promise<R>) =>
  (params: P): Promise<R> => {
    const done = last.then(() => run(params))
    last = done.catch(() => {})
    return done
  }

export function createOperations({ home, work, calendar, status, parseQuestion }: Io): Operations {
  async function check(at: string): Promise<void> {
    // One that begins with a hyphen would be an option of the command.
    if (!at.trim() || at.length > 200 || at.startsWith('-') || /\p{Cc}/u.test(at))
      throw refused('at: one line of at most 200 characters that begins with no hyphen')
    try {
      if (!parseTimes(await calendar(at, { after: new Date().toISOString(), count: 1 })).length) throw new Error('the expression never elapses')
    } catch (error) {
      throw refused(`at: ${words(error)}`)
    }
  }

  async function questionsOf(entry: Declaration): Promise<Pick<Listed, 'questions' | 'unknown'>> {
    const questions: Listed['questions'] = []
    try {
      for (const resting of [false, true]) {
        const from = directory(home, entry, resting)
        if (from === undefined) continue
        for await (const { file, ...one } of questionEntries(from, parseQuestion)) {
          questions.push({ file, ...('task' in one ? { title: words(one.task.title) } : { refusal: words(one.refusal) }), resting })
        }
      }
      return { questions }
    } catch (error) {
      return { questions, unknown: error instanceof ApiError ? error.message : `the Questions could not be read (${codeOf(error)})` }
    }
  }

  async function change({ project, name, workflow, delete: gone, ...given }: Params<'schedule.change'>): Promise<Result<'schedule.change'>> {
    const { path, bytes, document, list, entries } = open(home)
    if (!list) throw byHand('has no row schedule with a list schedules')
    const fields = Object.entries(given).filter(([, value]) => value !== undefined)
    const n = workflow === undefined ? entries.findIndex((one) => one.name === name && one.project === project) : entries.length
    if (n === -1) throw new ApiError('not_found', `the Project ${project} has no Schedule ${name}; with workflow and at one is made`)
    if (gone ? fields.length || workflow !== undefined : !fields.length && workflow === undefined)
      throw refused(gone ? 'delete takes no other field' : 'there is nothing to change')
    if (workflow !== undefined && !work.facts().projects.some((one) => one.name === project) && !(await hasNotes(home, project)))
      throw refused(`the Project ${project} is not there: project.add makes one`)
    if (given.at !== undefined) await check(given.at)
    const meant = document.toJS() as { id?: unknown; config: { schedules: unknown[] } }[]
    const row = meant.find((one) => one?.id === 'schedule')!
    const entry: Record<string, unknown> = { ...(entries[n] ?? { name, project, workflow }) }
    // An empty value takes the field out. An earlier release refuses `paused`, so it stands only where it is true.
    for (const [key, value] of fields) value ? (entry[key] = value) : delete entry[key]
    row.config.schedules = (entries as unknown[]).toSpliced(n, 1, ...(gone ? [] : [entry]))
    try {
      validateSchedules(row.config)
    } catch (error) {
      throw refused(words(error))
    }
    if (gone) {
      const [taken] = list.items.splice(n, 1) as YAMLMap[]
      // What stands above an entry can be about more than that one, so it stays.
      keep([taken!.commentBefore], list.items[n] as YAMLMap | undefined, list)
    } else if (n === entries.length) {
      if (!list.items.length) list.flow = false
      list.add(document.createNode(entry))
    } else {
      const map = list.items[n] as YAMLMap
      for (const [key] of fields) {
        const at = map.items.findIndex((pair) => isScalar(pair.key) && pair.key.value === key)
        const { key: named, value } = (map.items[at] ?? {}) as { key?: Node; value?: Node }
        // A new node: a tag such as `!!js` would give the new value another meaning, and an alias has none of its own.
        if (key in entry)
          map.set(document.createNode(key), Object.assign(document.createNode(entry[key]), { commentBefore: value?.commentBefore, comment: value?.comment }))
        else if (at !== -1) {
          map.items.splice(at, 1)
          keep([named!.commentBefore, value?.commentBefore, value?.comment], map.items[at]?.key as Node | undefined, map)
        }
      }
    }
    let text: string | undefined
    try {
      text = document.toString({ lineWidth: 0 })
      if (!isDeepStrictEqual(parseDocument(text, { logLevel: 'error' }).toJS(), meant)) text = undefined
    } catch {
      // An alias whose anchor went with the entry.
    }
    if (text === undefined) throw byHand('is written in a way that this change would break, such as with an anchor')
    put(path, text, statSync(path).mode & 0o7777, () => {
      if (realpathSync(join(home, 'cordis.patch.yml')) !== path || !readFileSync(path).equals(bytes))
        throw refused('cordis.patch.yml was changed by somebody else during this call; send the same request again')
    })
    return { schedule: shown(gone ? entries[n]! : (entry as unknown as Declaration)), ...(gone ? { deleted: true as const } : {}) }
  }

  async function question({ project, schedule, file, task, resting }: Params<'question.change'>): Promise<Result<'question.change'>> {
    const entry = open(home).entries.find((one) => one.name === schedule && one.project === project)
    if (!entry) throw new ApiError('not_found', `the Project ${project} has no Schedule ${schedule}`)
    if (task === undefined) {
      const from = fileOf(directory(home, entry, !resting), file)
      if (from?.mode === undefined) throw new ApiError('not_found', `the Schedule ${schedule} has no Question ${file} that ${resting ? 'is asked' : 'rests'}`)
      const to = fileOf(directory(home, entry, resting!, true), file)!
      if (to.mode !== undefined) throw refused(`${file} is there both resting and not: move one of the two by hand`)
      renameSync(from.path, to.path)
      return { path: to.path, resting: resting! }
    }
    const { round } = entry
    if (round !== undefined && 'round' in task) throw refused("the Task holds round beside the Schedule's round")
    const errors = taskErrors(round === undefined ? task : { ...task, round: String(round) }, workflows[entry.workflow]!.task)
    if (errors.length) throw refused(errors.join('; '))
    if (fileOf(directory(home, entry, true), file)?.mode !== undefined) throw refused(`${file} rests: wake it first, or take another name`)
    const { path, mode } = fileOf(directory(home, entry, false, true), file)!
    const replaced = mode === undefined ? {} : { replaced: textOf(readFileSync(path), file) }
    if (JSON.stringify(replaced).length > MOST_ANSWERED) throw refused(`${file} is too long to be answered as replaced: move it by hand, or take another name`)
    put(path, stringify(task, { lineWidth: 0 }), mode ?? 0o600)
    return { path, resting: false, ...replaced }
  }

  return {
    'schedule.list': async ({ project }) => {
      const running = new Map(status().map((one) => [one.name, one]))
      const entries = open(home).entries.filter((entry) => project === undefined || entry.project === project)
      const schedules = entries.map(async (entry): Promise<Listed> => {
        const nextAt = entry.paused ? undefined : running.get(entry.name)?.nextAt
        return { ...shown(entry), ...(nextAt === undefined ? {} : { nextAt }), ...(await questionsOf(entry)) }
      })
      let room = MOST_LISTED
      const cut = (one: Listed): Listed => {
        const questions = one.questions.filter((question) => (room -= JSON.stringify(question).length) > 0)
        return { ...one, questions, ...(questions.length < one.questions.length ? { omitted: one.questions.length - questions.length } : {}) }
      }
      return { schedules: (await Promise.all(schedules)).map(cut) }
    },
    'schedule.change': inTurn(change),
    'question.change': inTurn(question),
  }
}
