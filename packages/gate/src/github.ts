/** One repository on GitHub through `gh api`. It reads and cannot write. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'

const run = promisify(execFile)
const ref = z.object({ object: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }) })

export class Repository {
  readonly name: string
  constructor(name: string) {
    this.name = name
  }

  /** What GitHub answers to a GET of `path` under the repository. */
  read(path: string): Promise<unknown> {
    return this.#api('GET', `repos/${this.name}/${path}`)
  }

  /** What GitHub's GraphQL API answers to a query, which changes nothing: a mutation is refused. */
  query(query: string, variables: Record<string, unknown>): Promise<unknown> {
    if (!/^\s*query\b/.test(query)) throw new Error('not a GraphQL query')
    return this.#api('POST', 'graphql', { query, variables })
  }

  /**
   * The log of one job of GitHub Actions, as plain text. The ID of a job is that of its check run. A log holds terminal
   * escape sequences, which `gh` refuses to print without the flag; no other read passes it, so a `gh` without it still serves them.
   */
  log(job: number): Promise<string> {
    return this.#gh('GET', `repos/${this.name}/actions/jobs/${job}/logs`, undefined, ['--allow-escape-sequences'])
  }

  /** The commit of a branch; `undefined` when GitHub answers that there is no such branch. */
  async tip(branch: string): Promise<string | undefined> {
    try {
      return ref.parse(await this.read(`git/ref/heads/${branch}`)).object.sha
    } catch (error) {
      if (/\(HTTP 404\)/.test((error as Error).message)) return undefined
      throw error
    }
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

  async #api(method: 'GET' | 'POST', address: string, body?: unknown): Promise<unknown> {
    const answer = await this.#gh(method, address, body)
    try {
      return JSON.parse(answer)
    } catch (error) {
      throw new Error(`${method} ${address}: ${(error as Error).message}`)
    }
  }

  async #gh(method: 'GET' | 'POST', address: string, body?: unknown, flags: string[] = []): Promise<string> {
    const call = run('gh', ['api', '--method', method, address, ...flags, ...(body === undefined ? [] : ['--input', '-'])], {
      env: { ...process.env, GH_PROMPT_DISABLED: '1' },
      timeout: 60_000,
      maxBuffer: 256 * 1024 * 1024,
    })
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
}
