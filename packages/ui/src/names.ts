/**
 * The operator's names file: the label, the email and the limit resets of Accounts, by ref. All that is written of it is
 * one label. A reason for refusing it names a place in the file and repeats nothing the file holds, because the page
 * shows it.
 */
import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'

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
const TIME = /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/
const MOST_RESETS = 20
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

/** The text of a file of at most `most` bytes, 1 MiB, of UTF-8. A pipe does not hold it up. */
export function textOf(path: string, most = MOST_BYTES): string {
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
    must(stat.size <= most, 'it is over 1 MiB')
    const bytes = readFileSync(file)
    try {
      // Read leniently, a wrong byte would be written back as U+FFFD by the next save. A BOM stays, and is not JSON.
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      throw new Error('it is not UTF-8')
    }
  } finally {
    closeSync(file)
  }
}

/**
 * Give the Account `ref` the label `label`, or none when it is empty; all else the file holds stays. The file is read,
 * changed and replaced without a pause, so two saves do not cross. A file that is refused, or that somebody else changed
 * meanwhile, is not written over.
 */
export function writeLabel(path: string, ref: string, label: string): void {
  const [target, there] = fsOf(() => {
    const there = lstatSync(path, { throwIfNoEntry: false }) !== undefined
    // A link stays a link: what it names is replaced.
    return [there ? realpathSync(path) : path, there] as const
  })
  let text = '{}'
  if (there) {
    try {
      text = textOf(target)
      namesIn(text)
    } catch (error) {
      throw new Error(`the names file is refused: ${(error as Error).message}`)
    }
  }
  const file = JSON.parse(text) as Record<string, Record<string, unknown>>
  if (label === '' && !Object.hasOwn(file, ref)) return
  const entry = { ...(Object.hasOwn(file, ref) ? file[ref] : {}) }
  if (label === '') delete entry.label
  else entry.label = label.trim() || label
  file[ref] = entry
  const next = `${JSON.stringify(file, null, 2)}\n`
  try {
    namesIn(next)
  } catch (error) {
    // The file was taken as it was, so what is refused is the new label: the number of its entry says nothing.
    throw new Error((error as Error).message.replace(/^entry \d+: /, ''))
  }
  must(Buffer.byteLength(next) <= MOST_BYTES, 'the file would be over 1 MiB')
  fsOf(() =>
    replace(target, next, () => {
      must(
        there ? holds(target, text) : lstatSync(path, { throwIfNoEntry: false }) === undefined,
        'the names file was changed by somebody else during this save: save once more',
      )
    }),
  )
}

/** Whether the file can be read and has this text. */
function holds(path: string, text: string): boolean {
  try {
    return textOf(path) === text
  } catch {
    return false
  }
}

/** What `act` gives; a failure of the file system is said without the path, which the page does not show. */
export function fsOf<T>(act: () => T): T {
  try {
    return act()
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    throw code === undefined ? error : new Error(`the file cannot be written (${code})`)
  }
}

/** Put `text` in place of the file in one step, at mode 0600, unless `check`, right before that step, throws. */
export function replace(path: string, text: string, check = () => {}): void {
  const next = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const file = openSync(next, 'wx', 0o600)
    try {
      // The umask may have taken from the mode of `open`.
      fchmodSync(file, 0o600)
      writeFileSync(file, text)
      fsyncSync(file)
    } finally {
      closeSync(file)
    }
    check()
    renameSync(next, path)
  } finally {
    rmSync(next, { force: true })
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
  // `JSON.parse` keeps the last of two alike keys, and a save would then drop the first.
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
export const literalsIn = (json: string) => json.match(/"[^"\\]*(?:\\.[^"\\]*)*"/g)?.length ?? 0

/** How many strings, keys among them, a parsed JSON value holds; without recursion, which a deep one would end. */
export function stringsIn(value: unknown): number {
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
  must(only(entry, ['label', 'email', 'resets']), `${at} has a field that is not label, email or resets`)
  const { label, email, resets } = entry
  must(resets === undefined || Array.isArray(resets), `${at}: resets is not a list`)
  must(resets === undefined || resets.length <= MOST_RESETS, `${at}: resets are more than ${MOST_RESETS}`)
  return given({ label: labelIn(label, at), email: textIn(email, `${at}: email`), resets: resets?.map((reset) => resetIn(reset, at)) })
}

function resetIn(reset: unknown, at: string): { name?: string; until?: string } {
  must(isObject(reset), `${at}: a reset is not an object`)
  must(only(reset, ['name', 'until']), `${at}: a reset has a field that is not name or until`)
  const { name, until } = reset
  must(until === undefined || (typeof until === 'string' && isTime(until)), `${at}: until of a reset is not a time such as 2026-12-25T07:59:00Z`)
  return given({ name: textIn(name, `${at}: name of a reset`), until: until === undefined ? undefined : new Date(until as string).toISOString() })
}

/** `Date.parse` moves a day that its month does not have, such as 30 February, to the next month. */
function isTime(text: string): boolean {
  const date = TIME.exec(text)?.[1]
  if (date === undefined || Number.isNaN(Date.parse(text))) return false
  const day = Date.parse(date)
  return !Number.isNaN(day) && new Date(day).toISOString().startsWith(date)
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
