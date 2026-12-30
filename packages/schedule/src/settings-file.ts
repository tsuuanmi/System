/**
 * The entries of `schedules` in the config of the row `schedule` in `<home>/cordis.patch.yml`, read and changed in the text of
 * the file: only the entry asked for is changed, added or taken out, so that every other byte stays. The operations and the
 * dashboard both write by this. A write reads and writes without giving way to another, so two calls of a process never cross.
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
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isUtf8 } from 'node:buffer'
import { isMap, isScalar, isSeq, parseDocument, stringify, type CST, type Pair, type Scalar, type YAMLMap, type YAMLSeq } from 'yaml'
import { machineCalendar, parseTimes, type Calendar } from './calendar.ts'

/** A reason that the page says. It never repeats a line of a file: a line can hold an email. */
export class Refused extends Error {}
export const refused = (why: string) => new Refused(why)
export const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'

/** The most a file may hold: parsing a larger one would hold the page. */
export const MOST_FILE = 1024 * 1024
const MOST_AT = 200
/** How much of a text of a file the view holds. */
const MOST_SHOWN = 300

export interface Read {
  path: string
  bytes: Buffer
  mode: number
}
/** The lines of an entry that was taken out, as they were, and where they stood. */
export interface Taken {
  after: string | null
  /** The empty lines that went with it, before and behind. */
  lead: string
  trail: string
  /** Lines that belong to no entry and stayed: those between the entry before and this one, or for the first between it and the next. */
  above: string
  below: string
  indent: number
  block: string
}
/** Called before a file is put in its place, with which one, and halfway through a move; for tests. */
export type Step = (file: 'aside' | 'settings' | 'question' | 'moved') => void

