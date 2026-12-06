/**
 * The outputs of an answer: each output slot is a labelled fenced block of it. Pure text functions, no page and no Site.
 */
/**
 * The fenced blocks of Markdown by CommonMark's rule: a backtick or a tilde fence, closed by a line of the same character at
 * least as long (so a longer fence, or the other character, holds shorter ones). The blocks that fill `slots` (the first of a
 * name wins), and `outside`: the text of every other line, an unclosed fence included.
 */
function readBlocks(markdown: string, slots: readonly string[]): { blocks: Record<string, string>; outside: string } {
  const blocks: Record<string, string> = {}
  const outside: string[] = []
  let open: { char: string; length: number; label: string; lines: string[] } | undefined
  for (const line of markdown.split('\n')) {
    if (!open) {
      const start = /^ {0,3}(?:(`{3,})\s*([^`\s]*)|(~{3,})\s*(\S*))\s*$/.exec(line)
      if (start) open = { char: start[1] ? '`' : '~', length: (start[1] ?? start[3])!.length, label: (start[2] ?? start[4])!, lines: [line] }
      else outside.push(line)
      continue
    }
    open.lines.push(line)
    const end = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)
    if (end && end[1]![0] === open.char && end[1]!.length >= open.length) {
      if (slots.includes(open.label) && !(open.label in blocks)) blocks[open.label] = open.lines.slice(1, -1).join('\n')
      else outside.push(...open.lines)
      open = undefined
    }
  }
  if (open) outside.push(...open.lines)
  return { blocks, outside: outside.join('\n') }
}

/** The labelled fenced blocks of Markdown that fill `slots`; the first block with a name wins. */
export function parseBlocks(markdown: string, slots: readonly string[]): { blocks: Record<string, string>; missing: string[] } {
  const { blocks } = readBlocks(markdown, slots)
  return { blocks, missing: slots.filter((slot) => !(slot in blocks)) }
}

/**
 * An output without the control tokens its site leaks (the UI map's `answer.leakedTokens`), removed only where one sits at the very
 * start or end (whitespace around it ignored), repeatedly; one inside the content is kept. `removed` lists each removal; content
 * with none is returned as it was (WW6b).
 */
export function stripLeaked(content: string, tokens: readonly string[]): { content: string; removed: string[] } {
  const removed: string[] = []
  let text = content
  for (let found = true; found; ) {
    found = false
    for (const token of tokens) {
      const trimmed = text.trim()
      const rest = trimmed.startsWith(token) ? trimmed.slice(token.length) : trimmed.endsWith(token) ? trimmed.slice(0, -token.length) : undefined
      if (rest === undefined) continue
      text = rest
      removed.push(token)
      found = true
    }
  }
  return { content: removed.length ? text.trim() : content, removed }
}

