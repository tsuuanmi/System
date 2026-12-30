/** A login that a person pasted: the Cookie header that its text holds, and whose the website says it is. Nothing of the text is run, and no error quotes it. */
import { ZodError } from 'zod'
import { NotAsked, WebsiteError } from './errors.ts'
import { askLogin as askChatgpt } from './providers/chatgpt/index.ts'
import { askLogin as askGemini } from './providers/gemini/index.ts'
import { endLoginChecks, museLogin } from './providers/muse/index.ts'

export { endLoginChecks }

/** The rows whose Accounts are signed in with a pasted cookie, and the site that the cookie is of. */
export const SITES = { 'muse-website': 'muse.ai', 'chatgpt-website': 'chatgpt.com', 'gemini-website': 'gemini.google.com' } as const
export type Row = keyof typeof SITES

/** Why a text is no login of the site. */
export class NoLogin extends Error {}

/** Who the website says a login is of, by the one or the other, neither where it does not say; or why that is not known: `unasked` where the question did not leave for a fault here. */
export type Whose = { email?: string; person?: string } | 'refused' | 'unanswered' | 'unasked'

/** Asks the website whose login this is, for an Account as the settings have it. It never rejects. */
export async function whose(row: Row, account: unknown, cookie: string, signal: AbortSignal, http?: typeof fetch): Promise<Whose> {
  try {
    if (row === 'muse-website') return { person: await museLogin(account, cookie, signal) }
    const email = await (row === 'chatgpt-website' ? askChatgpt : askGemini)(account, cookie, signal, http)
    return email ? { email } : {}
  } catch (error) {
    if (!signal.aborted && (error instanceof NotAsked || error instanceof ZodError)) return 'unasked'
    return error instanceof WebsiteError && error.unavailable === 'signed-out' ? 'refused' : 'unanswered'
  }
}

interface Pair {
  name: string
  value: string
  /** Of which site it is, where the text says. */
  domain?: string
}

/** Whether a browser would send a cookie of `domain` to the site, or `domain` is a part of the site. */
const isOf = (domain: string, site: string) => {
  const bare = domain.toLowerCase().replace(/^\./, '')
  return bare === site || site.endsWith(`.${bare}`) || bare.endsWith(`.${site}`)
}

