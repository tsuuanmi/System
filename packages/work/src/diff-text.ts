/**
 * The text a `diff-review` gives its readers, who have no checkout: the Tasks of a change, then its diff, within what the
 * smallest website takes. Every changed file is either shown or named as not shown.
 */
import { git, GitError } from '@system/git'
import { asPushed } from './publish.ts'

/** The most a whole prompt may take, as `sentSize` counts it: Muse takes 64,511 (`SEND_LIMIT` in packages/website/src/providers/muse), less the lines a website row puts around a step. */
export const PROMPT_ROOM = 64_511 - 1_024
/** The most the Host takes apart of one answer of git, on its own thread. */
const DIFF_MIB = 8
/** The lines of code around each change, the widest first; `function` is the whole function. */
const CONTEXTS = ['--function-context', '--unified=60', '--unified=25', '--unified=10', '--unified=3']

/** More lines around a change than the Host takes of all files: each changed file whole, as it was and as it is. */
const WHOLE_FILES = `--unified=${DIFF_MIB * 1024 * 1024}`

const WHOLE = 'This text holds the Task of a change and then its whole diff.'
const PART = 'This text holds the Task of a change and then a part of its diff: some changed files are not shown, and are named after the Task.'
/** Whether a stored text says that a part of the change is not shown. Its first line is the Host's, whatever the Task and the diff hold. */
export const saysPart = (text: string): boolean => text.startsWith(`${PART}\n`)

/** The bytes a text takes as Muse is sent it, in JSON of printable ASCII. No provider counts more for it. */
export function sentSize(text: string): number {
  let size = text.length
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code === 34 || code === 92 || (code >= 8 && code <= 13 && code !== 11)) size += 1
    else if (code < 32 || code > 126) size += 5
  }
  return size
}

/** The lines of a text that fit, with a line that says it was cut; a line too long for half of the room is cut inside. */
function cut(text: string, most: number): string {
  if (sentSize(text) <= most) return text
  const note = '[The Task is cut here.]'
  let end = 0
  for (let left = most - sentSize(note) - 2; end < text.length && (left -= sentSize(text[end]!)) >= 0; ) end++
  const line = text.lastIndexOf('\n', end)
  return `${text.slice(0, line > end / 2 ? line : end).replace(/[\uD800-\uDBFF]$/, '')}\n${note}`
}

/** `was` is the earlier name of a renamed file. */
interface Changed {
  path: string
  was?: string
  patch: string
}

/** Each changed file with its patch, in git's order; undefined when git writes more than the Host takes apart. */
async function patches(repository: string, from: string, to: string, context: string): Promise<Changed[] | undefined> {
  const read = (...form: string[]) =>
    git(
      repository,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        '--no-relative',
        '--find-renames',
        '--submodule=short',
        '--ignore-submodules=none',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        ...form,
        from,
        to,
        '--',
      ],
      asPushed,
      { maxBytes: DIFF_MIB * 1024 * 1024 },
    )
  let names: string[]
  let text: string
  try {
    names = (await read('--name-status', '-z')).split('\0')
    // Behind the second `@@` git writes the start of a line from above, cut: a value in it is not known any more.
    text = (await read('--patch', context))
      .split('\n')
      .map((line) => (line.startsWith('@@ ') ? line.slice(0, line.indexOf(' @@', 3) + 3) : line))
      .join('\n')
  } catch (error) {
    if (error instanceof GitError && error.tooLarge) return undefined
    throw error
  }
  // A line of a file has a mark before it, so only a header begins so. Git ends a line with a line feed alone, unlike `^` and `$` with `m`.
  const parts = text.split(/(?<=\n)(?=diff --git )/).filter(Boolean)
  const found: Changed[] = []
  for (let at = 0, part = 0; names[at]; at += 2) {
    const status = names[at]!
    const was = /^[RC]/.test(status) ? { was: names[++at]! } : {}
    // A file that became a link, or the other way round, is one removed and one added.
    const next = part + (status === 'T' ? 2 : 1)
    found.push({ path: names[at + 1]!, ...was, patch: parts.slice(part, next).join('').trimEnd() })
    part = next
  }
  if (
    found.reduce((sum, { patch }) => sum + patch.split('\n').filter((line) => line.startsWith('diff --git ')).length, 0) !== parts.length ||
    found.some(({ patch }) => !patch)
  )
    throw new Error('the diff and the names of the changed files do not agree')
  return found
}

