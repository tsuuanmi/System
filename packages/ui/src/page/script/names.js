// The short name of a thing in a row. Its whole title stands in the title of the row and where the thing is opened.

// A text without the marks of Markdown; what stands in backticks is left as it is. An address that only the marks interrupted is
// hidden here, for every name, if need be with every sign of them dropped. A name of which nothing is left is the title as it is written.
const unmarked = (t) =>
  anon(t)
    .split(/(`+[^`]*`+)/)
    .map((part, i) =>
      i % 2
        ? part.replace(/^`+|`+$/g, '')
        : part
            .replace(/!?\[([^\]]*)\]\([^()\s]*\)/g, '$1')
            .replace(/(\*\*|~~)(?=\S)([^\n]+?)(?<=\S)\1/g, '$2')
            .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\w*])/g, '$1')
            .replace(/(?<!\w)(__?)(?=[^\s_])([^_\n]+?)(?<=\S)\1(?!\w)/g, '$2'),
    )
    .join('')
    .replace(/^\s*(?:(?:#{1,6}|[-*+>])\s+)+/, '')
    .replace(/^[^@]*@[^]*/, (s) => {
      const bare = veiled(s).replace(/[*_~`]/g, ''),
        safe = veiled(bare)
      return safe === bare ? veiled(s) : safe
    })

// A sentence ends where a capital or a digit follows, or with its paragraph. A full stop at its end is left out.
const oneSentence = (t) => {
    const one = t
      .trim()
      .split(/\n\s*\n/)[0]
      .replace(/\s+/g, ' ')
    return (/^.*?(?<!\b(?:e\.g|i\.e|etc|vs|cf))[.?!](?= ["'(]?[\p{Lu}\p{N}])/u.exec(one)?.[0] ?? one).replace(/(?<!\.)\.$/, '')
  },
  // The first sentence whole, for two that would have the same short name.
  lead = (t) => cap1(oneSentence(unmarked(t))) || t

const NAMED = 48,
  REF = /(?:(?:PRs?|pull requests?) #?|#)?\d+/.source,
  MERGES = RegExp(`^May ((?=\\D)${REF}(?:(?:, and |, | and )${REF})*) be merged\\?`, 'i'),
  COMMIT = /^(?:build|chore|ci|docs|feat|fix|perf|refactor|release|research|revert|style|test)(?:\([^()]*\))?!?: /

// A name of over 48 characters ends before the first mark with three words before it, and one or two words before a colon go.
const trimmed = (t) => {
  let at = 0
  for (const m of t.matchAll(/: |; | \(| – |, /g)) {
    if (t.length - at <= NAMED) break
    const name = t.slice(at, m.index)
    if (name.split(' ').length > 2) return name
    if (m[0] === ': ') at = m.index + 2
  }
  return t.slice(at)
}

// The whole name, which heads a thing where it is opened, without marks and a full stop at its end.
const wholeName = (t) => {
  const s = unmarked(t)
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(?<!\.)\.$/, '')
  return COMMIT.test(s) ? s : cap1(s) || t
}

// The words that an opened question begins with, with a capital as its row has, also after marks. An address stays as it is.
const headOf = (t) => anon(t).replace(/^(?!\W*https?:)[\s*_~#>"'“(\[]*\p{Ll}/u, (m) => m.toUpperCase())

const brief = (t) => {
  const s = unmarked(t)
      .trim()
      .replace(/(?:\b(?:pull request|PR) )?https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)(?![\d/]|\?\w)/gi, 'PR $1'),
    merges = MERGES.exec(s)?.[1].match(/\d+(?=,| and |$)/g),
    account = /^Sign in to ([^?]+) again\?/i.exec(s)?.[1]
  return (
    cap1(
      short(trimmed(merges ? 'Merge PR ' + and(merges) : account ? 'Sign in to ' + account : oneSentence(s.replace(COMMIT, ''))), NAMED),
    ) || t
  )
}

// The names of the things of one list, by the text of each: those that would have the same keep their first sentence.
const naming = (texts) => {
  const all = texts.map((t) => [t, brief(t)]),
    many = new Map()
  for (const [, name] of all) many.set(name, (many.get(name) || 0) + 1)
  const names = new Map(all.map(([t, name]) => [t, many.get(name) > 1 ? lead(t) : name]))
  return (t) => names.get(t) ?? brief(t)
}
