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
  /** The numbered entries after a dated question that stands before the list, which the page shows with it. */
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
  /** The whole text, in place of `rest`, where the first sentence is longer than a `note` and was cut. */
  whole?: string
  /** `status` left out what comes after this item. */
  cut?: true
}

/**
 * The items of the list of an asked text, each with the lines that belong to it. What stands before the first is one more
 * where it holds a question mark, and else is left out, which `more` tells. A text without a list is one item.
 */
export function askedIn({ project, text, omitted, changedAt }: Result<'status'>['operator']['asked']['items'][number]): { rows: Asked[]; more?: boolean } {
  if (text === undefined) return { rows: [] }
  // A number of over three digits, such as a year at the start of a wrapped line, begins no item.
  const [before, ...parts] = text.split(/^([-*]|\d{1,3}[.)])(?:[ \t]+|$)/m)
  const listed = parts.filter((_, n) => n % 2)
  const items = listed.length ? listed : [before!]
  // A cut just after a marker leaves an item with nothing in it.
  const bare = omitted && listed.length > 0 && !unmarked(listed.at(-1)!).trim()
  const asked = optionsAsked(project, before!, parts, omitted)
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
  const rows: Asked[] = [...(asks ? [{ project, ...formOf(prose, undefined, changedAt) }] : []), ...(asked ? [asked.row] : [])]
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

/** A dated question directly before a list, with the numbered entries after it as its options. */
function optionsAsked(project: string, before: string, parts: string[], omitted: number | undefined): { count: number; row: Asked } | undefined {
  const { text, at } = timed(unmarked(before).trim().split(PARAGRAPH).at(-1)!.trim())
  if (at === undefined || !text.endsWith('?')) return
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
    row: { project, at, question: oneLine(text), options: options.join('\n') || undefined, cut },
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
/** Where the detail of an item begins: at an empty line, or at an indented list below it. */
const DETAIL = /\n[ \t]*(?:\n|(?<=[ \t])(?:[-*]|1[.)])[ \t])/

/** `<date> <time> UTC: <question?> Recommend: <answer>.` as `docs/operations/coordinator-notes.md` gives it. */
function formOf(item: string, cut: true | undefined, changedAt: string | undefined): Omit<Asked, 'project' | 'cut'> {
  const { text, ...dated } = timed(item)
  const when = dated.at === undefined ? { ...dated, changedAt } : dated
  const below = text.search(DETAIL)
  const end = below < 0 ? text.length : below
  const detail = text.slice(end).trim()
  const note = () => {
    const { note, rest, whole } = noteOf(text, end)
    // With detail after it, what stands unfolded is whole: the cut is in the detail.
    return cut ? { note: detail ? note : ended(note), rest: rest && ended(rest), whole: whole && ended(whole) } : { note, rest, whole }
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

/** The first sentence of the first `head` characters of a text and the rest of the text, or as much of it as `SHORT` holds and the whole text. */
function noteOf(text: string, head: number): { note: string; rest?: string; whole?: string } {
  const first = text.slice(0, head)
  const sentence = new RegExp(String.raw`^[\s\S]*?${STOP}`, 'u').exec(first)?.[0] ?? first
  const line = oneLine(sentence)
  if ([...line].length <= SHORT) return { note: line, rest: text.slice(sentence.length).trim() || undefined }
  let note = ''
  // Whole words, with room for "…"; a word that alone is longer is cut.
  for (const word of line.split(' ')) {
    const more = note ? `${note} ${word}` : word
    if ([...more].length >= SHORT) {
      note ||= [...word].slice(0, SHORT - 1).join('')
      break
    }
    note = more
  }
  return { note: `${note}…`, whole: text.trim() }
}

type Pulls = { repository: string; number: number }[]
/** With the pull requests that its texts name and that may be open. */
export function linked(asked: Asked, linkedIn: (text: string) => Pulls): Asked & { linked?: Pulls } {
  const found = linkedIn([asked.question, asked.options, asked.recommend, asked.note, asked.rest, asked.whole].filter(Boolean).join('\n'))
  return { ...asked, ...(found.length ? { linked: found } : {}) }
}