const isTest = (path: string) => /(?:^|\/)(?:tests?|__tests__|specs?)\/|[._-](?:test|spec)\.[^/]+$|(?:^|\/)test_[^/]+$/i.test(path)
const isDocument = (path: string) => /\.(?:md|mdx|rst|adoc)$/i.test(path)
/** git says so in place of the lines of a file, as of a picture. */
const isBinary = ({ patch }: Changed) => patch.split('\n').some((line) => /^(?:Binary files .* differ|GIT binary patch)$/s.test(line))

/** A name that holds a word for a secret, joined with other words or not, with what may close it, as in `config['password']`. */
const NAME = String.raw`(?:password|passwd|passphrase|pwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key)[\w-]{0,60}\\?["'\x60]?\]?`
/** What makes it an assignment, up to the value: `=` in its kinds, also behind a type, `:`, or the operator before a default, also one behind another value. */
const GIVEN = String.raw`[?!]?\s{0,20}(?::[^\n=:"'\x60]{1,80}=(?!=)|(?:\|\||\?\?|[+:])?=(?!=)|=>|\?\?|\|\||:(?!\s{0,20}\x60[^\d\x60]{0,1000}\x60))(?:(?:[ \t]{0,20}\n)?[^\n;]{0,200}?(?:\n[ \t]{0,40})?(?:\?\?|\|\|))?\s{0,20}`
/** One that is filled in, as '${TOKEN}' or '<token>', is no value. */
const FILLED = String.raw`\$[{(]|<[^>\n]{0,200}>|\{[^}\n]{0,200}\}`
/**
 * The forms of a secret, whoever it belongs to. An assignment is told by its shape: such a name, `=` or `:`, and a value
 * of 8 characters or more written there. In doubt it is one. Each repetition is bounded, so that the time a long line
 * takes grows with its length and not faster.
 */
