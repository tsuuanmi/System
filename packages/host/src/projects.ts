/**
 * The answers of `project.list`, `project.add` and `topic.add`: the Projects of a Host, which are its workspaces and the
 * directories under `projects/` in the Host home, and the topics of each. The files are read at each call and no copy is
 * kept. A write runs without giving way to another, and a home has one Host, so two writes never cross; what it makes
 * gets its name only once it is whole.
 */
import { isUtf8 } from 'node:buffer'
import {
  closeSync,
  constants,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  type Dirent,
} from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ApiError, projectName, type Params, type Result } from '@system/api'
import { pairOf } from '@system/api/questions'
import type { TopicResults } from '@system/research'
import type { Facts } from '@system/work'
import { withoutEmails } from '@system/work/report'
import { parse, stringify } from 'yaml'
import { line } from './status.ts'

type Projects = Facts['projects']
type Listed = Result<'project.list'>['projects'][number]
type Topic = Listed['topics']['items'][number]

/** The most a file may hold that is parsed here: the parser runs on the Host's one thread. */
const MOST_FILE = 32 * 1024
/** The most bytes of a text in an answer. What `project.add` and `topic.add` take fits whole. */
const MOST = { description: 1500, title: 600, name: 300 }
/** The most topics of each Project of a page, and of one that is asked for by name. */
const MOST_TOPICS = { each: 20, one: 200 }
/** A page ends early past this many bytes: the socket carries at most 1 MiB in one answer, and one Project is far smaller than the rest of that. */
const MOST_PAGE = 512 * 1024
const MOST_NAMED = 20
const PROJECT_FILE = 'project.yml'
/** Where a Project is made before it gets its name: outside `projects/`, so that nothing takes it for one. */
const STAGE = '.new-project'

const refused = (why: string) => new ApiError('refused', why)
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'
const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const some = (names: string[], most: number) => `${names.slice(0, most).join(', ')}${names.length > most ? ` and ${names.length - most} more` : ''}`

/** What stands under `projects/`, none without it. */
function notesIn(home: string): Dirent[] {
  const path = join(home, 'projects')
  try {
    const found = lstatSync(path, { throwIfNoEntry: false })
    if (!found) return []
    if (found.isDirectory()) return readdirSync(path, { withFileTypes: true })
  } catch (error) {
    throw refused(`projects in the Host home could not be read (${codeOf(error)})`)
  }
  throw refused('projects in the Host home is a link or no directory')
}

/** The Projects by name. A directory under a name that the operations do not take is one only when a workspace has the name. */
function known(projects: Projects, notes: Dirent[]): string[] {
  const directories = notes.filter((one) => (one.isDirectory() || one.isSymbolicLink()) && projectName.safeParse(one.name).success)
  return [...new Set([...projects, ...directories].map(({ name }) => name))].sort()
}
/** The name of each Project that `project.list` gives. */
export const projectNames = (home: string, projects: Projects) => known(projects, notesIn(home))
const absent = (project: string, names: string[]) =>
  new ApiError(
    'not_found',
    `project: there is no Project ${withoutEmails(project)}; ${names.length === 0 ? 'there is none yet' : `those there are: ${withoutEmails(some(names, MOST_NAMED))}`}`,
  )
/** Refuses a name that no Project has. */
export function requireNamed(home: string, projects: Projects, project: string): void {
  const names = projectNames(home, projects)
  if (!names.includes(project)) throw absent(project, names)
}

/** The map a small file holds, `undefined` without the file, or why it is not known, in no word of the file. */
async function mapIn(path: string): Promise<{ value: Record<string, unknown> } | { why: string } | undefined> {
  try {
    // Not blocking: opening a named pipe would wait for a writer.
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    let bytes: Buffer
    try {
      const stat = await file.stat()
      if (!stat.isFile()) return { why: 'is not a file' }
      if (stat.size > MOST_FILE) return { why: `is over ${MOST_FILE / 1024} KiB` }
      bytes = await file.readFile()
    } finally {
      await file.close()
    }
    if (!isUtf8(bytes)) return { why: 'is not UTF-8' }
    let value: unknown
    try {
      // The parser's own check of keys takes time with the square of their number.
      value = parse(bytes.toString(), { uniqueKeys: false, logLevel: 'error' })
    } catch {
      // Its message quotes the broken line.
      return { why: 'is not YAML' }
    }
    return isMap(value) ? { value } : { why: 'is not a YAML map' }
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return undefined
    return { why: codeOf(error) === 'ELOOP' ? 'is a link' : `could not be read (${codeOf(error)})` }
  }
}

