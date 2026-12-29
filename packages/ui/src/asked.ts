/**
 * What the notes of the Projects ask the operator: the items of an asked text, each read as a question with its options
 * and recommendation, or as a note.
 */
import type { Result } from '@system/api'

/** A text that says only that nothing is asked, or says nothing. */
const NOTHING = /^\s*(?:(?:- )?(?:nothing|none)\.?|-)?\s*$/i

/** One thing asked of the operator: a `question`, or a `note` in another form. */
export interface Asked {
  project: string
  /** When the item says it was asked. */
  at?: string
  /** What the item says in place of such a time: a day alone, or one that cannot be read. */
  said?: string
  question?: string
  /** The numbered options after a question in prose, which the page shows with it. */
  options?: string
  recommend?: string
  /** `status` cut the recommendation, which is then in `rest` and not in `recommend`. */
  recommendCut?: true
  /** The first sentence of the note. */
  note?: string
  /** When the notes changed, for an item that says no time. */
  changedAt?: string
  /** What the page folds out. */
  rest?: string
  /** `status` left out what comes after this item. */
  cut?: true
}

/**
 * The items of the list of an asked text, each with the lines that belong to it. What stands before the first is one more
 * where it holds a question, and else is left out, which `more` tells. A text without a list is one item.
 */
export function askedIn({ project, text, omitted, changedAt }: Result<'status'>['operator']['asked']['items'][number]): { rows: Asked[]; more?: boolean } {
  if (text === undefined) return { rows: [] }
  // A number of over three digits, such as a year at the start of a wrapped line, begins no item.
  const [before, ...parts] = text.split(/^([-*]|\d{1,3}[.)])(?:[ \t]+|$)/m)
  const listed = parts.filter((_, n) => n % 2)
  const items = listed.length ? listed : [before!]
  // A cut just after a marker leaves an item with nothing in it.
  const bare = omitted && listed.length > 0 && !unmarked(listed.at(-1)!).trim()
  const asked = optionsAsked(project, before!, parts, omitted, changedAt)
  // The question before numbered options is the last paragraph.
  const prose = listed.length
    ? unmarked(before!)
        .trim()
        .split(PARAGRAPH)
        .slice(0, asked && -1)
        .join('\n\n')
        .trim()
    : ''
  const asks = ASKS.test(prose)
  const rows: Asked[] = [...(asks ? [{ project, ...proseOf(prose, changedAt) }] : []), ...(asked ? [asked.row] : [])]
  for (const [n, raw] of items.entries()) {
    const last = n === items.length - 1
    if (n < (asked?.count ?? 0) || (bare && last)) continue
    const item = unmarked(raw).trim()
    const cut = omitted && last ? true : undefined
    if (!NOTHING.test(item) || cut) rows.push({ project, ...formOf(item, cut, changedAt), cut })
  }
  // What stands before the cut is whole. With nothing there, a "…" still says that there is more.
  if (bare) {
    if (rows.length) rows.at(-1)!.cut = true
    else rows.push({ project, ...formOf('', true, changedAt), cut: true })
  }
  return { rows, more: !asks && !NOTHING.test(prose) }
}

