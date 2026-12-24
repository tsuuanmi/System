/**
 * The operator's names file: the label, the email and the limit resets of Accounts, by ref. It is only read. A reason
 * for refusing it names a place in the file and repeats nothing the file holds, because the page shows it.
 */
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'

export interface Named {
  label?: string
  email?: string
  /** Free limit resets; `until` is when one expires, as `toISOString` writes it. */
  resets?: { name?: string; until?: string }[]
}

export type Names = { result: Map<string, Named> } | { failed: string }

/** A larger file is refused: parsing it holds the server. */
const MOST_BYTES = 1024 * 1024
/** With `Z` or an offset: without one a time means another on another machine. */
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/

export async function readNames(path: string): Promise<Names> {
  try {
    return { result: namesIn(await textOf(path)) }
  } catch (error) {
    return { failed: (error as Error).message }
  }
}

async function textOf(path: string): Promise<string> {
  // Without O_NONBLOCK, opening a pipe waits for a writer.
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch(({ code }: NodeJS.ErrnoException) => {
    throw new Error(code === 'ENOENT' ? 'there is no such file' : `the file cannot be opened (${code})`)
  })
  try {
    const stat = await file.stat()
    must(stat.isFile(), 'it is not a file')
    must(stat.size <= MOST_BYTES, 'it is over 1 MiB')
    return await file.readFile('utf8')
  } finally {
    await file.close()
  }
}

function must(holds: boolean, otherwise: string): asserts holds {
  if (!holds) throw new Error(otherwise)
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const only = (value: object, fields: string[]) => Object.keys(value).every((key) => fields.includes(key))

function namesIn(text: string): Map<string, Named> {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    // The parser's own message quotes the file.
    throw new Error('it is not JSON')
  }
  must(isObject(file), 'it is not an object')
  return new Map(Object.entries(file).map(([ref, entry], n) => [ref, namedIn(entry, `entry ${n + 1}`)]))
}

function namedIn(entry: unknown, at: string): Named {
  must(isObject(entry), `${at} is not an object`)
  must(only(entry, ['label', 'email', 'resets']), `${at} has a field that is not label, email or resets`)
  const { label, email, resets } = entry
  must(resets === undefined || Array.isArray(resets), `${at}: resets is not a list`)
  return given({ label: textIn(label, `${at}: label`), email: textIn(email, `${at}: email`), resets: resets?.map((reset) => resetIn(reset, at)) })
}

function resetIn(reset: unknown, at: string): { name?: string; until?: string } {
  must(isObject(reset), `${at}: a reset is not an object`)
  must(only(reset, ['name', 'until']), `${at}: a reset has a field that is not name or until`)
  const { name, until } = reset
  must(until === undefined || (typeof until === 'string' && TIME.test(until) && !Number.isNaN(Date.parse(until))), `${at}: until of a reset is not a time such as 2026-12-25T07:59:00Z`)
  return given({ name: textIn(name, `${at}: name of a reset`), until: until === undefined ? undefined : new Date(until as string).toISOString() })
}

/** A blank text is none. */
function textIn(value: unknown, what: string): string | undefined {
  must(value === undefined || typeof value === 'string', `${what} is not text`)
  return (value as string | undefined)?.trim() || undefined
}

/** Without the fields that have no value. */
const given = <T extends object>(fields: T) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T