/** What the file of a topic says of it. The fields of a report are those of `packages/ui/README.md`, "The files of learning". */
async function fileOf(path: string, topic: string): Promise<Pick<Topic, 'title' | 'report' | 'unknown'>> {
  const found = await mapIn(path)
  if (!found) return { report: 'no' }
  if ('why' in found) return { report: 'unknown', unknown: `its file ${found.why}` }
  const { value } = found
  if (value.topic !== topic) return { report: 'unknown', unknown: 'topic is not the name of the file' }
  const fields = ['updated', 'work', 'note', 'insights'].filter((key) => value[key] !== undefined).length
  const why = [...(isText(value.title) ? [] : ['title is no text']), ...(fields === 0 || fields === 4 ? [] : ['its report is not whole'])]
  return {
    ...(isText(value.title) ? { title: line(value.title, MOST.title) } : {}),
    report: fields === 0 ? 'no' : fields === 4 ? 'yes' : 'unknown',
    ...(why.length === 0 ? {} : { unknown: why.join('; ') }),
  }
}

/** One Project; `results` are those of its topics, and only the files of the topics that are given are read. */
async function describe(home: string, name: string, workspace: boolean, results: ReadonlyMap<string, Pick<Topic, 'results' | 'last'>>, most: number) {
  const directory = join(home, 'projects', name)
  const unknown: string[] = []
  /** The entries of a directory of the Project, none without it. */
  const entries = async (path: string): Promise<Dirent[]> => {
    try {
      return await readdir(join(directory, path), { withFileTypes: true })
    } catch (error) {
      if (codeOf(error) !== 'ENOENT' || (await lstat(join(directory, path)).catch(() => undefined)))
        unknown.push(`${path} could not be read (${codeOf(error)})`)
      return []
    }
  }
  const topics = new Map<string, Pick<Topic, 'results' | 'last'>>(results)
  const add = (topic: string) => {
    if (!topics.has(topic)) topics.set(topic, { results: 0 })
  }
  let description: string | undefined
  let files = false
  const isLink = async (path: string) => (await lstat(path).catch(() => undefined))?.isSymbolicLink() === true
  if (await isLink(directory)) unknown.push('its directory is a link, which is not read')
  else {
    const found = await mapIn(join(directory, PROJECT_FILE))
    if (found && 'why' in found) unknown.push(`${PROJECT_FILE} ${found.why}`)
    else if (found && !isText(found.value.description)) unknown.push(`${PROJECT_FILE} has no description that is text`)
    else if (found) description = line(found.value.description as string, MOST.description)
    if (await isLink(join(directory, 'learning'))) unknown.push('learning is a link, which is not read')
    else {
      files = true
      for (const file of await entries('learning')) if (file.name.endsWith('.yml')) add(file.name.slice(0, -'.yml'.length))
    }
    for (const schedule of await entries('schedules')) {
      if (!schedule.isDirectory() && !schedule.isSymbolicLink()) continue
      // A Question at rest keeps its topic.
      for (const path of ['', 'retired'])
        for (const file of await entries(join('schedules', schedule.name, path))) if (file.name.endsWith('.yml')) add(pairOf(file.name)?.topic ?? schedule.name)
    }
  }
  const order = [...topics].sort(([a, { last: x = '' }], [b, { last: y = '' }]) => (x !== y ? (x > y ? -1 : 1) : a < b ? -1 : 1))
  const items: Topic[] = []
  for (const [topic, counted] of order.slice(0, most)) {
    // A topic comes from the key of a Work too, which its client chose: one with a slash names no file here.
    const said = topic.includes('/')
      ? { report: 'no' as const }
      : files
        ? await fileOf(join(directory, 'learning', `${topic}.yml`), topic)
        : { report: 'unknown' as const }
    items.push({ topic: line(topic, MOST.name), ...said, ...counted })
  }
  return {
    name: withoutEmails(name),
    ...(description === undefined ? {} : { description }),
    workspace,
    topics: { items, omitted: order.length - items.length },
    ...(unknown.length === 0 ? {} : { unknown: line(some(unknown, 3)) }),
  } satisfies Listed
}