const PARAGRAPH = /\n[ \t]*\n/
/** A question mark that ends a sentence, and not one in an address. */
const ASKS = /\?["')\]]*(?:\s|$)/

/** Prose that holds a question: where it does not begin with one, the question with the whole prose as its detail. */
function proseOf(prose: string, changedAt: string | undefined): Omit<Asked, 'project' | 'cut'> {
  const { note, ...form } = formOf(prose, undefined, changedAt)
  const { text } = timed(prose)
  const sentences = text.split(PARAGRAPH).flatMap((part) => oneLine(part).split(new RegExp(String.raw`(?<=${STOP})\s+`, 'u')))
  return ASKS.test(sentences[0]!) ? { ...form, note } : { ...form, question: sentences.find((one) => ASKS.test(one)), rest: text }
}

/** A question in the prose directly before a list, with the numbered entries after it as its options. */
function optionsAsked(
  project: string,
  before: string,
  parts: string[],
  omitted: number | undefined,
  changedAt: string | undefined,
): { count: number; row: Asked } | undefined {
  const { text, ...when } = timed(unmarked(before).trim().split(PARAGRAPH).at(-1)!.trim())
  if (!text.endsWith('?')) return
  const options: string[] = []
  let count = 0
  // A numbered entry that says when it was asked is a question of its own.
  for (; /^\d/.test(parts[2 * count] ?? ''); count++) {
    const option = unmarked(parts[2 * count + 1]!).trim()
    if (timed(option).at !== undefined) break
    if (option) options.push(`${parts[2 * count]} ${option}`)
  }
  if (!count) return
  const cut = omitted && 2 * count === parts.length ? true : undefined
  // An empty last entry says that the cut is after the last option, not in it.
  if (cut && unmarked(parts.at(-1)!).trim()) options.push(ended(options.pop()!))
  return {
    count,
    row: { project, ...(when.at === undefined ? { ...when, changedAt } : when), question: oneLine(text), options: options.join('\n') || undefined, cut },
  }
}

/**
 * The time a text says it was asked, or the date it begins with where that is none, and what follows it. A note in
 * brackets between the two is left out.
 */
function timed(item: string): { at?: string; said?: string; text: string } {
  const [, said, day, time, after] =
    /^((\d{4}-\d\d-\d\d)(?: ([\dx?]{1,2}:[\dx?]{1,2}))?(?: UTC)?)(?:\s+\((?:[^()]|\([^()]*\))*\))?: ([\s\S]*)$/.exec(item) ?? []
  if (said === undefined) return { text: item }
  const date = new Date(`${day}T${time}:00.000Z`)
  // A day the calendar does not have, such as 30 February, is no time.
  return said.endsWith(' UTC') && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${day}T${time}`)
    ? { at: date.toISOString(), text: after! }
    : { said, text: after! }
}

/**
 * Without the backticks, the `**`, the marks of headings and the boxes of Markdown; the `**` of a path such as `src/**`
 * stays. A heading begins a paragraph.
 */
const unmarked = (text: string) =>
  text
    .replace(/`|(?<![/*])\*\*(?![/*])/g, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '\n')
    .replace(/^([ \t]*(?:(?:[-*]|\d{1,3}[.)])[ \t]+)?)\[[ xX]\](?=\s|$)[ \t]*/gm, '$1')

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** With the "…" that says the text goes on. */
const ended = (text: string) => (text.endsWith('…') ? text : /[.?!:]$/.test(text) ? `${text} …` : `${text}…`)

/** A dot after one of these ends no sentence: a number, an abbreviation, or "no." before a number. */
const ABBREVIATION = String.raw`(?<!\p{L})(?:e\.g|i\.e|vs|cf|approx|incl|fig|Mr|Mrs|Ms|Dr|[Nn]os?(?=\.\s*[\d#]))`
/**
 * Where a sentence ends before more text; else it ends with the paragraph. Before a small letter it ends none, so
 * "etc. and" goes on.
 */
const STOP = String.raw`(?:(?:[?!]|(?<!\d|${ABBREVIATION})\.)(?=\s(?!\s*\p{Ll})))`
/** Where a sentence ends a line, which a number may do. */
const LINE_END = new RegExp(String.raw`(?:[?!]|(?<!${ABBREVIATION})\.)["')\]]?(?=\n)`, 'u')
const MARKED = /^[ \t]+(?:[-*]|\d{1,3}[.)])[ \t]/
const NUMBERED = /^[ \t]+(\d{1,3})[.)][ \t]/
/** A line that begins with a small letter goes on with the sentence above. */
const GOES_ON = /^[ \t]*["'([]*\p{Ll}/u

/**
 * Where the detail of an item begins: at an empty line, or at an indented line that follows the end of a sentence or
 * begins a list. A line that begins with a small letter is none. Inside an unfinished sentence a number begins a list
 * only as 1 with a 2 after it, so a wrapped number is none. A question and its `Recommend:` that come later are no detail.
 */
function detailOf(text: string): number {
  const blank = text.search(/\n[ \t]*\n/)
  const lines = (blank < 0 ? text : text.slice(0, blank)).split('\n')
  const lastQuestion = lines.findLastIndex((line) => /\?(?:\s|$)/.test(line))
  const lastRecommend = lines.findLastIndex((line) => line.includes('Recommend:'))
  let asked = false
  let advised = false
  let length = 0
  for (const [n, line] of lines.entries()) {
    if (n && /^[ \t]/.test(line) && (advised || lastRecommend < n)) {
      const above = lines[n - 1]!.trimEnd()
      const over = LINE_END.test(`${above}\n${line.trim()}`)
      const stopped = over && !GOES_ON.test(line) && (asked || lastQuestion < n)
      const number = NUMBERED.exec(line)?.[1]
      const listBegins =
        number === undefined
          ? MARKED.test(line)
          : over || above.endsWith(':') || (number === '1' && lines.slice(n + 1).some((next) => NUMBERED.exec(next)?.[1] === '2'))
      if (stopped || listBegins) return length - 1
    }
    asked ||= /\?(?:\s|$)/.test(line)
    advised ||= line.includes('Recommend:')
    length += line.length + 1
  }
  return length - 1
}

/** `<date> <time> UTC: <question?> Recommend: <answer>.` as `docs/operations/coordinator-notes.md` gives it. */
function formOf(item: string, cut: true | undefined, changedAt: string | undefined): Omit<Asked, 'project' | 'cut'> {
  const { text, ...dated } = timed(item)
  const when = dated.at === undefined ? { ...dated, changedAt } : dated
  const end = detailOf(text)
  const detail = text.slice(end).trim()
  const note = () => {
    const { note, rest } = noteOf(text, end)
    // With detail after it, what stands unfolded is whole: the cut is in the detail.
    return cut ? { note: detail ? note : ended(note), rest: rest && ended(rest) } : { note, rest }
  }
  if (text === item) return { ...note(), changedAt }
  const line = oneLine(text.slice(0, end))
  if (cut && !detail) {
    // The last line of what `status` gave: no recommendation in it is known to be whole.
    const [, question, recommend] = /^(.+?\?) (Recommend:.*)$/.exec(line) ?? /^(.+\?) (R\S*)$/.exec(line) ?? []
    if (question !== undefined && ('Recommend:'.startsWith(recommend!) || recommend!.startsWith('Recommend:')))
      return { ...when, question, recommendCut: true, rest: ended(recommend!) }
    return /\?(?: |$)/.test(line) ? { ...when, question: ended(line) } : { ...when, ...note() }
  }
  const [, question, recommend] = /^(.+?\?)(?: Recommend: (.+))?$/.exec(line) ?? []
  return question === undefined ? { ...when, ...note() } : { ...when, question, recommend, rest: detail ? (cut ? ended(detail) : detail) : undefined }
}

/** The most characters of a note that stand unfolded. */
const SHORT = 160

/** The first sentence of the first `head` characters of a text, within `SHORT` characters, and the rest of the text. */
function noteOf(text: string, head: number): { note: string; rest?: string } {
  const first = text.slice(0, head)
  const sentence = new RegExp(String.raw`^[\s\S]*?${STOP}`, 'u').exec(first)?.[0] ?? first
  let note = oneLine(sentence)
  let end = sentence.length
  if ([...note].length > SHORT) {
    note = ''
    end = 0
    // Whole words, with room for "…"; a word that alone is longer is cut.
    for (const { 0: word, index } of sentence.matchAll(/\S+/g)) {
      const more = note ? `${note} ${word}` : word
      if ([...more].length >= SHORT) {
        if (!note) {
          note = [...word].slice(0, SHORT - 1).join('')
          end = index + note.length
        }
        break
      }
      note = more
      end = index + word.length
    }
    note += '…'
  }
  return { note, rest: text.slice(end).trim() || undefined }
}

type Pulls = { repository: string; number: number; alone?: true }[]
/** With the pull requests that its texts name: `linked` may be open, and `gone` are not; `unsure` where it may name another. */
export function linked(
  asked: Asked,
  linkedIn: (text: string) => { found: Pulls; gone: Pulls; unsure: boolean },
): Asked & { linked?: Pulls; gone?: Pulls; unsure?: true } {
  const { found, gone, unsure } = linkedIn([asked.question, asked.options, asked.recommend, asked.note, asked.rest].filter(Boolean).join('\n'))
  return { ...asked, ...(found.length ? { linked: found } : {}), ...(gone.length ? { gone } : {}), ...(unsure || asked.cut ? { unsure: true } : {}) }
}
