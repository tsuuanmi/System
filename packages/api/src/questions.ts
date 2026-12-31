/** The one rule of which files of a Schedule's directory are Questions, for the Schedule and for the clients that read the same directory. */
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'

/** A `.yml` entry: a Question with its Task, or why it is none. */
export type QuestionEntry = { file: string; path: string } & (
  | { text: string; task: Record<string, unknown>; refusal?: undefined }
  | { refusal: string; unread?: 'link' | 'size' }
)

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** The Topic and the Question that a file named `<topic>--<question>.yml` gives. Any other file is of the Topic named as its Schedule. */
export function pairOf(file: string): { topic: string; question: string } | undefined {
  const [topic, question, ...more] = file.slice(0, -'.yml'.length).split('--')
  return !more.length && slug.test(topic!) && slug.test(question ?? '') ? { topic: topic!, question: question! } : undefined
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The names that end in `.yml`, by the order of their code units. */
export const questionFiles = async (directory: string) => (await readdir(directory)).filter((file) => file.endsWith('.yml')).sort()

/**
 * What a `.yml` entry is: any is a Question when it is a file that holds a map with a title. `parse` reads YAML and words its own
 * fault. With `within` a link out of that directory and a file over 1 MiB are not read, and `unread` says which.
 */
export async function questionEntry(directory: string, file: string, parse: (text: string) => unknown, within?: string): Promise<QuestionEntry> {
  const path = join(directory, file)
  try {
    // Asked before it is opened: reading a pipe would wait for a writer.
    const found = await stat(path)
    if (!found.isFile()) throw new Error('is not a file')
    if (within !== undefined && !(await realpath(path)).startsWith(within + sep))
      return { file, path, unread: 'link', refusal: 'is a link out of the Schedules of this Project' }
    if (within !== undefined && found.size > 1024 * 1024) return { file, path, unread: 'size', refusal: 'is over 1 MiB' }
    const text = await readFile(path, 'utf8')
    const task = parse(text)
    if (!isMap(task)) throw new Error('is not a YAML map')
    if (typeof task.title !== 'string' || !task.title.trim()) throw new Error('has no title that is text')
    return { file, path, text, task }
  } catch (error) {
    const { errno, code, message } = error as NodeJS.ErrnoException
    return { file, path, refusal: errno === undefined ? message : `could not be read (${code})` }
  }
}

/** The entry of each of these names. Each file is awaited, so many of them do not hold the thread. */
export async function* questionEntries(directory: string, parse: (text: string) => unknown): AsyncGenerator<QuestionEntry> {
  for (const file of await questionFiles(directory)) yield questionEntry(directory, file, parse)
}
