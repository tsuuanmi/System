/**
 * What a look does first in a Project that is given to the Host: it carries out the words of the operator that wait in `research/inbox/`
 * (`inbox.ts` writes them), puts what they approved on the work list and takes back what they turned down since. A word is one file.
 * Before its change is written it is put down in `state/.word.json`, and that goes last: what a stop leaves half done is brought to its
 * end before another word is begun. A Host has one look at a time, and nothing here waits between the reading of a file and its writing.
 */
import { existsSync, lstatSync, mkdirSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { below, codeOf, isMap, MOST_FILE, parsed, read, Refused, refused, whyOf } from './files.ts'
import { byTime, createInbox, MOST_TEXT, NoPress, pressFiles, pressOf, readPress, STATE, type Press } from './inbox.ts'
import type { Mask } from './judge.ts'
import { directionOf, isDay, isPlain, isText, isTime, moment, outlineOf } from './learning.ts'
import { answering, approvedIn, setListed, yamlOf } from './outcomes.ts'
import { eventLine, first, line, said } from './question.ts'
import { append, edited, writeWhole } from './records.ts'
import type { Host } from './rounds.ts'

/** Who may read a file with the operator's words, and a folder of them. */
const PRIVATE = { file: 0o600, folder: 0o700 }
/** A title made of the words of a new direction, and the name of its file, have at most so many characters. */
const MOST_TITLE = 80
const MOST_NAME = 40

const begunSchema = z.object({
  file: z.string(),
  to: z.enum(['taken', 'refused']),
  /** What its file says then, and the line of its record. */
  moved: z.string(),
  line: z.string(),
})
type Begun = z.infer<typeof begunSchema>
const begunOf = (research: string) => join(research, 'state', '.word.json')

/** The state that the words which wait give a direction, or nothing where none does. */
export function waitsFor(home: string, project: string, research: string, direction: string): string | undefined {
  try {
    return createInbox(home, 'session').waitingState(project, research, direction)
  } catch (error) {
    throw refused(`research/inbox cannot be used, and a pause may wait there: ${whyOf(error)}`)
  }
}

/** What writes the change of a word, or why the word is refused. It throws where the word has to wait. */
type Change = (() => void) | string
const KINDS = {
  directions: { what: 'the direction', isName: (name: string) => /^[a-z0-9-]+$/.test(name), take: directionOf },
  topics: { what: 'the Topic', isName: isPlain, take: outlineOf },
}

/** Changes a file of a direction or a Topic, which its readers can take before and after. */
export function changing(research: string, part: keyof typeof KINDS, name: string, edit: Parameters<typeof edited>[2]): Change {
  const { what, isName, take } = KINDS[part]
  if (!isName(name)) return `${what} has no plain name`
  const path = join(research, part, `${name}.yml`)
  let stat: ReturnType<typeof lstatSync>
  try {
    stat = below(research, part) === undefined ? undefined : lstatSync(path, { throwIfNoEntry: false })
  } catch (error) {
    // No file can have it, so no look finds one later.
    if (codeOf(error) === 'ENAMETOOLONG') return `${what} has a name that is too long`
    throw error
  }
  if (!stat) return `${what} is not there`
  if (!stat.isFile()) return `${what} is a link or no file`
  const check = (contents: string) => {
    const { value } = parsed(contents, 'it')
    if (!isMap(value)) throw refused('it is no YAML map')
    // The name of the Project is in no reason: any one does.
    take('x', value, `${name}.yml`)
  }
  let contents: string
  try {
    contents = read(path, 'it')!.bytes.toString()
    check(contents)
  } catch (error) {
    throw error instanceof Refused ? refused(`${what} cannot be used: ${error.message.trim()}`) : error
  }
  try {
    const changed = edited(contents, 'it', edit)
    if (changed === undefined) return () => {}
    check(changed)
    // Under a name of its own first: with an ending more, that of the file could be too long.
    return () => writeWhole(path, changed, stat.mode & 0o777, join(research, part, '.word.tmp'))
  } catch (error) {
    if (error instanceof Refused) return `${what} could not be read any more with it`
    throw error
  }
}

/** The name of a file made of a title: its first words, in letters without marks. */
export function nameOf(title: string): string {
  const plain = title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd')
  let name = ''
  for (const word of plain.split(/[^a-z0-9]+/).filter(Boolean)) {
    const longer = name ? `${name}-${word}` : word
    if (longer.length > MOST_NAME) break
    name = longer
  }
  return name
}
/** `isBegun`: a stop came after this word was begun, so a direction of its name is its own. */
function starting(research: string, goal: string, title: string, approved: object, mask: Mask, isBegun: boolean): Change {
  const short = [...goal].length <= MOST_TITLE ? goal : `${first(goal, MOST_TITLE).replace(/ [^ ]*$/, '')}…`
  const named = title || short
  // The name is told where the words are not, so it is made of what is not private. That is taken out before a cut could hide its form.
  const name = nameOf(mask(title || goal))
  if (!name) return 'no name can be made of its title'
  const path = join(below(research, 'directions') ?? join(research, 'directions'), `${name}.yml`)
  if (lstatSync(path, { throwIfNoEntry: false })) return isBegun ? () => {} : 'there is a direction of this name already'
  const contents = yamlOf({ title: named, goal, state: STATE.approve, approved, topics: [] })
  if (Buffer.byteLength(contents) > MOST_FILE) return 'the direction could not be read any more with it'
  return () => {
    mkdirSync(join(research, 'directions'), { recursive: true })
    writeWhole(path, contents, PRIVATE.file)
  }
}

/** What a word changes. A change that stands there already is not made again. */
function changeOf(research: string, press: Press, { by, title, why }: Record<string, unknown>, mask: Mask, isBegun = false): Change {
  if (!isText(by)) return 'it does not say by which way it came'
  const from = { at: press.at, by: line(by) }
  if (press.kind === 'direction') return starting(research, line(press.goal), line(said(title)), from, mask, isBegun)
  if (press.kind === 'answer') return answering(research, press, { ...from, said: press.said, why: line(said(why)) })
  if (press.kind !== 'feedback')
    return changing(research, 'directions', press.direction, (document) => {
      document.set('state', STATE[press.kind])
      if (press.kind === 'approve') document.set('approved', document.createNode(from))
      return true
    })
  const text = first(line(press.text), MOST_TEXT)
  const [part, name] = 'topic' in press ? (['topics', press.topic] as const) : (['directions', press.direction] as const)
  return changing(research, part, name, (document, { feedback }) => {
    const all = Array.isArray(feedback) ? feedback : []
    if (all.some((one) => isMap(one) && one.at === from.at && one.by === from.by && one.text === text)) return false
    const node = document.createNode({ ...from, text })
    if (Array.isArray(feedback)) document.addIn(['feedback'], node)
    else document.set('feedback', document.createNode([node]))
    return true
  })
}

/** What is left to do of a word whose change is written: its file goes to its place, whole under its name, and the record is made. */
function settle(research: string, { file, to, moved, line }: Begun): void {
  const inbox = join(research, 'inbox')
  const place = join(inbox, to)
  mkdirSync(place, { recursive: true, mode: PRIVATE.folder })
  // As in `changing`.
  writeWhole(join(place, file), moved, PRIVATE.file, join(place, '.word.tmp'))
  append(research, [line])
  rmSync(join(inbox, file), { force: true })
  rmSync(begunOf(research), { force: true })
}
/** Brings to its end the word that a stop left half done. */
function mend(research: string, mask: Mask): void {
  const path = begunOf(research)
  const found = below(research, 'state') === undefined ? undefined : read(path, 'state/.word.json', 4 * MOST_FILE)
  if (!found) return
  let begun: Begun | undefined
  try {
    begun = begunSchema.safeParse(JSON.parse(found.bytes.toString())).data
  } catch {
    // Told below, in no word of the file.
  }
  if (!begun || basename(begun.file) !== begun.file) throw refused('state/.word.json cannot be used: it has not the form of a word that was begun')
  // The file goes to its place only once the change is written.
  if (begun.to === 'taken' && !existsSync(join(research, 'inbox', 'taken', begun.file))) {
    const value = JSON.parse(begun.moved)
    let change: Change
    try {
      change = changeOf(research, pressOf(value).press, value, mask, true)
    } catch (error) {
      if (!(error instanceof Refused)) throw error
      change = error.message
    }
    // What it is about is another one since: the word still waits in the inbox, and is looked at anew.
    if (typeof change === 'string') return rmSync(path)
    change()
  }
  settle(research, begun)
}

/** Carries out the word of a file, or refuses it. The answer is why it has to wait, if it does. */
function carry(research: string, file: string, now: number, mask: Mask): string | undefined {
  const inbox = join(research, 'inbox')
  let found: { value: Record<string, unknown>; press?: Press } | undefined
  try {
    found = readPress(join(inbox, file))
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    // Only a map that names another kind is known to be no pause. Any other file stays, and keeps the Topics from going on (`rounds.ts`).
    if (error instanceof NoPress && isMap(error.value) && isText(error.value.kind) && error.value.kind !== 'pause') found = { value: error.value }
  }
  if (!found) return undefined
  const { value, press } = found
  let change: Change
  try {
    if (!press) change = 'it has not the form of a word'
    else change = existsSync(join(inbox, 'taken', file)) ? 'a file of this name was taken already' : changeOf(research, press, value, mask)
  } catch (error) {
    if (error instanceof Refused) return error.message.trim()
    throw error
  }
  const [to, why] = typeof change === 'string' ? (['refused', change] as const) : (['taken', ''] as const)
  const taken = { at: new Date(now).toISOString(), result: to === 'taken' ? 'done' : 'refused', why }
  /** A text of the file as it may stand elsewhere. */
  const told = (one: unknown) => (isText(one) ? first(mask(line(one)), MOST_TEXT) : null)
  const on = Object.fromEntries(['direction', 'topic', 'outcome'].flatMap((key) => (isText(value[key]) ? [[key, told(value[key])]] : [])))
  const begun: Begun = {
    file,
    to,
    moved: `${JSON.stringify({ ...value, taken }, null, 2)}\n`,
    line: eventLine(`${taken.at.slice(0, 19)}Z`, 'said', {
      input: told(value.id) ?? told(basename(file, '.json')),
      what: told(value.kind),
      by: told(value.by),
      on,
      said: told(value.said) ?? told(value.text) ?? told(value.goal),
      result: to,
      why,
    }),
  }
  mkdirSync(join(research, 'state'), { recursive: true })
  writeWhole(begunOf(research), JSON.stringify(begun), PRIVATE.file)
  if (typeof change !== 'string') change()
  settle(research, begun)
  return undefined
}

/**
 * Carries out the words that wait, in the order in which they were said. One that cannot be used is refused. The answer is why some have
 * to wait for a later look, if they do. A fault of writing ends it there, so that no later word comes before an earlier one.
 */
export function carryWords(research: string, now: number, mask: Mask): string | undefined {
  mend(research, mask)
  const inbox = below(research, 'inbox')
  if (inbox === undefined) return undefined
  // None is begun that could not be brought to its end.
  for (const part of ['taken', 'refused']) below(inbox, part)
  const waiting = pressFiles(inbox).map((file) => {
    try {
      return { file, at: readPress(join(inbox, file))?.press.at ?? '' }
    } catch {
      return { file, at: '' }
    }
  })
  const isSaid = ({ at }: { at: string }) => at !== ''
  const words = [...waiting.filter((one) => !isSaid(one)), ...waiting.filter(isSaid).sort(byTime)]
  const left = new Set(words.flatMap(({ file }) => carry(research, file, now, mask) ?? []))
  return left.size ? [...left].join('; ') : undefined
}

/**
 * Puts each outcome that was approved on the work list of the Project, takes it for done once its item is, and takes back the item of one
 * that the operator turned down since. `why` is what keeps one from it, and `gone` are the approved ones whose item is not there any more.
 * The item comes first: after a stop in between it is found there by its ID, or is not there.
 */
export async function carryApproved(
  research: string,
  project: string,
  host: Pick<Host, 'list' | 'takeBack' | 'finished' | 'now'>,
  mask: Mask,
): Promise<{ why?: string; gone: ReadonlySet<string> }> {
  const gone = new Set<string>()
  let found: ReturnType<typeof approvedIn>
  try {
    found = approvedIn(research)
  } catch (error) {
    // The choice of what is offered, at the end of the look, tells of a list that cannot be used.
    if (error instanceof Refused) return { gone }
    throw error
  }
  const { approved, left, turned } = found
  const why: string[] = left ? [`${left} approved ${left === 1 ? 'result has' : 'results have'} no words, or no ID of their own such as O1`] : []
  const answer = () => ({ gone, ...(why.length ? { why: why.join('; ') } : {}) })
  const told = (text: unknown) => mask(line(said(text)))
  const whenOf = (at: unknown) => (isDay(at) || isTime(at) ? ` ${new Date(moment(at as string)).toISOString().slice(0, 16)} UTC` : '')
  for (const one of turned) {
    const { at, why: reason } = isMap(one.answer) ? one.answer : {}
    const last = said(at) || said(one.state)
    if (one.taken_back === last) continue
    // Before the item goes: an approval that comes after a stop right then has to list it again.
    if (one.taken_back === undefined) setListed(research, one, { taken_back: 'not yet' })
    const note = `Not approved any more: the operator answered ${said(one.state)}${whenOf(at)}. Why: ${told(reason) || 'none'}`
    const taken = await host.takeBack({ project, id: one.item as string, note })
    if ('refused' in taken) why.push(`${one.id} is not approved any more, and may still be there: ${taken.refused}`)
    else setListed(research, one, taken.stays ? { taken_back: last } : { taken_back: undefined, item: undefined })
  }
  for (const one of approved) {
    if (isText(one.item) && one.taken_back === undefined) continue
    const item = isText(one.item) ? one.item : `research-${one.id.toLowerCase()}`
    const note = `Approved${whenOf(isMap(one.answer) ? one.answer.at : undefined)}, result ${one.id} of the Topic ${one.topic}. Why: ${told(one.why) || 'none'} Measure: ${told(one.measure) || 'none'}`
    const { refused } = await host.list({ project, id: item, title: first(told(one.what), 200).trim(), note })
    if (refused !== undefined) {
      why.push(refused)
      return answer()
    }
    setListed(research, one, { item, taken_back: undefined })
  }
  const listed = approvedIn(research).approved.flatMap(({ id, state, item }) => (isText(item) ? [{ id, state, item }] : []))
  if (listed.length) {
    const ended = await host.finished({ project, items: listed.map(({ item }) => item) })
    if ('refused' in ended) {
      why.push(ended.refused)
      return answer()
    }
    for (const one of listed) {
      if (ended.gone.includes(one.item)) gone.add(one.id)
      if (!Object.hasOwn(ended.done, one.item)) continue
      // Of one that was done by hand the list knows the day alone.
      const at = ended.done[one.item]!
      setListed(research, one, { state: 'done', done_at: isTime(at) ? at : `${new Date(host.now()).toISOString().slice(0, 19)}Z` })
    }
  }
  return answer()
}
