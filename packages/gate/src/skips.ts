/** Which lines of a test file skip or isolate a test, and which only hold the words. What cannot be told apart counts as a skip. */

/** `test.skip` and `context.skip()`, and the option as `skip: ...`, `'skip': ...` or `skip` alone. */
const SKIPS = /\.(?:skip|only|todo)\b|(?<=[{,]\s*|^[ \t]*)(?:(?:skip|only|todo)\s*(?=[,:}])|(['"])(?:skip|only|todo)\1\s*:)/gm
/** The same by a name in brackets: `test['skip']` and `{ ['skip']: ... }`. Read only where strings are told from code. */
const BRACKETED = /(?<=[\w$)\]]\s*)\[\s*(['"`])(?:skip|only|todo)\1\s*\]|\[\s*(['"`])(?:skip|only|todo)\2\s*\](?=\s*[:(])/g
const WORDS = ['skip', 'only', 'todo']

const BLANK = /[^\n]/g
const SPACE = /\s+/y
const WORD = /[\w$\u0080-\uffff]+/y
const COMMENT = /\/\/.*|\/\*[\s\S]*?\*\//y
const STRING = /'(?:[^'\\\n]|\\[\s\S])*'|"(?:[^"\\\n]|\\[\s\S])*"/y
const TEMPLATE = /(?:[^`\\$]|\\[\s\S]|\$(?!\{))*/y
const EXPRESSION = /\/(?![*/])(?:[^\\/[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/\w*/y
/** The words after which a slash begins a regular expression. After any other word it divides. */
const BEFORE_EXPRESSION = new Set(['return', 'typeof', 'case', 'in', 'of', 'do', 'else', 'void', 'delete', 'throw', 'new', 'instanceof', 'await', 'yield'])

/**
 * A source of the same length. In `code` the text of each string is blank, but for one that is only `skip`, `only` or
 * `todo`, which can name a property; in `bare` comments and regular expressions are blank too. `${` and its `}` are written
 * as round brackets.
 */
interface Source { text: string; code: string; bare: string }

/** `undefined` when strings and code cannot be told apart for certain. */
function sourceOf(text: string): Source | undefined {
  let [code, bare, at] = ['', '', 0]
  /** The last two tokens but space and comments: a word that a slash can follow as a division is `x`. */
  let [last, before] = ['', '']
  /** The open braces in each `${` that is open. */
  const open: number[] = []
  const match = (what: RegExp): string | undefined => {
    what.lastIndex = at
    return what.exec(text)?.[0]
  }
  const put = (length: number, inCode: string, inBare: string) => { code += inCode; bare += inBare; at += length }
  const token = (one: string) => { before = last; last = one }
  const operand = (one: string) => one === 'x' || one === ']'
  /** Reads on in a template to its end or its next `${`. */
  const template = (start: string): boolean => {
    const body = match(TEMPLATE)!
    const end = text[at + body.length]
    if (end === undefined) return false
    const inside = start === '`' && end === '`' && WORDS.includes(body) ? body : body.replace(BLANK, ' ')
    put(body.length, inside, inside)
    if (end === '`') {
      put(1, '`', '`')
      token('x')
    } else {
      put(2, ' (', ' (')
      open.push(0)
      token('(')
    }
    return true
  }
  while (at < text.length) {
    const char = text[at]!
    const plain = match(SPACE)
    if (plain) { put(plain.length, plain, plain); continue }
    const word = match(WORD)
    if (word) {
      put(word.length, word, word)
      token(last !== '.' && BEFORE_EXPRESSION.has(word) ? word : 'x')
      continue
    }
    if (char === "'" || char === '"') {
      const found = match(STRING)
      if (!found) return undefined
      const inside = WORDS.includes(found.slice(1, -1)) ? found : `${char}${found.slice(1, -1).replace(BLANK, ' ')}${char}`
      put(found.length, inside, inside)
      token('x')
      continue
    }
    if (char === '`') {
      put(1, char, char)
      if (!template(char)) return undefined
      continue
    }
    if (char === '}' && open.at(-1) === 0) {
      open.pop()
      put(1, ')', ')')
      if (!template('}')) return undefined
      continue
    }
    if (char === '/') {
      const comment = match(COMMENT)
      if (comment) { put(comment.length, comment, comment.replace(BLANK, ' ')); continue }
      if (text[at + 1] === '*') return undefined
      const expression = operand(last) ? undefined : match(EXPRESSION)
      // Behind these a slash can begin an expression or divide. `!` is one of them only behind a value.
      const either = [')', '}', '+', '-'].includes(last) || (last === '!' && (operand(before) || before === ')'))
      if (expression && either) {
        if (/['"`{}/]/.test(expression.slice(1, expression.lastIndexOf('/'))) || /[/*]/.test(text[at + expression.length] ?? '')) return undefined
      } else if (expression) {
        put(expression.length, expression, expression.replace(BLANK, ' '))
        token('x')
        continue
      }
    }
    if (open.length && char === '{') open[open.length - 1]!++
    if (open.length && char === '}') open[open.length - 1]!--
    put(1, char, char)
    token(char)
  }
  return open.length ? undefined : { text, code, bare }
}

/** Where an expression or a statement that begins at `from` ends: at a comma too for an expression, and at the end of its line for a statement. */
function endOf(bare: string, from: number, statement: boolean): number {
  let depth = 0
  for (let at = from; at < bare.length; at++) {
    const char = bare[at]!
    if ('([{'.includes(char)) depth++
    else if (')]}'.includes(char) && --depth < 0) return at
    if (depth) continue
    if (char === ';' || (char === ',' && !statement)) return at
    if (char === '\n' && statement && !/[=&|?:+\-*/%<>,(^!]\s*$/.test(bare.slice(Math.max(from, at - 200), at)) && !/^\s*(?:[.?:&|+\-*/%<>=,)^]|(?:in|instanceof|as|satisfies)\b)/.test(bare.slice(at, at + 200))) return at
  }
  return bare.length
}

const NAMES = /(?<![\w$.])[A-Za-z_$][\w$]*/g

/**
 * All that a source says of what these names stand for: each declaration, each assignment, and the same of the names in
 * them. `known` is false when a part of it is out of sight or can change unseen: a name of another file of the repository, or a `let`.
 */
function meaning({ text, bare }: Source, names: string[]): { said: string; known: boolean } {
  const said: string[] = []
  let known = true
  const all = new Set(names)
  for (const name of all) {
    const own = `(?<![\\w$.])${name.replaceAll('$', '\\$')}(?![\\w$])`
    for (const { index } of bare.matchAll(new RegExp(`(?<![\\w$.])(?:const|let|var|function\\s*\\*?|class)\\s+${own}`, 'g'))) {
      const end = endOf(bare, index, true)
      said.push(text.slice(index, end))
      if (/^(?:let|var)/.test(bare.slice(index))) known = false
      for (const [found] of bare.slice(index, end).matchAll(NAMES)) all.add(found)
    }
    for (const { index } of bare.matchAll(new RegExp(`${own}(?:\\s*[?!]?\\.\\s*[\\w$]+|\\s*\\[[^\\]\\n]*\\])*\\s*(?:(?:[-+*/%&|^]|\\*\\*|<<|>>>?|&&|\\|\\||\\?\\?)?=(?![=>])|\\+\\+|--)`, 'g'))) said.push(text.slice(index, endOf(bare, index, true)))
    for (const { index, 0: line } of bare.matchAll(new RegExp(`^import\\b[^;'"]*?${own}[^;'"]*?from\\s*['"]`, 'gm'))) {
      const from = text.slice(index + line.length)
      said.push(text.slice(index, endOf(bare, index, true)))
      if (/^(?:\.|@system\/)/.test(from)) known = false
    }
  }
  return { said: said.join('\n'), known }
}

/** What a property of a function can lead to that still runs it, or that a test function of some kind has. */
const RUNS = new Set(['call', 'apply', 'bind', 'valueOf', 'each', 'test', 'it', 'describe', 'suite', ...WORDS])
const TEST_NAMES = ['test', 'it', 'describe', 'suite', 't', 'context', 'ctx']

/** Whether the property found at `at` is one of a value that is no test function: something is read from what it holds, as in `answer.todo.items`. */
function ofData({ bare }: Source, at: number, length: number, tests: Set<string>): boolean {
  const read = /^\s*[?!]?\.\s*([A-Za-z_$][\w$]*)/.exec(bare.slice(at + length, at + length + 200))?.[1]
  const owner = /(?<![\w$)\]}'"`]|(?<!\.\.)\.\s*)[A-Za-z_$][\w$]*(?:\s*[?!]?\.\s*[\w$]+)*[?!]?$/.exec(bare.slice(Math.max(0, at - 200), at))?.[0]
  return read !== undefined && !RUNS.has(read) && owner !== undefined && !owner.split(/[^\w$]+/).some(name => tests.has(name))
}

/** A place that holds one of the words. `said` is the condition of an option with all that decides it, and `named` whether that condition is one name whose whole meaning is in sight. */
interface Place { line: string; kind: 'skip' | 'words'; named?: boolean; said: string }

function places(text: string): Place[] {
  // The line of each place, as it is written.
  const lines = text.split('\n')
  const lineAt = (index: number): string => lines[text.slice(0, index).split('\n').length - 1]!.trim()
  const source = sourceOf(text)
  const all = [...text.matchAll(SKIPS)]
  if (!source) return all.map(({ index }) => ({ line: lineAt(index), kind: 'skip', said: 'cannot be told' }))
  const tests = new Set([...TEST_NAMES, ...[...source.bare.matchAll(/^import\b([^;'"]*?)from\s*['"]/gm)].flatMap(({ index, 0: line, 1: names }) => (text.startsWith('node:test', index + line.length) ? names!.match(NAMES) ?? [] : []))])
  const meanings = new Map<string, ReturnType<typeof meaning>>()
  const inCode = [...source.code.matchAll(SKIPS), ...source.code.matchAll(BRACKETED)]
  const seen = new Set(inCode.map(({ index }) => index))
  return [
    ...inCode.map(({ index, 0: found }): Place => {
      const line = lineAt(index)
      if (found.startsWith('.') && ofData(source, index, found.length, tests)) return { line, kind: 'words', said: '' }
      const option = /^(['"]?)(skip|only|todo)\1\s*(:?)/.exec(source.code.slice(index, index + 200))
      if (!option) return { line, kind: 'skip', said: '' }
      const from = index + option[0].length
      const condition = option[3] ? text.slice(from, endOf(source.bare, from, false)).trim() : option[2]!
      const names = (option[3] ? source.bare.slice(from, endOf(source.bare, from, false)) : condition).match(NAMES) ?? []
      const key = names.join(' ')
      if (!meanings.has(key)) meanings.set(key, meaning(source, names))
      const { said, known } = meanings.get(key)!
      const named = option[2] === 'skip' && known && said !== '' && /^!*[A-Za-z_$][\w$]*$/.test(condition)
      return { line, kind: 'skip', named, said: `${condition}\n${said}` }
    }),
    ...all.filter(({ index }) => !seen.has(index)).map(({ index }): Place => ({ line: lineAt(index), kind: 'words', said: '' })),
  ]
}

/**
 * What of the places that skip or isolate a test a change adds. `skips`: one may skip or isolate a test that was not, or on
 * another condition. `words`: only lines whose named guard stayed, or that hold the words in a string or as a property of a value.
 */
export function added(before: string, after: string): { skips: boolean; words: boolean } {
  const had = places(before)
  /** The places of `some` without one that `had` for each, which is then used up. */
  const without = (some: Place[], same: (was: Place, is: Place) => boolean): Place[] => some.filter(is => {
    const at = had.findIndex(was => was.kind === is.kind && same(was, is))
    if (at >= 0) had.splice(at, 1)
    return at < 0
  })
  const now = places(after)
  const told = sourceOf(after) !== undefined
  const lines = without(now, (was, is) => told && was.line === is.line && was.said === is.said)
  const skips = without(lines.filter(({ kind }) => kind === 'skip'), (was, is) => is.named === true && was.said === is.said)
  return { skips: skips.length > 0, words: lines.length > skips.length }
}
