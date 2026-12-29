/**
 * The writes of `todo.add` and `todo.change`: one item of `projects/<name>/TODO.yml` is added, changed, moved or removed
 * in the text of the file, so that every byte that is not of that item stays. The file is read at each call and no copy
 * is kept. A call reads and writes without giving way to another, and a home has one Host, so two calls never cross.
 */
import { isUtf8 } from 'node:buffer'
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { ApiError, type Params } from '@system/api'
import { isMap, isScalar, isSeq, parseDocument, stringify, type CST, type Pair, type YAMLMap, type YAMLSeq } from 'yaml'
import { parseList, type Item } from './todo.ts'

export interface Edited {
  path: string
  item: Item
  /** The items of the list after the change. */
  items: Item[]
  removed?: true
}
type Place = { before?: string | undefined; after?: string | undefined }

const refused = (why: string) => new ApiError('refused', why)
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'

/** Where the list of a Project is, when no symbolic link is on the way from the Host home. */
function pathOf(home: string, project: string): string {
  const directory = join(home, 'projects', project)
  const real = (path: string, absent: string) => {
    try {
      return realpathSync(path)
    } catch (error) {
      if (codeOf(error) === 'ENOENT') throw new ApiError('not_found', `project: ${absent}`)
      throw refused(`project: ${path} could not be read (${codeOf(error)})`)
    }
  }
  const root = realpathSync(home)
  const path = join(directory, 'TODO.yml')
  for (const [one, expected, absent] of [
    [directory, join(root, 'projects', project), `the Host home has no notes of a Project ${project}: there is no ${directory}`],
    [path, join(root, 'projects', project, 'TODO.yml'), `${path} does not exist; a list without items is the line "items: []"`],
  ] as const)
    if (real(one, absent) !== expected)
      throw refused(`project: ${one} leads elsewhere through a symbolic link, and only a file in the notes of the Project itself is changed`)
  return path
}

