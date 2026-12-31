/** How the YAML of the Host home is read, by the Host and by a client of the same home. */
import { isScalar, LineCounter, parseDocument, visit, type Document, type Scalar, type YAMLError } from 'yaml'

/** Where a map of the document has a key for the second time. The parser's own check takes time with the square of the number of keys. */
function keyTwice(document: Document): number | undefined {
  let twice: number | undefined
  visit(document, {
    Map(_, map) {
      const seen = new Set<unknown>()
      const again = map.items.find(({ key }) => isScalar(key) && seen.size === seen.add(key.value).size)
      if (!again) return
      twice = (again.key as Scalar).range?.[0] ?? 0
      return visit.BREAK
    },
  })
  return twice
}

/** A parser's own message quotes the file and every client reads a reason, so a fault is told by its kind and place only. */
export const fault = (kind: string, at?: { line: number; col: number }) => `${kind}${at ? ` at line ${at.line}, column ${at.col}` : ''}`

/** The document of a text and its value. An error says `what`, then the fault. */
export function parsed(text: string, what = ''): { document: Document.Parsed; value: unknown } {
  const lines = new LineCounter()
  let document: Document.Parsed | undefined
  try {
    document = parseDocument(text, { lineCounter: lines, logLevel: 'error', uniqueKeys: false })
    if (document.errors[0]) throw document.errors[0]
    const twice = keyTwice(document)
    if (twice !== undefined) throw Object.assign(new Error(), { code: 'DUPLICATE_KEY', linePos: [lines.linePos(twice)] })
    return { document, value: document.toJS() }
  } catch (error) {
    const { name, code = name, linePos } = error as Partial<YAMLError> & Error
    let at = linePos?.[0]
    // An alias without its anchor is found only as the value is made, by an error with no place.
    if (!at && document) {
      const whole = document
      visit(whole, {
        Alias(_, alias) {
          if (alias.resolve(whole)) return
          at = lines.linePos(alias.range![0])
          return visit.BREAK
        },
      })
    }
    throw new Error(`${what}${fault(code, at)}`)
  }
}
