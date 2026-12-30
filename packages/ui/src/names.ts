/**
 * The operator's names file: the label and the email of Accounts, by ref. Nothing here
 * writes it. A reason for refusing it names a place in the file and repeats nothing the file holds, because the page
 * shows it.
 */
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs'

export interface Named {
  label?: string
  email?: string
}

export type Names = { result: Map<string, Named> } | { failed: string }

/** A larger file is refused: parsing it holds the server. */
const MOST_BYTES = 1024 * 1024
const MOST_LABEL = 40
/** What a page draws as nothing: controls, format and filler characters, and the empty Braille pattern. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu
/** The form of a ref, `name/number`. */
const REF = /^[\w-]+\/\d+$/

export async function readNames(path: string): Promise<Names> {
  try {
    return { result: namesIn(textOf(path)) }
  } catch (error) {
    return { failed: (error as Error).message }
  }
}

/** The text of a file of at most 1 MiB, of UTF-8. A pipe does not hold it up. */
function textOf(path: string): string {
  let file: number
  try {
    // Without O_NONBLOCK, opening a pipe waits for a writer.
    file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    throw new Error(code === 'ENOENT' ? 'there is no such file' : `the file cannot be opened (${code})`)
  }
  try {
    const stat = fstatSync(file)
    must(stat.isFile(), 'it is not a file')
    must(stat.size <= MOST_BYTES, 'it is over 1 MiB')
    const bytes = readFileSync(file)
    try {
      // Read leniently, a wrong byte would show as U+FFFD. A BOM stays, and is not JSON.
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      throw new Error('it is not UTF-8')
    }
  } finally {
    closeSync(file)
  }
}

function must(holds: boolean, otherwise: string): asserts holds {
  if (!holds) throw new Error(otherwise)
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function namesIn(text: string): Map<string, Named> {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    // The parser's own message quotes the file.
    throw new Error('it is not JSON')
  }
  // `JSON.parse` keeps the last of two alike keys, and says nothing of the first.
  must(literalsIn(text) === stringsIn(file), 'a key stands twice in it')
  must(isObject(file), 'it is not an object')
  const labels = new Set<string>()
  return new Map(
    Object.entries(file).map(([ref, entry], n) => {
      const at = `entry ${n + 1}`
      const named = namedIn(entry, at)
      if (named.label !== undefined) {
        const seen = seenAs(named.label)
        must(!REF.test(seen) || seen === ref, `${at}: label has the form of the ref of another Account`)
        must(!labels.has(seen), `${at}: label is also that of another entry`)
        labels.add(seen)
      }
      return [ref, named]
    }),
  )
}

/** How many string literals a JSON text holds. */
const literalsIn = (json: string) => json.match(/"[^"\\]*(?:\\.[^"\\]*)*"/g)?.length ?? 0

/** How many strings, keys among them, a parsed JSON value holds; without recursion, which a deep one would end. */
function stringsIn(value: unknown): number {
  const left = [value]
  let count = 0
  while (left.length) {
    const one = left.pop()
    if (typeof one === 'string') count++
    else if (typeof one === 'object' && one !== null) {
      for (const inner of Object.values(one)) {
        if (!Array.isArray(one)) count++
        left.push(inner)
      }
    }
  }
  return count
}

function namedIn(entry: unknown, at: string): Named {
  must(isObject(entry), `${at} is not an object`)
  // `resets` is left out, whatever it holds: a quota reading tells of them.
  must(
    Object.keys(entry).every((key) => ['label', 'email', 'resets'].includes(key)),
    `${at} has a field that is not label or email`,
  )
  const { label, email } = entry
  return given({ label: labelIn(label, at), email: textIn(email, `${at}: email`) })
}

/** A text as a reader of the page sees it: two that look the same are the same. */
const seenAs = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').replace(HIDDEN, '').replace(/ +/g, ' ').trim()

/** A label stands for a ref, so one that shows nothing or is very long would hide which Account is meant. */
function labelIn(value: unknown, at: string): string | undefined {
  if (value === undefined) return
  const label = textIn(value, `${at}: label`)
  // The length first: what follows is then done on a short text only.
  must(label === undefined || [...label].length <= MOST_LABEL, `${at}: label is over ${MOST_LABEL} characters`)
  must(label !== undefined && seenAs(label) !== '', `${at}: label shows nothing`)
  return label
}

/** A blank text is none. */
function textIn(value: unknown, what: string): string | undefined {
  must(value === undefined || typeof value === 'string', `${what} is not text`)
  return (value as string | undefined)?.trim() || undefined
}

/** Without the fields that have no value. */
const given = <T extends object>(fields: T) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T