/** The Cookie header in a pasted text: that header itself, a request copied as cURL, the JSON of cookies, or a Netscape cookie file. */
export function cookieOf(text: string, row: Row): string {
  const site = SITES[row]
  const given = text.trim()
  const cookie = /^curl(\.exe)?\s/i.test(given)
    ? cookieOfRequest(given, site)
    : /^[[{]/.test(given)
      ? headerOf(pairsOfJson(given), site)
      : FILE_LINE.test(given)
        ? headerOf(pairsOfFile(given), site)
        : given.replace(/[\r\n]+/g, '').replace(/^cookie:\s*/i, '')
  const pairs = cookie.split(';').map((pair) => pair.trim())
  if (!pairs.some((pair) => /^[^\s=]+=./.test(pair)) || pairs.some((pair) => /^[^=]*\s/.test(pair))) throw new NoLogin('That text holds no cookie.')
  if (/[^\t\x20-\x7e\x80-\xff]/.test(cookie)) throw new NoLogin('That cookie holds a character that no request can carry: copy it again.')
  return cookie
}

function headerOf(pairs: Pair[], site: string): string {
  const own = pairs.filter(({ domain }) => domain === undefined || isOf(domain, site))
  if (pairs.length > 0 && own.length === 0) throw new NoLogin(`Those cookies are of another site, not of ${site}.`)
  // One that would end its pair or the header is none that a browser holds.
  return own
    .filter(({ name, value }) => /^[^\s=;]+$/.test(name) && !/[;\r\n]/.test(value))
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ')
}

function pairsOfJson(text: string): Pair[] {
  let given: unknown
  try {
    given = JSON.parse(text)
  } catch {
    // The parser's own message quotes the text.
    throw new NoLogin('That text is not whole JSON: copy all of it.')
  }
  const cookies = Array.isArray(given) ? given : (given as { cookies?: unknown }).cookies
  if (typeof cookies !== 'object' || cookies === null) return []
  const list = Array.isArray(cookies) ? cookies : Object.entries(cookies).map(([name, value]) => ({ name, value }))
  return list.flatMap((one) =>
    typeof one?.name === 'string' && typeof one.value === 'string'
      ? [{ name: one.name, value: one.value, ...(typeof one.domain === 'string' ? { domain: one.domain } : {}) }]
      : [],
  )
}

/** A line of a Netscape cookie file: domain, subdomains, path, secure, expiry, name and value. */
const FILE_LINE = /^(#HttpOnly_)?([^\s#]\S*)[\t ]+(?:TRUE|FALSE)[\t ]+\/\S*[\t ]+(?:TRUE|FALSE)[\t ]+\d+[\t ]+(\S+)[\t ]*(.*)$/im
const pairsOfFile = (text: string): Pair[] =>
  text.split(/\r?\n/).flatMap((line) => {
    const [, , domain, name, value] = FILE_LINE.exec(line) ?? []
    return name === undefined ? [] : [{ domain: domain!, name, value: value! }]
  })

/** The cookies of a copied request to the site: of several, as a browser copies all of a page, those of the first that has some. */
function cookieOfRequest(text: string, site: string): string {
  const commands: string[][] = []
  for (const word of wordsOf(text)) {
    if (commands.length === 0 || (/^curl(\.exe)?$/i.test(word) && /[;&]$/.test(commands.at(-1)!.at(-1)!))) commands.push([])
    commands.at(-1)!.push(word)
  }
  const own = commands.map(requestOf).filter(({ url }) => URL.canParse(url) && isOf(new URL(url).hostname, site))
  if (own.length === 0) throw new NoLogin(`That is a request to another site, not to ${site}.`)
  return own.find(({ cookie }) => cookie !== '')?.cookie ?? ''
}

/** What one command of `curl` asks for, and the cookies it sends. */
function requestOf(words: string[]): { url: string; cookie: string } {
  const found: string[] = []
  let url: string | undefined
  for (let n = 1; n < words.length; n++) {
    const word = words[n]!
    const [, option, joined] = /^(--header|--cookie|-H|-b)(?:=|(?=[^-]))?(.*)$/s.exec(word) ?? []
    if (option) {
      const value = joined || (words[++n] ?? '')
      if (option === '-b' || option === '--cookie') found.push(value)
      else if (/^cookie:/i.test(value)) found.push(value.replace(/^cookie:\s*/i, ''))
    } else if (/^https?:\/\//i.test(word) && !/^(-e|--referer|-x|--proxy|-d|--data.*)$/.test(words[n - 1]!)) url ??= word
  }
  return { url: url ?? '', cookie: found.join('; ') }
}

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' }
/** The words of a command, as bash splits them or, where `^` stands before a quote or an end of line, as the Windows command line does. Only read, never run. */
function wordsOf(text: string): string[] {
  const windows = /\^["\r\n]/.test(text)
  // There `^` keeps the next character as it is, and an end of line after it is none.
  const line = windows ? text.replace(/\^(\r?\n|[^])/g, (_, next: string) => (/^\r?\n$/.test(next) ? '' : next)) : text.replace(/\\\r?\n/g, '')
  const words: string[] = []
  let word: string | undefined
  for (let n = 0; n < line.length; n++) {
    const at = line[n]!
    if (/\s/.test(at)) {
      if (word !== undefined) words.push(word)
      word = undefined
      continue
    }
    word ??= ''
    const ansi = !windows && at === '$' && line[n + 1] === "'"
    if (ansi) n++
    const quote = ansi ? "'" : at === '"' || (at === "'" && !windows) ? at : undefined
    if (quote === undefined) {
      word += at === '\\' && !windows ? (line[++n] ?? '') : at
      continue
    }
    for (n++; line[n] !== quote || (windows && line[n + 1] === '"' && n++ > 0); n++) {
      if (n >= line.length) throw new NoLogin('That request is not whole: copy all of it.')
      if (line[n] !== '\\' || !(ansi || (quote === '"' && /["\\$`]/.test(line[n + 1] ?? '')))) {
        word += line[n]
        continue
      }
      const code = ansi ? /^(?:u([0-9a-f]{4})|x([0-9a-f]{2}))/i.exec(line.slice(n + 1, n + 6)) : null
      if (code) {
        word += String.fromCharCode(parseInt((code[1] ?? code[2])!, 16))
        n += code[0].length
      } else {
        n++
        word += (ansi && ESCAPES[line[n]!]) || (line[n] ?? '')
      }
    }
  }
  if (word !== undefined) words.push(word)
  return words
}
