/** What a program reads of a review: its fixed last line, the short part above it, and above that the verdicts on the criteria. The one reader of all three. And which Work a branch names, and which Attempts wrote the newest change of a pull request. */

/** How the ID of the Work begins whose branch this is, as the Host names one; undefined for any other branch. */
export function workNamed(branch: string): string | undefined {
  const [, whole, digits] = /^system\/(w-[0-9a-f]+)$|-w([0-9a-f]{8})$/.exec(branch) ?? []
  return whole ?? (digits && `w-${digits}`)
}

type Git = (...args: string[]) => Promise<string>

/** The Attempts that the trailers of these commit messages name, each with its Work. */
export const attemptsIn = (messages: string): Map<string, string> =>
  new Map([...messages.matchAll(/^Attempt: ((w-[0-9a-f]+)\.\S+)$/gm)].map(([, attempt, work]) => [attempt!, work!]))

/** Whether a commit with these parents and this tree is git's own join of a branch with a commit of the base branch. No, too, where git cannot say: a conflict ends `merge-tree` with a failure, as a git without it does. */
async function cleanJoin(git: Git, base: string, parents: readonly string[], tree: string): Promise<boolean> {
  const [first, second, ...more] = parents as [string, string, ...string[]]
  if (more.length || (await git('rev-list', '-n', '1', second, `^${base}`)).trim()) return false
  const own = await git('merge-tree', '--write-tree', first, second).catch(() => '')
  return own.split('\n')[0] === tree
}

/**
 * The Attempt that the newest commit from `base` to `head` names which changed something, with its Work. A clean join with
 * the base branch, of which `base` is a commit, is no change. Undefined when that cannot be told: a commit up to there names
 * none or several, or is any other merge. `git` runs one git call in the repository.
 */
export async function newestAttempt(git: Git, base: string, head: string): Promise<{ work: string; attempt: string } | undefined> {
  const commits = (await git('log', '-z', '--first-parent', '--format=%P%n%T%n%B', `${base}..${head}`)).split('\0').filter(Boolean)
  for (const [at, commit] of commits.entries()) {
    const [line = '', tree = '', ...message] = commit.split('\n')
    const parents = line.split(' ')
    if (parents.length > 1) {
      if (await cleanJoin(git, base, parents, tree)) continue
      return undefined
    }
    const named = attemptsIn(message.join('\n'))
    if (!line || named.size !== 1) return undefined
    const before = commits[at + 1]?.split('\n')[1] ?? (await git('rev-parse', '--verify', `${line}^{tree}`)).trim()
    const [[attempt, work]] = named as unknown as [[string, string]]
    if (tree !== before) return { work, attempt }
  }
  return undefined
}

interface Tried {
  id: string
  status: string
  worker?: string | undefined
  change?: unknown
}
const gave = ({ status, change }: Tried): boolean => status === 'succeeded' || change !== undefined
/**
 * The Attempts that wrote what the commit of `attempt` holds: itself, and those of its step that gave or left a change, since
 * the next one goes on from what is left and its commit names it alone. Undefined when no step has it.
 */
export const wroteWith = <A extends Tried>(steps: readonly { attempts: readonly A[] }[], attempt: string): A[] | undefined =>
  steps.find(({ attempts }) => attempts.some(({ id }) => id === attempt))?.attempts.filter((one) => one.id === attempt || gave(one))
/**
 * The Attempts that gave or left a change in a step of which the commits of the pull request name none, as `named` has them.
 * A later repair may have handed that change in as its own, so they count as writers of the newest one. A step right after a
 * Check reads the change and gives none.
 */
export const leftOver = <A extends Tried>(steps: readonly { kind: string; attempts: readonly A[] }[], named: ReadonlyMap<string, string>): A[] =>
  steps
    .filter(({ kind, attempts }, at) => kind === 'worker' && steps[at - 1]?.kind !== 'check' && !attempts.some(({ id }) => named.has(id)))
    .flatMap(({ attempts }) => attempts.filter(gave))

const KIND = '(?:credentials|permissions|merge-rule|check|ci|dependency)'
const LINE = new RegExp(`^(\`?)Merge evidence: important=(\\d{1,9}); tests-weakened=(\\d{1,9}); always-asked=(none|${KIND}(?:, ${KIND})*)\\1$`)