/** What a file holds, or nothing when there is none. */
export function read(path: string, what: string): Read | undefined {
  let fd: number | undefined
  try {
    const real = realpathSync(path)
    // Not blocking: opening a named pipe would hold the page.
    fd = openSync(real, constants.O_RDONLY | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw refused(`${what} is not a file`)
    if (stat.size > MOST_FILE) throw refused(`${what} is over 1 MiB`)
    const bytes = readFileSync(fd)
    if (!isUtf8(bytes)) throw refused(`${what} is not UTF-8`)
    return { path: real, bytes, mode: stat.mode & 0o7777 }
  } catch (error) {
    if (error instanceof Refused) throw error
    if (codeOf(error) === 'ENOENT') return undefined
    throw refused(`${what} could not be read (${codeOf(error)})`)
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/**
 * Put a whole new file in the place of the one that was read, or where there was none, unless somebody changed that
 * meanwhile. A link stays: the file it names is replaced.
 */
export function write(path: string, what: string, text: string, before: Read | undefined, mode: number, step: () => void): void {
  // One that is larger could not be read again.
  if (Buffer.byteLength(text) > MOST_FILE) throw refused(`${what} would be over 1 MiB`)
  const target = before?.path ?? path
  const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`
  try {
    // Nothing was read through it, and the new file would take its place.
    if (!before && lstatSync(path, { throwIfNoEntry: false })) throw refused(`${what} is a link to nothing`)
    const fd = openSync(temporary, 'wx', 0o600)
    try {
      writeFileSync(fd, text)
      fchmodSync(fd, mode)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    step()
    const now = read(path, what)
    if (now?.path !== before?.path || (before && !now!.bytes.equals(before.bytes)))
      throw refused(`${what} was changed by somebody else during this call: try once more`)
    renameSync(temporary, target)
    // So that the rename is on disk before the next write is.
    const directory = openSync(dirname(target), 'r')
    try {
      fsyncSync(directory)
    } finally {
      closeSync(directory)
    }
  } catch (error) {
    throw error instanceof Refused ? error : refused(`${what} could not be written (${codeOf(error)})`)
  } finally {
    rmSync(temporary, { force: true })
  }
}

/** The document of a text; a fault is told by its kind and place only, since the parser's own words quote the file. */
export function parsed(text: string, what: string, uniqueKeys = true) {
  const document = parseDocument(text, { keepSourceTokens: true, logLevel: 'error', uniqueKeys })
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

export interface Settings {
  value: unknown
  /** Where in `value` the row is. */
  row: number
  /** The pair `schedules` of the config of the row. */
  pair: Pair<unknown, YAMLSeq>
  entries: Record<string, unknown>[]
}

const isRow = (item: unknown) => isMap(item) && (item as YAMLMap).get('id') === 'schedule'

function settingsIn(text: string): Settings {
  const { document, value } = parsed(text, 'the settings file')
  const top = document.contents
  const rows = isSeq(top) ? top.items.flatMap((item, n) => (isRow(item) ? [n] : [])) : []
  const none = refused('the settings file does not hold one row schedule')
  if (rows.length !== 1) throw none
  const config = ((top as YAMLSeq).items[rows[0]!] as YAMLMap).get('config')
  if (!isMap(config)) throw none
  const pair = config.items.find((one) => isScalar(one.key) && one.key.value === 'schedules') as Settings['pair'] | undefined
  if (!pair || !isSeq(pair.value)) throw refused('the row schedule of the settings has no list of schedules')
  const entries = (value as { config: { schedules: Settings['entries'] } }[])[rows[0]!]!.config.schedules
  return { value, row: rows[0]!, pair, entries }
}

/** Which entry has this name. */
export function place({ entries }: Settings, name: unknown): number {
  const found = entries.flatMap((entry, n) => (typeof name === 'string' && entry?.name === name ? [n] : []))
  if (!found.length) throw refused('the settings have no Schedule of this name')
  if (found.length > 1) throw refused('the name of this Schedule stands twice in the settings')
  return found[0]!
}

/** The mark some editors begin a file with. The parser would count it as a column, so it is set aside and put back. */
const BOM = '\uFEFF'
const unmarked = (text: string) => (text.startsWith(BOM) ? text.slice(1) : text)

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1
const lineEnd = (text: string, at: number) => text.indexOf('\n', at) + 1 || text.length
const splice = (text: string, start: number, end: number, by: string) => text.slice(0, start) + by + text.slice(end)
const eolOf = (text: string) => /\r?\n/.exec(text)?.[0] ?? '\n'
const isBlank = (text: string) => /^([ \t]*\r?\n)*$/.test(text)
/** How far in the comment is that begins on this line, if one does. */
const commentAt = (text: string, at: number) => /^([ \t]*)#/.exec(text.slice(at, lineEnd(text, at)))?.[1]!.length

/** Where the last value in a node ends, without the comments and empty lines after it. */
function endOf(text: string, node: unknown): number {
  if (isMap(node) && !node.flow && node.items.length) return endOf(text, node.items.at(-1)!.value)
  if (isSeq(node) && !node.flow && node.items.length) return endOf(text, node.items.at(-1))
  // By hand: a pattern anchored at the end takes time with the square of a long run of spaces before it.
  let end = (node as { range: [number, number, number] }).range[1]
  while (end > 0 && ' \t\r\n'.includes(text[end - 1]!)) end--
  return end
}

interface Block {
  start: number
  end: number
  indent: number
}

/**
 * The lines of each entry: the comments directly above its mark `- ` and as far in, its fields, and the comments
 * directly under them that are farther in.
 */
function blocksOf(text: string, { pair }: Settings): Block[] {
  const seq = pair.value!
  if (seq.flow) {
    if (seq.items.length) throw refused('the list of schedules is written in brackets: write each entry on lines of its own that begin with "- "')
    return []
  }
  let free = 0
  return (seq.srcToken as CST.BlockSequence).items.flatMap(({ start: marks }, n) => {
    const mark = marks.find(({ type }) => type === 'seq-item-ind')
    if (!mark) return []
    let start = lineStart(text, mark.offset)
    const indent = mark.offset - start
    while (start > free && commentAt(text, lineStart(text, start - 1)) === indent) start = lineStart(text, start - 1)
    let end = lineEnd(text, endOf(text, seq.items[n]))
    while ((commentAt(text, end) ?? 0) > indent) end = lineEnd(text, end)
    free = end
    return [{ start, end, indent }]
  })
}

/** The lines without the first `from` spaces of each, and with `to` in their place. */
const indented = (block: string, from: number, to: number) => block.replace(new RegExp(`^ {${from}}`, 'gm'), ' '.repeat(to))

/** The list without entry `n`, and what was taken, as it is kept. */
export function take(text: string, settings: Settings, n: number): { text: string; kept: Taken } {
  const blocks = blocksOf(text, settings)
  const { start, end, indent } = blocks[n]!
  const kept = {
    after: n === 0 ? null : String(settings.entries[n - 1]!.name),
    lead: '',
    trail: '',
    above: '',
    below: '',
    indent,
    block: text.slice(start, end),
  }
  if (blocks.length === 1) {
    const colon = (settings.pair as { srcToken?: CST.CollectionItem }).srcToken!.sep!.find(({ type }) => type === 'map-value-ind')!.offset + 1
    // Directly under the key the brackets stand beside it, and else where the entry stood.
    const without =
      start === lineEnd(text, colon)
        ? splice(splice(text, start, end, ''), colon, colon, ' []')
        : splice(text, start, end, `${' '.repeat(indent)}[]${eolOf(text)}`)
    return { text: without, kept }
  }
  const between = n === 0 ? text.slice(end, blocks[1]!.start) : text.slice(blocks[n - 1]!.end, start)
  if (!isBlank(between)) kept[n === 0 ? 'below' : 'above'] = between
  else if (n === 0) {
    kept.trail = between
    return { text: splice(text, start, blocks[1]!.start, ''), kept }
  } else {
    kept.lead = between
    return { text: splice(text, blocks[n - 1]!.end, end, ''), kept }
  }
  return { text: splice(text, start, end, ''), kept }
}

/** The list with a kept entry back where it stood, and at which place it then is. */
export function put(text: string, settings: Settings, kept: Taken): { text: string; n: number } {
  const blocks = blocksOf(text, settings)
  if (!blocks.length) {
    const [open, close] = settings.pair.value!.range!
    if (text.slice(open, close).includes('#')) throw refused('the empty list of schedules holds a comment inside its brackets: change it by hand')
    const line = lineStart(text, open)
    // `[]` on a line of its own gives way to the entry; beside the key, the entry goes under that line.
    if (text.slice(line, open).trim() === '') {
      const note = text.slice(close, lineEnd(text, close)).trimStart()
      return { text: splice(text, line, lineEnd(text, close), (note.startsWith('#') ? text.slice(line, open) + note : '') + kept.block), n: 0 }
    }
    const without = splice(text, text.slice(0, open).trimEnd().length, close, '')
    const at = lineEnd(without, line)
    return { text: splice(without, at, at, kept.block), n: 0 }
  }
  const block = indented(kept.block, kept.indent, blocks[0]!.indent)
  // Lines that belong to no entry and still stand there stay on the side of the entry they were on.
  if (kept.after === null) {
    const at = blocks[0]!.start - (text.endsWith(kept.below, blocks[0]!.start) ? kept.below.length : 0)
    return { text: splice(text, at, at, block + kept.trail), n: 0 }
  }
  const found = settings.entries.findIndex((entry) => entry?.name === kept.after)
  const n = found === -1 ? blocks.length - 1 : found
  const at = blocks[n]!.end + (found !== -1 && text.startsWith(kept.above, blocks[n]!.end) ? kept.above.length : 0)
  return { text: splice(text, at, at, kept.lead + block), n: n + 1 }
}

/** Set a field of the entry `n` where it stands; null takes it out. */
function setField(text: string, settings: Settings, n: number, key: string, value: string | number | boolean | null): string {
  const map = settings.pair.value!.items[n] as unknown as YAMLMap
  const startOf = (pair: Pair) => (pair.key as Scalar).range![0]
  const at = map.items.findIndex((pair) => isScalar(pair.key) && pair.key.value === key)
  const pair = map.items[at]
  if (value === null) {
    if (!pair) return text
    // The first field may stand on the line of the mark, or behind the brace. A comment behind it stays.
    if (at === 0) {
      const end = endOf(text, pair.value)
      const next = startOf(map.items[1]!)
      return splice(text, startOf(pair), text.slice(end, next).includes('#') ? end + /^,?[ \t]*/.exec(text.slice(end, next))![0].length : next, '')
    }
    if (map.flow) {
      const [from, to] = [endOf(text, map.items[at - 1]!.value), endOf(text, pair.value)]
      if (text.slice(from, to).includes('#')) throw refused(`${key} of this entry is written in a way that is changed by hand only`)
      return splice(text, from, to, '')
    }
    return splice(text, lineStart(text, startOf(pair)), lineEnd(text, endOf(text, pair.value)), '')
  }
  if (pair) {
    const scalar = pair.value as Scalar
    // A tag may give the text another meaning, as `!!js` does for the Host.
    if (!isScalar(scalar) || scalar.tag || scalar.type === 'BLOCK_FOLDED' || scalar.type === 'BLOCK_LITERAL')
      throw refused(`${key} of this entry is written in a way that is changed by hand only`)
    const written = typeof value !== 'string' ? String(value) : scalar.type === 'QUOTE_SINGLE' ? `'${value.replaceAll("'", "''")}'` : JSON.stringify(value)
    return splice(text, scalar.range![0], scalar.range![1], written)
  }
  if (map.flow) {
    const end = endOf(text, map.items.at(-1)!.value)
    return splice(text, end, end, `, ${key}: ${value}`)
  }
  const column = startOf(map.items[0]!) - lineStart(text, startOf(map.items[0]!))
  const end = lineEnd(text, endOf(text, map))
  return splice(text, end, end, `${' '.repeat(column)}${key}: ${value}${eolOf(text)}`)
}

/** The text with these fields of the entry `n` set, null taking one out, and the entry it then is. A field that is so already is left as it is written. */
export function withFields(
  { text, settings }: Pick<Opened, 'text' | 'settings'>,
  n: number,
  fields: Record<string, string | number | boolean | null | undefined>,
): { text: string; entry: Record<string, unknown> } {
  const entry = { ...settings.entries[n]! }
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || (value ?? undefined) === entry[key]) continue
    text = setField(text, settingsIn(text), n, key, value)
    if (value === null) delete entry[key]
    else entry[key] = value
  }
  return { text, entry }
}

