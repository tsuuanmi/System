/** One repository on GitHub through `gh api`: reads by path, commit and query, and writes that ask first whether it is private. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'

const run = promisify(execFile)
const sha = z.string().regex(/^[0-9a-f]{40}$/)
const made = z.object({ sha })
const named = z.object({ full_name: z.string() })
const pullRequest = z.object({
  number: z.number().int(), state: z.enum(['open', 'closed']), html_url: z.string(),
  head: z.object({ sha, ref: z.string(), repo: named.nullable() }), base: z.object({ ref: z.string(), repo: named }),
})
export type PullRequest = z.infer<typeof pullRequest>
const contents = z.object({ type: z.literal('file'), sha, encoding: z.string(), content: z.string() })
const history = z.array(z.object({ sha, commit: z.object({ message: z.string() }), parents: z.array(made) }))
const blob = z.object({ encoding: z.literal('base64'), content: z.string() })

export class Repository {
  readonly name: string
  constructor(name: string) { this.name = name }

  /** What GitHub answers to a GET of `path` under the repository. */
  read(path: string): Promise<unknown> {
    return this.#call('GET', path)
  }

  /** What GitHub's GraphQL API answers to a query, which changes nothing: a mutation is refused. */
  query(query: string, variables: Record<string, unknown>): Promise<unknown> {
    if (!/^\s*query\b/.test(query)) throw new Error('not a GraphQL query')
    return this.#api('POST', 'graphql', { query, variables })
  }

  #call(method: string, path: string, body?: unknown): Promise<unknown> {
    return this.#api(method, `repos/${this.name}${path && `/${path}`}`, body)
  }

  /**
   * The log of one job of GitHub Actions, as plain text. The ID of a job is that of its check run. A log holds terminal
   * escape sequences, which `gh` refuses to print without the flag; no other read passes it, so a `gh` without it still serves them.
   */
  log(job: number): Promise<string> {
    return this.#gh('GET', `repos/${this.name}/actions/jobs/${job}/logs`, undefined, ['--allow-escape-sequences'])
  }

  async #api(method: string, address: string, body?: unknown): Promise<unknown> {
    const answer = await this.#gh(method, address, body)
    try {
      return JSON.parse(answer)
    } catch (error) {
      throw new Error(`${method} ${address}: ${(error as Error).message}`)
    }
  }

  async #gh(method: string, address: string, body?: unknown, flags: string[] = []): Promise<string> {
    const call = run('gh', ['api', '--method', method, address, ...flags, ...(body === undefined ? [] : ['--input', '-'])], { env: { ...process.env, GH_PROMPT_DISABLED: '1' }, timeout: 60_000, maxBuffer: 256 * 1024 * 1024 })
    // A `gh` that exits before it reads closes the pipe: its exit status is the answer.
    call.child.stdin?.on('error', () => {})
    call.child.stdin?.end(body === undefined ? undefined : JSON.stringify(body))
    try {
      return (await call).stdout
    } catch (error) {
      const failure = error as Error & { code?: string | number; stderr?: string }
      throw new Error(failure.code === 'ENOENT' ? 'gh is not installed' : `${method} ${address}: ${failure.stderr || failure.message}`)
    }
  }

  /** `undefined` when GitHub answers that there is no such thing. */
  async #find(path: string): Promise<unknown> {
    try {
      return await this.#call('GET', path)
    } catch (error) {
      if (/\(HTTP 404\)/.test((error as Error).message)) return undefined
      throw error
    }
  }

  async #write(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<unknown> {
    const answer = z.object({ private: z.literal(true), visibility: z.literal('private').optional() }).safeParse(await this.#call('GET', ''))
    if (!answer.success) throw new Error(`GitHub does not say that ${this.name} is private, so nothing is written to it`)
    return this.#call(method, path, body)
  }

  async tip(branch: string): Promise<string | undefined> {
    const found = await this.#find(`git/ref/heads/${branch}`)
    return found === undefined ? undefined : z.object({ object: made }).parse(found).object.sha
  }

  async defaultBranch(): Promise<string> {
    return z.object({ default_branch: z.string() }).parse(await this.#call('GET', '')).default_branch
  }

  /** The newest commit that both hold, or nothing when they have no start in common. */
  async shared(one: string, other: string): Promise<string | undefined> {
    // The first page also lists the files that differ, with their text.
    const found = await this.#find(`compare/${one}...${other}?per_page=1&page=2`)
    return found === undefined ? undefined : z.object({ merge_base_commit: made }).parse(found).merge_base_commit.sha
  }

  /** The newest 100 commits that a commit holds, itself among them, each with its message and its parents. */
  async history(commit: string): Promise<Map<string, { message: string; parents: string[] }>> {
    const found = history.parse(await this.#call('GET', `commits?sha=${commit}&per_page=100`))
    return new Map(found.map(({ sha, commit: { message }, parents }) => [sha, { message, parents: parents.map(one => one.sha) }]))
  }

  /** Every item of a list that `path`, which ends in a query, gives 100 at a time. `items` takes those of one answer. */
  async pages<T>(path: string, items: (answer: unknown) => T[]): Promise<T[]> {
    const found: T[] = []
    for (let page = 1; ; page++) {
      const some = items(await this.read(`${path}per_page=100&page=${page}`))
      found.push(...some)
      if (some.length < 100) return found
    }
  }

  /** Every pull request from a branch of this repository, newest first. */
  async pullRequests(): Promise<PullRequest[]> {
    const all = await this.pages('pulls?state=all&sort=created&direction=desc&', answer => z.array(pullRequest).parse(answer))
    return all.filter(({ head, base }) => head.repo?.full_name === base.repo.full_name)
  }

  async isOpen({ number }: PullRequest): Promise<boolean> {
    return pullRequest.parse(await this.#call('GET', `pulls/${number}`)).state === 'open'
  }

  /** The text of a file at a commit. Bytes that are not UTF-8 are refused: they could not be written back as they were. */
  async file(commit: string, path: string): Promise<string | undefined> {
    const answer = await this.#find(`contents/${path}?ref=${commit}`)
    if (answer === undefined) return undefined
    const found = contents.safeParse(answer)
    if (!found.success) throw new Error(`${path} is not a file`)
    // Above 1 MB the answer holds no content, and the blob does.
    const { content } = found.data.encoding === 'base64' ? found.data : blob.parse(await this.#call('GET', `git/blobs/${found.data.sha}`))
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(content, 'base64'))
    } catch {
      throw new Error(`${path} is not UTF-8 text`)
    }
  }

  /** One commit on `parent`: its tree with these files over it. */
  async commit(parent: string, files: Map<string, string>, message: string): Promise<string> {
    const { tree } = z.object({ tree: made }).parse(await this.#call('GET', `git/commits/${parent}`))
    const entries = [...files].map(([path, content]) => ({ path, mode: '100644', type: 'blob', content }))
    const written = made.parse(await this.#write('POST', 'git/trees', { base_tree: tree.sha, tree: entries }))
    return made.parse(await this.#write('POST', 'git/commits', { message, tree: written.sha, parents: [parent] })).sha
  }

  /** Make the branch, or move it forward. GitHub refuses either when another push came first. */
  async move(branch: string, commit: string, exists: boolean): Promise<void> {
    if (exists) await this.#write('PATCH', `git/refs/heads/${branch}`, { sha: commit, force: false })
    else await this.#write('POST', 'git/refs', { ref: `refs/heads/${branch}`, sha: commit })
  }

  async open(branch: string, base: string, title: string, body: string): Promise<string> {
    return pullRequest.parse(await this.#write('POST', 'pulls', { head: branch, base, title, body })).html_url
  }
}
