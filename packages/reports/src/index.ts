/** Asks each Question never asked, and carries the results of research Topics into private repositories. A client of the Host. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse } from 'yaml'
import { z } from 'zod'
import { ApiError, everyWork, type Input, type OperationName, type Result } from '@system/api'
import { questionEntries, type QuestionEntry } from '@system/api/questions'
import { Repository, type PullRequest } from './github.ts'
import { named, partOf, place, read, type Held } from './page.ts'

export interface Io {
  home: string
  call<N extends OperationName>(name: N, params: Input<N>): Promise<Result<N>>
  stdout(line: string): void
  stderr(line: string): void
}

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** One name of a path. It starts with no dot, so `.`, `..` and `.git` are none. */
const name = /^[A-Za-z0-9_-][\w.-]*$/
const entrySchema = z.object({
  project: z.string().regex(name),
  schedule: z.string().regex(slug),
  repository: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_-][\w.-]*$/, 'not owner/name'),
  base: z.string().refine(value => value.split('/').every(one => name.test(one)), 'not a branch name'),
  directory: z.string().refine(value => value.split('/').every(one => name.test(one)), 'not a path inside the repository'),
  page: z.string().regex(name, 'not a file name'),
  reports: z.string().regex(name, 'not a directory name'),
}).strict().refine(entry => entry.page !== entry.reports, 'page and reports are one name')
type Entry = z.infer<typeof entrySchema>

type Task = Record<string, unknown>
interface Question { topic: string; question: string; title: string; file: string }
interface Asked { id: string; project: string; at: string; task: Task; result?: string }
/** What the Host holds of the Projects. Of those in `unsure` a Work's Task could not be read, so what was asked is not known; `unread` has those Works. */
interface Past { works: Asked[]; unsure: Set<string>; unread: Set<string> }
/** A result of a Question, and the one before it on the same day. */
interface Answer extends Question { day: string; at: string; work: string; result: string; older?: Answer | undefined }
/** An entry of the settings with those of its fields that can be read. One that is refused has no `entry`. */
interface Listed { what: string; fields: Partial<Entry>; entry?: Entry }
/** What could not be read in this run: an entry or its directory, or one `file` there, whose name still gives its place. */
interface Unread { what: string; fields: Partial<Entry>; file?: string }

const message = (error: unknown): string =>
  (error instanceof z.ZodError ? error.issues.map(issue => `${issue.path.join('.') || 'entry'}: ${issue.message}`).join('; ') : error instanceof Error ? error.message : String(error)).trim().replace(/\s*\n\s*/g, '; ')

/** Whether the Host is lost, which is the fault of no one Work or result. */
const hostLost = (error: unknown): boolean => error instanceof ApiError && (error.code === 'not_connected' || error.code === 'not_answering')

/** The Topic and the Question a file name gives. One that is no `<topic>--<question>` is of the Topic named as the Schedule; the digest keeps two of them apart. */
function namesOf(file: string, schedule: string): Pick<Question, 'topic' | 'question'> & { paired: boolean } {
  const stem = file.slice(0, -'.yml'.length)
  const [topic, question, ...more] = stem.split('--')
  if (!more.length && slug.test(topic!) && slug.test(question ?? '')) return { topic: topic!, question: question!, paired: true }
  const words = stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return { topic: schedule, question: `${words}-${createHash('sha256').update(file).digest('hex').slice(0, 12)}`, paired: false }
}

