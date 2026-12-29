/**
 * The dashboard's edits of the Schedules: the entries of `schedules` in the config of the row `schedule` in
 * `<home>/cordis.patch.yml`. Only the entry asked for is changed or added, in the text of the file, so that every other byte
 * stays. A paused or deleted entry is kept, as it was written, in `ui/schedules-aside.yml`. Every file is read at each
 * call and no copy is kept; a write reads and writes without giving way to another, so two calls never cross.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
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
import { machineCalendar, parseTimes } from '@system/schedule/calendar'
import { isMap, isScalar, isSeq, parseDocument, stringify, type CST, type Pair, type Scalar, type YAMLMap, type YAMLSeq } from 'yaml'

/** A reason that the page says. It never repeats a line of a file: a line can hold an email. */
export class Refused extends Error {}
export const refused = (why: string) => new Refused(why)
export const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'

/** The most a file may hold: parsing a larger one would hold the page. */
export const MOST_FILE = 1024 * 1024
const MOST_AT = 200
/** The limits of `reports` of a research, as the Host has them: it refuses settings outside them. */
const MIN_REPORTS = 1
const MAX_REPORTS = 100
/** How much of a text of a file the view holds. */
const MOST_SHOWN = 300

interface Read {
  path: string
  bytes: Buffer
  mode: number
}
/** An entry kept aside: its lines as they were, and where they stood. */
interface Aside {
  id: string
  name: string
  as: 'paused' | 'deleted'
  since: string
  /** The entry it stood after; none for the first. */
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
/** `step` is called before a file is put in its place, with which one, and halfway through a move; for tests. */
interface Io {
  calendar?: ReturnType<typeof machineCalendar>
  now?: () => number
  step?: (file: 'aside' | 'settings' | 'question' | 'moved') => void
}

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
function write(path: string, what: string, text: string, before: Read | undefined, mode: number, step: () => void): void {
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

interface Settings {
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
function place({ entries }: Settings, name: unknown): number {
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
function take(
  text: string,
  settings: Settings,
  n: number,
): { text: string; kept: Pick<Aside, 'after' | 'lead' | 'trail' | 'above' | 'below' | 'indent' | 'block'> } {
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
function put(text: string, settings: Settings, kept: Aside): { text: string; n: number } {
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

/** Set `at` or `reports` of the entry `n` where it stands; `reports` null takes it out. */
function setField(text: string, settings: Settings, n: number, key: 'at' | 'reports', value: string | number | null): string {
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
      if (text.slice(from, to).includes('#')) throw refused('reports of this entry is written in a way that is changed by hand only')
      return splice(text, from, to, '')
    }
    return splice(text, lineStart(text, startOf(pair)), lineEnd(text, endOf(text, pair.value)), '')
  }
  if (pair) {
    const scalar = pair.value as Scalar
    // A tag may give the text another meaning, as `!!js` does for the Host.
    if (!isScalar(scalar) || scalar.tag || scalar.type === 'BLOCK_FOLDED' || scalar.type === 'BLOCK_LITERAL')
      throw refused(`${key} of this entry is written in a way that is changed by hand only`)
    const written = typeof value === 'number' ? String(value) : scalar.type === 'QUOTE_SINGLE' ? `'${value.replaceAll("'", "''")}'` : JSON.stringify(value)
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

export const shown = (value: unknown) =>
  typeof value === 'string' && value.length > MOST_SHOWN ? `${value.slice(0, MOST_SHOWN)}…` : typeof value === 'string' ? value : undefined
const fieldsOf = (entry: Record<string, unknown>) => ({
  name: shown(entry.name)!,
  project: shown(entry.project),
  workflow: shown(entry.workflow),
  at: shown(entry.at),
  reports: typeof entry.reports === 'number' && Number.isFinite(entry.reports) ? entry.reports : undefined,
})
const entryOf = (kept: Pick<Aside, 'block'>) => (parsed(kept.block, 'an entry kept aside').value as Record<string, unknown>[])[0]!

/** The Projects that the row `work` of the settings names as workspaces: the Host admits no Work of another. */
function workspacesOf({ value }: Settings): string[] {
  const workspaces = (value as { id?: unknown; config?: { workspaces?: unknown } }[]).find((row) => row?.id === 'work')?.config?.workspaces
  return Array.isArray(workspaces) ? workspaces.map((one: { name?: unknown; path?: unknown }) => String(one?.name ?? basename(String(one?.path)))) : []
}

export function createSchedules(home: string, { calendar = machineCalendar(process.platform, Date.now), now = Date.now, step = () => {} }: Io = {}) {
  const file = join(home, 'cordis.patch.yml')
  const asideFile = join(home, 'ui', 'schedules-aside.yml')

  function readAside(): { before: Read | undefined; kept: Aside[] } {
    const what = 'ui/schedules-aside.yml'
    const before = read(asideFile, what)
    if (!before) return { before, kept: [] }
    const value = parsed(before.bytes.toString(), what).value as { aside?: Aside[] } | null
    const texts = ['id', 'name', 'as', 'since', 'lead', 'trail', 'above', 'below', 'block'] as const
    if (!Array.isArray(value?.aside) || !value.aside.every((one) => texts.every((key) => typeof one?.[key] === 'string') && Number.isInteger(one.indent)))
      throw refused(`${what} is not as the dashboard wrote it`)
    return { before, kept: value.aside }
  }

  function writeAside(kept: Aside[], before: Read | undefined): void {
    mkdirSync(dirname(asideFile), { recursive: true, mode: 0o700 })
    // JSON is YAML, and keeps every byte of a text.
    write(asideFile, 'ui/schedules-aside.yml', `${JSON.stringify({ aside: kept }, null, 2)}\n`, before, 0o600, () => step('aside'))
  }

  /**
   * What the state file of a Schedule that is kept aside tells of what the Host does as it is taken up or put back.
   * `due`: the time it stored as the next, which fires at once when it has passed, and is kept only under the same `at`
   * and while no pending request was made for it.
   * `pending`: a request still to be sent, which goes at once. `retry`: the last Work may have failed, and is then asked
   * again at once. Nothing where the Host would refuse the file, or it cannot be read.
   */
  function resumedOf({ name, project, at }: Record<string, unknown>): { due?: string; pending?: true; retry?: true } {
    if (typeof name !== 'string' || !/^[a-z0-9-]+$/.test(name)) return {}
    try {
      interface Request {
        request?: { project?: unknown }
        firing?: unknown
        retry?: unknown
        retryAsked?: unknown
        due?: unknown
      }
      const state = JSON.parse(read(join(home, 'schedules', `${name}.json`), 'the state of the Schedule')?.bytes.toString() ?? 'null') as {
        next?: unknown
        at?: unknown
        nextAt?: unknown
        pending?: Request
        last?: Request
        settledFiring?: unknown
      } | null
      if (!Number.isSafeInteger(state?.next) || (state!.next as number) < 0) return {}
      const { nextAt, pending, last, settledFiring } = state!
      // The Host drops the stored time with the answer to the request that was made for it.
      const spent = pending !== undefined && !pending.retry && pending.due === nextAt
      const due = !spent && state!.at === at && typeof nextAt === 'string' && !Number.isNaN(Date.parse(nextAt)) ? nextAt : undefined
      // The Host drops a request for another Project, and asks nothing again in one.
      const sends = pending !== undefined && pending.request?.project === project
      const retry = !pending && last !== undefined && !last.retry && !last.retryAsked && last.request?.project === project && settledFiring !== last.firing
      return { ...(due === undefined ? {} : { due }), ...(sends ? { pending: true } : {}), ...(retry ? { retry: true } : {}) }
    } catch {
      return {}
    }
  }

  /** The settings as they are now. */
  function open() {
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

  /**
   * The write of the new text of the settings, given only when it says just the entries that are meant, so that nothing
   * is kept aside for a change that is not made.
   */
  function saving({ before, added, mark, settings }: ReturnType<typeof open>, text: string, entries: unknown[]): () => void {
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

  /** Whether a kept entry is one that the settings hold, as after a stop between the two writes. */
  function held(entries: Settings['entries']) {
    const named = new Map(entries.map((entry) => [entry?.name, entry]))
    return (kept: Aside) => {
      try {
        return named.has(kept.name) && isDeepStrictEqual(entryOf(kept), named.get(kept.name))
      } catch {
        return false
      }
    }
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
  const check = (at: unknown) => times(at, 3)

  return {
    home,
    step,
    now,
    check,
    times,

    /** The entries as the settings have them now. */
    entries: (): Record<string, unknown>[] => open().settings.entries,

    /** The entry of this name, as the settings have it now. */
    entry(name: unknown): Record<string, unknown> {
      const { settings } = open()
      return settings.entries[place(settings, name)]!
    },

    /** The write, still to be made, of the settings with this entry at the end of the list; none where they hold this very entry. */
    adding(entry: { name: string; project: string; workflow: string; at: string }): (() => void) | undefined {
      const opened = open()
      const { text, settings } = opened
      const there = settings.entries.find((one) => one?.name === entry.name)
      if (there) {
        if (isDeepStrictEqual(there, entry)) return undefined
        throw refused('name: the settings have a Schedule of this name')
      }
      if (readAside().kept.some((kept) => kept.name === entry.name))
        throw refused('name: a paused or deleted Schedule has this name: put it back, or take another')
      // One taken out of the settings by hand leaves its state, which the Host takes up: a stored time that has passed fires at once.
      if (lstatSync(join(home, 'schedules', `${entry.name}.json`), { throwIfNoEntry: false }))
        throw refused('name: the Host home has a state file of this name: take another name')
      if (!workspacesOf(settings).includes(entry.project)) throw refused(`project: ${entry.project} is not a workspace of this Host`)
      const key = (settings.pair.key as Scalar).range![0]
      const indent = blocksOf(text, settings)[0]?.indent ?? key - lineStart(text, key) + 2
      const block = stringify([entry], { lineWidth: 0 })
        .replace(/^(?=.)/gm, ' '.repeat(indent))
        .replaceAll('\n', eolOf(text))
      // After no entry of a name, so at the end.
      const added = put(text, settings, {
        id: '',
        name: entry.name,
        as: 'paused',
        since: '',
        after: '',
        lead: '',
        trail: '',
        above: '',
        below: '',
        indent,
        block,
      })
      return saving(opened, added.text, [...settings.entries, entry])
    },

    /** The entries of the settings, those kept aside, and the Projects that a new Schedule can be of; `failed` says why the entries are not known. */
    view() {
      let failed: string | undefined
      const tried = <T>(run: () => T): T | undefined => {
        try {
          return run()
        } catch (error) {
          failed ??= error instanceof Refused ? error.message : 'the Schedules could not be read'
        }
      }
      // A home without the file, or without the row, has no Schedule of its own.
      const opened = tried(() => {
        const before = read(file, 'the settings file')
        if (!before) return undefined
        const text = `${unmarked(before.bytes.toString())}\n`
        const top = parsed(text, 'the settings file').document.contents
        return isSeq(top) && top.items.some(isRow) ? { text, settings: settingsIn(text) } : undefined
      })
      const inSettings = held(opened?.settings.entries ?? [])
      const aside =
        tried(() =>
          readAside()
            .kept.filter((kept) => !inSettings(kept))
            .flatMap(
              (kept) =>
                tried(() => {
                  const entry = entryOf(kept)
                  return [{ ...fieldsOf(entry), id: kept.id, as: kept.as, since: kept.since, ...resumedOf(entry) }]
                }) ?? [],
            ),
        ) ?? []
      const entries = (opened?.settings.entries ?? []).filter((entry) => typeof entry?.name === 'string').map(fieldsOf)
      return { entries, aside, workspaces: opened ? workspacesOf(opened.settings) : [], ...(failed === undefined ? {} : { failed }) }
    },

    /** Change `at`, and `reports` when it is given: a number sets it, and null takes it out. `was` is what the operator saw of the two. */
    async change(name: unknown, at: unknown, reports?: unknown, was?: { at?: unknown; reports?: unknown }): Promise<void> {
      // Before the file is read, so that nothing gives way between its read and its write.
      await check(at)
      const opened = open()
      const n = place(opened.settings, name)
      const now = fieldsOf(opened.settings.entries[n]!)
      if (was && (was.at !== now.at || was.reports !== now.reports))
        throw refused('this Schedule was changed in the settings since the page read what this dialog shows: open it again')
      const entry: Record<string, unknown> = { ...opened.settings.entries[n]!, at }
      if (reports === null) {
        // The page shows such a value as an empty field, which asks for nothing to be taken out.
        if (entry.reports !== undefined && now.reports === undefined) throw refused('reports of this entry is written in a way that is changed by hand only')
        delete entry.reports
      } else if (reports !== undefined) {
        if (entry.workflow !== 'research') throw refused('reports: only a research Schedule asks for reports')
        if (!Number.isInteger(reports) || (reports as number) < MIN_REPORTS || (reports as number) > MAX_REPORTS)
          throw refused(`reports: expected a whole number from ${MIN_REPORTS} to ${MAX_REPORTS}`)
        entry.reports = reports
      }
      let { text, settings } = opened
      if (opened.settings.entries[n]!.at !== at) text = setField(text, settings, n, 'at', at as string)
      if (reports !== undefined && opened.settings.entries[n]!.reports !== reports)
        text = setField(text, settingsIn(text), n, 'reports', reports as number | null)
      const save = text === opened.text ? undefined : saving(opened, text, opened.settings.entries.with(n, entry))
      // A copy of this entry that a stop left would, once the entry differs, read as paused beside it.
      const aside = readAside()
      const inSettings = held(settings.entries)
      const left = aside.kept.filter((kept) => kept.name !== name || !inSettings(kept))
      if (left.length !== aside.kept.length) writeAside(left, aside.before)
      save?.()
    },

    /** Take an entry out of the settings and keep it: first it is kept, then it goes. */
    setAside(name: unknown, as: Aside['as']): void {
      const opened = open()
      const n = place(opened.settings, name)
      const taken = take(opened.text, opened.settings, n)
      const aside = readAside()
      // Kept aside, its lines are read by themselves.
      let alone: unknown
      try {
        alone = entryOf(taken.kept)
      } catch {
        // Said below.
      }
      if (!isDeepStrictEqual(alone, opened.settings.entries[n]))
        throw refused('this entry does not stand alone, such as with an alias of another one: change it by hand')
      const inSettings = held(opened.settings.entries)
      const others = aside.kept.filter((kept) => kept.name !== name || !inSettings(kept))
      const save = saving(opened, taken.text, opened.settings.entries.toSpliced(n, 1))
      writeAside([...others, { id: randomUUID(), name: name as string, as, since: new Date(now()).toISOString(), ...taken.kept }], aside.before)
      save()
    },

    /** Put a kept entry back: first it is in the settings, then it is no longer kept. */
    restore(id: unknown): void {
      const aside = readAside()
      const kept = aside.kept.find((one) => one.id === id)
      if (!kept) throw refused('this entry is no longer kept aside')
      const opened = open()
      const entry = entryOf(kept)
      if (opened.settings.entries.some((one) => one?.name === entry.name))
        throw refused('the name of this Schedule has an entry again, which is not overwritten')
      const back = put(opened.text, opened.settings, kept)
      saving(opened, back.text, opened.settings.entries.toSpliced(back.n, 0, entry))()
      writeAside(
        aside.kept.filter((one) => one.id !== id),
        aside.before,
      )
    },
  }
}
export type Schedules = ReturnType<typeof createSchedules>