/** The text with this entry at the end of the list. */
export function withEntry({ text, settings }: Pick<Opened, 'text' | 'settings'>, entry: object): string {
  const key = (settings.pair.key as Scalar).range![0]
  const indent = blocksOf(text, settings)[0]?.indent ?? key - lineStart(text, key) + 2
  const block = stringify([entry], { lineWidth: 0 })
    .replace(/^(?=.)/gm, ' '.repeat(indent))
    .replaceAll('\n', eolOf(text))
  // After no entry of a name, so at the end.
  return put(text, settings, { after: '', lead: '', trail: '', above: '', below: '', indent, block }).text
}

export const shown = (value: unknown) =>
  typeof value === 'string' && value.length > MOST_SHOWN ? `${value.slice(0, MOST_SHOWN)}…` : typeof value === 'string' ? value : undefined

/** The Projects that the row `work` of the settings names as workspaces: the Host admits no Work of another. */
export function workspacesOf({ value }: Settings): string[] {
  const workspaces = (value as { id?: unknown; config?: { workspaces?: unknown } }[]).find((row) => row?.id === 'work')?.config?.workspaces
  return Array.isArray(workspaces) ? workspaces.map((one: { name?: unknown; path?: unknown }) => String(one?.name ?? basename(String(one?.path)))) : []
}

