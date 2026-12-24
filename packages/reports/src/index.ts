/** Asks each Question never asked, and carries the results of research Topics into private repositories. A client of the Host. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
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
/** The newest result of a Question on one day. */
interface Answer extends Question { day: string; at: string; work: string; result: string }

const message = (error: unknown): string =>
  (error instanceof z.ZodError ? error.issues.map(issue => `${issue.path.join('.') || 'entry'}: ${issue.message}`).join('; ') : error instanceof Error ? error.message : String(error)).trim().replace(/\s*\n\s*/g, '; ')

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
  const asked = async (projects: Set<string>): Promise<Asked[]> => {
    const found: Asked[] = []
    for (const { id, workflow, project } of await everyWork(params => call('work.list', params))) {
      if (workflow === undefined) throw new Error(`the Host does not say the Workflow of ${id}, so what was asked is not known`)
      if (workflow !== 'research' || project === undefined || !projects.has(project)) continue
      try {
        const work = await call('work.show', { work: id })
        if (work.replay !== undefined) continue
        found.push({ id, project, at: work.admittedAt, task: JSON.parse(await artifact(work.task)) as Task, ...(work.status === 'succeeded' && work.result !== undefined ? { result: work.result } : {}) })
      } catch (error) {
        if (error instanceof ApiError && (error.code === 'not_connected' || error.code === 'not_answering')) throw error
        fail(`Work ${id}`, error)
      }
    }
    return found
  }

  /** The Questions of a Schedule's directory. One that no Work ever asked is submitted now. */
  const questions = async (entry: Entry, works: Asked[]): Promise<Question[]> => {
    const directory = join(home, 'projects', entry.project, 'schedules', entry.schedule)
    const found: Question[] = []
    const files: (QuestionEntry & ReturnType<typeof namesOf>)[] = []
    for await (const one of questionEntries(directory, parse)) files.push({ ...one, ...namesOf(one.file, entry.schedule) })
    // Those with a Topic in their name go first, so that a copy under another name takes no title from them.
    for (const one of files.sort((a, b) => Number(b.paired) - Number(a.paired))) {
      const { file, topic, question, paired } = one
      try {
        if (one.refusal !== undefined) throw new Error(one.refusal)
        const { text, task } = one
        const title = task.title as string
        const same = found.find(one => one.title === title)
        if (same) throw new Error(`has the title of ${same.file}, so a result could belong to either`)
        found.push({ topic, question, title, file })
        // A Schedule writes its Round into the Task, which leaves the Question the same.
        const present = JSON.parse(JSON.stringify(task)) as Task
        if (works.some(work => work.project === entry.project && isDeepStrictEqual('round' in present ? work.task : { ...work.task, round: undefined }, 'round' in present ? present : { ...present, round: undefined }))) continue
        // The Host reads the Topic of a Work from its key, before the first `--`.
        const key = `reports/${entry.project}/${paired ? file : `${topic}--${file}`}/${createHash('sha256').update(text).digest('hex')}`
        const receipt = await call('work.submit', { workflow: 'research', project: entry.project, task, key })
        stdout(`asked ${file}: Work ${receipt.work}`)
      } catch (error) {
        fail(`${entry.project}/${entry.schedule} ${file}`, error)
      }
    }
    return found
  }

  /** Bring what the repository lacks of one Topic's answers onto the Topic's branch, and see that a pull request is open for it. */
  const carry = async (entry: Entry, repository: Repository, pulls: PullRequest[], topic: string, answers: Answer[]): Promise<void> => {
    const directory = `${entry.directory}/${topic}/`
    const inside = (path: string): string => {
      if (posix.normalize(path) !== path || !path.startsWith(directory)) throw new Error(`${path} is not inside ${directory}`)
      return path
    }
    const pagePath = inside(`${directory}${entry.page}`)
    const dayPath = (day: string) => inside(`${directory}${entry.reports}/${day}.md`)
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
      let fresh = answers
      for (const { head } of own) {
        if (!fresh.length) break
        const listed = await closedAt(head.sha)(pagePath)
        fresh = fresh.filter(answer => !listed.has(answer.work))
      }
      fresh = await lacking(fresh, worksAt(base))
      for (const { head } of own) fresh = await lacking(fresh, closedAt(head.sha))
      if (!fresh.length) return
      // A branch no pull request had is a run that stopped half way, or a person's work: it goes on.
      from = tip ?? base
    }

    const due = await lacking(answers, worksAt(from))
    if (due.length) {
      const texts = new Map<string, Promise<string>>()
      const put = async (parts: Held['parts'], { question, work, title, day, result }: Answer) => {
        if (!texts.has(result)) texts.set(result, artifact(result))
        parts.set(question, partOf(question, work, title, day, await texts.get(result)!))
      }
      const writes = new Map<string, string>()
      for (const day of new Set(due.map(answer => answer.day))) {
        const present = await file(from, dayPath(day))
        const { parts } = await held(from, dayPath(day))
        for (const answer of due) if (answer.day === day) await put(parts, answer)
        writes.set(dayPath(day), place(present, `${topic}: ${day}`, parts))
      }
      const present = await file(from, pagePath)
      const { parts, works } = await held(from, pagePath)
      // The answers are in order of time, so the last one of a Question is its newest.
      for (const answer of new Map(answers.map(answer => [answer.question, answer])).values()) if (parts.get(answer.question)?.work !== answer.work) await put(parts, answer)
      for (const answer of answers) works.add(answer.work)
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

  const entries: Entry[] = []
  let works: Asked[]
  try {
    const path = join(home, 'reports.yml')
    const settings: unknown = parse(readFileSync(path, 'utf8'))
    if (!Array.isArray(settings)) throw new Error(`${path} is not a list of entries`)
    for (const [index, value] of settings.entries()) {
      const entry = entrySchema.safeParse(value)
      if (entry.success) entries.push(entry.data)
      else fail(`reports.yml, entry ${index + 1}`, entry.error)
    }
    works = await asked(new Set(entries.map(entry => entry.project)))
  } catch (error) {
    fail('reports', error)
    return status
  }
  for (const entry of entries) {
    try {
      const topics = new Map<string, Map<string, Answer>>()
      const known = await questions(entry, works)
      for (const { id, project, at, task, result } of works.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
        const question = known.find(one => one.title === task.title)
        if (project !== entry.project || !question || result === undefined) continue
        const day = dayOf(at)
        const days = topics.get(question.topic) ?? new Map<string, Answer>()
        topics.set(question.topic, days.set(`${day} ${question.question}`, { ...question, day, at, work: id, result }))
      }
      if (!topics.size) continue
      const repository = new Repository(entry.repository)
      const pulls = await repository.pullRequests()
      for (const [topic, answers] of topics) {
        try {
          await carry(entry, repository, pulls, topic, [...answers.values()])
        } catch (error) {
          fail(`${entry.repository}, Topic ${topic}`, error)
        }
      }
    } catch (error) {
      fail(`${entry.project}/${entry.schedule}`, error)
    }
  }
  return status
}
