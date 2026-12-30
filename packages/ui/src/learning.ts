/**
 * What the answers of research taught, for the dashboard: the files `<home>/projects/<project>/learning/<topic>.yml`.
 * A pass outside the Host writes them, and `topic.add` one that only names a topic; the page only reads. The words come from a Worker and from websites, so a file
 * is taken whole or left out whole, and why it is left out never repeats a word of it.
 */
import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { below, isMap, keyTwice, MOST_LISTED, ymls } from './questions.ts'
import { codeOf, parsed, read, refused, Refused } from './schedules.ts'

const MOST_INSIGHTS = 3
const MOST_ANSWERS = 500

export interface Insight {
  learned: string
  why: string
  do: string | null
  source: string
  since: string
}
/** When the report was written, when new results were last looked at, and when they are next, as the file writes them. */
interface Times {
  updated?: string
  looked?: string
  next?: string
}
export interface Topic extends Times {
  project: string
  topic: string
  title: string
  note: string
  insights: Insight[]
  /** The Works whose answers belong to the Topic. */
  answers: string[]
}
/** The files that are not read. `more`: how many of a Project are past the limit. */
export interface Unread {
  refused: { project: string; file: string; why: string }[]
  more: { project: string; count: number }[]
}
export interface Learning extends Unread {
  topics: Topic[]
}

export const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
export const isDay = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
export const isTime = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value) && !Number.isNaN(Date.parse(value))
const isWork = (value: unknown): value is string => typeof value === 'string' && /^w-[0-9a-f]{16}$/.test(value)
const isAddress = (value: unknown) => typeof value === 'string' && /^https:\/\/[^\s<>"]+$/.test(value) && URL.canParse(value)
/** What turns the direction of writing could hide an email, or the end of an address. */
export const straight = (value: string) => value.replace(/\p{Bidi_Control}/gu, '')

function insightOf(value: unknown, nth: string): Insight {
  if (!isMap(value)) throw refused(`${nth} is no map`)
  const { learned, why, do: next = null, source, since } = value
  if (!isText(learned)) throw refused(`learned of ${nth} is no text`)
  if (!isText(why)) throw refused(`why of ${nth} is no text`)
  if (next !== null && !isText(next)) throw refused(`do of ${nth} is neither a text nor null`)
  if (!isAddress(source)) throw refused(`source of ${nth} is no https address`)
  if (!isDay(since)) throw refused(`since of ${nth} is no day`)
  return { learned: straight(learned), why: straight(why), do: next && straight(next), source: straight(source as string), since: since as string }
}

/** The map that a file holds, or nothing where it is gone. */
function mapOf(path: string): Record<string, unknown> | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  // Taken away since it was listed.
  if (!stat) return undefined
  if (!stat.isFile()) throw refused('is a link or no file')
  const found = read(path, '')
  if (!found) return undefined
  const { document, value } = parsed(found.bytes.toString(), '', false)
  if (keyTwice(document)) throw refused('is not YAML that can be read: DUPLICATE_KEY')
  if (!isMap(value)) throw refused('is not a YAML map')
  return value
}

function topicOf(value: Record<string, unknown>, file: string): Omit<Topic, 'project'> {
  const { topic, title, work, insights, note, answers = [] } = value
  if (typeof topic !== 'string' || `${topic}.yml` !== file) throw refused('topic is not the name of the file')
  if (!isText(title)) throw refused('title is no text')
  if (!Array.isArray(answers) || answers.length > MOST_ANSWERS || !answers.every(isWork))
    throw refused(`answers is no list of at most ${MOST_ANSWERS} Work IDs`)
  const times: Times = {}
  for (const key of ['updated', 'looked', 'next'] as const) {
    const time = value[key]
    if (time === undefined) continue
    if (!isTime(time)) throw refused(`${key} is no time`)
    times[key] = time
  }
  const named = { topic, title: straight(title), answers, ...times }
  // One that has no insight yet only names its Topic.
  if ([times.updated, work, insights, note].every((one) => one === undefined)) return { ...named, note: '', insights: [] }
  if (!times.updated) throw refused('updated is no time')
  if (!isWork(work)) throw refused('work is no Work ID')
  if (typeof note !== 'string') throw refused('note is no text')
  if (!Array.isArray(insights) || insights.length > MOST_INSIGHTS) throw refused(`insights is no list of at most ${MOST_INSIGHTS}`)
  return { ...named, note: straight(note), insights: insights.map((one, n) => insightOf(one, `insight ${n + 1}`)) }
}

/** Gives `take` the map of each file `projects/<project>/<part>/*.yml` of the Host home; the files it cannot use are the answer. */
export function eachFile(home: string, part: string, take: (project: string, value: Record<string, unknown>, file: string) => void): Unread {
  const unread: Unread = { refused: [], more: [] }
  const tried = (project: string, file: string, run: () => void) => {
    try {
      run()
    } catch (error) {
      unread.refused.push({ project, file, why: error instanceof Refused ? error.message.trim() : `could not be read (${codeOf(error)})` })
    }
  }
  tried('', 'projects', () => {
    const projects = below(realpathSync(home), 'projects', false)
    // The directory of a Project is no link, as for its Schedules.
    for (const { name: project } of projects === undefined
      ? []
      : readdirSync(projects, { withFileTypes: true })
          .filter((one) => one.isDirectory())
          .sort((a, b) => (a.name < b.name ? -1 : 1))) {
      tried(project, part, () => {
        const directory = below(join(projects!, project), part, false)
        const files = ymls(directory)
        for (const file of files.slice(0, MOST_LISTED))
          tried(project, file, () => {
            const value = mapOf(join(directory!, file))
            if (value) take(project, value, file)
          })
        if (files.length > MOST_LISTED) unread.more.push({ project, count: files.length - MOST_LISTED })
      })
    }
  })
  return unread
}

/** The Topics of every Project of the Host home, and the files that cannot be used. */
export function readLearning(home: string): Learning {
  const topics: Topic[] = []
  return { topics, ...eachFile(home, 'learning', (project, value, file) => topics.push({ project, ...topicOf(value, file) })) }
}
