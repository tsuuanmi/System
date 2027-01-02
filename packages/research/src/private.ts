/** What of a text is private: the emails that an answer leaves out, and what no Task for a website may hold. */
import { isIPv6 } from 'node:net'
import { refused } from './files.ts'
import { isText } from './learning.ts'

/** A character that a part of an email can have, and the name before an `@`, of which no more than this counts. */
const PART = '[^\\s@<>()[\\]"\'`,;:/?#=&]'
const NAME = `${PART}{1,64}`
/** After the `@`: one word, perhaps `min` or `esm`, and the end of a script or a style, which no domain has. `example.com.js` is not of this form. */
const SCRIPT = `[\\w-]{1,64}(?:\\.(?:min|esm))*\\.(?:js|mjs|cjs|css)(?!\\.?(?!\\.)${PART})`
const EMAIL = new RegExp(`${NAME}@(?<!/@${NAME}@)(?![v^~]?\\d+\\.\\d|\\dx\\.)(?!(?<=/${NAME}@)${SCRIPT})${PART}{1,255}\\.[A-Za-z]{2,}`, 'g')
/**
 * The text without the emails in it. An address of the web can hold an `@` too, and a source must stay what it is: no part of an email
 * goes over a `/`, `?`, `=` or `&`, a name after `/@` is that of a page or a package, `18.2.0` or `2x.` after the `@` is no domain, and
 * neither is `latest.min.js` where a `/` stands before the name. What could be either is taken out.
 */
export const withoutEmails = (text: string) => text.replace(EMAIL, '[email]')

/** What only the Host knows of itself: the names of the machine and of its user, the home of that user, and the Accounts. */
export interface Names {
  machine: string[]
  user: string[]
  home: string
  accounts: string[]
}

/** More marks in a row than words have. To put them in order takes time that grows with the square of their number. */
const MARKS = /(\p{M}{31,})/u
/** The text in one Unicode form, but for such a row of marks, which stays as written. */
export const composed = (text: string) =>
  text
    .split(MARKS)
    .map((part, i) => (i % 2 ? part : part.normalize('NFC')))
    .join('')

/** A text as names are looked for in it: characters that do not show would hide one, and a letter with its mark has one form. */
const plain = (text: string) => composed(text.replace(/\p{Cf}/gu, ''))
/** Where in a text a private thing begins and ends. */
type Span = [start: number, end: number]
type Find = (text: string) => Span[]
const by =
  (pattern: RegExp): Find =>
  (text) =>
    [...text.matchAll(pattern)].map((found) => [found.index, found.index + found[0].length])
const escaped = (words: string) => words.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
/** Finds the words where they stand by themselves, in any case and over any white space. */
function named(words: string): Find {
  const parts = plain(words).trim().split(/\s+/)
  if (!parts[0]) return () => []
  return by(new RegExp(`(?<![\\p{L}\\p{N}_])${parts.map(escaped).join('\\s+')}(?![\\p{L}\\p{N}_])`, 'giu'))
}

const BYTE = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)'
/** `v1.2.3.4` is a version. */
const IPV4 = new RegExp(`(?<![\\d.]|\\bv)(?:${BYTE}\\.){3}${BYTE}(?!\\.?\\d)`, 'g')
/**
 * Finds the addresses in the text, also with a word before or after them and a colon between: only the parts that can be of one are
 * looked at. `a::b` is a name in a program, and `04:49:00` a time.
 */
const ipv6: Find = (text) => {
  const spans: Span[] = []
  for (const { 0: run, index } of text.matchAll(/(?:[\w:]|\.(?=\d))+/g)) {
    if (!/:.*:/.test(run)) continue
    let begin = index
    let at = index
    for (const part of [...run.split(':'), 'end']) {
      if (!/^[0-9a-f]{0,4}$/i.test(part)) {
        const one = text.slice(begin, Math.max(begin, at - 1))
        if (one.length <= 45 && /\d/.test(one)) {
          // The colon beside a word is not of the address, but two are.
          const late = one.replace(/^:(?=[^:])/, '')
          const bare = late.replace(/(?<=[^:]):$/, '')
          if (isIPv6(one)) spans.push([begin, begin + one.length])
          else if (isIPv6(bare)) spans.push([begin + one.length - late.length, begin + one.length - late.length + bare.length])
        }
        begin = at + part.length + 1
      }
      at += part.length + 1
    }
  }
  return spans
}
/**
 * Finds the paths that begin so. In quotes a path goes up to the closing one, else up to white space that no `\` stands before, a quote,
 * `<`, `>` or `|`. The marks that end a sentence are not of it.
 */