const LANGUAGE_LABELS = new Set(['json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'xml', 'csv', 'markdown', 'md', 'text', 'plaintext', 'txt'])

/**
 * A JSON output without the code block's language label (web-1): when the content, after blank lines, opens with a line that is
 * exactly a known language name and the rest is valid JSON, the label line and the blank lines around it are dropped. Anything
 * else is returned as it was.
 */
export function stripLanguageLabel(content: string): string {
  const found = /^\s*([A-Za-z0-9]+)[ \t]*\r?\n/.exec(content)
  if (!found || !LANGUAGE_LABELS.has(found[1]!.toLowerCase())) return content
  const rest = content.slice(found[0].length).trim()
  try {
    JSON.parse(rest)
  } catch {
    return content
  }
  return rest
}

/**
 * A JSON output without the Markdown a Site writes around a URL (gemini.google.com, live 2026-12-06): where a URL is written as a
 * link to itself, `[https://a](https://a)`, the URL alone is kept. Only when the content is JSON before and after; a link whose
 * text is not its address is the Site's answer and stays.
 */
export function unlinkUrls(content: string): string {
  const isJson = (text: string): boolean => {
    try {
      JSON.parse(text)
      return true
    } catch {
      return false
    }
  }
  if (!isJson(content)) return content
  const plain = content.replace(/\[(https?:\/\/[^\]\s"\\]+)\]\(\1\)/g, '$1')
  return plain !== content && isJson(plain) ? plain : content
}

/** How many characters of the Markdown, whitespace ignored, are outside the blocks that fill `slots` (WW5c). */
export function outsideChars(markdown: string, slots: readonly string[]): number {
  return readBlocks(markdown, slots).outside.replace(/\s/g, '').length
}

/** How many characters of the page's rendered text, whitespace ignored, are not the label or the code of `blocks` (the generic turn's WW5c). */
export function unblocked(rendered: string, blocks: ReadonlyArray<{ label: string; code: string }>): number {
  let text = rendered
  for (const { label, code } of blocks) {
    const at = text.indexOf(code)
    if (at < 0) continue
    const named = label ? text.lastIndexOf(label, at) : -1
    text =
      named >= 0 ? text.slice(0, named) + text.slice(named + label.length, at) + text.slice(at + code.length) : text.slice(0, at) + text.slice(at + code.length)
  }
  return text.replace(/\s/g, '').length
}

/** Whether the text is Markdown with its characters escaped (a line of escaped tildes or backticks, or "\\:"), which never gives an output exactly (WW5d). */
function escapedMarkdown(markdown: string): boolean {
  return /^ {0,3}\\[~`]/m.test(markdown) || /\\:/.test(markdown)
}

/** The outputs an answer fills, and what it leaves outside them. */
export interface FilledOutputs {
  /** Each output's content, cleaned at its edges; one with no content is in `empty` instead. */
  contents: Record<string, string>
  missing: string[]
  empty: string[]
  /** Where each output came from: the rendered block that carries its name, the rendered text's own fences, or the blocks in the order asked. */
  filled: Record<string, 'block' | 'rendered' | 'order'>
  /** Characters of the answer, whitespace ignored, outside the output blocks: many means an output may be cut short. */
  outside: number
  /** Per output, the leaked tokens removed from its edges. */
  stripped: Record<string, string[]>
  /** An output that several rendered blocks claim: none of them is taken. */
  ambiguous?: { slot: string; blocks: number }
}

/**
 * Fill each of `slots` from the answer: the rendered code block labelled with its name, verbatim; when no block names
 * any slot (the Site showed the fences as text), the fenced blocks of the rendered text. With `inOrder` (the map's
 * `answer.blocksInOrder`: the Site shows a fence's name nowhere), when neither found an output and there are exactly as
 * many rendered blocks as outputs, the blocks in the order the outputs were asked. The Site's leaked control tokens are
 * removed at each output's edges, a JSON output never starts with its block's language label, and its URLs are plain.
 */
export function fillOutputs(
  answer: { text: string; blocks: ReadonlyArray<{ label: string; code: string }> },
  slots: readonly string[],
  leakedTokens: readonly string[],
  options: { inOrder?: boolean } = {},
): FilledOutputs {
  const filled: Record<string, 'block' | 'rendered' | 'order'> = {}
  let contents: Record<string, string> = {}
  let missing: string[] = []
  for (const slot of slots) {
    const named = answer.blocks.filter((block) => block.label === slot)
    if (named.length > 1) return { contents: {}, missing: [], empty: [], filled: {}, outside: 0, stripped: {}, ambiguous: { slot, blocks: named.length } }
    if (named.length) [contents[slot], filled[slot]] = [named[0]!.code, 'block']
    else missing.push(slot)
  }
  if (!Object.keys(contents).length && !escapedMarkdown(answer.text)) {
    const shown = parseBlocks(answer.text, slots)
    if (Object.keys(shown.blocks).length) {
      contents = shown.blocks
      missing = shown.missing
      for (const slot of Object.keys(shown.blocks)) filled[slot] = 'rendered'
    }
  }
  const inOrder = options.inOrder === true && !Object.keys(contents).length && answer.blocks.length === slots.length
  if (inOrder) {
    missing = []
    slots.forEach((slot, index) => ([contents[slot], filled[slot]] = [answer.blocks[index]!.code, 'order']))
  }
  // Filled from rendered blocks, the text is the page's own (no fences): what is outside is what is not a block's label or code.
  const outside = inOrder
    ? unblocked(answer.text, answer.blocks)
    : Object.values(filled).includes('block')
      ? unblocked(
          answer.text,
          answer.blocks.filter((block) => filled[block.label] === 'block'),
        )
      : outsideChars(answer.text, slots)
  const stripped: Record<string, string[]> = {}
  for (const [slot, content] of Object.entries(contents)) {
    const clean = stripLeaked(content, leakedTokens)
    if (clean.removed.length) stripped[slot] = clean.removed
    contents[slot] = unlinkUrls(stripLanguageLabel(clean.content))
  }
  // An output with no content (only whitespace) fails like a missing one, naming it.
  const empty = Object.keys(contents).filter((slot) => !contents[slot]!.trim())
  for (const slot of empty) delete contents[slot]
  return { contents, missing, empty, filled, outside, stripped }
}
