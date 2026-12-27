/** `gh api` for the REST calls the command makes, answered from a bare repository and a JSON state file, with GitHub's refusals. */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { commitTree, git, tipOf, treeOn } from '../support/remote.ts'

const file = process.env.FAKE_GH_STATE!
const state = JSON.parse(readFileSync(file, 'utf8'))
const save = () => writeFileSync(file, JSON.stringify(state))
const args = process.argv.slice(2)
/** Thrown to end the call. The process then ends by itself, once a long answer is written out. */
class Reply {
  readonly body: unknown
  readonly error: string | undefined
  constructor(body: unknown, error?: string) { this.body = body; this.error = error }
}
const answer = (body: unknown): never => { throw new Reply(body) }
const refuse = (status: number, message: string): never => { throw new Reply({ message, status: String(status) }, `gh: ${message} (HTTP ${status})\n`) }

if (args[0] !== 'api' || args[1] !== '--method') { process.stderr.write(`unsupported command ${args.join(' ')}\n`); process.exit(1) }
function carryOut(): never {
  const method = args[2]!
  const address = new URL(args[3]!, 'https://api.github.test/')
  const input = args.includes('--input') ? JSON.parse(readFileSync(0, 'utf8')) : undefined
  state.calls.push({ method, path: args[3], ...(input ? { input } : {}) })
  const [, owner, name, rest = ''] = /^\/repos\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(address.pathname) ?? []
  // GitHub takes the name of a repository in either case.
  const repository = state.repositories[`${owner}/${name}`.toLowerCase()]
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
  const resolve = (object: string): string | undefined => { try { return git(remote, ['rev-parse', '--verify', '--quiet', object]).trim() } catch { return undefined } }
  const type = (object: string): string => { try { return git(remote, ['cat-file', '-t', object]).trim() } catch { return '' } }
  const pull = (pr: any) => ({ number: pr.number, state: pr.state, merged_at: pr.merged_at, html_url: `https://github.com/${owner}/${name}/pull/${pr.number}`, title: pr.title, body: pr.body, head: { ref: pr.head, sha: pr.state === 'open' ? tipOf(remote, pr.head) : pr.sha, repo: { full_name: pr.fork ?? `${owner}/${name}` } }, base: { ref: pr.base, repo: { full_name: `${owner}/${name}` } } })
  const blob = (sha: string) => ({ sha, encoding: 'base64', content: execFileSync('git', ['--git-dir', remote, 'cat-file', 'blob', sha], { maxBuffer: 64 * 1024 * 1024 }).toString('base64').replace(/.{60}/g, '$&\n') })

  if (method === 'GET') {
    if (!rest) answer({ full_name: `${owner}/${name}`, default_branch: 'main', ...repository.answer })
    if (rest === 'pulls') {
      const size = Number(address.searchParams.get('per_page') ?? 30)
      const page = Number(address.searchParams.get('page') ?? 1)
      answer(repository.pulls.filter((pr: any) => address.searchParams.get('state') === 'all' || pr.state === 'open').map(pull).reverse().slice((page - 1) * size, page * size))
    }
    const one = /^pulls\/(\d+)$/.exec(rest)
    if (one) answer(pull(repository.pulls[Number(one[1]) - 1]))
    let found = /^git\/ref\/heads\/(.+)$/.exec(rest)
    if (found) {
      const sha = tipOf(remote, found[1]!)
      answer(sha ? { ref: `refs/heads/${found[1]}`, object: { type: 'commit', sha } } : refuse(404, 'Not Found'))
    }
    found = /^git\/commits\/([0-9a-f]{40})$/.exec(rest)
    if (found) answer(type(found[1]!) === 'commit' ? { sha: found[1], tree: { sha: resolve(`${found[1]}^{tree}`) } } : refuse(404, 'Not Found'))
    found = /^compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(rest)
    if (found) {
      const [, base, head] = found as unknown as [string, string, string]
      if (type(base) !== 'commit' || type(head) !== 'commit') refuse(404, 'Not Found')
      let shared = ''
      try { shared = git(remote, ['merge-base', base, head]).trim() } catch { refuse(404, `No common ancestor between ${base} and ${head}.`) }
      // The first page lists the files that differ, with their text.
      answer({ merge_base_commit: { sha: shared }, ...(Number(address.searchParams.get('page') ?? 1) === 1 ? { files: [{ patch: git(remote, ['diff', shared, head]) }] } : {}) })
    }
    if (rest === 'commits') {
      const listed = git(remote, ['log', '-z', `--max-count=${address.searchParams.get('per_page')}`, '--format=%H%n%P%n%B', address.searchParams.get('sha')!])
      answer(listed.split('\0').filter(Boolean).map(one => { const [sha, parents, ...message] = one.split('\n'); return { sha, parents: parents!.split(' ').filter(Boolean).map(sha => ({ sha })), commit: { message: message.join('\n').trimEnd() } } }))
    }
    found = /^git\/blobs\/([0-9a-f]{40})$/.exec(rest)
    if (found) answer(type(found[1]!) === 'blob' ? blob(found[1]!) : refuse(404, 'Not Found'))
    found = /^contents\/(.+)$/.exec(rest)
    if (found) {
      const ref = address.searchParams.get('ref')!
      if (type(ref) !== 'commit') refuse(404, `No commit found for the ref ${ref}`)
      const sha = resolve(`${ref}:${found[1]}`)
      if (!sha) refuse(404, 'Not Found')
      if (type(sha!) === 'tree') answer([])
      // A file above 1 MB comes without its content.
      answer({ type: 'file', path: found[1], ...(Number(git(remote, ['cat-file', '-s', sha!])) > 1024 * 1024 ? { sha, encoding: 'none', content: '' } : blob(sha!)) })
    }
  }
  if (call === 'POST git/trees') {
    if (type(input.base_tree) !== 'tree') refuse(422, 'base_tree is not a tree')
    for (const entry of input.tree) if (entry.mode !== '100644' || entry.type !== 'blob' || typeof entry.content !== 'string' || entry.path.split('/').some((one: string) => ['', '.', '..', '.git'].includes(one))) refuse(422, 'tree.path contains a malformed path component')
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
    if (!input.force) try { git(remote, ['merge-base', '--is-ancestor', tip!, input.sha]) } catch { refuse(422, 'Update is not a fast forward') }
    git(remote, ['update-ref', `refs/heads/${branch}`, input.sha])
    answer({ ref: `refs/heads/${branch}`, object: { sha: input.sha } })
  }
  if (call === 'POST pulls') {
    if (repository.pulls.some((pr: any) => pr.state === 'open' && pr.head === input.head && pr.base === input.base)) refuse(422, `Validation Failed: a pull request already exists for ${owner}:${input.head}`)
    if (!tipOf(remote, input.head) || git(remote, ['rev-list', '--count', `${input.base}..${input.head}`]).trim() === '0') refuse(422, 'Validation Failed: no commits between base and head')
    const pr = { number: repository.pulls.length + 1, state: 'open', merged_at: null, title: input.title, body: input.body, head: input.head, base: input.base }
    repository.pulls.push(pr)
    answer(pull(pr))
  }
  return refuse(404, `unsupported call ${method} ${args[3]}`)
}

try {
  carryOut()
} catch (reply) {
  if (!(reply instanceof Reply)) throw reply
  save()
  process.stdout.write(JSON.stringify(reply.body))
  if (reply.error) {
    process.stderr.write(reply.error)
    process.exitCode = 1
  }
}