const paths = (begin: string, flags: string): Find => {
  const pattern = new RegExp(`(?<=(["'\`]))(?:${begin})(?:(?!\\1)[^\\n])*(?=\\1)|(?:${begin})(?:\\\\[^\\S\\n]|(?<=\\p{L})'(?=\\p{L})|[^\\s"'\`<>|])*`, flags)
  return (text) =>
    [...text.matchAll(pattern)].map(({ 0: path, index }) => {
      let end = path.length
      while ('.,;:!?)]}*'.includes(path[end - 1]!)) end--
      return [index, index + end]
    })
}
const HOME = '(?<![\\w.])(?:\\/(?:home|Users)\\/|\\/root(?![\\w-])|~\\/)|\\b[a-z]:\\\\Users\\\\'
/** Stands for the mark while the rest is looked at, for a word of the mark can be private too. It is a character of no script. */
const GONE = '\uE000'
/**
 * What tells of a login of the user: its name before a machine, of which the address may be gone already, or as the owner of a home. The
 * name alone is a word like any other. `18.2.0` after the `@` is a version, and `/~name` the page of somebody.
 */
function loginsOf(user: string): [kind: string, find: Find][] {
  const name = escaped(plain(user).trim())
  if (!name) return []
  const [alone, ends] = ['(?<![\\p{L}\\p{N}_])', '(?![\\p{L}\\p{N}_])']
  const machine = `\\[?${GONE}\\]?|(?!v?\\d+(?:\\.\\d|(?!\\.?[\\p{L}\\p{N}_-])))[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_.-]*[\\p{L}\\p{N}_])?`
  return [
    ['a login of the user the Host runs as', by(new RegExp(`${alone}${name}@(?:${machine})`, 'giu'))],
    ['a path of a home', paths(`[\\/](?:home|Users)[\\/]${name}${ends}|(?<![\\p{L}\\p{N}_/~.])~${name}${ends}`, 'giu')],
  ]
}
const ACCOUNT = /(?<![\w/.-])(?:claude-code|codex|antigravity|[a-z]+-website)\/[1-9]\d*(?![\w/-])/g

/** The words that a direction lists as private. A list that cannot be read is no empty one. */
export function wordsOf(value: unknown): string[] {
  if (value === undefined || value === null) return []
  const all = Array.isArray(value) ? value : [value]
  if (all.length > 500 || !all.every((one) => isText(one) || typeof one === 'number')) throw refused('private is no list of at most 500 words')
  return all.map(String)
}

/** Each kind of private thing with how it is found. `words` are those that the direction lists. */
const rulesOf = (words: readonly string[], { machine, user, home, accounts }: Names): [kind: string, find: Find][] => [
  ['an email', by(EMAIL)],
  ['a path of a home', paths(HOME, 'giu')],
  ...(home.length > 1 ? [['a path of a home', paths(escaped(home), 'gu')] as [string, Find]] : []),
  ['a numeric address', by(IPV4)],
  ['a numeric address', ipv6],
  ['a Work ID', by(/(?<!\w)w-[0-9a-f]{16}(?!\w)/g)],
  ['an Account', by(ACCOUNT)],
  ...user.flatMap(loginsOf),
  ...(
    [
      ['an Account', accounts],
      ['the name of this machine', machine],
      ['a word that its direction lists under private', words],
    ] as const
  ).flatMap(([kind, all]) => all.map((one): [string, Find] => [kind, named(one)])),
]

/** What private thing the text holds, by its kind and in no word of the text, or nothing. */
export function privateIn(whole: string, words: readonly string[], names: Names): string | undefined {
  const text = plain(whole)
  return rulesOf(words, names).find(([, find]) => find(text).length)?.[0]
}

/** What stands in a text for a private thing. */
export const MARK = '[private]'
/** Gives a text with the mark in the place of each private thing. A text that holds none stays as it is written. */
export function maskOf(words: readonly string[], names: Names): (text: string) => string {
  const rules = rulesOf(words, names)
  return (text) => {
    let left = plain(text)
    // Again until nothing is found: a name right after a number is one by itself only once the number is gone.
    for (let isMasked = false; ; isMasked = true) {
      const spans = rules.flatMap(([, find]) => find(left)).sort(([a], [b]) => a - b)
      if (!spans.length) return isMasked ? left.replace(/\uE000+/g, MARK) : text
      let kept = ''
      let at = 0
      for (const [start, end] of spans) {
        // One that begins within the one before it adds no text, and marks in a row become one.
        kept += left.slice(at, start) + GONE
        at = Math.max(at, end)
      }
      left = kept + left.slice(at)
    }
  }
}