const FORMS: [string, RegExp][] = [
  ['a private key', /-----(?:BEGIN|END) [A-Z0-9 ]{0,40}PRIVATE KEY/],
  [
    'a token',
    /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{22}|glpat-[\w-]{20}|npm_[A-Za-z0-9]{36}|sk-[\w-]{20}|[sr]k_(?:live|test)_\w{10}|xox[abeprs]-[\w-]{10}|A(?:KIA|SIA)[A-Z0-9]{16}\b|AIza[\w-]{35})/,
  ],
  // Looked for from the start of a run of its characters alone, or many starts in one run would each read thousands of them.
  ['a token', /(?<![\w-])(?:[\w-]{0,60}-)?eyJ[\w-]{10,2000}\.eyJ[\w-]{10,4000}\.[\w-]{10}/],
  ['a token', /\bBearer [\w.~+/-]{20}/i],
  ['a password in a URL', /:\/\/[^\s/:@"'`]{0,200}:(?!\$[{(]|\$\w{1,60}@|[<{])[^\s/@"'`]{1,1000}@/],
  // In quotes, single or triple. In backticks behind a colon, as names stand in prose, only with a digit.
  [
    'a password assignment',
    new RegExp(String.raw`${NAME}${GIVEN}[a-z@]{0,2}\\?(?:""|'')?(["'\x60])(?!\$[a-z_]{1,60}\1|(?:${FILLED})\1|\$[{(])(?:(?!\1)[^\n]){8,1000}\1`, 'i'),
  ],
  // Over several lines: a quote that its line does not close, or a value that begins below a quote or the mark of a YAML block.
  [
    'a password assignment',
    new RegExp(
      String.raw`${NAME}${GIVEN}(?:(?:""|'')?["'\x60](?!${FILLED})[^\n"'\x60]{8,1000}\n|(?:[|>][+\d-]{0,2}|"""|'''|["'\x60])[ \t]{0,20}\r?\n\s{0,80}(?![\w$.?]{1,200}[(\[]|[\w.-]{1,200}=${FILLED}|${FILLED})[^\s"'\x60]{8})`,
      'i',
    ),
  ],
  // Without quotes: a value with a letter and a digit that is no call, index or template.
  [
    'a password assignment',
    new RegExp(
      String.raw`${NAME}[ \t]{0,20}(?:=(?![=>])|:)[ \t]{0,20}(?![\w$.?]{1,200}!?[(\[<]|\$[a-z_{(]|[<({\[])(?=\S{0,200}\d)(?=\S{0,200}[a-z])[^\s"'\x60]{8}`,
      'i',
    ),
  ],
  // As a line of an environment file, or as a list and an image give one: any value.
  [
    'a password assignment',
    new RegExp(
      String.raw`(?<![^\n])[ \t]{0,40}(?:export[ \t]{1,20}|-[ \t]{1,20}["']?|(?:ENV|ARG)[ \t]{1,20})?[\w.-]{0,60}${NAME}=(?!\$[a-z_{(]|[<({\[])[^\s"'\x60()]{7,1000}[^\s"'\x60(),]["']?[ \t]{0,20}(?:#[^\n]*)?\r?(?![^\n])`,
      'i',
    ),
  ],
]

type Guard = (text: string, location: string) => void
const refused = (where: string, form: string) => new Error(`${where} holds what has the form of ${form}; nothing was given to a Worker`)

/** Looks for a login value in a text, also for one of several lines that are indented, end with a carriage return, or stand each in quotes or behind the mark of a comment. */
function refuseLogins(text: string, where: string, guard: Guard): void {
  guard(text, where)
  const lines = text.split('\n').map((line) => line.trim())
  guard(lines.join('\n'), where)
  guard(lines.map((line) => line.replace(/^(?:#|\/\/|\*|>|["'`])\s{0,20}/, '').replace(/(?:\\n)?["'`]?\s{0,20}[+,\\]?$/, '')).join('\n'), where)
}

/** Throws when a text has the form of a secret or `guard` finds a login value in it. The error names `where`, never the value. */
export function refuseSecrets(text: string, where: string, guard: Guard): void {
  refuseLogins(text, where, guard)
  const form = FORMS.find(([, pattern]) => pattern.test(text))
  if (form) throw refused(where, form[0])
}

/** The file as it was and as it is, as far as a patch shows it: without the marks of the lines, so that a value over two lines is whole. */
function sides(patch: string): string[] {
  // Git says with a `\` that a file ends without a line feed, also between the lines of the other side.
  const lines = patch.split('\n').filter((line) => !line.startsWith('\\'))
  return ['+', '-'].map((mark) =>
    lines
      .filter((line) => !line.startsWith(mark))
      .map((line) => line.slice(1))
      .join('\n'),
  )
}

/** Throws when the lines that a patch shows hold a secret. */
function refuseIn({ path, patch }: Changed, guard: Guard): void {
  for (const side of sides(patch)) refuseSecrets(side, `the diff of ${path}`, guard)
}

/**
 * Throws when a changed file, given whole, holds what the lines around a change could show in part and so unknown: a private
 * key, a login value, or any other form that stands on more than one line. A form within one line is shown whole or not at all.
 */
function refuseParts({ path, was, patch }: Changed, guard: Guard): void {
  for (const name of was === undefined ? [path] : [was, path]) refuseSecrets(name, 'the name of a changed file', guard)
  for (const side of sides(patch)) {
    refuseLogins(side, `the diff of ${path}`, guard)
    const form = FORMS.find(([, pattern], at) =>
      at === 0 ? pattern.test(side) : [...side.matchAll(new RegExp(pattern, `${pattern.flags}g`))].some(([found]) => found.includes('\n')),
    )
    if (form) throw refused(`the diff of ${path}`, form[0])
  }
}

const named = (path: string) => (/[\p{C}`]/u.test(path) ? JSON.stringify(path) : `\`${path}\``)

/**
 * The text for the readers, of at most `room` as `sentSize` counts. First the Tasks, up to a third of it. Then the code, with
 * the widest context with which all of it fits, else as many files as fit, the smallest first; then in the same way the
 * tests and the documents, with 3 lines. It throws when a secret is found, also in a file that is not shown, and when
 * no file can be shown. `clean` takes the paths of the machine out of a text.
 */
export async function diffText({
  repository,
  mergeBase,
  head,
  tasks,
  room,
  clean,
  guard,
}: {
  repository: string
  mergeBase: string
  head: string
  tasks: string
  room: number
  clean: (text: string) => string
  guard: Guard
}): Promise<string> {
  const least = await patches(repository, mergeBase, head, CONTEXTS.at(-1)!)
  if (!least) throw new Error(`the diff is larger than the ${DIFF_MIB} MiB the Host looks through`)
  if (least.length === 0) throw new Error('the head changes no file')
  const whole = await patches(repository, mergeBase, head, WHOLE_FILES)
  if (!whole) throw new Error(`the changed files, each read whole, are larger than the ${DIFF_MIB} MiB the Host looks through`)
  for (const file of whole) refuseParts(file, guard)
  for (const file of least) refuseIn(file, guard)
  const task = cut(tasks.trimEnd(), Math.floor(room / 3))

  const shown = new Map<string, string>()
  const compose = () => {
    const missing = least.filter(({ path }) => !shown.has(path)).map(({ path }) => named(path))
    return [
      missing.length ? PART : WHOLE,
      '',
      task,
      '',
      ...(missing.length ? [`These files were changed too, and their diff is not shown here: ${missing.join(', ')}.`, ''] : []),
      'The diff:',
      ...least.flatMap(({ path }) => shown.get(path) ?? []),
    ].join('\n')
  }
  let left = room - sentSize(compose())
  if (left < 0) throw new Error(`the names of its ${least.length} changed files do not fit into the text`)
  /** What showing a file takes: its patch and a line end, less its name among those not shown. */
  const cost = ({ path, patch }: Changed) => sentSize(patch) + 2 - sentSize(named(path)) - 2
  const show = (files: Changed[]) => {
    for (const file of files) {
      shown.set(file.path, file.patch)
      left -= cost(file)
    }
  }
  const total = (files: Changed[]) => files.reduce((sum, file) => sum + cost(file), 0)
  const cleaned = (files: Changed[]) => files.map(({ path, patch }) => ({ path, patch: clean(patch) }))
  const readable = least.filter((file) => !isBinary(file))
  const code = (files: Changed[]) => files.filter(({ path }) => !isTest(path) && !isDocument(path))
  const wanted = new Set(code(readable).map(({ path }) => path))

  for (const context of wanted.size ? CONTEXTS : []) {
    const all = await patches(repository, mergeBase, head, context)
    const files = cleaned((all ?? []).filter(({ path }) => wanted.has(path)))
    if (!files.length || total(files) > left) continue
    // The lines around a change were not looked at yet.
    for (const file of files) refuseIn(file, guard)
    show(files)
    break
  }
  for (const files of [
    code(readable).filter(({ path }) => !shown.has(path)),
    readable.filter(({ path }) => isTest(path)),
    readable.filter(({ path }) => isDocument(path) && !isTest(path)),
  ]) {
    for (const file of cleaned(files).sort((a, b) => cost(a) - cost(b))) {
      if (cost(file) <= left) show([file])
    }
  }
  if (!shown.size) throw new Error('the diff of none of its files is text that fits')
  return compose()
}