/** The settings file as one read found it. */
interface Opened {
  before: Read
  text: string
  /** The end of line that `text` has at its end and the file has not. */
  added: string
  mark: string
  settings: Settings
}

interface Io {
  calendar?: Calendar
  now?: () => number
  step?: Step
}

/** The settings file of a home, read at each call. */
export function settingsFile(home: string, { calendar = machineCalendar(process.platform, Date.now), now = Date.now, step = () => {} }: Io = {}) {
  const file = join(home, 'cordis.patch.yml')

  /** The settings as they are now. */
  function open(): Opened {
    const before = read(file, 'the settings file')
    if (!before) throw refused('there is no cordis.patch.yml in the Host home')
    const whole = before.bytes.toString()
    const given = unmarked(whole)
    const mark = whole.slice(0, whole.length - given.length)
    // Worked on with an end of line at its end, which is taken off again.
    const added = given.endsWith('\n') ? '' : eolOf(given)
    const text = given + added
    return { before, text, added, mark, settings: settingsIn(text) }
  }

  /** The settings as they are now; nothing where the home has no such file, or the file no row of the Schedules. */
  function there(): Settings | undefined {
    const before = read(file, 'the settings file')
    if (!before) return undefined
    const text = `${unmarked(before.bytes.toString())}\n`
    const top = parsed(text, 'the settings file').document.contents
    return isSeq(top) && top.items.some(isRow) ? settingsIn(text) : undefined
  }

  /**
   * The write of the new text of the settings, given only when it says just the entries that are meant, so that nothing
   * is kept aside for a change that is not made.
   */
  function saving({ before, added, mark, settings }: Opened, text: string, entries: unknown[]): () => void {
    const meant = structuredClone(settings.value) as { config: { schedules: unknown[] } }[]
    meant[settings.row]!.config.schedules = entries
    let found: unknown
    try {
      found = parsed(text, 'the settings file').value
    } catch {
      // Said below.
    }
    if (!isDeepStrictEqual(found, meant))
      throw refused('the settings file is written in a way that this change would break, such as with an anchor that another entry uses: change it by hand')
    return () =>
      write(file, 'the settings file', mark + (added && text.endsWith(added) ? text.slice(0, -added.length) : text), before, before.mode, () =>
        step('settings'),
      )
  }

  /** The next `count` times of `at`, as the Host would read it on this machine. */
  async function times(at: unknown, count: number): Promise<string[]> {
    if (typeof at !== 'string' || !at.trim() || at.length > MOST_AT || at.startsWith('-') || /\p{Cc}/u.test(at))
      throw refused(`that is not a calendar expression: one line of at most ${MOST_AT} characters`)
    let found: string[]
    try {
      found = parseTimes(await calendar(at, { after: new Date(now()).toISOString(), count }))
    } catch (error) {
      throw refused((error as Error).message.slice(0, 300))
    }
    if (!found.length) throw refused('the expression never elapses')
    return found.slice(0, count)
  }

  return { open, there, saving, times }
}
