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
}

const COMMIT = /^(?:build|chore|ci|docs|feat|fix|perf|refactor|release|research|revert|style|test)(?:\([^()]*\))?!?: /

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

// What a row says of a thing: the first sentence of its name, as much as two lines can hold. `bars` cuts what these do not.
const brief = (t) => {
  const s = unmarked(t)
    .trim()
    .replace(/(?:\b(?:pull request|PR) )?https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)(?![\d/]|\?\w)/gi, 'PR $1')
  return cap1(short(oneSentence(s.replace(COMMIT, '')), 300)) || t
}
