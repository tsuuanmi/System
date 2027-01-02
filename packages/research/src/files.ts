/**
 * The readers of the files of the Host home that a person or a program outside the Host writes, for the dashboard and for the
 * operations that read research. Each reads one file or directory at a time and follows no link that it is not told to.
 */
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { join, sep } from 'node:path'
import { isScalar, parseDocument, visit } from 'yaml'

/** A reason that is told. It never repeats a line of a file: a line can hold an email. */
export class Refused extends Error {}
export const refused = (why: string) => new Refused(why)
export const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'

/** What is told of a fault, in no word of a file. */
export const whyOf = (error: unknown) => (error instanceof Refused ? error.message.trim() : `a file could not be read or written (${codeOf(error)})`)

/** The most a file may hold: parsing a larger one would hold the reader. */
export const MOST_FILE = 1024 * 1024

/** The most files of one directory that are read; the rest are counted. */
export const MOST_LISTED = 200
export const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

interface Read {
  path: string
  bytes: Buffer
}
/** What a file holds, or nothing when there is none. `most`: the bytes that it may have. */
export function read(path: string, what: string, most = MOST_FILE): Read | undefined {
  let fd: number | undefined
  try {
    const real = realpathSync(path)
    // Not blocking: opening a named pipe would hold the reader.
    fd = openSync(real, constants.O_RDONLY | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw refused(`${what} is not a file`)
    if (stat.size > most) throw refused(`${what} is over ${most / 1024 / 1024} MiB`)
    const bytes = readFileSync(fd)
    if (!isUtf8(bytes)) throw refused(`${what} is not UTF-8`)
    return { path: real, bytes }
  } catch (error) {
    if (error instanceof Refused) throw error
    if (codeOf(error) === 'ENOENT') return undefined
    throw refused(`${what} could not be read (${codeOf(error)})`)
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** The document of a text; a fault is told by its kind and place only, since the parser's own words quote the file. */
export function parsed(text: string, what: string, uniqueKeys = true) {
  const document = parseDocument(text, { logLevel: 'error', uniqueKeys })
  const [fault] = document.errors
  if (fault)
    throw refused(
      `${what} is not YAML that can be read: ${fault.code}${fault.linePos ? ` at line ${fault.linePos[0].line}, column ${fault.linePos[0].col}` : ''}`,
    )
  try {
    return { document, value: document.toJS() as unknown }
  } catch {
    throw refused(`${what} is not YAML that can be read`)
  }
}

/** The names that end in `.yml`, in the order the Host asks them; none without a directory. */
export const ymls = (directory: string | undefined) =>
  directory === undefined
    ? []
    : readdirSync(directory)
        .filter((file) => file.endsWith('.yml'))
        .sort()

/** A directory below one that is checked. It is no link: only the directory of a Schedule may be one, to a place below `within`. */
export function below(parent: string, part: string, within?: string): string | undefined {
  const path = join(parent, part)
  const found = lstatSync(path, { throwIfNoEntry: false })
  if (!found) return undefined
  if (found.isDirectory()) return path
  // One to nothing is said as any other that leads nowhere it may.
  if (found.isSymbolicLink() && within !== undefined && existsSync(path)) {
    const real = realpathSync(path)
    if (real.startsWith(within + sep) && lstatSync(real).isDirectory()) return real
  }
  throw refused(`the directory ${part} is a link to another place, or no directory`)
}

/** Whether a map of the document holds a key twice, which the Host refuses. */
export function keyTwice(document: ReturnType<typeof parsed>['document']): boolean {
  let twice = false
  visit(document, {
    Map(_, map) {
      const keys = map.items.flatMap(({ key }) => (isScalar(key) ? [key.value] : []))
      if (new Set(keys).size === keys.length) return
      twice = true
      return visit.BREAK
    },
  })
  return twice
}
