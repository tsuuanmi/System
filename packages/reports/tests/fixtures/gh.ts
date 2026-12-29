/**
 * `gh api` for the REST calls the command makes, answered from a bare repository and a JSON state file, with GitHub's refusals.
 * One process answers every call of a test: the `gh` that `support/gh.ts` writes hands each over in a directory of its own.
 */
import { execFileSync } from 'node:child_process'
import { constants, existsSync, openSync, closeSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { Socket } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { commitTree, git, tipOf, treeOn } from '../support/remote.ts'

const [file, calls] = process.argv.slice(2) as [string, string]
/** Thrown to end the call. */
class Reply {
  readonly body: unknown
  readonly error: string | undefined
  constructor(body: unknown, error?: string) {
    this.body = body
    this.error = error
  }
}
const answer = (body: unknown): never => {
  throw new Reply(body)
}
const refuse = (status: number, message: string): never => {
  throw new Reply({ message, status: String(status) }, `gh: ${message} (HTTP ${status})\n`)
}

/** What a repository has under these names, by one git: a name it does not have is `undefined`. */
function look(remote: string, ...names: string[]): ({ sha: string; type: string; content: Buffer } | undefined)[] {
  let out = execFileSync('git', ['--git-dir', remote, 'cat-file', '--batch'], { input: names.map((name) => `${name}\n`).join(''), maxBuffer: 64 * 1024 * 1024 })
  return names.map(() => {
    const head = out.subarray(0, out.indexOf(10)).toString()
    out = out.subarray(out.indexOf(10) + 1)
    const [, sha, type, size] = /^([0-9a-f]{40}) (\w+) (\d+)$/.exec(head) ?? []
    if (!sha) return undefined
    const content = out.subarray(0, Number(size))
    out = out.subarray(content.length + 1)
    return { sha, type: type!, content }
  })
}

function carryOut(state: any, args: string[], body: string | undefined): never {
  if (args[0] !== 'api' || args[1] !== '--method') throw new Reply('', `unsupported command ${args.join(' ')}\n`)
  const method = args[2]!
  const address = new URL(args[3]!, 'https://api.github.test/')
  const input = body === undefined ? undefined : JSON.parse(body)
  state.calls.push({ method, path: args[3], ...(input ? { input } : {}) })
  const [, owner, name, rest = ''] = /^\/repos\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(address.pathname) ?? []
  const repository = state.repositories[`${owner}/${name}`]
  if (!repository) refuse(404, 'Not Found')
  const remote: string = repository.remote
  const call = `${method} ${rest.split('/heads/')[0]}`
  // What a test lets happen just before one call: a person's push or close, or a failure of GitHub.
  if (state.before?.call === call) {
    const { push, fail, close } = state.before
    delete state.before
    if (close) Object.assign(repository.pulls[close - 1], { state: 'closed', sha: tipOf(remote, repository.pulls[close - 1].head) })
    if (push) git(remote, ['update-ref', `refs/heads/${push.branch}`, push.commit])
    if (fail) refuse(502, 'Bad Gateway')
  }
  const pull = (pr: any) => ({
    number: pr.number,
    state: pr.state,
    merged_at: pr.merged_at,
    html_url: `https://github.com/${owner}/${name}/pull/${pr.number}`,
    title: pr.title,
    body: pr.body,
    head: { ref: pr.head, sha: pr.state === 'open' ? tipOf(remote, pr.head) : pr.sha, repo: { full_name: pr.fork ?? `${owner}/${name}` } },
    base: { ref: pr.base, repo: { full_name: `${owner}/${name}` } },
  })
  const type = (object: string): string | undefined => look(remote, object)[0]?.type
  const blob = ({ sha, content }: { sha: string; content: Buffer }) => ({
    sha,
    encoding: 'base64',
    content: content.toString('base64').replace(/.{60}/g, '$&\n'),
  })

  if (method === 'GET') {
    if (!rest) answer({ full_name: `${owner}/${name}`, ...repository.answer })
    if (rest === 'pulls') {
      const size = Number(address.searchParams.get('per_page') ?? 30)
      const page = Number(address.searchParams.get('page') ?? 1)
      answer(
        repository.pulls
          .filter((pr: any) => address.searchParams.get('state') === 'all' || pr.state === 'open')
          .map(pull)
          .reverse()
          .slice((page - 1) * size, page * size),
      )
    }
    const one = /^pulls\/(\d+)$/.exec(rest)
    if (one) answer(pull(repository.pulls[Number(one[1]) - 1]))
    let found = /^git\/ref\/heads\/(.+)$/.exec(rest)
    if (found) {
      const sha = tipOf(remote, found[1]!)
      answer(sha ? { ref: `refs/heads/${found[1]}`, object: { type: 'commit', sha } } : refuse(404, 'Not Found'))
    }
    found = /^git\/commits\/([0-9a-f]{40})$/.exec(rest)
    if (found) {
      const [commit, tree] = look(remote, found[1]!, `${found[1]}^{tree}`)
      answer(commit?.type === 'commit' ? { sha: found[1], tree: { sha: tree!.sha } } : refuse(404, 'Not Found'))
    }
    found = /^git\/blobs\/([0-9a-f]{40})$/.exec(rest)
    if (found) {
      const [one] = look(remote, found[1]!)
      answer(one?.type === 'blob' ? blob(one) : refuse(404, 'Not Found'))
    }
    found = /^contents\/(.+)$/.exec(rest)
    if (found) {
      const ref = address.searchParams.get('ref')!
      const [commit, one] = look(remote, ref, `${ref}:${found[1]}`)
      if (commit?.type !== 'commit') refuse(404, `No commit found for the ref ${ref}`)
      if (!one) return refuse(404, 'Not Found')
      if (one.type === 'tree') answer([])
      // A file above 1 MB comes without its content.
      answer({ type: 'file', path: found[1], ...(one.content.length > 1024 * 1024 ? { sha: one.sha, encoding: 'none', content: '' } : blob(one)) })
    }
  }
  if (call === 'POST git/trees') {
    if (type(input.base_tree) !== 'tree') refuse(422, 'base_tree is not a tree')
    for (const entry of input.tree)
      if (
        entry.mode !== '100644' ||
        entry.type !== 'blob' ||
        typeof entry.content !== 'string' ||
        entry.path.split('/').some((one: string) => ['', '.', '..', '.git'].includes(one))
      )
        refuse(422, 'tree.path contains a malformed path component')
    answer({ sha: treeOn(remote, input.base_tree, Object.fromEntries(input.tree.map((entry: any) => [entry.path, entry.content]))) })
  }
  if (call === 'POST git/commits') {
    if (type(input.tree) !== 'tree' || input.parents.some((one: string) => type(one) !== 'commit')) refuse(422, 'Tree or parent does not exist')
    answer({ sha: commitTree(remote, input.tree, input.parents, input.message) })
  }
  if (call === 'POST git/refs') {
    const branch = input.ref.replace('refs/heads/', '')
    if (tipOf(remote, branch)) refuse(422, 'Reference already exists')
    git(remote, ['update-ref', input.ref, input.sha])
    answer({ ref: input.ref, object: { sha: input.sha } })
  }
  if (call === 'PATCH git/refs') {
    const branch = rest.replace('git/refs/heads/', '')
    const tip = tipOf(remote, branch)
    if (!tip) refuse(422, 'Reference does not exist')
    if (!input.force)
      try {
        git(remote, ['merge-base', '--is-ancestor', tip!, input.sha])
      } catch {
        refuse(422, 'Update is not a fast forward')
      }
    git(remote, ['update-ref', `refs/heads/${branch}`, input.sha])
    answer({ ref: `refs/heads/${branch}`, object: { sha: input.sha } })
  }
  if (call === 'POST pulls') {
    if (repository.pulls.some((pr: any) => pr.state === 'open' && pr.head === input.head && pr.base === input.base))
      refuse(422, `Validation Failed: a pull request already exists for ${owner}:${input.head}`)
    if (!tipOf(remote, input.head) || git(remote, ['rev-list', '--count', `${input.base}..${input.head}`]).trim() === '0')
      refuse(422, 'Validation Failed: no commits between base and head')
    const pr = { number: repository.pulls.length + 1, state: 'open', merged_at: null, title: input.title, body: input.body, head: input.head, base: input.base }
    repository.pulls.push(pr)
    answer(pull(pr))
  }
  return refuse(404, `unsupported call ${method} ${args[3]}`)
}

/** One call: its arguments and its input are files, and so is the answer. The status, which comes last, ends the wait of `gh`. */
function serveCall(call: string): void {
  const state = JSON.parse(readFileSync(file, 'utf8'))
  const input = join(call, 'input')
  let reply: Reply
  try {
    carryOut(state, readFileSync(join(call, 'args'), 'utf8').split('\n').slice(0, -1), existsSync(input) ? readFileSync(input, 'utf8') : undefined)
  } catch (thrown) {
    reply = thrown instanceof Reply ? thrown : new Reply('', `${(thrown as Error).stack}\n`)
  }
  writeFileSync(file, JSON.stringify(state))
  writeFileSync(join(call, 'out'), JSON.stringify(reply.body))
  writeFileSync(join(call, 'err'), reply.error ?? '')
  // Opened for both, the pipe of a `gh` that was killed blocks nobody.
  const status = openSync(join(call, 'status'), 'r+')
  writeSync(status, reply.error === undefined ? '0\n' : '1\n')
  closeSync(status)
}

// The test, or its death, ends this process.
process.on('disconnect', () => process.exit())
createInterface({ input: new Socket({ fd: openSync(calls, constants.O_RDWR | constants.O_NONBLOCK), readable: true, writable: false }) }).on('line', serveCall)