/** The day of a time, in the time zone of the machine. */
function dayOf(at: string): string {
  const time = new Date(at)
  return [time.getFullYear(), time.getMonth() + 1, time.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}

/** One run. The exit status is 1 when anything failed; each failure is one line. */
export async function run({ home, call, stdout, stderr }: Io): Promise<number> {
  let status = 0
  const fail = (what: string, error: unknown) => { status = 1; stderr(`${what}: ${message(error)}`) }

  const artifact = async (id: string): Promise<string> => {
    let text = ''
    for (let offset: number | undefined = 0; offset !== undefined;) {
      const read: Result<'artifact.read'> = await call('artifact.read', { artifact: id, offset })
      text += read.text
      offset = read.next
    }
    return text
  }

  /** The research Works of these Projects, with the Task each was asked. */
  const asked = async (projects: Set<string>): Promise<Past> => {
    const found: Asked[] = []
    const unsure = new Set<string>()
    const unread = new Set<string>()
    for (const { id, workflow, project } of await everyWork(params => call('work.list', params))) {
      if (workflow === undefined) throw new Error(`the Host does not say the Workflow of ${id}, so what was asked is not known`)
      if (workflow !== 'research' || project === undefined || !projects.has(project)) continue
      try {
        const work = await call('work.show', { work: id })
        if (work.replay !== undefined) continue
        found.push({ id, project, at: work.admittedAt, task: z.record(z.string(), z.unknown()).parse(JSON.parse(await artifact(work.task))), ...(work.status === 'succeeded' && work.result !== undefined ? { result: work.result } : {}) })
      } catch (error) {
        if (hostLost(error)) throw error
        unsure.add(project)
        unread.add(id)
        fail(`Work ${id}`, `${message(error)}; what it was asked is not known, so nothing is asked for ${project} in this run`)
      }
    }
    return { works: found, unsure, unread }
  }

  /** The Question that has each title of a Project. */
  const titles = new Map<string, { schedule: string; file: string }>()
  /** The directory of Questions that each place for an answer belongs to: a page or a directory of reports, and the Question's part there. */
  const holders = new Map<string, string>()

  /** The other directory of Questions whose answer goes where this one would. The first one asked about holds the place. */
  const holderOf = (entry: Entry, own: string, { topic, question }: Pick<Question, 'topic' | 'question'>): string | undefined => {
    // GitHub takes the name of a repository in either case.
    const places = [entry.page, entry.reports].map(name => `${entry.repository.toLowerCase()}/${entry.directory}/${topic}/${name} ${question}`)
    const other = places.map(one => holders.get(one)).find(holder => holder !== undefined && holder !== own)
    if (other === undefined) for (const one of places) holders.set(one, own)
    return other
  }

  const unread: Unread[] = []
  /**
   * What could not be read so far and could hold a title of this entry's Project, or a place of its answers. An entry with the
   * same directory of Questions holds the same ones, so it stands against none.
   */
  const doubts = (entry: Entry): { title?: string | undefined; place?: string | undefined } => {
    const others = unread.filter(({ fields, file }) => file !== undefined || fields.project !== entry.project || fields.schedule !== entry.schedule)
    const may = ({ fields }: Unread, field: keyof Entry) => fields[field] === undefined || (field === 'repository' ? fields[field].toLowerCase() === entry[field].toLowerCase() : fields[field] === entry[field])
    return {
      title: others.find(one => may(one, 'project'))?.what,
      // The name of a file gives its place, which `holderOf` keeps.
      place: others.find(one => one.file === undefined && may(one, 'repository') && may(one, 'directory') && (may(one, 'page') || may(one, 'reports')))?.what,
    }
  }

  /** The Questions of a Schedule's directory. One that no Work ever asked is submitted now, unless that is not known. */
  const questions = async (entry: Entry, { works, unsure }: Past): Promise<Question[]> => {
    const own = `${entry.project}/${entry.schedule}`
    const directory = join(home, 'projects', entry.project, 'schedules', entry.schedule)
    const found: Question[] = []
    const files: (QuestionEntry & ReturnType<typeof namesOf>)[] = []
    /** The files held back in this run, by what could not be read. */
    const held = new Map<string, string[]>()
    try {
      for await (const one of questionEntries(directory, parse)) files.push({ ...one, ...namesOf(one.file, entry.schedule) })
    } catch (error) {
      unread.push({ what: own, fields: entry })
      throw error
    }
    // Those with a Topic in their name go first, so that a copy under another name takes no title from them.
    for (const one of files.sort((a, b) => Number(b.paired) - Number(a.paired))) {
      const { file, topic, question, paired } = one
      try {
        // Before its text is looked at: a file that is broken for a while does not lose its place.
        const holder = holderOf(entry, own, one)
        if (one.refusal !== undefined) {
          unread.push({ what: `${own} ${file}`, fields: entry, file })
          throw new Error(one.refusal)
        }
        const { text, task } = one
        const title = task.title as string
        const holds = titles.get(`${entry.project} ${title}`)
        const same = holds ?? { schedule: entry.schedule, file }
        // Another entry may name this directory again: that is the same Question.
        if (same.schedule !== entry.schedule || same.file !== file) throw new Error(`has the title of ${same.schedule === entry.schedule ? '' : `${entry.project}/${same.schedule} `}${same.file}, so a result could belong to either`)
        const { title: untitled, place } = doubts(entry)
        // A title that this file had before the fault is its own.
        if (holds || !untitled) titles.set(`${entry.project} ${title}`, same)
        if (holder !== undefined) throw new Error(`its answers would overwrite those of ${holder} ${file} in ${entry.repository}, ${entry.directory}/${topic}`)
        const untold = (holds ? undefined : untitled) ?? place
        if (untold !== undefined) {
          held.set(untold, [...held.get(untold) ?? [], file])
          continue
        }
        found.push({ topic, question, title, file })
        if (unsure.has(entry.project)) continue
        // A Schedule writes its Round into the Task, which leaves the Question the same.
        const present = JSON.parse(JSON.stringify(task)) as Task
        if (works.some(work => work.project === entry.project && isDeepStrictEqual('round' in present ? work.task : { ...work.task, round: undefined }, 'round' in present ? present : { ...present, round: undefined }))) continue
        // The Host reads the Topic of a Work from its key, before the first `--`.
        const key = `reports/${entry.project}/${paired ? file : `${topic}--${file}`}/${createHash('sha256').update(text).digest('hex')}`
        const receipt = await call('work.submit', { workflow: 'research', project: entry.project, task, key })
        stdout(`asked ${file}: Work ${receipt.work}`)
      } catch (error) {
        fail(`${own} ${file}`, error)
      }
    }
    for (const [what, files] of held) fail(own, `${files.join(', ')}: not asked and not written in this run, because ${what} cannot be read and could have the same title or place`)
    return found
  }

  /** Bring what the repository lacks of one Topic's answers onto the Topic's branch, and see that a pull request is open for it. */
  const carry = async (entry: Entry, repository: Repository, pulls: PullRequest[], topic: string, answers: Answer[]): Promise<void> => {
    const directory = `${entry.directory}/${topic}/`
    const pagePath = `${directory}${entry.page}`
    const dayPath = (day: string) => `${directory}${entry.reports}/${day}.md`
    const files = new Map<string, Promise<string | undefined>>()
    const file = (commit: string, path: string) => {
      const key = `${commit}:${path}`
      if (!files.has(key)) files.set(key, repository.file(commit, path))
      return files.get(key)!
    }
    const held = async (commit: string, path: string): Promise<Held> => {
      const text = await file(commit, path)
      try {
        return read(text)
      } catch (error) {
        throw new Error(`${path} ${message(error)}`)
      }
    }
    /** The answers a commit does not hold. The page lists the Works written, so a day's report is read only for one it does not list. */
    const lacking = async (wanted: Answer[], works: (path: string) => Promise<Set<string>>): Promise<Answer[]> => {
      if (!wanted.length) return []
      const listed = await works(pagePath)
      const lacks: Answer[] = []
      for (const answer of wanted) if (!listed.has(answer.work) && !(await works(dayPath(answer.day))).has(answer.work)) lacks.push(answer)
      return lacks
    }
    const worksAt = (commit: string) => async (path: string) => (await held(commit, path)).works

    const texts = new Map<string, Promise<string | undefined>>()
    /** The result of an answer. One that cannot be read is named, and left out of this run. */
    const textOf = ({ work, file, result }: Answer): Promise<string | undefined> => {
      if (!texts.has(work)) texts.set(work, artifact(result).catch(error => {
        if (hostLost(error)) throw error
        fail(`${entry.repository}, Topic ${topic}, Question ${file}, Work ${work}: its result cannot be read and is left out`, error)
        return undefined
      }))
      return texts.get(work)!
    }
    /** For each Question and day, the newest answer that is held already or can be read: `due` are those `missing` finds not held. */
    const newest = async (missing: (some: Answer[]) => Promise<Answer[]>): Promise<{ held: Answer[]; due: Answer[] }> => {
      const held: Answer[] = []
      const due: Answer[] = []
      for (let some = answers; some.length;) {
        const lacks = new Set(await missing(some))
        held.push(...some.filter(answer => !lacks.has(answer)))
        some = []
        for (const answer of lacks) {
          if (await textOf(answer) !== undefined) due.push(answer)
          else if (answer.older) some.push(answer.older)
        }
      }
      return { held, due }
    }

    // The Topic's branches in order, up to the first that no pull request had. One whose pull request ended is finished and never moves.
    let branch: string
    const series = new Set<string>()
    for (let number = 1; ; number++) {
      branch = `research/${topic}${number === 1 ? '' : `.${number}`}`
      if (!pulls.some(pull => pull.head.ref === branch)) break
      series.add(branch)
    }
    const own = pulls.filter(pull => series.has(pull.head.ref))
    const open = own.find(pull => pull.state === 'open')
    if (open && open.base.ref !== entry.base) throw new Error(`${open.html_url} targets ${open.base.ref}, not ${entry.base}`)
    if (open) branch = open.head.ref
    const tip = await repository.tip(branch)
    let from: string
    if (open) {
      if (!tip) throw new Error(`${open.html_url} is open and its branch ${branch} is gone`)
      from = tip
    } else {
      const base = await repository.tip(entry.base)
      if (!base) throw new Error(`${entry.repository} has no branch ${entry.base}`)
      // What any closed pull request held is not new, merged or not, nor when a person spoilt its markers: that page is never written again.
      // Their pages are asked first and the base only for the rest, so that a quiet run reads no day's report.
      const closedAt = (commit: string) => async (path: string) => named(await file(commit, path))
      const fresh = await newest(async some => {
        for (const { head } of own) {
          if (!some.length) break
          const listed = await closedAt(head.sha)(pagePath)
          some = some.filter(answer => !listed.has(answer.work))
        }
        some = await lacking(some, worksAt(base))
        for (const { head } of own) some = await lacking(some, closedAt(head.sha))
        return some
      })
      if (!fresh.due.length) return
      // A branch no pull request had is a run that stopped half way, or a person's work: it goes on.
      from = tip ?? base
    }

    const put = async (parts: Held['parts'], answer: Answer): Promise<boolean> => {
      // Whether the Work shown is the newer one is not known while its Task cannot be read, so it stays.
      if (past.unread.has(parts.get(answer.question)?.work ?? '')) return true
      const text = await textOf(answer)
      if (text !== undefined) parts.set(answer.question, partOf(answer.question, answer.work, answer.title, answer.day, text))
      return text !== undefined
    }

    const { held: kept, due } = await newest(some => lacking(some, worksAt(from)))
    if (due.length) {
      const writes = new Map<string, string>()
      for (const day of new Set(due.map(answer => answer.day))) {
        const present = await file(from, dayPath(day))
        const { parts } = await held(from, dayPath(day))
        for (const answer of due) if (answer.day === day) await put(parts, answer)
        writes.set(dayPath(day), place(present, `${topic}: ${day}`, parts))
      }
      const present = await file(from, pagePath)
      const { parts, works } = await held(from, pagePath)
      const settled = new Set<string>()
      // The answers are in order of the days, so the last one of a Question that can be read is its newest.
      const all = answers.toReversed().flatMap(answer => {
        const day: Answer[] = []
        for (let one: Answer | undefined = answer; one; one = one.older) day.push(one)
        return day
      })
      for (const answer of all) {
        if (settled.has(answer.question)) continue
        const shown = parts.get(answer.question)?.work
        // With a later result left out, the page can show one that is newer than this answer.
        const newer = past.works.some(one => one.id === shown && one.task.title === answer.title && Date.parse(one.at) > Date.parse(answer.at))
        if (shown === answer.work || newer || await put(parts, answer)) settled.add(answer.question)
      }
      for (const { work } of [...kept, ...due]) works.add(work)
      writes.set(pagePath, place(present, topic, parts, works))
      const commit = await repository.commit(from, writes, `Research results: ${topic}`)
      if (open && !await repository.isOpen(open)) throw new Error(`${open.html_url} was closed during the run, and the next run opens another`)
      try {
        await repository.move(branch, commit, tip !== undefined)
      } catch (error) {
        throw new Error(`the branch ${branch} was not moved, and the next run tries again: ${message(error)}`)
      }
    }
    const url = open?.html_url ?? await repository.open(branch, entry.base, `Research results: ${topic}`, `The results of the research Topic ${topic}, as the Host stored them. A new result is one more commit here while this pull request is open.`)
    if (due.length || !open) stdout(`wrote ${topic}: ${url}`)
  }

  const entries: Listed[] = []
  let past: Past
  try {
    const path = join(home, 'reports.yml')
    const settings: unknown = parse(readFileSync(path, 'utf8'))
    if (!Array.isArray(settings)) throw new Error(`${path} is not a list of entries`)
    for (const [index, value] of settings.entries()) {
      const { data, error } = entrySchema.safeParse(value)
      const fields = Object.fromEntries(Object.entries(entrySchema.shape).flatMap(([field, schema]) => {
        const read = schema.safeParse((value as Task | null)?.[field])
        return read.success ? [[field, read.data]] : []
      }))
      const what = `reports.yml, entry ${index + 1}`
      entries.push({ what, fields, ...(data && { entry: data }) })
      if (error) fail(what, error)
    }
    past = await asked(new Set(entries.flatMap(({ entry }) => entry?.project ?? [])))
  } catch (error) {
    fail('reports', error)
    return status
  }
  for (const { what, fields, entry } of entries) {
    if (!entry) {
      unread.push({ what, fields })
      continue
    }
    try {
      const topics = new Map<string, Map<string, Answer>>()
      const known = await questions(entry, past)
      for (const { id, project, at, task, result } of past.works.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
        const question = known.find(one => one.title === task.title)
        if (project !== entry.project || !question || result === undefined) continue
        const day = dayOf(at)
        const days = topics.get(question.topic) ?? new Map<string, Answer>()
        const key = `${day} ${question.question}`
        topics.set(question.topic, days.set(key, { ...question, day, at, work: id, result, older: days.get(key) }))
      }
      if (!topics.size) continue
      const repository = new Repository(entry.repository)
      const pulls = await repository.pullRequests()
      for (const [topic, answers] of topics) {
        try {
          await carry(entry, repository, pulls, topic, [...answers.values()])
        } catch (error) {
          if (hostLost(error)) throw error
          fail(`${entry.repository}, Topic ${topic}`, error)
        }
      }
    } catch (error) {
      if (hostLost(error)) {
        fail('reports', error)
        return status
      }
      fail(`${entry.project}/${entry.schedule}`, error)
    }
  }
  return status
}
