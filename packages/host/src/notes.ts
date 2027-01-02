/**
 * `notes.show`, `notes.add` and `notes.change`: the notes of a Project, which are the files `handoff.md`, `coordinator.md` and
 * `memory.md` in its directory under `projects/` in the Host home. People and sessions edit the same files, so each is read at each call and no
 * copy is kept, and an add at the end of a file only appends to it. `machines.ts` decides of which Projects another machine
 * may ask for them. `docs/operations/coordinator-notes.md` says what each note holds and what a line of the Host looks like.
 */
import { isUtf8 } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, readdir, realpath, rename, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { ApiError, NOTES, type Params, type Result } from '@system/api'
import { commitFile, committedFile, GitError, type NotCommitted } from '@system/git'
import type { Facts } from '@system/work'
import { requireNamed } from './projects.ts'
import { headingsOf, unfenced } from './status.ts'

type Projects = Facts['projects']
type Note = (typeof NOTES)[number]

/** The most bytes of a note in one answer. Three of them fit the socket's 1 MiB, though a byte can take six in JSON. */
const MOST_PART = 48 * 1024
/** The most bytes that a note may have after an add, or after a change that makes it longer. */
const MOST_NOTE = 48 * 1024
/** The most bytes of a note that an add looks through: more than one entry could make fit. */
const MOST_LOOKED = 2 * MOST_NOTE
/** The most bytes of a note that is read at all. */
const MOST_FILE = 1024 * 1024
/** How often an add or a change begins again because the file changed. */
const TRIES = 5
/** How long an answer waits for the commit. */
const COMMIT_MS = 5_000
/** How long it waits to learn whether git holds an entry. */
const HELD_MS = 4_000
/** The most ids that the message of a commit names. */
const MOST_NAMED = 20
/** How much of an entry the one that replaces it repeats. */
const FIRST_WORDS = 60

const refused = (why: string) => new ApiError('refused', why)
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error'
const pathOf = (project: string, note: Note) => `projects/${project}/${note}.md`