export interface Evidence {
  important: number
  weakened: number
  kinds: string
}

/** The line above the short part of a review: from there to the last line it has one line for each finding, or `- none`. */
const SHORT = 'Short findings:'

/** The short part at the end of these lines: its findings, and whether every line of it has its form. */
function shortPart(lines: readonly string[]): { important: string[]; minor: number; whole: boolean } {
  const at = lines.lastIndexOf(SHORT)
  const part = at === -1 ? [] : lines.slice(at + 1).filter((line) => line.trim())
  const entries = part.map((line) => /^- (important|minor): (.*\S)/.exec(line))
  return {
    important: entries.flatMap((entry) => (entry?.[1] === 'important' ? [entry[2]!] : [])),
    minor: entries.filter((entry) => entry?.[1] === 'minor').length,
    whole: part.length > 0 && (entries.every(Boolean) || (part.length === 1 && part[0]!.trimEnd() === '- none')),
  }
}

/** What a reader says of one criterion. `label` is the first eight digits of the Work whose Task has it, a slash and its ID: two Tasks of one pull request can give one ID to two requirements. */
export interface CriterionVerdict {
  label: string
  word: 'met' | 'not-met' | 'unknown'
  /** What was opened, or why it is unknown. */
  evidence: string
}

/** The label by which a review names a criterion of the Task of a Work. */
export const criterionLabel = (work: string, id: string): string => `${work.slice('w-'.length, 'w-'.length + 8)}/${id}`

/** The line above the verdicts on the criteria, which stand above the short part. */
const CRITERIA = 'Criteria:'
const LABEL = /^- ([0-9a-f]{8}\/[a-z0-9]+(?:-[a-z0-9]+)*): /
const SAID = /^(met|not-met|unknown): (.*\S)/
/** The most characters of what stands behind the word. */
const BEHIND = 200

/** The verdicts that stand above the short part, in their order. A line of another form is left out, and so is each line whose label stands there twice: which one holds is not known. */
function verdictsIn(lines: readonly string[]): CriterionVerdict[] {
  const end = lines.lastIndexOf(SHORT)
  const above = end === -1 ? lines : lines.slice(0, end)
  const at = above.lastIndexOf(CRITERIA)
  const labelled = (at === -1 ? [] : above.slice(at + 1)).flatMap((line) => {
    const [start, label] = LABEL.exec(line) ?? []
    return label === undefined ? [] : [{ label, rest: line.slice(start!.length) }]
  })
  const times = new Map<string, number>()
  for (const { label } of labelled) times.set(label, (times.get(label) ?? 0) + 1)
  return labelled.flatMap(({ label, rest }) => {
    const [, word, evidence] = SAID.exec(rest) ?? []
    if (word === undefined || times.get(label) !== 1) return []
    // The cut may fall between the two halves of a character: the first half goes too.
    const shown = evidence!.length <= BEHIND ? evidence! : `${evidence!.slice(0, BEHIND - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
    return [{ label, word: word as CriterionVerdict['word'], evidence: shown }]
  })
}

/** The last line a `review` Worker writes, as it stands, the short part above it, and the verdicts above that; their form is in the instructions of the Workflow. No `line` for a text that does not end with it. */
export function partsOf(text: string): { line?: Evidence; short: ReturnType<typeof shortPart>; verdicts: CriterionVerdict[] } {
  const lines = text.trimEnd().split(/\r?\n/)
  const found = LINE.exec(lines.at(-1)!)
  const above = found ? lines.slice(0, -1) : lines
  return {
    ...(found ? { line: { important: Number(found[2]), weakened: Number(found[3]), kinds: found[4]! } } : {}),
    short: shortPart(above),
    verdicts: verdictsIn(above),
  }
}

/** What a review found: its last line, with every important finding that its short part names. Undefined for a text that does not end with the line. */
export function evidenceOf(text: string): Evidence | undefined {
  const { line, short } = partsOf(text)
  return line && { ...line, important: Math.max(line.important, short.important.length) }
}