function read(path: string): { bytes: Buffer; mode: number } {
  let fd: number | undefined
  try {
    // Not blocking: opening a named pipe would hold the Host.
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw refused(`${path} is not a file`)
    return { bytes: readFileSync(fd), mode: stat.mode & 0o7777 }
  } catch (error) {
    throw error instanceof ApiError ? error : refused(`${path} could not be read (${codeOf(error)})`)
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** Put a whole new file in the place of the one that was read, unless somebody changed that one meanwhile. */
function write(path: string, text: string, { bytes, mode }: ReturnType<typeof read>): void {
  const temporary = `${path}.new`
  try {
    // One a killed Host left.
    rmSync(temporary, { force: true })
    const fd = openSync(temporary, 'wx', 0o600)
    try {
      writeFileSync(fd, text)
      fchmodSync(fd, mode)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    if (!read(path).bytes.equals(bytes)) throw refused(`${path} was changed by somebody else during this call; send the same request again`)
    renameSync(temporary, path)
  } catch (error) {
    try {
      rmSync(temporary, { force: true })
    } catch {}
    throw error instanceof ApiError ? error : refused(`${path} could not be written (${codeOf(error)})`)
  }
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1
const lineEnd = (text: string, at: number) => text.indexOf('\n', at) + 1 || text.length
const splice = (text: string, start: number, end: number, by: string) => text.slice(0, start) + by + text.slice(end)
const eolOf = (text: string) => /\r?\n/.exec(text)?.[0] ?? '\n'
const blankAt = (text: string, at: number) => /^[ \t]*\r?\n/.test(text.slice(at, lineEnd(text, at)))
/** How far in the comment is that begins on this line, if one does. */
const commentAt = (text: string, at: number) => /^([ \t]*)#/.exec(text.slice(at, lineEnd(text, at)))?.[1]!.length

/** Where the last value in a node ends, without the comments and empty lines after it. */
function endOf(text: string, node: unknown): number {
  if (isMap(node) && !node.flow) return endOf(text, node.items.at(-1)!.value)
  if (isSeq(node) && !node.flow) return endOf(text, node.items.at(-1))
  // By hand: a pattern anchored at the end takes time with the square of a long run of spaces before it.
  let end = (node as { range: [number, number, number] }).range[1]
  while (end > 0 && ' \t\r\n'.includes(text[end - 1]!)) end--
  return end
}

interface Layout {
  /** The entry `items` of the file. */
  entry: Pair<unknown, YAMLSeq>
  /**
   * Each item with its lines: the comment directly above it, its fields, and a comment directly under them that is
   * farther in than its mark. An empty line is of none, so what one parts from an item is never taken with it.
   */
  blocks: { map: YAMLMap; start: number; end: number }[]
  /** The spaces before the mark `- ` of each item. */
  indent: number
}

function layoutOf(text: string): Layout {
  const top = parseDocument(text, { keepSourceTokens: true }).contents as YAMLMap
  const entry = top.items[0] as Layout['entry']
  const seq = entry.value
  if (top.flow || !isSeq(seq) || (seq.flow && !/^\[\s*\]$/.test(text.slice(seq.range![0], seq.range![1]))))
    throw refused('items is written in brackets; write each item on lines of its own that begin with "- ", then call again')
  if (seq.flow) return { entry, blocks: [], indent: 2 }
  let indent = 0
  let free = 0
  const blocks = (seq.srcToken as CST.BlockSequence).items.flatMap(({ start: marks }, n) => {
    const mark = marks.find(({ type }) => type === 'seq-item-ind')
    const map = seq.items[n]
    if (mark === undefined || !isMap(map)) return []
    let start = lineStart(text, mark.offset)
    indent = mark.offset - start
    for (let above = lineStart(text, start - 1); above >= free && (commentAt(text, above) ?? Infinity) <= indent; above = lineStart(text, start - 1))
      start = above
    let end = lineEnd(text, endOf(text, map))
    while ((commentAt(text, end) ?? 0) > indent) end = lineEnd(text, end)
    free = end
    return [{ map, start, end }]
  })
  if (blocks.length !== seq.items.length) throw refused('an item is a reference to another one')
  return { entry, blocks, indent }
}

const idOf = (map: YAMLMap) => map.get('id')

/** One field on lines of its own, the first without the spaces before it. `short` keeps a text of several lines on one. */
function field(key: string, value: unknown, indent: number, eol: string, short = false): string {
  const text = Array.isArray(value)
    ? `${key}: [${value.map((one) => stringify(one).trimEnd()).join(', ')}]`
    : stringify(
        { [key]: value },
        {
          lineWidth: 0,
          blockQuote: short || (typeof value === 'string' && /(?:^|\n)[ \t]*\n$/.test(value)) ? false : 'literal',
          doubleQuotedMinMultiLineLength: Infinity,
        },
      ).replace(/\n$/, '')
  return text
    .split('\n')
    .map((one, n) => (n === 0 || one === '' ? one : ' '.repeat(indent) + one))
    .join(eol)
}

/** Set a field of an item where it stands, or after its other fields; without a value, take it out. */
function setField(text: string, id: string, key: string, value: unknown): string {
  const { map } = layoutOf(text).blocks.find((one) => idOf(one.map) === id)!
  const eol = eolOf(text)
  if (map.flow) {
    const fields = Object.entries({ ...map.toJSON(), [key]: value }).filter(([, one]) => one !== undefined)
    return splice(
      text,
      map.range![0],
      map.range![1],
      `{ ${fields.map(([name, one]) => `${name}: ${name === 'id' || name === 'when' ? field(name, one, 0, eol).slice(name.length + 2) : JSON.stringify(one)}`).join(', ')} }`,
    )
  }
  const startOf = (pair: Pair) => (isScalar(pair.key) ? pair.key.range![0] : 0)
  const n = map.items.findIndex((pair) => isScalar(pair.key) && pair.key.value === key)
  const first = startOf(map.items[0]!)
  const indent = first - lineStart(text, first)
  if (n === -1) {
    const at = lineEnd(text, endOf(text, map))
    return value === undefined ? text : splice(text, at, at, ' '.repeat(indent) + field(key, value, indent, eol) + eol)
  }
  const start = startOf(map.items[n]!)
  const end = endOf(text, map.items[n]!.value)
  // The first field may stand on the line of the mark.
  if (value === undefined) return n === 0 ? splice(text, start, startOf(map.items[1]!), '') : splice(text, lineStart(text, start), lineEnd(text, end), '')
  return splice(text, start, end, field(key, value, indent, eol, text.slice(end, lineEnd(text, end)).trim() !== ''))
}

/** Take an item out of the list; its lines are given too. */
function take(text: string, id: string): { text: string; block: string } {
  const { entry, blocks } = layoutOf(text)
  const { start, end } = blocks.find(({ map }) => idOf(map) === id)!
  const block = text.slice(start, end)
  const colon = (entry as { srcToken?: CST.CollectionItem }).srcToken!.sep!.find(({ type }) => type === 'map-value-ind')!.offset + 1
  const first = start === lineEnd(text, colon)
  if (blocks.length === 1) {
    // The brackets stand where the item stood, so that what is above and under it stays there.
    return { text: first ? splice(splice(text, start, end, ''), colon, colon, ' []') : splice(text, start, end, `  []${eolOf(text)}`), block }
  }
  const without = splice(text, start, end, '')
  // Of the empty lines above and under it one is enough.
  const above = lineStart(text, start - 1)
  if (!first && !blankAt(text, above)) return { text: without, block }
  return { text: blankAt(without, start) ? splice(without, start, lineEnd(without, start), '') : without, block }
}

/** Put the lines of an item at place `n` of the list. */
function put(text: string, block: string, n: number): string {
  const { entry, blocks, indent } = layoutOf(text)
  const eol = eolOf(text)
  if (blocks.length === 0) {
    const [start, end] = entry.value!.range!
    const at = lineEnd(text, end)
    // A comment beside or under the brackets, or above brackets on a line of their own, is not of the item.
    const under = (commentAt(text, at) ?? 0) > indent ? eol : ''
    const line = lineStart(text, start)
    if (text.slice(line, start).trim() !== '') return text.slice(0, start).trimEnd() + text.slice(end, at) + block + under + text.slice(at)
    const beside = text.slice(end, at).trim()
    const above = beside !== '' ? `  ${beside}${eol}${eol}` : commentAt(text, lineStart(text, line - 1)) !== undefined ? eol : ''
    return text.slice(0, line) + above + block + under + text.slice(at)
  }
  // Where an empty line stands between all items, one stands beside this one too.
  const gap = blocks.length > 1 && blocks.slice(0, -1).every(({ end }) => blankAt(text, end)) ? eol : ''
  // After an item the place is directly under it, before a comment that is of none.
  return n === 0 ? splice(text, blocks[0]!.start, blocks[0]!.start, block + gap) : splice(text, blocks[n - 1]!.end, blocks[n - 1]!.end, gap + block)
}

/** The place among the other items that `before` or `after` names. */
function placeOf(path: string, items: Item[], { before, after }: Place): number | undefined {
  const [key, id] = before !== undefined ? ['before', before] : ['after', after]
  if (id === undefined) return undefined
  const n = items.findIndex((item) => item.id === id)
  if (n === -1) throw new ApiError('not_found', `${key}: ${path} has no other item ${id}`)
  return key === 'before' ? n : n + 1
}

/** A field with an empty value is one the item does not have. */
const given = (fields: object) =>
  Object.entries(fields).map(
    ([key, value]) => [key, value === '' || value === false || (Array.isArray(value) && value.length === 0) ? undefined : value] as const,
  )
const itemOf = (fields: ReturnType<typeof given>) => Object.fromEntries(fields.filter(([, value]) => value !== undefined)) as Item

/** Read the list, make the text and the items of the new one, and write it when the text says exactly those items. */
function edit(
  home: string,
  project: string,
  change: (text: string, items: Item[], path: string) => { text: string; items: Item[] },
): Pick<Edited, 'path' | 'items'> {
  const path = pathOf(home, project)
  const before = read(path)
  if (!isUtf8(before.bytes)) throw refused(`${path} is not UTF-8`)
  const text = before.bytes.toString('utf8')
  const list = parseList(text)
  if ('unknown' in list) throw refused(`${path.slice(0, -'TODO.yml'.length)}${list.unknown}`)
  let after: ReturnType<typeof change>
  try {
    after = change(text.endsWith('\n') ? text : text + eolOf(text), list.items, path)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'refused') throw refused(error.message.includes(path) ? error.message : `${path}: ${error.message}`)
    throw error
  }
  if (isDeepStrictEqual(after.items, list.items)) return { path, items: list.items }
  const written = parseList(after.text)
  if (!('items' in written) || !isDeepStrictEqual(written.items, after.items))
    throw refused(`${path} is written in a way that this change would break, such as with an anchor that another item uses; change it by hand`)
  write(path, after.text, before)
  return { path, items: after.items }
}

export function addItem(home: string, { project, before, after, ...fields }: Params<'todo.add'>): Edited {
  const set = given(fields).filter(([, value]) => value !== undefined)
  const item = itemOf(set)
  const edited = edit(home, project, (text, items, path) => {
    if (items.some(({ id }) => id === item.id)) throw refused(`id: ${item.id} is already an item of ${path}`)
    const n = placeOf(path, items, { before, after }) ?? (items.findLastIndex(({ when }) => when === item.when) + 1 || items.length)
    const { indent } = layoutOf(text)
    const eol = eolOf(text)
    const inner = ' '.repeat(indent + 2)
    const block = `${' '.repeat(indent)}- ${set.map(([key, value]) => field(key, value, indent + 2, eol)).join(eol + inner)}${eol}`
    return { text: put(text, block, n), items: items.toSpliced(n, 0, item) }
  })
  return { ...edited, item }
}

export function changeItem(home: string, { project, id, before, after, remove, ...fields }: Params<'todo.change'>): Edited {
  let item!: Item
  const edited = edit(home, project, (text, items, path) => {
    const at = items.findIndex((one) => one.id === id)
    if (at === -1) throw new ApiError('not_found', `id: ${path} has no item ${id}`)
    const others = items.toSpliced(at, 1)
    item = items[at]!
    if (remove) return { text: take(text, id).text, items: others }
    for (const [key, value] of given(fields)) {
      if (isDeepStrictEqual(value, item[key as keyof Item])) continue
      text = setField(text, id, key, value)
      item = itemOf(Object.entries({ ...item, [key]: value }))
    }
    const n = placeOf(path, others, { before, after }) ?? at
    if (n !== at) {
      const taken = take(text, id)
      text = put(taken.text, taken.block, n)
    }
    return { text, items: others.toSpliced(n, 0, item) }
  })
  return { ...edited, item, ...(remove ? { removed: true as const } : {}) }
}