/** What a note holds and when it was changed, or nothing without the file. A refusal says no word of it. */
async function readNote(root: string, path: string): Promise<{ bytes: Buffer; mode: number; changedAt: string } | undefined> {
  try {
    // Not blocking: opening a named pipe would wait for a writer.
    const file = await open(join(root, path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = await file.stat()
      if (!stat.isFile()) throw refused(`${path} is not a file`)
      if (stat.size > MOST_FILE) throw refused(`${path} is over ${MOST_FILE / 1024 / 1024} MiB`)
      const bytes = await file.readFile()
      if (!isUtf8(bytes)) throw refused(`${path} is not UTF-8`)
      return { bytes, mode: stat.mode & 0o777, changedAt: stat.mtime.toISOString() }
    } finally {
      await file.close()
    }
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (codeOf(error) === 'ENOENT') return undefined
    throw refused(`${path} ${codeOf(error) === 'ELOOP' ? 'is a link, which is not followed' : `could not be read (${codeOf(error)})`}`)
  }
}

/** The names in the directory of a Project, or nothing without it. Neither it nor `projects` may be a link: that can lead anywhere. */
async function namesIn(root: string, project: string): Promise<string[] | undefined> {
  const path = `projects/${project}`
  try {
    for (const part of ['projects', path])
      if (!(await lstat(join(root, part))).isDirectory()) throw refused(`${part} in the Host home is a link or no directory, and is not used`)
    return await readdir(join(root, path))
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (codeOf(error) === 'ENOENT') return undefined
    throw refused(`${path} in the Host home could not be read (${codeOf(error)})`)
  }
}

const isWithin = (byte: number | undefined) => byte !== undefined && (byte & 0xc0) === 0x80

export async function showNotes(home: string, projects: Projects, { project, note, offset }: Params<'notes.show'>): Promise<Result<'notes.show'>> {
  requireNamed(home, projects, project)
  const root = await realpath(home)
  const names = (await namesIn(root, project)) ?? []
  const answer: Result<'notes.show'> = { project, notes: [], missing: [], unread: [] }
  for (const one of note === undefined ? NOTES : [note]) {
    try {
      // The listing says which name is there: on a file system that ignores case, a path does not.
      const found = names.includes(`${one}.md`) ? await readNote(root, pathOf(project, one)) : undefined
      if (!found) {
        answer.missing.push(one)
        continue
      }
      const { bytes, changedAt } = found
      if (isWithin(bytes[offset])) throw refused('offset: it is within a character; give the next of the answer before')
      let end = Math.min(offset + MOST_PART, bytes.length)
      while (isWithin(bytes[end])) end--
      const text = bytes.subarray(offset, end).toString()
      answer.notes.push({ note: one, bytes: bytes.length, changedAt, offset, text, ...(end < bytes.length ? { next: end } : {}) })
    } catch (error) {
      if (note !== undefined || !(error instanceof ApiError)) throw error
      answer.unread.push({ note: one, why: error.message })
    }
  }
  return answer
}

/** Texts that are a secret by their form, each by what it is called. */
const SECRETS: [what: string, form: RegExp][] = [
  ['a private key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY|PuTTY-User-Key-File-|AGE-SECRET-KEY-1/],
  [
    'a token',
    new RegExp(
      `(?<![A-Za-z0-9])(?:${[
        'gh[a-z]_\\w{30,}|github_pat_\\w{30,}|glpat-[\\w-]{20,}', // GitHub, GitLab
        'sk-(?=[\\w-]*\\d)[\\w-]{20,}|[rs]k_(?:live|test)_\\w{16,}|hf_\\w{30,}', // Anthropic and OpenAI, Stripe, Hugging Face
        'A(?:KIA|SIA)[A-Z0-9]{16}|AIza[\\w-]{35}|ya29\\.[\\w-]{20,}', // Amazon, Google
        'xox[a-z]-[\\w-]{10,}|xapp-[\\w-]{10,}|npm_\\w{36}|tskey-[\\w-]{16,}', // Slack, npm, Tailscale
        'eyJ[\\w-]{10,}\\.eyJ[\\w-]{10,}\\.', // A JSON Web Token
      ].join('|')})`,
    ),
  ],
  ['a password in an address', /:\/\/[^\s/:@]*:[^\s/@]+@/],
]

/** What a text holds that is a secret by its form. */
const secretIn = (text: string) => SECRETS.find(([, form]) => form.test(text))?.[0]
const secretRefused = (field: string, what: string) =>
  refused(`${field}: it holds what looks like ${what}; name the credential and where it is kept, and leave its value out`)

/**
 * A text as one line of an entry, or why it is none. White space and characters that do not show, also those that join, part or
 * turn others, become one space. A `<` that could begin a comment or an element is written as `&lt;`, the colon of the word
 * `Why:` as `&#58;`, and an id loses its brackets: only the Host's own words say where a text ends and which entry took the
 * place of which.
 */
function lineOf(field: string, given: string): string {
  const secret = secretIn(given)
  if (secret) throw secretRefused(field, secret)
  const text = given
    .toWellFormed()
    .replace(/[\s\p{Cc}\p{Zl}\p{Zp}[\p{Cf}&&\p{Default_Ignorable_Code_Point}]]+/gv, ' ')
    .trim()
    .replace(/<(?=[A-Za-z/!?])/g, '&lt;')
    .replace(/(?<!\S)Why:(?!\S)/g, 'Why&#58;')
    .replace(/\[+(n-[0-9a-f]{8})\]+/g, '$1')
  if (text === '') throw refused(`${field}: it is empty but for characters that do not show`)
  return text
}

/** What stands between the text of an entry and its reason. */
const WHY = ' Why: '

interface Entry {
  /** The number of its line. */
  n: number
  line: string
  stamp: string
  id: string
  /** Whose word it is, by which client, on which machine when not the Host's. */
  who: string
  text: string
  why?: string
  /** The entry whose place it took. */
  replaces?: string
  /** The entry that took its place, where the line says so. */
  by?: string
}
/** A line that begins a comment and does not end it. */
const COMMENT = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*<!--(?!.*-->)/
/**
 * The numbers of the lines that stand in neither a code block nor a comment, and which of the two is open after the last line. A
 * fence within a comment begins nothing, unless only with it every fence has its end.
 */
function plainOf(given: readonly string[]): { plain: number[]; open?: 'code block' | 'comment' } {
  // The line after the last one tells what is open.
  const lines = [...given, '']
  let comment = false
  const hidden = (line: string) => {
    const was = comment
    comment = was ? !line.includes('-->') : COMMENT.test(line)
    return was
  }
  const plain = unfenced(lines, hidden)
  if (comment) return { plain, open: 'comment' }
  if (plain.at(-1) === given.length) return { plain: plain.slice(0, -1) }
  const outside = new Set(unfenced(lines))
  const other = [...lines.keys()].filter((n) => !hidden(comment || outside.has(n) ? lines[n]! : '') && outside.has(n))
  return other.at(-1) === given.length ? { plain: other.slice(0, -1) } : { plain, open: 'code block' }
}
/**
 * The entries among the lines; one in a code block or a comment is none. No text holds the words that part one, but for what a
 * person wrote by hand (`lineOf`).
 */
function entriesOf(lines: readonly string[]): Entry[] {
  const plain = new Set(plainOf(lines).plain)
  return lines.flatMap((raw, n) => {
    if (!plain.has(n)) return []
    const line = raw.replace(/\r$/, '')
    const [, stamp, id, said] = /^- (\d{4}-\d\d-\d\d \d\d:\d\d UTC) \[(n-[0-9a-f]{8})\] (.*)$/.exec(line) ?? []
    if (stamp === undefined) return []
    const by = / Replaced by \[(n-[0-9a-f]{8})\] on [\d-]{10} [\d:]{5} UTC\.$/.exec(said!)?.[1]
    const old = / Replaces \[(n-[0-9a-f]{8})\] of /.exec(said!)
    const own = said!.slice(0, old?.index)
    const who = /^(?:operator|a session's own conclusion), from [^:]*(?: on machine:[a-z0-9-]+)?: /.exec(own)?.[0] ?? ''
    const [text, ...why] = own.slice(who.length).split(WHY)
    return [
      {
        ...{ n, line, stamp, id: id!, who, text: text! },
        ...(why.length === 0 ? {} : { why: why.join(WHY) }),
        ...(old === null ? {} : { replaces: old[1]! }),
        ...(by === undefined ? {} : { by }),
      },
    ]
  })
}

/** The first words of the text of an entry. */
function firstWords({ text }: Entry): string {
  const characters = [...text]
  if (characters.length <= FIRST_WORDS) return text
  const cut = characters.slice(0, FIRST_WORDS + 1).join('')
  return `${cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut}…`
}

const isBlank = (line: string | undefined) => line !== undefined && line.trim() === ''

/** The lines with the entry at the end of the section `## Remembered`, which is made at the end where there is none. Every other byte stays. */
function placed(path: string, lines: readonly string[], entry: string): string {
  const headings = headingsOf(lines, plainOf(lines).plain)
  const heading = headings.findIndex((n) => /^## Remembered\s*$/.test(lines[n]!))
  const end = heading === -1 ? lines.length : (headings[heading + 1] ?? lines.length)
  const before = lines.slice(0, end)
  // There the entry would be none.
  const { open } = plainOf(before)
  if (open) throw refused(`${path} has a ${open} that is not closed before the place of the new line; close it, then send this request again`)
  /** The end of line that the text before the new one has. */
  const endOf = (line: string | undefined) => (line?.endsWith('\r') ? '\r\n' : '\n')
  if (heading === -1) {
    const eol = endOf(lines.at(-2))
    const text = lines.join('\n')
    const gap = text === '' ? '' : `${text.endsWith('\n') ? '' : eol}${/(?:^|\n)\r?\n$/.test(text) ? '' : eol}`
    return `${text}${gap}## Remembered${eol}${eol}${entry}${eol}`
  }
  let last = before.findLastIndex((line) => !isBlank(line))
  // The last line of a file may have no end, and then the one before it tells.
  const eol = endOf(last === lines.length - 1 ? lines[last - 1] : lines[last])
  let gap = lines[last]!.startsWith('- ') ? '' : eol
  // An empty line that is there already is used, where another one or the end of the file follows it.
  if (gap && isBlank(lines[last + 1]) && isBlank(lines[last + 2])) {
    last++
    gap = ''
  }
  const head = lines.slice(0, last + 1).join('\n')
  return last === lines.length - 1 ? `${head}${eol}${gap}${entry}${eol}` : `${head}\n${gap}${entry}${eol}${lines.slice(last + 1).join('\n')}`
}

/** The name under which a whole file is begun. One is enough: a home has one Host, which writes a note at a time. */
const begunOf = (root: string, path: string) => join(root, path.replace(/[^/]*$/, '.$&.new'))

/** Writes the file whole in the place of the one that was read. False where the file is no longer that one: then nothing is written. */
async function putWhole(root: string, path: string, before: { bytes: Buffer; mode: number } | undefined, bytes: Buffer): Promise<boolean> {
  const begun = begunOf(root, path)
  try {
    // What an ended Host left.
    await rm(begun, { force: true })
    try {
      const file = await open(begun, 'wx', 0o600)
      try {
        await file.chmod(before?.mode ?? 0o600)
        await file.writeFile(bytes)
        await file.sync()
      } finally {
        await file.close()
      }
      const now = await readNote(root, path)
      if (before === undefined ? now !== undefined : !now?.bytes.equals(before.bytes)) return false
      // A link, unlike a rename, puts nothing in the place of a file that another program made meanwhile.
      if (before === undefined) await link(begun, join(root, path))
      else await rename(begun, join(root, path))
      return true
    } finally {
      await rm(begun, { force: true })
    }
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (before === undefined && codeOf(error) === 'EEXIST') return false
    throw refused(`${path} could not be written (${codeOf(error)}); nothing was kept`)
  }
}

/**
 * Adds `more`, which ends with `line`, to the end of the file that is there, and so takes away nothing of another program. False
 * where the line is not in the file afterwards, because another program put its own in the place; undefined, with nothing
 * written, where the file cannot be added to.
 */
async function append(root: string, path: string, more: string, line: string): Promise<boolean | undefined> {
  let file: FileHandle
  try {
    await rm(begunOf(root, path), { force: true })
    file = await open(join(root, path), constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch {
    return undefined
  }
  try {
    const stat = await file.stat()
    // A second name of the file, such as a copy made of links, keeps what it has.
    if (!stat.isFile() || stat.nlink > 1) return undefined
    await file.writeFile(more)
    await file.sync()
    const now = await readNote(root, path)
    const text = now?.bytes.toString() ?? ''
    const at = text.indexOf(more)
    // What another program wrote meanwhile may have no end of its last line.
    const stuck = at > 0 && !/^\r?\n/.test(more) && !/(?:^\uFEFF|\n)$/.test(text.slice(0, at))
    if (!stuck) return text.split(/\r?\n/).includes(line)
    const parted = `${text.slice(0, at)}${more.endsWith('\r\n') ? '\r\n' : '\n'}${text.slice(at)}`
    if (await putWhole(root, path, now, Buffer.from(parted))) return true
    throw refused('changed again')
  } catch (error) {
    const code = error instanceof ApiError ? '' : ` (${codeOf(error)})`
    throw refused(
      `${path} was written to, but not as it should be${code}: the line, or a part of the line, may stand there, also behind the text of another program; look before you send this again`,
    )
  } finally {
    await file.close()
  }
}

/** The end of the last call for each key: an add to the same file or a change of it, or a commit in the same home. */
const turns = new Map<string, Promise<unknown>>()
/** Does `run` after the calls for `key` that came before it. */
function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
  const turn = (turns.get(key) ?? Promise.resolve()).then(run)
  const end = turn
    .catch(() => {})
    .then(() => {
      if (turns.get(key) === end) turns.delete(key)
    })
  turns.set(key, end)
  return turn
}

/** What `once` gives, which is tried again while another program changes the file under it. It waits for the calls for the same note before it. */
const untilWritten = <T>(root: string, path: string, once: () => Promise<T | undefined>): Promise<T> =>
  inTurn(join(root, path), async () => {
    for (let n = 0; n < TRIES; n++) {
      const done = await once()
      if (done) return done
    }
    throw refused(`${path} was changed by another program each time; nothing was written. Send this request again`)
  })

/** The names in the directory of the Project and the note as it is. Refused where the file is there under a name in other letters. */
async function noteToWrite(root: string, project: string, note: Note) {
  const path = pathOf(project, note)
  const names = await namesIn(root, project)
  const other = names?.includes(`${note}.md`) ? undefined : names?.find((name) => name.toLowerCase() === `${note}.md`)
  if (other !== undefined) throw refused(`${path}: ${other} is there in its place; rename it to ${note}.md`)
  return { names, before: await readNote(root, path) }
}
const notThere = (path: string) => refused(`${path} is not there: begin the notes of the Project first, as docs/operations/begin-project-notes.md says`)

const hasGit = (root: string) =>
  lstat(join(root, '.git')).then(
    () => true,
    () => false,
  )
/** The note in the last commit, with an end of line before and after each line; empty where git does not hold it or does not say. */
const heldText = async (root: string, path: string) =>
  (await hasGit(root))
    ? await committedFile(root, path, { timeoutMs: HELD_MS, maxBytes: MOST_FILE }).then(
        (text) => `\n${text.replaceAll('\r\n', '\n')}\n`,
        () => '',
      )
    : ''
const holds = (held: string, line: string) => held.includes(`\n${line}\n`)

/** What commits a note that git was not given. */
const NEXT = 'an add to this note or a change of it commits it after that'
/** Why git was not given the note, or does not hold it. */
const LEFT: Record<NotCommitted, (path: string) => string> = {
  ignored: (path) => `git ignores ${path}`,
  hidden: (path) => `git was told to pass over changes of ${path} (git update-index), so its last commit may not have it as it is`,
  elsewhere: (path) => `the git repository of the Host home does not hold ${path}: a directory above it is a repository of its own`,
  conflict: (path) => `${path} is in conflict in git, so nothing was committed; resolve it and run git add on it, and ${NEXT}`,
  detached: () => 'the Host home is on no branch (its HEAD is detached), so nothing was committed; check out a branch, and ' + NEXT,
  unfinished: () => 'a merge, revert, cherry-pick or rebase is under way in the Host home, so nothing was committed; end it, and ' + NEXT,
}

/**
 * Commits the note, and gives the reason when it could not. `what` is for the message: the id of an entry, or words for a
 * change. Nothing is done where the commit of another call took `line` along.
 */
async function commit(root: string, project: string, note: Note, what: string, line?: string): Promise<string | undefined> {
  if (!(await hasGit(root))) return 'the Host home is not a git repository'
  const path = pathOf(project, note)
  const until = Date.now() + COMMIT_MS
  const busy = `git is busy in the Host home, or its file .git/index.lock was left behind; ${NEXT}`
  const work = inTurn(root, async () => {
    if (Date.now() > until) return busy
    try {
      const held = await heldText(root, path)
      if (line !== undefined && holds(held, line)) return undefined
      const now = entriesOf((await readNote(root, path))?.bytes.toString().split('\n') ?? [])
      const others = now.map((one) => one.id).filter((one) => one !== what && !held.includes(`[${one}]`))
      const message = `Notes of ${project}, ${note}: ${[what, ...others].slice(0, MOST_NAMED).join(', ')}`
      const left = await commitFile(root, path, message, until)
      return left && LEFT[left](path)
    } catch (error) {
      // What git says can quote a file, so only its kind is told.
      if (!(error instanceof GitError)) return 'the note could not be read again'
      if (error.locked) return busy
      return error.exitCode === 'ENOENT' ? 'git is not installed' : `git failed with ${error.exitCode ?? 'a signal'}; run git status in the Host home`
    }
  })
  let timer: NodeJS.Timeout | undefined
  // Git is not ended halfway, which would leave its lock behind: the answer goes without it.
  const late = new Promise<string>((done) => {
    timer = setTimeout(() => done(`git did not end within ${COMMIT_MS / 1000} seconds, and may still commit it`), COMMIT_MS + 1_000)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

/** `machine` is the other machine that asks. Its name in the line has a colon, which no `from` can have, so only the Host can have written it. */
export async function addNote(home: string, projects: Projects, params: Params<'notes.add'>, machine?: string): Promise<Result<'notes.add'>> {
  const { project, note, by, replaces } = params
  const [text, from] = [lineOf('text', params.text), lineOf('from', params.from)]
  const why = params.why === undefined ? undefined : lineOf('why', params.why)
  requireNamed(home, projects, project)
  const root = await realpath(home)
  const path = pathOf(project, note)
  const who = `${by === 'operator' ? 'operator' : "a session's own conclusion"}, from ${from}${machine === undefined ? '' : ` on machine:${machine}`}: `

  const full = refused(
    `${path} would be over ${MOST_NOTE / 1024} KiB with this line, and nothing was written; replace or shorten entries first, or move out what no longer holds`,
  )

  type Kept = Pick<Result<'notes.add'>, 'id' | 'line' | 'duplicate' | 'replaced'>
  /** One try, or nothing when the file changed under it. */
  const once = async (): Promise<Kept | undefined> => {
    const { names, before } = await noteToWrite(root, project, note)
    if (note === 'handoff' && !before) throw notThere(path)
    // To look through a far longer one would hold the Host, and no line of an add makes it fit.
    if (before && before.bytes.length > MOST_LOOKED) throw full
    const whole = before?.bytes.toString() ?? ''
    // Some editors begin a file with a byte order mark, which is no part of its first line.
    const mark = whole.startsWith('\uFEFF') ? '\uFEFF' : ''
    const lines = whole.slice(mark.length).split('\n')
    const entries = entriesOf(lines)

    const twin = entries.find((one) => one.by === undefined && one.who === who && one.text === text)
    const [old, ...more] = replaces === undefined ? [] : entries.filter(({ id }) => id === replaces)
    if (twin) {
      if (replaces === undefined || twin.replaces === replaces || (twin === old && twin.why === why)) return { id: twin.id, line: twin.line, duplicate: true }
      if (old && twin !== old)
        throw refused(
          `replaces: the same words are in the note already, as ${twin.id}, which does not replace ${old.id}; nothing was written. Say in other words what holds now`,
        )
    }
    if (replaces !== undefined && !old) throw refused(`replaces: there is no entry ${replaces} in ${path}; read its id with notes.show`)
    if (more.length > 0) throw refused(`replaces: ${replaces} is in ${path} more than once; mend that in the file first`)
    if (old?.by !== undefined) throw refused(`replaces: ${old.id} was replaced by ${old.by} already; replace that one`)
    if (old && /^[ \t]+\S/.test(lines[old.n + 1] ?? ''))
      throw refused(`replaces: ${old.id} has more than one line in ${path}, by an edit; mend that in the file first`)

    let id: string
    do id = `n-${randomBytes(4).toString('hex')}`
    while (whole.includes(id))
    const stamp = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`
    const line = `- ${stamp} [${id}] ${who}${text}${why === undefined ? '' : WHY + why}${old ? ` Replaces [${old.id}] of ${old.stamp}: "${firstWords(old)}"` : ''}`
    const removed = old !== undefined && holds(await heldText(root, path), old.line)
    // Without the last line the one before it is the last, and keeps its end.
    if (old && removed) lines.splice(old.n, 1, ...(old.n === lines.length - 1 ? [''] : []))
    else if (old) lines[old.n] = lines[old.n]!.replace(/\r?$/, (end) => ` Replaced by [${id}] on ${stamp}.${end}`)
    const bytes = Buffer.from(mark + placed(path, lines, line))
    if (bytes.length > MOST_NOTE) throw full
    if (names === undefined)
      await mkdir(join(root, 'projects', project), { mode: 0o700, recursive: true }).catch((error: unknown) => {
        throw refused(`projects/${project} could not be made (${codeOf(error)})`)
      })
    // Where nothing is replaced and the line goes at the end, the new bytes are the old ones and some more.
    const end = before && !old && bytes.subarray(0, before.bytes.length).equals(before.bytes) ? bytes.subarray(before.bytes.length).toString() : undefined
    const added = end === undefined ? undefined : await append(root, path, end, line)
    if (!(added ?? (await putWhole(root, path, before, bytes)))) return undefined
    return { id, line, duplicate: false, ...(old ? { replaced: { id: old.id, line: old.line, removed } } : {}) }
  }

  const kept = await untilWritten(root, path, once)
  const reason = await commit(root, project, note, kept.id, kept.line)
  return { project, note, ...kept, committed: reason === undefined, ...(reason === undefined ? {} : { reason }) }
}

/** Puts `new` in the place of the one passage that reads `old`. What git does not hold of the lines that change is committed first, so that nothing is lost. */
export async function changeNote(home: string, projects: Projects, params: Params<'notes.change'>): Promise<Result<'notes.change'>> {
  const { project, note, old } = params
  const secret = secretIn(params.new)
  if (secret) throw secretRefused('new', secret)
  requireNamed(home, projects, project)
  const root = await realpath(home)
  const path = pathOf(project, note)

  /** One try, or nothing when the file changed under it. */
  const once = async (): Promise<true | undefined> => {
    const { before } = await noteToWrite(root, project, note)
    if (!before) throw notThere(path)
    const text = before.bytes.toString()
    const at = text.indexOf(old)
    if (at === -1)
      throw refused(
        `old: this text is not in ${path}; read the note with notes.show and give the passage exactly as it stands there. After a lost answer the change may be made already`,
      )
    if (text.includes(old, at + 1)) throw refused(`old: this text is in ${path} more than once; give more of the text around the one you mean`)
    const end = at + old.length
    const bytes = Buffer.from(text.slice(0, at) + params.new + text.slice(end))
    if (bytes.length > MOST_NOTE && bytes.length > before.bytes.length)
      throw refused(`${path} would be over ${MOST_NOTE / 1024} KiB with this change, and nothing was changed; shorten the note first`)

    // The whole lines in which the passage stands: its words alone can be in the last commit at another place.
    const from = at === 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1
    /** The end of the line that the character at `n` stands in. */
    const endOfLine = (n: number) => (text.indexOf('\n', n) + 1 || text.length + 1) - 1
    const lines = text.slice(from, endOfLine(end - 1))
    const inOld = secretIn(lines)
    const head = text.slice(from, at) + params.new
    // What follows on the same line. After a line break the next line stays as it is, and what it holds is not made by the change.
    const rest = head === '' || head.endsWith('\n') ? '' : text.slice(end, endOfLine(end))
    const made = secretIn(head + rest)
    if (made && made !== inOld && made !== secretIn(rest)) throw secretRefused('new', `${made} with the text beside it`)
    const isHeld = async () => holds(await heldText(root, path), lines.replaceAll('\r\n', '\n').replace(/\r$/, ''))
    if (!(await isHeld())) {
      if (inOld)
        throw refused(
          `old: its lines hold what looks like ${inOld}, which the last commit does not hold and is not to get; nothing was changed: edit the file yourself`,
        )
      const reason = await commit(root, project, note, 'as it was before a change')
      if (reason !== undefined || !(await isHeld()))
        throw refused(
          `${path} has the passage in lines that the last commit does not hold, and they could not be committed first: ${reason ?? 'git does not give them back'}. So nothing was changed; mend that and send this again, or edit the file yourself and keep what you take out`,
        )
    }
    return (await putWhole(root, path, before, bytes)) || undefined
  }

  await untilWritten(root, path, once)
  const reason = await commit(root, project, note, 'a passage changed')
  return { project, note, committed: reason === undefined, ...(reason === undefined ? {} : { reason }) }
}
