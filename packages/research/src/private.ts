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
/** Whether the words stand in the text by themselves, in any case and over any white space. */
function names(text: string, words: string): boolean {
  const parts = plain(words).trim().split(/\s+/)
  if (!parts[0]) return false
  const pattern = parts.map((part) => part.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('\\s+')
  return new RegExp(`(?<![\\p{L}\\p{N}_])${pattern}(?![\\p{L}\\p{N}_])`, 'iu').test(text)
}

const BYTE = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)'
/** `v1.2.3.4` is a version. */
const IPV4 = new RegExp(`(?<![\\d.]|\\bv)(?:${BYTE}\\.){3}${BYTE}(?!\\.?\\d)`)
/**
 * Whether an address stands in the text, also with a word before it or after it and a colon between: only the parts that can be of
 * one are looked at. `a::b` is a name in a program, and `04:49:00` a time.
 */
function isIPv6In(text: string): boolean {
  for (const [run] of text.matchAll(/(?:[\w:]|\.(?=\d))+/g)) {
    if (!/:.*:/.test(run)) continue
    let parts: string[] = []
    for (const part of [...run.split(':'), 'end']) {
      if (/^[0-9a-f]{0,4}$/i.test(part)) {
        parts.push(part)
        continue
      }
      const one = parts.join(':')
      parts = []
      // The colon beside a word is not of the address, but two are.
      if (one.length <= 45 && /\d/.test(one) && (isIPv6(one) || isIPv6(one.replace(/^:(?=[^:])/, '').replace(/(?<=[^:]):$/, '')))) return true
    }
  }
  return false
}
const HOME = /(?<![\w.])(?:\/(?:home|Users)\/|\/root(?![\w-])|~\/)|\b[a-z]:\\Users\\/i
const ACCOUNT = /(?<![\w/.-])(?:claude-code|codex|antigravity|[a-z]+-website)\/[1-9]\d*(?![\w/-])/

/** The words that a direction lists as private. A list that cannot be read is no empty one. */
export function wordsOf(value: unknown): string[] {
  if (value === undefined || value === null) return []
  const all = Array.isArray(value) ? value : [value]
  if (all.length > 500 || !all.every((one) => isText(one) || typeof one === 'number')) throw refused('private is no list of at most 500 words')
  return all.map(String)
}

/** What private thing the text holds, by its kind and in no word of the text, or nothing. `words` are those that the direction lists. */
export function privateIn(whole: string, words: readonly string[], { machine, user, home, accounts }: Names): string | undefined {
  const text = plain(whole)
  if (withoutEmails(text) !== text) return 'an email'
  if (HOME.test(text) || (home.length > 1 && text.includes(home))) return 'a path of a home'
  if (IPV4.test(text) || isIPv6In(text)) return 'a numeric address'
  if (/(?<!\w)w-[0-9a-f]{16}(?!\w)/.test(text)) return 'a Work ID'
  if (ACCOUNT.test(text) || accounts.some((one) => names(text, one))) return 'an Account'
  if (machine.some((one) => names(text, one))) return 'the name of this machine'
  if (user.some((one) => names(text, one))) return 'the name of the user the Host runs as'
  if (words.some((one) => names(text, one))) return 'a word that its direction lists under private'
  return undefined
}
