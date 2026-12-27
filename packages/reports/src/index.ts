/** Asks each Question never asked, and carries the results of research Topics into private repositories. A client of the Host. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse } from 'yaml'
import { z } from 'zod'
import { ApiError, everyWork, type Input, type OperationName, type Result } from '@system/api'
import { questionEntries, type QuestionEntry } from '@system/api/questions'
import { call, hostHome, socketPath } from '@system/api/socket'
import { Repository, type PullRequest } from './github.ts'
import { dayIn, named, partOf, place, read, type Held } from './page.ts'

const home = hostHome()
const askHost = <N extends OperationName>(name: N, params: Input<N>): Promise<Result<N>> => call(socketPath(home), name, params)
const stdout = (line: string) => void process.stdout.write(`${line}\n`)
const stderr = (line: string) => void process.stderr.write(`${line}\n`)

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
/** `doubt` says why its results are not written. `gone` stands for one whose title no file has. */
interface Question { topic: string; question: string; title: string; file: string; doubt?: string; gone?: true }
interface Asked { id: string; project: string; at: string; task: Task; failed: boolean; result?: string }
/** A file in the directory of an entry, or in its `retired/`, where `file` begins with that. */
type Listed = QuestionEntry & ReturnType<typeof namesOf> & { entry: Entry; rests: boolean; real: string; title: unknown; places: string[] }
/** What the Host holds of the Projects. `unsure` has the Works whose Task could not be read, so what they asked is not known. */
interface Past { works: Asked[]; unsure: Map<string, Pick<Asked, 'project' | 'at'>> }
/** A result of a Question, and the one before it on the same day. */
interface Answer extends Question { day: string; at: string; work: string; result: string; older?: Answer | undefined }

const message = (error: unknown): string =>
  (error instanceof z.ZodError ? error.issues.map(issue => `${issue.path.join('.') || 'entry'}: ${issue.message}`).join('; ') : error instanceof Error ? error.message : String(error)).trim().replace(/\s*\n\s*/g, '; ')

/** Whether the Host is lost, which is the fault of no one Work or result. */
const hostLost = (error: unknown): boolean => error instanceof ApiError && (error.code === 'not_connected' || error.code === 'not_answering')

/** Whether an entry as the settings have it, which may be refused, gives the same place for its answers as this one. */
function samePlace(value: unknown, entry: Entry): boolean {
  const { repository, directory, page, reports } = (value ?? {}) as Task
  // GitHub takes the name of a repository in either case.
  return typeof repository === 'string' && repository.toLowerCase() === entry.repository.toLowerCase() && directory === entry.directory && (page === entry.page || reports === entry.reports)
}

/** The Topic and the Question a file name gives. One that is no `<topic>--<question>` is of the Topic named as the Schedule; the digest keeps two of them apart. */
function namesOf(file: string, schedule: string): Pick<Question, 'topic' | 'question'> & { paired: boolean } {
  const stem = file.slice(0, -'.yml'.length)
  const [topic, question, ...more] = stem.split('--')
  if (!more.length && slug.test(topic!) && slug.test(question ?? '')) return { topic: topic!, question: question!, paired: true }
  const words = stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return { topic: schedule, question: `${words}-${createHash('sha256').update(file).digest('hex').slice(0, 12)}`, paired: false }
}

/** The places for an answer: the Question's part of the page and of the directory of reports. */
const placesOf = (entry: Entry, { topic, question }: Pick<Question, 'topic' | 'question'>): string[] =>
  // GitHub takes the name of a repository in either case.
  [entry.page, entry.reports].map(name => `${entry.repository.toLowerCase()}/${entry.directory}/${topic}/${name} ${question}`)

