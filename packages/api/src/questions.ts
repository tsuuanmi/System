/** The one rule of which files of a Schedule's directory are Questions, for the Schedule and for the clients that read the same directory. */
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** A `.yml` entry: a Question with its Task, or why it is none. */
export type QuestionEntry = { file: string; path: string } & ({ text: string; task: Record<string, unknown>; refusal?: undefined } | { refusal: string })

/** Why a Schedule passes over a Question whose Task holds `round`. Its results still belong to its title, so the file stays a Question for who reads those. */
export const HOLDS_ROUND = 'holds round, which no Task takes: remove the line'

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** The Topic and the Question that a file named `<topic>--<question>.yml` gives. Any other file is of the Topic named as its Schedule. */
export function pairOf(file: string): { topic: string; question: string } | undefined {
  const [topic, question, ...more] = file.slice(0, -'.yml'.length).split('--')
  return !more.length && slug.test(topic!) && slug.test(question ?? '') ? { topic: topic!, question: question! } : undefined
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The entries whose name ends in `.yml`, by the order of their code units. Any such name is a Question when the entry is a file
 * that holds a map with a title. `parse` reads YAML and words its own fault. Each file is awaited, so many of them do not hold the thread.
 */
export async function* questionEntries(directory: string, parse: (text: string) => unknown): AsyncGenerator<QuestionEntry> {
  for (const file of (await readdir(directory)).filter((file) => file.endsWith('.yml')).sort()) {
    const path = join(directory, file)
    let entry: QuestionEntry
    try {
      // Asked before it is opened: reading a pipe would wait for a writer.
      if (!(await stat(path)).isFile()) throw new Error('is not a file')
      const text = await readFile(path, 'utf8')
      const task = parse(text)
      if (!isMap(task)) throw new Error('is not a YAML map')
      if (typeof task.title !== 'string' || !task.title.trim()) throw new Error('has no title that is text')
      entry = { file, path, text, task }
    } catch (error) {
      entry = { file, path, refusal: error instanceof Error ? error.message : String(error) }
    }
    yield entry
  }
}