/** One page of the Projects. What cannot be read is said beside what can. */
export async function listProjects(
  home: string,
  projects: Projects,
  results: TopicResults,
  { project, after, limit }: Params<'project.list'>,
): Promise<Result<'project.list'>> {
  let notes: Dirent[] = []
  let unknown: string | undefined
  try {
    notes = notesIn(home)
  } catch (error) {
    unknown = (error as Error).message
  }
  const names = known(projects, notes)
  if (project !== undefined && !names.includes(project)) throw absent(project, names)
  // Of a name with a dot in front nothing is said: it is a program's own, such as the `.git` of notes kept in git.
  const odd = notes.filter((one) => one.isDirectory() && !one.name.startsWith('.') && !names.includes(one.name)).length
  if (odd > 0) unknown = `${odd} ${odd === 1 ? 'directory' : 'directories'} under projects in the Host home left out: the name fits no Project`
  const from = names.filter((name) => (project === undefined || name === project) && (after === undefined || name > after))
  const listed: Listed[] = []
  let bytes = 0
  for (const name of from.slice(0, limit)) {
    if (bytes > MOST_PAGE) break
    const workspace = projects.some((one) => one.name === name)
    const one = await describe(home, name, workspace, results.get(name) ?? new Map(), project === undefined ? MOST_TOPICS.each : MOST_TOPICS.one)
    listed.push(one)
    bytes += Buffer.byteLength(JSON.stringify(one))
  }
  return { projects: listed, ...(from.length > listed.length ? { next: from[listed.length - 1]! } : {}), ...(unknown === undefined ? {} : { unknown }) }
}

/** Write a new file and have the disk keep it. It fails where the name is taken. */
function create(path: string, text: string): void {
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** Do the steps of a write, and take `begun` away: what an earlier Host left of it before them, and what a failure leaves after them. */
function writing(what: string, begun: string, run: () => void): void {
  const clear = () => rmSync(begun, { recursive: true, force: true })
  try {
    clear()
    run()
  } catch (error) {
    try {
      clear()
    } catch {}
    throw error instanceof ApiError ? error : refused(`${what} could not be written (${codeOf(error)})`)
  }
}

export function addProject(home: string, projects: Projects, { project, description }: Params<'project.add'>): Result<'project.add'> {
  const root = realpathSync(home)
  const notes = notesIn(root)
  const same = ({ name }: { name: string }) => name.toLowerCase() === project.toLowerCase()
  const there = projects.find(same) ?? notes.find(same)
  if (there)
    throw refused(
      `project: ${there.name} is there already, ${projects.includes(there as Projects[number]) ? 'as a workspace' : 'under projects in the Host home'}; nothing was changed`,
    )
  const stage = join(root, STAGE)
  writing(`project: ${project}`, stage, () => {
    mkdirSync(stage, { mode: 0o700 })
    create(join(stage, PROJECT_FILE), stringify({ description }, { lineWidth: 0 }))
    mkdirSync(join(root, 'projects'), { mode: 0o700, recursive: true })
    renameSync(stage, join(root, 'projects', project))
  })
  return { project, description: withoutEmails(description) }
}

export function addTopic(home: string, projects: Projects, { project, topic, title }: Params<'topic.add'>): Result<'topic.add'> {
  const root = realpathSync(home)
  requireNamed(root, projects, project)
  const learning = join(root, 'projects', project, 'learning')
  const path = join(learning, `${topic}.yml`)
  // Its name does not end in `.yml`, so nothing reads it as a topic.
  const begun = join(learning, `.${topic}.new`)
  // Before anything is removed or made: no link may lead out of the Project.
  for (const part of ['projects', join('projects', project), join('projects', project, 'learning')]) {
    const found = lstatSync(join(root, part), { throwIfNoEntry: false })
    if (found && !found.isDirectory())
      throw refused(`project: ${part} in the Host home is a link or no directory, and only a file of the Project itself is written`)
  }
  writing(`topic: ${topic}`, begun, () => {
    mkdirSync(learning, { mode: 0o700, recursive: true })
    create(begun, stringify({ topic, title }, { lineWidth: 0 }))
    try {
      // A link, unlike a rename, puts nothing in the place of a file that another program made meanwhile.
      linkSync(begun, path)
    } catch (error) {
      throw codeOf(error) === 'EEXIST' ? refused(`topic: ${topic} has a file in the Project ${project} already; nothing was changed`) : error
    }
  })
  try {
    // The topic is there, whatever becomes of the second name of its file.
    rmSync(begun, { force: true })
  } catch {}
  return { project, topic, title: withoutEmails(title) }
}