/** The day of a time, in the time zone of the machine. */
function dayOf(at: string): string {
  const time = new Date(at)
  return [time.getFullYear(), time.getMonth() + 1, time.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}

/** One run. The exit status is 1 when anything failed; each failure is one line. */
export async function run(): Promise<number> {
  let status = 0
  const fail = (what: string, error: unknown) => { status = 1; stderr(`${what}: ${message(error)}`) }

  const artifact = async (id: string): Promise<string> => {
    let text = ''
    for (let offset: number | undefined = 0; offset !== undefined;) {
      const read: Result<'artifact.read'> = await askHost('artifact.read', { artifact: id, offset })
      text += read.text
      offset = read.next
    }
    return text
  }

  /** The research Works of these Projects, with the Task each was asked. */
  const asked = async (projects: Set<string>): Promise<Past> => {
    const found: Asked[] = []
    const unsure: Past['unsure'] = new Map()
    for (const { id, workflow, project, admittedAt: at } of await everyWork(params => askHost('work.list', params))) {
      if (workflow === undefined) throw new Error(`the Host does not say the Workflow of ${id}, so what was asked is not known`)
      if (workflow !== 'research' || project === undefined || !projects.has(project)) continue
      try {
        const work = await askHost('work.show', { work: id })
        if (work.replay !== undefined) continue
        found.push({ id, project, at, task: z.record(z.string(), z.unknown()).parse(JSON.parse(await artifact(work.task))), failed: work.status === 'failed', ...(work.status === 'succeeded' && work.result !== undefined ? { result: work.result } : {}) })
      } catch (error) {
        if (hostLost(error)) throw error
        unsure.set(id, { project, at })
        fail(`Work ${id}`, `${message(error)}; what it was asked is not known, so nothing is asked for ${project} in this run`)
      }
    }
    return { works: found, unsure }
  }

  /** The Question that has each title of a Project. */
  const titles = new Map<string, { schedule: string; file: string }>()
  /** The directory of Questions that each place for an answer belongs to: a page or a directory of reports, and the Question's part there. */
  const holders = new Map<string, string>()

  /** The other directory of Questions whose answer goes where this one would. The first one asked about holds the place, also when it is held back itself. */
  const holderOf = (own: string, places: string[]): string | undefined => {
    for (const one of places) if (!holders.has(one)) holders.set(one, own)
    return places.map(one => holders.get(one)).find(holder => holder !== own)
  }

  /** The Questions of a Schedule's directory. One that no Work ever asked is submitted now, unless that is not known. */
  const questions = async (entry: Entry, files: Listed[], { works, unsure }: Past): Promise<Question[]> => {
    const own = `${entry.project}/${entry.schedule}`
    const found: Question[] = []
    // Those with a Topic in their name go first, so that a copy under another name takes no title from them.
    for (const one of files.toSorted((a, b) => Number(b.paired) - Number(a.paired))) {
      const { file, topic, question, paired } = one
      try {
        // Before its text is looked at: a file that is broken for a while does not lose its place.
        const holder = holderOf(own, one.places)
        if (one.refusal !== undefined) throw new Error(one.refusal)
        const { text, task } = one
        const title = task.title as string
        const same = titles.get(`${entry.project} ${title}`) ?? { schedule: entry.schedule, file }
        titles.set(`${entry.project} ${title}`, same)
        // Another entry may name this directory again: that is the same Question.
        if (same.schedule !== entry.schedule || same.file !== file) throw new Error(`has the title of ${same.schedule === entry.schedule ? '' : `${entry.project}/${same.schedule} `}${same.file}, so a result could belong to either`)
        if (holder !== undefined) throw new Error(`its answers would overwrite those of ${holder} ${file} in ${entry.repository}, ${entry.directory}/${topic}`)
        found.push({ topic, question, title, file })
        if ([...unsure.values()].some(work => work.project === entry.project)) continue
        // A Schedule writes its Round into the Task, which leaves the Question the same.
        const present = JSON.parse(JSON.stringify(task)) as Task
        if (works.some(work => work.project === entry.project && isDeepStrictEqual('round' in present ? work.task : { ...work.task, round: undefined }, 'round' in present ? present : { ...present, round: undefined }))) {
          const newest = works.filter(work => work.project === entry.project && work.task.title === title).reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a))
          if (newest.failed) unsettled.set(`failed ${newest.id}`, `${own} ${file}: Work ${newest.id} failed and no later one was asked; this command does not ask again`)
          continue
        }
        // The Host reads the Topic of a Work from its key, before the first `--`.
        const key = `reports/${entry.project}/${paired ? file : `${topic}--${file}`}/${createHash('sha256').update(text).digest('hex')}`
        const receipt = await askHost('work.submit', { workflow: 'research', project: entry.project, task, key })
        stdout(`asked ${file}: Work ${receipt.work}`)
      } catch (error) {
        fail(`${own} ${file}`, error)
      }
    }
    return found
  }

  /** The Topic of each succeeded Work that this command asked and whose title no file has, by the Work: of one Topic, day and title the newest, unless it is marked as handled. */
  const goneOf = async (works: Asked[]): Promise<Map<string, string>> => {
    const gone = works.filter(work => work.result !== undefined && !unreadProjects.has(work.project) && !all.some(one => one.entry.project === work.project && one.title === work.task.title))
    const topics = new Map<string, string>()
    for (const project of new Set(gone.map(work => work.project))) {
      const own = new Map(gone.filter(work => work.project === project).map(work => [work.id, work]))
      const newest = new Map<string, { id: string; at: number; topic: string; marked: boolean }>()
      const schedules = new Set(entries.flatMap(({ entry }) => (entry?.project === project ? entry.schedule : [])))
      try {
        for (let after: string | undefined, more = true; more;) {
          const page: Result<'research.list'> = await askHost('research.list', { project, status: 'succeeded', limit: 100, ...(after === undefined ? {} : { after }) })
          for (const { work: id, topic, handled } of page.results) {
            const work = own.get(id)
            // The key itself is in no answer. Its Topic is, and can also be the name of a Schedule, which has a directory: one no entry names is not carried from.
            if (!work || topic === undefined || !slug.test(topic) || (!schedules.has(topic) && existsSync(join(home, 'projects', project, 'schedules', topic)))) continue
            const key = `${topic} ${dayOf(work.at)} ${String(work.task.title)}`
            const at = Date.parse(work.at)
            if (at > (newest.get(key)?.at ?? -Infinity)) newest.set(key, { id, at, topic, marked: handled !== undefined })
          }
          after = page.next
          more = after !== undefined
        }
        for (const { id, topic, marked } of newest.values()) if (!marked) topics.set(id, topic)
      } catch (error) {
        if (hostLost(error)) throw error
        fail(project, `${message(error)}; whether a result was asked under a title that no file has is not known`)
      }
    }
    return topics
  }

  /** The files of every entry as the run found them, and what keeps the list from being whole. A broken file at rest does not: its place is known, and its title is held against none. */
  const all: Listed[] = []
  let gap: string | undefined
  /** The Projects of which an entry, a directory or a file could not be read, so that a title no file has could be there. */
  const unreadProjects = new Set<unknown>()

  const entries: { what: string; value: unknown; entry: Entry | undefined; lost?: unknown; half?: true }[] = []
  /** The Questions at rest in a Schedule's directory. Their results are carried when no other file could have the title or the place, and none is ever asked. */
  const resting = (entry: Entry): Question[] => all.filter(one => one.entry === entry && one.rests && one.title !== undefined).flatMap(({ path, real, file, topic, question, title, places }) => {
    const own = all.filter(one => one.entry.project === entry.project)
    // An active file has the title for itself, and of one file under two paths the first is meant.
    if (own.some(one => !one.rests && one.title === title) || own.find(one => one.real === real)!.path !== path) return []
    const twin = own.find(one => one.title === title && one.real !== real)
    const holder = all.find(one => (one.entry.project !== entry.project || one.real !== real) && one.places.some(place => places.includes(place)))
    const nameOf = (one: Listed) => `${one.entry.project}/${one.entry.schedule} ${one.file}`
    const doubt = gap !== undefined ? `${gap} cannot be read, and could have its title or its place` : twin ? `${nameOf(twin)} rests with the same title, so it could belong to either` : holder && `it would overwrite the answers of ${nameOf(holder)}`
    return [{ topic, question, title: title as string, file, ...(doubt === undefined ? {} : { doubt }) }]
  })
  /**
   * What to say at the end of the run, each once. For a result in doubt, by the directory of a repository, or nothing when it
   * is held there; for one whose title no file has, once for all directories; and for a Question whose newest Work failed.
   */
  const unsettled = new Map<string, string | undefined>()

  const title = (topic: string) => `Research results: ${topic}`

  /**
   * Why a Topic's branch at `tip`, which had no pull request, is not one for the entry's base, at `base`. A commit of the
   * command names the base it was made for; a person's names none, so the other bases that are known are compared too.
   */
  const foreign = async (entry: Entry, repository: Repository, topic: string, branch: string, tip: string, base: string): Promise<string | undefined> => {
    // GitHub takes the name of a repository in either case.
    const named = entries.flatMap(({ entry: one }) => (one?.repository.toLowerCase() === entry.repository.toLowerCase() ? one.base : []))
    for (const other of new Set([...named, await repository.defaultBranch()])) {
      // The branch itself can be the base of another Topic.
      if (other === entry.base || other === branch) continue
      const at = await repository.tip(other)
      const shared = at && await repository.shared(at, tip)
      if (shared && await repository.shared(base, shared) !== shared) return `holds commits of ${other} that ${entry.base} lacks`
    }
    const history = await repository.history(tip)
    // From the tip down, to the first commit that names a base. What the own base has is no part of the branch.
    let results = false
    const seen = new Set([tip])
    for (const sha of seen) {
      const one = history.get(sha)
      const [made, madeFor] = one ? new RegExp(`^${title(topic)}(?:\\n\\nBase: (\\S+))?\\s*$`).exec(one.message) ?? [] : []
      if ((!one || made !== undefined || results) && await repository.shared(base, sha) === sha) continue
      if (!one) return `has more commits that ${entry.base} lacks than can be looked at`
      if (madeFor !== undefined) return madeFor === entry.base ? undefined : `was started from ${madeFor}`
      // A commit of a release that named no base: below the first of them is nothing but the base.
      if (made !== undefined) results = true
      else if (results) return `was not started from ${entry.base}`
      for (const parent of one.parents) seen.add(parent)
    }
    return undefined
  }

  /** Bring what the repository lacks of one Topic's answers onto the Topic's branch, and see that a pull request is open for it. */
  const carry = async (entry: Entry, repository: Repository, pulls: PullRequest[], topic: string, answers: Answer[]): Promise<void> => {
    // The series has no `.0` and no `.1`. A Topic has no character that a pattern reads as another.
    if (new RegExp(`^research/${topic}(\\.([2-9]|[1-9]\\d+))?$`).test(entry.base)) throw new Error(`the base ${entry.base} is a branch of the results of this Topic, so no pull request can target it`)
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
    /** The result of an answer. One that cannot be read is named and left out of this run. */
    const textOf = ({ work, file, result }: Answer): Promise<string | undefined> => {
      if (!texts.has(work)) texts.set(work, artifact(result).catch(error => {
        if (hostLost(error)) throw error
        fail(`${entry.repository}, Topic ${topic}, Question ${file}, Work ${work}: its result cannot be read and is left out`, error)
        return undefined
      }))
      return texts.get(work)!
    }
    /** For each Question and day, the newest answer that is held already or can be read: `due` are those `missing` finds not held. */
    const newest = async (missing: (some: Answer[]) => Promise<Answer[]>, among = answers): Promise<{ held: Answer[]; due: Answer[] }> => {
      const held: Answer[] = []
      const due: Answer[] = []
      for (let some = among; some.length;) {
        const lacks = new Set(await missing(some))
        held.push(...some.filter(answer => !lacks.has(answer)))
        some = []
        const keyOf = ({ work, gone }: Answer) => (gone ? work : `${entry.repository}/${entry.directory} ${work}`)
        for (const answer of held) unsettled.set(keyOf(answer), undefined)
        for (const answer of lacks) {
          if (answer.doubt !== undefined) {
            if (!unsettled.has(keyOf(answer))) unsettled.set(keyOf(answer), `${entry.repository}, Topic ${topic}, Question ${answer.file}, Work ${answer.work}: its result is left out: ${answer.doubt}`)
          } else if (await textOf(answer) !== undefined) due.push(answer)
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
    const closed = own.filter(pull => pull.state === 'closed')
    const closedAt = (commit: string) => async (path: string) => named(await file(commit, path))
    /** The answers that neither a commit nor any closed pull request holds. Their pages are asked first, so that a quiet run reads no day's report. */
    const unheld = async (some: Answer[], commit: string): Promise<Answer[]> => {
      for (const { head } of closed) {
        if (!some.length) break
        const listed = await closedAt(head.sha)(pagePath)
        some = some.filter(answer => !listed.has(answer.work))
      }
      some = await lacking(some, worksAt(commit))
      for (const { head } of closed) some = await lacking(some, closedAt(head.sha))
      return some
    }
    const tip = await repository.tip(branch)
    let from: string
    if (open) {
      if (!tip) throw new Error(`${open.html_url} is open and its branch ${branch} is gone`)
      from = tip
      // A closed pull request settles a doubt also while a later one is open. The branch is asked first, so that doubts it holds cost no read of another.
      await newest(some => unheld(some, tip), await lacking(answers.filter(answer => answer.doubt !== undefined), worksAt(tip)))
    } else {
      const base = await repository.tip(entry.base)
      if (!base) throw new Error(`${entry.repository} has no branch ${entry.base}`)
      // What any closed pull request held is not new, merged or not, nor when a person spoilt its markers: that page is never written again.
      const fresh = await newest(some => unheld(some, base))
      if (!fresh.due.length) return
      // A branch no pull request had is a run that stopped half way, or a person's work: it goes on, unless it would bring the commits of another base along.
      const cause = tip && await foreign(entry, repository, topic, branch, tip, base)
      if (cause) throw new Error(`the branch ${branch} has no pull request and ${cause}, so ${entry.project}/${entry.schedule} does not continue it for ${entry.base}`)
      from = tip ?? base
    }

    /** Show an answer, unless it or a newer one is shown already. False when its result cannot be read. */
    const put = async (parts: Held['parts'], answer: Answer): Promise<boolean> => {
      const part = parts.get(answer.question)
      const shown = part?.work ?? ''
      const known = past.works.find(one => one.id === shown)
      const at = past.unsure.get(shown)?.at ?? (known?.task.title === answer.title ? known.at : undefined)
      if (shown === answer.work || (at !== undefined && Date.parse(at) > Date.parse(answer.at))) return true
      // A Host restored from an older backup does not know the Work, and the part gives its day.
      if (part && !known && (dayIn(part) ?? '') > answer.day) return true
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
      // The newest day goes first, so that no result is read for a Question that already shows a newer one.
      for (let one of answers.filter(answer => answer.doubt === undefined).toReversed() as (Answer | undefined)[]) while (one && !await put(parts, one)) one = one.older
      for (const { work } of [...kept, ...due]) works.add(work)
      writes.set(pagePath, place(present, topic, parts, works))
      const commit = await repository.commit(from, writes, `${title(topic)}\n\nBase: ${entry.base}`)
      if (open && !await repository.isOpen(open)) throw new Error(`${open.html_url} was closed during the run, and the next run opens another`)
      try {
        await repository.move(branch, commit, tip !== undefined)
      } catch (error) {
        throw new Error(`the branch ${branch} was not moved, and the next run tries again: ${message(error)}`)
      }
    }
    const url = open?.html_url ?? await repository.open(branch, entry.base, title(topic), `The results of the research Topic ${topic}, as the Host stored them. A new result is one more commit here while this pull request is open.`)
    if (due.length || !open) stdout(`wrote ${topic}: ${url}`)
  }

  let past: Past
  let gone: Map<string, string>
  try {
    const path = join(home, 'reports.yml')
    const settings: unknown = parse(readFileSync(path, 'utf8'))
    if (!Array.isArray(settings)) throw new Error(`${path} is not a list of entries`)
    for (const [index, value] of settings.entries()) {
      const { data, error } = entrySchema.safeParse(value)
      const what = `reports.yml, entry ${index + 1}`
      // What is written is known by either file, so of two that share one the other would stay without its results.
      const half = data && entries.find(({ entry }) => entry?.project === data.project && entry.schedule === data.schedule && samePlace(data, entry) && (entry.page !== data.page || entry.reports !== data.reports))
      if (half) {
        const [shared, lost] = half.entry!.page === data.page ? ['page', 'other reports, so one of the two directories of reports'] : ['reports', 'another page, so one of the two pages']
        fail(what, `has the Questions and the ${shared} of ${half.what.replace('reports.yml, ', '')} and ${lost} would never be written`)
        entries.push({ what, value, entry: undefined, half: true })
        continue
      }
      entries.push({ what, value, entry: data })
      if (error) fail(what, error)
    }
  } catch (error) {
    fail('reports', error)
    return status
  }
  for (const one of entries) {
    const { what, value, entry } = one
    // Its files are those of the entry it shares them with, so nothing is unread.
    if (one.half) continue
    if (!entry) {
      gap ??= what
      // One without the valid name of a Project could be of any.
      const { data: project } = entrySchema.shape.project.safeParse((value as Task | null)?.project)
      for (const one of project === undefined ? entries.map(({ entry }) => entry?.project) : [project]) unreadProjects.add(one)
    } else for (const rests of [false, true]) {
      const own = `${entry.project}/${entry.schedule}${rests ? ' retired' : ''}`
      try {
        for await (const found of questionEntries(join(home, 'projects', entry.project, 'schedules', entry.schedule, rests ? 'retired' : ''), parse)) {
          const names = namesOf(found.file, entry.schedule)
          if (found.refusal !== undefined) {
            unreadProjects.add(entry.project)
            if (rests) fail(`${own}/${found.file}`, found.refusal)
            else gap ??= `${own} ${found.file}`
          }
          all.push({ ...found, ...names, file: `${rests ? 'retired/' : ''}${found.file}`, entry, rests, real: await realpath(found.path).catch(() => found.path), title: found.refusal === undefined ? found.task.title : undefined, places: placesOf(entry, names) })
        }
      } catch (error) {
        if (rests && (error as NodeJS.ErrnoException).code === 'ENOENT') continue
        gap ??= own
        unreadProjects.add(entry.project)
        if (rests) fail(own, error)
        else one.lost = error
      }
    }
  }
  try {
    // After the files: a Question that was tried by hand and then added has its Work in this list.
    past = await asked(new Set(entries.flatMap(({ entry }) => entry?.project ?? [])))
    gone = await goneOf(past.works)
  } catch (error) {
    fail('reports', error)
    return status
  }
  /** The entries refused so far, those whose directory could not be listed, and those held back by one of these, which `what` names. */
  const unread: { what: string; value: unknown }[] = []
  for (const { what, value, entry, lost } of entries) {
    const first = entry ? unread.find(one => samePlace(one.value, entry)) : { what }
    if (first) unread.push({ what: first.what, value })
    if (!entry) continue
    const own = `${entry.project}/${entry.schedule}`
    if (first) {
      fail(own, `not asked and not written in this run: its place is held while ${first.what} is refused or cannot be read`)
      continue
    }
    try {
      const topics = new Map<string, Map<string, Answer>>()
      if (lost !== undefined) { unread.push({ what: own, value }); throw lost }
      const known = [...await questions(entry, all.filter(one => one.entry === entry && !one.rests), past), ...resting(entry)]
      for (const { id, project, at, task, result } of past.works.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
        if (project !== entry.project || result === undefined) continue
        const day = dayOf(at)
        // More than one only when they are in doubt: any of their Topics may hold the result.
        const topic = gone.get(id)
        const title = String(task.title)
        const nobody: Question[] = topic === undefined ? [] : [{ topic, question: '', title, file: JSON.stringify(title), doubt: `no file of the entries of ${project} has this title`, gone: true }]
        for (const question of [...known.filter(one => one.title === task.title), ...nobody]) {
          const days = topics.get(question.topic) ?? new Map<string, Answer>()
          const key = `${day} ${question.file}`
          topics.set(question.topic, days.set(key, { ...question, day, at, work: id, result, older: days.get(key) }))
        }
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
      fail(own, error)
    }
  }
  for (const line of unsettled.values()) if (line !== undefined) { status = 1; stderr(line) }
  return status
}
