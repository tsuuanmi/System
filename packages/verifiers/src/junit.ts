/**
 * A strict reader for the JUnit XML that Node's built-in test reporter writes
 * (`node --test --test-reporter=junit`, Node 24). Standards: JUnit XML and
 * XML 1.0. It reads only XML structure, never element text (the stack is not
 * wanted), and fails closed: any input outside what it accepts is `undefined`
 * and the caller keeps its own reason. `failingTests` is the one seam to swap
 * for a real parser.
 *
 * Accepted: an XML declaration and processing instructions, comments, CDATA
 * sections, nested elements with attributes, the five predefined entities and
 * numeric references in attribute values, an unescaped `>` in attribute values
 * and text, exactly one root.
 *
 * Limits (all `undefined`): no DOCTYPE or any other `<!` declaration, no
 * namespace handling (a prefixed name is just a name), no custom entities, UTF-8
 * text only (the string is read as given), element text never read, one root,
 * a tag mismatch or an unterminated construct.
 */
export interface FailingTests {
  count: number
  first: { file: string; test?: string; message: string }
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

class Reject extends Error {}
const reject = (): never => {
  throw new Reject()
}

const isNameChar = (c: string) => !' \t\r\n/>='.includes(c) && c !== '<' && c !== '"' && c !== "'"
const isSpace = (c: string | undefined) => c === ' ' || c === '\t' || c === '\r' || c === '\n'

function isXmlChar(n: number): boolean {
  return n === 0x9 || n === 0xa || n === 0xd || (n >= 0x20 && n <= 0xd7ff) || (n >= 0xe000 && n <= 0xfffd) || (n >= 0x10000 && n <= 0x10ffff)
}

function decode(raw: string): string {
  let out = ''
  let i = 0
  for (;;) {
    const amp = raw.indexOf('&', i)
    if (amp < 0) return out + raw.slice(i)
    const semi = raw.indexOf(';', amp)
    if (semi < 0) return reject()
    out += raw.slice(i, amp)
    const ref = raw.slice(amp + 1, semi)
    if (ref.startsWith('#')) {
      const hex = ref[1] === 'x'
      const digits = ref.slice(hex ? 2 : 1)
      const n = Number.parseInt(digits, hex ? 16 : 10)
      const wellFormed = digits.length > 0 && [...digits].every((d) => (hex ? '0123456789abcdefABCDEF' : '0123456789').includes(d))
      if (!wellFormed || !isXmlChar(n)) return reject()
      out += String.fromCodePoint(n)
    } else if (Object.hasOwn(ENTITIES, ref)) {
      out += ENTITIES[ref]
    } else {
      return reject()
    }
    i = semi + 1
  }
}

function firstLine(message: string): string {
  const line = message.trim().split(/\r\n|\r|\n/, 1)[0] ?? ''
  return line
    .split(/[ \t]+/)
    .filter(Boolean)
    .join(' ')
}

interface Frame {
  name: string
  attrs: Map<string, string>
}

/** The first failing testcase and the count of failing testcases, or `undefined`. */
export function failingTests(xml: string): FailingTests | undefined {
  try {
    return read(xml)
  } catch {
    return undefined
  }
}

function read(xml: string): FailingTests | undefined {
  let pos = xml.charCodeAt(0) === 0xfeff ? 1 : 0
  const stack: Frame[] = []
  let rootSeen = false
  let count = 0
  let first: FailingTests['first'] | undefined

  const skipTo = (end: string, from: number): number => {
    const at = xml.indexOf(end, from)
    return at < 0 ? reject() : at + end.length
  }

  while (pos < xml.length) {
    const lt = xml.indexOf('<', pos)
    const text = xml.slice(pos, lt < 0 ? xml.length : lt)
    if (stack.length === 0 && text.trim() !== '') reject()
    if (lt < 0) break
    pos = lt
    if (xml.startsWith('<!--', pos)) {
      pos = skipTo('-->', pos + 4)
    } else if (xml.startsWith('<![CDATA[', pos)) {
      if (stack.length === 0) reject()
      pos = skipTo(']]>', pos + 9)
    } else if (xml.startsWith('<?', pos)) {
      pos = skipTo('?>', pos + 2)
    } else if (xml.startsWith('<!', pos)) {
      reject()
    } else if (xml.startsWith('</', pos)) {
      let end = pos + 2
      while (end < xml.length && isNameChar(xml[end]!)) end++
      const name = xml.slice(pos + 2, end)
      while (isSpace(xml[end])) end++
      if (xml[end] !== '>') reject()
      if (stack.pop()?.name !== name) reject()
      pos = end + 1
    } else {
      if (stack.length === 0 && rootSeen) reject()
      let end = pos + 1
      while (end < xml.length && isNameChar(xml[end]!)) end++
      const name = xml.slice(pos + 1, end)
      if (name === '') reject()
      const attrs = new Map<string, string>()
      for (;;) {
        while (isSpace(xml[end])) end++
        const c = xml[end]
        if (c === undefined) reject()
        if (c === '>' || c === '/') break
        const nameStart = end
        while (end < xml.length && isNameChar(xml[end]!)) end++
        const key = xml.slice(nameStart, end)
        if (key === '' || attrs.has(key)) reject()
        while (isSpace(xml[end])) end++
        if (xml[end] !== '=') reject()
        end++
        while (isSpace(xml[end])) end++
        const quote = xml[end]
        if (quote !== '"' && quote !== "'") reject()
        const close = xml.indexOf(quote!, end + 1)
        if (close < 0) reject()
        const raw = xml.slice(end + 1, close)
        if (raw.includes('<')) reject()
        attrs.set(key, decode(raw))
        end = close + 1
      }
      const selfClosing = xml[end] === '/'
      if (selfClosing) end++
      if (xml[end] !== '>') reject()
      pos = end + 1
      rootSeen = true

      const parent = stack[stack.length - 1]
      if (name === 'failure' && parent?.name === 'testcase') {
        const file = parent.attrs.get('file')
        const test = parent.attrs.get('name')
        if (file === undefined) reject()
        count++
        if (first === undefined) {
          const message = firstLine(attrs.get('message') ?? '')
          // A crashed file is a testcase named by its file path, as passed to node
          // (absolute, or relative to the report's file).
          const crashed = test === file || (test !== undefined && file!.endsWith(`/${test}`))
          first = crashed || test === undefined ? { file: file!, message } : { file: file!, test, message }
        }
      }
      if (!selfClosing) stack.push({ name, attrs })
    }
  }
  if (stack.length > 0 || !rootSeen) reject()
  return first === undefined ? undefined : { count, first }
}
